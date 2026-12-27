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

test('dashboard Spec Kit tasks: active-feature task list, task-update + implement packet APIs, validation, disabled guard', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p136.js' }));
  for (const marker of ['skTasksTable', 'skImplementBtn', 'skTaskMsg', '/api/spec-kit/task-update', '/api/spec-kit/implement', 'data-act="sk-task-update"', 'Next task packet', 'renderSpecKitTasks']) {
    assert.ok(html.includes(marker), 'missing Spec Kit task wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p136-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Task board feature', requirements: ['Track task status from the dashboard'], successCriteria: ['Task statuses update'] }));
    const featureId = spec.feature;
    assert.equal(parse(await tool('plan').handler({ feature: featureId, architecture: 'Dashboard routes call spec_kit tools' })).ok, true);
    const tasksGen = parse(await tool('tasks').handler({ feature: featureId }));
    assert.equal(tasksGen.ok, true);
    assert.ok(tasksGen.taskCount >= 2, 'generated at least 2 tasks: ' + JSON.stringify(tasksGen).slice(0, 200));

    const cfg = {
      version: 1, projectDir: dir, mode: 'editing',
      dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { 'spec-kit': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    };
    const cfgPath = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Status includes the active feature's task list.
    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.ok(Array.isArray(st.activeFeatureTasks), 'activeFeatureTasks array present');
    assert.ok(st.activeFeatureTasks.length >= 2);
    const t1 = st.activeFeatureTasks[0];
    assert.match(t1.id, /^T\d{3}$/);
    assert.equal(t1.status, 'todo');

    // Update T001 -> in_progress with note.
    const upd1 = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: t1.id, status: 'in_progress', note: 'Started from dashboard' });
    assert.equal(upd1.status, 200);
    const u1 = await upd1.json();
    assert.equal(u1.ok, true, JSON.stringify(u1));
    assert.equal(u1.tool, 'spec_kit_task_update');
    assert.equal(u1.status, 'in_progress');
    assert.equal(u1.updated[0].id, t1.id);
    assert.equal(u1.updated[0].status, 'in_progress');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    const row1 = st.activeFeatureTasks.find((t) => t.id === t1.id);
    assert.equal(row1.status, 'in_progress');
    assert.equal(row1.note, 'Started from dashboard');
    assert.ok(fs.readFileSync(path.join(dir, '.specify', 'specs', featureId, 'tasks.md'), 'utf8').includes('Started from dashboard'));

    // Implement packet (read-only): returns next pending task and does not mutate task marks.
    const impl = await postJson(dash.url + '/api/spec-kit/implement', { limit: 1, markInProgress: false });
    assert.equal(impl.status, 200);
    const im = await impl.json();
    assert.equal(im.ok, true, JSON.stringify(im));
    assert.equal(im.tool, 'spec_kit_implement');
    assert.equal(im.feature, featureId);
    assert.ok(Array.isArray(im.nextTasks));
    assert.ok(im.nextTasks.length >= 1);
    assert.ok(im.progress && im.progress.total >= 2);
    assert.ok(im.context && typeof im.context.specExcerpt === 'string');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.activeFeatureTasks.find((t) => t.id === row1.id).status, 'in_progress', 'packet without markInProgress does not mutate status');

    // Update T001 -> done; progress counts update.
    const doneRes = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: t1.id, status: 'done' });
    assert.equal(doneRes.status, 200);
    const done = await doneRes.json();
    assert.equal(done.ok, true);
    assert.equal(done.status, 'done');
    assert.ok(done.progress.done >= 1);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.activeFeatureTasks.find((t) => t.id === t1.id).status, 'done');
    assert.ok(st.features.find((f) => f.id === featureId).tasksDone >= 1);

    // Mark T001 blocked, then todo (reopen).
    const blocked = await (await postJson(dash.url + '/api/spec-kit/task-update', { taskId: t1.id, status: 'blocked' })).json();
    assert.equal(blocked.ok, true);
    assert.equal(blocked.updated[0].status, 'blocked');
    const reopened = await (await postJson(dash.url + '/api/spec-kit/task-update', { taskId: t1.id, status: 'todo' })).json();
    assert.equal(reopened.ok, true);
    assert.equal(reopened.updated[0].status, 'todo');

    // Implement with markInProgress: true marks the selected pending task in_progress.
    const implMark = await (await postJson(dash.url + '/api/spec-kit/implement', { limit: 1, markInProgress: true })).json();
    assert.equal(implMark.ok, true, JSON.stringify(implMark));
    assert.ok(implMark.markedInProgress.length >= 1);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.activeFeatureTasks.find((t) => t.id === implMark.markedInProgress[0]).status, 'in_progress');

    // Validation guards.
    const badStatus = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T001', status: 'bogus' });
    assert.equal(badStatus.status, 400);
    assert.match((await badStatus.json()).error, /status must be/);
    const noTask = await postJson(dash.url + '/api/spec-kit/task-update', { status: 'done' });
    assert.equal(noTask.status, 400);
    assert.match((await noTask.json()).error, /taskId is required/);
    const badTask = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'BAD-ID', status: 'done' });
    assert.equal(badTask.status, 400);
    assert.match((await badTask.json()).error, /invalid task id/);
    const badFeature = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T001', status: 'done', feature: '../escape' });
    assert.equal(badFeature.status, 400);
    const missingTask = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T999', status: 'done' });
    assert.equal(missingTask.status, 400);
    assert.match((await missingTask.json()).error, /not found/i);
    const imBadTask = await postJson(dash.url + '/api/spec-kit/implement', { taskId: 'nope' });
    assert.equal(imBadTask.status, 400);
    const imBadLimit = await postJson(dash.url + '/api/spec-kit/implement', { limit: 99 });
    assert.equal(imBadLimit.status, 400);
    assert.match((await imBadLimit.json()).error, /limit must be/);
    const imBadJson = await fetch(dash.url + '/api/spec-kit/implement', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(imBadJson.status, 400);

    await dash.close(); dash = null;
    marina.stop();

    // Disabled adapter: both endpoints rejected cleanly.
    const dir2 = path.join(root, 'proj2'); fs.mkdirSync(dir2, { recursive: true });
    const cfg2 = { ...cfg, projectDir: dir2, adapters: { 'spec-kit': { enabled: false } } };
    const cfgPath2 = path.join(dir2, 'marina.config.json');
    fs.writeFileSync(cfgPath2, JSON.stringify(cfg2, null, 2));
    marina = new Marina(cfg2, { projectDir: dir2, configPath: cfgPath2, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const disUpd = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T001', status: 'done' });
    assert.equal(disUpd.status, 400);
    assert.match((await disUpd.json()).error, /not enabled/);
    const disImpl = await postJson(dash.url + '/api/spec-kit/implement', {});
    assert.equal(disImpl.status, 400);
    assert.match((await disImpl.json()).error, /not enabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
