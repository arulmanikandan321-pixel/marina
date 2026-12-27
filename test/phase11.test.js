'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { startMcpHttp } = require('../src/mcpServer');
const { HttpMcpClient } = require('../src/httpMcp');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('MCP over HTTP: HttpMcpClient works, raw JSON-RPC rules (405/400/415/202/batch/32601), token auth', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p11-'));
  fs.writeFileSync(path.join(dir, 'f.txt'), 'http-mcp-ok', 'utf8');
  const marina = new Marina({
    projectDir: dir,
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  await marina.init();
  let srv = await startMcpHttp(marina, { port: 0 });
  let authSrv = null;
  try {
    // Our own HTTP MCP client (initialize/listTools/callTool) against Marina.
    const c = new HttpMcpClient('marina', srv.url);
    const init = await c.initialize();
    assert.equal(init.serverInfo.name, 'marina');
    assert.ok(init.capabilities.tools);
    const tools = await c.listTools();
    assert.ok(tools.some((t) => t.name === 'filesystem_read_file'));
    const call = await c.callTool('filesystem_read_file', { path: path.join(dir, 'f.txt') });
    assert.equal(call.content[0].text, 'http-mcp-ok');

    // Raw protocol edge cases.
    const g = await fetch(srv.url, { method: 'GET' });
    assert.equal(g.status, 405);
    assert.equal(g.headers.get('allow'), 'POST');
    const badJson = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).error.code, -32700);
    const wrongCt = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    assert.equal(wrongCt.status, 415);
    const unknown = await (await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'nope/nope' }) })).json();
    assert.equal(unknown.error.code, -32601);
    const notif = await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
    assert.equal(notif.status, 202);
    const batch = await (await fetch(srv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'ping' },
    ]) })).json();
    assert.ok(Array.isArray(batch));
    assert.equal(batch.length, 2);
    assert.equal(batch[1].result && Object.keys(batch[1].result).length, 0);
    assert.equal((await fetch('http://127.0.0.1:' + srv.port + '/other', { method: 'POST' })).status, 404);

    // Token-protected HTTP endpoint.
    authSrv = await startMcpHttp(marina, { port: 0, token: 'mcp-secret' });
    const noTok = await fetch(authSrv.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(noTok.status, 401);
    const bearer = await fetch(authSrv.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer mcp-secret' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(bearer.status, 200);
    const hdr = await fetch(authSrv.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-marina-token': 'mcp-secret' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(hdr.status, 200);
    const q = await fetch(authSrv.url + '?token=mcp-secret', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(q.status, 200);
    const wrong = await fetch(authSrv.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-marina-token': 'wrong' }, body: '{}' });
    assert.equal(wrong.status, 401);
  } finally {
    await srv.close();
    if (authSrv) await authSrv.close();
    marina.stop(); rmDir(dir);
  }
});
