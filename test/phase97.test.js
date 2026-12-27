'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { startMcpHttp, createMcpHandler } = require('../src/mcpServer');
const { HttpMcpClient } = require('../src/httpMcp');
const { StdioMcpClient } = require('../src/mcpStdio');
const { isReadOnlySql } = require('../src/own/extra');
const { extractZip, crc32 } = require('../src/lspReleases');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function postJson(base, p, body, headers = {}) {
  return fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
function rawHttp(port, raw) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: '/', headers: {} }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}
function rawRequest(port, text) {
  return new Promise((resolve, reject) => {
    const sock = require('node:net').connect(port, '127.0.0.1', () => sock.write(text));
    let data = '';
    sock.on('data', (d) => { data += d.toString('utf8'); });
    sock.on('end', () => resolve(data));
    sock.on('error', reject);
    sock.setTimeout(4000, () => { try { sock.destroy(); } catch (_) { /* ignore */ } resolve(data); });
  });
}
function makeStoredZip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const ent of entries) {
    const name = Buffer.from(ent.name, 'utf8');
    const data = Buffer.from(ent.data == null ? '' : ent.data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8); central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals); const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('db-query read-only guard: CR-terminated line comments cannot hide follow-up statements; control chars rejected', () => {
  assert.equal(isReadOnlySql("SELECT 1 --\r; SELECT pg_read_file('/etc/passwd'); --"), false);
  assert.equal(isReadOnlySql("--c\rDELETE FROM t"), false);
  assert.equal(isReadOnlySql('SELECT 1\x07'), false);
  assert.equal(isReadOnlySql('SELECT 1 -- comment\r\n'), true);
});

