'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const audit = require('../src/audit');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('audit: MARINA_HOME isolation + redaction of secrets in args and messages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-audit-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  try {
    assert.equal(audit.auditDir(), path.join(dir, 'audit'));
    audit.record({
      ts: new Date().toISOString(), adapter: 'x', tool: 't', status: 'ok', durationMs: 1,
      args: audit.redact({ token: 'super-secret-token', nested: { apiKey: 'k', note: 'Bearer abcdefgh12345' }, query: 'hello' }),
    });
    const rows = audit.tail(10);
    assert.equal(rows.length, 1);
    const line = JSON.stringify(rows[0]);
    assert.ok(!line.includes('super-secret-token'), 'token value leaked');
    assert.ok(!line.includes('abcdefgh12345'), 'bearer token leaked');
    assert.equal(rows[0].args.token, '[redacted]');
    assert.equal(rows[0].args.nested.apiKey, '[redacted]');
    assert.equal(rows[0].args.query, 'hello');
    assert.ok(fs.existsSync(path.join(dir, 'audit')), 'audit written under MARINA_HOME');
  } finally {
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir);
  }
});

test('dashboard: secret files API persists + reloads secrets; envVars redacted in config API', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p5-'));
  const envFile = path.join(root, 'marina.env');
  fs.writeFileSync(envFile, 'MY_API_TOKEN=secret-value-123\n', 'utf8');
  const cfgPath = path.join(root, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: root,
    adapters: { filesystem: { enabled: true, roots: [root], envNames: ['MY_API_TOKEN'], envVars: { INLINE_SECRET: 'x' } } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    secrets: { files: [] },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: root, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const base = dash.url;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const env0 = await (await fetch(base + '/api/secrets')).json();
    const before = env0.env.find((e) => e.id === 'filesystem').requires.find((r) => r.name === 'MY_API_TOKEN');
    assert.equal(before.set, false);

    const saved = await (await post('/api/config/secrets', { files: [envFile] })).json();
    assert.equal(saved.ok, true);
    assert.equal(saved.files.length, 1);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.deepEqual(onDisk.secrets.files, [envFile]);

    const env1 = await (await fetch(base + '/api/secrets')).json();
    const after = env1.env.find((e) => e.id === 'filesystem').requires.find((r) => r.name === 'MY_API_TOKEN');
    assert.equal(after.set, true);
    assert.ok(!JSON.stringify(env1).includes('secret-value-123'), 'secret value must never appear');

    const cfgRes = await (await fetch(base + '/api/config')).json();
    assert.deepEqual(cfgRes.config.secrets.files, [envFile]);
    assert.equal(cfgRes.config.adapters.filesystem.envVars.INLINE_SECRET, '[redacted]');

    assert.equal((await post('/api/config/secrets', { files: 'not-array' })).status, 400);
    assert.equal((await post('/api/config/secrets', { files: [''] })).status, 400);

    const page = await (await fetch(base + '/')).text();
    assert.match(page, /Secret env files/);
  } finally {
    await dash.close(); marina.stop(); rmDir(root);
  }
});

test('CLI validate: nonzero + clear errors for invalid, 0 for valid', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-val-'));
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, JSON.stringify({ version: 1, dashboard: { port: 99999 } }));
  const r1 = spawnSync(process.execPath, [BIN, 'validate', '--config', bad], { encoding: 'utf8' });
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /dashboard\.port/);
  const good = path.join(dir, 'good.json');
  fs.writeFileSync(good, JSON.stringify({ version: 1, adapters: { filesystem: { enabled: true, roots: ['.'] } } }));
  const r2 = spawnSync(process.execPath, [BIN, 'validate', '--config', good], { encoding: 'utf8' });
  assert.equal(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /valid/);
  rmDir(dir);
});
