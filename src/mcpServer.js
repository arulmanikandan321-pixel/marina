'use strict';
/**
 * Marina aggregated MCP server over stdio (newline-delimited JSON-RPC 2.0).
 * stdout is protocol only; all logs go to stderr.
 */
const PKG_VERSION = require('../package.json').version;
const SUPPORTED_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18'];
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const MAX_STDIO_LINE = 4 * 1024 * 1024;

function createMcpHandler(marina, opts = {}) {
  const version = opts.version || PKG_VERSION;
  async function handleMessage(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: JSON-RPC object required' } };
    }
    const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== undefined;
    const isNotification = !hasId;
    const id = hasId ? msg.id : null;
    const reply = (result) => isNotification ? null : { jsonrpc: '2.0', id, result };
    const fail = (code, message, data) => isNotification ? null : { jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } };
    if (msg.jsonrpc !== '2.0') return fail(-32600, 'Invalid Request: jsonrpc must be "2.0"');
    if (hasId && msg.id !== null && typeof msg.id !== 'string' && typeof msg.id !== 'number') return fail(-32600, 'Invalid Request: id must be a string, number or null');
    if (typeof msg.method !== 'string' || !msg.method) return fail(-32600, 'Invalid Request: method must be a string');
    switch (msg.method) {
      case 'initialize': {
        const requested = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params.protocolVersion : null;
        const negotiated = (typeof requested === 'string' && SUPPORTED_PROTOCOL_VERSIONS.includes(requested)) ? requested : DEFAULT_PROTOCOL_VERSION;
        return reply({
          protocolVersion: negotiated,
          capabilities: {
            tools: { listChanged: true },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: { name: 'marina', version },
        });
      }
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null;
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: marina.listTools() });
      case 'tools/call': {
        const p = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {};
        if (!p.name || typeof p.name !== 'string') return fail(-32602, 'Invalid params: name is required');
        let args = {};
        if (p.arguments !== undefined && p.arguments !== null) {
          if (typeof p.arguments !== 'object' || Array.isArray(p.arguments)) return fail(-32602, 'Invalid params: arguments must be an object');
          args = p.arguments;
        }
        const result = await marina.call(p.name, args);
        return reply(result);
      }
      case 'resources/list':
        return reply({ resources: marina.listResources() });
      case 'resources/templates/list':
        return reply({ resourceTemplates: [] });
      case 'resources/read': {
        const uri = msg.params && typeof msg.params === 'object' ? msg.params.uri : undefined;
        if (!uri || typeof uri !== 'string') return fail(-32602, 'Invalid params: uri is required');
        const res = await marina.readResource(uri);
        if (!res) return fail(-32602, 'Resource not found: ' + uri.slice(0, 200));
        return reply(res);
      }
      case 'prompts/list':
        return reply({ prompts: marina.listPrompts() });
      case 'prompts/get': {
        const p = msg.params && typeof msg.params === 'object' && !Array.isArray(msg.params) ? msg.params : {};
        if (!p.name || typeof p.name !== 'string') return fail(-32602, 'Invalid params: name is required');
        let args = {};
        if (p.arguments !== undefined && p.arguments !== null) {
          if (typeof p.arguments !== 'object' || Array.isArray(p.arguments)) return fail(-32602, 'Invalid params: arguments must be an object');
          args = p.arguments;
        }
        const res = await marina.getPrompt(p.name, args);
        if (!res) return fail(-32602, 'Prompt not found: ' + p.name.slice(0, 200));
        return reply(res);
      }
      default:
        return fail(-32601, 'Method not found: ' + msg.method.slice(0, 200));
    }
  }
  return { handleMessage };
}

const http = require('node:http');

function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' });
  res.end(JSON.stringify(obj));
}
function readReqBody(req, max = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let done = false;
    const fail = (err) => { if (done) return; done = true; reject(err); };
    const declared = req.headers && req.headers['content-length'];
    if (declared != null && /^\d+$/.test(String(declared)) && Number(declared) > max) {
      const err = new Error('body too large'); err.code = 'BODY_TOO_LARGE'; fail(err);
      try { req.resume(); } catch (_) { /* ignore */ }
      return;
    }
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > max) {
        const err = new Error('body too large');
        err.code = 'BODY_TOO_LARGE';
        fail(err);
        try { req.resume(); } catch (_) { /* ignore */ }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (done) return; done = true; resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { if (done) return; done = true; reject(e); });
    req.on('aborted', () => { if (done) return; done = true; reject(new Error('request aborted')); });
    req.on('close', () => { if (done || req.complete) return; done = true; reject(new Error('request closed before body completed')); });
  });
}

