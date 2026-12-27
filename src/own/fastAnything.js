'use strict';
/**
 * Fast Anything — standalone Marina own adapter (MIT, clean-room).
 *
 * This adapter is completely self-contained. It does not shell out to an
 * external `fast-anything` executable and does not require any npm/global
 * install. All inspection, profiling, sizing, planning, reporting and session
 * bookkeeping run inside Marina with Node.js built-ins.
 *
 * Workload profiling only spawns the user-supplied workload command/file
 * (for example `args: ["node", "bench.mjs"]`), never an external helper CLI.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { spawn, spawnSync } = require('node:child_process');
const { getHome } = require('../config');
const { writeFileAtomicSync } = require('../atomicWrite');
const { text, errResult } = require('./filesystem');

const ENGINE = 'fast-anything-own';
const VERSION = '1.0.0';
const MAX_OUTPUT = 60000;
const MAX_WALK_FILES = 5000;
const MAX_SESSIONS = 30;
const STORE_SCHEMA = 'marina.fast-anything.sessions/v1';
const SESSION_FILE = 'sessions.json';

const WORKLOAD_FOCUS_COMMANDS = new Set(['scan', 'check', 'resources', 'leaks', 'guard', 'investigate', 'pr', 'demo', 'prepare', 'verify', 'optimize', 'go', 'apply', 'undo']);
const RUN_COMMANDS = new Set(['doctor', 'version', '--version', 'help', '--help', 'inspect', 'context', 'status', 'history', 'diff', 'plan', 'report', 'studio', 'size', 'init', 'mcp', ...WORKLOAD_FOCUS_COMMANDS]);

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.hg', '.svn', '.kilo', '.serena', '.code-review-graph', '.playwright-mcp',
  '.marina', '.audit', '.dart_tool', '.idea', '.next', '.nuxt', '.svelte-kit', '.turbo', '.venv',
  '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox', '.gradle', '.terraform',
  '.yarn', '.pnpm-store', 'coverage',
]);
const INSPECT_SKIP_DIRS = new Set([...SKIP_DIRS, 'build', 'dist', 'out', 'vendor', 'target']);

function cap(s, n = MAX_OUTPUT) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }
function asStr(v) { return v == null ? '' : String(v); }
function asBool(v, d = false) { return typeof v === 'boolean' ? v : d; }
function asInt(v, d) { const n = Number(v); return Number.isFinite(n) ? Math.floor(n) : d; }
function asStrArray(v) {
  if (Array.isArray(v)) return v.map((x) => asStr(x)).filter((x) => x.length > 0);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
}
function round2(n) { return Math.round(Number(n || 0) * 100) / 100; }
function nowIso() { return new Date().toISOString(); }
function jsonOut(obj, compact) { return text(JSON.stringify(obj, null, compact ? 0 : 2)); }

function parseDurationMs(value, fallback) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(100, Math.floor(value));
  const s = asStr(value).trim().toLowerCase();
  if (!s) return fallback;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(ms|s|sec|m|min)?$/);
  if (!m) return fallback;
  const n = Number(m[1]);
  const unit = m[2] || 'ms';
  if (unit === 'ms') return Math.max(100, Math.floor(n));
  if (unit === 'm' || unit === 'min') return Math.max(100, Math.floor(n * 60000));
  return Math.max(100, Math.floor(n * 1000));
}

function parseBytes(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  const s = asStr(value).trim().toLowerCase();
  if (!s) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(b|kb|mb|gb|tb|kib|mib|gib)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2] || 'b';
  const mult = { b: 1, kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3, tb: 1024 ** 4, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3 }[unit] || 1;
  return Math.max(0, Math.floor(n * mult));
}

function fmtBytes(n) {
  n = Number(n || 0);
  if (!Number.isFinite(n) || n < 1024) return n + ' B';
  if (n < 1024 ** 2) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 ** 2).toFixed(2) + ' MB';
  return (n / 1024 ** 3).toFixed(2) + ' GB';
}

function roundMs(n) { return Math.round(Number(n || 0) * 100) / 100; }

function resolveCwd(input, defaultCwd) {
  const raw = asStr(input && (input.cwd || input.projectDir || input.workspace)).trim() || asStr(defaultCwd).trim() || process.cwd();
  const abs = path.resolve(raw);
  try {
    if (!fs.existsSync(abs)) return { error: 'working directory not found: ' + abs };
    if (!fs.statSync(abs).isDirectory()) return { error: 'working directory is not a folder: ' + abs };
  } catch (e) { return { error: 'cannot access working directory ' + abs + ': ' + (e && e.message ? e.message : String(e)) }; }
  return { cwd: abs };
}

function walkFiles(root, opts = {}) {
  const maxFiles = Math.max(1, asInt(opts.maxFiles, MAX_WALK_FILES));
  const skip = opts.skip || SKIP_DIRS;
  const out = [];
  const stack = [{ dir: root, rel: '', depth: 0 }];
  while (stack.length && out.length < maxFiles) {
    const cur = stack.pop();
    if (cur.depth > 12) continue;
    let entries;
    try { entries = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch (_) { continue; }
    entries.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    for (const ent of entries) {
      if (out.length >= maxFiles) break;
      const name = String(ent.name);
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(cur.dir, name);
      const rel = cur.rel ? cur.rel + '/' + name : name;
      if (ent.isDirectory()) {
        if (skip.has(name)) continue;
        stack.push({ dir: abs, rel, depth: cur.depth + 1 });
        continue;
      }
      if (!ent.isFile()) continue;
      let st;
      try { st = fs.lstatSync(abs); } catch (_) { continue; }
      if (!st.isFile() || st.isSymbolicLink()) continue;
      out.push({ abs, rel, size: st.size });
    }
  }
  return out;
}

function extOf(file) { return path.extname(file).toLowerCase() || '(none)'; }

function readPackageJson(cwd) {
  const file = path.join(cwd, 'package.json');
  try {
    if (!fs.existsSync(file)) return { exists: false, file: null, data: null };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { exists: true, file, data: null, error: 'package.json is not a JSON object' };
    return { exists: true, file, data: parsed };
  } catch (e) {
    return { exists: fs.existsSync(file), file, data: null, error: e && e.message ? e.message : String(e) };
  }
}

function detectWorkloadFiles(cwd, files) {
  const re = /(^|\/)(bench|benchmarks?|perf|profile|profiling|stress|loadtest|load-test)([-_.\/]|$)|\.(bench|benchmark)\.(js|mjs|cjs|ts|tsx|py)$/i;
  return (files || []).filter((f) => re.test(f.rel)).slice(0, 60).map((f) => ({
    path: f.rel,
    bytes: f.size,
    suggestedArgs: /\.(js|mjs|cjs)$/i.test(f.rel) ? ['node', f.rel] : (/\.(ts|tsx)$/i.test(f.rel) ? ['npx', 'tsx', f.rel] : [f.rel]),
  }));
}

function projectContext(cwd) {
  const pkg = readPackageJson(cwd);
  const scriptsObj = pkg.data && pkg.data.scripts && typeof pkg.data.scripts === 'object' && !Array.isArray(pkg.data.scripts) ? pkg.data.scripts : {};
  const scripts = Object.keys(scriptsObj).sort().map((name) => ({ name, command: String(scriptsObj[name] == null ? '' : scriptsObj[name]).slice(0, 300) }));
  const files = walkFiles(cwd, { maxFiles: 2600, skip: INSPECT_SKIP_DIRS });
  const workloads = detectWorkloadFiles(cwd, files);
  const byExtension = {};
  let totalBytes = 0;
  for (const f of files) { totalBytes += f.size; const e = extOf(f.rel); byExtension[e] = (byExtension[e] || 0) + f.size; }
  const topExtensions = Object.entries(byExtension).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([ext, bytes]) => ({ ext, bytes, human: fmtBytes(bytes) }));
  const workspaces = [];
  if (pkg.data && Array.isArray(pkg.data.workspaces)) {
    for (const pat of pkg.data.workspaces.slice(0, 40)) {
      const base = String(pat).replace(/\/\*+$/, '');
      if (!base || base.includes('*')) continue;
      const fp = path.join(cwd, base, 'package.json');
      try {
        if (fs.existsSync(fp)) {
          const w = JSON.parse(fs.readFileSync(fp, 'utf8'));
          workspaces.push({ name: w.name || null, version: w.version || null, path: base.split('\\').join('/'), scripts: w.scripts && typeof w.scripts === 'object' ? Object.keys(w.scripts) : [] });
        }
      } catch (_) { /* ignore bad workspace manifest */ }
    }
  }
  if (pkg.data && pkg.data.workspaces && typeof pkg.data.workspaces === 'object' && !Array.isArray(pkg.data.workspaces)) {
    for (const pat of (Array.isArray(pkg.data.workspaces.packages) ? pkg.data.workspaces.packages : []).slice(0, 40)) {
      const base = String(pat).replace(/\/\*+$/, '');
      if (!base || base.includes('*')) continue;
      const fp = path.join(cwd, base, 'package.json');
      try {
        if (fs.existsSync(fp)) {
          const w = JSON.parse(fs.readFileSync(fp, 'utf8'));
          workspaces.push({ name: w.name || null, version: w.version || null, path: base.split('\\').join('/'), scripts: w.scripts && typeof w.scripts === 'object' ? Object.keys(w.scripts) : [] });
        }
      } catch (_) { /* ignore */ }
    }
  }
  return {
    cwd,
    packageJson: pkg.exists ? {
      exists: true,
      name: pkg.data && pkg.data.name || null,
      version: pkg.data && pkg.data.version || null,
      type: pkg.data && pkg.data.type || null,
      main: pkg.data && pkg.data.main || null,
      packageManager: pkg.data && pkg.data.packageManager || null,
      ...(pkg.error ? { error: pkg.error } : {}),
    } : { exists: false },
    scripts,
    workspaces: workspaces.slice(0, 30),
    workloads,
    files: {
      scanned: files.length,
      truncated: files.length >= 2600,
      bytes: totalBytes,
      bytesHuman: fmtBytes(totalBytes),
      byExtension: topExtensions,
    },
  };
}

