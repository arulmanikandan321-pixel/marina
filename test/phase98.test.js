'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { StdioMcpClient } = require('../src/mcpStdio');
const { PAGE } = require('../src/dashboardPage');
const { startMcpHttp } = require('../src/mcpServer');
const crypto = require('node:crypto');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function postJson(base, p, body, headers = {}) {
  return fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

test('dashboard frontend: adapter editor save uses real domain/header values; token scrubbed from URL; shutdown clears usage timer', () => {
  const html = String(PAGE);
  assert.match(html, /const domainsTag=makeTagEditor/);
  assert.match(html, /const domains=domainsTag\.get\(\),origDomains=Array\.isArray\(cur\.allowedDomains\)\?cur\.allowedDomains:\[\];[\s\S]*?if\(!sameArr\(domains,origDomains\)\)patch\.allowedDomains=domains;/);
  assert.doesNotMatch(html, /const domainsTag=makeTagEditor[\s\S]*?const domains=domainsTag\.get\(\),origDomains[\s\S]*?const rootsTag=makeTagEditor/);
  assert.match(html, /parsedHeaders=parsed;/);
  assert.doesNotMatch(html, /copyText\(c\.dataset\.copyText,"Copied to clipboard"\);toast\("Copied to clipboard","ok"\);/);
  assert.match(html, /if\(TOKEN\)\{try\{sessionStorage\.setItem\('marina\.dashboard\.token',TOKEN\);\}catch\(e\)\{\}try\{if\(history\.replaceState\)history\.replaceState\(null,'',location\.pathname\+location\.hash\);\}catch\(e\)\{\}\}/);
  assert.match(html, /let SERVER_STOPPED=false;let USAGE_TIMER=null;/);
  assert.match(html, /USAGE_TIMER=setInterval\(refreshUsage,5000\);/);
  assert.match(html, /SERVER_STOPPED=true; if\(USAGE_TIMER\)\{try\{clearInterval\(USAGE_TIMER\);\}catch\(_\)\{\} USAGE_TIMER=null;\}/);
  assert.match(html, /if\(SERVER_STOPPED\|\|document\.hidden\)return;/);
  assert.match(html, /goSection\(this\.getAttribute\('href'\)\.slice\(1\)\);\}\);/); // no broken advStats special case
  assert.match(html, /if\(id==='sec-advanced-stats'\)loadAdvancedStatsSection\(\);/);
  assert.match(html, /loadStartInfo\(\),loadAdvancedStatsSection\(\),loadEcosystem\(\),loadSpecKit\(\)\]\);/);
  assert.match(html, /const row=Array\.prototype\.slice\.call\(host\.querySelectorAll\('button\[data-act="adapter-cfg"\]'\)\)\.find\(function\(b\)\{return b\.dataset\.id===id;\}\);/);
  assert.match(html, /status==='error' \|\| a\.status==='quarantined'/);
  assert.match(html, /function modalFocusables\(\)/);
  assert.match(html, /let lastModalFocus=null;/);
  assert.match(html, /if\(ev\.key==='Tab'&&!\$\('#modal'\)\.classList\.contains\('hidden'\)\)/);
  assert.match(html, /aria-label="Memory title"/);
  assert.match(html, /aria-label="Dashboard port"/);
  assert.match(html, /aria-label="Policy JSON"/);
  assert.match(html, /aria-label="Project folder path"/);
  assert.match(html, /id="lspInfoSettings" class="mono small"/);
  assert.doesNotMatch(html, /<pre style="display:none" id="lspInfoSettings">/);
  assert.match(html, /<td>'\+esc\(String\(x\.tools==null\?0:x\.tools\)\)\+'<\/td><td>'\+esc\(String\(x\.enabled==null\?0:x\.enabled\)\)\+'<\/td>/);
  assert.match(html, /<td>'\+esc\(String\(g\.count==null\?0:g\.count\)\)\+'<\/td>/);
  assert.match(html, /capped at '\+esc\(String\(a\.descriptionMaxChars==null\?600:a\.descriptionMaxChars\)\)\+' chars/);
});