function hashToken(value) {
  return require('node:crypto').createHash('sha256').update(String(value == null ? '' : value), 'utf8').digest();
}
function tokenMatches(supplied, expected) {
  try { return require('node:crypto').timingSafeEqual(hashToken(supplied), hashToken(expected)); } catch (_) { return false; }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
function isLoopbackHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && m.slice(1).every((x) => Number(x) <= 255);
}
function parseHostHeader(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s || /[\s/@\\]/.test(s)) return null;
  try {
    const u = new URL('http://' + s);
    if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
    return { host: u.host.toLowerCase(), hostname: u.hostname.toLowerCase().replace(/^\[|\]$/g, '') };
  } catch (_) { return null; }
}

/**
 * Stateless Streamable-HTTP MCP endpoint: POST JSON-RPC to /mcp (JSON response;
 * notifications get 202). Optional bearer/x-marina-token auth; non-loopback binds
 * require a token unless MARINA_ALLOW_INSECURE_MCP=1.
 */
function startMcpHttp(marina, opts = {}) {
  const host = opts.host || '127.0.0.1';
  const port = Number(opts.port != null ? opts.port : 4312);
  const token = opts.token || process.env.MARINA_MCP_TOKEN || null;
  const version = opts.version || PKG_VERSION;
  const loopbackBind = isLoopbackHostname(String(host).toLowerCase()) || LOOPBACK_HOSTS.has(String(host).toLowerCase());
  if (!loopbackBind && !token && process.env.MARINA_ALLOW_INSECURE_MCP !== '1') {
    throw new Error('Refusing to bind the Marina MCP HTTP endpoint to non-loopback host "' + host + '" without a token. '
      + 'Set MARINA_MCP_TOKEN (or --token), or set MARINA_ALLOW_INSECURE_MCP=1 to override on a trusted network.');
  }
  const handler = createMcpHandler(marina, { version });
  async function handleReq(req, res) {
    const hostParsed = parseHostHeader(req.headers.host);
    if (!hostParsed) return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: bad request URL or Host header' } });
    if (loopbackBind && !isLoopbackHostname(hostParsed.hostname)) {
      return sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Host header is not allowed for a loopback endpoint' } });
    }
    const rawUrl = String(req.url || '/');
    if (!rawUrl.startsWith('/') || rawUrl.startsWith('//') || /[\r\n\t\0]/.test(rawUrl)) {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: bad request URL or Host header' } });
    }
    let u;
    try { u = new URL(rawUrl, 'http://' + hostParsed.host); }
    catch (_) {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: bad request URL or Host header' } });
    }
    if (token) {
      const queryTokenAllowed = req.method === 'POST' && (u.pathname === '/mcp' || u.pathname === '/');
      const supplied = String(req.headers['x-marina-token'] || (String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')) || (queryTokenAllowed ? (u.searchParams.get('token') || '') : '') || '');
      if (!tokenMatches(supplied, token)) return sendJson(res, 401, { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unauthorized' } });
    }
    if (u.pathname !== '/mcp' && u.pathname !== '/') return sendJson(res, 404, { error: 'not found: POST /mcp' });
    if (req.method !== 'POST') {
      res.setHeader('allow', 'POST');
      return sendJson(res, 405, { error: 'method not allowed: use POST /mcp' });
    }
    const originHeader = req.headers.origin;
    if (originHeader !== undefined) {
      let originHost = null;
      try {
        const ou = new URL(String(originHeader));
        if (ou.protocol === 'http:' || ou.protocol === 'https:') originHost = ou.host.toLowerCase();
      } catch (_) { originHost = null; }
      if (!originHost || originHost !== hostParsed.host) return sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Origin not allowed' } });
    } else if (req.headers.referer) {
      let refHost = null;
      try {
        const ru = new URL(String(req.headers.referer));
        if (ru.protocol === 'http:' || ru.protocol === 'https:') refHost = ru.host.toLowerCase();
      } catch (_) { refHost = null; }
      if (!refHost || refHost !== hostParsed.host) return sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Referer not allowed' } });
    }
    const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return sendJson(res, 403, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'cross-site request blocked' } });
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (!ct || (ct !== 'application/json' && !/^application\/[a-z0-9.+-]+\+json$/.test(ct))) {
      return sendJson(res, 415, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'content-type must be application/json' } });
    }
    let body;
    try { body = JSON.parse(await readReqBody(req)); }
    catch (e) {
      if (e && e.code === 'BODY_TOO_LARGE') return sendJson(res, 413, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request body too large' } });
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: invalid JSON' } });
    }
    const crypto = require('node:crypto');
    const wantsSse = String(req.headers.accept || '').toLowerCase().includes('text/event-stream');
    const rawSession = req.headers['mcp-session-id'];
    let sessionIn = null;
    if (rawSession !== undefined) {
      sessionIn = String(rawSession);
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(sessionIn)) return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid mcp-session-id header' } });
    }
    const reply = (payload, isInit) => {
      const sid = sessionIn || (isInit ? crypto.randomBytes(12).toString('hex') : null);
      if (wantsSse) {
        const headers = { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
        if (sid) headers['mcp-session-id'] = sid;
        res.writeHead(200, headers);
        const items = Array.isArray(payload) ? payload : [payload];
        for (const item of items) res.write('event: message\ndata: ' + JSON.stringify(item) + '\n\n');
        return res.end();
      }
      if (sid) res.setHeader('mcp-session-id', sid);
      return sendJson(res, 200, payload);
    };
    if (Array.isArray(body)) {
      // JSON-RPC batch: answer all requests with ids; notifications get 202 if nothing to return.
      if (!body.length) return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: empty batch' } });
      const out = [];
      for (const m of body) {
        if (!m || typeof m !== 'object' || Array.isArray(m)) {
          out.push({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
          continue;
        }
        try { const r = await handler.handleMessage(m); if (r) out.push(r); }
        catch (e) { out.push({ jsonrpc: '2.0', id: m.id !== undefined ? m.id : null, error: { code: -32603, message: 'Internal server error' } }); }
      }
      if (!out.length) { res.writeHead(202); return res.end(); }
      return reply(out, body.some((m) => m && m.method === 'initialize'));
    }
    if (!body || typeof body !== 'object') return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: JSON-RPC object required' } });
    try {
      const resp = await handler.handleMessage(body);
      if (!resp) { res.writeHead(202); return res.end(); }
      return reply(resp, body.method === 'initialize');
    } catch (e) {
      return sendJson(res, 500, { jsonrpc: '2.0', id: body.id !== undefined ? body.id : null, error: { code: -32603, message: 'Internal server error' } });
    }
  }
  const server = http.createServer((req, res) => {
    handleReq(req, res).catch(() => {
      try {
        if (!res.headersSent) sendJson(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal server error' } });
        else { try { res.end(); } catch (_) { /* ignore */ } }
      } catch (_) { /* ignore */ }
    });
  });
  try {
    server.headersTimeout = 20000;
    server.requestTimeout = 120000;
    server.keepAliveTimeout = 5000;
  } catch (_) { /* ignore */ }
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const hostPart = host === '0.0.0.0' ? 'localhost' : (String(host).includes(':') && !String(host).startsWith('[') ? '[' + host + ']' : host);
      resolve({
        server, host, port: addr.port, token: token || null,
        url: 'http://' + hostPart + ':' + addr.port + '/mcp',
        close: () => new Promise((r) => {
          try { server.close(() => r()); } catch (_) { r(); }
          try {
            if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
            if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
          } catch (_) { /* ignore */ }
        }),
      });
    });
  });
}