function summarizeRun(run) {
  return {
    ok: !!run.ok,
    exitCode: run.exitCode == null ? null : run.exitCode,
    signal: run.signal || null,
    timedOut: !!run.timedOut,
    spawnError: run.spawnError || null,
    durationMs: roundMs(run.durationMs),
    stdoutBytes: run.stdoutBytes || 0,
    stderrBytes: run.stderrBytes || 0,
    cpuUserMs: roundMs(run.cpu && run.cpu.userMs),
    cpuSystemMs: roundMs(run.cpu && run.cpu.systemMs),
    rssBeforeBytes: run.memory && run.memory.rssBefore || null,
    rssAfterBytes: run.memory && run.memory.rssAfter || null,
    rssDeltaBytes: run.memory && run.memory.rssDelta || 0,
    heapUsedBeforeBytes: run.memory && run.memory.heapUsedBefore || null,
    heapUsedAfterBytes: run.memory && run.memory.heapUsedAfter || null,
    heapUsedDeltaBytes: run.memory && run.memory.heapUsedDelta || 0,
    stdoutPreview: cap(run.stdout || '', 2000),
    stderrPreview: cap(run.stderr || '', 2000),
  };
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * p;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  return sorted[base];
}

function summarizeRuns(runs) {
  const durations = runs.map((r) => r.durationMs).sort((a, b) => a - b);
  const sum = durations.reduce((a, b) => a + b, 0);
  const okRuns = runs.filter((r) => r.ok).length;
  return {
    runs: runs.length,
    ok: okRuns === runs.length && !runs.some((r) => r.timedOut || r.spawnError),
    successes: okRuns,
    failures: runs.length - okRuns,
    timedOut: runs.filter((r) => r.timedOut).length,
    durationMs: {
      min: roundMs(durations.length ? durations[0] : 0),
      max: roundMs(durations.length ? durations[durations.length - 1] : 0),
      avg: roundMs(runs.length ? sum / runs.length : 0),
      p50: roundMs(percentile(durations, 0.5)),
      p95: roundMs(percentile(durations, 0.95)),
      total: roundMs(sum),
    },
    stdoutBytes: runs.reduce((a, r) => a + (r.stdoutBytes || 0), 0),
    stderrBytes: runs.reduce((a, r) => a + (r.stderrBytes || 0), 0),
    cpuUserMs: roundMs(runs.reduce((a, r) => a + (r.cpu && r.cpu.userMs || 0), 0)),
    cpuSystemMs: roundMs(runs.reduce((a, r) => a + (r.cpu && r.cpu.systemMs || 0), 0)),
  };
}

