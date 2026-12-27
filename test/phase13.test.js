'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { createMcpHandler, startMcpHttp } = require('../src/mcpServer');
const { HttpMcpClient } = require('../src/httpMcp');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('memory adapter: save/list/get/delete + MCP resources + recall prompt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p13-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  const marina = new Marina({ projectDir: dir, adapters: { memory: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    assert.equal(marina.status()[0].status, 'ready');
    const saved = await marina.call('memory_save', { title: 'Deploy notes', content: 'Marina deploy uses port 4310 and alpha flag', tags: ['ops', 'Marina'] });
    assert.ok(!saved.isError);
    const { id } = JSON.parse(saved.content[0].text);
    assert.match(id, /^mem_/);
    const saved2 = await marina.call('memory_save', { id, title: 'Deploy notes v2', content: 'Marina deploy uses port 4310 and beta flag', tags: ['ops'] });
    assert.equal(JSON.parse(saved2.content[0].text).id, id);
    const list = JSON.parse((await marina.call('memory_list', { query: 'beta' })).content[0].text);
    assert.equal(list.length, 1);
    assert.equal(list[0].title, 'Deploy notes v2');
    const listTag = JSON.parse((await marina.call('memory_list', { tag: 'ops' })).content[0].text);
    assert.equal(listTag.length, 1);
    const got = JSON.parse((await marina.call('memory_get', { id })).content[0].text);
    assert.match(got.content, /beta flag/);
    assert.ok(fs.existsSync(path.join(dir, 'memory.json')), 'stored under MARINA_HOME');

    // Resources
    const res = marina.listResources();
    assert.equal(res.length, 1);
    assert.match(res[0].uri, /^marina:\/\/memory\/memory%3A%2F%2Fmem_/);
    const rr = await marina.readResource(res[0].uri);
    assert.equal(rr.contents[0].uri, res[0].uri);
    assert.match(rr.contents[0].text, /beta flag/);
    assert.equal(await marina.readResource('marina://memory/memory%3A%2F%2Fnope'), null);
    // Prompts
    const prompts = marina.listPrompts();
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].name, 'memory_recall');
    const pr = await marina.getPrompt('memory_recall', { query: 'beta' });
    const prLegacy = await marina.getPrompt('memory__recall', { query: 'beta' });
    assert.equal(prLegacy.messages[0].content.text, pr.messages[0].content.text);
    assert.match(pr.messages[0].content.text, /beta flag/);
    const prNone = await marina.getPrompt('memory_recall', { query: 'zzzznotfound' });
    assert.match(prNone.messages[0].content.text, /No matching/);
    assert.equal(await marina.getPrompt('memory_nope', {}), null);

    // Delete
    const del = await marina.call('memory_delete', { id });
    assert.match(del.content[0].text, /deleted/);
    assert.equal(marina.listResources().length, 0);
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir);
  }
});

