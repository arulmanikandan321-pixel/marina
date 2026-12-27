'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { text, errResult, promptArg } = require('./filesystem');
const { runCmd } = require('./extra');
const { insideAnyRoot, checkReadableTarget } = require('./safeFs');
const { isLocalHost } = require('./web');

function capText(s, n = 30000) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }
function isLoopbackHost(raw) {
  const h = String(raw || '').toLowerCase().trim().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  return h === 'localhost' || h === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}
async function readBodyCapped(res, maxBytes) {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader(); const chunks = []; let total = 0; let truncated = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (total + value.length > maxBytes) {
          const room = Math.max(0, maxBytes - total);
          if (room > 0) chunks.push(Buffer.from(value.slice(0, room)));
          total += room; truncated = true;
          try { await reader.cancel(); } catch (_) { /* ignore */ }
          break;
        }
        chunks.push(Buffer.from(value)); total += value.length;
      }
    } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
    return { text: Buffer.concat(chunks).toString('utf8'), truncated };
  }
  const txt = await res.text();
  return { text: txt.slice(0, maxBytes), truncated: txt.length > maxBytes };
}

function portOpen(port, host, timeoutMs = 800) {
  return new Promise((resolve) => {
    let done = false;
    const sock = net.createConnection({ port, host });
    const finish = (open) => { if (done) return; done = true; try { sock.destroy(); } catch (_) { /* ignore */ } resolve(open); };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
  });
}

