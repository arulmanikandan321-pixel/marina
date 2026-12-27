'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseEnvText, loadSecrets, envRequirements } = require('../src/secrets');
const { recordCrash, healthyState, MAX_CRASHES, WINDOW_MS } = require('../src/supervisorUtils');
const { HttpMcpClient } = require('../src/httpMcp');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { createFakeHttpMcp } = require('../fixtures/fake-http-mcp-server');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* Windows child cwd may linger briefly */ }
}

test('secrets: dotenv parsing, merging files, env requirements', () => {
  const parsed = parseEnvText([
    '# comment',
    'A=plain',
    'export B="line\\nvalue"',
    "C='single # not comment'",
    'D=with # trailing comment',
    'invalid line without equals',
    'E=',
  ].join('\n'));
  assert.deepEqual(parsed, { A: 'plain', B: 'line\nvalue', C: 'single # not comment', D: 'with', E: '' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-sec-'));
  const f1 = path.join(dir, 'one.env');
  const f2 = path.join(dir, 'two.env');
  fs.writeFileSync(f1, 'X=1\nY=2\n');
  fs.writeFileSync(f2, 'Y=over\n');
  const merged = loadSecrets({ secrets: { files: [f1, f2] } });
  assert.deepEqual(merged, { X: '1', Y: 'over' });
  process.env.__MARINA_TEST_ENV = 'yes';
  const reqs = envRequirements({ env: ['X', 'MISSING?'] }, { envNames: ['__MARINA_TEST_ENV'] }, merged);
  assert.deepEqual(reqs, [
    { name: 'X', optional: false, set: true, source: 'secret-file' },
    { name: 'MISSING', optional: true, set: false, source: null },
    { name: '__MARINA_TEST_ENV', optional: false, set: true, source: 'process' },
  ]);
  delete process.env.__MARINA_TEST_ENV;
  rmDir(dir);
});

test('supervisorUtils: crash backoff + quarantine after MAX_CRASHES in window', () => {
  let st = healthyState();
  let now = 1000000;
  st = recordCrash(st, now);
  assert.equal(st.quarantined, false);
  assert.equal(st.delayMs, 500);
  st = recordCrash(st, now + 1000);
  assert.equal(st.delayMs, 1000);
  st = recordCrash(st, now + 2000);
  assert.equal(st.attempts, MAX_CRASHES);
  assert.equal(st.quarantined, true);
  // A crash after the window resets the counter.
  const later = recordCrash({ attempts: 2, firstCrashAt: now }, now + WINDOW_MS + 1);
  assert.equal(later.attempts, 1);
  assert.equal(later.quarantined, false);
  assert.equal(later.delayMs, 500);
});

test('httpMcp: initialize, tools/list (JSON) and tools/call (SSE + session header)', async () => {
  const fake = await createFakeHttpMcp();
  try {
    const c = new HttpMcpClient('remote', fake.url, { headers: { 'x-test': '1' } });
    const init = await c.initialize();
    assert.equal(init.serverInfo.name, 'fake-remote');
    assert.equal(c.sessionId, 'sess-test-1');
    const tools = await c.listTools();
    assert.deepEqual(tools.map((t) => t.name), ['ping']);
    const res = await c.callTool('ping', { text: 'hi' });
    assert.equal(res.content[0].text, 'remote:hi:sess-test-1');
  } finally { await fake.close(); }
});

test('router: remote-http adapter from manifest is started and callable', async () => {
  const fake = await createFakeHttpMcp();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-rem-'));
  const adaptersDir = path.join(dir, 'adapters');
  fs.mkdirSync(adaptersDir);
  fs.writeFileSync(path.join(adaptersDir, 'remote.json'), JSON.stringify({
    id: 'remote', name: 'Remote fake', type: 'remote-http',
    source: { url: fake.url, license: 'test' }, launch: { command: 'remote', args: [fake.url] },
    env: [], risk: 'low', distribution: 'hosted-terms', defaultEnabled: false, notes: 'test',
  }));
  const marina = new Marina({
    projectDir: dir,
    adapters: { remote: { enabled: true } },
    policy: { default: 'allow', perTool: {} },
    audit: { enabled: false },
  }, { adaptersDir, log: () => {} });
  try {
    await marina.init();
    const st = marina.status().find((a) => a.id === 'remote');
    assert.equal(st.status, 'ready', JSON.stringify(st));
    assert.equal(st.kind, 'http');
    assert.ok(marina.listTools().some((t) => t.name === 'remote_ping'));
    const res = await marina.call('remote_ping', { text: 'yo' });
    assert.equal(res.content[0].text, 'remote:yo:sess-test-1');
  } finally {
    marina.stop();
    await fake.close();
    rmDir(dir);
  }
});

test('dashboard APIs: policy get/save (+ invalid rejected + persisted), secrets, call, audit export', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-dash-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'dash', 'utf8');
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir,
    dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} },
    audit: { enabled: true },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const base = dash.url;
    const status = await (await fetch(base + '/api/status')).json();
    assert.equal(status.ok, true);
    assert.equal(status.adapters[0].status, 'ready');

    const tools = await (await fetch(base + '/api/tools')).json();
    assert.ok(tools.tools.some((t) => t.name === 'filesystem_read_file'));

    const call = await (await fetch(base + '/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'filesystem_read_file', args: { path: path.join(dir, 'a.txt') } }) })).json();
    assert.equal(call.result.content[0].text, 'dash');

    const sec = await (await fetch(base + '/api/secrets')).json();
    assert.equal(sec.ok, true);
    assert.ok(Array.isArray(sec.env));

    // invalid policy rejected
    const bad = await fetch(base + '/api/policy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ policy: { default: 'maybe' } }) });
    assert.equal(bad.status, 400);

    // valid policy persists to the config file
    const good = await fetch(base + '/api/policy', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ policy: { default: 'allow', perTool: { 'filesystem_write_file': { requireConfirm: true } } } }) });
    const goodBody = await good.json();
    assert.equal(good.status, 200);
    assert.equal(goodBody.persisted, true);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.deepEqual(onDisk.policy.perTool, { 'filesystem_write_file': { requireConfirm: true } });

    // policy takes effect immediately for new calls
    const denied = await (await fetch(base + '/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'filesystem_write_file', args: { path: path.join(dir, 'b.txt'), content: 'x' } }) })).json();
    assert.equal(denied.result.isError, true);
    assert.match(denied.result.content[0].text, /Confirmation required/);

    const auditRes = await fetch(base + '/api/audit/export');
    assert.equal(auditRes.status, 200);
    const text = await auditRes.text();
    assert.match(text, /filesystem/);

    const page = await fetch(base + '/');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Policy \(JSON\)/);
  } finally {
    await dash.close();
    marina.stop();
    rmDir(dir);
  }
});
