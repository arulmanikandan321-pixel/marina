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

test('dashboard Spec Kit section: status API (initialized + uninitialized + disabled), nav/guide/load wiring, CSP-safe', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p133.js' }));
  for (const marker of ['id="sec-spec-kit"', 'href="#sec-spec-kit"', 'id="skInitBadge"', 'id="skFeaturesTable"', 'id="skNextActions"', 'id="skRefresh"', 'id="skOpenTool"', '/api/spec-kit/status', 'loadSpecKit', 'spec_kit_status', '"sec-spec-kit":{title:']) {
    assert.ok(html.includes(marker), 'missing Spec Kit dashboard wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.equal((html.match(/\$\{/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p133-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    // Seed a real Spec Kit workspace: init + constitution + one feature spec.
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (name) => ad.tools.find((t) => t.name === name);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    assert.equal(parse(await tool('specify').handler({
      feature: 'Dashboard status endpoint',
      userStories: ['see spec progress at a glance'],
      requirements: ['Show initialized state and features'],
      successCriteria: ['Status API returns feature counts'],
    })).ok, true);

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

    const stRes = await fetch(dash.url + '/api/spec-kit/status');
    assert.equal(stRes.status, 200);
    const st = await stRes.json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.enabled, true);
    assert.equal(st.initialized, true);
    assert.equal(st.constitution, true);
    assert.equal(st.state.activeFeature, '001-dashboard-status-endpoint');
    assert.equal(st.counts.features, 1);
    assert.equal(st.counts.bugfixes, 0);
    assert.equal(st.counts.assessments, 0);
    const feat = st.features.find((f) => f.id === '001-dashboard-status-endpoint');
    assert.ok(feat, 'feature listed: ' + JSON.stringify(st.features));
    assert.equal(feat.spec, true);
    assert.equal(feat.plan, false);
    assert.ok(Array.isArray(st.nextActions));
    assert.ok(st.nextActions.includes('spec_kit_plan'), 'next actions suggest planning: ' + JSON.stringify(st.nextActions));
    assert.match(String(st.rel || st.specDir), /specify/);

    await dash.close(); dash = null;
    marina.stop();

    // Uninitialized workspace (spec-kit enabled, no .specify yet).
    const dir2 = path.join(root, 'proj2'); fs.mkdirSync(dir2, { recursive: true });
    const cfg2 = { ...cfg, projectDir: dir2, adapters: { 'spec-kit': { enabled: true } } };
    const cfgPath2 = path.join(dir2, 'marina.config.json');
    fs.writeFileSync(cfgPath2, JSON.stringify(cfg2, null, 2));
    marina = new Marina(cfg2, { projectDir: dir2, configPath: cfgPath2, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const st2 = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st2.ok, true);
    assert.equal(st2.initialized, false);
    assert.equal(st2.counts.features, 0);
    assert.ok(st2.nextActions.includes('spec_kit_init'));

    await dash.close(); dash = null;
    marina.stop();

    // Disabled adapter: structured enabled:false, still 200.
    const cfg3 = { ...cfg, projectDir: dir2, adapters: { 'spec-kit': { enabled: false } } };
    const cfgPath3 = path.join(dir2, 'marina.config.json');
    fs.writeFileSync(cfgPath3, JSON.stringify(cfg3, null, 2));
    marina = new Marina(cfg3, { projectDir: dir2, configPath: cfgPath3, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const st3Res = await fetch(dash.url + '/api/spec-kit/status');
    assert.equal(st3Res.status, 200);
    const st3 = await st3Res.json();
    assert.equal(st3.ok, false);
    assert.equal(st3.enabled, false);
    assert.match(st3.error, /not enabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
