'use strict';
/**
 * Own database adapters (Marina own, MIT, zero external dependencies):
 *  - sqlite-own: node:sqlite (Node >=22.5) read-only queries/schema by default, writes gated.
 *  - redis-own: minimal RESP2 client over node:net (read commands, writes gated).
 */
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');
const { text, errResult, promptArg } = require('./filesystem');
const { insideAnyRoot, checkReadableTarget, checkWritableTarget } = require('./safeFs');

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function normPath(p) { return String(p || '').replace(/\\/g, '/'); }
function sqliteRootsOf(cfg, ctx) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()];
  return raw.map((r) => path.resolve(String(r)));
}
function resolveDatabase(cfg, projectDir, a, roots) {
  const raw = (a && a.database) || cfg.database || process.env.SQLITE_DATABASE || '';
  if (raw) {
    if (!/\.(db|sqlite|sqlite3)$/i.test(String(raw))) return { error: 'database path must end with .db/.sqlite/.sqlite3' };
    const p = path.resolve(projectDir, String(raw));
    if (!insideAnyRoot(p, roots)) return { error: 'database path outside allowed roots: ' + raw };
    return p;
  }
  const found = [];
  try {
    for (const f of fs.readdirSync(projectDir)) if (/\.(db|sqlite|sqlite3)$/i.test(f) && !found.includes(f)) found.push(f);
  } catch (_) { /* ignore */ }
  if (found.length === 1) {
    const p = path.resolve(projectDir, found[0]);
    if (!insideAnyRoot(p, roots)) return { error: 'database path outside allowed roots: ' + found[0] };
    return p;
  }
  return { error: found.length > 1 ? ('multiple SQLite databases found: ' + found.join(', ') + ' — pass database') : 'no SQLite database specified (pass database or configure database)' };
}
function sqliteLinkError(p, roots, forWrite) {
  const guard = forWrite ? checkWritableTarget(p, roots) : checkReadableTarget(p, roots);
  if (guard) return guard;
  let lst; try { lst = fs.lstatSync(p); } catch (_) { return 'SQLite database not found: ' + p; }
  if (lst.isSymbolicLink() || !lst.isFile()) return 'SQLite database must be a regular file inside allowed roots: ' + p;
  if (lst.nlink > 1) return 'refusing to open a hardlinked SQLite database: ' + p;
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const side = p + suffix;
    let sl = null; try { sl = fs.lstatSync(side); } catch (_) { sl = null; }
    if (sl) {
      if (sl.isSymbolicLink() || sl.nlink > 1 || !sl.isFile() || !insideAnyRoot(side, roots)) {
        return 'refusing SQLite sidecar file (link/outside): ' + path.basename(side);
      }
    }
  }
  return null;
}
function createSqliteOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const projectDir = path.resolve(ctx.projectDir || process.cwd());
  const roots = sqliteRootsOf(cfg, ctx);
  const allowWrite = cfg.allowWrite === true;
  function loadSqlite() {
    try { return require('node:sqlite'); } catch (_) { return null; }
  }
  function openDb(a) {
    const mod = loadSqlite();
    if (!mod || !mod.DatabaseSync) return { error: 'node:sqlite is unavailable in this Node runtime (requires Node >= 22.5)' };
    const p = resolveDatabase(cfg, projectDir, a, roots);
    if (p && typeof p === 'object' && p.error) return { error: p.error };
    const linkErr = sqliteLinkError(p, roots, false);
    if (linkErr) return { error: linkErr };
    try { return { db: new mod.DatabaseSync(p, { readOnly: true }), path: p }; } catch (e) { return { error: 'could not open database: ' + e.message }; }
  }
  function sanitizeRow(row) {
    const out = {};
    for (const [k, v] of Object.entries(row || {})) out[k] = typeof v === 'bigint' ? Number(v) : (Buffer.isBuffer(v) ? '[blob ' + v.length + ' bytes]' : (v instanceof Uint8Array ? '[blob ' + v.length + ' bytes]' : v));
    return out;
  }
  const tools = [
    {
      name: 'sqlite_tables', description: 'List tables and views in a SQLite database (optionally with approximate row counts). Default database: config.database or the single .db file in the project root.',
      inputSchema: { type: 'object', properties: { database: { type: 'string' }, counts: { type: 'boolean' } } },
      handler: async (a) => {
        const o = openDb(a); if (o.error) return errResult(o.error);
        try {
          const rows = o.db.prepare("SELECT type,name,sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
          const out = rows.map((r) => {
            const item = { name: r.name, type: r.type };
            if (a && a.counts === true && r.type === 'table') { try { item.rows = sanitizeRow(o.db.prepare('SELECT COUNT(*) AS n FROM "' + String(r.name).replace(/"/g, '""') + '"').get()).n; } catch (_) { /* ignore */ } }
            return item;
          });
          return jsonText({ ok: true, database: o.path, total: out.length, tables: out });
        } catch (e) { return errResult(e.message); } finally { try { o.db.close(); } catch (_) { /* ignore */ } }
      },
    },
    {
      name: 'sqlite_schema', description: 'Describe SQLite table/view columns (PRAGMA table_info) and CREATE SQL. Pass table for one table or omit for all.',
      inputSchema: { type: 'object', properties: { database: { type: 'string' }, table: { type: 'string' } } },
      handler: async (a) => {
        const o = openDb(a); if (o.error) return errResult(o.error);
        try {
          let rows = o.db.prepare("SELECT type,name,sql FROM sqlite_master WHERE type IN ('table','view','index','trigger') AND name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
          if (a && a.table) rows = rows.filter((r) => r.name === String(a.table));
          const tables = [];
          for (const r of rows) {
            const item = { type: r.type, name: r.name, sql: r.sql || null };
            if (r.type === 'table' || r.type === 'view') {
              try { item.columns = o.db.prepare('PRAGMA table_info("' + String(r.name).replace(/"/g, '""') + '")').all().map((c) => ({ name: c.name, type: c.type, notnull: !!c.notnull, pk: !!c.pk, dflt: c.dflt_value })); } catch (_) { /* ignore */ }
            }
            tables.push(item);
          }
          return jsonText({ ok: true, database: o.path, total: tables.length, objects: tables });
        } catch (e) { return errResult(e.message); } finally { try { o.db.close(); } catch (_) { /* ignore */ } }
      },
    },
    {
      name: 'sqlite_indexes', description: 'List SQLite indexes (name, table, columns, unique/origin, SQL); optional table filter.',
      inputSchema: { type: 'object', properties: { database: { type: 'string' }, table: { type: 'string' } } },
      handler: async (a) => {
        const o = openDb(a); if (o.error) return errResult(o.error);
        try {
          let rows = o.db.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY tbl_name, name").all();
          if (a && a.table) rows = rows.filter((r) => r.tbl_name === String(a.table));
          const out = [];
          for (const r of rows) {
            const item = { name: r.name, table: r.tbl_name, sql: r.sql || null, columns: [], unique: null, origin: null };
            try { item.columns = o.db.prepare('PRAGMA index_info("' + String(r.name).replace(/"/g, '""') + '")').all().map((c) => c.name); } catch (_) { /* ignore */ }
            try {
              const list = o.db.prepare('PRAGMA index_list("' + String(r.tbl_name).replace(/"/g, '""') + '")').all();
              const meta = list.find((x) => x.name === r.name);
              if (meta) { item.unique = !!meta.unique; item.origin = meta.origin || null; }
            } catch (_) { /* ignore */ }
            out.push(item);
          }
          return jsonText({ ok: true, database: o.path, total: out.length, indexes: out });
        } catch (e) { return errResult(e.message); } finally { try { o.db.close(); } catch (_) { /* ignore */ } }
      },
    },
    {
      name: 'sqlite_query', description: 'Run a read-only SQLite query (SELECT/WITH/PRAGMA/EXPLAIN/VALUES). Returns rows capped at maxRows.',
      inputSchema: { type: 'object', properties: { sql: { type: 'string' }, database: { type: 'string' }, maxRows: { type: 'number' } }, required: ['sql'] },
      handler: async (a) => {
        const sql = String((a && a.sql) || '').trim().replace(/;+\s*$/, '');
        if (!sql) return errResult('sql is required');
        if (!/^(select|with|pragma|explain|values)\b/i.test(sql)) return errResult('only read-only SQL is allowed (select/with/pragma/explain/values)');
        if (/\b(attach|detach|writable_schema|load_extension)\b/i.test(sql)) return errResult('read-only SQL only (attach/detach/extension loading blocked)');
        const withoutTrailing = sql.replace(/;+\s*$/, '');
        if (withoutTrailing.includes(';')) return errResult('single statement required');
        const o = openDb(a); if (o.error) return errResult(o.error);
        try {
          const maxRows = clamp(a && a.maxRows || 200, 1, 2000);
          const stmt = o.db.prepare(sql);
          const rows = [];
          for (const row of stmt.iterate()) {
            rows.push(sanitizeRow(row));
            if (rows.length >= maxRows) break;
          }
          return jsonText({ ok: true, database: o.path, rows: rows.length, truncated: rows.length >= maxRows, columns: rows[0] ? Object.keys(rows[0]) : [], data: rows });
        } catch (e) { return errResult(e.message); } finally { try { o.db.close(); } catch (_) { /* ignore */ } }
      },
    },
    {
      name: 'sqlite_exec', description: 'Run a write/DDL statement against a SQLite database. Requires adapters.sqlite-own.allowWrite=true AND confirm:true.',
      inputSchema: { type: 'object', properties: { sql: { type: 'string' }, database: { type: 'string' }, confirm: { type: 'boolean' } }, required: ['sql', 'confirm'] },
      handler: async (a) => {
        if (!allowWrite) return errResult('SQLite writes are disabled (set adapters.sqlite-own.allowWrite=true to enable)');
        if (!a || a.confirm !== true) return errResult('confirm:true is required for SQLite writes');
        const sql = String(a.sql || '').trim(); if (!sql) return errResult('sql is required');
        const p = resolveDatabase(cfg, projectDir, a, roots); if (p && typeof p === 'object' && p.error) return errResult(p.error);
        const linkErr = sqliteLinkError(p, roots, true);
        if (linkErr) return errResult(linkErr + (linkErr.startsWith('SQLite database not found') ? ' — sqlite_exec only writes an existing in-root database' : ''));
        const mod = loadSqlite(); if (!mod || !mod.DatabaseSync) return errResult('node:sqlite is unavailable in this Node runtime (requires Node >= 22.5)');
        let db;
        try {
          db = new mod.DatabaseSync(p);
          db.exec(sql);
          let changes = null; let lastInsertRowid = null;
          try { const row = db.prepare('SELECT changes() AS c, last_insert_rowid() AS l').get(); if (row) { changes = Number(row.c); lastInsertRowid = Number(row.l); } } catch (_) { /* ignore */ }
          return jsonText({ ok: true, database: p, changes, lastInsertRowid });
        } catch (e) { return errResult(e.message); } finally { try { if (db) db.close(); } catch (_) { /* ignore */ } }
      },
    },
  ];
    function prompts() {
    return [{ name: "explore_sqlite", description: "Explore a SQLite database: tables, schemas, indexes and a safe read-only sample query", arguments: [{ name: "path", description: "Optional database file (default: configured/project .db)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "explore_sqlite") return null;
    const a0 = promptArg(args && args.path);
    const text = "Explore a SQLite database using Marina sqlite-own tools (read-only first)" + (a0 ? " " + a0 : "") + ":\n\n1. sqlite_tables (with counts), then sqlite_schema and sqlite_indexes for the shape.\n2. sqlite_query a small SELECT sample (capped rows) to see real data shape.\nNever use sqlite_exec in an exploration task.";
    return { description: "Explore a SQLite database: tables, schemas, indexes and a safe read-only sample query", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'sqlite-own', tools, prompts, getPrompt };
}

// ── Redis (RESP2 over net) ────────────────────────────────────────────────────
function parseRedisUrl(raw) {
  const s = String(raw || '').trim() || 'redis://127.0.0.1:6379';
  try {
    const u = new URL(s);
    if (u.protocol !== 'redis:' && u.protocol !== 'rediss:') return null;
    if (!u.hostname) return null;
    const port = Number(u.port || 6379);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { host: u.hostname.replace(/^\[|\]$/g, ''), port, ...(u.protocol === 'rediss:' ? { tls: true } : {}), username: u.username ? decodeURIComponent(u.username) : '', password: u.password ? decodeURIComponent(u.password) : '', db: u.pathname && u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0 };
  } catch (_) { return null; }
}
function encodeResp(args) {
  let out = '*' + args.length + '\r\n';
  for (const a of args) { const s = Buffer.from(String(a), 'utf8'); out += '$' + s.length + '\r\n' + s + '\r\n'; }
  return out;
}
function createRespParser(maxBytes = 4 * 1024 * 1024) {
  let buf = Buffer.alloc(0);
  let overflow = false;
  const fail = (msg) => ({ value: msg, err: true, next: 0 });
  const parseAt = (offset, depth = 0) => {
    if (offset >= buf.length) return null;
    if (depth > 16) return fail('redis reply nested too deeply');
    const nl = buf.indexOf('\r\n', offset);
    if (nl < 0) return null;
    const type = String.fromCharCode(buf[offset]);
    const line = buf.slice(offset + 1, nl).toString('utf8');
    if (type === '+' || type === '-' || type === ':') {
      if (line.length > 1024 * 1024) return fail('redis reply line too long');
      if (type === ':' && !/^-?\d+$/.test(line)) return fail('malformed redis integer reply');
      return { value: type === ':' ? Number(line) : line, err: type === '-', next: nl + 2 };
    }
    if (type === '$') {
      if (!/^-?\d+$/.test(line)) return fail('malformed redis bulk length');
      const len = Number(line);
      if (len === -1) return { value: null, next: nl + 2 };
      if (!Number.isSafeInteger(len) || len < 0) return fail('invalid redis bulk length');
      if (len > maxBytes) return fail('redis bulk reply too large (max ' + maxBytes + ' bytes)');
      const end = nl + 2 + len + 2;
      if (buf.length < end) return null;
      return { value: buf.slice(nl + 2, nl + 2 + len).toString('utf8'), next: end };
    }
    if (type === '*') {
      if (!/^-?\d+$/.test(line)) return fail('malformed redis array length');
      const n = Number(line);
      if (n === -1) return { value: null, next: nl + 2 };
      if (!Number.isSafeInteger(n) || n < 0 || n > 100000) return fail('invalid redis array length');
      const arr = []; let pos = nl + 2;
      for (let i = 0; i < n; i++) {
        const r = parseAt(pos, depth + 1); if (!r) return null;
        if (r.err) return r;
        arr.push(r.value); pos = r.next;
      }
      return { value: arr, next: pos };
    }
    return fail('unsupported or malformed redis reply');
  };
  return {
    push(chunk) {
      if (overflow) return;
      const c = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length + c.length > maxBytes) { buf = Buffer.alloc(0); overflow = true; return; }
      buf = Buffer.concat([buf, c]);
    },
    next() {
      if (overflow) { overflow = false; return fail('redis reply exceeded max size (' + maxBytes + ' bytes)'); }
      if (!buf.length) return null;
      const r = parseAt(0);
      if (!r) return null;
      if (r.err) { buf = r.next ? buf.slice(r.next) : Buffer.alloc(0); return r; }
      buf = buf.slice(r.next);
      return r;
    },
  };
}
async function redisCommand(urlStr, args, opts = {}) {
  const cfg = parseRedisUrl(urlStr);
  if (!cfg) return { error: 'invalid redis url (expected redis://[:password@]host:port[/db])' };
  const timeoutMs = opts.timeoutMs || 5000;
  return new Promise((resolve) => {
    let done = false; let timer = null;
    const sock = cfg.tls ? tls.connect({ host: cfg.host, port: cfg.port }) : net.createConnection({ host: cfg.host, port: cfg.port });
    const parser = createRespParser(4 * 1024 * 1024);
    const queue = [];
    const finish = (r) => { if (done) return; done = true; if (timer) clearTimeout(timer); try { sock.destroy(); } catch (_) { /* ignore */ } resolve(r); };
    timer = setTimeout(() => finish({ error: 'redis timeout after ' + timeoutMs + 'ms' }), timeoutMs);
    const send = (cmd) => { sock.write(encodeResp(cmd)); };
    const consume = async () => {
      if (opts.auth !== false) {
        opts.auth = false;
        if (cfg.password) {
          const a = cfg.username ? ['AUTH', cfg.username, cfg.password] : ['AUTH', cfg.password];
          const r = await once(a); if (r.err) return finish({ error: 'AUTH failed: ' + r.value });
        }
        if (cfg.db) { const r = await once(['SELECT', String(cfg.db)]); if (r.err) return finish({ error: 'SELECT failed: ' + r.value }); }
      }
      finish(await once(args));
    };
    const waiters = [];
    const parsed = [];
    sock.on('data', (chunk) => {
      parser.push(chunk);
      let r;
      while ((r = parser.next())) {
        if (waiters.length) { const w = waiters.shift(); w(r); } else parsed.push(r);
      }
    });
    const once = (cmd) => new Promise((res) => {
      if (parsed.length) return res(parsed.shift());
      waiters.push(res); send(cmd);
    });
    sock.once(cfg.tls ? 'secureConnect' : 'connect', () => { consume().catch((e) => finish({ error: e.message })); });
    sock.once('error', (e) => { finish({ error: 'redis connection failed: ' + e.message }); });
    sock.once('close', () => { if (!done) finish({ error: 'redis connection closed unexpectedly' }); });
  });
}
const REDIS_SAFE_COMMANDS = new Set(['PING', 'GET', 'MGET', 'EXISTS', 'TTL', 'PTTL', 'TYPE', 'SCAN', 'KEYS', 'DBSIZE', 'INFO', 'HGET', 'HMGET', 'HGETALL', 'HKEYS', 'HLEN', 'LLEN', 'LRANGE', 'SMEMBERS', 'SCARD', 'SISMEMBER', 'ZCARD', 'ZRANGE', 'ZSCORE', 'XRANGE', 'XLEN', 'TIME', 'ECHO']);

function createRedisOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const allowWrite = cfg.allowWrite === true;
  function urlFor(a) {
    if (cfg.allowUrlOverride === true && a && a.url) return a.url;
    return cfg.url || (ctx.env && ctx.env.REDIS_URL) || process.env.REDIS_URL || 'redis://127.0.0.1:6379';
  }
  async function run(a, args) {
    if (args.length > 100) return errResult('too many Redis arguments (max 100)');
    const r = await redisCommand(urlFor(a), args, { timeoutMs: clamp(a && a.timeoutMs || 5000, 500, 30000) });
    if (r.error) return errResult(r.error);
    if (r.err) return errResult(String(r.value));
    return jsonText({ ok: true, command: String(args[0]).toUpperCase(), result: r.value });
  }
  const tools = [
    { name: 'redis_ping', description: 'Ping the configured Redis server (config.url or REDIS_URL, default redis://127.0.0.1:6379).', inputSchema: { type: 'object', properties: { url: { type: 'string' } } }, handler: async (a) => run(a, ['PING']) },
    { name: 'redis_get', description: 'GET a Redis string key.', inputSchema: { type: 'object', properties: { key: { type: 'string' }, url: { type: 'string' } }, required: ['key'] }, handler: async (a) => run(a, ['GET', String(a.key)]) },
    { name: 'redis_scan', description: 'SCAN keys matching a pattern (cursor-based, returns keys + next cursor).', inputSchema: { type: 'object', properties: { match: { type: 'string' }, pattern: { type: 'string' }, count: { type: 'number' }, cursor: { type: 'string' }, url: { type: 'string' } } }, handler: async (a) => {
      const pattern = (a && (a.pattern || a.match)) || '*'; const count = clamp(a && a.count || 100, 1, 1000);
      const r = await redisCommand(urlFor(a), ['SCAN', String((a && a.cursor) || '0'), 'MATCH', String(pattern), 'COUNT', String(count)], { timeoutMs: 8000 });
      if (r.error) return errResult(r.error); if (r.err) return errResult(String(r.value));
      const v = Array.isArray(r.value) ? r.value : []; const next = v[0]; const keys = v[1] || [];
      return jsonText({ ok: true, pattern, cursor: String(next), nextCursor: String(next) === '0' ? null : String(next), total: keys.length, keys });
    } },
    { name: 'redis_info', description: 'Return Redis INFO (optionally one section, e.g. server, memory, stats, clients, replication).', inputSchema: { type: 'object', properties: { section: { type: 'string' }, url: { type: 'string' } } }, handler: async (a) => run(a, a && a.section ? ['INFO', String(a.section)] : ['INFO']) },
    { name: 'redis_dbsize', description: 'Return number of keys in the selected Redis DB.', inputSchema: { type: 'object', properties: { url: { type: 'string' } } }, handler: async (a) => run(a, ['DBSIZE']) },
    { name: 'redis_type', description: 'Return the type of a Redis key (or none).', inputSchema: { type: 'object', properties: { key: { type: 'string' }, url: { type: 'string' } }, required: ['key'] }, handler: async (a) => run(a, ['TYPE', String(a.key)]) },
    { name: 'redis_ttl', description: 'Return TTL in seconds for a Redis key (-1 no expiry, -2 missing).', inputSchema: { type: 'object', properties: { key: { type: 'string' }, url: { type: 'string' } }, required: ['key'] }, handler: async (a) => run(a, ['TTL', String(a.key)]) },
    { name: 'redis_command', description: 'Run an allowlisted read-only Redis command (PING/GET/MGET/EXISTS/TTL/TYPE/SCAN/KEYS/DBSIZE/INFO/HGET/HMGET/HGETALL/HKEYS/HLEN/LLEN/LRANGE/SMEMBERS/SCARD/SISMEMBER/ZCARD/ZRANGE/ZSCORE/XRANGE/XLEN/TIME).', inputSchema: { type: 'object', properties: { command: { type: 'string' }, args: { type: 'array', items: { type: 'string' } }, url: { type: 'string' } }, required: ['command'] }, handler: async (a) => {
      const cmd = String(a && a.command || '').trim().toUpperCase();
      if (!REDIS_SAFE_COMMANDS.has(cmd)) return errResult('command not in read-only allowlist: ' + cmd);
      const args = Array.isArray(a.args) ? a.args.map((x) => String(x)) : [];
      return run(a, [cmd, ...args]);
    } },
    { name: 'memory_usage', description: 'MEMORY USAGE (bytes) for a Redis key; null result when the key is missing.', inputSchema: { type: 'object', properties: { key: { type: 'string' }, url: { type: 'string' } }, required: ['key'] }, handler: async (a) => run(a, ['MEMORY', 'USAGE', String(a.key)]) },
    { name: 'redis_set', description: 'SET a Redis string key (writes require adapters.redis-own.allowWrite=true; optional ex seconds).', inputSchema: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string' }, ex: { type: 'number' }, url: { type: 'string' } }, required: ['key', 'value'] }, handler: async (a) => {
      if (!allowWrite) return errResult('Redis writes are disabled (set adapters.redis-own.allowWrite=true to enable)');
      const args = ['SET', String(a.key), String(a.value)];
      if (a.ex) args.push('EX', String(clamp(a.ex, 1, 31536000)));
      return run(a, args);
    } },
    { name: 'redis_del', description: 'DEL one or more Redis keys (writes require adapters.redis-own.allowWrite=true).', inputSchema: { type: 'object', properties: { keys: { type: 'array', items: { type: 'string' } }, key: { type: 'string' }, url: { type: 'string' } } }, handler: async (a) => {
      if (!allowWrite) return errResult('Redis writes are disabled (set adapters.redis-own.allowWrite=true to enable)');
      const keys = Array.isArray(a && a.keys) ? a.keys.map(String) : (a && a.key ? [String(a.key)] : []);
      if (!keys.length) return errResult('key or keys is required');
      return run(a, ['DEL', ...keys]);
    } },
  ];
  for (const t of tools) {
    if (t.inputSchema && t.inputSchema.properties && t.inputSchema.properties.url) {
      t.inputSchema.properties.url = { type: 'string', description: 'Optional Redis URL override; ignored unless adapters.redis-own.allowUrlOverride=true.' };
    }
  }
  function prompts() {
    return [{ name: "inspect_redis", description: "Inspect Redis health: ping, info, keyspace size and a bounded key scan", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "inspect_redis") return null;
    const a0 = promptArg(args && args.task);
    const text = "Inspect Redis using Marina redis-own tools (read-only):\n\n1. redis_ping and redis_info (memory/stats sections).\n2. redis_dbsize, then redis_scan with a tight pattern/limit — never KEYS on a big server.\n3. redis_type/ttl on any key the user names.\nSummarize health and keyspace; change nothing." + (a0 ? "" + a0 : "") + "";
    return { description: "Inspect Redis health: ping, info, keyspace size and a bounded key scan", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'redis-own', tools, prompts, getPrompt };
}

module.exports = { createSqliteOwnAdapter, createRedisOwnAdapter, parseRedisUrl, encodeResp, createRespParser, REDIS_SAFE_COMMANDS };
