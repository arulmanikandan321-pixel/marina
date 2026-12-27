'use strict';
/**
 * Minimal MCP client for remote Streamable HTTP servers (JSON or SSE responses).
 * POST JSON-RPC to the endpoint; keeps the mcp-session-id header between calls.
 */
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_ERROR_BYTES = 64 * 1024;
const MAX_SSE_EVENT_BYTES = 4 * 1024 * 1024;
const MAX_SSE_TOTAL_BYTES = 32 * 1024 * 1024;

async function readTextCapped(res, maxBytes, label) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const txt = await res.text();
    if (Buffer.byteLength(txt, 'utf8') > maxBytes) throw new Error(label + ' too large (max ' + maxBytes + ' bytes)');
    return txt;
  }
  const reader = res.body.getReader();
  const chunks = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (total + value.length > maxBytes) {
        try { await reader.cancel(); } catch (_) { /* ignore */ }
        throw new Error(label + ' too large (max ' + maxBytes + ' bytes)');
      }
      chunks.push(Buffer.from(value)); total += value.length;
    }
  } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
  return Buffer.concat(chunks).toString('utf8');
}

class HttpMcpClient {
  constructor(name, url, opts = {}) {
    this.name = name;
    this.url = String(url || '');
    this.headers = (opts.headers && typeof opts.headers === 'object') ? opts.headers : {};
    this.nextId = 1;
    this.sessionId = null;
    this.clientInfo = opts.clientInfo || { name: 'marina', version: require('../package.json').version };
    this.timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 30000;
  }

  async _post(body, timeoutMs) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs || this.timeoutMs);
    try {
      const headers = {
        'content-type': 'application/json',
        'accept': 'application/json, text/event-stream',
        ...this.headers,
      };
      if (this.sessionId) headers['mcp-session-id'] = this.sessionId;
      const res = await fetch(this.url, { method: 'POST', headers, body: JSON.stringify(body), signal: ac.signal });
      const sid = res.headers.get('mcp-session-id');
      if (sid) this.sessionId = sid;
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 202 || res.status === 204) return null;
      if (!res.ok) {
        let t = ''; try { t = await readTextCapped(res, MAX_ERROR_BYTES, 'MCP HTTP error response'); } catch (_) { /* ignore */ }
        throw new Error('HTTP MCP error ' + res.status + (t ? ': ' + t.slice(0, 300) : ''));
      }
      if (ct.includes('text/event-stream')) {
        return await this._readSse(res, body && body.id);
      }
      const txt = await readTextCapped(res, MAX_RESPONSE_BYTES, 'MCP HTTP response');
      let data;
      try { data = JSON.parse(txt); } catch (_) { throw new Error('invalid JSON response from MCP HTTP server'); }
      return data;
    } finally { clearTimeout(timer); }
  }

  async _readSse(res, wantId) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = ''; let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.length) {
          totalBytes += value.length;
          if (totalBytes > MAX_SSE_TOTAL_BYTES) throw new Error('MCP SSE response too large (max ' + MAX_SSE_TOTAL_BYTES + ' bytes)');
        }
        buf = (buf + dec.decode(value, { stream: true })).replace(/\r\n/g, '\n');
        if (buf.length > MAX_SSE_EVENT_BYTES) throw new Error('MCP SSE event too large (max ' + MAX_SSE_EVENT_BYTES + ' chars)');
        let sep;
        while ((sep = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, sep);
          buf = buf.slice(sep + 2);
          const dataLines = block.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim());
          if (!dataLines.length) continue;
          let payload;
          try { payload = JSON.parse(dataLines.join('\n')); } catch (_) { continue; }
          if (Array.isArray(payload)) {
            if (wantId == null) return payload;
            const hit = payload.find((it) => it && it.id === wantId);
            if (hit) return hit;
            continue;
          }
          if (wantId == null || (payload && payload.id === wantId)) return payload;
        }
      }
    } finally {
      try { await reader.cancel(); } catch (_) { /* ignore */ }
      try { reader.releaseLock(); } catch (_) { /* ignore */ }
    }
    return null;
  }

  async request(method, params = {}, timeoutMs = this.timeoutMs) {
    const id = this.nextId++;
    const msg = await this._post({ jsonrpc: '2.0', id, method, params }, timeoutMs);
    if (!msg) throw new Error('HTTP MCP returned empty response for ' + method);
    if (msg.error) throw Object.assign(new Error(msg.error.message || 'MCP error'), { code: msg.error.code, data: msg.error.data });
    return msg.result;
  }

  async notify(method, params = {}) {
    await this._post({ jsonrpc: '2.0', method, params }, 10000).catch(() => null);
  }

  async initialize() {
    const res = await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: this.clientInfo,
    });
    await this.notify('notifications/initialized', {});
    return res;
  }

  async listTools() {
    const res = await this.request('tools/list', {});
    return (res && Array.isArray(res.tools)) ? res.tools : [];
  }

  async callTool(name, args, timeoutMs = 60000) {
    return this.request('tools/call', { name, arguments: args || {} }, timeoutMs);
  }

  async listResources(timeoutMs = 10000) {
    const res = await this.request('resources/list', {}, timeoutMs);
    return (res && Array.isArray(res.resources)) ? res.resources : [];
  }

  async readResource(uri, timeoutMs = 15000) {
    return this.request('resources/read', { uri }, timeoutMs);
  }

  async listPrompts(timeoutMs = 10000) {
    const res = await this.request('prompts/list', {}, timeoutMs);
    return (res && Array.isArray(res.prompts)) ? res.prompts : [];
  }

  async getPrompt(name, args, timeoutMs = 15000) {
    return this.request('prompts/get', { name, arguments: args || {} }, timeoutMs);
  }

  stop() { /* nothing to kill for HTTP */ }
}

module.exports = { HttpMcpClient };
