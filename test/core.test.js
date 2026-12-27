'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const policy = require('../src/policy');
const { Marina } = require('../src/router');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* Windows may still hold a child cwd briefly */ }
}

function tmpProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-test-'));
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'hello marina\n', 'utf8');
  return dir;
}

test('policy: default allow/deny, per-tool rules, argsDeny, confirm', () => {
  assert.equal(policy.evaluate({ default: 'allow' }, 'a', 't', {}).allowed, true);
  assert.equal(policy.evaluate({ default: 'deny' }, 'a', 't', {}).allowed, false);
  assert.equal(policy.evaluate({ default: 'allow', perTool: { 'a__t': { allow: false } } }, 'a', 't', {}).allowed, false);
  assert.equal(policy.evaluate({ default: 'allow', perTool: { 'a.t': { deny: ['t'] } } }, 'a', 't', {}).allowed, false);
  assert.equal(policy.evaluate({ default: 'allow', perTool: { 'a__t': { argsDeny: ['rm -rf'] } } }, 'a', 't', { c: 'rm -rf /' }).allowed, false);
  const p = policy.evaluate({ default: 'allow', perTool: { 'a__t': { requireConfirm: true } } }, 'a', 't', {});
  assert.equal(p.allowed, true);
  assert.equal(p.requireConfirm, true);
});

test('own filesystem adapter is root-scoped and writes/reads inside roots only', async () => {
  const dir = tmpProject();
  const marina = new Marina({ projectDir: dir, mode: 'editing', adapters: { filesystem: { enabled: true, roots: [dir] } }, policy: { default: 'allow', perTool: {} } }, { log: () => {} });
  await marina.init();
  const tools = marina.listTools().map((t) => t.name);
  for (const n of ['filesystem_read_file', 'filesystem_write_file', 'filesystem_list_dir', 'filesystem_stat', 'filesystem_search']) {
    assert.ok(tools.includes(n), 'missing ' + n);
  }
  const read = await marina.call('filesystem_read_file', { path: path.join(dir, 'hello.txt') });
  assert.equal(read.isError, undefined);
  assert.match(read.content[0].text, /hello marina/);

  const outside = path.resolve(dir, '..', 'outside.txt');
  fs.writeFileSync(outside, 'secret', 'utf8');
  const blocked = await marina.call('filesystem_read_file', { path: outside });
  assert.equal(blocked.isError, true);
  assert.match(blocked.content[0].text, /outside allowed roots/);

  const wrote = await marina.call('filesystem_write_file', { path: path.join(dir, 'sub', 'new.txt'), content: 'abc' });
  assert.equal(wrote.isError, undefined);
  assert.equal(fs.readFileSync(path.join(dir, 'sub', 'new.txt'), 'utf8'), 'abc');

  const esc = await marina.call('filesystem_write_file', { path: path.join(dir, '..', 'escape.txt'), content: 'x' });
  assert.equal(esc.isError, true);
  marina.stop();
  rmDir(dir);
  fs.rmSync(outside, { force: true });
});

test('router: unknown tools, policy deny and requireConfirm/__confirm', async () => {
  const dir = tmpProject();
  const marina = new Marina({
    projectDir: dir,
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {
      'filesystem_write_file': { requireConfirm: true },
      'filesystem_stat': { allow: false },
    } },
  }, { log: () => {} });
  await marina.init();
  const unknown = await marina.call('nope__nope', {});
  assert.equal(unknown.isError, true);
  assert.match(unknown.content[0].text, /Unknown tool/);

  const denied = await marina.call('filesystem_stat', { path: dir });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /Denied by Marina policy/);

  const needConfirm = await marina.call('filesystem_write_file', { path: path.join(dir, 'c.txt'), content: 'z' });
  assert.equal(needConfirm.isError, true);
  assert.match(needConfirm.content[0].text, /Confirmation required/);
  assert.equal(fs.existsSync(path.join(dir, 'c.txt')), false);

  const confirmed = await marina.call('filesystem_write_file', { path: path.join(dir, 'c.txt'), content: 'z', __confirm: true });
  assert.equal(confirmed.isError, undefined);
  assert.equal(fs.readFileSync(path.join(dir, 'c.txt'), 'utf8'), 'z');
  marina.stop();
  rmDir(dir);
});

test('router: git-own adapter runs git in the project dir', async () => {
  const dir = tmpProject();
  const marina = new Marina({ projectDir: dir, adapters: { 'git-own': { enabled: true } } }, { log: () => {} });
  await marina.init();
  const status = await marina.call('git_own_status', {});
  // Either git works (ok) or git is not installed (isError) — never crash the host.
  assert.equal(typeof status.content[0].text, 'string');
  marina.stop();
  rmDir(dir);
});

test('supervisor: external stdio MCP adapter is spawned, listed and called', async () => {
  const dir = tmpProject();
  const adaptersDir = path.join(dir, 'adapters');
  fs.mkdirSync(adaptersDir, { recursive: true });
  fs.writeFileSync(path.join(adaptersDir, 'fake.json'), JSON.stringify({
    id: 'fake', name: 'Fake', type: 'external-pypi',
    source: { pkg: 'fake', version: '0.0.1', license: 'MIT' },
    launch: { command: process.execPath, args: [path.join(__dirname, '..', 'fixtures', 'fake-mcp-server.js')] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false, notes: 'test fixture',
  }));
  const marina = new Marina({
    projectDir: dir,
    adapters: { fake: { enabled: true } },
    policy: { default: 'allow', perTool: {} },
  }, { adaptersDir, log: () => {} });
  await marina.init();
  const st = marina.status().find((a) => a.id === 'fake');
  assert.equal(st.status, 'ready', 'adapter should be ready: ' + JSON.stringify(st));
  const tools = marina.listTools();
  assert.ok(tools.some((t) => t.name === 'fake_echo'));
  const res = await marina.call('fake_echo', { text: 'hi' });
  assert.equal(res.content[0].text, 'echo:hi');
  marina.stop();
  rmDir(dir);
});

test('mcp server handler: initialize, tools/list, tools/call', async () => {
  const { createMcpHandler } = require('../src/mcpServer');
  const dir = tmpProject();
  const marina = new Marina({ projectDir: dir, adapters: { filesystem: { enabled: true, roots: [dir] } } }, { log: () => {} });
  await marina.init();
  const h = createMcpHandler(marina);
  const init = await h.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
  assert.equal(init.result.protocolVersion, '2024-11-05');
  assert.ok(init.result.capabilities.tools);
  const list = await h.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.ok(list.result.tools.some((t) => t.name === 'filesystem_read_file'));
  const call = await h.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'filesystem_read_file', arguments: { path: path.join(dir, 'hello.txt') } } });
  assert.match(call.result.content[0].text, /hello marina/);
  const notif = await h.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notif, null);
  const bad = await h.handleMessage({ jsonrpc: '2.0', id: 4, method: 'nope/nope' });
  assert.equal(bad.error.code, -32601);
  marina.stop();
  rmDir(dir);
});
