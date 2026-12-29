'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { startMcpHttp, createMcpHandler } = require('../src/mcpServer');
const { HttpMcpClient } = require('../src/httpMcp');
const { StdioMcpClient } = require('../src/mcpStdio');
const { startDashboard } = require('../src/dashboard');
const { Marina } = require('../src/router');
const { crc32 } = require('../src/lspReleases');
const { defaultConfig, loadConfig } = require('../src/config');
const presets = require('../src/presets');
const toolNames = require('../src/toolNames');
const { OWN_FACTORIES } = require('../src/own');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function runCli(args, cwd, home) {
  return spawnSync(process.execPath, [BIN, ...args], { cwd, env: { ...process.env, MARINA_HOME: home }, encoding: 'utf8', timeout: 30000 });
}
function stubMarina() {
  return {
    config: { dashboard: {} },
    projectDir: os.tmpdir(),
    listTools: () => [],
    listResources: () => [],
    listPrompts: () => [],
    readResource: async () => null,
    getPrompt: async () => null,
    call: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    currentConfigInfo: () => ({}),
    status: () => [],
    stop() {},
  };
}
function rawHttp(port, payload) {
  return new Promise((resolve) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(payload));
    let data = '';
    sock.setEncoding('utf8');
    sock.on('data', (c) => { data += c; });
    sock.on('end', () => resolve(data));
    sock.on('error', () => resolve(data));
    sock.setTimeout(4000, () => { sock.destroy(); resolve(data); });
  });
}

test('MCP HTTP: non-loopback bind without token refused (override env allowed)', async () => {
  const stub = stubMarina();
  assert.throws(() => startMcpHttp(stub, { host: '0.0.0.0', port: 0 }), /Refusing to bind the Marina MCP HTTP endpoint to non-loopback host/);
  const prev = process.env.MARINA_ALLOW_INSECURE_MCP;
  process.env.MARINA_ALLOW_INSECURE_MCP = '1';
  let srv = null;
  try {
    srv = await startMcpHttp(stub, { host: '0.0.0.0', port: 0 });
    assert.equal(srv.token, null);
  } finally {
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_ALLOW_INSECURE_MCP; else process.env.MARINA_ALLOW_INSECURE_MCP = prev;
  }
});

test('MCP HTTP: non-ASCII token of equal JS length returns 401 without crashing', async () => {
  const srv = await startMcpHttp(stubMarina(), { port: 0, token: 'abc' });
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', 'x-marina-token': 'ééé' } }, (res) => { res.resume(); resolve(res.statusCode); });
      req.on('error', reject);
      req.end('{}');
    });
    assert.equal(status, 401);
    const ok = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-marina-token': 'abc' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(ok.status, 200);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(unhandled.length, 0, 'no unhandledRejection: ' + (unhandled[0] && unhandled[0].message));
  } finally {
    process.removeListener('unhandledRejection', onUnhandled);
    await srv.close();
  }
});