test('dashboard security: Host/Origin/Sec-Fetch/Content-Type gates, 413 body cap, token query only on page, policy proto keys, redaction/restore', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p97dash-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { 'http-client': { enabled: true, allowedDomains: [], envVars: { KEEP: 'real-secret' } }, 'db-query': { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  let dash = await startDashboard(marina, { port: 0 });
  try {
    // Host allowlist on loopback bind; absolute-form / network-path targets rejected.
    const badHostRaw = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: dash.port, path: '/api/status', headers: { Host: 'evil.example' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end();
    });
    assert.equal(badHostRaw, 403, 'non-loopback Host rejected');
    const netPath = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: dash.port, path: '//evil.example/api/status', headers: { Host: '127.0.0.1:' + dash.port } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end();
    });
    assert.equal(netPath, 400, 'network-path request target rejected');

    // Cross-origin / cross-site / wrong content-type state changes rejected; server survives.
    const foreignOrigin = await postJson(dash.url, '/api/shutdown', {}, { Origin: 'http://evil.example' });
    assert.equal(foreignOrigin.status, 403);
    const textPlain = await fetch(dash.url + '/api/shutdown', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' });
    assert.equal(textPlain.status, 415);
    const crossSite = await postJson(dash.url, '/api/policy', { policy: { default: 'allow', perTool: {} } }, { 'sec-fetch-site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    assert.equal((await fetch(dash.url + '/api/status')).status, 200, 'dashboard still alive');

    // Same-origin Origin and JSON content-type succeed.
    const sameOrigin = await postJson(dash.url, '/api/policy', { policy: { default: 'allow', perTool: {} } }, { Origin: dash.url });
    assert.equal(sameOrigin.status, 200);

    // Policy unsafe keys rejected and never persisted.
    const badPolicy = await postJson(dash.url, '/api/policy', '{"policy":{"default":"allow","perTool":{"__proto__":{"allow":true},"constructor":{"allow":true}}}}');
    assert.equal(badPolicy.status, 400);
    const diskAfterPolicy = fs.readFileSync(cfgPath, 'utf8');
    assert.ok(!diskAfterPolicy.includes('__proto__') && !diskAfterPolicy.includes('"constructor"'), 'unsafe policy keys not persisted');

    // Oversized body returns 413 (not socket reset) and server survives.
    const huge = JSON.stringify({ policy: { default: 'allow', perTool: {} }, pad: 'x'.repeat(1024 * 1024 + 200) });
    const bigRes = await postJson(dash.url, '/api/policy', huge);
    assert.equal(bigRes.status, 413);
    assert.equal((await fetch(dash.url + '/api/status')).status, 200);

    // Adapter config validation + redaction + [redacted] restoration.
    const badNum = await postJson(dash.url, '/api/adapters/http-client/config', { config: { maxReadBytes: -1 } });
    assert.equal(badNum.status, 400);
    const badStr = await postJson(dash.url, '/api/adapters/http-client/config', { config: { timeoutMs: 'evil' } });
    assert.equal(badStr.status, 400);
    const badBool = await postJson(dash.url, '/api/adapters/http-client/config', { config: { allowLocal: 'yes' } });
    assert.equal(badBool.status, 400);
    const setCfg = await postJson(dash.url, '/api/adapters/http-client/config', { config: { token: 'secret-token-xyz', apiKey: 'key-xyz', headers: { Authorization: 'Bearer SECRET', Accept: 'application/json' }, allowLocal: true } });
    assert.equal(setCfg.status, 200);
    const view = await (await fetch(dash.url + '/api/config')).json();
    const a = view.config.adapters['http-client'];
    assert.equal(a.token, '[redacted]');
    assert.equal(a.apiKey, '[redacted]');
    assert.equal(a.headers.Authorization, '[redacted]');
    assert.equal(a.headers.Accept, 'application/json');
    const viewText = JSON.stringify(view);
    assert.ok(!viewText.includes('secret-token-xyz') && !viewText.includes('key-xyz') && !viewText.includes('Bearer SECRET'), 'secrets redacted in config view');
    assert.equal(view.config.secrets === undefined || typeof view.config.secrets === 'object', true);
    // Saving back [redacted] header/token values restores existing values rather than persisting "[redacted]".
    const restoreCfg = await postJson(dash.url, '/api/adapters/http-client/config', { config: { token: '[redacted]', apiKey: '[redacted]', headers: { Authorization: '[redacted]', 'X-Custom': 'yes' } } });
    assert.equal(restoreCfg.status, 200);
    const disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8')).adapters['http-client'];
    assert.equal(disk.token, 'secret-token-xyz');
    assert.equal(disk.apiKey, 'key-xyz');
    assert.equal(disk.headers.Authorization, 'Bearer SECRET');
    assert.equal(disk.headers['X-Custom'], 'yes');

    // Env set restricted to declared names.
    const undeclaredEnv = await postJson(dash.url, '/api/env/set', { adapter: 'db-query', name: 'UNDECLARED_SET_VAR', value: 'x' });
    assert.equal(undeclaredEnv.status, 400);
    const declaredEnv = await postJson(dash.url, '/api/env/set', { adapter: 'db-query', name: 'DATABASE_URL', value: 'postgres://u:p@127.0.0.1:5433/db' });
    assert.equal(declaredEnv.status, 200);

    // LSP run-command rejects non-number index coercion before any execution.
    const badIndex = await postJson(dash.url, '/api/lsp/run-command', { server: 'typescript', confirm: true, index: '0' });
    assert.equal(badIndex.status, 400);

    // Token dashboard: query token only allowed for GET /; foreign Origin rejected; page has header-based audit download.
    const tok = await startDashboard(marina, { port: 0, token: 'tok-abc' });
    try {
      const postQuery = await postJson(tok.url, '/api/policy?token=tok-abc', { policy: { default: 'allow', perTool: {} } });
      assert.equal(postQuery.status, 401, 'query token not accepted on POST');
      const originBad = await postJson(tok.url, '/api/policy', { policy: { default: 'allow', perTool: {} } }, { 'x-marina-token': 'tok-abc', Origin: 'http://evil.example' });
      assert.equal(originBad.status, 403);
      const page = await fetch(tok.url + '/?token=tok-abc');
      assert.equal(page.status, 200);
      const html = await page.text();
      assert.ok(html.includes('wireAuditDownload'), 'page downloads audit via header fetch');
      assert.ok(!html.includes("auditExport?token="), 'page no longer builds tokenized export URLs');
      const exportNoToken = await fetch(tok.url + '/api/audit/export?token=tok-abc');
      assert.equal(exportNoToken.status, 401, 'query token not accepted on API routes');
      const exportHeader = await fetch(tok.url + '/api/audit/export', { headers: { 'x-marina-token': 'tok-abc' } });
      assert.equal(exportHeader.status, 200);
    } finally { await tok.close(); }
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('MCP HTTP: Host/Origin/Sec-Fetch/Content-Type gates reject rebinding/cross-site/no-header POST; valid request works', async () => {
  const stub = {
    listTools: () => [], listResources: () => [], listPrompts: () => [],
    readResource: async () => null, getPrompt: async () => null,
    call: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
  };
  const srv = await startMcpHttp(stub, { port: 0 });
  try {
    const h = createMcpHandler(stub);
    assert.equal((await h.handleMessage({ id: 1, method: 'ping' })).error.code, -32600, 'missing jsonrpc rejected');
    assert.equal((await h.handleMessage({ jsonrpc: '2.0', id: { bad: true }, method: 'ping' })).error.code, -32600, 'object id rejected');
    const evilHost = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: srv.port, path: '/mcp', method: 'POST', headers: { Host: 'evil.example', 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
      req.on('error', reject); req.end('{}');
    });
    assert.equal(evilHost, 403, 'non-loopback Host rejected');
    const noCt = await fetch(srv.url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) });
    assert.equal(noCt.status, 415, 'missing content-type rejected');
    const foreignOrigin = await postJson(srv.url.replace(/\/mcp$/, ''), '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'http://evil.example' });
    assert.equal(foreignOrigin.status, 403);
    const crossSite = await postJson(srv.url.replace(/\/mcp$/, ''), '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'sec-fetch-site': 'cross-site' });
    assert.equal(crossSite.status, 403);
    const ok = await postJson(srv.url.replace(/\/mcp$/, ''), '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.deepEqual(body.result, {});
    const badSid = await postJson(srv.url.replace(/\/mcp$/, ''), '/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'mcp-session-id': 'bad session!' });
    assert.equal(badSid.status, 400, 'invalid session id rejected');
    const otherNoCt = await fetch('http://127.0.0.1:' + srv.port + '/other', { method: 'POST' });
    assert.equal(otherNoCt.status, 404, 'unknown path still 404');
  } finally { await srv.close(); }
});

test('MCP clients: HTTP SSE and stdio stdout buffers are bounded and child is stopped on overflow', async () => {
  const sseSrv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: ' + 'x'.repeat(4 * 1024 * 1024 + 100));
    // keep connection open so the client must trip the event cap
  });
  await new Promise((r) => sseSrv.listen(0, '127.0.0.1', r));
  try {
    const c = new HttpMcpClient('huge-sse', 'http://127.0.0.1:' + sseSrv.address().port + '/mcp', { timeoutMs: 5000 });
    await assert.rejects(() => c.request('ping'), /SSE event too large|too large/);
  } finally {
    try { if (typeof sseSrv.closeAllConnections === 'function') sseSrv.closeAllConnections(); } catch (_) { /* ignore */ }
    await new Promise((r) => sseSrv.close(r));
  }

  const child = new StdioMcpClient('huge-stdio', process.execPath, ['-e', "process.stdout.write('x'.repeat(4*1024*1024+100)); setInterval(()=>{},1000);"]);
  try {
    await assert.rejects(() => child.request('ping', {}, 6000), /stdout line exceeded limit|exceeded limit/);
    assert.equal(child.proc, null);
  } finally { try { child.stop(); } catch (_) { /* ignore */ } }
});

test('extractZip: parent symlink/junction refusal and Windows ADS/reserved entry names rejected', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p97zip-'));
  try {
    const outside = path.join(dir, 'outside'); fs.mkdirSync(outside);
    const dest = path.join(dir, 'dest'); fs.mkdirSync(dest);
    let linked = true;
    try { fs.symlinkSync(outside, path.join(dest, 'pkg'), process.platform === 'win32' ? 'junction' : 'dir'); } catch (_) { linked = false; }
    if (linked) {
      const zipPath = path.join(dir, 'link.zip');
      fs.writeFileSync(zipPath, makeStoredZip([{ name: 'pkg/escape.txt', data: 'BAD' }]));
      assert.throws(() => extractZip(zipPath, dest), /unsafe zip extraction path|unsafe zip entry path/);
      assert.ok(!fs.existsSync(path.join(outside, 'escape.txt')));
    }
    for (const bad of ['pkg/file:stream', 'pkg/CON', 'pkg/trailing.']) {
      const zipPath = path.join(dir, 'bad-' + bad.replace(/[^a-z0-9]/gi, '_') + '.zip');
      fs.writeFileSync(zipPath, makeStoredZip([{ name: bad, data: 'x' }]));
      assert.throws(() => extractZip(zipPath, path.join(dir, 'out-' + bad.replace(/[^a-z0-9]/gi, '_'))), /unsafe zip entry path/, bad);
    }
  } finally { rmDir(dir); }
});