test('external stdio adapter resources/prompts are namespaced and proxied', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p13b-'));
  const adaptersDir = path.join(dir, 'adapters');
  fs.mkdirSync(adaptersDir);
  fs.writeFileSync(path.join(adaptersDir, 'fake.json'), JSON.stringify({
    id: 'fake', name: 'Fake', type: 'external-pypi', source: { pkg: 'fake', version: '0.0.1', license: 'MIT' },
    launch: { command: process.execPath, args: [path.join(__dirname, '..', 'fixtures', 'fake-mcp-server.js')] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false, notes: 'test',
  }));
  const marina = new Marina({ projectDir: dir, adapters: { fake: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, prompts: { disabled: [] } }, { adaptersDir, log: () => {} });
  try {
    await marina.init();
    const res = marina.listResources();
    assert.ok(res.some((r) => r.uri === 'marina://fake/fake%3A%2F%2Fdoc1'));
    const read = await marina.readResource('marina://fake/fake%3A%2F%2Fdoc1');
    assert.equal(read.contents[0].text, 'resource-content-for:fake://doc1');
    assert.equal(read.contents[0].uri, 'marina://fake/fake%3A%2F%2Fdoc1');
    const prompts = marina.listPrompts();
    assert.ok(prompts.some((p) => p.name === 'fake_hello'));
    const gp = await marina.getPrompt('fake_hello', { who: 'marina' });
    assert.equal(gp.messages[0].content.text, 'hello marina');
  } finally {
    marina.stop(); rmDir(dir);
  }
});

test('MCP handler + HTTP MCP expose resources/prompts and advertise capabilities', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p13c-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  const marina = new Marina({ projectDir: dir, adapters: { memory: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
  await marina.init();
  const saved = await marina.call('memory_save', { title: 'Note A', content: 'remember this value' });
  const id = JSON.parse(saved.content[0].text).id;
  const srv = await startMcpHttp(marina, { port: 0 });
  try {
    const h = createMcpHandler(marina);
    const init = await h.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    assert.ok(init.result.capabilities.tools);
    assert.ok(init.result.capabilities.resources);
    assert.ok(init.result.capabilities.prompts);
    const rl = await h.handleMessage({ jsonrpc: '2.0', id: 2, method: 'resources/list' });
    assert.equal(rl.result.resources.length, 1);
    const uri = rl.result.resources[0].uri;
    const rd = await h.handleMessage({ jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri } });
    assert.match(rd.result.contents[0].text, /remember this value/);
    const badRead = await h.handleMessage({ jsonrpc: '2.0', id: 4, method: 'resources/read', params: { uri: 'marina://memory/memory%3A%2F%2Fmissing' } });
    assert.equal(badRead.error.code, -32602);
    const pl = await h.handleMessage({ jsonrpc: '2.0', id: 5, method: 'prompts/list' });
    assert.equal(pl.result.prompts[0].name, 'memory_recall');
    const pg = await h.handleMessage({ jsonrpc: '2.0', id: 6, method: 'prompts/get', params: { name: 'memory_recall', arguments: { query: 'remember' } } });
    assert.match(pg.result.messages[0].content.text, /remember this value/);
    const badPrompt = await h.handleMessage({ jsonrpc: '2.0', id: 7, method: 'prompts/get', params: { name: 'memory_missing' } });
    assert.equal(badPrompt.error.code, -32602);

    // Over HTTP with our client.
    const c = new HttpMcpClient('marina', srv.url);
    await c.initialize();
    const resources = await c.listResources();
    assert.equal(resources.length, 1);
    const one = await c.readResource(resources[0].uri);
    assert.match(one.contents[0].text, /remember this value/);
    const prompts = await c.listPrompts();
    assert.ok(prompts.some((p) => p.name === 'memory_recall'));
    const got = await c.getPrompt('memory_recall', { query: 'remember' });
    assert.match(got.messages[0].content.text, /remember this value/);
    assert.ok(id);
  } finally {
    await srv.close();
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir);
  }
});

test('dashboard APIs: resources/prompts/read/get + stats counters', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p13d-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  fs.writeFileSync(path.join(dir, 'x.txt'), 'x', 'utf8');
  const marina = new Marina({ projectDir: dir, adapters: { filesystem: { enabled: true, roots: [dir] }, memory: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
  await marina.init();
  await marina.call('memory_save', { title: 'Dash note', content: 'dashboard resource content' });
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const base = dash.url;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const resList = await (await fetch(base + '/api/resources')).json();
    assert.equal(resList.resources.length, 1);
    const prList = await (await fetch(base + '/api/prompts')).json();
    assert.ok(prList.prompts.some((p) => p.name === 'memory_recall'), 'memory_recall prompt listed: ' + prList.prompts.map((p) => p.name).join(','));
    const rr = await (await post('/api/resource/read', { uri: resList.resources[0].uri })).json();
    assert.match(rr.result.contents[0].text, /dashboard resource content/);
    assert.equal((await post('/api/resource/read', { uri: 'marina://memory/memory%3A%2F%2Fnope' })).status, 404);
    assert.equal((await post('/api/resource/read', {})).status, 400);
    const pg = await (await post('/api/prompt/get', { name: 'memory_recall', args: { query: 'dashboard' } })).json();
    assert.match(pg.result.messages[0].content.text, /dashboard resource content/);
    assert.equal((await post('/api/prompt/get', { name: 'memory_none' })).status, 404);
    assert.equal((await post('/api/prompt/get', {})).status, 400);

    const st0 = await (await fetch(base + '/api/status')).json();
    assert.equal(st0.stats.calls, 0);
    assert.equal(st0.resources, 1);
    assert.equal(st0.prompts, 2); // filesystem_inspect_folder + memory_recall
    const callOk = await post('/api/call', { tool: 'filesystem_read_file', args: { path: path.join(dir, 'x.txt') } });
    assert.equal(callOk.status, 200);
    const callErr = await post('/api/call', { tool: 'nope__nope', args: {} });
    assert.equal(callErr.status, 200);
    const st1 = await (await fetch(base + '/api/status')).json();
    assert.equal(st1.stats.calls, 2);
    assert.equal(st1.stats.errors, 1);
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir);
  }
});