test('malformed Host / request target cannot crash MCP HTTP or dashboard servers', async () => {
  const srv = await startMcpHttp(stubMarina(), { port: 0 });
  const dash = await startDashboard(stubMarina(), { port: 0 });
  try {
    const badHost = await rawHttp(srv.port, 'POST /mcp HTTP/1.1\r\nHost: [\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}');
    assert.match(badHost, /^HTTP\/1\.1 400 /);
    const badTarget = await rawHttp(srv.port, 'GET http://[ HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
    assert.match(badTarget, /^HTTP\/1\.1 400 /);
    const ping = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(ping.status, 200, 'MCP HTTP server survives bad requests');

    const badDash = await rawHttp(dash.port, 'GET / HTTP/1.1\r\nHost: [\r\nConnection: close\r\n\r\n');
    assert.match(badDash, /^HTTP\/1\.1 400 /);
    const page = await fetch(dash.url + '/');
    assert.equal(page.status, 200, 'dashboard server survives bad Host header');
    assert.match(await page.text(), /Marina/);
  } finally {
    await srv.close();
    await dash.close();
  }
});

test('JSON-RPC validation: invalid envelopes, id null, protocol negotiation, arguments type, batch, 413/415', async () => {
  const h = createMcpHandler(stubMarina());
  assert.equal((await h.handleMessage(null)).error.code, -32600);
  assert.equal((await h.handleMessage([1])).error.code, -32600);
  assert.equal((await h.handleMessage({ jsonrpc: '1.0', id: 1, method: 'ping' })).error.code, -32600);
  assert.equal((await h.handleMessage({ jsonrpc: '2.0', id: 1 })).error.code, -32600);
  const nullId = await h.handleMessage({ jsonrpc: '2.0', id: null, method: 'ping' });
  assert.ok(nullId && nullId.id === null && nullId.result && typeof nullId.result === 'object', 'id:null is a request, not a notification');
  const neg = await h.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '9999-weird' } });
  assert.equal(neg.result.protocolVersion, '2024-11-05');
  const known = await h.handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(known.result.protocolVersion, '2025-03-26');
  assert.equal((await h.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'x', arguments: [] } })).error.code, -32602);
  assert.equal((await h.handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'x', arguments: 'nope' } })).error.code, -32602);
  assert.equal((await h.handleMessage({ jsonrpc: '2.0', id: 5, method: 'prompts/get', params: { name: 'p', arguments: 'bad' } })).error.code, -32602);

  const srv = await startMcpHttp(stubMarina(), { port: 0 });
  try {
    const batch = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([1, null, { jsonrpc: '2.0', id: 5, method: 'ping' }]) });
    assert.equal(batch.status, 200);
    const items = await batch.json();
    assert.equal(items.length, 3);
    assert.equal(items[0].error.code, -32600);
    assert.equal(items[1].error.code, -32600);
    assert.equal(items[2].id, 5);
    const empty = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[]' });
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).error.code, -32600);
    const jsonp = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/jsonp' }, body: '{}' });
    assert.equal(jsonp.status, 415);
    const big = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', pad: 'x'.repeat(2 * 1024 * 1024 + 200) }) });
    assert.equal(big.status, 413);
    const bigBody = await big.json();
    assert.equal(bigBody.error.code, -32600);
    const after = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) });
    assert.equal(after.status, 200, 'server survives oversized body');
  } finally { await srv.close(); }
});

test('stdio serve: oversized line rejected with error while next message still works', async () => {
  const script = `const {serveStdio}=require(${JSON.stringify(path.join(__dirname, '..', 'src', 'mcpServer'))}); serveStdio({listTools:()=>[],listResources:()=>[],listPrompts:()=>[],readResource:async()=>null,getPrompt:async()=>null,call:async()=>({content:[]})});`;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('stdio child timeout: ' + JSON.stringify(lines))); }, 8000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => {
      buf += c;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) lines.push(JSON.parse(line));
      }
      if (lines.length >= 2) { clearTimeout(timer); resolve(); }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.write('x'.repeat(4 * 1024 * 1024 + 100) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping' }) + '\n');
  }).finally(() => { try { child.kill(); } catch (_) { /* ignore */ } });
  assert.equal(lines[0].error.code, -32600);
  assert.match(lines[0].error.message, /too large/i);
  assert.equal(lines[1].id, 7);
  assert.deepEqual(lines[1].result, {});
});

test('stdio MCP advertises tools/list_changed and notifies clients after activate_project', async () => {
  const init = await createMcpHandler(stubMarina()).handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(init.result.capabilities.tools.listChanged, true);
  const script = `const {serveStdio}=require(${JSON.stringify(path.join(__dirname, '..', 'src', 'mcpServer'))}); serveStdio({listTools:()=>[],listResources:()=>[],listPrompts:()=>[],readResource:async()=>null,getPrompt:async()=>null,call:async(tool,args)=>tool==='workspace_activate_project'&&args&&args.__confirm?{content:[{type:'text',text:'ok'}]}:{isError:true,content:[{type:'text',text:'no'}]}});`;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('stdio child timeout: ' + JSON.stringify(lines))); }, 8000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => {
      buf += c;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) lines.push(JSON.parse(line));
      }
      if (lines.length >= 3) { clearTimeout(timer); resolve(); }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workspace_activate_project', arguments: { project: 'x', __confirm: true } } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'workspace_activate_project', arguments: { project: 'y' } } }) + '\n');
  }).finally(() => { try { child.kill(); } catch (_) { /* ignore */ } });
  assert.equal(lines[0].id, 1);
  assert.equal(lines[1].method, 'notifications/tools/list_changed');
  assert.equal(lines[2].id, 2);
  assert.equal(lines[2].result.isError, true, JSON.stringify(lines));
  assert.equal(lines.length, 3, 'failed activation does not emit list_changed');
});