function serveStdio(marina, opts = {}) {
  const handler = createMcpHandler(marina, opts);
  let buf = '';
  let discarding = false;
  const send = (obj) => { try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (_) { /* ignore */ } };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    let data = chunk;
    if (discarding) {
      const nl = data.indexOf('\n');
      if (nl < 0) return;
      data = data.slice(nl + 1);
      discarding = false;
    }
    buf += data;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '').trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      if (line.length > MAX_STDIO_LINE) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } });
        continue;
      }
      let msg;
      try { msg = JSON.parse(line); } catch (_) {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        continue;
      }
      Promise.resolve(handler.handleMessage(msg))
        .then((resp) => {
          if (resp) send(resp);
          // Project activation reloads adapters and can change tools/list; notify stdio clients.
          const called = msg && msg.method === 'tools/call' && msg.params && String(msg.params.name || '');
          if (resp && resp.result && !resp.result.isError && /(^|_)(workspace_|marina_)?activate_project$/.test(called)) {
            send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
          }
        })
        .catch((e) => {
          if (msg && typeof msg === 'object' && msg.id !== undefined) {
            send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: e && e.message ? e.message : String(e) } });
          }
          process.stderr.write('[marina] mcp handler error: ' + (e && e.stack ? e.stack : e) + '\n');
        });
    }
    if (buf.length > MAX_STDIO_LINE) {
      buf = '';
      discarding = true;
      send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Request too large' } });
    }
  });
}

module.exports = { createMcpHandler, serveStdio, startMcpHttp };
