'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { envRequirements } = require('../src/secrets');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('envRequirements counts adapter config envVars as set', () => {
  const manifest = { env: ['GITHUB_PERSONAL_ACCESS_TOKEN', 'OPTIONAL_TOKEN?'] };
  const before = envRequirements(manifest, { envVars: {} }, {});
  assert.equal(before.find((x) => x.name === 'GITHUB_PERSONAL_ACCESS_TOKEN').set, false);
  assert.equal(before.find((x) => x.name === 'OPTIONAL_TOKEN').set, false);
  const after = envRequirements(manifest, { envVars: { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_value', OPTIONAL_TOKEN: 'x' } }, {});
  assert.equal(after.find((x) => x.name === 'GITHUB_PERSONAL_ACCESS_TOKEN').set, true);
  assert.equal(after.find((x) => x.name === 'OPTIONAL_TOKEN').set, true);
  // secrets files / process env still work
  const viaSecrets = envRequirements(manifest, {}, { GITHUB_PERSONAL_ACCESS_TOKEN: 'from-file' });
  assert.equal(viaSecrets.find((x) => x.name === 'GITHUB_PERSONAL_ACCESS_TOKEN').set, true);
});

test('environment requirements can be set, updated and cleared via /api/env/set', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p32-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir,
    dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { 'db-query': { enabled: true } },
    policy: { default: 'allow', perTool: {} },
    audit: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = path.join(root, 'home'); fs.mkdirSync(process.env.MARINA_HOME, { recursive: true });
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = async (p, body) => {
    const r = await fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    let sec = await (await fetch(dash.url + '/api/secrets')).json();
    let row = sec.env.find((a) => a.id === 'db-query');
    assert.ok(row, 'db-query env row present');
    assert.equal(row.requires.find((e) => e.name === 'DATABASE_URL').set, false);

    const set = await post('/api/env/set', { adapter: 'db-query', name: 'DATABASE_URL', value: 'postgres://user:secret@localhost:5432/db' });
    assert.equal(set.status, 200);
    assert.equal(set.body.ok, true);
    sec = await (await fetch(dash.url + '/api/secrets')).json();
    row = sec.env.find((a) => a.id === 'db-query');
    assert.equal(row.requires.find((e) => e.name === 'DATABASE_URL').set, true);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.adapters['db-query'].envVars.DATABASE_URL, 'postgres://user:secret@localhost:5432/db');
    // env/get is masked by default; the raw value requires explicit reveal:true.
    const masked = await post('/api/env/get', { adapter: 'db-query', name: 'DATABASE_URL' });
    assert.equal(masked.status, 200);
    assert.equal(masked.body.set, true);
    assert.equal(masked.body.value, '[redacted]');
    assert.equal(masked.body.revealed, false);
    const got = await post('/api/env/get', { adapter: 'db-query', name: 'DATABASE_URL', reveal: true });
    assert.equal(got.status, 200);
    assert.equal(got.body.set, true);
    assert.equal(got.body.value, 'postgres://user:secret@localhost:5432/db');
    assert.equal(got.body.source, 'adapter');
    assert.equal(got.body.revealed, true);
    const undeclared = await post('/api/env/get', { adapter: 'db-query', name: 'UNRELATED_SECRET' });
    assert.equal(undeclared.status, 400);
    // Redacted in config API
    const view = await (await fetch(dash.url + '/api/config')).json();
    assert.equal(view.config.adapters['db-query'].envVars.DATABASE_URL, '[redacted]');

    const clear = await post('/api/env/set', { adapter: 'db-query', name: 'DATABASE_URL', value: null });
    assert.equal(clear.status, 200);
    sec = await (await fetch(dash.url + '/api/secrets')).json();
    row = sec.env.find((a) => a.id === 'db-query');
    assert.equal(row.requires.find((e) => e.name === 'DATABASE_URL').set, false);
    const onDisk2 = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk2.adapters['db-query'].envVars.DATABASE_URL, undefined);
    const gotCleared = await post('/api/env/get', { adapter: 'db-query', name: 'DATABASE_URL' });
    assert.equal(gotCleared.status, 200);
    assert.equal(gotCleared.body.set, false);
    assert.equal(gotCleared.body.value, null);

    const badName = await post('/api/env/set', { adapter: 'db-query', name: 'bad name', value: 'x' });
    assert.equal(badName.status, 400);
    const badAdapter = await post('/api/env/set', { adapter: 'nope', name: 'DATABASE_URL', value: 'x' });
    assert.equal(badAdapter.status, 400);
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('environment requirements UI exposes Set/Update/Clear actions and help', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-env-set.js' }));
  for (const needle of [
    'data-act="env-edit"', 'data-act="env-clear"', 'data-act="env-info"', 'class="info-btn"',
    'function openEnvModal(', 'function openEnvInfo(', '/api/env/set', '/api/env/get',
    'Set value', 'Update', 'Clear', 'How to set:', 'envValueInput', 'envRevealBtn', 'envSaveBtn',
    'Enter value for ', 'Save &amp; apply', '<th>Action</th>', 'type="password"',
    'function envSourceLabel(', 'envSourceNote', 'Loading current value', 'secret-file', 'process environment',
    'Currently loaded from adapter settings',
    'function envFormat(', 'Expected format:', 'Example: ',
    'PostgreSQL connection URL', 'postgresql://user:password@127.0.0.1:5432/database',
    'GitHub personal access token', 'ghp_', 'Context7 API key', 'Absolute path to the Flutter SDK folder',
    'Docker daemon endpoint URL', 'Single-line secret string', 'env-format-box',
    'const infoTitle=\'Format: \'', 'aria-label="Show format and example for ',
  ]) assert.ok(html.includes(needle), 'env UI missing ' + needle);
});