test('StdioMcpClient: spawn error resets started state; stop() rejects pending immediately', async () => {
  const missing = path.join(os.tmpdir(), 'marina-no-such-exe-' + process.pid + '-' + Date.now());
  const bad = new StdioMcpClient('bad', missing, []);
  await assert.rejects(bad.request('ping', {}, 1500), /failed to start|not writable|exited/);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(bad.started, false, 'failed spawn resets started flag for retry');

  const sleeper = new StdioMcpClient('sleeper', process.execPath, ['-e', 'process.stdin.resume(); setInterval(()=>{}, 10000);']);
  try {
    const pending = sleeper.request('ping', {}, 30000);
    await new Promise((r) => setTimeout(r, 150));
    const t0 = Date.now();
    sleeper.stop();
    await assert.rejects(pending, /stopped/);
    assert.ok(Date.now() - t0 < 3000, 'stop() rejects pending without waiting for exit/timeout');
  } finally {
    sleeper.stop();
  }
});

test('HttpMcpClient SSE: batch array payload matches the requested id and reader is cancelled', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const id = 1;
    res.write('event: message\ndata: ' + JSON.stringify([{ jsonrpc: '2.0', id: 999, result: { other: true } }, { jsonrpc: '2.0', id, result: { ok: true } }]) + '\n\n');
    // keep stream open; client should cancel after matching
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const client = new HttpMcpClient('sse', 'http://127.0.0.1:' + server.address().port + '/mcp');
    const res = await client.request('ping', {}, 3000);
    assert.deepEqual(res, { ok: true });
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});

test('config: non-object dashboard/policy and explicit null mode/modes rejected cleanly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91cfg-'));
  try {
    const write = (name, obj) => { const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(obj), 'utf8'); return f; };
    const f1 = write('scalar.json', { version: 1, dashboard: 'x', policy: [] });
    assert.throws(() => loadConfig({ config: f1 }), (e) => /dashboard must be an object/.test(e.message) && /policy must be an object/.test(e.message));
    const f2 = write('mode-null.json', { version: 1, mode: null });
    assert.throws(() => loadConfig({ config: f2 }), /mode must be one of/);
    const f3 = write('modes-null.json', { version: 1, modes: null });
    assert.throws(() => loadConfig({ config: f3 }), /modes must be an array/);
    const f4 = write('ok.json', { version: 1, dashboard: { port: 4310 }, policy: { default: 'allow' } });
    assert.equal(loadConfig({ config: f4 }).config.policy.default, 'allow');
  } finally { rmDir(dir); }
});

