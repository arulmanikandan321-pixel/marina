'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const audit = require('../src/audit');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('executions audit fallback distinguishes confirmation/denial from real failure', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p28-'));
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  const base = Date.now();
  const rec = (i, status) => audit.record({
    ts: new Date(base + i * 1000).toISOString(), adapter: 'filesystem', tool: 'write_file',
    status, durationMs: 1, args: { path: path.join(dir, 'b.txt') },
  });
  rec(0, 'confirm_required');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: true };
  cfg.adapters = { memory: { enabled: true } };
  let marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  let dash = await startDashboard(marina, { port: 0 });
  try {
    let ex = await (await fetch(dash.url + '/api/executions')).json();
    assert.equal(ex.last.fromAudit, true);
    assert.equal(ex.last.status, 'confirmation_required');
    assert.notEqual(ex.last.status, 'failed');
    assert.match(ex.last.error, /Confirmation required/);

    rec(1, 'denied_by_policy');
    ex = await (await fetch(dash.url + '/api/executions')).json();
    assert.equal(ex.last.status, 'denied_by_policy');
    assert.match(ex.last.error, /Denied by policy/);

    rec(2, 'error');
    ex = await (await fetch(dash.url + '/api/executions')).json();
    assert.equal(ex.last.status, 'failed');
    assert.equal(ex.last.error, 'error');

    rec(3, 'ok');
    ex = await (await fetch(dash.url + '/api/executions')).json();
    assert.equal(ex.last.status, 'succeeded');
    assert.equal(ex.last.error, null);
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(home);
  }
});

test('dashboard renders semantic status labels for non-failure audit outcomes', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  for (const needle of ['Needs confirmation', 'Denied by policy', 'confirmation_required', 'denied_by_policy']) {
    assert.ok(m[1].includes(needle), 'page script missing ' + needle);
  }
});

test('npm test preload isolates MARINA_HOME from the real home directory', () => {
  const pkg = require('../package.json');
  assert.equal(pkg.scripts.test, 'node --require ./scripts/home-isolation.cjs --test');
  const setup = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'home-isolation.cjs'), 'utf8');
  assert.ok(setup.includes('marina-test-home-'));
  assert.ok(setup.includes('process.env.MARINA_HOME = isolated'));
});
