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

test('dashboard Spec Kit advance: plan/tasks/analyze via POST /api/spec-kit/advance, validation, disabled guard, UI wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p135.js' }));
  for (const marker of ['/api/spec-kit/advance', 'data-act="sk-advance"', 'Write plan', 'Make task list', 'Check quality']) {
    assert.ok(html.includes(marker), 'missing Spec Kit advance wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p135-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (name) => ad.tools.find((t) => t.name === name);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({
      feature: 'Advance workflow feature',
      requirements: ['Advance steps must persist artifacts'],
      successCriteria: ['Plan and tasks files exist after advance'],
    }));
    assert.equal(spec.ok, true);
    const featureId = spec.feature;
    assert.equal(featureId, '001-advance-workflow-feature');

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

    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.features[0].plan, false);
    assert.equal(st.features[0].tasks, 0);

    // Advance: plan.
    const planRes = await postJson(dash.url + '/api/spec-kit/advance', { step: 'plan', feature: featureId });
    assert.equal(planRes.status, 200);
    const plan = await planRes.json();
    assert.equal(plan.ok, true, JSON.stringify(plan));
    assert.equal(plan.step, 'plan');
    assert.equal(plan.tool, 'spec_kit_plan');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', featureId, 'plan.md')), 'plan.md written');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.features[0].plan, true);
    assert.ok(st.nextActions.includes('spec_kit_tasks'));

    // Advance: tasks.
    const tasksRes = await postJson(dash.url + '/api/spec-kit/advance', { step: 'tasks', feature: featureId });
    assert.equal(tasksRes.status, 200);
    const tasks = await tasksRes.json();
    assert.equal(tasks.ok, true, JSON.stringify(tasks));
    assert.equal(tasks.step, 'tasks');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', featureId, 'tasks.md')), 'tasks.md written');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.ok(st.features[0].tasks > 0, 'tasks counted: ' + JSON.stringify(st.features[0]));
    assert.ok(st.nextActions.includes('spec_kit_analyze'));

    // Advance: analyze (read-only consistency report).
    const anRes = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: featureId });
    assert.equal(anRes.status, 200);
    const an = await anRes.json();
    assert.equal(an.ok, true, JSON.stringify(an));
    assert.equal(an.step, 'analyze');
    assert.equal(an.tool, 'spec_kit_analyze');
    assert.equal(typeof an.score, 'number');
    assert.ok(Array.isArray(an.findings));

    // Advance: checklist (default categories).
    const clRes = await postJson(dash.url + '/api/spec-kit/advance', { step: 'checklist', feature: featureId });
    assert.equal(clRes.status, 200);
    const cl = await clRes.json();
    assert.equal(cl.ok, true, JSON.stringify(cl));
    assert.equal(cl.step, 'checklist');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.ok(st.features[0].checklists >= 1, 'checklist generated');

    // Validation guards.
    const badStep = await postJson(dash.url + '/api/spec-kit/advance', { step: 'implement', feature: featureId });
    assert.equal(badStep.status, 400);
    assert.match((await badStep.json()).error, /step must be/);
    const badFeature = await postJson(dash.url + '/api/spec-kit/advance', { step: 'plan', feature: '../escape' });
    assert.equal(badFeature.status, 400);
    assert.match((await badFeature.json()).error, /invalid feature id/);
    const badJson = await fetch(dash.url + '/api/spec-kit/advance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    // Unknown feature surfaces the tool error as 400.
    const unknown = await postJson(dash.url + '/api/spec-kit/advance', { step: 'plan', feature: '999-no-such-feature' });
    assert.equal(unknown.status, 400);

    await dash.close(); dash = null;
    marina.stop();

    // Disabled adapter: advance rejected cleanly.
    const dir2 = path.join(root, 'proj2'); fs.mkdirSync(dir2, { recursive: true });
    const cfg2 = { ...cfg, projectDir: dir2, adapters: { 'spec-kit': { enabled: false } } };
    const cfgPath2 = path.join(dir2, 'marina.config.json');
    fs.writeFileSync(cfgPath2, JSON.stringify(cfg2, null, 2));
    marina = new Marina(cfg2, { projectDir: dir2, configPath: cfgPath2, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const disabled = await postJson(dash.url + '/api/spec-kit/advance', { step: 'plan', feature: featureId });
    assert.equal(disabled.status, 400);
    assert.match((await disabled.json()).error, /not enabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
