'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { return JSON.parse(res.content[0].text); }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('dashboard Spec Kit actions in interactive mode: explicit confirm:true satisfies policy, missing confirm returns policy error', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p139.js' }));
  for (const marker of ['confirm:true', 'This is read-only and does not change task statuses', 'uiConfirm(']) {
    assert.ok(html.includes(marker), 'missing confirm UI wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p139-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Interactive confirm feature', requirements: ['Confirm gates work'], successCriteria: ['Confirmed calls succeed'] }));
    const featureId = spec.feature;

    const cfg = {
      version: 1, projectDir: dir, mode: 'interactive',
      dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { 'spec-kit': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    };
    const cfgPath = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Read-only status needs no confirm.
    const st0 = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st0.ok, true);
    assert.equal(st0.state.activeFeature, featureId);

    // Create (specify) without confirm -> policy error; confirm:false does not pass either.
    const createNo = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'No confirm' });
    assert.equal(createNo.status, 400);
    assert.match((await createNo.json()).error, /Confirmation required by Marina policy/);
    const createFalse = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'False confirm', confirm: false });
    assert.equal(createFalse.status, 400);
    assert.match((await createFalse.json()).error, /Confirmation required/);
    // With confirm:true -> succeeds.
    const createYes = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Confirmed feature', confirm: true });
    assert.equal(createYes.status, 200);
    const created = await createYes.json();
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.equal(created.kind, 'feature');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', created.feature, 'spec.md')));

    // Advance plan without confirm -> 400; with confirm -> 200.
    const planNo = await postJson(dash.url + '/api/spec-kit/advance', { step: 'plan', feature: created.feature });
    assert.equal(planNo.status, 400);
    assert.match((await planNo.json()).error, /Confirmation required/);
    const planYes = await postJson(dash.url + '/api/spec-kit/advance', { step: 'plan', feature: created.feature, confirm: true });
    assert.equal(planYes.status, 200);
    const plan = await planYes.json();
    assert.equal(plan.ok, true, JSON.stringify(plan));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', created.feature, 'plan.md')));

    // Advance tasks without confirm -> 400; with confirm -> 200.
    const tasksNo = await postJson(dash.url + '/api/spec-kit/advance', { step: 'tasks', feature: created.feature });
    assert.equal(tasksNo.status, 400);
    assert.match((await tasksNo.json()).error, /Confirmation required/);
    const tasksYes = await postJson(dash.url + '/api/spec-kit/advance', { step: 'tasks', feature: created.feature, confirm: true });
    assert.equal(tasksYes.status, 200);
    const tasks = await tasksYes.json();
    assert.equal(tasks.ok, true, JSON.stringify(tasks));
    assert.ok(tasks.taskCount >= 1);
    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeFeature, created.feature);
    const taskId = st.activeFeatureTasks[0].id;

    // Task update without confirm -> policy error (the exact live failure); with confirm -> updates.
    const updNo = await postJson(dash.url + '/api/spec-kit/task-update', { taskId, status: 'done' });
    assert.equal(updNo.status, 400);
    assert.match((await updNo.json()).error, /Confirmation required by Marina policy for spec-kit__task_update/);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.activeFeatureTasks[0].status, 'todo', 'unconfirmed update must not change task');
    const updYes = await postJson(dash.url + '/api/spec-kit/task-update', { taskId, status: 'done', confirm: true });
    assert.equal(updYes.status, 200);
    const upd = await updYes.json();
    assert.equal(upd.ok, true, JSON.stringify(upd));
    assert.equal(upd.updated[0].status, 'done');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.activeFeatureTasks.find((t) => t.id === taskId).status, 'done');

    // Implement packet: policy requires confirm in interactive mode too.
    const implNo = await postJson(dash.url + '/api/spec-kit/implement', { limit: 1, markInProgress: false });
    assert.equal(implNo.status, 400);
    assert.match((await implNo.json()).error, /Confirmation required/);
    const implYes = await postJson(dash.url + '/api/spec-kit/implement', { limit: 1, markInProgress: false, confirm: true });
    assert.equal(implYes.status, 200);
    const impl = await implYes.json();
    assert.equal(impl.ok, true, JSON.stringify(impl));
    assert.ok(Array.isArray(impl.nextTasks));
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
