'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { text, errResult, promptArg } = require('./filesystem');
const { insideAnyRoot, isUnder, checkReadableTarget, safeWriteText, createRegexMatcher } = require('./safeFs');

const SKIP = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', 'coverage', '.next', '.nuxt', '.svelte-kit', '.turbo', '.venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.gradle', '.terraform', '.kilo', '.serena', '.code-review-graph', '.playwright-mcp', '.marina', '.audit', '.yarn', '.pnpm-store']);

function cap(s, n = 30000) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const needShell = isWin && /\.(cmd|bat)$/i.test(cmd);
    if (needShell && args.some((x) => /[&|<>^%!()"'\r\n\0;,\t]/.test(String(x)))) {
      return resolve({ ok: false, code: -1, stdout: '', stderr: 'refusing to run a batch/cmd shim with shell-special argument characters' });
    }
    const spawnArgs = needShell
      ? args.map((x) => (/[ \t]/.test(String(x)) ? '"' + String(x) + '"' : String(x)))
      : args;
    let out = '', err = '';
    let done = false;
    let child;
    try {
      child = spawn(cmd, spawnArgs, { cwd: opts.cwd, env: { ...process.env, ...(opts.env || {}) }, windowsHide: true, shell: needShell });
    } catch (e) { return resolve({ ok: false, code: -1, stdout: '', stderr: e.message }); }
    const timer = setTimeout(() => { try { if (isWin && child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { timeout: 4000, windowsHide: true, stdio: 'ignore' }); else child.kill(); } catch (_) { try { child.kill(); } catch (_) {} } if (!done) { done = true; resolve({ ok: false, code: -2, stdout: out, stderr: err + '\n[timeout after ' + (opts.timeoutMs || 30000) + 'ms]' }); } }, opts.timeoutMs || 30000);
    if (opts.input != null && child.stdin) { try { child.stdin.write(String(opts.input)); child.stdin.end(); } catch (_) { /* ignore */ } }
    child.stdout.on('data', (d) => { out += String(d); if (out.length > 4000000) out = out.slice(0, 4000000); });
    child.stderr.on('data', (d) => { err += String(d); if (err.length > 1000000) err = err.slice(0, 1000000); });
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(timer); resolve({ ok: false, code: -1, stdout: out, stderr: err + '\n' + e.message }); });
    child.on('close', (code) => { if (done) return; done = true; clearTimeout(timer); resolve({ ok: code === 0, code, stdout: out, stderr: err }); });
  });
}

function rootsOf(cfg, ctx) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()];
  return raw.map((r) => path.resolve(String(r)));
}
function inside(p, roots) { return insideAnyRoot(p, roots); }