function createDevToolsAdapter(cfg, ctx) {
  const cwd = cfg && cfg.cwd ? String(cfg.cwd) : (ctx.projectDir || process.cwd());
  const roots = Array.isArray(cfg && cfg.roots) && cfg.roots.length ? cfg.roots.map((r) => path.resolve(String(r))) : [path.resolve(cwd)];
  const inside = (p) => insideAnyRoot(p, roots);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const healthUrl = (cfg && cfg.healthUrl) || 'http://127.0.0.1:3006/api/health';
  const readTextSafe = (p, maxBytes = 2 * 1024 * 1024) => {
    if (!inside(p)) return { error: 'outside allowed roots' };
    const guard = checkReadableTarget(p, roots);
    if (guard) return { error: guard };
    let st; try { st = fs.lstatSync(p); } catch (e) { return { error: 'cannot read file: ' + e.message }; }
    if (!st.isFile() || st.isSymbolicLink()) return { error: 'not a regular file: ' + p };
    if (st.size > maxBytes) return { error: 'file too large (max ' + Math.round(maxBytes / 1048576) + ' MB)' };
    try { return { text: fs.readFileSync(p, 'utf8') }; } catch (e) { return { error: 'cannot read file: ' + e.message }; }
  };
  const resolveHealthUrl = (raw, isOverride) => {
    let u; try { u = new URL(String(raw)); } catch (_) { return { error: 'invalid health url' }; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'health url must be http or https' };
    if (u.username || u.password) return { error: 'health url must not include credentials' };
    if (isOverride) {
      let configured = null; try { configured = new URL(String(healthUrl)).toString(); } catch (_) { configured = null; }
      if (!configured) return { error: 'invalid configured healthUrl' };
      if (u.toString() !== configured) {
        return { error: 'health url override must match config.healthUrl (set healthUrl in adapter config)' };
      }
    }
    return { url: u.toString() };
  };

  const tools = [
    {
      name: 'run_backend_health',
      description: 'Check a backend health endpoint (default http://127.0.0.1:3006/api/health, config.healthUrl overrides).',
      inputSchema: { type: 'object', properties: { url: { type: 'string' }, timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const override = !!(a && a.url);
        const checked = resolveHealthUrl(override ? a.url : healthUrl, override);
        if (checked.error) return errResult(checked.error);
        const url = checked.url;
        const timeout = Math.min(Math.max(Number(a && a.timeoutMs) || 5000, 500), 20000);
        const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeout);
        try {
          const res = await fetch(url, { signal: ac.signal, redirect: 'manual' });
          const bodyInfo = await readBodyCapped(res, 2000);
          const body = capText(bodyInfo.text, 2000);
          return text(JSON.stringify({ url, status: res.status, ok: res.ok, redirected: res.status >= 300 && res.status < 400 && !!res.headers.get('location'), body, truncated: bodyInfo.truncated }, null, 2));
        } catch (e) {
          return errResult('health check failed: ' + (e && e.message ? e.message : String(e)));
        } finally { clearTimeout(t); }
      },
    },
    {
      name: 'check_ports',
      description: 'Check whether TCP ports are listening on localhost.',
      inputSchema: { type: 'object', properties: { ports: { type: 'array', items: { type: 'number' } }, host: { type: 'string' } } },
      handler: async (a) => {
        const raw = (a && Array.isArray(a.ports) && a.ports.length) ? a.ports : ((cfg && cfg.ports) || [3005, 3006, 5432, 5433, 6379]);
        if (!Array.isArray(raw) || raw.length > 20) return errResult('ports must be an array of at most 20 ports');
        const ports = raw.map((p) => Number(p));
        if (ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)) return errResult('invalid port number');
        const host = String((a && a.host) || '127.0.0.1');
        if (!isLoopbackHost(host)) return errResult('host must be loopback (localhost/127.0.0.1/::1)');
        const results = await Promise.all(ports.map(async (port) => ({ port, open: await portOpen(port, host.replace(/^\[|\]$/g, '')) })));
        return text(JSON.stringify({ host, results }, null, 2));
      },
    },
    {
      name: 'node_check',
      description: 'Run node --check syntax check on JS files inside allowed roots.',
      inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } } }, required: ['files'] },
      handler: async (a) => {
        const raw = Array.isArray(a && a.files) ? a.files : [];
        if (!raw.length || raw.length > 50) return errResult('files must be an array of 1-50 paths');
        const results = [];
        for (const f of raw) {
          const p = path.resolve(cwd, String(f));
          if (!inside(p)) { results.push({ file: String(f), ok: false, error: 'outside allowed roots' }); continue; }
          const r = await runCmd(process.execPath, ['--check', p], { cwd, timeoutMs: 15000 });
          results.push({ file: String(f), ok: r.ok, output: capText((r.stderr || r.stdout || '').trim(), 2000) });
        }
        return text(JSON.stringify({ ok: results.every((r) => r.ok), results }, null, 2));
      },
    },
    {
      name: 'git_status_short',
      description: 'git status --short in the project directory.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const r = await runCmd('git', ['status', '--short'], { cwd, timeoutMs: 10000 });
        return r.ok ? text(capText((r.stdout || '').trim() || '(clean)')) : errResult(capText((r.stderr || '').trim() || 'git status failed'));
      },
    },
    {
      name: 'run_npm_test',
      description: 'Run an npm script (default test).',
      inputSchema: { type: 'object', properties: { script: { type: 'string' }, timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const script = String((a && a.script) || 'test');
        if (!/^[A-Za-z0-9:_-]{1,60}$/.test(script)) return errResult('invalid script name');
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 120000, 1000), 600000);
        const r = await runCmd(npmCmd, ['run', script], { cwd, timeoutMs });
        const out = capText(((r.stdout || '') + '\n' + (r.stderr || '')).trim());
        return r.ok ? text(out || 'ok') : { content: [{ type: 'text', text: (out || 'npm script failed') + '\nexit=' + r.code }], isError: true };
      },
    },
    {
      name: 'list_package_scripts', description: 'List package.json scripts (name -> command) in the project directory.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const pkgPath = (a && a.path) ? path.resolve(cwd, String(a.path)) : path.join(cwd, 'package.json');
        const pkgRead = readTextSafe(pkgPath);
        if (pkgRead.error) return errResult(pkgRead.error.startsWith('outside') ? pkgRead.error : 'cannot read package.json: ' + pkgRead.error);
        let pkg;
        try { pkg = JSON.parse(pkgRead.text); } catch (e) { return errResult('cannot read package.json: ' + e.message); }
        const raw = pkg && pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
        const scripts = Object.keys(raw).map((k) => ({ name: k, command: String(raw[k]) }));
        return text(JSON.stringify({ ok: true, path: pkgPath, count: scripts.length, scripts }, null, 2));
      },
    },
    {
      name: 'run_package_script', description: 'Run a script listed in package.json by name (validated against package.json scripts, timeout-bounded).',
      inputSchema: { type: 'object', properties: { script: { type: 'string' }, timeoutMs: { type: 'number' } }, required: ['script'] },
      handler: async (a) => {
        const script = String((a && a.script) || '');
        if (!/^[A-Za-z0-9:_-]{1,60}$/.test(script)) return errResult('invalid script name');
        let pkg;
        const pkgRead = readTextSafe(path.join(cwd, 'package.json'));
        if (pkgRead.error) return errResult('package.json not found or invalid: ' + pkgRead.error);
        try { pkg = JSON.parse(pkgRead.text); } catch (e) { return errResult('package.json not found or invalid: ' + e.message); }
        const scripts = pkg && pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
        if (!Object.prototype.hasOwnProperty.call(scripts, script)) return errResult('script not found in package.json: ' + script);
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 120000, 1000), 600000);
        const r = await runCmd(npmCmd, ['run', script], { cwd, timeoutMs });
        const out = capText(((r.stdout || '') + '\n' + (r.stderr || '')).trim());
        return r.ok ? text(out || 'ok') : { content: [{ type: 'text', text: (out || 'npm script failed') + '\nexit=' + r.code }], isError: true };
      },
    },
    {
      name: 'run_node_test', description: 'Run node --test on optional project test files (validated inside allowed roots, timeout-bounded; optional test name pattern).',
      inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } }, pattern: { type: 'string' }, timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const raw = Array.isArray(a && a.files) ? a.files.map(String) : [];
        if (raw.length > 50) return errResult('files must contain at most 50 paths');
        const files = [];
        for (const f of raw) {
          const p = path.resolve(cwd, f);
          if (!inside(p)) return errResult('outside allowed roots: ' + f);
          const guard = checkReadableTarget(p, roots);
          if (guard) return errResult(guard);
          let st; try { st = fs.lstatSync(p); } catch (_) { return errResult('test file not found: ' + f); }
          if (!st.isFile() || st.isSymbolicLink()) return errResult('not a regular file: ' + f);
          files.push(p);
        }
        const args = ['--test'];
        if (a && a.pattern != null && String(a.pattern) !== '') {
          const pat = String(a.pattern);
          if (!/^[A-Za-z0-9_ .:/\\*?()\[\]|^$+-]{1,200}$/.test(pat)) return errResult('invalid test name pattern');
          args.push('--test-name-pattern', pat);
        }
        args.push(...files);
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 120000, 1000), 600000);
        const testEnv = {};
        for (const k of Object.keys(process.env)) if (k === 'NODE_TEST_CONTEXT' || k.startsWith('NODE_TEST_')) testEnv[k] = undefined;
        const r = await runCmd(process.execPath, args, { cwd, timeoutMs, env: testEnv });
        const out = capText(((r.stdout || '') + '\n' + (r.stderr || '')).trim());
        return r.ok ? text(out || 'ok') : { content: [{ type: 'text', text: (out || 'node --test failed') + '\nexit=' + r.code }], isError: true };
      },
    },
    {
      name: 'list_test_files', description: 'Discover project test files by common conventions (inside allowed roots, bounded).',
      inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const pat = String((a && a.pattern) || '').toLowerCase();
        const limit = Math.min(Math.max(Number(a && a.limit) || 200, 1), 2000);
        const skip = new Set(['node_modules', '.git', 'build', 'dist', 'coverage', '.next', '.nuxt', '.cache', '.turbo', 'target', '.dart_tool', 'vendor']);
        const isTest = (name) => /\.test\.[a-z0-9]+$/i.test(name) || /\.spec\.[a-z0-9]+$/i.test(name) || /^test_.*\.py$/i.test(name) || /_test\.(go|py|rb|js|ts)$/i.test(name) || /^test\.[a-z0-9]+$/i.test(name);
        const found = [];
        let truncated = false;
        const stack = [cwd];
        while (stack.length) {
          const dir = stack.pop();
          let ents;
          try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
          for (const ent of ents) {
            if (!ent || !ent.name) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              if (skip.has(ent.name) || ent.name.startsWith('.')) continue;
              if (!inside(full)) continue;
              stack.push(full);
            } else if (ent.isFile() && isTest(ent.name)) {
              const rel = path.relative(cwd, full).split(path.sep).join('/');
              if (pat && !rel.toLowerCase().includes(pat)) continue;
              if (found.length < limit) found.push(rel); else truncated = true;
            }
          }
        }
        found.sort((x, y) => x.localeCompare(y));
        return text(JSON.stringify({ ok: true, count: found.length, truncated, files: found }, null, 2));
      },
    },
    {
      name: 'runtime_versions', description: 'Report installed runtime/tool versions (node, npm, git, flutter, dart, python) without failing on missing tools.',
      inputSchema: { type: 'object', properties: { tools: { type: 'array', items: { type: 'string' } } } },
      handler: async (a) => {
        const allowed = {
          node: { cmd: process.execPath, args: ['--version'] },
          npm: { cmd: npmCmd, args: ['--version'] },
          git: { cmd: 'git', args: ['--version'] },
          flutter: { cmd: 'flutter', args: ['--version'] },
          dart: { cmd: 'dart', args: ['--version'] },
          python: { cmd: 'python', args: ['--version'] },
        };
        let wanted = Object.keys(allowed);
        if (a && a.tools != null) {
          if (!Array.isArray(a.tools)) return errResult('tools must be an array');
          wanted = a.tools.map((t) => String(t).toLowerCase());
          for (const t of wanted) if (!allowed[t]) return errResult('unknown tool: ' + t + ' (allowed: node, npm, git, flutter, dart, python)');
        }
        const versions = {};
        await Promise.all(wanted.map(async (name) => {
          const spec = allowed[name];
          const r = await runCmd(spec.cmd, spec.args, { cwd, timeoutMs: 30000 });
          const first = ((r.stdout || '') + '\n' + (r.stderr || '')).split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || null;
          versions[name] = r.ok ? { ok: true, version: first } : { ok: false, version: null, error: (r.stderr || '').trim().slice(0, 300) || ('exit=' + r.code) };
        }));
        const ordered = {};
        for (const name of wanted) ordered[name] = versions[name];
        return text(JSON.stringify({ ok: true, versions: ordered }, null, 2));
      },
    },
    {
      name: 'package_info', description: 'Summarize package.json (name/version/engines/type, script count, dependency ranges, workspaces) without running anything.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const pkgPath = (a && a.path) ? path.resolve(cwd, String(a.path)) : path.join(cwd, 'package.json');
        const pkgRead = readTextSafe(pkgPath);
        if (pkgRead.error) return errResult(pkgRead.error.startsWith('outside') ? pkgRead.error : 'cannot read package.json: ' + pkgRead.error);
        let pkg;
        try { pkg = JSON.parse(pkgRead.text); } catch (e) { return errResult('cannot read package.json: ' + e.message); }
        const deps = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
        const scripts = pkg && pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
        return text(JSON.stringify({
          ok: true, path: pkgPath,
          name: pkg.name || null, version: pkg.version || null, description: pkg.description || null,
          type: pkg.type || null, main: pkg.main || null, private: pkg.private === true,
          engines: pkg.engines && typeof pkg.engines === 'object' ? pkg.engines : null,
          scriptsCount: Object.keys(scripts).length,
          dependencies: deps(pkg.dependencies), devDependencies: deps(pkg.devDependencies), peerDependencies: deps(pkg.peerDependencies),
          workspaces: pkg.workspaces || null,
        }, null, 2));
      },
    },
    {
      name: 'list_workspace_packages', description: 'Discover package.json files across the project (workspace/monorepo packages) with name/version/scripts summary.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const limit = Math.min(Math.max(Number(a && a.limit) || 50, 1), 500);
        const skip = new Set(['node_modules', '.git', 'build', 'dist', 'coverage', '.next', '.cache', '.turbo', 'target', '.dart_tool', 'vendor']);
        const found = [];
        let total = 0;
        const stack = [{ dir: cwd, depth: 0 }];
        while (stack.length) {
          const { dir, depth } = stack.pop();
          let ents;
          try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
          for (const ent of ents) {
            if (!ent || !ent.name) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              if (depth >= 4 || skip.has(ent.name) || ent.name.startsWith('.')) continue;
              if (!inside(full)) continue;
              stack.push({ dir: full, depth: depth + 1 });
            } else if (ent.isFile() && ent.name === 'package.json' && inside(full)) {
              total += 1;
              if (found.length >= limit) continue;
              let pkg = null;
              const pkgRead = readTextSafe(full);
              if (!pkgRead.error) { try { pkg = JSON.parse(pkgRead.text); } catch (_) { pkg = null; } }
              const relDir = path.relative(cwd, dir).split(path.sep).join('/') || '.';
              found.push({
                path: relDir, name: pkg && pkg.name ? String(pkg.name) : null, version: pkg && pkg.version ? String(pkg.version) : null,
                private: !!(pkg && pkg.private === true), hasWorkspaces: !!(pkg && pkg.workspaces != null),
                scriptsCount: pkg && pkg.scripts && typeof pkg.scripts === 'object' ? Object.keys(pkg.scripts).length : 0,
              });
            }
          }
        }
        found.sort((x, y) => String(x.path).localeCompare(String(y.path)));
        return text(JSON.stringify({ ok: true, count: found.length, total, truncated: total > limit, packages: found }, null, 2));
      },
    },
    {
      name: 'list_env_keys', description: 'List variable names in an env example file (default .env.example). Values are never returned.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const envPath = (a && a.path) ? path.resolve(cwd, String(a.path)) : path.join(cwd, '.env.example');
        const envRead = readTextSafe(envPath);
        if (envRead.error) return errResult(envRead.error.startsWith('outside') ? envRead.error : 'cannot read env file: ' + envRead.error);
        const raw = envRead.text;
        const limit = Math.min(Math.max(Number(a && a.limit) || 200, 1), 1000);
        const keys = [];
        for (const line of raw.split(/\r?\n/)) {
          const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
          if (!m) continue;
          keys.push({ name: m[1], hasValue: m[2].trim().length > 0 });
          if (keys.length >= limit) break;
        }
        return text(JSON.stringify({ ok: true, path: envPath, count: keys.length, truncated: keys.length >= limit, keys }, null, 2));
      },
    },
    {
      name: 'run_tsc', description: 'Run TypeScript typecheck (tsc --noEmit -p <tsconfig>) using local node_modules/typescript or tsc on PATH. Confirm-gated in interactive modes.',
      inputSchema: { type: 'object', properties: { config: { type: 'string' }, timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const configRaw = a && a.config != null && String(a.config) !== '' ? String(a.config) : 'tsconfig.json';
        if (configRaw.startsWith('-') || configRaw.includes('\0')) return errResult('invalid tsconfig path');
        const configPath = path.resolve(cwd, configRaw);
        if (!inside(configPath)) return errResult('outside allowed roots');
        const configGuard = checkReadableTarget(configPath, roots);
        if (configGuard) return errResult(configGuard);
        let configStat; try { configStat = fs.lstatSync(configPath); } catch (_) { return errResult('tsconfig not found: ' + configRaw); }
        if (!configStat.isFile() || configStat.isSymbolicLink()) return errResult('tsconfig not found: ' + configRaw);
        let tscCmd = (cfg && cfg.tscCmd) ? String(cfg.tscCmd) : '';
        if (!tscCmd) {
          const localBin = path.join(cwd, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
          tscCmd = fs.existsSync(localBin) ? localBin : 'tsc';
        }
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 180000, 1000), 600000);
        const r = await runCmd(tscCmd, ['--noEmit', '-p', configRaw], { cwd, timeoutMs });
        const out = capText(((r.stdout || '') + '\n' + (r.stderr || '')).trim());
        return r.ok ? text(out || 'tsc OK (no errors)') : { content: [{ type: 'text', text: (out || 'tsc failed') + '\nexit=' + r.code }], isError: true };
      },
    },
    {
      name: 'find_test_file', description: 'Find test/spec files corresponding to a source file by common conventions (same-dir, __tests__, test/, tests/, mirrored test roots).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async (a) => {
        const srcAbs = path.resolve(cwd, String((a && a.path) || ''));
        if (!inside(srcAbs)) return errResult('outside allowed roots');
        const ext = path.extname(srcAbs);
        const base = path.basename(srcAbs, ext);
        const dir = path.dirname(srcAbs);
        const rel = path.relative(cwd, srcAbs);
        const cand = new Set();
        const add = (p) => { const abs = path.resolve(p); if (inside(abs)) cand.add(abs); };
        add(path.join(dir, base + '.test' + ext));
        add(path.join(dir, base + '.spec' + ext));
        add(path.join(dir, 'test_' + base + ext));
        add(path.join(dir, base + '_test' + ext));
        add(path.join(dir, '__tests__', base + '.test' + ext));
        add(path.join(dir, 'test', base + '.test' + ext));
        add(path.join(cwd, 'test', rel));
        add(path.join(cwd, 'tests', rel));
        add(path.join(cwd, '__tests__', rel));
        const candidates = [...cand].sort().map((p) => ({ path: p, exists: fs.existsSync(p) }));
        return text(JSON.stringify({ ok: true, source: srcAbs, candidates, found: candidates.filter((c) => c.exists).map((c) => c.path) }, null, 2));
      },
    },
    {
      name: 'list_lockfiles', description: 'Discover lockfiles in the project (npm/yarn/pnpm/bun/cargo/go/bundler/poetry/pipenv) with kind, size and mtime.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const kinds = { 'package-lock.json': 'npm', 'yarn.lock': 'yarn', 'pnpm-lock.yaml': 'pnpm', 'bun.lockb': 'bun', 'bun.lock': 'bun', 'Cargo.lock': 'cargo', 'go.sum': 'go', 'Gemfile.lock': 'bundler', 'poetry.lock': 'poetry', 'Pipfile.lock': 'pipenv' };
        const limit = Math.min(Math.max(Number(a && a.limit) || 50, 1), 500);
        const skip = new Set(['node_modules', '.git', 'build', 'dist', 'coverage', '.next', '.cache', '.turbo', 'target', '.dart_tool', 'vendor']);
        const found = [];
        let total = 0;
        const stack = [{ dir: cwd, depth: 0 }];
        while (stack.length) {
          const { dir, depth } = stack.pop();
          let ents;
          try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { continue; }
          for (const ent of ents) {
            if (!ent || !ent.name) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              if (depth >= 3 || skip.has(ent.name) || ent.name.startsWith('.')) continue;
              if (!inside(full)) continue;
              stack.push({ dir: full, depth: depth + 1 });
            } else if (ent.isFile() && kinds[ent.name] && inside(full)) {
              total += 1;
              if (found.length < limit) {
                let size = null; let mtime = null;
                try { const st = fs.statSync(full); size = st.size; mtime = st.mtime.toISOString(); } catch (_) { /* ignore */ }
                found.push({ path: path.relative(cwd, full).split(path.sep).join('/'), kind: kinds[ent.name], size, mtime });
              }
            }
          }
        }
        found.sort((x, y) => x.path.localeCompare(y.path));
        return text(JSON.stringify({ ok: true, count: found.length, total, truncated: total > limit, lockfiles: found }, null, 2));
      },
    },
    {
      name: 'run_npm_audit',
      description: 'Run npm audit --json and summarize vulnerability counts.',
      inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 60000, 1000), 180000);
        const r = await runCmd(npmCmd, ['audit', '--json'], { cwd, timeoutMs });
        const raw = (r.stdout || '').trim();
        try {
          const j = JSON.parse(raw);
          return text(JSON.stringify({ ok: r.ok, vulnerabilities: j.metadata && j.metadata.vulnerabilities || null, auditReportVersion: j.auditReportVersion }, null, 2));
        } catch (_) {
          return r.ok ? text(capText(raw)) : { content: [{ type: 'text', text: capText((raw + '\n' + (r.stderr || '')).trim()) }], isError: true };
        }
      },
    },
    {
      name: 'run_semgrep',
      description: 'Run Semgrep static analysis (config default p/security-audit) and return JSON/text output.',
      inputSchema: { type: 'object', properties: { config: { type: 'string' }, paths: { type: 'array', items: { type: 'string' } }, timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const configRaw = String((a && a.config) || (cfg && cfg.semgrepConfig) || 'p/security-audit').trim();
        let configArg;
        if (/^(p|r)\/[A-Za-z0-9._-]{1,100}$/.test(configRaw) || configRaw === 'auto') {
          configArg = configRaw;
        } else {
          if (!/^[A-Za-z0-9_./-]{1,120}$/.test(configRaw) || configRaw.startsWith('-') || configRaw.includes('://') || configRaw.split('/').includes('..')) return errResult('invalid config (use p/... or r/... registry id, auto, or a local config file inside allowed roots)');
          const confAbs = path.resolve(cwd, configRaw);
          if (!inside(confAbs)) return errResult('config path outside allowed roots');
          const confGuard = checkReadableTarget(confAbs, roots);
          if (confGuard) return errResult(confGuard);
          let confStat; try { confStat = fs.lstatSync(confAbs); } catch (_) { return errResult('config file not found: ' + configRaw); }
          if (!confStat.isFile() || confStat.isSymbolicLink()) return errResult('config file not found: ' + configRaw);
          configArg = configRaw;
        }
        const rawPaths = Array.isArray(a && a.paths) && a.paths.length ? a.paths : ['.'];
        if (rawPaths.length > 50) return errResult('too many paths (max 50)');
        const targets = [];
        for (const rawPath of rawPaths) {
          const s = String(rawPath == null ? '' : rawPath).trim();
          if (!s || s.startsWith('-') || s.includes('\0')) return errResult('invalid search path: ' + rawPath);
          const abs = path.resolve(cwd, s);
          if (!inside(abs)) return errResult('path outside allowed roots: ' + rawPath);
          if (fs.existsSync(abs)) {
            const guard = checkReadableTarget(abs, roots);
            if (guard) return errResult(guard);
          }
          targets.push(path.relative(cwd, abs) || '.');
        }
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 120000, 1000), 300000);
        const args = ['--config', configArg, '--json', '--quiet', '--', ...targets];
        let r;
        if (cfg && cfg.semgrepCmd) r = await runCmd(String(cfg.semgrepCmd), args, { cwd, timeoutMs });
        else {
          r = await runCmd(process.platform === 'win32' ? 'semgrep.cmd' : 'semgrep', args, { cwd, timeoutMs });
          if (!r.ok && r.code === -1) r = await runCmd('python', ['-m', 'semgrep', ...args], { cwd, timeoutMs });
        }
        const raw = (r.stdout || '').trim();
        if (r.ok) return text(capText(raw || '(no findings)', 30000));
        try { const j = JSON.parse(raw); const n = Array.isArray(j.results) ? j.results.length : 0; return { content: [{ type: 'text', text: JSON.stringify({ ok: false, findings: n, error: (r.stderr || '').trim().slice(0, 2000) }) }], isError: true }; }
        catch (_) { return { content: [{ type: 'text', text: capText((raw + '\n' + (r.stderr || '')).trim()) || 'semgrep failed' }], isError: true }; }
      },
    },
    {
      name: 'lockfile_diff', description: 'Compare two npm package-lock.json snapshots (file path or git rev:path) and report added, removed and version-changed packages. Read-only.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, maxRows: { type: 'number' } } },
      handler: async (a) => {
        const root = roots[0];
        const readLock = async (spec, defaultPath) => {
          const raw = String((a && spec) || defaultPath || 'package-lock.json').trim();
          let data;
          const revMatch = raw.match(/^([A-Za-z0-9._~^/@{}:+-]+):(.+)$/);
          if (revMatch && !/^[A-Za-z]:/.test(raw)) {
            const rev = revMatch[1];
            const inner = revMatch[2].replace(/\\/g, '/');
            if (rev.startsWith('-') || rev.includes('..') || /[\s\0]/.test(rev)) throw new Error('invalid git revision: ' + rev);
            if (!inner || inner.startsWith('-') || inner.split('/').includes('..') || /[\s\0]/.test(inner)) throw new Error('invalid git path: ' + revMatch[2]);
            const r = await runCmd('git', ['show', '--no-ext-diff', rev + ':' + inner], { cwd, timeoutMs: 15000 });
            if (!r.ok) throw new Error('git show failed for ' + raw + ': ' + (r.stderr || '').trim().slice(0, 200));
            if (r.stdout.length > 5 * 1024 * 1024) throw new Error('lockfile too large (max 5 MB)');
            data = r.stdout;
          } else {
            if (raw.startsWith('-') || raw.includes('\0')) throw new Error('invalid lockfile path: ' + raw);
            const p = path.resolve(root, raw);
            if (!inside(p)) throw new Error('path outside allowed roots: ' + raw);
            const guard = checkReadableTarget(p, roots);
            if (guard) throw new Error(guard);
            let st; try { st = fs.lstatSync(p); } catch (e) { throw new Error('cannot read lockfile: ' + raw); }
            if (!st.isFile() || st.isSymbolicLink()) throw new Error('cannot read lockfile: ' + raw);
            if (st.size > 5 * 1024 * 1024) throw new Error('lockfile too large (max 5 MB): ' + raw);
            data = fs.readFileSync(p, 'utf8');
          }
          const j = JSON.parse(data);
          const out = new Map();
          const pkgs = j && j.packages && typeof j.packages === 'object' ? j.packages : {};
          for (const [k, v] of Object.entries(pkgs)) {
            if (!k || k === '') continue;
            const name = k.replace(/^.*node_modules\//, '');
            if (!name) continue;
            out.set(name, { version: (v && v.version) || null, resolved: (v && v.resolved) || null, integrity: !!(v && v.integrity) });
          }
          return { name: raw, version: (j && j.version) || null, lockfileVersion: (j && j.lockfileVersion) || null, packages: out };
        };
        let before, after;
        try { before = await readLock(a && a.from, 'package-lock.json'); } catch (e) { return errResult('from lockfile: ' + e.message); }
        try { after = await readLock(a && a.to, 'package-lock.json'); } catch (e) { return errResult('to lockfile: ' + e.message); }
        const added = [], removed = [], changed = [];
        for (const [name, info] of after.packages) {
          if (!before.packages.has(name)) added.push({ name, version: info.version });
          else {
            const old = before.packages.get(name);
            if (old.version !== info.version || old.integrity !== info.integrity) changed.push({ name, from: old.version, to: info.version, integrityChanged: old.integrity !== info.integrity });
          }
        }
        for (const [name, info] of before.packages) if (!after.packages.has(name)) removed.push({ name, version: info.version });
        const maxRows = Math.min(Math.max(Number(a && a.maxRows) || 200, 1), 2000);
        return text(JSON.stringify({
          ok: true, from: before.name, to: after.name,
          counts: { before: before.packages.size, after: after.packages.size, added: added.length, removed: removed.length, changed: changed.length },
          added: added.slice(0, maxRows), removed: removed.slice(0, maxRows), changed: changed.slice(0, maxRows),
          truncated: added.length > maxRows || removed.length > maxRows || changed.length > maxRows,
        }, null, 2));
      },
    },
    {
      name: 'npm_ls', description: 'Inspect installed npm dependency tree (npm ls --all --json): package count, problems, missing/invalid/extraneous. Read-only.',
      inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' }, maxProblems: { type: 'number' } } },
      handler: async (a) => {
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 60000, 1000), 180000);
        const r = await runCmd(npmCmd, ['ls', '--all', '--json'], { cwd, timeoutMs });
        const raw = (r.stdout || '').trim();
        try {
          const j = JSON.parse(raw);
          const problems = Array.isArray(j.problems) ? j.problems : [];
          let count = 0, missing = 0, invalid = 0, extraneous = 0;
          const walk = (deps) => {
            if (!deps || typeof deps !== 'object') return;
            for (const v of Object.values(deps)) {
              if (!v || typeof v !== 'object') continue;
              count++;
              if (v.missing) missing++;
              if (v.invalid) invalid++;
              if (v.extraneous) extraneous++;
              walk(v.dependencies);
            }
          };
          walk(j.dependencies);
          const maxProblems = Math.min(Math.max(Number(a && a.maxProblems) || 50, 1), 200);
          return text(JSON.stringify({ ok: true, name: j.name || null, version: j.version || null, count, missing, invalid, extraneous, problems: problems.slice(0, maxProblems), problemsTruncated: problems.length > maxProblems }, null, 2));
        } catch (_) {
          return r.ok ? text(capText(raw || '{}', 20000)) : errResult(capText((raw + '\n' + (r.stderr || '')).trim(), 4000) || 'npm ls failed');
        }
      },
    },
    {
      name: 'npm_outdated', description: 'Check outdated npm dependencies (npm outdated --json) returning current/wanted/latest per package. Read-only.',
      inputSchema: { type: 'object', properties: { timeoutMs: { type: 'number' }, maxRows: { type: 'number' } } },
      handler: async (a) => {
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 60000, 1000), 180000);
        // npm outdated exits 1 when updates are available; that is a successful inspection.
        const r = await runCmd(npmCmd, ['outdated', '--json'], { cwd, timeoutMs });
        const raw = (r.stdout || '').trim();
        try {
          const j = JSON.parse(raw);
          if (!j || typeof j !== 'object' || Array.isArray(j)) return errResult('unexpected npm outdated output');
          const rows = Object.entries(j).map(([name, v]) => ({
            name, current: v && v.current != null ? v.current : null,
            wanted: v && v.wanted != null ? v.wanted : null,
            latest: v && v.latest != null ? v.latest : null,
            type: v && v.type || null, location: v && v.location || null,
          })).sort((x, y) => x.name.localeCompare(y.name));
          const maxRows = Math.min(Math.max(Number(a && a.maxRows) || 100, 1), 500);
          return text(JSON.stringify({ ok: true, total: rows.length, truncated: rows.length > maxRows, outdated: rows.slice(0, maxRows) }, null, 2));
        } catch (_) {
          return r.ok ? text(capText(raw || '{}', 20000)) : errResult(capText((raw + '\n' + (r.stderr || '')).trim(), 4000) || 'npm outdated failed');
        }
      },
    },
  ];
    function prompts() {
    return [{ name: "run_checks", description: "Run project checks: syntax check, test discovery, targeted tests, dependency audit", arguments: [{ name: "path", description: "Optional file/folder (default: project)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "run_checks") return null;
    const a0 = promptArg(args && args.path);
    const text = "Run project checks using Marina dev-tools" + (a0 ? " " + a0 : " the active project") + ":\n\n1. dev_tools_node_check on changed JS files and dev_tools_runtime_versions.\n2. dev_tools_list_test_files, then dev_tools_run_node_test on the targeted files (not the whole suite first).\n3. dev_tools_run_npm_audit for dependency issues worth knowing.\nReport pass/fail per check with exact output summaries.";
    return { description: "Run project checks: syntax check, test discovery, targeted tests, dependency audit", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'dev-tools', tools, prompts, getPrompt };
}

module.exports = { createDevToolsAdapter, portOpen };