function resolveWorkload(cwd, input) {
  const rawArgs = asStrArray(input && input.args);
  if (rawArgs.length) {
    const command = rawArgs[0];
    if (!command || command.includes('\0')) return { error: 'invalid workload command' };
    return { kind: 'argv', command, args: rawArgs.slice(1), display: rawArgs.map((x) => /\s/.test(x) ? JSON.stringify(x) : x).join(' '), rawArgs };
  }
  let script = asStr(input && input.script).trim();
  if (!script) {
    const ws = asStr(input && input.workspace).trim();
    if (ws) {
      const cand = path.resolve(cwd, ws);
      try { if (fs.existsSync(cand) && fs.statSync(cand).isFile()) script = ws; } catch (_) { /* ignore */ }
    }
  }
  if (!script) return null;
  const pkg = readPackageJson(cwd);
  const scriptsObj = pkg.data && pkg.data.scripts && typeof pkg.data.scripts === 'object' && !Array.isArray(pkg.data.scripts) ? pkg.data.scripts : null;
  const looksLikePath = /[\\/]/.test(script) || /\.(js|mjs|cjs|ts|py|sh|ps1|rb|go)$/i.test(script);
  if (scriptsObj && Object.prototype.hasOwnProperty.call(scriptsObj, script) && !looksLikePath) {
    if (!/^[A-Za-z0-9:_-]+$/.test(script)) return { error: 'invalid package script name: ' + script };
    return { kind: 'package-script', command: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', script, '--silent'], display: 'npm run ' + script, script };
  }
  const abs = path.resolve(cwd, script);
  let st = null;
  try { st = fs.existsSync(abs) ? fs.statSync(abs) : null; } catch (_) { st = null; }
  if (st && st.isFile()) {
    if (/\.(js|mjs|cjs)$/i.test(abs)) return { kind: 'file', command: process.execPath, args: [abs], display: 'node ' + script, file: script };
    return { kind: 'file', command: abs, args: [], display: script, file: script };
  }
  return { error: 'workload not found: "' + script + '" is not a package.json script or existing file under ' + cwd };
}

function measureCommand(command, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const ru0 = typeof process.resourceUsage === 'function' ? process.resourceUsage() : null;
    const mem0 = process.memoryUsage();
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let done = false;
    let child = null;
    let timer = null;
    let fallbackTimer = null;

    function finish(exitCode, signal, spawnError) {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      const ru1 = typeof process.resourceUsage === 'function' ? process.resourceUsage() : null;
      const mem1 = process.memoryUsage();
      const cpuUserUs = ru1 && ru0 ? Number(ru1.userCPUTime || 0) - Number(ru0.userCPUTime || 0) : 0;
      const cpuSystemUs = ru1 && ru0 ? Number(ru1.systemCPUTime || 0) - Number(ru0.systemCPUTime || 0) : 0;
      resolve({
        ok: !spawnError && !timedOut && exitCode === 0,
        exitCode: exitCode == null ? null : exitCode,
        signal: signal || null,
        timedOut,
        spawnError: spawnError || null,
        durationMs: roundMs(durationMs),
        stdout: cap(stdout, MAX_OUTPUT),
        stderr: cap(stderr, MAX_OUTPUT),
        stdoutBytes,
        stderrBytes,
        cpu: { userMs: cpuUserUs / 1000, systemMs: cpuSystemUs / 1000 },
        memory: {
          rssBefore: mem0.rss || 0,
          rssAfter: mem1.rss || 0,
          rssDelta: (mem1.rss || 0) - (mem0.rss || 0),
          heapUsedBefore: mem0.heapUsed || 0,
          heapUsedAfter: mem1.heapUsed || 0,
          heapUsedDelta: (mem1.heapUsed || 0) - (mem0.heapUsed || 0),
        },
      });
    }

    try {
      let spawnCmd = command;
      let spawnArgs = args;
      if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)) {
        spawnCmd = process.env.ComSpec || 'cmd.exe';
        const q = (x) => (/[\s"&|<>^()%!]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : String(x));
        const parts = [command, ...args].map((x, idx) => (idx === 0 && !/[\s"&|<>^()%!]/.test(String(x)) ? String(x) : q(x)));
        spawnArgs = ['/d', '/s', '/c', parts.join(' ')];
      }
      child = spawn(spawnCmd, spawnArgs, { cwd, env: { ...process.env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      finish(-1, null, e && e.message ? e.message : String(e));
      return;
    }
    timer = setTimeout(() => {
      if (done) return;
      timedOut = true;
      try {
        // On Windows the spawned cmd/.bat shim is only a wrapper: killing it alone
        // orphans the real workload child, so terminate the whole process tree.
        if (process.platform === 'win32' && child.pid) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { timeout: 4000, windowsHide: true, stdio: 'ignore' });
        else child.kill('SIGKILL');
      } catch (_) { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } }
      fallbackTimer = setTimeout(() => finish(null, 'SIGKILL', null), 800);
    }, Math.max(100, timeoutMs || 120000));
    child.stdout.on('data', (d) => {
      const s = String(d);
      stdoutBytes += Buffer.byteLength(s);
      if (stdout.length < 400000) stdout += s;
    });
    child.stderr.on('data', (d) => {
      const s = String(d);
      stderrBytes += Buffer.byteLength(s);
      if (stderr.length < 400000) stderr += s;
    });
    child.on('error', (e) => finish(-1, null, e && e.message ? e.message : String(e)));
    child.on('close', (code, signal) => finish(code, signal, null));
  });
}

async function runWorkloadOnce(cwd, workload, timeoutMs) {
  const run = await measureCommand(workload.command, workload.args || [], cwd, timeoutMs);
  run.workload = workload.display;
  return run;
}

function storeFile(cfg) {
  return path.join((cfg && cfg.home) || getHome(), 'fast-anything', SESSION_FILE);
}

function loadStore(cfg) {
  const empty = { schema: STORE_SCHEMA, sessions: {} };
  try {
    const file = storeFile(cfg);
    if (!fs.existsSync(file)) return empty;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.sessions || typeof parsed.sessions !== 'object') return empty;
    return { schema: parsed.schema || STORE_SCHEMA, sessions: parsed.sessions };
  } catch (_) { return empty; }
}

function sessionSummary(s) {
  return {
    id: s.id,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    cwd: s.cwd || null,
    kind: s.kind || 'scan',
    workload: s.workload || null,
    status: s.status || null,
    runs: Array.isArray(s.runs) ? s.runs.length : 0,
    summary: s.summary || null,
    notes: s.notes || null,
  };
}

function listSessionSummaries(store) {
  return Object.values(store.sessions || {}).filter((s) => s && typeof s === 'object' && s.id)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

function saveSession(cfg, payload) {
  try {
    const store = loadStore(cfg);
    const stamp = nowIso();
    const id = payload.id || ('fa_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex'));
    const runs = (Array.isArray(payload.runs) ? payload.runs : []).slice(0, 20).map((r) => {
      const s = summarizeRun(r);
      s.stdoutPreview = cap(s.stdoutPreview || '', 900);
      s.stderrPreview = cap(s.stderrPreview || '', 900);
      return s;
    });
    const session = {
      id,
      createdAt: stamp,
      updatedAt: stamp,
      cwd: payload.cwd || null,
      kind: payload.kind || 'scan',
      workload: payload.workload || null,
      status: payload.status || (payload.summary && payload.summary.ok ? 'ok' : 'attention'),
      summary: payload.summary || null,
      runs,
      events: [{ at: stamp, kind: payload.kind || 'scan', summary: payload.notes || (payload.workload || 'project snapshot') }],
      notes: payload.notes || null,
      extra: payload.extra || null,
    };
    store.sessions[id] = session;
    const all = Object.values(store.sessions).sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    for (const old of all.slice(MAX_SESSIONS)) delete store.sessions[old.id];
    const file = storeFile(cfg);
    // Atomic write via a private temp dir (never a predictable pid-named temp file that
    // a pre-planted symlink could redirect, especially on Windows).
    writeFileAtomicSync(file, JSON.stringify({ schema: STORE_SCHEMA, updatedAt: stamp, sessions: store.sessions }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    return { id, persisted: true, file };
  } catch (e) {
    return { id: null, persisted: false, error: e && e.message ? e.message : String(e) };
  }
}

function getSession(store, id) {
  const want = asStr(id).trim();
  if (!want) return null;
  return store.sessions[want] || null;
}

function latestSession(store) {
  const list = listSessionSummaries(store);
  return list.length ? store.sessions[list[0].id] || null : null;
}

function projectSnapshot(cwd) {
  const ctx = projectContext(cwd);
  return {
    cwd,
    files: ctx.files,
    scripts: ctx.scripts.map((s) => s.name),
    workspaces: ctx.workspaces,
    workloads: ctx.workloads,
  };
}

function doctorHandler(input, defaultCwd, cfg) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const ctx = projectContext(cwd);
  const checks = [];
  checks.push({ id: 'engine', status: 'ok', title: 'Standalone own engine', summary: 'Fast Anything runs fully inside Marina (no external fast-anything CLI required).' });
  const nodeMajor = Number(String(process.versions.node || '0').split('.')[0]);
  checks.push({ id: 'node', status: nodeMajor >= 20 ? 'ok' : 'warn', title: 'Node.js runtime', summary: 'Node ' + process.version + (nodeMajor >= 20 ? ' (supported)' : ' (Node 20+ recommended)') });
  checks.push({ id: 'cwd', status: 'ok', title: 'Working folder', summary: cwd });
  checks.push({ id: 'project', status: ctx.packageJson.exists ? 'ok' : 'warn', title: 'Project manifest', summary: ctx.packageJson.exists ? ('package.json found' + (ctx.packageJson.name ? ': ' + ctx.packageJson.name : '')) : 'No package.json in this folder; file/workload scanning still works.' });
  checks.push({ id: 'workloads', status: 'ok', title: 'Discovered workloads', summary: ctx.workloads.length + ' benchmark/perf file(s), ' + ctx.scripts.length + ' package script(s)' });
  checks.push({ id: 'sessions', status: 'ok', title: 'Session store', summary: storeFile(cfg) });
  const errors = checks.filter((x) => x.status === 'error').length;
  const warnings = checks.filter((x) => x.status === 'warn').length;
  return jsonOut({
    ok: errors === 0,
    engine: ENGINE,
    adapter: 'fast-anything',
    version: VERSION,
    standalone: true,
    externalRequired: false,
    mode: 'own',
    cwd,
    node: process.version,
    platform: process.platform,
    checks,
    summary: { status: errors ? 'error' : (warnings ? 'ok-with-warnings' : 'ok'), errors, warnings, checks: checks.length },
    project: { packageJson: ctx.packageJson, scripts: ctx.scripts.map((s) => s.name), workloads: ctx.workloads, files: ctx.files },
  }, asBool(input && input.compact));
}

function mcpConfigHandler(input, defaultCwd) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const format = asStr(input && input.config || 'json').toLowerCase();
  if (format !== 'json' && format !== 'toml') return errResult('config must be json or toml');
  if (format === 'toml') {
    const esc = JSON.stringify(cwd);
    return text('[mcp_servers.marina]\ncommand = "marina"\nargs = ["mcp"]\ncwd = ' + esc + '\n');
  }
  const config = { mcpServers: { marina: { command: 'marina', args: ['mcp'], cwd } } };
  return text(JSON.stringify(config, null, 2) + '\n');
}

function inspectHandler(input, defaultCwd) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const ctx = projectContext(cwd);
  const script = asStr(input && input.script).trim();
  let requestedScript = null;
  if (script) {
    const pkg = readPackageJson(cwd);
    const scriptsObj = pkg.data && pkg.data.scripts && typeof pkg.data.scripts === 'object' ? pkg.data.scripts : {};
    const fileAbs = path.resolve(cwd, script);
    if (Object.prototype.hasOwnProperty.call(scriptsObj, script)) {
      requestedScript = { name: script, kind: 'package-script', command: scriptsObj[script], found: true };
    } else if (fs.existsSync(fileAbs) && fs.statSync(fileAbs).isFile()) {
      requestedScript = { name: script, kind: 'file', path: path.relative(cwd, fileAbs).split(path.sep).join('/'), found: true, suggestedArgs: /\.(js|mjs|cjs)$/i.test(script) ? ['node', script] : [script] };
    } else {
      requestedScript = { name: script, found: false };
    }
  }
  return jsonOut({
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    cwd,
    packageJson: ctx.packageJson,
    scripts: ctx.scripts,
    workspaces: ctx.workspaces,
    workloads: ctx.workloads,
    suggestedWorkloads: ctx.scripts.filter((s) => /bench|perf|profile|test|start/i.test(s.name)).slice(0, 20),
    ...(requestedScript ? { requestedScript } : {}),
    files: ctx.files,
    note: 'Read-only project discovery. Use fast_anything_scan or fast_anything_resources with args/script to run a workload.',
  }, asBool(input && input.compact));
}

async function scanHandler(input, defaultCwd, cfg) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const timeoutMs = Math.min(Math.max(asInt(input && input.timeoutMs, 120000), 500), 600000);
  const workload = resolveWorkload(cwd, input || {});
  if (workload && workload.error) return errResult(workload.error);
  if (workload) {
    const run = await runWorkloadOnce(cwd, workload, timeoutMs);
    if (run.spawnError) {
      return errResult('workload could not start (' + workload.display + '): ' + run.spawnError);
    }
    const summary = summarizeRuns([run]);
    const saved = saveSession(cfg, {
      cwd, kind: 'scan', workload: workload.display, runs: [run], summary,
      notes: workload.rawArgs ? 'workload args: ' + workload.rawArgs.join(' ') : 'workload: ' + workload.display,
    });
    return jsonOut({
      ok: !!run.ok,
      engine: ENGINE,
      version: VERSION,
      standalone: true,
      externalRequired: false,
      kind: 'workload-scan',
      cwd,
      workload: { display: workload.display, kind: workload.kind, ...(workload.rawArgs ? { args: workload.rawArgs } : {}) },
      timeoutMs,
      run: { ...summarizeRun(run), stdout: cap(run.stdout || '', asBool(input && input.whole) ? MAX_OUTPUT : 8000), stderr: cap(run.stderr || '', 8000) },
      quick: asBool(input && input.quick),
      calls: asBool(input && input.calls),
      whole: asBool(input && input.whole),
      focus: asStr(input && input.focus).trim() || null,
      session: { id: saved.id, persisted: saved.persisted, ...(saved.error ? { error: saved.error } : {}) },
    }, asBool(input && input.compact));
  }
  // No workload provided: perform a safe read-only project pre-scan without executing project code.
  const started = process.hrtime.bigint();
  const ctx = projectContext(cwd);
  const durationMs = roundMs(Number(process.hrtime.bigint() - started) / 1e6);
  const mem = process.memoryUsage();
  const summary = { runs: 0, ok: true, successes: 0, failures: 0, durationMs: { min: durationMs, max: durationMs, avg: durationMs, p50: durationMs, p95: durationMs, total: durationMs } };
  const saved = saveSession(cfg, { cwd, kind: 'project-scan', workload: 'project:' + path.basename(cwd), runs: [], summary, notes: 'read-only project pre-scan (no workload executed)' });
  return jsonOut({
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    kind: 'project-scan',
    executed: false,
    cwd,
    durationMs,
    message: 'No workload was specified, so Marina scanned project metadata only. Pass args:["node","your-bench.js"] or script:"bench" to execute and profile a workload.',
    files: ctx.files,
    scripts: ctx.scripts,
    workloads: ctx.workloads,
    suggestedNext: ctx.workloads.length ? { tool: 'fast_anything_scan', args: { args: ctx.workloads[0].suggestedArgs } } : (ctx.scripts.length ? { tool: 'fast_anything_scan', args: { script: ctx.scripts[0].name } } : null),
    processMemory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
    session: { id: saved.id, persisted: saved.persisted, ...(saved.error ? { error: saved.error } : {}) },
  }, asBool(input && input.compact));
}

