'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateConfig, loadConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('validateConfig: accepts defaults, reports clear errors', () => {
  assert.equal(validateConfig({ version: 1, dashboard: { host: '127.0.0.1', port: 4310 }, adapters: { filesystem: { enabled: true, roots: ['/tmp'] } }, policy: { default: 'allow', perTool: {} } }).ok, true);
  const bad = validateConfig({
    version: 2,
    dashboard: { port: 70000 },
    adapters: { Bad_ID: { enabled: 'yes', roots: 'nope', args: [1] } },
    policy: { default: 'maybe', perTool: { x: { allow: 'y', deny: 'nope', timeoutMs: 1 } } },
    audit: { enabled: 'yes' },
    secrets: { files: 'one.env' },
  });
  assert.equal(bad.ok, false);
  const joined = bad.errors.join('\n');
  for (const needle of ['version must be 1', 'dashboard.port', 'adapter id "Bad_ID"', 'enabled must be boolean', 'roots must be an array', 'args must be an array', 'policy.default', 'allow must be boolean', 'deny must be an array', 'timeoutMs', 'audit.enabled', 'secrets.files']) {
    assert.ok(joined.includes(needle), 'missing error: ' + needle + '\n' + joined);
  }
});

test('loadConfig: invalid file fails with clear message; valid file loads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p4-'));
  const badPath = path.join(dir, 'bad.json');
  fs.writeFileSync(badPath, JSON.stringify({ version: 1, dashboard: { port: -1 } }));
  assert.throws(() => loadConfig({ config: badPath }), /Invalid marina config.*dashboard\.port/s);
  const goodPath = path.join(dir, 'good.json');
  fs.writeFileSync(goodPath, JSON.stringify({ version: 1, projectDir: dir, dashboard: { port: 4311 }, adapters: { filesystem: { enabled: true, roots: ['.'] } }, policy: { default: 'deny', perTool: {} } }));
  const { config } = loadConfig({ config: goodPath });
  assert.equal(config.dashboard.port, 4311);
  assert.equal(config.policy.default, 'deny');
  rmDir(dir);
});

test('updateAdapterConfig: active adapter restarts with new roots and persists', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p4b-'));
  const dirA = path.join(root, 'a'), dirB = path.join(root, 'b');
  fs.mkdirSync(dirA); fs.mkdirSync(dirB);
  fs.writeFileSync(path.join(dirA, 'a.txt'), 'A', 'utf8');
  fs.writeFileSync(path.join(dirB, 'b.txt'), 'B', 'utf8');
  const cfgPath = path.join(root, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dirA,
    adapters: { filesystem: { enabled: true, roots: [dirA] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dirA, configPath: cfgPath, log: () => {} });
  try {
    await marina.init();
    const before = await marina.call('filesystem_read_file', { path: path.join(dirA, 'a.txt') });
    assert.equal(before.content[0].text, 'A');
    const blockedBefore = await marina.call('filesystem_read_file', { path: path.join(dirB, 'b.txt') });
    assert.equal(blockedBefore.isError, true);

    const st = await marina.updateAdapterConfig('filesystem', { roots: [dirB] });
    assert.equal(st.status, 'ready');
    const after = await marina.call('filesystem_read_file', { path: path.join(dirB, 'b.txt') });
    assert.equal(after.content[0].text, 'B');
    const blockedAfter = await marina.call('filesystem_read_file', { path: path.join(dirA, 'a.txt') });
    assert.equal(blockedAfter.isError, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).adapters.filesystem.roots, [dirB]);

    await assert.rejects(() => marina.updateAdapterConfig('filesystem', { bogusKey: 1 }), /unsupported adapter config key/);
    await assert.rejects(() => marina.updateAdapterConfig('filesystem', { roots: 'not-array' }), /roots must be an array/);
    await assert.rejects(() => marina.updateAdapterConfig('nope', { roots: [] }), /no adapter manifest/);
  } finally {
    marina.stop(); rmDir(root);
  }
});

test('dashboard: adapter config API updates roots and rejects bad payloads', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p4c-'));
  const dirA = path.join(root, 'a'), dirB = path.join(root, 'b');
  fs.mkdirSync(dirA); fs.mkdirSync(dirB);
  fs.writeFileSync(path.join(dirB, 'b.txt'), 'fromB', 'utf8');
  const cfgPath = path.join(root, 'marina.config.json');
  const cfg = { version: 1, projectDir: dirA, adapters: { filesystem: { enabled: true, roots: [dirA] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dirA, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const base = dash.url;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const ok = await (await post('/api/adapters/filesystem/config', { config: { roots: [dirB] } })).json();
    assert.equal(ok.ok, true);
    assert.equal(ok.adapter.status, 'ready');
    const call = await (await post('/api/call', { tool: 'filesystem_read_file', args: { path: path.join(dirB, 'b.txt') } })).json();
    assert.equal(call.result.content[0].text, 'fromB');
    assert.equal((await post('/api/adapters/filesystem/config', { config: { bogus: 1 } })).status, 400);
    assert.equal((await post('/api/adapters/filesystem/config', {})).status, 400);
    assert.equal((await post('/api/adapters/nope/config', { config: {} })).status, 400);
  } finally {
    await dash.close(); marina.stop(); rmDir(root);
  }
});

test('CLI export: generic snippet and claude config file include marina mcp', () => {
  const g = spawnSync(process.execPath, [BIN, 'export', 'generic'], { encoding: 'utf8' });
  assert.equal(g.status, 0, g.stderr);
  const parsed = JSON.parse(g.stdout);
  assert.ok(Array.isArray(parsed.mcpServers.marina.args));
  assert.equal(parsed.mcpServers.marina.args[1], 'mcp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-exp-'));
  const out = path.join(dir, 'claude_desktop_config.json');
  fs.writeFileSync(out, JSON.stringify({ mcpServers: { other: { command: 'x', args: [] } } }));
  const c = spawnSync(process.execPath, [BIN, 'export', 'claude', '--out', out], { encoding: 'utf8' });
  assert.equal(c.status, 0, c.stderr);
  const file = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.ok(file.mcpServers.other, 'existing servers preserved');
  assert.ok(file.mcpServers.marina);
  assert.equal(file.mcpServers.marina.args[1], 'mcp');
  rmDir(dir);
});