test('router persistence failures do not silently diverge in-memory state', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p98-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: { 'http-client': { enabled: true, allowedDomains: [] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = path.join(root, 'home'); fs.mkdirSync(process.env.MARINA_HOME, { recursive: true });
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  try {
    const beforePolicy = JSON.parse(JSON.stringify(marina.getPolicy()));
    marina._persistConfig = () => false;
    await assert.rejects(() => Promise.resolve().then(() => marina.setPolicy({ default: 'deny', perTool: {} })), /failed to persist policy/);
    assert.deepEqual(marina.getPolicy(), beforePolicy, 'policy rolled back');
    await assert.rejects(async () => marina.setSecretsFiles(['C:/tmp/a.env']), /failed to persist secrets files/);
    await assert.rejects(() => marina.updateAdapterConfig('http-client', { allowLocal: true }), /failed to persist adapter config/);
    await assert.rejects(() => marina.setAdapterEnabled('http-client', false), /failed to persist adapter config/);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.policy.default, 'allow');
    assert.equal(onDisk.adapters['http-client'].enabled, true);
    assert.equal(onDisk.adapters['http-client'].allowLocal, undefined);
    // enable path (disabled -> start) must also roll back on persist failure
    const httpRt = marina.state.get('http-client');
    if (httpRt) { httpRt.status = 'disabled'; httpRt.tools = []; httpRt.error = null; }
    marina.config.adapters['http-client'].enabled = false;
    const beforeEnable = JSON.parse(JSON.stringify(marina.config.adapters['http-client']));
    marina._persistConfig = () => false;
    await assert.rejects(() => marina.setAdapterEnabled('http-client', true), /failed to persist adapter config/);
    assert.equal(marina.config.adapters['http-client'].enabled, false, 'enable rollback kept config disabled');
    const st = marina.state.get('http-client');
    assert.ok(!st || st.status === 'disabled', 'enable rollback did not leave adapter running');
    const onDisk2 = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk2.adapters['http-client'].enabled, true, 'disk unchanged by failed enable');
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('dashboard language auto persist failure returns 500 and rolls back; MCP stdio old-child exit does not reject new pending', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p98b-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = path.join(root, 'home'); fs.mkdirSync(process.env.MARINA_HOME, { recursive: true });
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    marina._persistConfig = () => false;
    const res = await postJson(dash.url, '/api/language/auto', { enabled: false });
    assert.equal(res.status, 500);
    const body = await res.json();
    assert.match(String(body.error || ''), /failed to persist languageServersAuto/);
    assert.equal(marina.config.languageServersAuto, undefined);
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }

  const client = new StdioMcpClient('fake', process.execPath, ['-e', "process.stdin.resume(); setTimeout(()=>{}, 100000);"]);
  try {
    client.start();
    const oldProc = client.proc;
    const pending = new Promise((resolve, reject) => {
      client.pending.set(999001, { resolve, reject, timer: setTimeout(() => reject(new Error('timeout')), 2000) });
    });
    // simulate old proc exiting after a restart swapped proc
    client.proc = { fake: true, stdin: { writable: false } };
    client.started = true;
    oldProc.emit('exit', 0, null);
    try { oldProc.kill(); } catch (_) { /* ignore */ }
    // pending should still be there (owned by "new" proc) and we can reject it manually
    assert.equal(client.pending.has(999001), true, 'old process exit must not reject pending for new process');
    client._rejectPending('cleanup');
    await assert.rejects(pending, /cleanup/);
  } finally {
    try { client.stop(); } catch (_) { /* ignore */ }
  }
});

test('dashboard CSP hashes the inline script (no unsafe-inline script-src) and 401 responses carry CSP', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p98csp-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = path.join(root, 'home'); fs.mkdirSync(process.env.MARINA_HOME, { recursive: true });
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0, token: 'tok-csp' });
  try {
    const pageRes = await fetch(dash.url + '/?token=tok-csp');
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    const m = pageHtml.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(m, 'inline script found');
    const hash = crypto.createHash('sha256').update(m[1], 'utf8').digest('base64');
    const csp = String(pageRes.headers.get('content-security-policy') || '');
    assert.ok(csp.includes("script-src 'self' 'sha256-" + hash + "'"), 'CSP uses exact script hash: ' + csp);
    assert.ok(!csp.includes("script-src 'self' 'unsafe-inline'"), 'unsafe-inline removed from script-src');
    assert.ok(csp.includes("object-src 'none'") && csp.includes("form-action 'none'"));
    assert.equal(pageRes.headers.get('x-frame-options'), 'DENY');
    const setCookie = String(pageRes.headers.get('set-cookie') || '');
    assert.match(setCookie, /^marina_dashboard_page=[a-f0-9]{64}; HttpOnly; SameSite=Strict; Path=\/$/, 'page sets HttpOnly SameSite=Strict reload cookie');
    const cookiePair = setCookie.split(';')[0];
    const reload = await fetch(dash.url + '/', { headers: { cookie: cookiePair } });
    assert.equal(reload.status, 200, 'page reload works via session cookie after URL token scrub');
    const apiWithCookie = await fetch(dash.url + '/api/status', { headers: { cookie: cookiePair } });
    assert.equal(apiWithCookie.status, 401, 'page cookie is not accepted on API routes');
    const unauth = await fetch(dash.url + '/api/status');
    assert.equal(unauth.status, 401);
    const ucsp = String(unauth.headers.get('content-security-policy') || '');
    assert.ok(ucsp.includes("default-src 'none'") && ucsp.includes("frame-ancestors 'none'"), '401 has CSP: ' + ucsp);
    assert.equal(unauth.headers.get('x-frame-options'), 'DENY');
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('MCP HTTP query token only on POST /mcp; headers timeout/request timeout configured', async () => {
  const stub = { listTools: () => [], listResources: () => [], listPrompts: () => [], readResource: async () => null, getPrompt: async () => null, call: async () => ({ content: [{ type: 'text', text: 'ok' }] }) };
  const srv = await startMcpHttp(stub, { port: 0, token: 'mcp-secret' });
  try {
    assert.equal(srv.server.headersTimeout, 20000);
    assert.equal(srv.server.requestTimeout, 120000);
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
    const qPost = await postJson(srv.url + '?token=mcp-secret', '', ping); // POST /mcp?token=... accepted for compatibility
    assert.equal(qPost.status, 200, 'POST /mcp query token accepted for compatibility');
    const qGet = await fetch(srv.url + '?token=mcp-secret');
    assert.equal(qGet.status, 401, 'GET query token rejected');
    const qOther = await postJson('http://127.0.0.1:' + srv.port, '/other?token=mcp-secret', ping);
    assert.equal(qOther.status, 401, 'query token on other path rejected');
    const hdr = await postJson(srv.url, '', ping, { 'x-marina-token': 'mcp-secret' });
    assert.equal(hdr.status, 200, 'header token accepted');
    const bearer = await postJson(srv.url, '', ping, { authorization: 'Bearer mcp-secret' });
    assert.equal(bearer.status, 200, 'bearer token accepted');
  } finally { await srv.close(); }
});
