'use strict';
/**
 * Supply-chain audit adapter (Marina own, MIT, zero deps).
 * Offline manifest heuristics (unpinned deps, git/file/URL sources, install hooks,
 * typosquat candidates, license classes) plus optional OSV vulnerability queries and
 * npm/PyPI registry metadata lookup.
 */
const fs = require('node:fs');
const path = require('node:path');
const { insideAnyRoot, checkReadableTarget } = require('./safeFs');
const { text, errResult } = require('./filesystem');
const VERSION = require('../../package.json').version;
const MAX_MANIFEST_BYTES = 2 * 1024 * 1024;
function readManifestText(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > MAX_MANIFEST_BYTES) return null;
    return fs.readFileSync(file, 'utf8');
  } catch (_) { return null; }
}

const POPULAR = ['react', 'express', 'lodash', 'axios', 'typescript', 'next', 'vue', 'angular', 'webpack', 'eslint', 'prettier', 'jest', 'mocha', 'chalk', 'commander', 'dotenv', 'mongoose', 'prisma', 'nodemon', 'zod', 'requests', 'flask', 'django', 'numpy', 'pandas', 'pytest', 'pydantic', 'fastapi', 'boto3', 'urllib3', 'cryptography'];
const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare', 'preprepare', 'postprepare'];
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage', '.venv', '__pycache__']);

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function editDistance(a, b) {
  a = String(a); b = String(b);
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}
function licenseClass(lic) {
  const s = String(lic || '').toUpperCase();
  if (!s) return 'unknown';
  if (/AGPL|GPL|SSPL|EUPL|CPAL/.test(s) && !/LGPL/.test(s)) return 'strong-copyleft';
  if (/LGPL|MPL|EPL|CDDL/.test(s)) return 'weak-copyleft';
  if (/MIT|ISC|BSD|APACHE|0BSD|UNLICENSE|ZLIB|CC0/.test(s)) return 'permissive';
  return 'other';
}
function checkDepSpec(name, spec, issues) {
  const s = String(spec || '').trim();
  if (/^(git\+|git:|github:|gitlab:|bitbucket:|https?:\/\/)/i.test(s)) issues.push({ severity: 'high', dependency: name, spec: s, rule: 'remote-source', message: 'Dependency resolves from a remote git/URL instead of registry (mutable supply chain).' });
  if (/^(file:|link:|workspace:|\.{0,2}\/)/i.test(s)) issues.push({ severity: 'low', dependency: name, spec: s, rule: 'local-source', message: 'Local file/workspace dependency; verify it is intentional.' });
  if (s === '*' || /^latest$/i.test(s) || /^x$/i.test(s)) issues.push({ severity: 'medium', dependency: name, spec: s, rule: 'unpinned', message: 'Floating version spec allows arbitrary future releases.' });
  if (/^[~^]/.test(s) && !/^[~^]\d+\.\d+\.\d+/.test(s)) issues.push({ severity: 'low', dependency: name, spec: s, rule: 'loose-semver', message: 'Loose version range; prefer an exact/minor pin for critical deps.' });
  if (/^https?:\/\//i.test(s)) issues.push({ severity: 'high', dependency: name, spec: s, rule: 'insecure-url', message: 'Plain HTTP dependency source.' });
  const base = name.includes('/') && name.startsWith('@') ? name.slice(name.indexOf('/') + 1) : name;
  if (!/^@/.test(name) && base.length >= 4 && !POPULAR.includes(base.toLowerCase())) {
    for (const pop of POPULAR) {
      const d = editDistance(base.toLowerCase(), pop.toLowerCase());
      if (d === 1 || (d === 2 && pop.length >= 6 && base.length >= 6)) {
        issues.push({ severity: 'high', dependency: name, spec: s, rule: 'typosquat', message: 'Name is edit-distance ' + d + ' from popular package "' + pop + '"; verify it is not a typosquat.' });
        break;
      }
    }
  }
}
function parsePackageJson(file, issues, deps) {
  let j; const raw = readManifestText(file); if (raw == null) return;
  try { j = JSON.parse(raw); } catch (_) { return; }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const obj = j[field]; if (!obj || typeof obj !== 'object') continue;
    for (const [name, spec] of Object.entries(obj)) {
      deps.push({ ecosystem: 'npm', name, spec: String(spec), scope: field, manifest: file });
      checkDepSpec(name, spec, issues);
      if (field === 'dependencies' && name.toLowerCase() !== String(j.name || '').toLowerCase()) {
        if (Object.keys(j.dependencies).length > 100 && /(?:^|[@/])(debug|chalk|colors|event-stream|ua-parser-js|node-ipc|rc|coa|loader-utils)$/i.test(name)) {
          issues.push({ severity: 'medium', dependency: name, rule: 'high-traffic-name', message: 'Frequently abused package name; pin exact version and verify integrity.' });
        }
      }
    }
  }
  const scripts = j.scripts && typeof j.scripts === 'object' ? j.scripts : {};
  for (const k of LIFECYCLE_SCRIPTS) if (scripts[k]) {
    issues.push({ severity: 'high', dependency: String(j.name || path.basename(file)), rule: 'install-script', message: 'Lifecycle script "' + k + '" runs automatically on install: ' + String(scripts[k]).slice(0, 160) });
  }
  if (Object.keys(scripts).length && (scripts.prepublishOnly || scripts.preinstall || scripts.install || scripts.postinstall)) {
    deps.push({ ecosystem: 'npm', name: String(j.name || '(package)'), spec: String(j.version || ''), scope: 'self', manifest: file });
  }
}
function parseRequirements(file, issues, deps) {
  const raw = readManifestText(file); if (raw == null) return;
  for (const line of raw.split(/\r?\n/)) {
    const s = line.replace(/#.*$/, '').trim(); if (!s || s.startsWith('-')) continue;
    const m = s.match(/^([A-Za-z0-9_.-]+)\s*(.*)$/); if (!m) continue;
    const name = m[1]; const spec = m[2].trim();
    deps.push({ ecosystem: 'PyPI', name, spec: spec || '*', scope: 'requirements', manifest: file });
    if (!spec || spec === '*') issues.push({ severity: 'medium', dependency: name, spec: spec || '*', rule: 'unpinned', message: 'Requirement without a version pin.' });
    if (/(git\+|https?:\/\/|file:)/i.test(spec)) issues.push({ severity: 'high', dependency: name, spec, rule: 'remote-source', message: 'Requirement installs from a URL/git/file source.' });
    checkDepSpec(name, spec, issues);
  }
}
function parsePyproject(file, issues, deps) {
  const raw = readManifestText(file); if (raw == null) return;
  const m = raw.match(/dependencies\s*=\s*\[([\s\S]*?)\]/);
  if (!m) return;
  for (const q of m[1].matchAll(/["']([^"']+)["']/g)) {
    const s = q[1].trim(); const dm = s.match(/^([A-Za-z0-9_.-]+)\s*(.*)$/); if (!dm) continue;
    deps.push({ ecosystem: 'PyPI', name: dm[1], spec: dm[2].trim() || '*', scope: 'pyproject', manifest: file });
    if (!dm[2].trim()) issues.push({ severity: 'medium', dependency: dm[1], rule: 'unpinned', message: 'Dependency without a version pin in pyproject.toml.' });
    checkDepSpec(dm[1], dm[2], issues);
  }
}
function parseGoMod(file, issues, deps) {
  const raw = readManifestText(file); if (raw == null) return;
  for (const m of raw.matchAll(/^\s*([A-Za-z0-9_.\-/]+)\s+(v[0-9][^\s]*)/gm)) {
    deps.push({ ecosystem: 'Go', name: m[1], spec: m[2], scope: 'gomod', manifest: file });
  }
}
function parseCargo(file, issues, deps) {
  const raw = readManifestText(file); if (raw == null) return;
  let inDeps = false;
  for (const line of raw.split(/\r?\n/)) {
    if (/^\s*\[dependencies\]/.test(line)) { inDeps = true; continue; }
    if (/^\s*\[/.test(line)) { inDeps = false; continue; }
    if (!inDeps) continue;
    const m = line.match(/^\s*([A-Za-z0-9_-]+)\s*=\s*["']([^"']+)["']/);
    if (m) { deps.push({ ecosystem: 'crates.io', name: m[1], spec: m[2], scope: 'cargo', manifest: file }); if (m[2] === '*') issues.push({ severity: 'medium', dependency: m[1], rule: 'unpinned', message: 'Wildcard crate version.' }); }
  }
}
function walkManifests(root, containRoot = root) {
  const out = []; let count = 0;
  const names = ['package.json', 'requirements.txt', 'pyproject.toml', 'go.mod', 'Cargo.toml'];
  function walk(dir, depth) {
    if (depth > 4 || count > 500) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of ents) {
      if (SKIP.has(ent.name) || ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!insideAnyRoot(full, [containRoot])) continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && names.includes(ent.name)) {
        if (!insideAnyRoot(full, [containRoot]) || checkReadableTarget(full, [containRoot])) continue;
        out.push(full); count += 1;
      }
    }
  }
  walk(root, 0);
  return out;
}
function auditRoot(root, target) {
  const deps = []; const issues = [];
  let files;
  if (target) {
    const abs = path.resolve(root, target);
    const relTarget = path.relative(root, abs);
    if (relTarget.startsWith('..') || path.isAbsolute(relTarget)) return { error: 'path outside project root' };
    if (!insideAnyRoot(abs, [root])) return { error: 'path outside project root' };
    const guard = checkReadableTarget(abs, [root]);
    if (guard) return { error: guard };
    let st; try { st = fs.lstatSync(abs); } catch (_) { return { error: 'path not found: ' + target }; }
    if (st.isSymbolicLink()) return { error: 'path outside project root' };
    files = st.isDirectory() ? walkManifests(abs, root) : (st.isFile() ? [abs] : []);
  } else files = walkManifests(root, root);
  for (const f of files) {
    const base = path.basename(f).toLowerCase();
    if (base === 'package.json') parsePackageJson(f, issues, deps);
    else if (base === 'requirements.txt') parseRequirements(f, issues, deps);
    else if (base === 'pyproject.toml') parsePyproject(f, issues, deps);
    else if (base === 'go.mod') parseGoMod(f, issues, deps);
    else if (base === 'cargo.toml') parseCargo(f, issues, deps);
  }
  const sev = { critical: 4, high: 3, medium: 2, low: 1 };
  const riskScore = Math.min(100, issues.reduce((s, i) => s + (sev[i.severity] || 1) * 6, 0));
  const byRule = {}; for (const i of issues) byRule[i.rule] = (byRule[i.rule] || 0) + 1;
  return {
    ok: true, root, manifests: files.length, dependencies: deps.length,
    uniquePackages: new Set(deps.map((d) => d.ecosystem + ':' + d.name)).size,
    issues: issues.slice(0, 500), issueTotal: issues.length, byRule, riskScore,
    risk: riskScore >= 60 ? 'high' : riskScore >= 25 ? 'medium' : riskScore > 0 ? 'low' : 'none',
  };
}