async function resourcesHandler(input, defaultCwd, cfg) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const command = asStr(input && input.command || 'resources').toLowerCase() === 'leaks' ? 'leaks' : 'resources';
  const workload = resolveWorkload(cwd, input || {});
  if (workload && workload.error) return errResult(workload.error);
  const maxTimeMs = parseDurationMs(input && input.maxTime, null);
  const timeoutMs = Math.min(Math.max(asInt(input && input.timeoutMs, maxTimeMs || 120000), 500), 600000);
  const maxMemoryBytes = parseBytes(input && input.maxMemory);
  if (workload) {
    const runsCount = Math.min(Math.max(asInt(input && input.runs, command === 'leaks' ? 5 : 3), 1), 20);
    const runs = [];
    for (let i = 0; i < runsCount; i++) runs.push(await runWorkloadOnce(cwd, workload, timeoutMs));
    const summary = summarizeRuns(runs);
    const first = runs[0];
    const last = runs[runs.length - 1];
    const rssFirst = first.memory ? first.memory.rssAfter : 0;
    const rssLast = last.memory ? last.memory.rssAfter : 0;
    const heapFirst = first.memory ? first.memory.heapUsedAfter : 0;
    const heapLast = last.memory ? last.memory.heapUsedAfter : 0;
    const trend = {
      rssFirstBytes: rssFirst,
      rssLastBytes: rssLast,
      rssDeltaBytes: rssLast - rssFirst,
      heapFirstBytes: heapFirst,
      heapLastBytes: heapLast,
      heapDeltaBytes: heapLast - heapFirst,
      leakSuspect: command === 'leaks' ? (runsCount >= 3 && (rssLast - rssFirst > 2 * 1024 * 1024 || heapLast - heapFirst > 4 * 1024 * 1024)) : false,
      note: 'Memory readings are Marina host-process RSS/heap deltas around each workload run (portable Node measurement, not child-internal heap).',
    };
    const maxMemoryExceeded = maxMemoryBytes != null ? (last.memory && last.memory.rssAfter > maxMemoryBytes) : null;
    const saved = saveSession(cfg, {
      cwd, kind: command, workload: workload.display, runs, summary,
      notes: command + ' x' + runsCount + (input && input.resident ? ' (resident mode requested)' : ''),
      extra: { maxMemoryBytes, maxTimeMs, maxMemoryExceeded },
    });
    return jsonOut({
      ok: summary.ok && maxMemoryExceeded !== true,
      engine: ENGINE,
      version: VERSION,
      standalone: true,
      externalRequired: false,
      kind: command + '-workload',
      command,
      cwd,
      workload: { display: workload.display, kind: workload.kind, ...(workload.rawArgs ? { args: workload.rawArgs } : {}) },
      runs: runs.map(summarizeRun),
      summary,
      memoryTrend: trend,
      limits: { maxMemoryBytes, maxTimeMs, maxMemoryExceeded, resident: asBool(input && input.resident) },
      scenario: asStr(input && input.scenario).trim() || null,
      focus: asStr(input && input.focus).trim() || null,
      session: { id: saved.id, persisted: saved.persisted, ...(saved.error ? { error: saved.error } : {}) },
    }, asBool(input && input.compact));
  }
  // No workload: safe resource snapshot of the project + current Node host process.
  const started = process.hrtime.bigint();
  const snapshot = projectSnapshot(cwd);
  const durationMs = roundMs(Number(process.hrtime.bigint() - started) / 1e6);
  const mem = process.memoryUsage();
  const cpu = process.cpuUsage();
  const saved = saveSession(cfg, { cwd, kind: command + '-snapshot', workload: 'project:' + path.basename(cwd), runs: [], summary: { runs: 0, ok: true }, notes: 'project resource snapshot (no workload executed)' });
  return jsonOut({
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    kind: command + '-snapshot',
    command,
    executed: false,
    cwd,
    durationMs,
    message: 'No workload was specified; returning a safe project/node resource snapshot. Pass args:["node","bench.js"] or script:"bench" to measure a workload.',
    project: { files: snapshot.files, scripts: snapshot.scripts, workloads: snapshot.workloads },
    process: {
      node: process.version,
      platform: process.platform,
      pid: process.pid,
      uptimeSec: round2(process.uptime()),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external || 0 },
      cpuMicros: { user: cpu.user, system: cpu.system },
    },
    limits: { maxMemoryBytes, maxTimeMs },
    session: { id: saved.id, persisted: saved.persisted, ...(saved.error ? { error: saved.error } : {}) },
  }, asBool(input && input.compact));
}

