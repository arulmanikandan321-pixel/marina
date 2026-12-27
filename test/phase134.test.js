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

test('dashboard Spec Kit quick create: feature/bugfix/assessment via POST /api/spec-kit/create, validation, disabled guard, UI wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p134.js' }));
  for (const marker of ['skQuickKind', 'skQuickTitle', 'skQuickCreate', 'skQuickMsg', '/api/spec-kit/create', 'Start something new']) {
    assert.ok(html.includes(marker), 'missing Spec Kit quick-create wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p134-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    assert.equal(parse(await ad.tools.find((t) => t.name === 'init').handler({})).ok, true);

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

    // Create feature spec.
    const fRes = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Quick create feature' });
    assert.equal(fRes.status, 200);
    const f = await fRes.json();
    assert.equal(f.ok, true, JSON.stringify(f));
    assert.equal(f.kind, 'feature');
    assert.equal(f.tool, 'spec_kit_specify');
    assert.equal(f.feature, '001-quick-create-feature');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', '001-quick-create-feature', 'spec.md')));
    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeFeature, '001-quick-create-feature');
    assert.equal(st.counts.features, 1);
    assert.ok(st.nextActions.includes('spec_kit_plan'));
    assert.ok(st.nextActions.includes('spec_kit_bugfix'), 'next actions suggest bugfix when none exists: ' + JSON.stringify(st.nextActions));
    assert.ok(st.nextActions.includes('spec_kit_assess'), 'next actions suggest assessment when none exists');

    // Create bugfix dossier.
    const bRes = await postJson(dash.url + '/api/spec-kit/create', { kind: 'bugfix', title: 'Duplicate reminder email' });
    assert.equal(bRes.status, 200);
    const b = await bRes.json();
    assert.equal(b.ok, true, JSON.stringify(b));
    assert.equal(b.kind, 'bugfix');
    assert.equal(b.tool, 'spec_kit_bugfix');
    assert.equal(b.bugfix, '001-duplicate-reminder-email');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'bugfixes', '001-duplicate-reminder-email', 'fix.md')));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeBugfix, '001-duplicate-reminder-email');
    assert.equal(st.counts.bugfixes, 1);
    assert.ok(!st.nextActions.includes('spec_kit_bugfix'), 'bugfix suggestion disappears once active exists');

    // Create assessment.
    const aRes = await postJson(dash.url + '/api/spec-kit/create', { kind: 'assessment', title: 'Usage-based billing alerts' });
    assert.equal(aRes.status, 200);
    const a = await aRes.json();
    assert.equal(a.ok, true, JSON.stringify(a));
    assert.equal(a.kind, 'assessment');
    assert.equal(a.tool, 'spec_kit_assess');
    assert.equal(a.assessment, '001-usage-based-billing-alerts');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'assessments', '001-usage-based-billing-alerts', 'assessment.md')));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeAssessment, '001-usage-based-billing-alerts');
    assert.equal(st.counts.assessments, 1);

    // Validation guards.
    const noTitle = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature' });
    assert.equal(noTitle.status, 400);
    assert.match((await noTitle.json()).error, /title is required/);
    const badKind = await postJson(dash.url + '/api/spec-kit/create', { kind: 'bogus', title: 'X' });
    assert.equal(badKind.status, 400);
    assert.match((await badKind.json()).error, /kind must be/);
    const longTitle = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'x'.repeat(201) });
    assert.equal(longTitle.status, 400);
    assert.match((await longTitle.json()).error, /200 characters/);
    const badJson = await fetch(dash.url + '/api/spec-kit/create', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    // Validation failures created nothing extra.
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.counts.features, 1);
    assert.equal(st.counts.bugfixes, 1);
    assert.equal(st.counts.assessments, 1);

    await dash.close(); dash = null;
    marina.stop();

    // Disabled adapter: create rejected cleanly.
    const dir2 = path.join(root, 'proj2'); fs.mkdirSync(dir2, { recursive: true });
    const cfg2 = { ...cfg, projectDir: dir2, adapters: { 'spec-kit': { enabled: false } } };
    const cfgPath2 = path.join(dir2, 'marina.config.json');
    fs.writeFileSync(cfgPath2, JSON.stringify(cfg2, null, 2));
    marina = new Marina(cfg2, { projectDir: dir2, configPath: cfgPath2, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const disabled = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Should fail' });
    assert.equal(disabled.status, 400);
    assert.match((await disabled.json()).error, /not enabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
