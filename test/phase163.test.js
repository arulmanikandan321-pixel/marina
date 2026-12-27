'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathKey } = require('../src/own/safeFs');
const { removeProjectSpecKit } = require('../src/specKitCleanup');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function withPlatform(platform, fn) {
  const prev = process.platform;
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try { return fn(); } finally {
    Object.defineProperty(process, 'platform', { value: prev, configurable: true });
  }
}
async function withPlatformAsync(platform, fn) {
  const prev = process.platform;
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
  try { return await fn(); } finally {
    Object.defineProperty(process, 'platform', { value: prev, configurable: true });
  }
}

test('cross-OS path guards: case-insensitive on win32/darwin, case-sensitive on linux', () => {
  withPlatform('win32', () => assert.equal(pathKey('MyProject/Folder'), pathKey('myproject/folder')));
  withPlatform('darwin', () => assert.equal(pathKey('MyProject/Folder'), pathKey('myproject/folder')));
  withPlatform('linux', () => assert.notEqual(pathKey('MyProject/Folder'), pathKey('myproject/folder')));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p163-'));
  try {
    const spec = path.join(dir, '.specify');
    fs.mkdirSync(spec);
    fs.writeFileSync(path.join(spec, 'state.json'), '{}');
    if (process.platform === 'linux') {
      // Simulated-darwin platform override cannot change the real case-sensitive
      // filesystem: the case-variant path simply does not exist here, so cleanup
      // must refuse (case-insensitive behavior is verified on win32/darwin hosts).
      withPlatform('darwin', () => {
        const res = removeProjectSpecKit(dir.toUpperCase());
        assert.equal(res.removed, false, 'case-variant path does not exist on a case-sensitive filesystem');
      });
      assert.equal(fs.existsSync(spec), true);
    } else {
      withPlatform('darwin', () => {
        const res = removeProjectSpecKit(dir.toUpperCase());
        assert.equal(res.removed, true, 'macOS cleanup removes .specify via case-variant project path');
      });
      assert.equal(fs.existsSync(spec), false);
    }
  } finally { rmDir(dir); }
});

test('dashboard Spec Kit guard accepts case-variant projectDir on macOS', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p163dash-'));
  const prevHome = process.env.MARINA_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p163home-'));
  process.env.MARINA_HOME = home;
  let dash = null; let marina = null;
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
    const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) });
    const init = await post('/api/spec-kit/init', { confirm: true });
    assert.equal(init.status, 200);
    const spec = await post('/api/spec-kit/create', { kind: 'feature', title: 'MacOS case guard', confirm: true });
    assert.equal(spec.status, 200);
    const feature = (await spec.json()).feature;
    const plan = await post('/api/spec-kit/advance', { step: 'plan', feature, confirm: true });
    assert.equal(plan.status, 200);
    const tasks = await post('/api/spec-kit/advance', { step: 'tasks', feature, confirm: true });
    assert.equal(tasks.status, 200);

    // Simulate macOS with a case-variant projectDir in the request.
    await withPlatformAsync('darwin', async () => {
      const r = await post('/api/spec-kit/advance', { step: 'analyze', feature, projectDir: dir.toUpperCase(), confirm: true });
      assert.equal(r.status, 200, 'case-variant projectDir accepted on macOS');
    });
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir); rmDir(home);
  }
});