async function fetchJson(url, opts = {}) {
  const MAX_BODY = 2 * 1024 * 1024;
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), opts.timeoutMs || 12000);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal });
    let txt;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = []; let total = 0; let tooLarge = false;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          if (total + value.length > MAX_BODY) { tooLarge = true; try { await reader.cancel(); } catch (_) { /* ignore */ } break; }
          chunks.push(Buffer.from(value)); total += value.length;
        }
      } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
      if (tooLarge) return { ok: false, status: res.status, error: 'response too large (max 2 MB)' };
      txt = Buffer.concat(chunks).toString('utf8');
    } else {
      txt = await res.text();
      if (txt.length > MAX_BODY) txt = txt.slice(0, MAX_BODY);
    }
    let body; try { body = JSON.parse(txt); } catch (_) { body = null; }
    return { ok: res.ok, status: res.status, body, text: txt.slice(0, 2000) };
  } catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
  finally { clearTimeout(t); }
}
async function osvQuery(name, ecosystem, version) {
  const payload = { package: { name, ecosystem } };
  if (version && version !== '*') payload.version = String(version).replace(/^[~^<>= ]+/, '');
  const r = await fetchJson('https://api.osv.dev/v1/query', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  if (!r.ok) return { error: r.error || ('OSV HTTP ' + r.status), name, ecosystem };
  const vulns = (r.body && r.body.vulns) || [];
  return {
    ok: true, name, ecosystem, version: payload.version || null, total: vulns.length,
    vulnerabilities: vulns.slice(0, 50).map((v) => ({
      id: v.id, aliases: v.aliases || [], summary: v.summary || '', severity: (v.severity && v.severity[0] && v.severity[0].score) || v.database_specific?.severity || '',
      published: v.published || '', modified: v.modified || '',
      fixed: [...new Set((v.affected || []).flatMap((a) => (a.ranges || []).flatMap((rg) => (rg.events || []).filter((e) => e.fixed).map((e) => e.fixed))))].slice(0, 8),
    })),
  };
}

function createDepsAuditAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const root = path.resolve((cfg && cfg.cwd) || ctx.projectDir || process.cwd());
  const tools = [
    {
      name: 'audit_manifest', description: 'Offline supply-chain audit of project manifests (package.json, requirements.txt, pyproject.toml, go.mod, Cargo.toml): unpinned/remote dependencies, install hooks, typosquat candidates and a risk score. Optional path filter.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const res = auditRoot(root, a && a.path ? String(a.path) : null);
        if (res.error) return errResult(res.error);
        return jsonText(res);
      },
    },
    {
      name: 'query_osv', description: 'Query OSV (api.osv.dev) for known vulnerabilities affecting a package/version (ecosystem: npm, PyPI, Go, crates.io, Maven, NuGet, RubyGems).',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, ecosystem: { type: 'string' }, version: { type: 'string' } }, required: ['name'] },
      handler: async (a) => {
        if (!a || !a.name) return errResult('name is required');
        const res = await osvQuery(String(a.name), String(a.ecosystem || 'npm'), a.version ? String(a.version) : '');
        if (res.error) return errResult(res.error);
        return jsonText(res);
      },
    },
    {
      name: 'audit_lockfile', description: 'Audit package-lock.json offline: package count, integrity coverage and install-script packages. Optional path filter.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const lockPath = a && a.path ? path.resolve(root, String(a.path)) : path.join(root, 'package-lock.json');
        const rel = path.relative(root, lockPath);
        if (rel.startsWith('..') || path.isAbsolute(rel)) return errResult('path outside project root');
        const lockGuard = checkReadableTarget(lockPath, [root]);
        if (lockGuard) return errResult(lockGuard);
        let lockText;
        try {
          const st = fs.lstatSync(lockPath);
          if (!st.isFile() || st.isSymbolicLink()) return errResult('refusing to read a non-regular lockfile (symlink/directory)');
          if (st.size > 5 * 1024 * 1024) return errResult('lockfile too large (max 5 MB)');
          lockText = fs.readFileSync(lockPath, 'utf8');
        } catch (e) { return errResult('cannot read lockfile: ' + e.message); }
        let lock;
        try { lock = JSON.parse(lockText); } catch (e) { return errResult('cannot read lockfile: ' + e.message); }
        const pkgs = lock && lock.packages && typeof lock.packages === 'object' ? lock.packages : {};
        const entries = Object.entries(pkgs).filter(([k]) => k !== '');
        const withIntegrity = entries.filter(([, v]) => v && v.integrity).length;
        const withInstall = entries.filter(([, v]) => v && v.hasInstallScript).map(([k]) => k.replace(/^node_modules\//, ''));
        return jsonText({
          ok: true, path: lockPath, lockfileVersion: lock.lockfileVersion || null,
          name: lock.name || null, version: lock.version || null,
          total: entries.length, withIntegrity,
          integrityPct: entries.length ? Math.round((withIntegrity / entries.length) * 1000) / 10 : 100,
          installScriptCount: withInstall.length, withInstallScripts: withInstall.slice(0, 50),
        });
      },
    },
    {
      name: 'audit_package', description: 'Package risk profile: registry metadata (npm or PyPI) + OSV advisories + heuristic flags (install scripts, maintainers, license, deprecated, age).',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, ecosystem: { type: 'string', enum: ['npm', 'PyPI'] }, version: { type: 'string' } }, required: ['name'] },
      handler: async (a) => {
        const name = String(a && a.name || '').trim(); if (!name) return errResult('name is required');
        const eco = String(a.ecosystem || 'npm'); const version = a.version ? String(a.version) : '';
        const flags = []; let meta = null; let registry = null;
        if (eco === 'PyPI') {
          registry = 'https://pypi.org/pypi/' + encodeURIComponent(name) + '/json';
          const r = await fetchJson(registry);
          if (r.ok && r.body) {
            const info = r.body.info || {};
            const chosen = version && r.body.releases && r.body.releases[version] ? { version, files: r.body.releases[version] } : null;
            meta = {
              name: info.name || name, version: version || info.version, license: info.license || (info.classifiers || []).find((c) => c.startsWith('License ::')) || '',
              summary: info.summary || '', home: info.home_page || info.project_url || '', requiresPython: info.requires_python || '',
              classifiers: (info.classifiers || []).slice(0, 12), yanked: !!(chosen && chosen.files && chosen.files.every((f) => f.yanked)),
            };
            if (info.requires_dist && info.requires_dist.length) flags.push({ severity: 'info', rule: 'transitive-deps', message: String(info.requires_dist.length) + ' declared dependencies in metadata.' });
          } else flags.push({ severity: 'medium', rule: 'registry-lookup-failed', message: 'PyPI metadata unavailable: ' + (r.error || ('HTTP ' + r.status)) });
        } else {
          registry = 'https://registry.npmjs.org/' + encodeURIComponent(name).replace(/^%40/, '@');
          const r = await fetchJson(version ? registry + '/' + encodeURIComponent(version) : registry);
          if (r.ok && r.body) {
            const info = version ? r.body : (r.body['dist-tags'] && r.body.versions && r.body.versions[r.body['dist-tags'].latest]) || {};
            const scripts = info.scripts && typeof info.scripts === 'object' ? info.scripts : {};
            meta = {
              name: info.name || name, version: info.version || version, license: typeof info.license === 'string' ? info.license : (info.license && info.license.type) || '',
              description: info.description || '', deprecated: info.deprecated || '', repository: info.repository && (info.repository.url || info.repository) || '',
              maintainers: Array.isArray(info.maintainers) ? info.maintainers.map((m) => m.name || m) : [],
            };
            if (info.deprecated) flags.push({ severity: 'medium', rule: 'deprecated', message: 'Package/version is deprecated: ' + String(info.deprecated).slice(0, 160) });
            for (const k of LIFECYCLE_SCRIPTS) if (scripts[k]) flags.push({ severity: 'high', rule: 'install-script', message: 'Lifecycle script ' + k + ': ' + String(scripts[k]).slice(0, 160) });
            if (Array.isArray(info.maintainers) && info.maintainers.length <= 1) flags.push({ severity: 'medium', rule: 'single-maintainer', message: 'Published by a single maintainer; higher account-takeover impact.' });
            const created = r.body.time && r.body.time.created; if (created && (Date.now() - Date.parse(created)) < 30 * 86400000) flags.push({ severity: 'medium', rule: 'new-package', message: 'First published less than 30 days ago.' });
          } else flags.push({ severity: 'medium', rule: 'registry-lookup-failed', message: 'npm registry metadata unavailable: ' + (r.error || ('HTTP ' + r.status)) });
        }
        const osv = await osvQuery(name, eco, version || (meta && meta.version) || '');
        const lic = meta && meta.license; const lc = licenseClass(lic);
        if (lc === 'strong-copyleft') flags.push({ severity: 'medium', rule: 'license-copyleft', message: 'Strong copyleft license: ' + lic });
        if (lc === 'unknown') flags.push({ severity: 'low', rule: 'license-unknown', message: 'License metadata missing/unknown.' });
        if (osv.ok && osv.total > 0) flags.push({ severity: 'high', rule: 'osv-vulnerabilities', message: osv.total + ' known advisories (OSV).' });
        const weight = flags.reduce((s, f) => s + ({ high: 4, medium: 2, low: 1 }[f.severity] || 0), 0);
        return jsonText({ ok: true, name, ecosystem: eco, registry, metadata: meta, osv: osv.ok ? { total: osv.total, vulnerabilities: osv.vulnerabilities } : { error: osv.error }, flags, risk: weight >= 6 ? 'high' : weight >= 3 ? 'medium' : weight > 0 ? 'low' : 'none' });
      },
    },
    {
      name: 'scan_install_scripts', description: 'Scan local package.json and installed node_modules packages for install-lifecycle scripts (preinstall/install/postinstall/prepare).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const base = path.resolve(root, (a && a.path) || '.');
        const relBase = path.relative(root, base);
        if (relBase.startsWith('..') || path.isAbsolute(relBase) || !insideAnyRoot(base, [root])) return errResult('path outside project root');
        const hits = [];
        const readPkg = (f) => { if (checkReadableTarget(f, [root])) return; try { const st = fs.lstatSync(f); if (!st.isFile() || st.isSymbolicLink() || st.size > 2 * 1024 * 1024) return; const j = JSON.parse(fs.readFileSync(f, 'utf8')); const sc = {}; for (const k of LIFECYCLE_SCRIPTS) if (j.scripts && j.scripts[k]) sc[k] = String(j.scripts[k]).slice(0, 200); if (Object.keys(sc).length) hits.push({ path: path.relative(base, f).replace(/\\/g, '/'), name: j.name || '', version: j.version || '', scripts: sc }); } catch (_) { /* ignore */ } };
        readPkg(path.join(base, 'package.json'));
        const nm = path.join(base, 'node_modules'); let dirs = [];
        try { dirs = fs.readdirSync(nm, { withFileTypes: true }); } catch (_) { dirs = []; }
        for (const ent of dirs) {
          if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
          if (ent.name.startsWith('@')) {
            let scopes = []; try { scopes = fs.readdirSync(path.join(nm, ent.name), { withFileTypes: true }); } catch (_) { continue; }
            for (const s of scopes) if (s.isDirectory()) readPkg(path.join(nm, ent.name, s.name, 'package.json'));
          } else readPkg(path.join(nm, ent.name, 'package.json'));
        }
        const limit = clamp(a && a.limit || 100, 1, 1000);
        return jsonText({ ok: true, base, total: hits.length, packages: hits.slice(0, limit) });
      },
    },
    {
      name: 'license_audit', description: 'Summarize dependency licenses from local package.json and installed node_modules (flags strong/weak copyleft and unknown licenses).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const base = path.resolve(root, (a && a.path) || '.');
        const relBase = path.relative(root, base);
        if (relBase.startsWith('..') || path.isAbsolute(relBase) || !insideAnyRoot(base, [root])) return errResult('path outside project root');
        const counts = {}; const flagged = []; let scanned = 0;
        const readLic = (f) => {
          if (checkReadableTarget(f, [root])) return;
          let j; try { const st = fs.lstatSync(f); if (!st.isFile() || st.isSymbolicLink() || st.size > 2 * 1024 * 1024) return; j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return; }
          const lic = typeof j.license === 'string' ? j.license : (j.license && j.license.type) || (Array.isArray(j.licenses) ? j.licenses.map((l) => l.type || l).join(' OR ') : '') || '';
          const cls = licenseClass(lic); counts[cls] = (counts[cls] || 0) + 1; scanned += 1;
          if (cls === 'strong-copyleft' || cls === 'unknown' || cls === 'weak-copyleft') flagged.push({ name: j.name || '', version: j.version || '', license: lic || '(missing)', class: cls, path: path.relative(base, f).replace(/\\/g, '/') });
        };
        readLic(path.join(base, 'package.json'));
        const nm = path.join(base, 'node_modules'); let dirs = [];
        try { dirs = fs.readdirSync(nm, { withFileTypes: true }); } catch (_) { dirs = []; }
        for (const ent of dirs) {
          if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
          if (ent.name.startsWith('@')) {
            let scopes = []; try { scopes = fs.readdirSync(path.join(nm, ent.name), { withFileTypes: true }); } catch (_) { continue; }
            for (const s of scopes) if (s.isDirectory()) readLic(path.join(nm, ent.name, s.name, 'package.json'));
          } else readLic(path.join(nm, ent.name, 'package.json'));
        }
        const limit = clamp(a && a.limit || 100, 1, 1000);
        return jsonText({ ok: true, base, scanned, counts, flaggedTotal: flagged.length, flagged: flagged.slice(0, limit) });
      },
    },
    {
      name: 'sbom', description: 'Generate an offline CycloneDX 1.5-lite JSON SBOM from package-lock.json (bomFormat, components with purl/hashes/licenses). Read-only.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxComponents: { type: 'number' }, includeDev: { type: 'boolean' } } },
      handler: async (a) => {
        const lockPath = a && a.path ? path.resolve(root, String(a.path)) : path.join(root, 'package-lock.json');
        const rel = path.relative(root, lockPath);
        if (rel.startsWith('..') || path.isAbsolute(rel)) return errResult('path outside project root');
        const sbomGuard = checkReadableTarget(lockPath, [root]);
        if (sbomGuard) return errResult(sbomGuard);
        let sbomText;
        try {
          const st = fs.lstatSync(lockPath);
          if (!st.isFile() || st.isSymbolicLink()) return errResult('refusing to read a non-regular lockfile (symlink/directory)');
          if (st.size > 5 * 1024 * 1024) return errResult('lockfile too large (max 5 MB)');
          sbomText = fs.readFileSync(lockPath, 'utf8');
        } catch (e) { return errResult('cannot read lockfile: ' + e.message); }
        let lock;
        try { lock = JSON.parse(sbomText); } catch (e) { return errResult('cannot read lockfile: ' + e.message); }
        const pkgs = lock && lock.packages && typeof lock.packages === 'object' ? lock.packages : {};
        const maxComponents = clamp((a && a.maxComponents) || 1000, 1, 5000);
        const components = [];
        for (const [k, v] of Object.entries(pkgs)) {
          if (!k || k === '' || components.length >= maxComponents) continue;
          const name = k.replace(/^.*node_modules\//, '');
          if (!name) continue;
          if (a && a.includeDev === false && v && v.dev === true) continue;
          const version = (v && v.version) || null;
          if (!version) continue;
          const comp = {
            type: 'library', name, version,
            purl: 'pkg:npm/' + name + '@' + version,
          };
          if (v.integrity && /^(sha512|sha1)-/.test(String(v.integrity))) {
            const [alg, b64] = String(v.integrity).split('-');
            comp.hashes = [{ alg, content: Buffer.from(String(b64 || ''), 'base64').toString('hex') }];
          }
          if (v.license) comp.licenses = [{ license: { name: String(v.license) } }];
          else if (v.licenses && Array.isArray(v.licenses) && v.licenses.length) comp.licenses = v.licenses.map((l) => ({ license: { name: String(l) } }));
          if (v.dev === true) comp.scope = 'optional';
          if (v.hasInstallScript === true) comp.properties = [{ name: 'marina:installScript', value: 'true' }];
          components.push(comp);
        }
        const bom = {
          bomFormat: 'CycloneDX', specVersion: '1.5', serialNumber: 'urn:uuid:' + require('node:crypto').randomUUID(),
          version: 1,
          metadata: {
            timestamp: new Date().toISOString(),
            tools: { components: [{ type: 'application', name: 'Marina', version: VERSION, purl: 'pkg:generic/marina@' + VERSION }] },
            component: { type: 'application', name: lock.name || path.basename(root), version: lock.version || '0.0.0' },
          },
          components,
        };
        return jsonText({ ok: true, path: lockPath, truncated: components.length >= maxComponents, componentCount: components.length, bom });
      },
    },
  ];
  function prompts() {
    return [{ name: 'audit_dependencies', description: 'Audit project dependencies: supply-chain risks, licenses, lockfile integrity and known advisories', arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'audit_dependencies') return null;
    const text = 'Audit this project dependencies using Marina deps-audit tools:\n\n1. audit_manifest — unpinned/remote deps, install hooks, typosquat risks.\n2. audit_lockfile — integrity coverage and install-script packages.\n3. license_audit — summarize licenses and flag copyleft/unknown ones.\n4. For any suspicious package, audit_package for its risk profile and advisories.\nReport findings by severity with concrete package names; do not change dependencies unless the user asks.';
    return { description: 'Guided dependency supply-chain audit', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return { id: 'deps-audit', tools, prompts, getPrompt };
}

module.exports = { createDepsAuditAdapter, licenseClass, checkDepSpec, auditRoot };
