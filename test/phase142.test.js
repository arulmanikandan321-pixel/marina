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

test('beginner Spec Kit: one-click init endpoint, delete-feature endpoint with active-feature clearing, plain-language UI markers', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p142.js' }));
  for (const marker of ['skGuideCard', 'skGuideTitle', 'skGuideText', 'skSetupBtn', 'Set up Spec Kit', 'Plan your work simply', 'Start something new', 'New feature (build something)', 'Your to-do list (steps for the current feature)', 'Write plan', 'Make task list', 'Check quality', 'Work on this', 'data-act="sk-delete-feature"', '/api/spec-kit/init', '/api/spec-kit/delete-feature', 'renderSpecKitGuide', 'Set up &amp; describe']) {
    assert.ok(html.includes(marker), 'missing beginner Spec Kit wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p142-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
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

    // Uninitialized: status + delete/init guards.
    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.initialized, false);
    const delUninit = await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: '001-x', confirm: true });
    assert.equal(delUninit.status, 400);
    assert.match((await delUninit.json()).error, /not initialized/);
    const initNoConfirm = await postJson(dash.url + '/api/spec-kit/init', {});
    assert.equal(initNoConfirm.status, 200);
    assert.equal((await initNoConfirm.json()).ok, true, 'editing mode does not require confirm');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'state.json')));

    // Create two features; second becomes active.
    const c1 = await (await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Keep this feature', confirm: true })).json();
    assert.equal(c1.ok, true, JSON.stringify(c1));
    const c2 = await (await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Delete me feature', confirm: true })).json();
    assert.equal(c2.ok, true, JSON.stringify(c2));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeFeature, c2.feature);

    // Delete guards: missing confirm, bad pattern, unknown feature, malformed JSON.
    const noConfirm = await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: c1.feature });
    assert.equal(noConfirm.status, 400);
    assert.match((await noConfirm.json()).error, /confirm:true is required/);
    const badPat = await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: '../001-keep-this-feature', confirm: true });
    assert.equal(badPat.status, 400);
    const unknown = await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: '999-no-such', confirm: true });
    assert.equal(unknown.status, 404);
    const badJson = await fetch(dash.url + '/api/spec-kit/delete-feature', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', c1.feature, 'spec.md')), 'guards deleted nothing');

    // Delete the non-active feature: kept feature untouched.
    const del1 = await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: c1.feature, confirm: true });
    assert.equal(del1.status, 200);
    const del1Body = await del1.json();
    assert.equal(del1Body.ok, true);
    assert.equal(del1Body.deleted, c1.feature);
    assert.equal(del1Body.wasActive, false);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'specs', c1.feature)));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.deepEqual(st.features.map((f) => f.id), [c2.feature]);
    assert.equal(st.state.activeFeature, c2.feature);

    // Delete the active feature: activeFeature cleared, other state preserved.
    const bug = parse(await OWN_FACTORIES['spec-kit']({}, { projectDir: dir }).tools.find((t) => t.name === 'bugfix').handler({ title: 'Kept bug for delete test' }));
    assert.equal(bug.ok, true);
    const del2 = await (await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: c2.feature, confirm: true })).json();
    assert.equal(del2.ok, true);
    assert.equal(del2.wasActive, true);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'specs', c2.feature)));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.deepEqual(st.features, []);
    assert.equal(st.state.activeFeature, null);
    assert.equal(st.state.activeBugfix, bug.bugfix, 'activeBugfix preserved');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'bugfixes', bug.bugfix, 'fix.md')), 'bugfix dossier untouched');

    // Repeat delete -> 404.
    const again = await postJson(dash.url + '/api/spec-kit/delete-feature', { feature: c2.feature, confirm: true });
    assert.equal(again.status, 404);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