async function sizeHandler(input, defaultCwd) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const started = process.hrtime.bigint();
  const rawTarget = asStr(input && input.artifact).trim();
  const target = rawTarget ? path.resolve(cwd, rawTarget) : cwd;
  if (!fs.existsSync(target)) return errResult('size target not found: ' + target);
  let st;
  try { st = fs.statSync(target); } catch (e) { return errResult('cannot access size target: ' + (e && e.message ? e.message : String(e))); }
  const isDir = st.isDirectory();
  let files;
  if (isDir) files = walkFiles(target, { maxFiles: 8000, skip: SKIP_DIRS });
  else files = [{ abs: target, rel: path.basename(target), size: st.size }];
  let totalBytes = 0;
  const byExtension = {};
  for (const f of files) {
    totalBytes += f.size;
    const e = extOf(f.rel);
    if (!byExtension[e]) byExtension[e] = { ext: e, files: 0, bytes: 0 };
    byExtension[e].files += 1;
    byExtension[e].bytes += f.size;
  }
  const topFiles = files.slice().sort((a, b) => b.size - a.size).slice(0, 20).map((f) => ({ path: f.rel, bytes: f.size, human: fmtBytes(f.size) }));
  const extensions = Object.values(byExtension).sort((a, b) => b.bytes - a.bytes).slice(0, 15).map((x) => ({ ...x, human: fmtBytes(x.bytes) }));

  // Duplicate detection with bounded hashing (same-size candidates only).
  const sameSize = new Map();
  for (const f of files) {
    if (!f.size || f.size > 5 * 1024 * 1024) continue;
    if (!sameSize.has(f.size)) sameSize.set(f.size, []);
    if (sameSize.get(f.size).length < 25) sameSize.get(f.size).push(f);
  }
  const hashes = new Map();
  let hashBudget = 120;
  for (const group of sameSize.values()) {
    if (group.length < 2) continue;
    for (const f of group) {
      if (hashBudget <= 0) break;
      hashBudget -= 1;
      let h;
      try { h = crypto.createHash('sha256').update(fs.readFileSync(f.abs)).digest('hex'); } catch (_) { continue; }
      if (!hashes.has(h)) hashes.set(h, { bytes: f.size, files: [] });
      hashes.get(h).files.push(f.rel);
    }
  }
  const duplicateGroups = [...hashes.values()].filter((g) => g.files.length > 1).sort((a, b) => (b.bytes * (b.files.length - 1)) - (a.bytes * (a.files.length - 1))).slice(0, 20).map((g) => ({
    bytesEach: g.bytes,
    files: g.files.slice(0, 20),
    count: g.files.length,
    wastedBytes: g.bytes * (g.files.length - 1),
    wastedHuman: fmtBytes(g.bytes * (g.files.length - 1)),
  }));
  const duplicateWastedBytes = duplicateGroups.reduce((a, g) => a + g.wastedBytes, 0);

  // Compressed transfer estimate from a bounded sample of readable files.
  let sampleRaw = Buffer.alloc(0);
  let sampled = 0;
  for (const f of files.slice().sort((a, b) => b.size - a.size)) {
    if (sampled >= 8 || sampleRaw.length >= 400000) break;
    if (!f.size || f.size > 2 * 1024 * 1024) continue;
    let b;
    try { b = fs.readFileSync(f.abs); } catch (_) { continue; }
    if (b.includes(0)) continue;
    sampleRaw = Buffer.concat([sampleRaw, b.subarray(0, Math.min(b.length, 65536))]);
    sampled += 1;
  }
  let ratio = 0.35;
  if (sampleRaw.length > 0) {
    try { ratio = Math.min(1, zlib.gzipSync(sampleRaw, { level: 6 }).length / sampleRaw.length); } catch (_) { ratio = 0.35; }
  }
  const estimatedGzipBytes = Math.round(totalBytes * ratio);

  const maxBytes = parseBytes(input && input.maxBytes);
  const withinBudget = maxBytes != null ? (totalBytes <= maxBytes) : null;
  let compare = null;
  const compareRaw = asStr(input && input.compare).trim();
  if (compareRaw) {
    const comparePath = path.resolve(cwd, compareRaw);
    if (fs.existsSync(comparePath)) {
      try {
        const cst = fs.statSync(comparePath);
        let cbytes = cst.isDirectory() ? walkFiles(comparePath, { maxFiles: 8000, skip: SKIP_DIRS }).reduce((a, f) => a + f.size, 0) : cst.size;
        compare = { path: comparePath, bytes: cbytes, human: fmtBytes(cbytes), deltaBytes: totalBytes - cbytes, deltaHuman: fmtBytes(Math.abs(totalBytes - cbytes)), deltaPct: cbytes ? round2(((totalBytes - cbytes) / cbytes) * 100) : null };
      } catch (_) { compare = { path: comparePath, error: 'cannot read compare target' }; }
    } else {
      compare = { path: compareRaw, error: 'compare target not found' };
    }
  }
  const durationMs = roundMs(Number(process.hrtime.bigint() - started) / 1e6);
  return jsonOut({
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    kind: 'size',
    cwd,
    target,
    targetKind: isDir ? 'directory' : 'file',
    files: files.length,
    bytes: totalBytes,
    human: fmtBytes(totalBytes),
    topFiles,
    byExtension: extensions,
    duplicates: { groups: duplicateGroups.length, wastedBytes: duplicateWastedBytes, wastedHuman: fmtBytes(duplicateWastedBytes), groupsList: duplicateGroups },
    transferEstimate: { sampledFiles: sampled, compressionRatio: round2(ratio), estimatedGzipBytes, estimatedGzipHuman: fmtBytes(estimatedGzipBytes), note: 'Estimate from a bounded text sample; binaries already compressed may transfer larger than this estimate.' },
    limits: { maxBytes, maxBytesHuman: maxBytes != null ? fmtBytes(maxBytes) : null, withinBudget },
    compare,
    delivery: asStr(input && input.delivery).trim() || null,
    baselineDelivery: asStr(input && input.baselineDelivery).trim() || null,
    durationMs,
  }, asBool(input && input.compact));
}

