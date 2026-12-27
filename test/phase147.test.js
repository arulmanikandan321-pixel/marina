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
function parse(res) { if (res && res.isError) throw new Error(res.content[0].text); return JSON.parse(res.content[0].text); }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('Spec Kit task delete: adapter deleted status, dashboard endpoint + confirm gate, per-row Delete UI, ids preserved', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p147.js' }));
  for (const marker of ['data-act="sk-task-delete"', 'Delete step', "status:'deleted'", 'Remove this step from the to-do list']) {
    assert.ok(html.includes(marker), 'missing task delete wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p147-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Delete task feature', requirements: ['R1 keep', 'R2 drop'], successCriteria: ['S1'] }));
    assert.equal(parse(await tool('plan').handler({ feature: spec.feature, architecture: 'A' })).ok, true);
    const gen = parse(await tool('tasks').handler({ feature: spec.feature }));
    assert.ok(gen.taskCount >= 3, 'at least 3 tasks seeded: ' + JSON.stringify(gen).slice(0, 200));

    // Adapter-level delete: remove T002 (with a note attached first to prove fields clean up with it).
    parse(await tool('task_update').handler({ feature: spec.feature, taskId: 'T002', status: 'in_progress', note: 'about to delete' }));
    const del = parse(await tool('task_update').handler({ feature: spec.feature, taskId: 'T002', status: 'deleted' }));
    assert.equal(del.ok, true, JSON.stringify(del));
    assert.equal(del.status, 'deleted');
    assert.equal(del.deleted.length, 1);
    assert.equal(del.deleted[0].id, 'T002');
    assert.equal(del.progress.total, gen.taskCount - 1);
    let tasksMd = fs.readFileSync(path.join(dir, '.specify', 'specs', spec.feature, 'tasks.md'), 'utf8');
    assert.doesNotMatch(tasksMd, /\*\*T002\*\*/);
    assert.doesNotMatch(tasksMd, /about to delete/);
    assert.match(tasksMd, /\*\*T001\*\*/);
    assert.match(tasksMd, /\*\*T003\*\*/, 'later ids preserved (gap allowed)');

    // Adapter delete of unknown id errors; multi-delete works and reports missing.
    const missing = await tool('task_update').handler({ feature: spec.feature, taskId: 'T002', status: 'deleted' });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /not found/);
    const multi = parse(await tool('task_update').handler({ feature: spec.feature, taskIds: ['T003', 'T999'], status: 'deleted' }));
    assert.equal(multi.ok, true);
    // T003 deleted; T999 reported missing but delete still succeeds for found ones (existing update semantics).
    assert.equal(multi.deleted.length, 0 + 1);
    assert.deepEqual(multi.missing, ['T999']);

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

    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    const beforeIds = st.activeFeatureTasks.map((t) => t.id);
    assert.ok(beforeIds.includes('T001'));
    assert.ok(!beforeIds.includes('T002'));

    // Dashboard delete without confirm -> policy error (interactive).
    const noConfirm = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T001', status: 'deleted' });
    assert.equal(noConfirm.status, 400);
    assert.match((await noConfirm.json()).error, /Confirmation required/);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.ok(st.activeFeatureTasks.some((t) => t.id === 'T001'), 'unconfirmed delete changed nothing');

    // Dashboard delete with confirm -> task gone, progress recomputed.
    const delRes = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T001', status: 'deleted', confirm: true });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.ok, true, JSON.stringify(delBody));
    assert.equal(delBody.status, 'deleted');
    assert.equal(delBody.deleted[0].id, 'T001');
    tasksMd = fs.readFileSync(path.join(dir, '.specify', 'specs', spec.feature, 'tasks.md'), 'utf8');
    assert.doesNotMatch(tasksMd, /\*\*T001\*\*/);
    assert.match(tasksMd, new RegExp('- Progress: \\d+/' + delBody.progress.total + ' done'));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.ok(!st.activeFeatureTasks.some((t) => t.id === 'T001'));
    assert.equal(st.features[0].tasks, delBody.progress.total);

    // Bad status value still rejected by endpoint validation.
    const bad = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T004', status: 'bogus', confirm: true });
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /status must be/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
