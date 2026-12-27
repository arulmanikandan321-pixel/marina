/**
 * Minimal JSON-RPC 2.0 over stdio client for MCP servers (newline-delimited).
 * Spawns a child process, performs initialize + initialized, exposes request().
 */
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const PKG_VERSION = require('../package.json').version;
const MAX_STDIO_LINE_CHARS = 4 * 1024 * 1024;
const MAX_STDERR_CHUNK_CHARS = 4000;

class StdioMcpClient extends EventEmitter {
  constructor(name, command, args, opts = {}) {
    super();
    this.name = name;
    this.command = command;
    this.args = Array.isArray(args) ? args : [];
    this.env = { ...process.env, ...(opts.env || {}) };
    this.cwd = opts.cwd || undefined;
    this.log = opts.log || (() => {});
    this.nextId = 1;
    this.pending = new Map();
    this.proc = null;
    this.stderrTail = [];
    this.started = false;
  }

  _rejectPending(message) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      try { reject(new Error(message)); } catch (_) { /* ignore */ }
    }
    this.pending.clear();
  }

  start() {
    if (this.started) return;
    this.started = true;
    const isWin = process.platform === 'win32';
    const cmd = isWin && /^npx$/i.test(this.command) ? 'npx.cmd' : this.command;
    // .cmd/.bat shims need a shell on Windows; real executables (node.exe etc.) must NOT use one.
    const needShell = isWin && /\.(cmd|bat)$/i.test(cmd);
    this.proc = spawn(cmd, this.args, {
      cwd: this.cwd,
      env: this.env,
      shell: needShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const proc = this.proc;
    // Prevent an EPIPE on stdin from surfacing as an uncaught stream error.
    try { proc.stdin.on('error', () => { /* exit/error handlers reject pending */ }); } catch (_) { /* ignore */ }
    let buf = '';
    const abortOversize = (detail) => {
      buf = '';
      const msg = 'MCP server ' + this.name + ' ' + detail + ' (max ' + MAX_STDIO_LINE_CHARS + ' chars)';
      this._rejectPending(msg);
      if (this.proc === proc) { this.proc = null; this.started = false; }
      try { proc.kill(); } catch (_) { /* ignore */ }
    };
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk) => {
      if (this.proc !== proc) return;
      buf += chunk;
      if (buf.length > MAX_STDIO_LINE_CHARS && buf.indexOf('\n') < 0) { abortOversize('stdout line exceeded limit'); return; }
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        if (idx > MAX_STDIO_LINE_CHARS) { abortOversize('stdout line exceeded limit'); return; }
        const line = buf.slice(0, idx).replace(/\r$/, '').trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        try { this._onMessage(JSON.parse(line)); } catch (_) { /* non-JSON noise on stdout: ignore */ }
      }
      if (buf.length > MAX_STDIO_LINE_CHARS) abortOversize('stdout line exceeded limit');
    });
    proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      const s = String(chunk || '').slice(0, MAX_STDERR_CHUNK_CHARS);
      this.stderrTail.push(s);
      if (this.stderrTail.length > 20) this.stderrTail.shift();
      this.log('[' + this.name + '] ' + s.trim());
    });
    proc.on('exit', (code, signal) => {
      const active = this.proc === proc;
      if (active) { this.proc = null; this.started = false; this._rejectPending('MCP server ' + this.name + ' exited (code=' + code + (signal ? ', signal=' + signal : '') + ')'); }
      this.emit('exit', { code, signal });
    });
    proc.on('error', (err) => {
      const active = this.proc === proc;
      if (active) { this.proc = null; this.started = false; this._rejectPending('MCP server ' + this.name + ' failed to start: ' + (err && err.message ? err.message : String(err))); }
    });
  }

  _onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.id != null && (msg.result !== undefined || msg.error !== undefined)) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) entry.reject(Object.assign(new Error(msg.error.message || 'MCP error'), { code: msg.error.code, data: msg.error.data }));
      else entry.resolve(msg.result);
    }
  }

  _write(obj) {
    if (!this.proc || !this.proc.stdin || !this.proc.stdin.writable) throw new Error('MCP server ' + this.name + ' not writable');
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request(method, params = {}, timeoutMs = 30000) {
    if (!this.started) this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('MCP request timeout: ' + method + ' (' + this.name + ')'));
      }, timeoutMs);
      if (timer.unref) timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try { this._write({ jsonrpc: '2.0', id, method, params }); }
      catch (e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }

  notify(method, params = {}) {
    if (!this.started) this.start();
    this._write({ jsonrpc: '2.0', method, params });
  }

  async initialize(clientInfo = { name: 'marina', version: PKG_VERSION }) {
    const res = await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo,
    });
    this.notify('notifications/initialized', {});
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

  stop() {
    const proc = this.proc;
    this.proc = null;
    this.started = false;
    this._rejectPending('MCP server ' + this.name + ' stopped');
    if (!proc) return;
    try { proc.kill(); } catch (_) { /* already dead */ }
  }
}

module.exports = { StdioMcpClient };