test('router: mode null never disables gating; single-flight init/stop cleanup; call after stop refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91r-'));
  try {
    const mnull = new Marina({ projectDir: dir, mode: null, adapters: { filesystem: { enabled: true, roots: [dir] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
    try {
      await mnull.init();
      const target = path.join(dir, 'gated.txt');
      const blocked = await mnull.call('filesystem_write_file', { path: target, content: 'x' });
      assert.equal(blocked.isError, true);
      assert.match(blocked.content[0].text, /Confirmation required/);
      assert.ok(!fs.existsSync(target));
    } finally { mnull.stop(); }

    const m = new Marina({ projectDir: dir, mode: 'editing', adapters: { filesystem: { enabled: true, roots: [dir] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
    let starts = 0; let stopped = 0; let release = null;
    m._startAdapter = async (rt) => {
      starts += 1;
      rt.client = { stop() { stopped += 1; } };
      await new Promise((resolve) => { release = resolve; });
      rt.tools = [];
      rt.status = 'ready';
    };
    const p1 = m.init();
    const p2 = m.init();
    assert.strictEqual(p1, p2, 'concurrent init() shares one in-flight promise');
    assert.equal(starts, 1, 'adapter started once');
    m.stop();
    if (release) release();
    await p1;
    assert.equal(stopped, 1, 'client created during init is stopped when stop() raced startup');
    const after = await m.call('filesystem_read_file', { path: path.join(dir, 'x') });
    assert.equal(after.isError, true);
    assert.match(after.content[0].text, /Marina is stopped/);
  } finally { rmDir(dir); }
});

test('router: duplicate exposed names are suffixed deterministically; prototype names never resolve as tools', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91d-'));
  const m = new Marina({ projectDir: dir, adapters: {}, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
  try {
    m.state.set('a-b', { id: 'a-b', status: 'ready', kind: 'own', manifest: { type: 'own' }, config: {}, tools: [{ name: 'write', description: 'w' }] });
    m.state.set('a', { id: 'a', status: 'ready', kind: 'own', manifest: { type: 'own' }, config: {}, tools: [{ name: 'b_write', description: 'b' }] });
    const listed = m.listTools();
    assert.deepEqual(listed.map((t) => t.name), ['a_b_write', 'a_b_write_2']);
    assert.equal(m.findTool('a_b_write').adapterId, 'a-b');
    assert.equal(m.findTool('a_b_write_2').adapterId, 'a');
    assert.equal(m.findTool('a_b_write_2').toolName, 'b_write');
    assert.equal(m.findTool('a_b_write_2').canonicalName, 'a_b_write_2');

    m.state.set('fake', { id: 'fake', status: 'ready', kind: 'own', manifest: { type: 'own' }, config: {}, tools: [{ name: 'x', description: 'x' }] });
    assert.equal(m.findTool('fake__constructor'), null);
    assert.equal(m.findTool('fake__toString'), null);
    assert.equal(m.findTool('fake__x').toolName, 'x');

    m.state.set('weird', { id: 'weird', status: 'ready', kind: 'own', manifest: { type: 'own' }, config: {}, tools: [{ name: 'constructor', description: 'c' }] });
    assert.equal(m.findTool('weird__constructor').toolName, 'constructor');

    const cm = toolNames.buildToolMap('x', ['constructor', '__proto__', 'normal']);
    assert.ok(Object.prototype.hasOwnProperty.call(cm.rawToCanonical, 'constructor'));
    assert.ok(Object.prototype.hasOwnProperty.call(cm.rawToCanonical, '__proto__'));
    assert.equal(cm.rawToCanonical.normal, 'normal');
  } finally { rmDir(dir); }
});

test('interactive conditional confirmations: report save, screenshot, writable DB query; open_dashboard static confirm', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91c-'));
  try {
    for (const [a, t] of [['workspace', 'open_dashboard'], ['marina', 'open_dashboard'], ['db-query', 'run_prisma_generate'], ['db-query', 'run_prisma_migrate']]) {
      assert.equal(presets.modeRequiresConfirm('interactive', a, t), true, a + '__' + t + ' asks for confirmation');
    }
    assert.equal(presets.modeRequiresConfirm('interactive', 'db-query', 'db_query'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'bug-hunter', 'bug_hunter_report'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'browser-own', 'browser_screenshot'), false);
    const mk = (mode, allowWrite) => new Marina({ projectDir: dir, mode, adapters: { 'db-query': { enabled: true, allowWrite } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
    const mi = mk('interactive', true);
    assert.equal(mi._requiresConditionalConfirm('bug-hunter', 'bug_hunter_report', { save: true }), true);
    assert.equal(mi._requiresConditionalConfirm('bug-hunter', 'bug_hunter_report', {}), false);
    assert.equal(mi._requiresConditionalConfirm('browser-own', 'browser_screenshot', {}), true);
    assert.equal(mi._requiresConditionalConfirm('db-query', 'db_query', {}), true);
    assert.equal(mi._requiresConditionalConfirm('db-query', 'query', {}), true);
    assert.equal(mi._requiresConditionalConfirm('db-query', 'list_tables', {}), false);
    const noWrite = mk('interactive', false);
    assert.equal(noWrite._requiresConditionalConfirm('db-query', 'db_query', {}), false);
    const editing = mk('editing', true);
    assert.equal(editing._requiresConditionalConfirm('db-query', 'db_query', {}), false);
    assert.equal(editing._requiresConditionalConfirm('browser-own', 'browser_screenshot', {}), false);
  } finally { rmDir(dir); }
});

test('browser_screenshot rejects paths outside the project before launching a browser', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91b-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91bout-'));
  const adapter = OWN_FACTORIES['browser-own']({ enabled: true }, { projectDir: dir });
  try {
    const shot = adapter.tools.find((t) => t.name === 'browser_screenshot');
    const r1 = await shot.handler({ path: '../escape.png' });
    assert.equal(r1.isError, true);
    assert.match(r1.content[0].text, /outside project directory/);
    const r2 = await shot.handler({ path: path.join(outside, 'abs.png') });
    assert.equal(r2.isError, true);
    assert.match(r2.content[0].text, /outside project directory/);
    const link = path.join(dir, 'link');
    let linked = true;
    try { fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (_) { linked = false; }
    if (linked) {
      const r3 = await shot.handler({ path: 'link/nested/shot.png' });
      assert.equal(r3.isError, true);
      assert.match(r3.content[0].text, /outside project directory/);
    }
    assert.ok(!fs.existsSync(path.join(dir, 'escape.png')));
  } finally {
    try { adapter.dispose(); } catch (_) { /* ignore */ }
    rmDir(dir); rmDir(outside);
  }
});

test('lspReleases: URL credentials/query redacted in errors, aborted download cleans up, zip total cap', async () => {
  const rel = require('../src/lspReleases');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91l-'));
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/abort')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': '100' });
      res.write('short');
      setTimeout(() => { try { req.socket.destroy(); } catch (_) { /* ignore */ } }, 30);
      return;
    }
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('nope');
  });
  server.on('connection', (s) => sockets.add(s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const dest = path.join(dir, 'f.bin');
    await assert.rejects(
      rel.downloadHttp('http://user:pass@127.0.0.1:' + port + '/fail?token=TOPSECRET&x=1', dest, { allowHttp: true, timeoutMs: 5000 }),
      (e) => /refusing download URL with credentials/.test(e.message) && !e.message.includes('TOPSECRET') && !e.message.includes('pass@') && e.message.includes('***'),
    );
    await assert.rejects(
      rel.downloadHttp('http://127.0.0.1:' + port + '/abort', path.join(dir, 'aborted.bin'), { allowHttp: true, timeoutMs: 5000 }),
      /aborted|closed early/,
    );
    await new Promise((r) => setTimeout(r, 100));
    const leftovers = fs.readdirSync(dir).filter((f) => f.startsWith('.marina-part-'));
    assert.deepEqual(leftovers, [], 'no temp leftovers after aborted download');

    // 4 entries x 900B > total cap 2500; per-entry cap 1000 alone would pass.
    const entries = [1, 2, 3, 4].map((i) => ({ name: 'pkg/f' + i + '.txt', data: 'A'.repeat(900) }));
    const zipPath = path.join(dir, 'total.zip');
    fs.writeFileSync(zipPath, makeStoredZip(entries));
    assert.throws(() => rel.extractZip(zipPath, path.join(dir, 'outA'), { maxEntryBytes: 1000, maxTotalBytes: 2500 }), /exceeds maximum extracted size/);
    const files = rel.extractZip(zipPath, path.join(dir, 'outB'), { maxEntryBytes: 1000, maxTotalBytes: 5000 });
    assert.equal(files.length, 4);
  } finally {
    for (const s of sockets) { try { s.destroy(); } catch (_) { /* ignore */ } }
    await new Promise((r) => server.close(r));
    rmDir(dir);
  }
});

test('secrets: escaped backslashes decode correctly (single-pass)', () => {
  const { parseEnvText } = require('../src/secrets');
  const parsed = parseEnvText('A="a\\\\nb"\nB="line\\nvalue"\nC="tab\\there"\nD="q\\"uote"');
  assert.equal(parsed.A, 'a\\nb');
  assert.equal(parsed.B, 'line\nvalue');
  assert.equal(parsed.C, 'tab\there');
  assert.equal(parsed.D, 'q"uote');
});

test('CLI: bare value flags are rejected with clear messages', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91cli-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p91clihome-'));
  try {
    const cases = [
      [['start', '--token'], /--token requires a value/],
      [['mcp', '--http', '--host'], /--host requires a value/],
      [['status', '--project'], /--project requires a value/],
      [['project', 'add', dir, '--name'], /--name requires a value/],
      [['mode', 'list', '--config'], /--config requires a value/],
      [['lsp', 'smoke', '--server'], /--server requires a value/],
      [['context', 'export', 'opencode', '--token'], /--token requires a value/],
    ];
    for (const [args, re] of cases) {
      const res = runCli(args, dir, home);
      assert.equal(res.status, 1, JSON.stringify(args) + ' exit status (stderr: ' + res.stderr + ')');
      assert.match(res.stderr, re, JSON.stringify(args) + ' stderr: ' + res.stderr);
      assert.ok(!/\n\s+at /.test(res.stderr), 'no stack trace: ' + res.stderr);
    }
  } finally { rmDir(dir); rmDir(home); }
});

function makeStoredZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.data == null ? '' : entry.data);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(raw.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, raw);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(raw.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);
    offset += 30 + nameBuf.length + raw.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}