function buildPlan(input, cwd, store) {
  const ctx = projectContext(cwd);
  const selected = input && input.session ? getSession(store, input.session) : latestSession(store);
  const goal = asStr(input && input.goal).trim() || null;
  const target = asStr(input && input.target).trim() || null;
  const focus = asStr(input && input.focus).trim() || null;
  const mode = asStr(input && input.mode).trim() || null;
  const latestRun = selected && Array.isArray(selected.runs) && selected.runs.length ? selected.runs[selected.runs.length - 1] : null;
  const workloadLabel = (input && input.script) || (input && Array.isArray(input.args) && input.args.length ? input.args.join(' ') : null) || (selected && selected.workload) || (ctx.workloads[0] && ctx.workloads[0].path) || (ctx.scripts.some((s) => /bench|perf|profile|test/i.test(s.name)) ? 'script:' + ctx.scripts.find((s) => /bench|perf|profile|test/i.test(s.name)).name : 'project:' + path.basename(cwd));
  const baselineCommand = input && Array.isArray(input.args) && input.args.length ? input.args : (input && input.script ? { script: input.script } : (selected && selected.workload && !String(selected.workload).startsWith('project:') ? { script: selected.workload.replace(/^npm run /, '') } : null));
  const verify = (extra) => ({ tool: 'fast_anything_resources', args: { ...(extra || {}), ...(baselineCommand && baselineCommand.args ? { args: baselineCommand.args } : {}), ...(baselineCommand && baselineCommand.script ? { script: baselineCommand.script } : {}) } });
  const experiments = [
    {
      id: 'baseline', rank: 1, title: 'Establish a repeatable baseline',
      rationale: 'Measure the same workload several times before changing code so noise does not look like an improvement.',
      expectedImpact: 'high', effort: 'low', risk: 'none',
      detail: latestRun ? ('Latest scan took ' + roundMs(latestRun.durationMs) + ' ms (exit ' + latestRun.exitCode + '). Run 5 samples and compare p50/p95.') : 'No baseline scan is recorded yet. Run 5 measured samples and save the session.',
      verifyWith: verify({ runs: 5 }),
    },
    {
      id: 'startup', rank: 2, title: 'Trim startup and import cost',
      rationale: 'Startup time is often dominated by eager imports, config parsing and module initialization. Look for work that can be lazy-loaded.',
      expectedImpact: 'medium', effort: 'low', risk: 'low',
      detail: ctx.packageJson && ctx.packageJson.type ? ('Project module type: ' + ctx.packageJson.type + '. Compare a warm run against a cold start.') : 'Compare cold vs warm runs and inspect heavy top-level imports.',
      verifyWith: verify({ runs: 5 }),
    },
    {
      id: 'hot-path', rank: 3, title: 'Focus on the hot path',
      rationale: 'Optimize only the code path that accounts for most elapsed time or calls; avoid broad rewrites.',
      expectedImpact: 'high', effort: 'medium', risk: 'medium',
      detail: focus || target ? ('Requested focus: ' + (focus || target) + '. Add timing around that path and re-measure.') : 'Use focus/target to name the function or area, then add lightweight timing counters and re-measure.',
      verifyWith: verify({ runs: 5 }),
    },
    {
      id: 'memory', rank: 4, title: 'Check memory growth and leaks',
      rationale: 'Repeated runs that grow RSS/heap can indicate retained buffers, caches or listeners.',
      expectedImpact: 'medium', effort: 'medium', risk: 'low',
      detail: 'Run the leaks workload several times and inspect the reported memory trend before and after targeted cleanup.',
      verifyWith: verify({ command: 'leaks', runs: 5 }),
    },
    {
      id: 'io-cache', rank: 5, title: 'Reduce repeated I/O and allocations',
      rationale: 'Repeated file reads, JSON parsing and large temporary buffers are common low-risk wins.',
      expectedImpact: 'medium', effort: 'low', risk: 'low',
      detail: 'Look for repeated reads inside loops, unbounded caches, and large serialization/deserialization work.',
      verifyWith: verify({ runs: 5 }),
    },
    {
      id: 'size-transfer', rank: 6, title: 'Shrink artifacts and duplicate assets',
      rationale: 'Smaller outputs reduce build/upload time, disk use and transfer cost.',
      expectedImpact: 'medium', effort: 'low', risk: 'low',
      detail: 'Run fast_anything_size, remove duplicate/large files, and compare against a baseline folder if available.',
      verifyWith: { tool: 'fast_anything_size', args: { ...(target ? { artifact: target } : {}), maxBytes: '10mb' } },
    },
  ];
  if (goal) experiments[0].detail = 'Goal: ' + goal + '. ' + experiments[0].detail;
  if (mode) experiments[2].detail = 'Mode: ' + mode + '. ' + experiments[2].detail;
  return {
    cwd,
    goal,
    focus,
    target,
    mode,
    session: selected ? sessionSummary(selected) : null,
    observations: {
      packageJson: ctx.packageJson,
      scripts: ctx.scripts.map((s) => s.name),
      workloads: ctx.workloads,
      files: { scanned: ctx.files.scanned, bytes: ctx.files.bytes, bytesHuman: ctx.files.bytesHuman },
      latestRun: latestRun ? summarizeRun(latestRun) : null,
    },
    workload: workloadLabel,
    experiments,
    recommendedNext: experiments[0].id,
  };
}

function planHandler(input, defaultCwd, cfg) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const store = loadStore(cfg);
  if (input && input.session && !getSession(store, input.session)) return errResult('session not found: ' + input.session);
  const plan = buildPlan(input || {}, cwd, store);
  return jsonOut({
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    kind: 'plan',
    readOnly: true,
    ...plan,
  }, asBool(input && input.compact));
}

function reportHandler(input, defaultCwd, cfg) {
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const store = loadStore(cfg);
  const sessions = listSessionSummaries(store);
  const kind = asStr(input && input.command || 'report').toLowerCase() === 'studio' ? 'studio' : 'report';
  const wanted = asStr(input && input.session).trim();
  const selected = wanted ? getSession(store, wanted) : latestSession(store);
  if (wanted && !selected) return errResult('session not found: ' + wanted);
  const ctx = projectContext(cwd);
  const plan = buildPlan({ ...(input || {}), session: selected ? selected.id : undefined }, cwd, store);
  const latestRun = selected && Array.isArray(selected.runs) && selected.runs.length ? selected.runs[selected.runs.length - 1] : null;
  const report = {
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    kind,
    generatedAt: nowIso(),
    cwd,
    sessions: { total: sessions.length, latest: sessions[0] || null, selected: selected ? sessionSummary(selected) : null },
    latestRun: latestRun ? summarizeRun(latestRun) : null,
    project: { packageJson: ctx.packageJson, scripts: ctx.scripts.map((s) => s.name), workloads: ctx.workloads, files: ctx.files },
    plan: { recommendedNext: plan.recommendedNext, experiments: plan.experiments },
    history: sessions.slice(0, 10),
    ...(kind === 'studio' ? {
      studio: {
        title: 'Fast Anything own studio report',
        cards: [
          { id: 'sessions', label: 'Sessions', value: sessions.length },
          { id: 'files', label: 'Files scanned', value: ctx.files.scanned },
          { id: 'bytes', label: 'Project bytes', value: ctx.files.bytes },
          { id: 'workloads', label: 'Workload candidates', value: ctx.workloads.length },
        ],
        sections: [
          { id: 'overview', title: 'Overview', summary: selected ? ('Latest session ' + selected.id + ' (' + selected.kind + ')') : 'No workload session recorded yet.' },
          { id: 'runs', title: 'Latest runs', items: selected && selected.runs ? selected.runs.slice(-5) : [] },
          { id: 'recommendations', title: 'Recommendations', items: plan.experiments.slice(0, 4).map((e) => ({ id: e.id, title: e.title, expectedImpact: e.expectedImpact, effort: e.effort })) },
        ],
      },
    } : {}),
    note: 'Standalone own report generated inside Marina. No external fast-anything CLI was used.',
  };
  return jsonOut(report, asBool(input && input.compact));
}