// ── PowerShell ────────────────────────────────────────────────────────────────
let cachedPowershellExe = null;
function resolvePowershellExe(cfg) {
  if (cfg && cfg.exe) return String(cfg.exe);
  if (process.platform !== 'win32') return 'pwsh';
  if (cachedPowershellExe) return cachedPowershellExe;
  try {
    const r = spawnSync('where.exe', ['pwsh'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    cachedPowershellExe = (r.status === 0 && String(r.stdout || '').trim()) ? 'pwsh.exe' : 'powershell.exe';
  } catch (_) { cachedPowershellExe = 'powershell.exe'; }
  return cachedPowershellExe;
}

function createPowershellAdapter(cfg, ctx) {
  const exe = resolvePowershellExe(cfg);
  const tools = [
    {
      name: 'powershell_run', description: 'Run a PowerShell command/script (non-interactive, timeout-bounded).',
      inputSchema: { type: 'object', properties: { command: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['command'] },
      handler: async (a) => {
        const command = String(a.command || '');
        if (!command.trim()) return errResult('command required');
        const timeoutMs = Math.min(Math.max(Number(a.timeoutMs) || 30000, 500), 300000);
        const r = await runCmd(exe, ['-NoProfile', '-NonInteractive', '-Command', command], { cwd: ctx.projectDir, timeoutMs });
        const out = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
        if (!r.ok) return { content: [{ type: 'text', text: cap((out || '(no output)') + '\nexit=' + r.code) }], isError: true };
        return text(cap(out || '(no output)'));
      },
    },
    {
      name: 'powershell_info', description: 'Report PowerShell executable and version.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const r = await runCmd(exe, ['-NoProfile', '-NonInteractive', '-Command', '$PSVersionTable.PSVersion.ToString()'], { cwd: ctx.projectDir, timeoutMs: 10000 });
        return r.ok ? text((r.stdout || '').trim()) : errResult('powershell unavailable: ' + (r.stderr || '').trim());
      },
    },
    {
      name: 'get_execution_policy', description: 'Show the effective PowerShell execution policy per scope.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const r = await runCmd(exe, ['-NoProfile', '-NonInteractive', '-Command', 'Get-ExecutionPolicy -List | Format-Table -AutoSize | Out-String'], { cwd: ctx.projectDir, timeoutMs: 10000 });
        return r.ok ? text(cap((r.stdout || '').trim() || '(none)')) : errResult('powershell unavailable: ' + (r.stderr || '').trim());
      },
    },
    {
      name: 'list_processes', description: 'List running processes (optional name filter, limit).',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const name = a && a.name != null ? String(a.name).trim().slice(0, 64) : '';
        if (name && /['";`$|&<>]/.test(name)) return errResult('invalid process name');
        const limit = Math.min(Math.max(Number(a && a.limit) || 25, 1), 500);
        const safeName = name.replace(/'/g, "''");
        const cmd = name
          ? 'Get-Process -Name \'' + safeName + '\' -ErrorAction SilentlyContinue'
          : 'Get-Process';
        const script = cmd + ' | Select-Object -First ' + limit + ' Id,ProcessName,CPU,WorkingSet64 | ConvertTo-Json -Compress; exit 0';
        const r = await runCmd(exe, ['-NoProfile', '-NonInteractive', '-Command', script], { cwd: ctx.projectDir, timeoutMs: 15000 });
        if (!r.ok) {
          const detail = String(r.stderr || r.stdout || '').trim();
          if (!detail && name) return text('[]');
          return errResult('powershell unavailable: ' + detail);
        }
        const out = (r.stdout || '').trim();
        if (!out) return text('[]');
        try { const parsed = JSON.parse(out); return text(JSON.stringify(Array.isArray(parsed) ? parsed : [parsed])); }
        catch (_) { return text(cap(out)); }
      },
    },
  ];
  // Compatibility aliases matching the original powershell-ex tool names.
  const runBase = tools.find((t) => t.name === 'powershell_run');
  const infoBase = tools.find((t) => t.name === 'powershell_info');
  if (runBase && infoBase) {
    tools.push({
      name: 'run_powershell', description: 'Run a PowerShell command (compatibility name for powershell_run; accepts timeout or timeoutMs).',
      inputSchema: runBase.inputSchema,
      handler: async (a) => runBase.handler({ ...(a || {}), timeoutMs: (a && (a.timeoutMs || a.timeout)) || undefined }),
    });
    tools.push({
      name: 'get_powershell_version', description: 'Report PowerShell edition/version (compatibility name for powershell_info).',
      inputSchema: infoBase.inputSchema,
      handler: infoBase.handler,
    });
    tools.push({
      name: 'execute_shell_command', description: 'Execute a shell/PowerShell command (compatibility name for powershell_run; use with care).',
      inputSchema: { type: 'object', properties: { command: { type: 'string' }, timeout: { type: 'number' }, timeoutMs: { type: 'number' } }, required: ['command'], additionalProperties: true },
      handler: async (a) => runBase.handler({ ...(a || {}), timeoutMs: (a && (a.timeoutMs || a.timeout)) || undefined }),
    });
  }
    function prompts() {
    return [{ name: "system_info", description: "Collect system/PowerShell info: version, execution policy, top processes", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "system_info") return null;
    const a0 = promptArg(args && args.task);
    const text = "Collect system information using Marina powershell tools:\n\n1. powershell_info and get_execution_policy.\n2. list_processes (limit the output) for a snapshot of what is running.\nSummarize concisely; run no mutating commands." + (a0 ? "" + a0 : "") + "";
    return { description: "Collect system/PowerShell info: version, execution policy, top processes", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'powershell', tools, prompts, getPrompt };
}

// ── Flutter ───────────────────────────────────────────────────────────────────
function flutterExe(cfg) {
  if (cfg && cfg.exe) return cfg.exe;
  if (process.env.FLUTTER_ROOT) {
    const cand = path.join(process.env.FLUTTER_ROOT, 'bin', process.platform === 'win32' ? 'flutter.bat' : 'flutter');
    if (fs.existsSync(cand)) return cand;
  }
  return process.platform === 'win32' ? 'flutter.bat' : 'flutter';
}
function dartExe(cfg) {
  if (cfg && cfg.dartExe) return cfg.dartExe;
  const f = flutterExe(cfg);
  if (path.isAbsolute(f)) {
    const dir = path.dirname(f);
    for (const n of (process.platform === 'win32' ? ['dart.bat', 'dart.exe'] : ['dart'])) {
      const c = path.join(dir, n);
      if (fs.existsSync(c)) return c;
    }
  }
  return process.platform === 'win32' ? 'dart.bat' : 'dart';
}

function createFlutterAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const exe = flutterExe(cfg);
  const dart = dartExe(cfg);
  const cwd = path.resolve(cfg.cwd ? String(cfg.cwd) : (ctx.projectDir || process.cwd()));
  const roots = rootsOf(cfg, ctx);
  if (!roots.some((r) => path.resolve(r) === cwd)) roots.push(cwd);
  const inside = (p) => insideAnyRoot(p, roots);
  const allowWrite = cfg.allowWrite === true;
  const writeBlocked = 'Flutter write commands are disabled (set adapters.flutter.allowWrite=true to enable)';
  const run = async (bin, args, timeoutMs) => {
    const r = await runCmd(bin, args, { cwd, timeoutMs });
    return r.ok ? text(cap(r.stdout || 'ok')) : { content: [{ type: 'text', text: cap((r.stdout || '') + (r.stderr || '')) }], isError: true };
  };
  const pathArg = (a, fallback) => {
    if (!a || a.path == null || String(a.path).trim() === '') return { arg: fallback == null ? null : fallback };
    const raw = String(a.path).trim();
    if (raw.startsWith('-') || raw.includes('\0')) return { error: 'invalid path (must not start with - or contain NUL): ' + raw };
    const abs = path.resolve(cwd, raw);
    if (!inside(abs)) return { error: 'path outside allowed roots: ' + raw };
    return { arg: raw };
  };
  const tools = [
    { name: 'flutter_analyze', description: 'Run flutter analyze (optional path inside allowed roots).', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const p = pathArg(a, null);
      if (p.error) return errResult(p.error);
      const args = ['analyze']; if (p.arg) args.push(p.arg);
      return run(exe, args, 180000);
    } },
    { name: 'flutter_test', description: 'Run flutter test with optional test path inside allowed roots.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, timeoutMs: { type: 'number' } } }, handler: async (a) => {
      const p = pathArg(a, null);
      if (p.error) return errResult(p.error);
      const args = ['test']; if (p.arg) args.push(p.arg);
      return run(exe, args, Math.min(Math.max(Number(a && a.timeoutMs) || 180000, 5000), 600000));
    } },
    { name: 'flutter_pub_get', description: 'Run flutter pub get (writes package config; requires adapters.flutter.allowWrite=true).', inputSchema: { type: 'object', properties: {} }, handler: async () => {
      if (!allowWrite) return errResult(writeBlocked);
      return run(exe, ['pub', 'get'], 120000);
    } },
    { name: 'flutter_clean', description: 'Run flutter clean (deletes build artifacts; requires adapters.flutter.allowWrite=true).', inputSchema: { type: 'object', properties: {} }, handler: async () => {
      if (!allowWrite) return errResult(writeBlocked);
      return run(exe, ['clean'], 60000);
    } },
    { name: 'flutter_doctor', description: 'Run flutter doctor.', inputSchema: { type: 'object', properties: {} }, handler: async () => run(exe, ['doctor'], 120000) },
    { name: 'flutter_devices', description: 'List Flutter devices (flutter devices --machine, JSON-parsed when available).', inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' } } }, handler: async (a) => {
      const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 120000, 5000), 600000);
      const r = await runCmd(exe, ['devices', '--machine'], { cwd, timeoutMs });
      if (!r.ok) return { content: [{ type: 'text', text: cap((r.stdout || '') + (r.stderr || '')) }], isError: true };
      const raw = (r.stdout || '').trim();
      try {
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.devices) ? parsed.devices : []);
        const devices = arr.map((d) => ({ id: d.id || null, name: d.name || null, platform: d.platform || null, emulator: !!d.emulator, isSupported: d.isSupported == null ? null : !!d.isSupported }));
        return text(JSON.stringify({ ok: true, total: devices.length, devices }, null, 2));
      } catch (_) { return text(cap(raw || 'ok')); }
    } },
    { name: 'dart_format_check', description: 'Check Dart formatting without writing (dart format --output=none --set-exit-if-changed).', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const p = pathArg(a, '.');
      if (p.error) return errResult(p.error);
      const args = ['format', '--output=none', '--set-exit-if-changed', p.arg];
      const r = await runCmd(dart, args, { cwd, timeoutMs: 120000 });
      const combined = cap(((r.stdout || '') + (r.stderr || '')).trim());
      if (r.ok) return text(combined || 'ok');
      // dart format --set-exit-if-changed exits 1 when files simply need formatting; this is a valid check result, not an execution failure.
      if (r.code === 1 && /(Changed\b|Formatted\s+\d+\s+file)/i.test(combined)) {
        return text(JSON.stringify({ ok: true, formatted: false, needsFormatting: true, hint: 'Some files need formatting. Run flutter_dart_format (requires adapters.flutter.allowWrite=true) to format them.', output: combined }, null, 2));
      }
      return { content: [{ type: 'text', text: combined }], isError: true };
    } },
    { name: 'dart_analyze', description: 'Run dart analyze (optional path inside allowed roots).', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const p = pathArg(a, null);
      if (p.error) return errResult(p.error);
      const args = ['analyze']; if (p.arg) args.push(p.arg);
      return run(dart, args, 180000);
    } },
    { name: 'dart_format', description: 'Run dart format on a path (writes formatted files; requires adapters.flutter.allowWrite=true).', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      if (!allowWrite) return errResult(writeBlocked);
      const p = pathArg(a, '.');
      if (p.error) return errResult(p.error);
      return run(dart, ['format', p.arg], 120000);
    } },
    { name: 'dart_fix', description: 'Run dart fix --apply on a path (writes fixes; requires adapters.flutter.allowWrite=true).', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      if (!allowWrite) return errResult(writeBlocked);
      const p = pathArg(a, null);
      if (p.error) return errResult(p.error);
      const args = ['fix', '--apply']; if (p.arg) args.push(p.arg);
      return run(dart, args, 180000);
    } },
  ];
    function prompts() {
    return [{ name: "doctor", description: "Run Flutter doctor, list devices, and analyze the project", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "doctor") return null;
    const a0 = promptArg(args && args.task);
    const text = "Run a Flutter health check using Marina flutter tools:\n\n1. flutter_doctor — report missing/broken toolchain pieces first.\n2. flutter_devices — what can this machine build/run on?\n3. flutter_analyze — summarize errors vs warnings with file paths.\nReport a pass/fail summary; fix nothing unless the user asks." + (a0 ? "" + a0 : "") + "";
    return { description: "Run Flutter doctor, list devices, and analyze the project", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'flutter', tools, prompts, getPrompt };
}

// ── DB query (read-only by default) ───────────────────────────────────────────
const SQL_WRITE_WORDS = /\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do|merge|vacuum|analyze|analyse|refresh|reindex|cluster|comment|security|import|export|into|set|reset|table|prepare|execute|deallocate|listen|notify|lock|begin|commit|rollback|savepoint|release|discard|nextval|setval|currval|lastval|set_config|query_to_xml\w*|pg_notify|pg_sleep\w*|pg_advisory\w*|pg_try_advisory\w*|pg_start_\w+|pg_stop_\w+|pg_wal_\w+|pg_rotate_\w+|pg_terminate_\w+|pg_cancel_\w+|pg_reload_conf|pg_rotate_logfile|pg_read_\w+|pg_write_\w+|pg_file_\w+|pg_ls_\w+|pg_stat_file|pg_stat_reset\w*|pg_export_\w+|pg_import_\w+|pg_log\w*|pg_replication_\w+|pg_create_\w+|pg_drop_\w+|pg_backup_\w+|pg_switch_\w+|pg_promote|pg_copy_\w+|pg_logical_\w+|pg_current_xact_id|txid_\w+|lo_\w+|dblink\w*)\b/i;
function stripSqlComments(sql) {
  const s = String(sql || '');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '-' && s[i + 1] === '-') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (c === '/' && s[i + 1] === '*') { i += 2; while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i++; i += 2; continue; }
    if (c === "'") {
      i += 1;
      while (i < s.length) { if (s[i] === "'" && s[i + 1] === "'") { i += 2; continue; } if (s[i] === "'") { i += 1; break; } i += 1; }
      out += " '' "; continue;
    }
    if (c === '"') {
      i += 1;
      let ident = '';
      while (i < s.length) {
        if (s[i] === '"' && s[i + 1] === '"') { ident += '"'; i += 2; continue; }
        if (s[i] === '"') { i += 1; break; }
        ident += s[i]; i += 1;
      }
      // Keep quoted identifier text visible to the write-word/function scan (quoted
      // names like "nextval" or pg_catalog."pg_read_file" must not become an opaque token).
      out += ' ' + ident.replace(/[\\\0]/g, ' ') + ' '; continue;
    }
    if (c === '$') {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(s.slice(i));
      if (m) {
        const tag = m[0];
        const end = s.indexOf(tag, i + tag.length);
        if (end < 0) { i = s.length; out += " '' "; continue; }
        i = end + tag.length; out += " '' "; continue;
      }
    }
    out += c; i += 1;
  }
  return out;
}
function isReadOnlySql(sql) {
  const raw = String(sql == null ? '' : sql);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw)) return false;
  // PostgreSQL Unicode-escaped identifiers/strings with UESCAPE can spell blocked
  // function names without backslashes; refuse that syntax in read-only mode.
  if (/\bU&|\bUESCAPE\b/i.test(raw)) return false;
  const s = stripSqlComments(raw).trim();
  if (!s) return false;
  const body = s.replace(/;\s*$/, '').trim();
  // psql runs the statement as a script from stdin: backslash meta-commands (\!, \o, ...)
  // and NUL bytes are never valid read-only SQL.
  if (!body || body.includes(';') || body.includes('\\') || body.includes('\0')) return false;
  if (!/^(select|with|show|explain|describe|values)\b/i.test(body)) return false;
  if (SQL_WRITE_WORDS.test(body)) return false;
  return true;
}
function safeDecode(s) { try { return decodeURIComponent(s); } catch (_) { return String(s || ''); } }
function splitPgConn(raw) {
  let s = String(raw == null ? '' : raw).trim();
  if (s.startsWith('postgresql://')) s = 'postgres://' + s.slice('postgresql://'.length);
  let u;
  try { u = new URL(s); } catch (_) { return { uri: '', password: '', error: 'invalid database URL' }; }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return { uri: '', password: '', error: 'database URL must use postgres://' };
  let password = u.password ? safeDecode(u.password) : '';
  if (u.searchParams && u.searchParams.has('password')) {
    const qp = u.searchParams.get('password') || '';
    if (!password && qp) password = qp;
    u.searchParams.delete('password');
  }
  u.password = '';
  return { uri: u.toString(), password };
}
function findPsql(cfg) {
  if (cfg && cfg.psql) return String(cfg.psql);
  if (process.env.PSQL_PATH) return process.env.PSQL_PATH;
  const candidates = [];
  if (process.platform === 'win32') {
    const roots = [...new Set([process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA, 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean))];
    for (const root of roots) {
      const pgDir = path.join(root, 'PostgreSQL');
      try {
        const versions = fs.readdirSync(pgDir).sort().reverse();
        for (const v of versions) candidates.push(path.join(pgDir, v, 'bin', 'psql.exe'));
      } catch (_) { /* not installed under this root */ }
      try {
        const pgAdminDir = path.join(root, 'pgAdmin 4', 'runtime');
        if (fs.existsSync(path.join(pgAdminDir, 'psql.exe'))) candidates.push(path.join(pgAdminDir, 'psql.exe'));
      } catch (_) { /* ignore */ }
    }
  } else {
    candidates.push('/usr/bin/psql', '/usr/local/bin/psql', '/opt/homebrew/bin/psql', '/opt/local/bin/psql', '/Applications/Postgres.app/Contents/Versions/latest/bin/psql');
    try {
      const base = '/usr/lib/postgresql';
      for (const v of fs.readdirSync(base).sort().reverse()) candidates.push(path.join(base, v, 'bin', 'psql'));
    } catch (_) { /* ignore */ }
  }
  for (const c of candidates) {
    try { if (fs.existsSync(c) && fs.statSync(c).isFile()) return c; } catch (_) { /* ignore */ }
  }
  return 'psql';
}
function buildPsqlArgs(conn) {
  const parts = splitPgConn(conn);
  if (parts.error) return [];
  // SQL is supplied on stdin (-f -), never in argv (so statement text is not visible in the process list).
  return ['-X', '-q', '--no-align', '--field-separator', '|', '-v', 'ON_ERROR_STOP=1', '-d', parts.uri, '-f', '-'];
}
function createDbQueryAdapter(cfg, ctx) {
  const driver = (cfg && cfg.driver) || 'postgres';
  const allowWrite = !!(cfg && cfg.allowWrite === true);
  const url = (cfg && cfg.url) || (ctx.env && ctx.env.DATABASE_URL) || process.env.DATABASE_URL || '';
  const prismaCwd = (cfg && cfg.cwd) || ctx.projectDir || process.cwd();
  const prismaCmd = (cfg && cfg.prisma) || (process.platform === 'win32' ? 'npx.cmd' : 'npx');
  const redact = (text) => {
    let s = String(text == null ? '' : text);
    if (!url) return s;
    const secrets = new Set([url]);
    const parts = splitPgConn(url);
    if (parts.password) {
      secrets.add(parts.password);
      try { secrets.add(encodeURIComponent(parts.password)); } catch (_) { /* ignore */ }
    }
    for (const sec of secrets) { if (sec && sec.length >= 3) s = s.split(sec).join('[redacted]'); }
    // Generic credential shapes even for unparseable URLs.
    s = s.replace(/(postgres(?:ql)?:\/\/[^:/@\s]+:)[^@\s]+@/gi, '$1[redacted]@');
    s = s.replace(/([?&]password=)[^&\s]+/gi, '$1[redacted]');
    if (parts.password && parts.password.length >= 3) s = s.split(parts.password).join('[redacted]');
    return s;
  };
  const prismaRun = async (args, a, opts = {}) => {
    const readOnlyPrisma = (args.length === 1 && (args[0] === 'generate' || args[0] === 'validate'))
      || (args[0] === 'migrate' && args[1] === 'status')
      || (args[0] === 'db' && args[1] === 'execute');
    if (!allowWrite && !readOnlyPrisma) return errResult('Prisma write commands are disabled (set adapters.db-query.allowWrite=true to enable): prisma ' + args.join(' '));
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 300000, 1000), 900000);
    const prismaEnv = { ...((ctx && ctx.env) || {}) };
    if (url) prismaEnv.DATABASE_URL = url;
    const r = await runCmd(prismaCmd, ['prisma', ...args], { cwd: prismaCwd, timeoutMs, input: opts.input, env: prismaEnv });
    const out = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
    const max = Math.min(Math.max(Number(a && a.maxOutput) || 4000, 200), 100000);
    const body = redact(out.length > max ? out.slice(0, max) + '\n...[truncated]' : (out || 'exit=' + r.code));
    if (r.ok) return text(body);
    if (opts.acceptNonZero && opts.acceptNonZero.test(out)) return text(body);
    return errResult(body);
  };
  const simpleSchema = { type: 'object', properties: { maxOutput: { type: 'number' } }, additionalProperties: true };
  const psqlRun = async (sql, a) => {
    if (driver !== 'postgres') return errResult('unsupported db driver: ' + driver);
    if (/[\\\0]/.test(String(sql || ''))) return errResult('SQL backslash meta-commands and NUL bytes are not allowed in psql input');
    if (!allowWrite && !isReadOnlySql(sql)) return errResult('Only read-only SQL is allowed (select/with/show/explain/describe/values, single statement) unless config.allowWrite is true');
    if (!url) return errResult('No database URL configured (config.url or DATABASE_URL env)');
    const connInfo = splitPgConn(url);
    if (connInfo.error) return errResult(connInfo.error);
    const env = { ...((ctx && ctx.env) || {}) };
    if (connInfo.password) env.PGPASSWORD = connInfo.password;
    if (!allowWrite) env.PGOPTIONS = [env.PGOPTIONS, '-c default_transaction_read_only=on'].filter(Boolean).join(' ');
    const r = await runCmd(findPsql(cfg), buildPsqlArgs(connInfo.uri), { cwd: ctx.projectDir, env, timeoutMs: Math.min(Math.max(Number(a && a.timeoutMs) || 20000, 1000), 120000), input: String(sql) + '\n' });
    return r.ok
      ? text(cap(redact(r.stdout || '(no rows)'), Math.min(Math.max(Number(a && a.maxOutput) || 60000, 200), 500000)))
      : errResult(cap(redact((r.stderr || '') + '\nexit=' + r.code), 20000));
  };
  const tools = [
    {
      name: 'db_query', description: 'Run a SQL query (read-only statements only unless config.allowWrite=true). Postgres driver uses psql.',
      inputSchema: { type: 'object', properties: { sql: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['sql'] },
      handler: async (a) => {
        const sql = String(a.sql || '').trim();
        if (!sql) return errResult('sql required');
        if (!allowWrite && !isReadOnlySql(sql)) return errResult('Only read-only SQL is allowed (select/with/show/explain/describe/values, single statement) unless config.allowWrite is true');
        if (driver !== 'postgres') return errResult('unsupported db driver: ' + driver);
        return psqlRun(sql, a);
      },
    },
    { name: 'query', description: 'Compatibility name for db_query (Postgres read-only query unless config.allowWrite=true).', inputSchema: { type: 'object', properties: { sql: { type: 'string' }, query: { type: 'string' }, timeoutMs: { type: 'number' }, maxOutput: { type: 'number' } } }, handler: async (a) => {
      const sql = String((a && (a.sql || a.query)) || '').trim();
      if (!sql) return errResult('sql required');
      return psqlRun(sql, a);
    } },
    {
      name: 'explain_query', description: 'Show the EXPLAIN plan for a single read-only query (no ANALYZE; the query itself is not executed).',
      inputSchema: { type: 'object', properties: { sql: { type: 'string' }, timeoutMs: { type: 'number' }, maxOutput: { type: 'number' } }, required: ['sql'] },
      handler: async (a) => {
        let sql = String((a && a.sql) || '').trim();
        if (!sql) return errResult('sql required');
        if (/\banaly(?:s|z)e\b/i.test(stripSqlComments(sql))) return errResult('EXPLAIN ANALYZE is not allowed (it executes the query)');
        if (!isReadOnlySql(sql)) return errResult('Only read-only SQL can be explained (select/with/show/describe/values, single statement)');
        const stripped = sql.replace(/;\s*$/, '').trim();
        const wrapped = /^explain\b/i.test(stripped) ? stripped : 'EXPLAIN ' + stripped;
        return psqlRun(wrapped, a);
      },
    },
    {
      name: 'table_sizes', description: 'List largest user tables by total relation size (schema-filterable, bounded). Read-only.',
      inputSchema: { type: 'object', properties: { schema: { type: 'string' }, limit: { type: 'number' }, timeoutMs: { type: 'number' }, maxOutput: { type: 'number' } } },
      handler: async (a) => {
        let where = '';
        if (a && a.schema != null && String(a.schema) !== '') {
          const schema = String(a.schema).trim();
          if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schema)) return errResult('invalid schema name');
          where = " WHERE schemaname = '" + schema.replace(/'/g, "''") + "'";
        }
        const limit = Math.min(Math.max(Number(a && a.limit) || 20, 1), 100);
        const sql = "SELECT schemaname || '.' || relname AS table_name, pg_total_relation_size(relid)::text AS total_size_bytes FROM pg_catalog.pg_statio_user_tables" + where + " ORDER BY pg_total_relation_size(relid) DESC LIMIT " + limit + ";";
        return psqlRun(sql, a);
      },
    },
    {
      name: 'indexes', description: 'List user indexes by size (schema-filterable, bounded). Read-only.',
      inputSchema: { type: 'object', properties: { schema: { type: 'string' }, limit: { type: 'number' }, timeoutMs: { type: 'number' }, maxOutput: { type: 'number' } } },
      handler: async (a) => {
        let where = '';
        if (a && a.schema != null && String(a.schema) !== '') {
          const schema = String(a.schema).trim();
          if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schema)) return errResult('invalid schema name');
          where = " WHERE schemaname = '" + schema.replace(/'/g, "''") + "'";
        }
        const limit = Math.min(Math.max(Number(a && a.limit) || 20, 1), 200);
        const sql = "SELECT schemaname || '.' || relname AS table_name, indexrelname AS index_name, pg_relation_size(indexrelid)::text AS size_bytes FROM pg_catalog.pg_stat_user_indexes" + where + " ORDER BY pg_relation_size(indexrelid) DESC LIMIT " + limit + ";";
        return psqlRun(sql, a);
      },
    },
    {
      name: 'list_tables', description: 'List tables/views in a schema (default public) with their types, bounded.',
      inputSchema: { type: 'object', properties: { schema: { type: 'string' }, limit: { type: 'number' }, timeoutMs: { type: 'number' }, maxOutput: { type: 'number' } } },
      handler: async (a) => {
        const schema = String((a && a.schema) || 'public').trim();
        if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schema)) return errResult('invalid schema name');
        const limit = Math.min(Math.max(Number(a && a.limit) || 200, 1), 1000);
        const sql = "SELECT table_name, table_type FROM information_schema.tables WHERE table_schema = '" + schema.replace(/'/g, "''") + "' ORDER BY table_name LIMIT " + limit + ";";
        return psqlRun(sql, a);
      },
    },
    { name: 'list-schemas', description: 'List PostgreSQL schemas (compatibility with postgres MCP server).', inputSchema: { type: 'object', properties: { maxOutput: { type: 'number' } } }, handler: async (a) => {
      return psqlRun("SELECT schema_name FROM information_schema.schemata ORDER BY schema_name;", a);
    } },
    { name: 'describe-schema', description: 'Describe PostgreSQL tables/columns for a schema (default public).', inputSchema: { type: 'object', properties: { schema: { type: 'string' }, maxOutput: { type: 'number' } } }, handler: async (a) => {
      const schemaRaw = String((a && a.schema) || 'public').trim();
      if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(schemaRaw)) return errResult('invalid schema name');
      const schema = schemaRaw.replace(/'/g, "''");
      return psqlRun("SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = '" + schema + "' ORDER BY table_name, ordinal_position;", a);
    } },
    { name: 'run_prisma_generate', description: 'Run Prisma generate (uses config.prisma command, default npx prisma).', inputSchema: simpleSchema, handler: async (a) => prismaRun(['generate'], a, { timeoutMs: 300000 }) },
    {
      name: 'run_prisma_migrate', description: 'Run Prisma migrate dev (optional validated migration name).', inputSchema: { type: 'object', properties: { name: { type: 'string' }, maxOutput: { type: 'number' } }, additionalProperties: true },
      handler: async (a) => {
        const args = ['migrate', 'dev'];
        if (a && a.name) {
          if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(a.name))) return errResult('name must be alphanumeric/._- only (no flags, no spaces)');
          args.push('--name', String(a.name));
        }
        return prismaRun(args, a, { timeoutMs: 600000 });
      },
    },
    { name: 'run_prisma_migrate_deploy', description: 'Run prisma migrate deploy (production).', inputSchema: simpleSchema, handler: async (a) => prismaRun(['migrate', 'deploy'], a, { timeoutMs: 600000 }) },
    { name: 'run_prisma_migrate_status', description: 'Show Prisma migration status.', inputSchema: simpleSchema, handler: async (a) => prismaRun(['migrate', 'status'], a, { timeoutMs: 120000, acceptNonZero: /Following migrations have not yet been applied|migration\(s\) have not yet been applied/i }) },
    {
      name: 'run_prisma_migrate_reset', description: 'Reset database (DANGEROUS - drops data). Requires confirm:true.', inputSchema: { type: 'object', properties: { confirm: { type: 'boolean' }, maxOutput: { type: 'number' } }, required: ['confirm'], additionalProperties: true },
      handler: async (a) => {
        if (!a || a.confirm !== true) return errResult('confirm must be true to reset database');
        return prismaRun(['migrate', 'reset', '--force'], a, { timeoutMs: 600000 });
      },
    },
    { name: 'run_prisma_db_push', description: 'Run prisma db push (schema sync without migration files).', inputSchema: simpleSchema, handler: async (a) => prismaRun(['db', 'push'], a, { timeoutMs: 300000 }) },
    { name: 'run_prisma_validate', description: 'Validate the Prisma schema.', inputSchema: simpleSchema, handler: async (a) => prismaRun(['validate'], a, { timeoutMs: 120000 }) },
    { name: 'run_prisma_format', description: 'Format the Prisma schema file.', inputSchema: simpleSchema, handler: async (a) => prismaRun(['format'], a, { timeoutMs: 120000 }) },
    { name: 'run_prisma_studio_check', description: 'Report DATABASE_URL connectivity via prisma db execute (SELECT 1).', inputSchema: simpleSchema, handler: async (a) => {
      const schemaPath = [path.join(prismaCwd, 'schema.prisma'), path.join(prismaCwd, 'prisma', 'schema.prisma')].find((p) => fs.existsSync(p));
      if (!schemaPath) return errResult('schema.prisma not found under ' + prismaCwd + '; configure adapters.db-query.cwd to the project folder containing schema.prisma');
      return prismaRun(['db', 'execute', '--stdin', '--schema', schemaPath], a, { timeoutMs: 60000, input: 'SELECT 1;' });
    } },
    { name: 'run_prisma_introspect', description: 'Introspect database and update schema (prisma db pull).', inputSchema: simpleSchema, handler: async (a) => prismaRun(['db', 'pull'], a, { timeoutMs: 300000 }) },
  ];
    function prompts() {
    return [{ name: "explore_database", description: "Explore the configured database: tables, schemas, indexes and a safe sample query plan", arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== "explore_database") return null;
    const a0 = promptArg(args && args.task);
    const text = "Explore the configured database using Marina db-query tools (read-only):\n\n1. db_query_list_tables, then db_query_describe_schema and db_query_indexes for the shape.\n2. db_query_table_sizes to find the big tables.\n3. db_query_explain_query on one representative read query the user cares about (or a simple SELECT).\nNever run writes/migrations in an exploration task." + (a0 ? "" + a0 : "") + "";
    return { description: "Explore the configured database: tables, schemas, indexes and a safe sample query plan", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'db-query', tools, prompts, getPrompt };
}

// ── Context stats ─────────────────────────────────────────────────────────────
function walkFiles(root, maxFiles = 5000) {
  const out = [];
  const walk = (dir, depth) => {
    if (out.length >= maxFiles || depth > 9) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (out.length >= maxFiles) return;
      if (SKIP.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (e.isFile()) {
        try { const st = fs.lstatSync(full); if (st.isSymbolicLink() || st.nlink > 1) continue; } catch (_) { continue; }
        out.push(full);
      }
    }
  };
  walk(root, 0);
  return out;
}
function createContextStatsAdapter(cfg, ctx) {
  const roots = rootsOf(cfg, ctx);
  const statsHandler = async (a) => {
      const base = path.resolve(String((a && a.path) || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const files = walkFiles(base, Math.min(Number(a && a.maxFiles) || 5000, 20000));
      const stats = { root: base, files: files.length, lines: 0, bytes: 0, byExtension: {} };
      for (const f of files) {
        let st, buf;
        try { st = fs.statSync(f); } catch (_) { continue; }
        stats.bytes += st.size;
        let ext = path.extname(f).toLowerCase() || '(none)';
        if (!stats.byExtension[ext]) stats.byExtension[ext] = { files: 0, lines: 0, bytes: 0 };
        stats.byExtension[ext].files += 1; stats.byExtension[ext].bytes += st.size;
        if (st.size > 1024 * 1024) continue;
        try { buf = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        if (buf.includes('\u0000')) continue; // binary
        const lines = buf.length ? buf.split(/\r?\n/).length - (buf.endsWith('\n') ? 1 : 0) : 0;
        stats.lines += lines; stats.byExtension[ext].lines += lines;
      }
      return stats;
  };
  const tools = [
    { name: 'repo_stats', description: 'File/line/byte stats grouped by extension for a directory.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxFiles: { type: 'number' } } }, handler: async (a) => {
      const stats = await statsHandler(a);
      return stats.isError ? stats : text(JSON.stringify(stats, null, 2));
    } },
    { name: 'count_files', description: 'Count files by extension in a directory.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxFiles: { type: 'number' } } }, handler: async (a) => {
      const stats = await statsHandler(a);
      if (stats.isError) return stats;
      const rows = Object.entries(stats.byExtension).sort((x, y) => y[1].files - x[1].files).map(([ext, v]) => String(v.files).padStart(6) + '  ' + ext);
      return text('total files: ' + stats.files + '\n' + rows.join('\n'));
    } },
    { name: 'count_lines', description: 'Count text lines by extension in a directory.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxFiles: { type: 'number' } } }, handler: async (a) => {
      const stats = await statsHandler(a);
      if (stats.isError) return stats;
      const rows = Object.entries(stats.byExtension).sort((x, y) => y[1].lines - x[1].lines).map(([ext, v]) => String(v.lines).padStart(8) + '  ' + ext);
      return text('total lines: ' + stats.lines + '\n' + rows.join('\n'));
    } },
    { name: 'estimate_tokens', description: 'Estimate token usage (ceil(chars/4) per file, Marina CHAR_COUNT estimator) grouped by extension with top files.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxFiles: { type: 'number' }, topFiles: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String((a && a.path) || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const files = walkFiles(base, Math.min(Number(a && a.maxFiles) || 5000, 20000));
      const topN = Math.min(Math.max(Number(a && a.topFiles) || 10, 1), 100);
      let chars = 0; let tokens = 0;
      const byExt = {}; const perFile = [];
      for (const f of files) {
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        if (data.includes('\u0000')) continue;
        const tok = Math.ceil(data.length / 4);
        chars += data.length; tokens += tok;
        const ext = path.extname(f).toLowerCase() || '(none)';
        if (!byExt[ext]) byExt[ext] = { files: 0, tokens: 0 };
        byExt[ext].files += 1; byExt[ext].tokens += tok;
        perFile.push({ path: path.relative(base, f).replace(/\\/g, '/'), tokens: tok, chars: data.length });
      }
      perFile.sort((x, y) => y.tokens - x.tokens);
      return text(JSON.stringify({ ok: true, root: base, files: perFile.length, chars, tokens, byExtension: byExt, topFiles: perFile.slice(0, topN) }, null, 2));
    } },
    { name: 'extract_imports', description: 'Extract import/require/include statements from source files.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxFiles: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String((a && a.path) || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const exts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '.java', '.kt', '.go', '.cs', '.rb', '.php']);
      const files = walkFiles(base, Math.min(Number(a && a.maxFiles) || 2000, 5000)).filter((f) => exts.has(path.extname(f).toLowerCase()));
      const out = [];
      for (const f of files) {
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i].trim();
          if (/^(import\s|from\s+\S+\s+import\s|require\s*\(\s*['"]|#include\b|const\s+\w+\s*=\s*require\()/.test(l)) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + l.slice(0, 160));
            if (out.length >= 500) return text(cap(out.join('\n') + '\n...[truncated]'));
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no imports found');
    } },
  ];
    function prompts() {
    return [{ name: "estimate_context", description: "Measure the project: file/line counts and token-size estimates", arguments: [{ name: "path", description: "Optional subfolder (default: whole project)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "estimate_context") return null;
    const a0 = promptArg(args && args.path);
    const text = "Measure this codebase using Marina context-stats tools" + (a0 ? " " + a0 : " (whole project)") + ":\n\n1. context_stats_repo_stats for totals by extension.\n2. context_stats_count_lines on the important folders.\n3. context_stats_estimate_tokens for target files the agent may need to load.\nReport where the size lives and what to load selectively.";
    return { description: "Measure the project: file/line counts and token-size estimates", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'context-stats', tools, prompts, getPrompt };
}

// ── File tools ────────────────────────────────────────────────────────────────
function wildcardToRegex(pat) {
  const esc = String(pat || '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + esc + '$', 'i');
}
function createFileToolsAdapter(cfg, ctx) {
  const roots = rootsOf(cfg, ctx);
  const tools = [
    { name: 'file_hash', description: 'Hash a file (sha256|sha1|md5).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, algorithm: { type: 'string' } }, required: ['path'] }, handler: async (a) => {
      const p = path.resolve(String(a.path || ''));
      const guard = checkReadableTarget(p, roots);
      if (guard) return errResult(guard);
      let lst; try { lst = fs.lstatSync(p); } catch (e) { return errResult('cannot read file: ' + e.message); }
      if (!lst.isFile()) return errResult('not a file: ' + p);
      if (lst.size > 50 * 1024 * 1024) return errResult('file too large to hash (max 50 MB)');
      const algo = String(a.algorithm || 'sha256').toLowerCase();
      if (!['sha256', 'sha1', 'md5'].includes(algo)) return errResult('unsupported algorithm');
      const h = crypto.createHash(algo).update(fs.readFileSync(p)).digest('hex');
      return text(algo + ' ' + h + ' ' + p);
    } },
    { name: 'tail_file', description: 'Last N lines of a text file.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, lines: { type: 'number' } }, required: ['path'] }, handler: async (a) => {
      const p = path.resolve(String(a.path || ''));
      const guard = checkReadableTarget(p, roots);
      if (guard) return errResult(guard);
      const n = Math.min(Math.max(Number(a.lines) || 20, 1), 1000);
      let st; try { st = fs.lstatSync(p); } catch (e) { return errResult('cannot read file: ' + e.message); }
      if (!st.isFile()) return errResult('not a file: ' + p);
      if (st.size > 5 * 1024 * 1024) return errResult('file too large');
      let rawText; try { rawText = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); } catch (e) { return errResult('cannot read file: ' + e.message); }
      const arr = (rawText.endsWith('\n') ? rawText.slice(0, -1) : rawText).split('\n');
      if (rawText === '') return text('');
      return text(arr.slice(-n).join('\n'));
    } },
    { name: 'line_count', description: 'Count lines in a text file.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }, handler: async (a) => {
      const p = path.resolve(String(a.path || ''));
      const guard = checkReadableTarget(p, roots);
      if (guard) return errResult(guard);
      let st; try { st = fs.lstatSync(p); } catch (e) { return errResult('cannot read file: ' + e.message); }
      if (!st.isFile()) return errResult('not a file: ' + p);
      if (st.size > 20 * 1024 * 1024) return errResult('file too large');
      let s; try { s = fs.readFileSync(p, 'utf8'); } catch (e) { return errResult('cannot read file: ' + e.message); }
      if (!s.length) return text('0');
      const lines = s.split(/\r?\n/).length - (s.endsWith('\n') ? 1 : 0);
      return text(String(lines));
    } },
    { name: 'find_files', description: 'Find files whose name or relative path matches a wildcard pattern (e.g. *.json).', inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['pattern'] }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const re = wildcardToRegex(a.pattern);
      const max = Math.min(Number(a.maxResults) || 100, 1000);
      const files = walkFiles(base, 20000);
      const hits = files.filter((f) => re.test(path.basename(f)) || re.test(path.relative(base, f).replace(/\\/g, '/'))).slice(0, max).map((f) => path.relative(base, f).replace(/\\/g, '/'));
      return text(hits.length ? hits.join('\n') : 'no files found');
    } },
    { name: 'get_file_size', description: 'Return the byte size of a file (and line count for small text files).', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }, handler: async (a) => {
      const p = path.resolve(String(a.path || ''));
      const guard = checkReadableTarget(p, roots);
      if (guard) return errResult(guard);
      let lst; try { lst = fs.lstatSync(p); } catch (e) { return errResult('stat failed: ' + e.message); }
      if (!lst.isFile()) return errResult('not a file: ' + p);
      let lines = null;
      if (lst.size <= 2 * 1024 * 1024) { try { const s = fs.readFileSync(p, 'utf8'); if (!s.includes('\u0000')) lines = s.length ? s.split(/\r?\n/).length - (s.endsWith('\n') ? 1 : 0) : 0; } catch (_) { /* binary */ } }
      return text(JSON.stringify({ path: p, bytes: lst.size, lines }));
    } },
    { name: 'compare_files', description: 'Line-diff two text files (LCS-based; bounded line product).', inputSchema: { type: 'object', properties: { pathA: { type: 'string' }, pathB: { type: 'string' } }, required: ['pathA', 'pathB'] }, handler: async (a) => {
      const readLines = (raw) => {
        const p = path.resolve(String(raw || ''));
        const guard = checkReadableTarget(p, roots);
        if (guard) return { error: guard };
        let st; try { st = fs.statSync(p); } catch (_) { return { error: 'cannot read file: ' + raw }; }
        if (!st.isFile()) return { error: 'not a file: ' + raw };
        if (st.size > 4 * 1024 * 1024) return { error: 'file too large to compare (max 4 MB): ' + raw };
        let data; try { data = fs.readFileSync(p, 'utf8'); } catch (_) { return { error: 'cannot read file: ' + raw }; }
        if (data.includes('\u0000')) return { error: 'binary file not supported: ' + raw };
        const lines = data.split(/\r?\n/);
        if (lines.length && lines[lines.length - 1] === '') lines.pop();
        return { lines };
      };
      const A = readLines(a && a.pathA); if (A.error) return errResult(A.error);
      const B = readLines(a && a.pathB); if (B.error) return errResult(B.error);
      const n = A.lines.length; const m = B.lines.length;
      if (n * m > 4000000) return errResult('files too large to compare (line product cap 4000000)');
      const width = m + 1;
      const dp = new Uint32Array((n + 1) * width);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i * width + j] = A.lines[i] === B.lines[j] ? dp[(i + 1) * width + j + 1] + 1 : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      const out = [];
      let added = 0; let removed = 0; let unchanged = 0;
      let i = 0; let j = 0;
      while (i < n && j < m) {
        if (A.lines[i] === B.lines[j]) { unchanged += 1; i += 1; j += 1; }
        else if (dp[(i + 1) * width + j] >= dp[i * width + j + 1]) { removed += 1; out.push('- A:' + (i + 1) + ': ' + A.lines[i]); i += 1; }
        else { added += 1; out.push('+ B:' + (j + 1) + ': ' + B.lines[j]); j += 1; }
      }
      while (i < n) { removed += 1; out.push('- A:' + (i + 1) + ': ' + A.lines[i]); i += 1; }
      while (j < m) { added += 1; out.push('+ B:' + (j + 1) + ': ' + B.lines[j]); j += 1; }
      const header = '# compare: +' + added + ' -' + removed + ' =' + unchanged + ' (A ' + n + ' lines, B ' + m + ' lines)';
      return text(cap(header + (out.length ? '\n' + out.join('\n') : '\n(files identical)'), 40000));
    } },
    { name: 'find_large_files', description: 'List the largest files under a root (optionally any extension).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'number' }, allFiles: { type: 'boolean' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const limit = Math.min(Math.max(Number(a.limit) || 20, 1), 500);
      const rows = [];
      for (const f of walkFiles(base, 20000)) {
        if (a.allFiles !== true) { const ext = path.extname(f).toLowerCase(); if (!['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '.java', '.kt', '.go', '.cs', '.rs', '.json', '.md'].includes(ext)) continue; }
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        rows.push({ file: path.relative(base, f).replace(/\\/g, '/'), bytes: st.size });
      }
      rows.sort((x, y) => y.bytes - x.bytes);
      return text(rows.length ? rows.slice(0, limit).map((r) => String(r.bytes).padStart(10) + '  ' + r.file).join('\n') : 'no files found');
    } },
    { name: 'find_empty_files', description: 'Find empty (0-byte) files under a root, optionally filtered by a basename/path wildcard.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, filePattern: { type: 'string' }, pattern: { type: 'string' }, limit: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const pat = a.filePattern || a.pattern;
      const re = pat ? wildcardToRegex(pat) : null;
      const limit = Math.min(Math.max(Number(a.limit) || 500, 1), 5000);
      const files = [];
      for (const f of walkFiles(base, 20000)) {
        const rel = path.relative(base, f).replace(/\\/g, '/');
        if (re && !re.test(path.basename(f)) && !re.test(rel)) continue;
        try { if (fs.statSync(f).size === 0) files.push(rel); } catch (_) { /* ignore */ }
        if (files.length >= limit) break;
      }
      return text(JSON.stringify({ root: base, count: files.length, files }));
    } },
    { name: 'find_files_not_matching', description: 'List files whose name/path does NOT match a wildcard pattern.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, filePattern: { type: 'string' }, pattern: { type: 'string' }, limit: { type: 'number' } }, required: ['filePattern'] }, handler: async (a) => {
      const pat = a.filePattern || a.pattern;
      if (!pat) return errResult('filePattern is required');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const re = wildcardToRegex(pat);
      const limit = Math.min(Math.max(Number(a.limit) || 200, 1), 5000);
      const files = [];
      for (const f of walkFiles(base, 20000)) {
        const rel = path.relative(base, f).replace(/\\/g, '/');
        if (!re.test(path.basename(f)) && !re.test(rel)) files.push(rel);
        if (files.length >= limit) break;
      }
      return text(JSON.stringify({ root: base, count: files.length, files }));
    } },
    { name: 'find_files_by_extension', description: 'List files by extension under a root (e.g. ext: ".js" or "js").', inputSchema: { type: 'object', properties: { path: { type: 'string' }, ext: { type: 'string' }, limit: { type: 'number' } }, required: ['ext'] }, handler: async (a) => {
      const extRaw = String(a.ext || '').trim().toLowerCase();
      if (!extRaw) return errResult('ext is required');
      const ext = extRaw.startsWith('.') ? extRaw : '.' + extRaw;
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const limit = Math.min(Math.max(Number(a.limit) || 500, 1), 5000);
      const files = [];
      for (const f of walkFiles(base, 20000)) {
        if (path.extname(f).toLowerCase() === ext) files.push(path.relative(base, f).replace(/\\/g, '/'));
        if (files.length >= limit) break;
      }
      return text(JSON.stringify({ root: base, ext, count: files.length, files }));
    } },
    { name: 'count_files_by_type', description: 'Count files grouped by extension under a root.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const byExt = new Map();
      let total = 0;
      for (const f of walkFiles(base, 50000)) {
        const ext = (path.extname(f) || '(none)').toLowerCase();
        byExt.set(ext, (byExt.get(ext) || 0) + 1);
        total += 1;
      }
      const rows = [...byExt.entries()].map(([ext, count]) => ({ ext, count })).sort((x, y) => y.count - x.count || x.ext.localeCompare(y.ext));
      return text(JSON.stringify({ root: base, total, byExtension: rows }));
    } },
  ];
    function prompts() {
    return [{ name: "compare_files", description: "Compare two files: hash, line counts and content differences", arguments: [{ name: "left", description: "First file path", required: true }, { name: "right", description: "Second file path", required: true }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "compare_files") return null;
    const a0 = promptArg(args && args.left);
    const text = "Compare two files using Marina file-tools" + (a0 ? " " + a0 : " (ask the user for both paths)") + ":\n\n1. file_tools_hash and file_tools_line_count on both.\n2. file_tools_compare_files for the diff summary.\n3. filesystem_unified_diff if a line-level diff is needed.\nState whether they are identical and summarize the differences.";
    return { description: "Compare two files: hash, line counts and content differences", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'file-tools', tools, prompts, getPrompt };
}

// ── Code tools ────────────────────────────────────────────────────────────────
function maskNonCodeText(data, ext, opts) {
  const includeComments = !!(opts && opts.includeComments);
  const includeStrings = !!(opts && opts.includeStrings);
  const e = String(ext || '').toLowerCase();
  const hashComment = ['.py', '.rb', '.sh', '.bash', '.ps1', '.yml', '.yaml', '.toml'].includes(e);
  const slashComment = !hashComment || e === '.php';
  const out = data.split('');
  const n = data.length;
  const blank = (i) => { if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' '; };
  let i = 0;
  while (i < n) {
    const c = data[i], next = data[i + 1];
    if (!includeComments && hashComment && c === '#') {
      while (i < n && data[i] !== '\n') { blank(i); i++; }
      continue;
    }
    if (!includeComments && slashComment && c === '/' && next === '/') {
      while (i < n && data[i] !== '\n') { blank(i); i++; }
      continue;
    }
    if (!includeComments && slashComment && c === '/' && next === '*') {
      blank(i); blank(i + 1); i += 2;
      while (i < n && !(data[i] === '*' && data[i + 1] === '/')) { blank(i); i++; }
      if (i < n) { blank(i); blank(i + 1); i += 2; }
      continue;
    }
    if (!includeStrings && (c === '"' || c === "'" || c === '`')) {
      const quote = c;
      // Python triple-quoted strings
      const triple = (e === '.py' || e === '.rb') && data.slice(i, i + 3) === quote.repeat(3);
      const endLen = triple ? 3 : 1;
      for (let k = 0; k < endLen; k++) blank(i + k);
      i += endLen;
      while (i < n) {
        if (data[i] === '\\' && i + 1 < n) { blank(i); blank(i + 1); i += 2; continue; }
        if (triple ? data.slice(i, i + 3) === quote.repeat(3) : data[i] === quote) {
          for (let k = 0; k < endLen; k++) blank(i + k);
          i += endLen;
          break;
        }
        blank(i); i++;
      }
      continue;
    }
    i++;
  }
  return out.join('');
}

function replaceIdentifiersInText(raw, masked, re, newName) {
  let out = '', last = 0, count = 0, m;
  re.lastIndex = 0;
  while ((m = re.exec(masked))) {
    out += raw.slice(last, m.index) + newName;
    last = m.index + m[0].length;
    count++;
    if (m[0].length === 0) re.lastIndex++;
  }
  out += raw.slice(last);
  return { text: out, count };
}

function createCodeToolsAdapter(cfg, ctx) {
  const roots = rootsOf(cfg, ctx);
  const codeExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '.java', '.kt', '.go', '.cs', '.rb', '.php', '.rs', '.swift']);
  const tools = [
    { name: 'find_symbol', description: 'Find likely definitions of a symbol name across source files.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['name'] }, handler: async (a) => {
      const name = String(a.name || '').trim();
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return errResult('symbol name must be an identifier');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 50, 500);
      const re = new RegExp('(?:function|class|interface|enum|struct|type|def|fn|func|const|let|var|final|void|static|public|private|protected|abstract)\\s+' + name + '\\b|\\b' + name + '\\s*(?:\\([^)]*\\)|=>)\\s*[{:]', 'm');
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          if (l.includes(name) && re.test(l)) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + l.trim().slice(0, 200));
            if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no definitions found for ' + name);
    } },
    { name: 'search_regex', description: 'Search source files with a regular expression.', inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['pattern'] }, handler: async (a) => {
      let matcher;
      try { matcher = createRegexMatcher(a && a.pattern, '', 400); }
      catch (e) { return errResult('invalid regex: ' + (e && e.message ? e.message : String(e))); }
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 1000);
      const out = [];
      const startedAt = Date.now();
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.lstatSync(f); } catch (_) { continue; }
        if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        let matched;
        try { matched = matcher(lines); }
        catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        for (const i of matched) {
          out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 200));
          if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
        }
        if (Date.now() - startedAt > 15000) return text((out.length ? out.join('\n') + '\n' : '') + '...[search time budget reached]');
      }
      return text(out.length ? out.join('\n') : 'no matches');
    } },
    { name: 'file_outline', description: 'List top-level-looking definitions in a source file (regex-based).', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }, handler: async (a) => {
      const p = path.resolve(String(a.path || ''));
      if (!inside(p, roots)) return errResult('path outside allowed roots');
      let data; try { data = fs.readFileSync(p, 'utf8'); } catch (e) { return errResult('read failed: ' + e.message); }
      const re = /^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|enum|struct|type|def|fn|func|const|let|var|final)\s+([A-Za-z_$][\w$]*)/;
      const out = [];
      data.split(/\r?\n/).forEach((l, i) => { const m = l.match(re); if (m) out.push((i + 1) + ': ' + m[1] + ' — ' + l.trim().slice(0, 120)); });
      return text(out.length ? cap(out.join('\n')) : 'no top-level definitions matched');
    } },
    { name: 'find_references', description: 'Find usages/references of an identifier across source files, classified as [definition] or [reference] (pure comment lines skipped).', inputSchema: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['name'] }, handler: async (a) => {
      const name = String(a.name || '').trim();
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return errResult('name must be an identifier');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 200, 1000);
      const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        const defRe = new RegExp('^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?(?:function|class|interface|enum|struct|type|def|fn|func|const|let|var|final)\\s+' + name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&') + '\\b');
        const maskStrings = (line) => line
          .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
          .replace(/"(?:\\.|[^"\\\n])*"/g, '""')
          .replace(/`(?:\\.|[^`\\])*`/g, '``');
        for (let i = 0; i < lines.length; i++) {
          const trimmed = lines[i].trim();
          if (trimmed.startsWith('//') || trimmed.startsWith('#') || trimmed.startsWith('/*') || trimmed.startsWith('*')) continue;
          if (re.test(maskStrings(lines[i]))) {
            const kind = defRe.test(lines[i]) ? 'definition' : 'reference';
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': [' + kind + '] ' + trimmed.slice(0, 200));
            if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no references found for ' + name);
    } },
    { name: 'find_todos', description: 'Find TODO / FIXME / HACK / XXX markers in source files.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 200, 1000);
      const re = /\b(TODO|FIXME|HACK|XXX)\b/;
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (re.test(lines[i])) { out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 200)); if (out.length >= max) return text(out.join('\n') + '\n...[truncated]'); }
        }
      }
      return text(out.length ? out.join('\n') : 'no TODO/FIXME markers');
    } },
    { name: 'find_hardcoded_secrets', description: 'Flag likely hardcoded credentials (password/token/api key assignments or known token prefixes).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const assignRe = /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b\s*[:=]\s*['"]([^'"]{4,})['"]/i;
      const prefixRe = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})/;
      const placeholder = /example|placeholder|your[_-]?|changeme|redacted|dummy|sample|xxx+/i;
      const mask = (s) => { s = String(s); return s.length <= 4 ? '****' : s.slice(0, 2) + '****' + s.slice(-2); };
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase();
        if (!codeExts.has(ext) && !['.json', '.yml', '.yaml', '.env', '.properties', '.toml'].includes(ext)) continue;
        if (/\.(package-lock\.json|lock)$/i.test(f)) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          let hit = null;
          const m = l.match(assignRe);
          if (m && !placeholder.test(m[2])) hit = m[1] + '=' + mask(m[2]);
          else { const p = l.match(prefixRe); if (p) hit = mask(p[1]); }
          if (hit) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': possible secret (' + hit + ')');
            if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no hardcoded secrets detected');
    } },
    { name: 'find_commented_code', description: 'Find commented-out code lines (comments that look like code).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i].trim();
          const m = l.match(/^(\/\/|#|--|\*)\s*(.+)$/);
          if (!m) continue;
          const body = m[2].trim();
          if (body.length < 8) continue;
          if (/^(TODO|FIXME|HACK|XXX|NOTE|eslint|@ts-|coverage|istanbul|prettier|noinspection|dart:|ignore|ignore_for_file)/i.test(body)) continue;
          if (!/[=;{}()]|\.\w+\(/.test(body)) continue;
          if (!/^[A-Za-z_$].*/.test(body)) continue;
          out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + body.slice(0, 160));
          if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
        }
      }
      return text(out.length ? out.join('\n') : 'no commented code detected');
    } },
    { name: 'find_unused_exports', description: 'Find exported JS/TS symbols referenced only once (their declaration) across the root.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const jsExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
      const files = walkFiles(base, 20000).filter((f) => jsExts.has(path.extname(f).toLowerCase()));
      const contents = new Map();
      for (const f of files) { try { const st = fs.statSync(f); if (st.size > 1024 * 1024) continue; contents.set(f, fs.readFileSync(f, 'utf8')); } catch (_) { /* skip */ } }
      const exportsList = [];
      const declRe = /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm;
      const braceRe = /^\s*export\s*\{([^}]+)\}/gm;
      for (const [f, data] of contents) {
        let m;
        while ((m = declRe.exec(data))) exportsList.push({ file: f, name: m[1], line: data.slice(0, m.index).split('\n').length });
        while ((m = braceRe.exec(data))) {
          for (const part of m[1].split(',')) {
            const bits = part.trim().split(/\s+as\s+/i);
            const name = (bits[1] || bits[0] || '').trim();
            if (/^[A-Za-z_$][\w$]*$/.test(name)) exportsList.push({ file: f, name, line: data.slice(0, m.index).split('\n').length });
          }
        }
      }
      const countIn = (name) => {
        const re = new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
        let total = 0;
        for (const data of contents.values()) { const mm = data.match(re); if (mm) total += mm.length; }
        return total;
      };
      const out = [];
      const cache = new Map();
      for (const e of exportsList) {
        if (!cache.has(e.name)) cache.set(e.name, countIn(e.name));
        if (cache.get(e.name) <= 1) {
          out.push(path.relative(base, e.file).replace(/\\/g, '/') + ':' + e.line + ': unused export ' + e.name);
          if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
        }
      }
      return text(out.length ? out.join('\n') : 'no unused exports detected');
    } },
    { name: 'circular_imports', description: 'Detect circular relative imports (JS/TS/Dart/Python).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxCycles: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const maxCycles = Math.min(Number(a.maxCycles) || 20, 100);
      const impExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']);
      const files = walkFiles(base, 20000).filter((f) => impExts.has(path.extname(f).toLowerCase()));
      const fileSet = new Set(files);
      const resolveRel = (from, spec) => {
        const baseDir = path.dirname(from);
        const cands = [path.resolve(baseDir, spec)];
        for (const ext of ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']) cands.push(path.resolve(baseDir, spec + ext));
        for (const ext of ['.js', '.ts', '.dart']) cands.push(path.resolve(baseDir, spec, 'index' + ext));
        return cands.find((c) => fileSet.has(c)) || null;
      };
      const graph = new Map();
      for (const f of files) {
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { graph.set(f, []); continue; }
        const specs = new Set();
        for (const re of [/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g, /require\(\s*['"]([^'"]+)['"]\s*\)/g, /^\s*from\s+(\.[\w.]*)\s+import/gm]) {
          let m; while ((m = re.exec(data))) specs.add(m[1]);
        }
        const edges = [];
        for (const spec of specs) {
          if (!spec.startsWith('.')) continue;
          const r = resolveRel(f, spec);
          if (r) edges.push(r);
        }
        graph.set(f, edges);
      }
      const cycles = new Map();
      const state = new Map(); // 0 unvisited, 1 stack, 2 done
      const stack = [];
      const dfs = (node) => {
        state.set(node, 1); stack.push(node);
        for (const nxt of (graph.get(node) || [])) {
          if (state.get(nxt) === 1) {
            const idx = stack.indexOf(nxt);
            const cycle = stack.slice(idx);
            const keys = cycle.map((x) => path.relative(base, x).replace(/\\/g, '/'));
            const minI = keys.indexOf([...keys].sort()[0]);
            const norm = keys.slice(minI).concat(keys.slice(0, minI));
            cycles.set(norm.join(' -> '), norm);
          } else if (!state.get(nxt)) dfs(nxt);
        }
        stack.pop(); state.set(node, 2);
      };
      for (const f of files) if (!state.get(f)) dfs(f);
      const out = [...cycles.values()].slice(0, maxCycles).map((c) => c.join(' -> ') + ' -> ' + c[0]);
      return text(out.length ? out.join('\n') : 'no circular imports detected');
    } },
    { name: 'file_sizes', description: 'Largest source files by byte size.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 15, 100);
      const rows = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        rows.push({ file: path.relative(base, f).replace(/\\/g, '/'), bytes: st.size });
      }
      rows.sort((x, y) => y.bytes - x.bytes);
      return text(rows.length ? rows.slice(0, max).map((r) => String(r.bytes).padStart(8) + '  ' + r.file).join('\n') : 'no source files');
    } },
    { name: 'api_endpoints', description: 'Extract Express-style route definitions (app/router .get/.post/...).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 200, 1000);
      const routeRe = /\b(?:app|router|server)\.(get|post|put|patch|delete|all|options|head)\(\s*['"`]([^'"`]+)['"`]/g;
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase();
        if (!['.js', '.mjs', '.cjs', '.ts'].includes(ext)) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        let m;
        while ((m = routeRe.exec(data))) {
          const line = data.slice(0, m.index).split('\n').length;
          out.push(m[1].toUpperCase().padEnd(6) + ' ' + m[2] + '  — ' + path.relative(base, f).replace(/\\/g, '/') + ':' + line);
          if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
        }
      }
      return text(out.length ? out.join('\n') : 'no Express-style routes found');
    } },
    { name: 'find_unused_imports', description: 'Find imported identifiers that are never referenced in the same file (JS/TS/Python).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 200, 1000);
      const jsExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase();
        if (!jsExts.has(ext) && ext !== '.py') continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        const imports = []; const importLineIdx = new Set();
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          if (jsExts.has(ext)) {
            let m = l.match(/^\s*import\s+(?:type\s+)?(.+?)\s+from\s+['"][^'"]+['"]/);
            if (m) {
              importLineIdx.add(i);
              let clause = m[1].trim();
              const brace = clause.match(/\{([^}]*)\}/);
              if (brace) {
                for (const part of brace[1].split(',')) {
                  const bits = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
                  const local = (bits[1] || bits[0] || '').trim();
                  if (/^[A-Za-z_$][\w$]*$/.test(local)) imports.push({ name: local, line: i + 1 });
                }
                clause = clause.replace(/\{[^}]*\}/, '');
              }
              const ns = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
              if (ns) imports.push({ name: ns[1], line: i + 1 });
              const rest = clause.replace(/\*\s+as\s+[A-Za-z_$][\w$]*/, '').split(',').map((s) => s.trim()).filter(Boolean);
              for (const r of rest) if (/^[A-Za-z_$][\w$]*$/.test(r)) imports.push({ name: r, line: i + 1 });
              continue;
            }
            if (/^\s*import\s+['"][^'"]+['"]/.test(l)) { importLineIdx.add(i); continue; }
          } else {
            let m = l.match(/^\s*from\s+\S+\s+import\s+(.+)$/);
            if (m) {
              importLineIdx.add(i);
              for (const part of m[1].split(',')) {
                const bits = part.trim().replace(/^\(|\)$/g, '').split(/\s+as\s+/);
                const local = (bits[1] || bits[0] || '').trim();
                if (/^[A-Za-z_][\w]*$/.test(local) && local !== '*') imports.push({ name: local, line: i + 1 });
              }
              continue;
            }
            if (/^\s*import\s+[A-Za-z_][\w.]*(\s+as\s+\w+)?\s*$/.test(l)) {
              importLineIdx.add(i);
              const mm = l.match(/^\s*import\s+([A-Za-z_][\w.]*)(?:\s+as\s+(\w+))?/);
              const local = mm[2] || mm[1].split('.')[0];
              imports.push({ name: local, line: i + 1 });
            }
          }
        }
        if (!imports.length) continue;
        const body = lines.filter((_, i) => !importLineIdx.has(i)).join('\n');
        for (const imp of imports) {
          const re = new RegExp('\\b' + imp.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b');
          if (!re.test(body)) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + imp.line + ': unused import ' + imp.name);
            if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no unused imports detected');
    } },
    { name: 'check_magic_numbers', description: 'Flag unexplained numeric literals (ignoring common small constants).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 200, 1000);
      const ignore = new Set(['0', '1', '2', '10', '100', '1000', '60', '24', '3600', '120', '200', '404', '500']);
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          if (/^\s*(\/\/|#|\*|\/\*|import\b|from\b)/.test(l)) continue;
          if (/\bhttps?:\/\//.test(l)) continue;
          const cleaned = l.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/#[0-9a-fA-F]{3,8}\b/g, '');
          const re = /\b\d{2,}\b/g;
          let m;
          while ((m = re.exec(cleaned))) {
            if (ignore.has(m[0])) continue;
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': magic number ' + m[0] + ' — ' + l.trim().slice(0, 120));
            if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no magic numbers detected');
    } },
    { name: 'check_naming_conventions', description: 'Heuristic naming check: classes PascalCase, JS/TS/Dart functions camelCase, Python functions snake_case.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const out = [];
      const flag = (f, i, msg) => out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + msg);
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase();
        if (!codeExts.has(ext)) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          let m;
          if ((m = l.match(/^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/))) {
            if (!/^[A-Z]/.test(m[1])) flag(f, i, 'class should be PascalCase: ' + m[1]);
            continue;
          }
          if (ext === '.py') {
            if ((m = l.match(/^\s*def\s+([A-Za-z_]\w*)/))) {
              if (/[A-Z]/.test(m[1])) flag(f, i, 'python function should be snake_case: ' + m[1]);
            }
            continue;
          }
          if ((m = l.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/))) {
            if (m[1].includes('_') && !/^_+$/.test(m[1])) flag(f, i, 'function should be camelCase: ' + m[1]);
          }
        }
        if (out.length >= max) break;
      }
      return text(out.length ? out.slice(0, max).join('\n') : 'no naming issues detected');
    } },
    { name: 'check_hardcoded_paths', description: 'Flag hardcoded absolute filesystem paths (Windows drive letters, /Users, /home).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const re = /(?:[A-Za-z]:\\[^\s'"`]+|\/(?:Users|home)\/[A-Za-z0-9_.-]+\/[^\s'"`]*)/;
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase();
        if (!codeExts.has(ext) && !['.json', '.yml', '.yaml', '.ps1', '.sh', '.md'].includes(ext)) continue;
        if (f.endsWith('package-lock.json')) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const m = lines[i].match(re);
          if (m) { out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': hardcoded path ' + m[0].slice(0, 120)); if (out.length >= max) return text(out.join('\n') + '\n...[truncated]'); }
        }
      }
      return text(out.length ? out.join('\n') : 'no hardcoded paths detected');
    } },
    { name: 'find_duplicate_strings', description: 'Find long string literals repeated across or within files.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, minLength: { type: 'number' }, minOccurrences: { type: 'number' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const minLen = Math.min(Math.max(Number(a.minLength) || 20, 8), 500);
      const minOcc = Math.min(Math.max(Number(a.minOccurrences) || 3, 2), 50);
      const max = Math.min(Number(a.maxResults) || 50, 500);
      const map = new Map();
      const litRe = /(['"`])((?:\\.|(?!\1)[^\\\n])+)\1/g;
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (/^\s*(import|from|export\s+.*from)\b/.test(lines[i])) continue;
          let m; litRe.lastIndex = 0;
          while ((m = litRe.exec(lines[i]))) {
            const s = m[2];
            if (s.length < minLen) continue;
            if (!map.has(s)) map.set(s, []);
            map.get(s).push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1));
          }
        }
      }
      const out = [];
      for (const [s, locs] of map) {
        if (locs.length < minOcc) continue;
        out.push(locs.length + 'x "' + s.slice(0, 80) + (s.length > 80 ? '…' : '') + '" — first ' + locs[0]);
        if (out.length >= max) break;
      }
      return text(out.length ? out.join('\n') : 'no duplicate strings found');
    } },
    { name: 'find_duplicate_blocks', description: 'Find duplicated code blocks (repeated windows of normalized lines, ignoring blanks/comments) across or within files.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, minLines: { type: 'number' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String((a && a.path) || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const minLines = Math.min(Math.max(Number(a && a.minLines) || 6, 3), 50);
      const max = Math.min(Math.max(Number(a && a.maxResults) || 50, 1), 200);
      const groups = new Map();
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        if (data.includes('\u0000')) continue;
        const rel = path.relative(base, f).replace(/\\/g, '/');
        const norm = [];
        data.split(/\r?\n/).forEach((line, i) => {
          const t = line.trim();
          if (!t || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')) return;
          norm.push({ text: t, line: i + 1 });
        });
        for (let i = 0; i + minLines <= norm.length; i++) {
          const win = norm.slice(i, i + minLines).map((x) => x.text).join('\n');
          const key = crypto.createHash('sha1').update(win).digest('hex');
          if (!groups.has(key)) groups.set(key, { preview: norm.slice(i, i + minLines).map((x) => x.text), occurrences: [] });
          groups.get(key).occurrences.push(rel + ':' + norm[i].line);
        }
      }
      const dupes = [...groups.values()].filter((g) => g.occurrences.length >= 2).sort((x, y) => y.occurrences.length - x.occurrences.length || String(x.occurrences[0]).localeCompare(String(y.occurrences[0])));
      const out = dupes.slice(0, max).map((g) => g.occurrences.length + 'x block (' + minLines + ' lines) at ' + g.occurrences.slice(0, 5).join(', ') + (g.occurrences.length > 5 ? ', ...' : '') + ' :: ' + g.preview[0].slice(0, 100));
      return text(out.length ? out.join('\n') : 'no duplicate blocks found');
    } },
    { name: 'find_similar_files', description: 'Find near-duplicate files by normalized-line Jaccard similarity (candidate pairs via shared lines).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, threshold: { type: 'number' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String((a && a.path) || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const threshold = Math.min(Math.max(Number(a && a.threshold) || 0.8, 0.05), 1);
      const max = Math.min(Math.max(Number(a && a.maxResults) || 50, 1), 200);
      const files = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 512 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        if (data.includes('\u0000')) continue;
        const set = new Set();
        for (const line of data.split(/\r?\n/)) { const t = line.trim(); if (t && !t.startsWith('//')) set.add(t); }
        if (set.size < 3) continue;
        files.push({ rel: path.relative(base, f).replace(/\\/g, '/'), set });
      }
      const index = new Map();
      files.forEach((fi, idx) => { for (const line of fi.set) { if (!index.has(line)) index.set(line, []); index.get(line).push(idx); } });
      const pairShared = new Map();
      for (const idxs of index.values()) {
        if (idxs.length < 2 || idxs.length > 50) continue;
        for (let i = 0; i < idxs.length; i++) for (let j = i + 1; j < idxs.length; j++) {
          const key = idxs[i] + '|' + idxs[j];
          pairShared.set(key, (pairShared.get(key) || 0) + 1);
        }
      }
      const pairs = [];
      for (const [key, shared] of pairShared) {
        const [i, j] = key.split('|').map(Number);
        const A = files[i]; const B = files[j];
        const sim = shared / (A.set.size + B.set.size - shared);
        if (sim >= threshold) pairs.push({ sim, a: A.rel, b: B.rel, shared });
      }
      pairs.sort((x, y) => y.sim - x.sim || x.a.localeCompare(y.a));
      const out = pairs.slice(0, max).map((p) => p.sim.toFixed(2) + ' similar: ' + p.a + ' <-> ' + p.b + ' (shared ' + p.shared + ' lines)');
      return text(out.length ? out.join('\n') : 'no similar files found');
    } },
    { name: 'check_function_length', description: 'Flag long functions (brace/indentation heuristic) above maxLines.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxLines: { type: 'number' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const maxLines = Math.min(Math.max(Number(a.maxLines) || 60, 5), 5000);
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const out = [];
      const control = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with']);
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase();
        if (!codeExts.has(ext)) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        if (ext === '.py') {
          for (let i = 0; i < lines.length; i++) {
            const m = lines[i].match(/^(\s*)def\s+([A-Za-z_]\w*)\s*\(/);
            if (!m) continue;
            const indent = m[1].length; let end = lines.length - 1;
            for (let j = i + 1; j < lines.length; j++) {
              if (!lines[j].trim()) continue;
              const ind = lines[j].match(/^\s*/)[0].length;
              if (ind <= indent) { end = j - 1; break; }
            }
            const len = end - i + 1;
            if (len > maxLines) out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + m[2] + ' — ' + len + ' lines');
            if (out.length >= max) return text(out.join('\n'));
          }
          continue;
        }
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          let m = l.match(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/) || l.match(/^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/) || l.match(/([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*=>\s*\{/);
          if (!m) continue;
          if (control.has(m[1])) continue;
          // count braces from this line until balance returns to 0
          let depth = 0; let started = false; let end = i;
          for (let j = i; j < lines.length; j++) {
            const s = lines[j].replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""');
            for (const ch of s) { if (ch === '{') { depth++; started = true; } else if (ch === '}') depth--; }
            if (started && depth <= 0) { end = j; break; }
            end = j;
          }
          const len = end - i + 1;
          if (len > maxLines) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + m[1] + ' — ' + len + ' lines');
            if (out.length >= max) return text(out.join('\n'));
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no long functions detected');
    } },
    { name: 'code_metrics', description: 'Aggregate code metrics (files, lines, bytes, functions, classes, comments, TODOs) by extension.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const total = { files: 0, lines: 0, bytes: 0, blankLines: 0, commentLines: 0, todos: 0, classes: 0, functions: 0, byExtension: {} };
      for (const f of walkFiles(base, 20000)) {
        const ext = path.extname(f).toLowerCase() || '(none)';
        if (!codeExts.has(ext)) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        const ex = total.byExtension[ext] || (total.byExtension[ext] = { files: 0, lines: 0, bytes: 0 });
        ex.files += 1; ex.lines += lines.length; ex.bytes += st.size;
        total.files += 1; total.lines += lines.length; total.bytes += st.size;
        for (const l of lines) {
          if (!l.trim()) total.blankLines += 1;
          else if (/^\s*(\/\/|#|\*|\/\*|--)/.test(l)) total.commentLines += 1;
          if (/\b(TODO|FIXME|HACK|XXX)\b/.test(l)) total.todos += 1;
          if (/^\s*(?:export\s+)?(?:abstract\s+)?(?:class|interface|enum)\s+[A-Za-z_$]/.test(l)) total.classes += 1;
          if (/^\s*(?:export\s+)?(?:async\s+)?(?:function\s+[A-Za-z_$]|def\s+[A-Za-z_]\w*\s*\()/.test(l) || /=>\s*\{/.test(l)) total.functions += 1;
        }
      }
      return text(JSON.stringify(total, null, 2));
    } },
    { name: 'find_implementations', description: 'Find classes that extend/implement a given class or interface.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['name'] }, handler: async (a) => {
      const name = String(a.name || '').trim();
      if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name)) return errResult('name must be an identifier');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 50, 500);
      const pats = [
        new RegExp('\\bextends\\s+' + name + '\\b'),
        new RegExp('\\bimplements\\s+[^{]*\\b' + name + '\\b'),
        new RegExp('\\bclass\\s+[A-Za-z_$][\\w$]*\\s*\\(\\s*' + name + '\\s*\\)'),
        new RegExp('\\bclass\\s+[A-Za-z_$][\\w$]*\\s*:\\s*' + name + '\\b'),
      ];
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          if (pats.some((re) => re.test(lines[i]))) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 200));
            if (out.length >= max) return text(out.join('\n') + '\n...[truncated]');
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no implementations found for ' + name);
    } },
    { name: 'find_unused_files', description: 'Find source files not imported by any other file and not entry-like (index/main/app/server).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const impExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']);
      const files = walkFiles(base, 20000).filter((f) => impExts.has(path.extname(f).toLowerCase()));
      const fileSet = new Set(files);
      const imported = new Set();
      for (const f of files) {
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        for (const re of [/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g, /require\(\s*['"]([^'"]+)['"]\s*\)/g]) {
          let m; while ((m = re.exec(data))) {
            const spec = m[1];
            if (!spec.startsWith('.')) continue;
            const dir = path.dirname(f);
            const cands = [path.resolve(dir, spec)];
            for (const ext of ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']) cands.push(path.resolve(dir, spec + ext));
            for (const ext of ['.js', '.ts', '.dart']) cands.push(path.resolve(dir, spec, 'index' + ext));
            const hit = cands.find((c) => fileSet.has(c));
            if (hit && hit !== f) imported.add(hit);
          }
        }
      }
      const entryLike = /^(index|main|app|server|bootstrap)\.(js|mjs|cjs|ts|tsx|jsx|dart)$/i;
      const out = [];
      for (const f of files) {
        if (imported.has(f)) continue;
        if (entryLike.test(path.basename(f))) continue;
        out.push(path.relative(base, f).replace(/\\/g, '/'));
        if (out.length >= max) break;
      }
      return text(out.length ? out.join('\n') : 'no unused files detected');
    } },
    { name: 'find_importers', description: 'List files that import a given file (project-relative or absolute path).', inputSchema: { type: 'object', properties: { file: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['file'] }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const target = path.isAbsolute(String(a.file)) ? path.resolve(String(a.file)) : path.resolve(base, String(a.file));
      if (!inside(target, roots)) return errResult('file outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 50, 200);
      const impExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']);
      const files = walkFiles(base, 20000).filter((f) => impExts.has(path.extname(f).toLowerCase()));
      const fileSet = new Set(files);
      const out = [];
      for (const f of files) {
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const specs = new Set();
        for (const re of [/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g, /require\(\s*['"]([^'"]+)['"]\s*\)/g]) {
          let m; while ((m = re.exec(data))) specs.add(m[1]);
        }
        for (const spec of specs) {
          if (!spec.startsWith('.')) continue;
          const dir = path.dirname(f);
          const cands = [path.resolve(dir, spec)];
          for (const ext of ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']) cands.push(path.resolve(dir, spec + ext));
          for (const ext of ['.js', '.ts', '.dart']) cands.push(path.resolve(dir, spec, 'index' + ext));
          const hit = cands.find((c) => fileSet.has(c));
          if (hit === target) {
            out.push(path.relative(base, f).replace(/\\/g, '/') + " imports '" + spec + "'");
            if (out.length >= max) return text(out.join('\n'));
          }
        }
      }
      return text(out.length ? out.join('\n') : 'no importers found');
    } },
    { name: 'find_empty_files', description: 'Find empty or whitespace-only files under a root.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 1000);
      const out = [];
      for (const f of walkFiles(base, 20000)) {
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 64 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        if (data.includes('\u0000')) continue;
        if (!data.trim()) { out.push(path.relative(base, f).replace(/\\/g, '/')); if (out.length >= max) break; }
      }
      return text(out.length ? out.join('\n') : 'no empty files found');
    } },
    { name: 'find_dead_code', description: 'Heuristic dead-code finder: non-exported top-level declarations referenced nowhere else in the project.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxResults: { type: 'number' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const max = Math.min(Number(a.maxResults) || 100, 500);
      const jsExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
      const files = walkFiles(base, 20000).filter((f) => jsExts.has(path.extname(f).toLowerCase()));
      const contents = [];
      for (const f of files) { try { const st = fs.statSync(f); if (st.size > 1024 * 1024) continue; contents.push({ file: f, data: fs.readFileSync(f, 'utf8') }); } catch (_) { /* skip */ } }
      const skipNames = new Set(['main', 'default', 'handler', 'app', 'server', 'config', 'routes']);
      const candidates = [];
      const declRe = /^(\s*)(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)|^(\s*)(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/;
      for (const { file, data } of contents) {
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i];
          if (/^\s*export\s/.test(l)) continue;
          const m = l.match(declRe);
          if (!m) continue;
          const name = m[2] || m[4];
          if (!name || name.startsWith('_') || skipNames.has(name)) continue;
          candidates.push({ file, line: i + 1, name });
        }
      }
      const out = [];
      const candidateNames = new Set(candidates.map((c) => c.name));
      const counts = new Map();
      const tokenRe = /[A-Za-z_$][\w$]*/g;
      for (const { data } of contents) {
        tokenRe.lastIndex = 0;
        let mm;
        while ((mm = tokenRe.exec(data)) !== null) {
          const tok = mm[0];
          if (candidateNames.has(tok)) counts.set(tok, (counts.get(tok) || 0) + 1);
        }
      }
      for (const c of candidates) {
        if ((counts.get(c.name) || 0) <= 1) {
          out.push(path.relative(base, c.file).replace(/\\/g, '/') + ':' + c.line + ': dead code candidate ' + c.name);
          if (out.length >= max) break;
        }
      }
      return text(out.length ? out.join('\n') : 'no dead code candidates detected');
    } },
    { name: 'quality_checks', description: 'Aggregate quick quality summary (todos, magic numbers, secrets, commented code, empty files).', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const files = walkFiles(base, 20000).filter((f) => codeExts.has(path.extname(f).toLowerCase()));
      const summary = { path: base, filesScanned: files.length, todos: 0, magicNumbers: 0, secrets: 0, commentedCode: 0, emptyFiles: 0 };
      const secretRe = /\b(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)\b\s*[:=]\s*['"][^'"]{4,}['"]||(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})/i;
      const magicRe = /\b\d{2,}\b/;
      for (const f of files) {
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        if (!data.trim()) { summary.emptyFiles += 1; continue; }
        if (/\u0000/.test(data)) continue;
        const lines = data.split(/\r?\n/);
        for (const l of lines) {
          if (/\b(TODO|FIXME|HACK|XXX)\b/.test(l)) summary.todos += 1;
          if (secretRe.test(l)) summary.secrets += 1;
          if (/^\s*(\/\/|#|\*)/.test(l) && /[=;{}]|\(\)/.test(l) && !/\b(TODO|FIXME|NOTE|eslint|dart:)\b/i.test(l)) summary.commentedCode += 1;
          if (magicRe.test(l.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '""').replace(/#[0-9a-fA-F]{3,8}\b/g, '')) && !/\bhttps?:\/\/|^\s*(\/\/|#|\*)/.test(l)) summary.magicNumbers += 1;
        }
      }
      return text(JSON.stringify(summary, null, 2));
    } },
    { name: 'inspect_file', description: 'Single-file inspection: size, lines, classes, functions, exports, imports and TODOs.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }, handler: async (a) => {
      const p = path.resolve(String(a.path || ''));
      if (!inside(p, roots)) return errResult('path outside allowed roots');
      let st; try { st = fs.statSync(p); } catch (e) { return errResult('stat failed: ' + e.message); }
      if (!st.isFile()) return errResult('not a file');
      if (st.size > 2 * 1024 * 1024) return errResult('file too large');
      let data; try { data = fs.readFileSync(p, 'utf8'); } catch (e) { return errResult('read failed: ' + e.message); }
      const lines = data.split(/\r?\n/);
      const info = { path: p, bytes: st.size, lines: data.length ? lines.length - (data.endsWith('\n') ? 1 : 0) : 0, classes: [], functions: [], exports: [], imports: [], todos: [] };
      const classRe = /^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/;
      const fnRe = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^\s*def\s+([A-Za-z_]\w*)\s*\(/;
      const expRe = /^\s*export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)|^\s*export\s*\{([^}]+)\}/;
      const impRe = /^\s*(?:import\s+(?:.+?\s+from\s+)?|from\s+\S+\s+import\s+)['"]([^'"]+)['"]|^\s*import\s+(?:.+?\s+from\s+)['"]([^'"]+)['"]/;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        let m = l.match(classRe); if (m) info.classes.push({ name: m[1], line: i + 1 });
        if ((m = l.match(fnRe))) info.functions.push({ name: m[1] || m[2], line: i + 1 });
        if ((m = l.match(expRe))) {
          if (m[1]) info.exports.push(m[1]);
          else if (m[2]) for (const part of m[2].split(',')) { const n = part.trim().split(/\s+as\s+/i); const nm = (n[1] || n[0] || '').trim(); if (/^[A-Za-z_$][\w$]*$/.test(nm)) info.exports.push(nm); }
        }
        m = l.match(impRe); if (m) info.imports.push({ spec: m[1] || m[2], line: i + 1 });
        if (/\b(TODO|FIXME|HACK|XXX)\b/.test(l)) info.todos.push({ line: i + 1, text: l.trim().slice(0, 160) });
      }
      return text(JSON.stringify(info, null, 2));
    } },
    { name: 'deps_graph', description: 'Return the relative-import dependency graph (nodes + edges) for a root.', inputSchema: { type: 'object', properties: { path: { type: 'string' } } }, handler: async (a) => {
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const impExts = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']);
      const files = walkFiles(base, 20000).filter((f) => impExts.has(path.extname(f).toLowerCase()));
      const fileSet = new Set(files);
      const nodes = []; const edges = {};
      for (const f of files) {
        const rel = path.relative(base, f).replace(/\\/g, '/');
        nodes.push(rel); edges[rel] = [];
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const specs = new Set();
        for (const re of [/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g, /require\(\s*['"]([^'"]+)['"]\s*\)/g]) { let m; while ((m = re.exec(data))) specs.add(m[1]); }
        for (const spec of specs) {
          if (!spec.startsWith('.')) continue;
          const dir = path.dirname(f);
          const cands = [path.resolve(dir, spec)];
          for (const ext of ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart']) cands.push(path.resolve(dir, spec + ext));
          for (const ext of ['.js', '.ts', '.dart']) cands.push(path.resolve(dir, spec, 'index' + ext));
          const hit = cands.find((c) => fileSet.has(c));
          if (hit) edges[rel].push(path.relative(base, hit).replace(/\\/g, '/'));
        }
        edges[rel] = [...new Set(edges[rel])];
      }
      return text(JSON.stringify({ nodes, edges }, null, 2));
    } },
    { name: 'type_hierarchy', description: 'Class hierarchy around a name: who it extends and who extends it (heuristic regex).', inputSchema: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' } }, required: ['name'] }, handler: async (a) => {
      const name = String(a.name || '').trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(name)) return errResult('name must be an identifier');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const extendsRe = new RegExp('class\\s+([A-Za-z_$][\\w$]*)(?:\\s+extends\\s+([A-Za-z_$][\\w$]*))?');
      const out = { name, extends: [], extendedBy: [] };
      for (const f of walkFiles(base, 20000)) {
        if (!codeExts.has(path.extname(f).toLowerCase())) continue;
        let st; try { st = fs.statSync(f); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const m = lines[i].match(extendsRe);
          if (!m) continue;
          const rel = path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1);
          if (m[1] === name && m[2]) out.extends.push({ base: m[2], where: rel });
          if (m[2] === name) out.extendedBy.push({ child: m[1], where: rel });
        }
      }
      return text(JSON.stringify(out, null, 2));
    } },
    { name: 'git_history', description: 'Recent git commits (optionally for one path) via git log.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'number' } } }, handler: async (a) => {
      const limit = Math.min(Math.max(Number(a && a.limit) || 10, 1), 100);
      const args = ['log', '--no-color', '--oneline', '-n', String(limit)];
      if (a && a.path) args.push('--', String(a.path));
      const r = await runCmd('git', args, { cwd: ctx.projectDir || roots[0], timeoutMs: 15000 });
      return r.ok ? text(cap(r.stdout || '(no commits)')) : errResult(r.stderr || 'git log failed');
    } },
    { name: 'rename_symbol_preview', description: 'Preview a precise word-boundary rename across code files without writing. Skips comments and string literals by default (set includeComments/includeStrings to include them).', inputSchema: { type: 'object', properties: { oldName: { type: 'string' }, newName: { type: 'string' }, path: { type: 'string' }, includeComments: { type: 'boolean' }, includeStrings: { type: 'boolean' } }, required: ['oldName', 'newName'] }, handler: async (a) => {
      const oldName = String(a.oldName || ''), newName = String(a.newName || '');
      if (!/^[A-Za-z_$][\w$]*$/.test(oldName) || !/^[A-Za-z_$][\w$]*$/.test(newName)) return errResult('oldName and newName must be identifiers');
      if (oldName === newName) return errResult('oldName and newName are identical');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const re = new RegExp('\\b' + oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
      const includeComments = a.includeComments === true, includeStrings = a.includeStrings === true;
      const occurrences = []; const preview = [];
      let baseIsFile = false; try { baseIsFile = fs.statSync(base).isFile(); } catch (_) { return errResult('path not found: ' + base); }
      const targets = baseIsFile ? [base] : walkFiles(base, 20000);
      for (const f of targets) {
        const ext = path.extname(f).toLowerCase();
        if (!codeExts.has(ext)) continue;
        let st; try { st = fs.lstatSync(f); } catch (_) { continue; }
        if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const masked = maskNonCodeText(data, ext, { includeComments, includeStrings });
        const lines = data.split(/\r?\n/);
        const mlines = masked.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          re.lastIndex = 0;
          if (re.test(mlines[i] || '')) {
            occurrences.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1));
            if (preview.length < 30) {
              const rep = replaceIdentifiersInText(lines[i], mlines[i] || '', re, newName);
              preview.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + rep.text.trim().slice(0, 160));
            }
          }
        }
      }
      return text(JSON.stringify({ oldName, newName, includeComments, includeStrings, total: occurrences.length, occurrences: occurrences.slice(0, 200), preview }, null, 2));
    } },
    { name: 'rename_symbol', description: 'Rename an identifier across code files with comment/string-aware precision and transactional rollback on write failure (dryRun defaults true; dryRun:false requires adapters.code-tools.allowWrite=true).', inputSchema: { type: 'object', properties: { oldName: { type: 'string' }, newName: { type: 'string' }, path: { type: 'string' }, dryRun: { type: 'boolean' }, includeComments: { type: 'boolean' }, includeStrings: { type: 'boolean' } }, required: ['oldName', 'newName'] }, handler: async (a) => {
      const oldName = String(a.oldName || ''), newName = String(a.newName || '');
      if (!/^[A-Za-z_$][\w$]*$/.test(oldName) || !/^[A-Za-z_$][\w$]*$/.test(newName)) return errResult('oldName and newName must be identifiers');
      if (oldName === newName) return errResult('oldName and newName are identical');
      const base = path.resolve(String(a.path || roots[0]));
      if (!inside(base, roots)) return errResult('path outside allowed roots');
      const dryRun = a.dryRun !== false;
      if (!dryRun && !(cfg && cfg.allowWrite === true)) return errResult('rename_symbol writes are disabled; set adapters.code-tools.allowWrite=true and pass dryRun:false');
      const includeComments = a.includeComments === true, includeStrings = a.includeStrings === true;
      const re = new RegExp('\\b' + oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
      let baseIsFile = false; try { baseIsFile = fs.statSync(base).isFile(); } catch (_) { return errResult('path not found: ' + base); }
      const targets = baseIsFile ? [base] : walkFiles(base, 20000);
      const changes = []; const changed = []; let total = 0;
      for (const f of targets) {
        const ext = path.extname(f).toLowerCase();
        if (!codeExts.has(ext)) continue;
        let st; try { st = fs.lstatSync(f); } catch (_) { continue; }
        if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > 1024 * 1024) continue;
        let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
        const masked = maskNonCodeText(data, ext, { includeComments, includeStrings });
        const rep = replaceIdentifiersInText(data, masked, re, newName);
        if (!rep.count) continue;
        total += rep.count;
        changed.push(path.relative(base, f).replace(/\\/g, '/'));
        changes.push({ file: f, before: data, after: rep.text });
      }
      const written = [];
      if (!dryRun) {
        try {
          for (const ch of changes) {
            safeWriteText(ch.file, ch.after, roots);
            written.push(ch);
          }
        } catch (e) {
          for (const ch of written.reverse()) {
            try { safeWriteText(ch.file, ch.before, roots); } catch (_) { /* best-effort rollback */ }
          }
          return errResult((e && e.message ? e.message : String(e)) + ' (rollback attempted for ' + written.length + ' file(s))');
        }
      }
      return text(JSON.stringify({ oldName, newName, dryRun, includeComments, includeStrings, replacements: total, changedFiles: changed, rolledBack: false }, null, 2));
    } },
    { name: 'move_file', description: 'Move/rename a file inside allowed roots (requires adapters.code-tools.allowWrite=true).', inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['from', 'to'] }, handler: async (a) => {
      if (!(cfg && cfg.allowWrite === true)) return errResult('move_file is disabled; set adapters.code-tools.allowWrite=true');
      const baseRoot = roots[0];
      const from = path.resolve(baseRoot, String(a.from || '')), to = path.resolve(baseRoot, String(a.to || ''));
      if (!inside(from, roots) || !inside(to, roots)) return errResult('paths must be inside allowed roots');
      if (from.toLowerCase() === to.toLowerCase()) return errResult('source and destination are the same path');
      let srcLst; try { srcLst = fs.lstatSync(from); } catch (_) { srcLst = null; }
      if (!srcLst) return errResult('source not found: ' + from);
      if (!srcLst.isSymbolicLink() && srcLst.isFile() && srcLst.nlink > 1) return errResult('refusing to move a hardlinked file: ' + from);
      for (const root of roots) { if (isUnder(root, to)) return errResult('refusing to overwrite a path that contains an allowed root: ' + to); }
      if (isUnder(to, from)) return errResult('cannot move a path into itself: ' + to);
      let dstLst = null; try { dstLst = fs.lstatSync(to); } catch (_) { dstLst = null; }
      if (dstLst && a.overwrite !== true) return errResult('destination exists (pass overwrite:true to replace): ' + to);
      if (dstLst) {
        if (dstLst.isDirectory()) return errResult('refusing to overwrite a directory: ' + to);
        if (dstLst.isSymbolicLink() || (dstLst.isFile() && dstLst.nlink > 1)) return errResult('refusing to overwrite a symlinked or hardlinked destination: ' + to);
      }
      try { fs.mkdirSync(path.dirname(to), { recursive: true }); } catch (e) { return errResult('cannot create destination directory: ' + e.message); }
      if (!inside(path.dirname(to), roots)) return errResult('destination parent outside allowed roots: ' + to);
      try { fs.renameSync(from, to); }
      catch (e) {
        const code = e && e.code;
        if (dstLst && (code === 'EPERM' || code === 'EEXIST' || code === 'EACCES')) {
          try { fs.unlinkSync(to); } catch (e2) { return errResult('cannot replace destination: ' + e2.message); }
          try { fs.renameSync(from, to); } catch (e2) { return errResult('move failed: ' + e2.message); }
        } else if (code === 'EXDEV' && srcLst.isFile()) {
          try { const data = fs.readFileSync(from); safeWriteText(to, data, roots); fs.unlinkSync(from); }
          catch (e2) { return errResult('move failed (cross-device copy): ' + (e2 && e2.message ? e2.message : String(e2))); }
        } else return errResult('move failed: ' + (e && e.message ? e.message : String(e)));
      }
      return text('moved ' + path.relative(baseRoot, from).replace(/\\/g, '/') + ' -> ' + path.relative(baseRoot, to).replace(/\\/g, '/'));
    } },
  ];
  // Compatibility aliases for common symbol-intelligence tool names.
  const outlineBase = tools.find((t) => t.name === 'file_outline');
  const findSymBase = tools.find((t) => t.name === 'find_symbol');
  const refsBase = tools.find((t) => t.name === 'find_references');
  if (outlineBase && findSymBase && refsBase) {
    tools.push(
      { name: 'get_symbols_overview', description: 'Overview of symbols in a file (compatibility name for file_outline).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, relative_path: { type: 'string' } }, additionalProperties: true }, handler: async (a) => {
        const raw = (a && (a.path || a.relative_path)) || '';
        // relative_path is relative to the active project, not the MCP process cwd.
        const resolved = raw && !path.isAbsolute(raw) ? path.resolve(ctx.projectDir || roots[0] || process.cwd(), raw) : raw;
        return outlineBase.handler({ ...(a || {}), path: resolved });
      } },
      { name: 'find_declaration', description: 'Find declarations of a symbol (compatibility name for find_symbol).', inputSchema: { type: 'object', properties: { name: { type: 'string' }, name_path: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, additionalProperties: true }, handler: async (a) => {
        const nm = (a && (a.name || a.name_path)) ? String(a.name || a.name_path).split('/').pop() : '';
        return findSymBase.handler({ ...(a || {}), name: nm });
      } },
      { name: 'find_referencing_symbols', description: 'Find references to a symbol (compatibility name for find_references).', inputSchema: { type: 'object', properties: { name: { type: 'string' }, name_path: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, additionalProperties: true }, handler: async (a) => {
        const nm = (a && (a.name || a.name_path)) ? String(a.name || a.name_path).split('/').pop() : '';
        return refsBase.handler({ ...(a || {}), name: nm });
      } },
    );
  }
  // Own master inspection/debug tools (clean-room; no external IDE dependency).
  const qualityBase = tools.find((t) => t.name === 'quality_checks');
  tools.push(
    {
      name: 'list_inspections',
      description: 'List built-in static inspection checks available in Marina own code-tools (clean-room; no IDE required).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => text(JSON.stringify({
        ok: true, backend: 'own-static-inspections',
        checks: [
          { id: 'todos', label: 'TODO / FIXME / HACK / XXX markers' },
          { id: 'secrets', label: 'Hardcoded secrets/tokens (masked)' },
          { id: 'magic-numbers', label: 'Magic numbers outside strings/hex/URLs' },
          { id: 'commented-code', label: 'Commented-out code blocks' },
          { id: 'empty-files', label: 'Empty source files' },
          { id: 'unused-exports', label: 'Unused exports' },
          { id: 'unused-imports', label: 'Unused imports' },
          { id: 'circular-imports', label: 'Circular import cycles' },
          { id: 'hardcoded-paths', label: 'Hardcoded absolute paths' },
          { id: 'naming', label: 'Naming convention deviations' },
          { id: 'function-length', label: 'Long functions' },
          { id: 'duplicate-strings', label: 'Duplicate string literals' },
          { id: 'dead-code', label: 'Dead code candidates' },
        ],
      }, null, 2)) },
    {
      name: 'run_inspections',
      description: 'Run built-in own static inspections over a path and return an aggregate summary (todos, secrets, magic numbers, commented code, empty files).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        if (!qualityBase) return errResult('quality checks unavailable');
        return qualityBase.handler(a || {});
      },
    },
    {
      name: 'debug_symbol',
      description: 'Own debug helper: locate symbol definitions in a file/project and return nearby static diagnostics plus suggested checks (no DAP/IDE required).',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' }, radiusLines: { type: 'number' } }, required: ['name'] },
      handler: async (a) => {
        const name = String((a && a.name) || '').trim();
        if (!name) return errResult('name is required');
        const base = path.resolve(String((a && a.path) || roots[0]));
        if (!inside(base, roots)) return errResult('path outside allowed roots');
        if (!fs.existsSync(base)) return errResult('path not found: ' + base);
        let files = [];
        try { files = fs.statSync(base).isFile() ? [base] : walkFiles(base, 4000).filter((f) => codeExts.has(path.extname(f).toLowerCase())); } catch (e) { return errResult('scan failed: ' + e.message); }
        const { extractSymbols } = require('./semantic');
        const { scanContent } = require('./bugHunter');
        const radius = Math.min(Math.max(Number(a && a.radiusLines) || 40, 5), 500);
        const matches = [];
        for (const f of files) {
          let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
          const lines = data.split(/\r?\n/);
          const syms = extractSymbols(lines).filter((s) => s.name.toLowerCase() === name.toLowerCase());
          if (!syms.length) continue;
          const rel = path.relative(roots[0], f).replace(/\\/g, '/');
          const diags = scanContent(rel, data);
          for (const sym of syms) {
            const near = diags.filter((d) => Math.abs(d.line - sym.line) <= radius).slice(0, 20);
            matches.push({ name: sym.name, kind: sym.kind, path: f, relativePath: rel, line: sym.line, snippet: lines.slice(Math.max(0, sym.line - 2), Math.min(lines.length, sym.line + 2)).join('\n').slice(0, 600), diagnostics: near });
            if (matches.length >= 10) break;
          }
          if (matches.length >= 10) break;
        }
        if (!matches.length) return errResult('symbol not found: ' + name);
        return text(JSON.stringify({ ok: true, backend: 'own-static-debug', name, count: matches.length, matches, suggestions: ['run_inspections', 'find_referencing_symbols', 'get_diagnostics_for_file'] }, null, 2));
      },
    },
  );
    function prompts() {
    return [{ name: "static_checks", description: "Run static inspections: TODOs, secrets, commented code, unused exports, cycles, sizes, routes", arguments: [{ name: "path", description: "Optional file/folder to check (default: project)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "static_checks") return null;
    const a0 = promptArg(args && args.path);
    const text = "Run static code checks using Marina code-tools" + (a0 ? " " + a0 : " on the whole project") + ":\n\n1. code_tools_run_inspections (or the specific find_* checks).\n2. code_tools_list_inspections first if unsure what runs.\nReport findings grouped by check with file paths; secrets must stay masked. Fix nothing unless asked.";
    return { description: "Run static inspections: TODOs, secrets, commented code, unused exports, cycles, sizes, routes", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'code-tools', tools, prompts, getPrompt };
}

module.exports = {
  createPowershellAdapter, flutterExe, dartExe, createFlutterAdapter, isReadOnlySql, createDbQueryAdapter,
  createContextStatsAdapter, createFileToolsAdapter, createCodeToolsAdapter, wildcardToRegex, runCmd, buildPsqlArgs, findPsql,
};
