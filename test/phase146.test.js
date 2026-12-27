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

test('Spec Kit project guard: mismatched projectDir rejected on all mutating routes, matching/absent allowed, target folder shown', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p146.js' }));
  for (const marker of ['skTargetDir', 'Working folder:', 'ECO_STATE.specKit.root', 'projectDir:knownRoot', 'Spec Kit writes planning files only inside this folder']) {
    assert.ok(html.includes(marker), 'missing project-target wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p146-'));
  const dirA = path.join(root, 'projA'); const dirB = path.join(root, 'projB');
  fs.mkdirSync(dirA, { recursive: true }); fs.mkdirSync(dirB, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dirA });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Project A feature', requirements: ['R1 A'], successCriteria: ['S1 A'] }));
    assert.equal(parse(await tool('plan').handler({ feature: spec.feature, architecture: 'A arch' })).ok, true);
    assert.equal(parse(await tool('tasks').handler({ feature: spec.feature })).ok, true);

    const cfg = {
      version: 1, projectDir: dirA, mode: 'editing',
      dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { 'spec-kit': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    };
    const cfgPath = path.join(dirA, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dirA, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    const st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(path.resolve(st.root), path.resolve(dirA), 'status root is project A');

    const mismatchCases = [
      ['/api/spec-kit/create', { kind: 'feature', title: 'Wrong project feature', projectDir: dirB, confirm: true }],
      ['/api/spec-kit/advance', { step: 'analyze', feature: spec.feature, projectDir: dirB, confirm: true }],
      ['/api/spec-kit/task-update', { taskId: 'T001', status: 'done', projectDir: dirB, confirm: true }],
      ['/api/spec-kit/implement', { projectDir: dirB, confirm: true }],
      ['/api/spec-kit/delete-feature', { feature: spec.feature, projectDir: dirB, confirm: true }],
      ['/api/spec-kit/active', { feature: spec.feature, projectDir: dirB }],
      ['/api/spec-kit/init', { projectDir: dirB, confirm: true }],
    ];
    for (const [route, body] of mismatchCases) {
      const r = await postJson(dash.url + route, body);
      assert.equal(r.status, 400, route + ' must reject mismatched projectDir');
      const msg = (await r.json()).error || '';
      assert.match(msg, /Project changed:/, route);
      assert.match(msg, /Refresh the page/, route);
    }
    // Nothing was written to either project by mismatched calls.
    assert.ok(!fs.existsSync(path.join(dirB, '.specify')), 'project B untouched');
    assert.ok(!fs.existsSync(path.join(dirA, '.specify', 'specs', '002-wrong-project-feature')));
    let st2 = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st2.activeFeatureTasks[0].status, 'todo', 'mismatched task-update did not mutate');
    assert.equal(st2.features.length, 1);

    // Matching projectDir works across routes.
    const okCreate = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Matching project feature', projectDir: dirA, confirm: true });
    assert.equal(okCreate.status, 200);
    const okBody = await okCreate.json();
    assert.equal(okBody.ok, true);
    const okAnalyze = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: okBody.feature, projectDir: dirA, confirm: true });
    assert.equal(okAnalyze.status, 200);
    const okUpdate = await postJson(dash.url + '/api/spec-kit/task-update', { taskId: 'T001', status: 'in_progress', projectDir: dirA, confirm: true, feature: spec.feature });
    assert.equal(okUpdate.status, 200);
    const okPacket = await postJson(dash.url + '/api/spec-kit/implement', { feature: spec.feature, projectDir: dirA, confirm: true });
    assert.equal(okPacket.status, 200);
    // Trailing separator / relative-equivalent forms normalize to the same folder.
    const okSlash = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: spec.feature, projectDir: dirA + path.sep, confirm: true });
    assert.equal(okSlash.status, 200);
    if (process.platform === 'win32') {
      const okCase = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: spec.feature, projectDir: dirA.toUpperCase(), confirm: true });
      assert.equal(okCase.status, 200, 'Windows paths compare case-insensitively');
    }

    // Absent projectDir still works (older clients / direct API).
    const noDir = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: spec.feature, confirm: true });
    assert.equal(noDir.status, 200);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
