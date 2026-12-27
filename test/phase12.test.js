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

test('MCP over HTTP: SSE vs JSON negotiation, session id issuance/echo, client SSE path, batch SSE', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p12-'));
  fs.writeFileSync(path.join(dir, 'g.txt'), 'sse-ok', 'utf8');
  const marina = new Marina({
    projectDir: dir,
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  await marina.init();
  const srv = await startMcpHttp(marina, { port: 0 });
  try {
    // JSON client: gets JSON + session id header on initialize.
    const jInit = await fetch(srv.url, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
    });
    assert.equal(jInit.status, 200);
    assert.match(jInit.headers.get('content-type'), /application\/json/);
    const sid = jInit.headers.get('mcp-session-id');
    assert.ok(sid && sid.length >= 16, 'session id issued');
    const jInitBody = await jInit.json();
    assert.equal(jInitBody.result.serverInfo.name, 'marina');
    assert.equal(sid.includes('marina'), false);

    // Existing session id is echoed.
    const echo = await fetch(srv.url, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', 'mcp-session-id': 'client-session-123' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    });
    assert.equal(echo.headers.get('mcp-session-id'), 'client-session-123');

    // SSE client: event-stream response with data JSON.
    const sse = await fetch(srv.url, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    });
    assert.equal(sse.status, 200);
    assert.match(sse.headers.get('content-type'), /text\/event-stream/);
    const sseText = await sse.text();
    assert.match(sseText, /^event: message\ndata: \{/);
    const firstData = JSON.parse(sseText.split('\n').find((l) => l.startsWith('data: ')).slice(6));
    assert.ok(firstData.result.tools.some((t) => t.name === 'filesystem_read_file'));

    // Batch over SSE → one data event per response id.
    const sseBatch = await (await fetch(srv.url, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify([
        { jsonrpc: '2.0', id: 10, method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 11, method: 'tools/list' },
      ]),
    })).text();
    const datas = sseBatch.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)));
    assert.equal(datas.length, 2);
    assert.equal(datas[0].id, 10);
    assert.equal(datas[1].id, 11);

    // Own HttpMcpClient (Accept: json + event-stream) goes over SSE path and keeps the session id.
    const c = new HttpMcpClient('marina', srv.url);
    const init = await c.initialize();
    assert.equal(init.serverInfo.name, 'marina');
    assert.ok(c.sessionId && c.sessionId.length >= 16);
    const list = await c.listTools();
    assert.ok(list.some((t) => t.name === 'filesystem_read_file'));
    const call = await c.callTool('filesystem_read_file', { path: path.join(dir, 'g.txt') });
    assert.equal(call.content[0].text, 'sse-ok');

    // Notification-only SSE request → 202 (no event stream).
    const notif = await fetch(srv.url, {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    assert.equal(notif.status, 202);
  } finally {
    await srv.close(); marina.stop(); rmDir(dir);
  }
});
