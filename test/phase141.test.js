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

test('dashboard Spec Kit activate: POST /api/spec-kit/active switches feature, preserves other state, validation + disabled/uninitialized guards', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p141.js' }));
  for (const marker of ['/api/spec-kit/active', 'data-act="sk-activate"', 'Activate', 'Work on this']) {
    assert.ok(html.includes(marker), 'missing Spec Kit activate wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p141-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const f1 = parse(await tool('specify').handler({ feature: 'First feature', requirements: ['R1 first'], successCriteria: ['SC1 first'] }));
    assert.equal(parse(await tool('plan').handler({ feature: f1.feature, architecture: 'First arch' })).ok, true);
    assert.equal(parse(await tool('tasks').handler({ feature: f1.feature })).ok, true);
    const f2 = parse(await tool('specify').handler({ feature: 'Second feature', requirements: ['R1 second'] }));
    assert.equal(parse(await tool('bugfix').handler({ title: 'Kept bugfix', rootCause: 'Kept cause' })).ok, true);
    // specify moves activeFeature to f2; bugfix moves activeBugfix. Capture state before dashboard.
    const stateBefore = JSON.parse(fs.readFileSync(path.join(dir, '.specify', 'state.json'), 'utf8'));
    assert.equal(stateBefore.activeFeature, f2.feature);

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
    assert.equal(st.state.activeFeature, f2.feature);
    assert.equal(st.features.length, 2);
    assert.equal(st.activeFeatureTasks.length, 0, 'second feature has no tasks yet');

    // Switch active feature back to f1.
    const act = await postJson(dash.url + '/api/spec-kit/active', { feature: f1.feature });
    assert.equal(act.status, 200);
    const actBody = await act.json();
    assert.equal(actBody.ok, true, JSON.stringify(actBody));
    assert.equal(actBody.activeFeature, f1.feature);
    assert.equal(actBody.previousFeature, f2.feature);
    assert.ok(actBody.state.updatedAt, 'updatedAt refreshed');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeFeature, f1.feature);
    assert.ok(st.activeFeatureTasks.length >= 1, 'task board follows newly active feature');
    // Other state fields preserved.
    assert.equal(st.state.activeBugfix, stateBefore.activeBugfix);
    const stateOnDisk = JSON.parse(fs.readFileSync(path.join(dir, '.specify', 'state.json'), 'utf8'));
    assert.equal(stateOnDisk.activeFeature, f1.feature);
    assert.equal(stateOnDisk.activeBugfix, stateBefore.activeBugfix);

    // Switch back to f2.
    const back = await (await postJson(dash.url + '/api/spec-kit/active', { feature: f2.feature })).json();
    assert.equal(back.ok, true);
    assert.equal(back.previousFeature, f1.feature);

    // Guards: missing, invalid pattern, traversal, unknown, malformed JSON.
    assert.equal((await postJson(dash.url + '/api/spec-kit/active', {})).status, 400);
    const badPat = await postJson(dash.url + '/api/spec-kit/active', { feature: '../escape' });
    assert.equal(badPat.status, 400);
    assert.match((await badPat.json()).error, /invalid feature id/);
    const badPat2 = await postJson(dash.url + '/api/spec-kit/active', { feature: 'Has Spaces' });
    assert.equal(badPat2.status, 400);
    const unknown = await postJson(dash.url + '/api/spec-kit/active', { feature: '999-no-such-feature' });
    assert.equal(unknown.status, 404);
    assert.match((await unknown.json()).error, /not found/);
    const badJson = await fetch(dash.url + '/api/spec-kit/active', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    // State unchanged after failed calls.
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeFeature, f2.feature);

    await dash.close(); dash = null;
    marina.stop();

    // Uninitialized workspace (adapter enabled, no .specify/state.json).
    const dir2 = path.join(root, 'proj2'); fs.mkdirSync(dir2, { recursive: true });
    const cfg2 = { ...cfg, projectDir: dir2 };
    const cfgPath2 = path.join(dir2, 'marina.config.json');
    fs.writeFileSync(cfgPath2, JSON.stringify(cfg2, null, 2));
    marina = new Marina(cfg2, { projectDir: dir2, configPath: cfgPath2, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const uninit = await postJson(dash.url + '/api/spec-kit/active', { feature: f1.feature });
    assert.equal(uninit.status, 400);
    assert.match((await uninit.json()).error, /not initialized/);

    await dash.close(); dash = null;
    marina.stop();

    // Disabled adapter rejected.
    const cfg3 = { ...cfg, projectDir: dir, adapters: { 'spec-kit': { enabled: false } } };
    const cfgPath3 = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath3, JSON.stringify(cfg3, null, 2));
    marina = new Marina(cfg3, { projectDir: dir, configPath: cfgPath3, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const disabled = await postJson(dash.url + '/api/spec-kit/active', { feature: f1.feature });
    assert.equal(disabled.status, 400);
    assert.match((await disabled.json()).error, /not enabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
