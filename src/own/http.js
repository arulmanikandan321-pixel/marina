'use strict';
const { text, errResult, promptArg } = require('./filesystem');
const { isLocalHost, checkDnsPublic } = require('./web');

function hostAllowed(url, allowedDomains) {
  if (!Array.isArray(allowedDomains) || allowedDomains.length === 0) return true;
  const host = url.hostname.toLowerCase();
  return allowedDomains.some((d) => {
    const dom = String(d || '').toLowerCase().trim().replace(/^\*\./, '');
    if (!dom) return false;
    return host === dom || host.endsWith('.' + dom);
  });
}

function getPath(obj, dotted) {
  let cur = obj;
  for (const part of String(dotted || '').split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function createHttpAdapter(cfg) {
  const allowedDomains = (cfg && cfg.allowedDomains) || [];
  const allowLocal = !!(cfg && cfg.allowLocal === true);
  const maxBytes = Math.min(Number(cfg && cfg.maxResponseBytes) || 200000, 2000000);

  function validateUrl(raw) {
    let url;
    try { url = new URL(String(raw)); } catch (_) { return { error: 'invalid url' }; }
    if (!/^https?:$/.test(url.protocol)) return { error: 'only http/https supported' };
    if (!allowLocal && isLocalHost(url.hostname)) return { error: 'local/private address blocked (set adapters.http-client.allowLocal=true to allow)' };
    if (!hostAllowed(url, allowedDomains)) return { error: 'host not in allowedDomains: ' + url.hostname };
    return { url };
  }

  async function readBounded(res, limit) {
    if (!res.body || typeof res.body.getReader !== 'function') {
      const buf = Buffer.from(await res.arrayBuffer());
      return { buf: buf.slice(0, limit), truncated: buf.length > limit };
    }
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0; let truncated = false;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || !value.length) continue;
        if (total + value.length > limit) {
          const room = Math.max(0, limit - total);
          if (room > 0) chunks.push(Buffer.from(value.slice(0, room)));
          total += room;
          truncated = true;
          try { await reader.cancel(); } catch (_) { /* ignore */ }
          break;
        }
        chunks.push(Buffer.from(value));
        total += value.length;
      }
    } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
    return { buf: Buffer.concat(chunks), truncated };
  }

  function stripSensitiveHeaders(headers) {
    const out = {};
    for (const [k, v] of Object.entries(headers || {})) {
      if (/^(authorization|cookie|proxy-authorization)$/i.test(k)) continue;
      out[k] = v;
    }
    return out;
  }

  async function doFetch(rawUrl, opts = {}) {
    let current = validateUrl(rawUrl);
    if (current.error) return { error: current.error };
    let method = String(opts.method || 'GET').toUpperCase();
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method)) return { error: 'unsupported method' };
    const timeout = Math.min(Math.max(Number(opts.timeoutMs) || 15000, 500), 60000);
    const limit = Math.min(Math.max(Number(opts.maxBytes) || maxBytes, 1000), 2000000);
    let headers = (opts.headers && typeof opts.headers === 'object') ? { ...opts.headers } : undefined;
    let body = (method === 'GET' || method === 'HEAD') ? undefined : (opts.body !== undefined ? String(opts.body) : undefined);
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeout);
    const started = Date.now();
    const dnsCache = new Map();
    try {
      let res = null;
      for (let hops = 0; hops <= 5; hops++) {
        if (!allowLocal) {
          const dnsErr = await checkDnsPublic(current.url.hostname, dnsCache);
          if (dnsErr) return { error: dnsErr.replace('web adapter config', 'http-client config') };
        }
        res = await fetch(current.url.toString(), { method, headers, body, redirect: 'manual', signal: ac.signal });
        const status = res.status;
        const location = res.headers.get('location');
        if ([301, 302, 303, 307, 308].includes(status) && location) {
          try { await res.body?.cancel(); } catch (_) { /* ignore */ }
          if (hops === 5) return { error: 'too many redirects (max 5)' };
          let next; try { next = new URL(location, current.url); } catch (_) { return { error: 'invalid redirect location' }; }
          const nv = validateUrl(next.toString());
          if (nv.error) return { error: 'redirect ' + nv.error };
          if (next.origin !== current.url.origin) headers = headers ? stripSensitiveHeaders(headers) : headers;
          if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
            method = 'GET'; body = undefined;
            if (headers) { const h = { ...headers }; delete h['content-type']; delete h['Content-Type']; delete h['content-length']; delete h['Content-Length']; headers = h; }
          }
          current = nv;
          continue;
        }
        break;
      }
      const { buf, truncated } = await readBounded(res, limit);
      const bodyText = buf.toString('utf8');
      const hdrs = {};
      res.headers.forEach((val, k) => { hdrs[k] = val; });
      return { status: res.status, ok: res.status >= 200 && res.status < 300, url: current.url.toString(), headers: hdrs, bytes: buf.length, truncated, body: bodyText, elapsedMs: Date.now() - started };
    } catch (e) {
      return { error: 'request failed: ' + (e && e.message ? e.message : String(e)), elapsedMs: Date.now() - started };
    } finally { clearTimeout(t); }
  }

  const tools = [
    {
      name: 'http_request',
      description: 'Make an HTTP(S) request and return status, headers and body (truncated).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, method: { type: 'string' }, headers: { type: 'object' }, body: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await doFetch(a.url, a);
        if (r.error) return errResult(r.error);
        return text(JSON.stringify({ status: r.status, url: r.url, headers: r.headers, bytes: r.bytes, truncated: r.truncated, body: r.body }, null, 2));
      },
    },
    {
      name: 'http_batch',
      description: 'Run up to 20 HTTP requests in one call (sequential; returns status/body per request).',
      inputSchema: { type: 'object', properties: { requests: { type: 'array', items: { type: 'object' } }, timeoutMs: { type: 'number' } }, required: ['requests'] },
      handler: async (a) => {
        if (!Array.isArray(a.requests) || !a.requests.length) return errResult('requests array required');
        if (a.requests.length > 20) return errResult('max 20 requests per batch');
        const out = [];
        for (let i = 0; i < a.requests.length; i++) {
          const rq = a.requests[i] || {};
          const r = await doFetch(rq.url, { method: rq.method, headers: rq.headers, body: rq.body, timeoutMs: rq.timeoutMs || a.timeoutMs });
          out.push(r.error ? { index: i, url: rq.url, ok: false, error: r.error } : { index: i, url: r.url, ok: r.ok, status: r.status, elapsedMs: r.elapsedMs, body: r.body.slice(0, 20000) });
        }
        return text(JSON.stringify(out, null, 2));
      },
    },
    {
      name: 'http_assert',
      description: 'Request a URL and assert status / body substring / JSON path value; returns per-check results.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, method: { type: 'string' }, headers: { type: 'object' }, body: { type: 'string' }, expectedStatus: { type: ['number', 'array'] }, contains: { type: 'string' }, jsonPath: { type: 'string' }, equals: {}, maxTimeMs: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await doFetch(a.url, a);
        if (r.error) return errResult(r.error);
        const checks = [];
        if (a.expectedStatus !== undefined) {
          const exp = Array.isArray(a.expectedStatus) ? a.expectedStatus.map(Number) : [Number(a.expectedStatus)];
          checks.push({ name: 'status', ok: exp.includes(r.status), expected: exp, actual: r.status });
        }
        if (a.contains !== undefined) checks.push({ name: 'contains', ok: r.body.includes(String(a.contains)), expected: String(a.contains) });
        if (a.jsonPath !== undefined) {
          let parsed = null;
          try { parsed = JSON.parse(r.body); } catch (_) { /* invalid json */ }
          const val = parsed == null ? undefined : getPath(parsed, a.jsonPath);
          const ok = a.equals === undefined ? val !== undefined : JSON.stringify(val) === JSON.stringify(a.equals);
          checks.push({ name: 'jsonPath', ok, path: a.jsonPath, value: val, equals: a.equals });
        }
        if (a.maxTimeMs !== undefined) checks.push({ name: 'maxTimeMs', ok: r.elapsedMs <= Number(a.maxTimeMs), elapsedMs: r.elapsedMs, maxTimeMs: Number(a.maxTimeMs) });
        const ok = checks.every((c) => c.ok);
        return text(JSON.stringify({ ok, status: r.status, elapsedMs: r.elapsedMs, checks }, null, 2));
      },
    },
    {
      name: 'http_login',
      description: 'POST credentials and extract a token field (default token, common alternatives), returning it with a ready auth header.',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, body: { type: 'string' }, headers: { type: 'object' }, tokenField: { type: 'string' }, altFields: { type: 'array', items: { type: 'string' } }, headerName: { type: 'string' }, prefix: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const r = await doFetch(a.url, { method: a.method || 'POST', headers: { 'content-type': 'application/json', ...(a.headers || {}) }, body: a.body, timeoutMs: a.timeoutMs });
        if (r.error) return errResult(r.error);
        let parsed = null; try { parsed = JSON.parse(r.body); } catch (_) { /* no json */ }
        const fields = [a.tokenField || 'token', ...(Array.isArray(a.altFields) ? a.altFields : ['accessToken', 'access_token', 'jwt', 'data.token', 'data.accessToken', 'data.access_token'])];
        let token = null; let foundField = null;
        if (parsed && typeof parsed === 'object') {
          for (const f of fields) { const v = getPath(parsed, f); if (typeof v === 'string' && v.length >= 4) { token = v; foundField = f; break; } }
        }
        if (!token) return errResult(JSON.stringify({ ok: false, status: r.status, error: 'no token field found in response', tried: fields, body: r.body.slice(0, 500) }));
        const headerName = String(a.headerName || 'Authorization');
        const prefix = a.prefix != null ? String(a.prefix) : 'Bearer ';
        return text(JSON.stringify({ ok: r.ok, status: r.status, tokenField: foundField, token, header: { [headerName]: prefix + token } }, null, 2));
      },
    },
    {
      name: 'http_probe',
      description: 'Probe multiple paths on a base URL and report reachability/status/latency.',
      inputSchema: { type: 'object', properties: { baseUrl: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } }, method: { type: 'string' }, headers: { type: 'object' }, timeoutMs: { type: 'number' } }, required: ['baseUrl'] },
      handler: async (a) => {
        let base;
        try { base = new URL(String(a.baseUrl)); } catch (_) { return errResult('invalid baseUrl'); }
        const paths = Array.isArray(a.paths) && a.paths.length ? a.paths.slice(0, 30) : ['/'];
        const results = [];
        for (const p of paths) {
          const url = new URL(String(p), base).toString();
          const r = await doFetch(url, { method: a.method || 'GET', headers: a.headers, timeoutMs: a.timeoutMs || 8000, maxBytes: 2000 });
          results.push(r.error ? { path: String(p), ok: false, error: r.error } : { path: String(p), url: r.url, ok: r.ok, status: r.status, elapsedMs: r.elapsedMs });
        }
        return text(JSON.stringify({ baseUrl: base.toString(), reachable: results.filter((x) => x.ok).length, total: results.length, results }, null, 2));
      },
    },
    {
      name: 'http_wait_for',
      description: 'Poll a URL until expected status and/or body substring appears (bounded timeout).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, method: { type: 'string' }, headers: { type: 'object' }, expectStatus: { type: ['number', 'array'] }, contains: { type: 'string' }, intervalMs: { type: 'number' }, timeoutMs: { type: 'number' } }, required: ['url'] },
      handler: async (a) => {
        const timeoutMs = Math.min(Math.max(Number(a.timeoutMs) || 10000, 200), 60000);
        const intervalMs = Math.min(Math.max(Number(a.intervalMs) || 500, 100), 5000);
        const expected = a.expectStatus !== undefined ? (Array.isArray(a.expectStatus) ? a.expectStatus.map(Number) : [Number(a.expectStatus)]) : null;
        const started = Date.now();
        let attempts = 0; let last = null;
        while (Date.now() - started < timeoutMs) {
          attempts += 1;
          const r = await doFetch(a.url, { method: a.method || 'GET', headers: a.headers, timeoutMs: Math.min(5000, timeoutMs), maxBytes: 10000 });
          last = r;
          if (!r.error) {
            const statusOk = !expected || expected.includes(r.status);
            const textOk = a.contains === undefined || r.body.includes(String(a.contains));
            if (statusOk && textOk) return text(JSON.stringify({ ok: true, attempts, status: r.status, elapsedMs: Date.now() - started }));
          }
          await new Promise((res) => setTimeout(res, Math.min(intervalMs, Math.max(0, timeoutMs - (Date.now() - started)))));
        }
        return text(JSON.stringify({ ok: false, attempts, elapsedMs: Date.now() - started, status: last && !last.error ? last.status : null, error: last && last.error ? last.error : 'condition not met before timeout' }));
      },
    },
    {
      name: 'http_graphql',
      description: 'Send a GraphQL query/mutation as JSON POST and return status, data and errors.',
      inputSchema: { type: 'object', properties: { endpoint: { type: 'string' }, query: { type: 'string' }, variables: { type: 'object' }, operationName: { type: 'string' }, headers: { type: 'object' }, timeoutMs: { type: 'number' } }, required: ['endpoint', 'query'] },
      handler: async (a) => {
        const payload = { query: String(a.query || '') };
        if (a.variables && typeof a.variables === 'object') payload.variables = a.variables;
        if (a.operationName) payload.operationName = String(a.operationName);
        const r = await doFetch(a.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...(a.headers || {}) }, body: JSON.stringify(payload), timeoutMs: a.timeoutMs, maxBytes: 200000 });
        if (r.error) return errResult(r.error);
        let parsed = null; try { parsed = JSON.parse(r.body); } catch (_) { /* invalid */ }
        if (!parsed || typeof parsed !== 'object') return text(JSON.stringify({ status: r.status, ok: false, data: null, errors: [{ message: 'response was not JSON' }], body: r.body.slice(0, 2000) }, null, 2));
        return text(JSON.stringify({ status: r.status, ok: r.ok && !(Array.isArray(parsed.errors) && parsed.errors.length), data: parsed.data, errors: parsed.errors || [] }, null, 2));
      },
    },
  ];
    function prompts() {
    return [{ name: "call_api", description: "Call an HTTP API URL and verify the response (status, body, expectations)", arguments: [{ name: "url", description: "URL to call", required: true }, { name: "method", description: "HTTP method (default GET)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "call_api") return null;
    const a0 = promptArg(args && args.url, 500);
    const text = "Call this API using Marina http-client tools" + (a0 ? " " + a0 : " (ask the user for the URL)") + ":\n\n1. http_probe first to check reachability/status.\n2. http_request (or http_graphql for GraphQL) for the real call.\n3. http_assert for expected status/body checks when the user gave expectations.\nReport status, timing, and a trimmed body summary; never print secrets from headers.";
    return { description: "Call an HTTP API URL and verify the response (status, body, expectations)", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'http-client', tools, prompts, getPrompt };
}

module.exports = { createHttpAdapter, hostAllowed };