function statusHandler(input, defaultCwd, cfg) {
  const command = asStr(input && input.command || 'status').toLowerCase();
  if (!['status', 'history', 'context', 'diff'].includes(command)) return errResult('unsupported status command: ' + command + ' (use status, history, context or diff)');
  const c = resolveCwd(input, defaultCwd);
  if (c.error) return errResult(c.error);
  const cwd = c.cwd;
  const store = loadStore(cfg);
  const sessions = listSessionSummaries(store);
  const wanted = asStr(input && input.session).trim();
  const selected = wanted ? getSession(store, wanted) : (sessions.length ? store.sessions[sessions[0].id] || null : null);
  if (wanted && !selected) return errResult('session not found: ' + wanted);
  const base = { ok: true, engine: ENGINE, version: VERSION, standalone: true, externalRequired: false, command, cwd, store: storeFile(cfg), sessions: sessions.length };
  if (command === 'context') {
    const targetCwd = selected && selected.cwd && fs.existsSync(selected.cwd) ? selected.cwd : cwd;
    const ctx = projectContext(targetCwd);
    return jsonOut({ ...base, contextCwd: targetCwd, session: selected ? sessionSummary(selected) : null, packageJson: ctx.packageJson, scripts: ctx.scripts, workspaces: ctx.workspaces, workloads: ctx.workloads, files: ctx.files }, asBool(input && input.compact));
  }
  if (command === 'history') {
    const allHistory = [];
    for (const s of sessions.slice(0, 20)) {
      for (const ev of (s.events || [])) allHistory.push({ sessionId: s.id, at: ev.at || s.updatedAt, kind: ev.kind || s.kind, summary: ev.summary || '' });
    }
    allHistory.sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
    return jsonOut({ ...base, action: asStr(input && input.action) || null, attempt: asStr(input && input.attempt) || null, focus: asStr(input && input.focus) || null, session: selected ? sessionSummary(selected) : null, sessionsList: sessions.slice(0, 20).map(sessionSummary), history: allHistory.slice(0, 60) }, asBool(input && input.compact));
  }
  if (command === 'diff') {
    let target = selected;
    if (target && Array.isArray(target.runs) && target.runs.length >= 2) {
      const a = target.runs[0];
      const b = target.runs[target.runs.length - 1];
      return jsonOut({ ...base, available: true, mode: 'runs', session: sessionSummary(target), delta: { durationMs: roundMs(b.durationMs - a.durationMs), stdoutBytes: (b.stdoutBytes || 0) - (a.stdoutBytes || 0), rssDeltaBytes: (b.rssAfterBytes || 0) - (a.rssAfterBytes || 0), exitCodeFrom: a.exitCode, exitCodeTo: b.exitCode }, runs: [a, b] }, asBool(input && input.compact));
    }
    if (sessions.length >= 2) {
      const a = store.sessions[sessions[1].id];
      const b = store.sessions[sessions[0].id];
      const ad = a && a.summary && a.summary.durationMs ? a.summary.durationMs : null;
      const bd = b && b.summary && b.summary.durationMs ? b.summary.durationMs : null;
      return jsonOut({ ...base, available: true, mode: 'sessions', delta: { from: a ? a.id : null, to: b ? b.id : null, avgDurationMs: ad && bd ? roundMs(bd.avg - ad.avg) : null, p95DurationMs: ad && bd ? roundMs(bd.p95 - ad.p95) : null }, sessions: [sessionSummary(a), sessionSummary(b)] }, asBool(input && input.compact));
    }
    const mem = process.memoryUsage();
    return jsonOut({ ...base, available: false, session: target ? sessionSummary(target) : null, current: { rss: mem.rss, heapUsed: mem.heapUsed }, message: 'Need at least two runs in one session (or two sessions) to compute a diff. Run fast_anything_resources with runs:3 or scan twice first.' }, asBool(input && input.compact));
  }
  if (!selected) {
    return jsonOut({ ...base, session: null, message: 'No own sessions recorded yet. Run fast_anything_scan or fast_anything_resources to create one.', defaultCwd: cwd }, asBool(input && input.compact));
  }
  return jsonOut({ ...base, session: sessionSummary(selected), recentRuns: (selected.runs || []).slice(-5).map(summarizeRun), sessionsList: sessions.slice(0, 10).map(sessionSummary) }, asBool(input && input.compact));
}

function helpResult() {
  return {
    ok: true,
    engine: ENGINE,
    version: VERSION,
    standalone: true,
    externalRequired: false,
    description: 'Standalone Marina Fast Anything own engine. No external fast-anything CLI is required.',
    tools: ['fast_anything_doctor', 'fast_anything_version', 'fast_anything_mcp_config', 'fast_anything_inspect', 'fast_anything_scan', 'fast_anything_status', 'fast_anything_plan', 'fast_anything_resources', 'fast_anything_size', 'fast_anything_report', 'fast_anything_run'],
    commands: Array.from(RUN_COMMANDS).sort(),
    examples: [
      { tool: 'fast_anything_inspect', args: { cwd: '.' } },
      { tool: 'fast_anything_scan', args: { args: ['node', 'bench.js'], quick: true } },
      { tool: 'fast_anything_resources', args: { command: 'resources', args: ['node', 'bench.js'], runs: 3 } },
      { tool: 'fast_anything_size', args: { maxBytes: '10mb' } },
    ],
  };
}

async function runGenericHandler(input, defaultCwd, cfg) {
  let command = asStr(input && input.command).trim().toLowerCase();
  if (command === '--version') command = 'version';
  if (command === '--help') command = 'help';
  if (!command) return errResult('command is required');
  if (!RUN_COMMANDS.has(command)) return errResult('unsupported fast-anything command: ' + command + ' (standalone own engine supports: ' + Array.from(RUN_COMMANDS).sort().join(', ') + ')');
  if (input && input.action) {
    const act = asStr(input.action).trim().toLowerCase();
    if ((command === 'status' || command === 'context' || command === 'history' || command === 'diff') && ['status', 'history', 'context', 'diff'].includes(act)) command = act;
  }
  const pass = { ...(input || {}) };
  delete pass.command;
  if (command === 'version') return fastVersion();
  if (command === 'help') return jsonOut(helpResult(), asBool(input && input.compact));
  if (command === 'doctor' || command === 'check' || command === 'verify' || command === 'guard') {
    return doctorHandler(pass, defaultCwd, cfg);
  }
  if (command === 'mcp') {
    const act = asStr(input && input.action).trim().toLowerCase();
    return mcpConfigHandler({ ...pass, config: act === 'toml' ? 'toml' : asBool(input && input.json) ? 'json' : 'json' }, defaultCwd);
  }
  if (command === 'inspect' || command === 'pr' || command === 'init') return inspectHandler(pass, defaultCwd);
  if (command === 'scan' || command === 'demo') return scanHandler(pass, defaultCwd, cfg);
  if (command === 'resources' || command === 'leaks') return resourcesHandler({ ...pass, command }, defaultCwd, cfg);
  if (command === 'size') return sizeHandler(pass, defaultCwd);
  if (command === 'plan' || command === 'investigate' || command === 'prepare' || command === 'optimize' || command === 'go') return planHandler(pass, defaultCwd, cfg);
  if (command === 'report' || command === 'studio') return reportHandler({ ...pass, command }, defaultCwd, cfg);
  if (command === 'status' || command === 'history' || command === 'context' || command === 'diff') return statusHandler({ ...pass, command }, defaultCwd, cfg);
  if (command === 'apply' || command === 'undo') return errResult('The standalone Marina own fast-anything engine does not rewrite code via apply/undo. Use filesystem edit/patch, workflow plans, or semantic/LSP previews instead.');
  return errResult('unsupported fast-anything command: ' + command + ' (standalone own engine)');
}

function fastVersion() {
  return jsonOut({
    ok: true,
    engine: ENGINE,
    adapter: 'fast-anything',
    version: VERSION,
    standalone: true,
    externalRequired: false,
    mode: 'own',
    node: process.version,
    platform: process.platform,
    note: 'Built-in Marina own engine. No external fast-anything CLI is needed.',
  });
}

function createFastAnythingAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const adapterCfg = { ...cfg, home: cfg.home || (ctx.home || undefined) };
  const defaultCwd = path.resolve(asStr(cfg.cwd).trim() || ctx.projectDir || process.cwd());
  const defaultTimeout = Math.max(1000, asInt(cfg.timeoutMs, 120000));

  const tools = [
    {
      name: 'fast_anything_doctor',
      description: 'Check the built-in Fast Anything own engine and project prerequisites. Standalone; no external CLI or install is needed.',
      inputSchema: { type: 'object', properties: { cwd: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => doctorHandler(input || {}, defaultCwd, adapterCfg),
    },
    {
      name: 'fast_anything_version',
      description: 'Show the built-in Fast Anything own engine version (standalone inside Marina).',
      inputSchema: { type: 'object', properties: { cwd: { type: 'string' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async () => fastVersion(),
    },
    {
      name: 'fast_anything_mcp_config',
      description: 'Generate an MCP client config snippet that connects to Marina (which provides the own fast_anything_* tools locally).',
      inputSchema: { type: 'object', properties: { config: { type: 'string', enum: ['json', 'toml'], description: 'Config format (default json)' }, cwd: { type: 'string', description: 'Project directory to place in the snippet' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => mcpConfigHandler(input || {}, defaultCwd),
    },
    {
      name: 'fast_anything_inspect',
      description: 'Discover scripts, workspaces, benchmark/perf workloads and project size in a folder. Read-only; never executes project code.',
      inputSchema: { type: 'object', properties: { cwd: { type: 'string' }, script: { type: 'string' }, workspace: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => inspectHandler(input || {}, defaultCwd),
    },
    {
      name: 'fast_anything_scan',
      description: 'Measure a user-specified workload (args:["node","bench.js"] or a package script/file) using the built-in own engine. With no workload, performs a safe read-only project pre-scan instead of executing code.',
      inputSchema: { type: 'object', properties: { cwd: { type: 'string' }, script: { type: 'string' }, workspace: { type: 'string' }, quick: { type: 'boolean' }, calls: { type: 'boolean' }, whole: { type: 'boolean' }, focus: { type: 'string' }, inputs: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, args: { type: 'array', items: { type: 'string' }, description: 'Workload argv (e.g. ["node","bench.mjs"]). Only this workload command is spawned; never an external fast-anything CLI.' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => scanHandler(input || {}, defaultCwd, adapterCfg),
    },
    {
      name: 'fast_anything_status',
      description: 'Read built-in Fast Anything session status/history/context/diff from local Marina session records. Read-only.',
      inputSchema: { type: 'object', properties: { command: { type: 'string', enum: ['status', 'history', 'context', 'diff'], description: 'Subcommand (default status)' }, action: { type: 'string' }, cwd: { type: 'string' }, session: { type: 'string' }, attempt: { type: 'string' }, focus: { type: 'string' }, details: { type: 'boolean' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => statusHandler({ ...(input || {}), command: (input && input.command) || 'status' }, defaultCwd, adapterCfg),
    },
    {
      name: 'fast_anything_plan',
      description: 'Rank optimization experiments from the built-in own analysis, project discovery and saved sessions. Read-only planning output.',
      inputSchema: { type: 'object', properties: { cwd: { type: 'string' }, session: { type: 'string' }, script: { type: 'string' }, workspace: { type: 'string' }, goal: { type: 'string' }, mode: { type: 'string' }, target: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, args: { type: 'array', items: { type: 'string' } }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => planHandler(input || {}, defaultCwd, adapterCfg),
    },
    {
      name: 'fast_anything_resources',
      description: 'Measure elapsed time, host CPU/memory deltas and repeated-run trends for a user-specified workload using the own engine. With no workload, returns a safe project/node resource snapshot.',
      inputSchema: { type: 'object', properties: { command: { type: 'string', enum: ['resources', 'leaks'], description: 'resources (default) or leaks (repeated-run memory trend)' }, cwd: { type: 'string' }, script: { type: 'string' }, workspace: { type: 'string' }, scenario: { type: 'string' }, focus: { type: 'string' }, inputs: { type: 'string' }, maxMemory: { type: 'string' }, maxTime: { type: 'string' }, runs: { type: 'number' }, resident: { type: 'boolean' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, args: { type: 'array', items: { type: 'string' }, description: 'Workload argv (e.g. ["node","bench.js"])' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => resourcesHandler({ ...(input || {}), command: (input && input.command) || 'resources' }, defaultCwd, adapterCfg),
    },
    {
      name: 'fast_anything_size',
      description: 'Measure artifact/folder size, largest files, duplicate files and a compressed transfer estimate using the built-in own engine. Read-only.',
      inputSchema: { type: 'object', properties: { cwd: { type: 'string' }, artifact: { type: 'string' }, compare: { type: 'string' }, delivery: { type: 'string' }, baselineDelivery: { type: 'string' }, maxBytes: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => sizeHandler(input || {}, defaultCwd),
    },
    {
      name: 'fast_anything_report',
      description: 'Generate a built-in own Fast Anything session/project report (or studio-style structured report). Read-only.',
      inputSchema: { type: 'object', properties: { command: { type: 'string', enum: ['report', 'studio'], description: 'report (default) or studio' }, cwd: { type: 'string' }, session: { type: 'string' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, timeoutMs: { type: 'number' } }, additionalProperties: false },
      handler: async (input) => reportHandler({ ...(input || {}), command: (input && input.command) || 'report' }, defaultCwd, adapterCfg),
    },
    {
      name: 'fast_anything_run',
      description: 'Run a Fast Anything own-engine subcommand with structured args (advanced). Fully standalone inside Marina; no external executable is used. Safe aliases map to doctor/inspect/scan/resources/size/plan/status/report.',
      inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'Subcommand (doctor/inspect/scan/plan/optimize/go/prepare/verify/resources/leaks/size/guard/report/studio/mcp/status/history/context/diff/help/version/...)' }, action: { type: 'string' }, cwd: { type: 'string' }, session: { type: 'string' }, script: { type: 'string' }, workspace: { type: 'string' }, focus: { type: 'string' }, attempt: { type: 'string' }, goal: { type: 'string' }, mode: { type: 'string' }, target: { type: 'string' }, artifact: { type: 'string' }, compare: { type: 'string' }, maxMemory: { type: 'string' }, maxTime: { type: 'string' }, budget: { type: 'string' }, limit: { type: 'number' }, runs: { type: 'number' }, json: { type: 'boolean' }, compact: { type: 'boolean' }, dryRun: { type: 'boolean' }, quick: { type: 'boolean' }, details: { type: 'boolean' }, autonomous: { type: 'boolean' }, objectives: { type: 'array', items: { type: 'string' } }, args: { type: 'array', items: { type: 'string' }, description: 'Workload argv for scan/resources commands' }, timeoutMs: { type: 'number' } }, required: ['command'], additionalProperties: false },
      handler: async (input) => runGenericHandler(input || {}, defaultCwd, adapterCfg),
    },
  ];

  const resources = [
    {
      uri: 'fast-anything://status',
      name: 'fast-anything-status',
      title: 'Fast Anything own engine status',
      description: 'Standalone own engine version, default cwd and session store',
      mimeType: 'application/json',
    },
  ];

  return {
    name: 'fast-anything',
    tools,
    resources,
    async readResource(uri) {
      if (uri !== 'fast-anything://status') throw new Error('unknown resource: ' + uri);
      const store = loadStore(adapterCfg);
      return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({
        ok: true,
        engine: ENGINE,
        adapter: 'fast-anything',
        version: VERSION,
        standalone: true,
        externalRequired: false,
        mode: 'own',
        defaultCwd,
        defaultTimeoutMs: defaultTimeout,
        sessions: listSessionSummaries(store).length,
        sessionsFile: storeFile(adapterCfg),
        tools: tools.length,
        note: 'Built-in Marina own engine. All inspection/profiling/size/planning/reporting runs locally in Node.js; no external fast-anything CLI is wrapped or required.',
      }, null, 2) }] };
    },
  };
}

module.exports = { createFastAnythingAdapter, ENGINE, VERSION };
