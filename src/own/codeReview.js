'use strict';
/**
 * Code review adapter (Marina own, MIT): clean-room graph-based change review.
 * Builds a lightweight import/symbol graph of the project and answers the
 * questions the classic code-review prompts ask — what changed, what
 * it affects, where the test gaps are, architecture communities, and a
 * risk-scored pre-commit/pre-merge review. Read-only; no third-party code.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { text, errResult } = require('./filesystem');
const { extractSymbols } = require('./semantic');

const execFileP = promisify(execFile);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', 'target', '.next', '.cache', '.venv', 'vendor']);
const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.java', '.dart', '.rb', '.php', '.cs', '.scala']);
const MAX_FILES = 4000;
const MAX_BYTES = 400000;

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
/** Reject option-like refs so a user-supplied base can never become a git flag (e.g. --output=<path> file write) when concatenated into `<base>...HEAD`. Same rule as the git-own adapter. */
function refOk(v) { const s = String(v || '').trim(); return s && !s.startsWith('-') && /^[A-Za-z0-9._/@{}~^:+-]+$/.test(s) ? s : null; }
function normRel(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''); }
function groupOf(rel) {
  const parts = normRel(rel).split('/');
  return parts.length > 1 ? parts[0] : 'root';
}
function isTestFile(rel) {
  const base = path.basename(rel).toLowerCase();
  return /\.test\.[^.]+$/.test(base) || /^test_/.test(base) || /_test\.[^.]+$/.test(base) || rel.includes('__tests__/') || /(^|\/)tests?\//.test(normRel(rel));
}

function walkFiles(root) {
  const out = [];
  let truncated = false;
  function walk(dir) {
    if (out.length >= MAX_FILES) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (out.length >= MAX_FILES) break;
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        walk(abs);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!CODE_EXTS.has(ext)) continue;
        let st; try { st = fs.statSync(abs); } catch (_) { continue; }
        if (st.size <= 0 || st.size > MAX_BYTES) continue;
        out.push({ abs, rel: normRel(path.relative(root, abs)), ext, size: st.size });
      }
    }
  }
  walk(root);
  truncated = out.length >= MAX_FILES;
  return { files: out, truncated };
}

function readText(abs) {
  try {
    const content = fs.readFileSync(abs, 'utf8');
    return content.includes('\u0000') ? '' : content;
  } catch (_) { return ''; }
}

function makeFileLookup(fileSet, lowerMap) {
  return (candidate) => {
    if (fileSet.has(candidate)) return candidate;
    if (lowerMap) {
      const hit = lowerMap.get(String(candidate).toLowerCase());
      if (hit) return hit;
    }
    return null;
  };
}

function resolveImport(fromRel, spec, fileSet, lowerMap) {
  if (!spec || !spec.startsWith('.')) return null;
  const lookup = makeFileLookup(fileSet, lowerMap);
  const baseDir = path.posix.dirname(fromRel);
  const joined = path.posix.normalize(path.posix.join(baseDir, spec));
  // TypeScript ESM often writes './foo.js' for foo.ts: retry the extension-swapped stem.
  const stem = joined.replace(/\.(js|mjs|cjs)$/, '');
  const bases = stem === joined ? [joined] : [joined, stem];
  const exts = ['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.py', '.d.ts'];
  const indexExts = ['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.py'];
  for (const b of bases) {
    let hit = lookup(b);
    if (hit) return hit;
    for (const e of exts) { hit = lookup(b + e); if (hit) return hit; }
    for (const e of indexExts) { hit = lookup(b + '/index' + e); if (hit) return hit; }
  }
  return null; // unresolved: no phantom graph node
}

function resolvePythonImport(fromRel, spec, fileSet, lowerMap) {
  const lookup = makeFileLookup(fileSet, lowerMap);
  const fromDir = path.posix.dirname(fromRel);
  let roots;
  if (spec.startsWith('.')) {
    const dots = (spec.match(/^\.+/) || [''])[0].length;
    let dir = fromDir;
    for (let k = 1; k < dots; k++) {
      const parent = path.posix.dirname(dir);
      dir = parent === '.' ? '' : parent;
    }
    roots = [dir];
  } else {
    roots = ['', fromDir].filter((v, i, a) => a.indexOf(v) === i);
  }
  const rest = spec.replace(/^\.+/, '').replace(/\./g, '/');
  for (const rootDir of roots) {
    const joined = rest ? path.posix.normalize(path.posix.join(rootDir || '.', rest)) : (rootDir || '.');
    const candidates = joined === '.' || joined === ''
      ? ['__init__.py']
      : [joined + '.py', joined + '/__init__.py', joined];
    for (const c of candidates) {
      const hit = lookup(path.posix.normalize(c));
      if (hit) return hit;
    }
  }
  return null;
}

function stripComments(content, isPython) {
  const src = String(content || '');
  let out = '';
  let quote = null;
  let block = false;
  let line = false;
  let regex = false;
  let inClass = false;
  let prevSig = '';
  const REGEX_AFTER = '(=,:[!&|?;{}+-*%<>^~';
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (line) {
      if (c === '\n') { line = false; out += c; }
      continue;
    }
    if (block) {
      if (c === '*' && n === '/') { block = false; i++; }
      else if (c === '\n') out += c;
      continue;
    }
    if (regex) {
      out += c;
      if (c === '\\' && i + 1 < src.length) { out += src[++i]; continue; }
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { regex = false; prevSig = '/'; }
      continue;
    }
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < src.length) { out += src[++i]; continue; }
      if (c === quote) { quote = null; prevSig = c; }
      continue;
    }
    if (isPython && c === '#') { line = true; out += ' '; continue; }
    if (c === '/' && n === '/') { line = true; out += ' '; i++; continue; }
    if (c === '/' && n === '*') { block = true; out += ' '; i++; continue; }
    if (c === '/' && (prevSig === '' || REGEX_AFTER.includes(prevSig) || /(?:return|typeof|case|in|of|new|delete|void|instanceof)$/.test(out.trimEnd()))) { regex = true; out += c; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; out += c; continue; }
    out += c;
    if (!/\s/.test(c)) prevSig = c;
  }
  return out;
}

function filesWithDirSuffix(fileSet, suffixDir, ext) {
  const hits = [];
  for (const f of fileSet) {
    if (ext && !f.toLowerCase().endsWith(ext)) continue;
    const d = path.posix.dirname(f);
    if (d === suffixDir || d.endsWith('/' + suffixDir)) hits.push(f);
  }
  return hits.sort();
}

function resolveGoImport(spec, fileSet, goModule, allModules) {
  if (!spec || spec === 'C') return [];
  const specSegs = String(spec).split('/').filter(Boolean);
  if (!specSegs.length) return [];
  const modPath = typeof goModule === 'string' ? goModule : (goModule && goModule.module) || null;
  const modRoot = (goModule && typeof goModule === 'object' && goModule.rootDir) || '';
  const exactInModule = (rootDir, relSegs) => {
    const exactDir = relSegs.length ? (rootDir ? rootDir + '/' + relSegs.join('/') : relSegs.join('/')) : (rootDir || '.');
    return [...fileSet].filter((f) => f.toLowerCase().endsWith('.go') && path.posix.dirname(f) === exactDir).sort();
  };
  const tryModuleRel = (rootDir, rel) => {
    const relStripped = rel.length && /^v\d+$/.test(rel[rel.length - 1]) ? rel.slice(0, -1) : rel;
    const seen = new Set();
    for (const cand of [rel, relStripped]) {
      if (!cand.length && rel.length) continue; // never collapse a /vN subpackage onto the root package
      const key = cand.join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      const exact = exactInModule(rootDir, cand);
      if (exact.length) return exact;
    }
    return [];
  };
  let matchedAnyModule = false;
  if (modPath) {
    // Own-module imports: compare against the raw module path first (go.mod may
    // itself end in /vN). Try unstripped rel first, then /vN-stripped.
    const modSegs = String(modPath).split('/').filter(Boolean);
    const isModule = modSegs.length && modSegs.every((s, i) => specSegs[i] === s);
    if (isModule) {
      matchedAnyModule = true;
      const hits = tryModuleRel(modRoot, specSegs.slice(modSegs.length));
      if (hits.length) return hits;
      // Own-module miss: fall through to cross-module trials below (a relocated
      // nested module may own this import path) before giving up.
    }
  }
  if (allModules && allModules.size) {
    // Cross-module imports: try every collected module (longest prefix first).
    const mods = [...allModules.entries()]
      .map(([rootDir, mp]) => ({ rootDir, segs: String(mp).split('/').filter(Boolean) }))
      .sort((a, b) => b.segs.length - a.segs.length);
    for (const m of mods) {
      if (m.segs.length && m.segs.every((s, i) => specSegs[i] === s)) {
        matchedAnyModule = true;
        const hits = tryModuleRel(m.rootDir, specSegs.slice(m.segs.length));
        if (hits.length) return hits;
      }
    }
  }
  // Any collected module path matched but no package dir hit: authoritative
  // miss — do not fall through to suffix search (phantom edges).
  if (matchedAnyModule) return [];
  const stripV = (arr) => (arr.length > 1 && /^v\d+$/.test(arr[arr.length - 1]) ? arr.slice(0, -1) : arr);
  const segs = stripV(specSegs);
  const dotted = segs[0].includes('.');
  // Longest import-path suffix matching a local directory (package = its .go
  // files). Dotless paths (local modules like myapp/internal/foo) require at
  // least two segments so stdlib singles (fmt, os) never match; the same
  // two-segment floor applies to external imports from a known-module file.
  for (let k = segs.length; k >= 1; k--) {
    if (k < 2 && (!dotted || modPath)) break;
    const hits = filesWithDirSuffix(fileSet, segs.slice(segs.length - k).join('/'), '.go');
    if (hits.length) return hits;
  }
  return [];
}

function rustModuleDir(fromRel) {
  const dir = path.posix.dirname(fromRel);
  const base = path.posix.basename(fromRel);
  const stem = base.replace(/\.rs$/i, '').toLowerCase();
  if (stem === 'mod') return dir;
  if ((stem === 'lib' || stem === 'main') && (dir === '.' || path.posix.basename(dir) === 'src')) return dir;
  if (stem === 'main') {
    const segs = dir.split('/');
    // src/bin/main.rs and src/bin/<name>/main.rs are each their own crate root.
    if (segs.length >= 2 && segs[segs.length - 1] === 'bin' && segs[segs.length - 2] === 'src') return dir;
    if (segs.length >= 3 && segs[segs.length - 2] === 'bin' && segs[segs.length - 3] === 'src') return dir;
  }
  return (dir === '.' ? '' : dir + '/') + base.replace(/\.rs$/i, '');
}

function resolveRustPath(modulePathSegs, lookup) {
  const joined = path.posix.normalize(modulePathSegs.filter(Boolean).join('/'));
  if (!joined || joined === '.') return null;
  return lookup(joined + '.rs') || lookup(joined + '/mod.rs');
}

function resolveRustMod(fromRel, name, lookup) {
  const dir = rustModuleDir(fromRel);
  const joined = dir && dir !== '.' ? dir + '/' + name : name;
  return lookup(joined + '.rs') || lookup(joined + '/mod.rs');
}

function resolveRustUse(fromRel, spec, lookup) {
  let segs = String(spec).split('::').filter(Boolean);
  if (segs[segs.length - 1] === '*') segs = segs.slice(0, -1); // glob: resolve the module itself
  if (!segs.length) return null;
  let baseSegs;
  let itemSegs;
  if (segs[0] === 'crate') {
    const parts = fromRel.split('/');
    const srcIdx = parts.indexOf('src');
    if (srcIdx < 0) return null;
    if (parts[srcIdx + 1] === 'bin' && parts.length > srcIdx + 3) baseSegs = parts.slice(0, srcIdx + 3); // src/bin/<name>/... binary crate
    else if (parts[srcIdx + 1] === 'bin') baseSegs = parts.slice(0, srcIdx + 2); // src/bin/<file>.rs binary crate
    else baseSegs = parts.slice(0, srcIdx + 1);
    itemSegs = segs.slice(1);
  } else if (segs[0] === 'self') {
    baseSegs = [rustModuleDir(fromRel)];
    itemSegs = segs.slice(1);
  } else if (segs[0] === 'super') {
    let ups = 0;
    while (segs[ups] === 'super') ups++;
    let dir = rustModuleDir(fromRel);
    for (let i = 0; i < ups; i++) dir = path.posix.dirname(dir);
    baseSegs = [dir];
    itemSegs = segs.slice(ups);
  } else {
    return null; // external crate path: not a local file edge
  }
  // Longest existing prefix wins: crate::foo::Bar defined in foo.rs resolves
  // via the parent module file even though foo/Bar.rs does not exist.
  for (let k = itemSegs.length; k >= 1; k--) {
    const cand = [...baseSegs, ...itemSegs.slice(0, k)].filter((s) => s && s !== '.');
    const hit = resolveRustPath(cand, lookup);
    if (hit) return hit;
  }
  return null;
}

function splitTopLevelCommas(s) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === ',' && depth === 0) { parts.push(s.slice(start, i)); start = i + 1; }
  }
  parts.push(s.slice(start));
  return parts;
}

function expandRustUseBody(bodyIn) {
  const body = String(bodyIn || '').replace(/\s*::\s*/g, '::'); // spaced groups: crate :: foo :: { Bar }
  const idx = body.indexOf('::{');
  if (idx < 0) return [body.split(/\s+as\s+/)[0].trim().replace(/\s+/g, '')];
  let depth = 0;
  let end = -1;
  for (let i = idx + 2; i < body.length; i++) {
    if (body[i] === '{') depth++;
    else if (body[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) return [body];
  const prefix = body.slice(0, idx).trim();
  const inner = body.slice(idx + 3, end);
  const suffix = body.slice(end + 1).trim(); // usually '' (post-group suffix is invalid Rust; kept for completeness)
  const out = [];
  for (const rawItem of splitTopLevelCommas(inner)) {
    const item = rawItem.trim();
    if (!item) continue;
    const leaf = item.split(/\s+as\s+/)[0].trim().replace(/\s+/g, '');
    if (leaf === 'self') out.push(prefix);
    else if (leaf === '*') out.push(prefix + '::*');
    else out.push(...expandRustUseBody(prefix + '::' + leaf));
  }
  return suffix ? out.map((s) => s + suffix) : out;
}

function resolveJavaImport(spec, fileSet) {
  const out = [];
  if (spec.endsWith('.*')) {
    const dirPath = spec.slice(0, -2).replace(/\./g, '/');
    for (const f of fileSet) {
      if (!f.toLowerCase().endsWith('.java')) continue;
      const d = path.posix.dirname(f);
      if (d === dirPath || d.toLowerCase().endsWith('/' + dirPath.toLowerCase())) out.push(f);
    }
  } else {
    // Prefer an exact package-path match; fall back to progressively shorter
    // prefixes so nested types (com.Foo.Bar) and static members
    // (com.Foo.CONST) resolve to the enclosing com/Foo.java.
    const segs = spec.split('.').filter(Boolean);
    for (let k = segs.length; k >= 1; k--) {
      const p = segs.slice(0, k).join('/') + '.java';
      const exact = [...fileSet].filter((f) => f === p);
      if (exact.length) return exact.sort();
      const suffix = [...fileSet].filter((f) => f.toLowerCase().endsWith('/' + p.toLowerCase()));
      if (suffix.length) return [...new Set(suffix)].sort();
    }
    return [];
  }
  return [...new Set(out)].sort();
}

function importsOf(content, fromRel, fileSet, lowerMap, goModule, allGoModules) {
  const ext = path.posix.extname(fromRel).toLowerCase();
  const clean = stripComments(content, ext === '.py');
  const out = new Set();
  const patterns = [
    /(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /from\s+['"](\.[^'"]+)['"]/g,
  ];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(clean))) {
      const resolved = resolveImport(fromRel, m[1], fileSet, lowerMap);
      if (resolved) out.add(resolved); // self-imports kept: they are real cycles
    }
  }
  if (ext === '.go') {
    const specs = new Set();
    let m;
    const single = /^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm;
    while ((m = single.exec(clean))) specs.add(m[1]);
    const block = /^\s*import\s*\(([\s\S]*?)\)/m.exec(clean);
    if (block) {
      const inner = /(?:^|;)\s*(?:[\w.]+\s+)?"([^"]+)"/gm;
      let b;
      while ((b = inner.exec(block[1]))) specs.add(b[1]);
    }
    for (const spec of specs) for (const r of resolveGoImport(spec, fileSet, goModule, allGoModules)) out.add(r);
  }
  if (ext === '.rs') {
    const lookup = makeFileLookup(fileSet, lowerMap);
    let m;
    const modRe = /^\s*(?:pub\s*(?:\([^)]*\)\s*)?)?mod\s+([A-Za-z_][\w]*)\s*;/gm;
    while ((m = modRe.exec(clean))) {
      const resolved = resolveRustMod(fromRel, m[1], lookup);
      if (resolved) out.add(resolved);
    }
    const useRe = /^\s*(?:pub\s*(?:\([^)]*\)\s*)?)?use\s+([^;]+);/gm;
    while ((m = useRe.exec(clean))) {
      for (const specText of expandRustUseBody(m[1].trim())) {
        const resolved = resolveRustUse(fromRel, specText, lookup);
        if (resolved) out.add(resolved);
      }
    }
  }
  if (ext === '.java') {
    let m;
    const re = /^\s*import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;/gm;
    while ((m = re.exec(clean))) for (const r of resolveJavaImport(m[1], fileSet)) out.add(r);
  }
  if (ext === '.py') {
    for (const re of [/from\s+([.\w]+)\s+import\b/g, /^\s*import\s+([.\w]+)/gm]) {
      let m;
      while ((m = re.exec(clean))) {
        const resolved = resolvePythonImport(fromRel, m[1], fileSet, lowerMap);
        if (resolved) out.add(resolved);
      }
    }
  }
  return [...out];
}

function collectGoModules(root) {
  const map = new Map();
  let visited = 0;
  let stopped = false;
  let depthLimited = false;
  (function walk(dir, rel, depth) {
    if (depth > 8) { depthLimited = true; return; }
    if (stopped) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of entries) {
      if (stopped) return;
      if (++visited > 30000) { stopped = true; return; }
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        walk(path.join(dir, ent.name), rel ? rel + '/' + ent.name : ent.name, depth + 1);
      } else if (ent.isFile() && ent.name === 'go.mod') {
        try {
          const mm = /^module\s+(\S+)/m.exec(fs.readFileSync(path.join(dir, ent.name), 'utf8') || '');
          if (mm) map.set(rel, mm[1]);
        } catch (_) { /* ignore */ }
      }
    }
  })(root, '', 0);
  map.truncated = stopped;
  map.depthLimited = depthLimited;
  return map;
}

function goModuleForFile(goModules, fromRel) {
  let dir = path.posix.dirname(fromRel);
  for (;;) {
    const key = dir === '.' ? '' : dir;
    if (goModules.has(key)) return { module: goModules.get(key), rootDir: key };
    if (key === '') return null;
    dir = path.posix.dirname(dir);
  }
}

function buildGraph(root) {
  const { files, truncated } = walkFiles(root);
  const fileSet = new Set(files.map((f) => f.rel));
  const lowerMap = new Map(files.map((f) => [f.rel.toLowerCase(), f.rel]));
  const imports = new Map();
  const importers = new Map();
  const symbols = new Map();
  const linesByExt = {};
  const goModules = collectGoModules(root);
  for (const f of files) {
    const content = readText(f.abs);
    linesByExt[f.ext] = (linesByExt[f.ext] || 0) + (content ? content.split(/\r?\n/).length : 0);
    const imps = importsOf(content, f.rel, fileSet, lowerMap, goModuleForFile(goModules, f.rel), goModules);
    imports.set(f.rel, imps);
    for (const t of imps) {
      if (!importers.has(t)) importers.set(t, []);
      importers.get(t).push(f.rel);
    }
    symbols.set(f.rel, content ? extractSymbols(content.split(/\r?\n/)) : []);
  }
  return { files, fileSet, imports, importers, symbols, linesByExt, truncated, goModulesTruncated: !!goModules.truncated, goModulesDepthLimited: !!goModules.depthLimited };
}

function findCycles(graph) {
  const cycles = [];
  const state = new Map(); // 0 unvisited, 1 visiting, 2 done
  const stack = [];
  function dfs(node) {
    if (cycles.length >= 10) return;
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.imports.get(node) || []) {
      if (cycles.length >= 10) break;
      const s = state.get(next) || 0;
      if (s === 1) {
        const idx = stack.indexOf(next);
        if (idx >= 0) cycles.push([...stack.slice(idx), next]);
      } else if (s === 0 && graph.fileSet.has(next)) {
        dfs(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  }
  for (const f of graph.files) {
    if (cycles.length >= 10) break;
    if (!state.get(f.rel)) dfs(f.rel);
  }
  return cycles;
}

function gitSafeEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

async function git(cwd, args) {
  try {
    // Global -c overrides (before the subcommand) + scrubbed GIT_* env, same as the
    // git-own adapter: a hostile repo's .git/config (core.fsmonitor hook, hooksPath,
    // external diff/pager commands) must never execute during read-only review.
    const safeArgs = ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...(args || [])];
    const { stdout } = await execFileP('git', safeArgs, { cwd, env: gitSafeEnv(), timeout: 15000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    return String(stdout || '');
  } catch (e) {
    const msg = String((e && e.stderr) || (e && e.message) || e).trim().split(/\r?\n/).pop() || 'git failed';
    throw new Error(msg);
  }
}

const prefixCache = new Map();
async function gitShowPrefix(cwd) {
  // Repo-root-relative prefix when cwd is a repo subdir (e.g. 'src/'), else ''.
  // Git path output is repo-root-relative; project-relative paths need it stripped.
  // Memoized per cwd (the prefix cannot change for a given directory in-process).
  const key = String(cwd || '');
  if (prefixCache.has(key)) return prefixCache.get(key);
  let result = '';
  try {
    const out = await git(cwd, ['rev-parse', '--show-prefix']);
    const p = String(out || '').trim().replace(/\\/g, '/');
    result = p ? (p.endsWith('/') ? p : p + '/') : '';
  } catch (_) { result = ''; }
  prefixCache.set(key, result);
  return result;
}

function parseNumstatZ(textOut, prefix) {
  // git --numstat -z: "<added>\t<deleted>\t<path>\0"; renames emit an empty path
  // field followed by two more NUL-separated fields: <old>\0<new>\0.
  const strip = (p) => { const n = normRel(p); if (!prefix) return n; return n.startsWith(prefix) ? n.slice(prefix.length) : null; };
  const map = new Map();
  const tokens = String(textOut || '').split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(tok);
    if (!m) continue;
    let p = m[3];
    let renamedFrom = null;
    if (p === '') {
      renamedFrom = tokens[++i] || '';
      p = tokens[++i] || '';
    }
    if (!p) continue;
    const sp = strip(p);
    if (!sp) continue; // change outside the project subdir: out of scope
    const entry = { added: m[1] === '-' ? null : Number(m[1]), deleted: m[2] === '-' ? null : Number(m[2]) };
    if (renamedFrom) { const rf = strip(renamedFrom); if (rf) entry.renamedFrom = rf; }
    map.set(sp, entry);
  }
  return map;
}

function mergeNumstat(changed, map) {
  for (const [p, n] of map) {
    const e = changed.get(p) || { path: p, status: 'M', staged: false, untracked: false, added: null, deleted: null };
    if (n.added != null) e.added = (e.added || 0) + n.added;
    if (n.deleted != null) e.deleted = (e.deleted || 0) + n.deleted;
    if (n.renamedFrom && !e.renamedFrom) e.renamedFrom = n.renamedFrom;
    changed.set(p, e);
  }
}

async function detectChanges(cwd, base) {
  if (base) {
    const okRef = refOk(base);
    if (!okRef) throw new Error('invalid base ref: ' + String(base).slice(0, 80));
    base = okRef;
  }
  // -z porcelain v1: NUL-separated, unquoted paths; rename entries carry the
  // destination in this token and the source in the next token. --untracked-files=all
  // lists individual new files instead of collapsing untracked directories.
  const prefix = await gitShowPrefix(cwd);
  const strip = (p) => { const n = normRel(p); if (!prefix) return n; return n.startsWith(prefix) ? n.slice(prefix.length) : null; };
  const status = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const changed = new Map();
  const tokens = status.split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const code = tok.slice(0, 2);
    const p = strip(tok.slice(3));
    let renamedFrom = null;
    if (/[RC]/.test(code)) renamedFrom = strip(tokens[++i] || '');
    if (!p) continue;
    const entry = { path: p, status: code.trim() || '?', staged: code[0] !== ' ' && code[0] !== '?', untracked: code === '??', added: null, deleted: null };
    if (renamedFrom) entry.renamedFrom = renamedFrom;
    changed.set(p, entry);
  }
  const [unstaged, staged] = await Promise.all([
    git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z']).catch(() => ''),
    git(cwd, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--numstat', '-z']).catch(() => ''),
  ]);
  mergeNumstat(changed, parseNumstatZ(unstaged, prefix));
  const stagedMap = parseNumstatZ(staged, prefix);
  for (const p of stagedMap.keys()) { const e = changed.get(p); if (e) e.staged = true; }
  mergeNumstat(changed, stagedMap); // staged + unstaged counts are summed, not overwritten
  let list = [...changed.values()];
  if (base) {
    // A failed base diff throws (callers may fall back explicitly); an empty
    // diff is a real result and must not fall back to working-tree changes.
    const refOut = await git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', '--find-renames', base + '...HEAD']);
    const refMap = new Map();
    const rtoks = refOut.split('\0');
    for (let i = 0; i < rtoks.length; i++) {
      const tok = rtoks[i];
      if (!tok) continue;
      const letter = tok.trim().charAt(0).toUpperCase();
      if (!letter) continue;
      if (letter === 'R' || letter === 'C') {
        const from = strip(rtoks[++i] || '');
        const to = strip(rtoks[++i] || '');
        if (to) refMap.set(to, { path: to, status: letter, staged: false, untracked: false, added: null, deleted: null, renamedFrom: from || undefined });
      } else {
        const p = strip(rtoks[++i] || '');
        if (p) refMap.set(p, { path: p, status: letter, staged: false, untracked: false, added: null, deleted: null });
      }
    }
    try {
      const counts = parseNumstatZ(await git(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--numstat', '-z', base + '...HEAD']), prefix);
      for (const [p, n] of counts) {
        const e = refMap.get(p);
        if (e) {
          e.added = n.added;
          e.deleted = n.deleted;
          if (n.renamedFrom && !e.renamedFrom) e.renamedFrom = n.renamedFrom;
        }
      }
    } catch (_) { /* line counts are best-effort for base diffs */ }
    list = [...refMap.values()];
  }
  return list.sort((a, b) => a.path.localeCompare(b.path));
}

function testCounterpart(fileRel, fileSet) {
  const dir = path.posix.dirname(fileRel);
  const base = path.posix.basename(fileRel);
  const ext = path.extname(base);
  const stem = base.slice(0, base.length - ext.length);
  const capStem = stem ? stem.charAt(0).toUpperCase() + stem.slice(1) : stem;
  const altExts = ['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.py', '.dart', '.go', '.java', '.rb', '.php', '.cs'];
  const candidates = new Set();
  const add = (c) => candidates.add(path.posix.normalize(c));
  add(path.posix.join(dir, stem + '.test' + ext));
  add(path.posix.join(dir, stem + '.spec' + ext));
  add(path.posix.join(dir, 'test_' + base));
  add(path.posix.join(dir, stem + '_test' + ext));
  add(path.posix.join(dir, capStem + 'Test' + ext));
  add(path.posix.join(dir, capStem + 'Tests' + ext));
  add(path.posix.join(dir, 'Test' + capStem + ext));
  add(path.posix.join(dir, '__tests__', base));
  add(path.posix.join(dir, 'tests', base));
  add(path.posix.join(dir, 'tests', 'test_' + base));
  add(path.posix.join(dir, 'test', base));
  add(path.posix.join('tests', base));
  add(path.posix.join('tests', 'test_' + base));
  add(path.posix.join('test', base));
  add(path.posix.join('test', 'test_' + base));
  // Cross-extension counterparts (e.g. foo.test.ts for foo.js), incl. mirrored trees.
  for (const alt of altExts) {
    add(path.posix.join(dir, stem + '.test' + alt));
    add(path.posix.join(dir, stem + '.spec' + alt));
    add(path.posix.join('tests', stem + '.test' + alt));
    add(path.posix.join('test', stem + '.test' + alt));
    add(path.posix.join('tests', 'unit', dir, stem + '.test' + alt));
  }
  // Mirrored layouts: tests/<relative-dir>/..., test/<relative-dir>/...,
  // tests/unit/<relative-dir>/..., test/unit/<relative-dir>/...
  add(path.posix.join('tests', dir, stem + '.test' + ext));
  add(path.posix.join('tests', dir, 'test_' + base));
  add(path.posix.join('tests', dir, base));
  add(path.posix.join('test', dir, stem + '.test' + ext));
  add(path.posix.join('test', dir, 'test_' + base));
  add(path.posix.join('tests', 'unit', dir, stem + '.test' + ext));
  add(path.posix.join('tests', 'unit', dir, 'test_' + base));
  add(path.posix.join('test', 'unit', dir, stem + '.test' + ext));
  return [...candidates].find((c) => fileSet.has(c)) || null;
}

function stemOfFile(rel) {
  let b = path.posix.basename(rel);
  b = b.replace(/\.[^.]+$/, '');
  b = b.replace(/\.(test|spec)$/i, '');
  b = b.replace(/^test_/i, '').replace(/_test$/i, '');
  b = b.replace(/^(.*[A-Za-z0-9])Tests?$/, '$1');
  return b.toLowerCase();
}

function isRelatedTestFile(testRel, seedRel) {
  const seedStem = stemOfFile(seedRel);
  if (!seedStem) return false;
  return stemOfFile(testRel) === seedStem;
}

const SECRET_RE = /(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"][^'"]{4,}['"]/i;

function unquoteGitPath(raw) {
  const s = String(raw || '');
  if (!(s.startsWith('"') && s.endsWith('"') && s.length >= 2)) return s;
  const inner = s.slice(1, -1);
  const bytes = [];
  const ESC = { n: 10, t: 9, r: 13, a: 7, b: 8, f: 12, v: 11, '\\': 92, '"': 34 };
  let i = 0;
  while (i < inner.length) {
    const c = inner[i];
    if (c === '\\' && i + 1 < inner.length) {
      const oct = inner.slice(i + 1, i + 4);
      if (/^[0-7]{3}$/.test(oct)) { bytes.push(parseInt(oct, 8)); i += 4; continue; }
      const e = inner[i + 1];
      bytes.push(Object.prototype.hasOwnProperty.call(ESC, e) ? ESC[e] : e.charCodeAt(0) & 0xff);
      i += 2;
      continue;
    }
    const ch = String.fromCodePoint(inner.codePointAt(i));
    for (const b of Buffer.from(ch, 'utf8')) bytes.push(b);
    i += ch.length;
  }
  return Buffer.from(bytes).toString('utf8');
}

async function addedLineKeys(cwd, diffArgs) {
  // Set of "<path>:<newLineNo>" for lines added in the given diff, or null when
  // no diff can be produced (callers then treat every scanned line as added).
  // core.quotePath=false keeps non-ASCII paths unquoted; unquoteGitPath covers
  // any remaining quoted forms. For HEAD-based diffs in unborn-HEAD repos, fall
  // back to the index/worktree diffs instead of giving up entirely.
  const prefix = await gitShowPrefix(cwd);
  const stripPrefix = (p) => { const n = normRel(p); if (!prefix) return n; return n.startsWith(prefix) ? n.slice(prefix.length) : null; };
  const parseKeys = (out) => {
    const keys = new Set();
    let curPath = null;
    let newLine = 0;
    for (const line of String(out || '').split(/\r?\n/)) {
      if (line.startsWith('\\')) continue; // "\ No newline at end of file" marker: not a file line
      if (line.startsWith('+++ ')) {
        const raw = unquoteGitPath(line.slice(4).trim());
        curPath = raw === '/dev/null' ? null : stripPrefix(raw.replace(/^b\//, ''));
        continue;
      }
      if (line.startsWith('@@ ')) {
        const m = /\+(\d+)/.exec(line);
        newLine = m ? Number(m[1]) : 0;
        continue;
      }
      if (!curPath) continue;
      if (line.startsWith('+')) { keys.add(curPath + ':' + newLine); newLine++; }
      else if (!line.startsWith('-')) newLine++;
    }
    return keys;
  };
  try {
    return parseKeys(await git(cwd, ['-c', 'core.quotePath=false', ...diffArgs]));
  } catch (_) {
    // HEAD-based diffs fail in unborn-HEAD repos: union the unstaged and cached
    // diffs instead of giving up (an empty unstaged diff must not mask staged lines).
    const headBased = Array.isArray(diffArgs) && diffArgs.some((a) => typeof a === 'string' && (a === 'HEAD' || a.endsWith('...HEAD') || a.endsWith('..HEAD')));
    if (!headBased) return null;
    // Only union fallbacks when HEAD is genuinely unborn; for base...HEAD
    // failures with a valid HEAD, return null (whole-file scan) rather than
    // silently mis-scoping committed findings to the working tree.
    const headExists = await git(cwd, ['rev-parse', '--verify', 'HEAD']).then(() => true).catch(() => false);
    if (headExists) return null;
    const union = new Set();
    let any = false;
    for (const variant of [['diff', '-U0', '--no-color'], ['diff', '--cached', '-U0', '--no-color']]) {
      try {
        const o = await git(cwd, ['-c', 'core.quotePath=false', ...variant]);
        any = true;
        for (const k of parseKeys(o)) union.add(k);
      } catch (_) { /* ignore */ }
    }
    return any ? union : null;
  }
}

async function scanChangedFiles(root, changed, diffArgs) {
  // Patch-producing diffs must never invoke repo-configured external diff drivers
  // or textconv filters (diff.<driver>.command / textconv in .git/config).
  const safeDiffArgs = Array.isArray(diffArgs) && diffArgs[0] === 'diff'
    ? ['diff', '--no-ext-diff', '--no-textconv', ...diffArgs.slice(1)]
    : diffArgs;
  const addedKeys = safeDiffArgs ? await addedLineKeys(root, safeDiffArgs) : null;
  const findings = [];
  const todoRe = /\b(TODO|FIXME|XXX|HACK)\b/;
  for (const ch of changed) {
    const abs = path.join(root, ch.path);
    const content = readText(abs);
    if (!content) continue;
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      // Hunk-scoped: when a diff is available, only lines the change actually
      // added are reported (pre-existing issues in touched files are not blamed
      // on this change). Untracked files are entirely new; when no diff can be
      // produced, fall back to scanning the whole changed file.
      const addedInDiff = ch.untracked || addedKeys === null ? true : addedKeys.has(ch.path + ':' + (i + 1));
      if (!addedInDiff) continue;
      if (SECRET_RE.test(line)) findings.push({ path: ch.path, line: i + 1, kind: 'possible-secret', severity: 'high', addedInDiff, text: '[redacted]' });
      else {
        const tm = todoRe.exec(line);
        if (tm) findings.push({ path: ch.path, line: i + 1, kind: 'todo', severity: 'low', addedInDiff, text: line.trim().slice(0, 160) });
      }
    }
  }
  return findings;
}

function riskScore(changed, gaps, findings) {
  const filePoints = Math.min(changed.length * 2, 20);
  let findingPoints = 0;
  for (const f of findings) {
    findingPoints += f.severity === 'high' ? 25 : f.severity === 'medium' ? 10 : 2;
  }
  const gapPoints = gaps.length * 4;
  let deletionPoints = 0;
  for (const c of changed) {
    if (c.deleted != null && c.added != null && c.deleted > c.added * 2 + 20) deletionPoints += 5;
  }
  const rawScore = filePoints + findingPoints + gapPoints + deletionPoints;
  const score = Math.min(100, rawScore);
  const components = { files: filePoints, findings: findingPoints, testGaps: gapPoints, deletions: deletionPoints };
  if (rawScore > 100) components.findings = Math.max(0, 100 - filePoints - gapPoints - deletionPoints); // components always sum to score
  return { score, level: score >= 60 ? 'high' : score >= 25 ? 'medium' : 'low', components };
}

function createCodeReviewAdapter(cfg, ctx) {
  const projectDir = path.resolve((ctx && ctx.projectDir) || (cfg && cfg.cwd) || process.cwd());
  let cache = null;
  let cacheAt = 0;
  function graph() {
    if (cache && Date.now() - cacheAt < 3000) return cache;
    cache = buildGraph(projectDir);
    cacheAt = Date.now();
    return cache;
  }
  function graphFresh() {
    cache = buildGraph(projectDir);
    cacheAt = Date.now();
    return cache;
  }
  function wrap(fn) {
    return async (a) => {
      try { return jsonText(await fn(a || {})); }
      catch (e) { return errResult(e.message); }
    };
  }

  const tools = [
    {
      name: 'status', description: 'Codebase snapshot: file counts by extension, lines, groups (top-level dirs), git branch and dirty count.',
      inputSchema: { type: 'object', properties: {} },
      handler: wrap(async () => {
        const g = graph();
        let gitInfo = { available: false };
        try {
          const [branch, statusOut] = await Promise.all([git(projectDir, ['rev-parse', '--abbrev-ref', 'HEAD']), git(projectDir, ['status', '--porcelain'])]);
          gitInfo = { available: true, branch: branch.trim(), dirty: statusOut.split(/\r?\n/).filter(Boolean).length };
        } catch (e) { gitInfo = { available: false, error: e.message }; }
        const groups = {};
        for (const f of g.files) groups[groupOf(f.rel)] = (groups[groupOf(f.rel)] || 0) + 1;
        return { ok: true, files: g.files.length, filesTruncated: !!g.truncated, goModulesTruncated: !!g.goModulesTruncated, goModulesDepthLimited: !!g.goModulesDepthLimited, linesByExt: g.linesByExt, groups, git: gitInfo };
      }),
    },
    {
      name: 'detect_changes', description: 'List changed files (staged/unstaged/untracked) with per-file added/deleted line counts. Optional base ref diffs base...HEAD instead.',
      inputSchema: { type: 'object', properties: { base: { type: 'string', description: 'Optional base ref (e.g. main) to diff against HEAD' } } },
      handler: wrap(async (a) => {
        const changes = await detectChanges(projectDir, a.base ? String(a.base) : null);
        return { ok: true, count: changes.length, changes };
      }),
    },
    {
      name: 'architecture_map', description: 'Map architecture communities (top-level groups), cross-group import edges with counts, import cycles, and a Mermaid flowchart.',
      inputSchema: { type: 'object', properties: {} },
      handler: wrap(async () => {
        const g = graph();
        const groups = new Map();
        for (const f of g.files) {
          const name = groupOf(f.rel);
          if (!groups.has(name)) groups.set(name, { name, files: [], symbols: new Set() });
          const entry = groups.get(name);
          entry.files.push(f.rel);
          for (const s of g.symbols.get(f.rel) || []) entry.symbols.add(s.name);
        }
        const edgeCounts = new Map();
        for (const f of g.files) {
          for (const t of g.imports.get(f.rel) || []) {
            const a = groupOf(f.rel); const b = groupOf(t);
            if (a === b) continue;
            const key = a + '->' + b;
            edgeCounts.set(key, (edgeCounts.get(key) || 0) + 1);
          }
        }
        const groupList = [...groups.values()].map((e) => ({ name: e.name, files: e.files.length, sampleFiles: e.files.slice(0, 8), symbols: [...e.symbols].slice(0, 12) })).sort((x, y) => y.files - x.files || x.name.localeCompare(y.name));
        const edges = [...edgeCounts.entries()].map(([k, count]) => { const [from, to] = k.split('->'); return { from, to, count }; }).sort((x, y) => y.count - x.count);
        const idOf = new Map(groupList.map((g2, i) => [g2.name, 'G' + i]));
        const mermaid = ['graph TD', ...groupList.map((g2) => '  ' + idOf.get(g2.name) + '["' + g2.name + ' (' + g2.files + ' files)"]'), ...edges.map((e) => '  ' + idOf.get(e.from) + ' -->|' + e.count + '| ' + idOf.get(e.to))].join('\n');
        const cycles = findCycles(g);
        return { ok: true, groups: groupList, edges, cycles, cyclesCapped: cycles.length >= 10, truncated: !!g.truncated, mermaid };
      }),
    },
    {
      name: 'affected_flows', description: 'Given changed files (or current git changes), list downstream importers (transitive, depth<=3) and related test files.',
      inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } }, depth: { type: 'number' } } },
      handler: wrap(async (a) => {
        const g = graphFresh();
        let seeds = Array.isArray(a.files) && a.files.length ? a.files.map((f) => normRel(String(f))) : (await detectChanges(projectDir, null)).map((c) => c.path);
        seeds = seeds.filter((s) => g.fileSet.has(s));
        const maxDepth = Math.min(Math.max(Number(a.depth) || 3, 1), 5);
        const seen = new Map(seeds.map((s) => [s, 0]));
        let frontier = [...seeds];
        const impacted = [];
        for (let d = 1; d <= maxDepth; d++) {
          const next = [];
          for (const cur of frontier) {
            for (const imp of g.importers.get(cur) || []) {
              if (seen.has(imp)) continue;
              seen.set(imp, d);
              impacted.push({ path: imp, depth: d, via: cur });
              next.push(imp);
            }
          }
          frontier = next;
          if (!frontier.length) break;
        }
        const tests = new Set();
        for (const f of [...seeds, ...impacted.map((i) => i.path)]) {
          const t = testCounterpart(f, g.fileSet);
          if (t) tests.add(t);
        }
        for (const f of g.files) if (isTestFile(f.rel) && seeds.some((s) => isRelatedTestFile(f.rel, s))) tests.add(f.rel);
        return { ok: true, changed: seeds, impacted, tests: [...tests] };
      }),
    },
    {
      name: 'test_gaps', description: 'For changed source files (or given files), report which have no corresponding test file.',
      inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } } } },
      handler: wrap(async (a) => {
        const g = graphFresh();
        let seeds = Array.isArray(a.files) && a.files.length ? a.files.map((f) => normRel(String(f))) : (await detectChanges(projectDir, null)).map((c) => c.path);
        seeds = seeds.filter((s) => g.fileSet.has(s) && !isTestFile(s));
        const gaps = [];
        const covered = [];
        for (const f of seeds) {
          const t = testCounterpart(f, g.fileSet);
          if (t) covered.push({ file: f, test: t }); else gaps.push(f);
        }
        return { ok: true, checked: seeds.length, gaps, covered };
      }),
    },
    {
      name: 'review_changes', description: 'Pre-commit review of current changes: risk score/level (with components), test gaps, TODO/secret findings on lines added in the diff (untracked files scanned whole; whole-file fallback only when no diff is available).',
      inputSchema: { type: 'object', properties: {} },
      handler: wrap(async () => {
        const g = graphFresh();
        const changes = await detectChanges(projectDir, null);
        const sourceChanges = changes.filter((c) => !isTestFile(c.path));
        const gaps = sourceChanges.filter((c) => g.fileSet.has(c.path)).filter((c) => !testCounterpart(c.path, g.fileSet)).map((c) => c.path);
        const findings = await scanChangedFiles(projectDir, changes, ['diff', 'HEAD', '-U0', '--no-color']);
        return { ok: true, risk: riskScore(changes, gaps, findings), changes, testGaps: gaps, findings };
      }),
    },
    {
      name: 'pre_merge_check', description: 'Merge-readiness check vs a base branch (default main): changed files, test gaps, findings on lines added in the committed base...HEAD diff (uncommitted edits not scanned; falls back to HEAD~1, then the working tree, when the base ref is unavailable), risk and a ready/caution/blocked verdict.',
      inputSchema: { type: 'object', properties: { base: { type: 'string', description: 'Base branch/ref (default main)' } } },
      handler: wrap(async (a) => {
        const base = refOk(a.base ? String(a.base) : 'main');
        if (!base) throw new Error('invalid base ref: ' + String(a.base).slice(0, 80));
        const g = graphFresh();
        let changes; let baseUsed = base;
        try { changes = await detectChanges(projectDir, base); }
        catch (_) {
          try { changes = await detectChanges(projectDir, 'HEAD~1'); baseUsed = 'HEAD~1'; }
          catch (_2) { changes = await detectChanges(projectDir, null); baseUsed = 'working tree'; }
        }
        const sourceChanges = changes.filter((c) => !isTestFile(c.path));
        const gaps = sourceChanges.filter((c) => g.fileSet.has(c.path)).filter((c) => !testCounterpart(c.path, g.fileSet)).map((c) => c.path);
        const findings = await scanChangedFiles(projectDir, changes, baseUsed === 'working tree' ? ['diff', 'HEAD', '-U0', '--no-color'] : ['diff', baseUsed + '...HEAD', '-U0', '--no-color']);
        const risk = riskScore(changes, gaps, findings);
        const high = findings.filter((f) => f.severity === 'high').length;
        const checklist = [
          { check: 'changes found', pass: changes.length > 0, detail: changes.length + ' file(s) vs ' + baseUsed },
          { check: 'no high-severity findings', pass: high === 0, detail: high + ' high finding(s)' },
          { check: 'tests cover changed sources', pass: gaps.length === 0, detail: gaps.length ? 'gaps: ' + gaps.join(', ') : 'all covered' },
          { check: 'risk below high', pass: risk.level !== 'high', detail: risk.level + ' (' + risk.score + '/100)' },
        ];
        const verdict = high > 0 ? 'blocked' : (gaps.length > 0 || risk.level === 'high' ? 'caution' : 'ready');
        return { ok: true, base: baseUsed, verdict, risk, checklist, changes, testGaps: gaps, findings };
      }),
    },
    {
      name: 'debug_context', description: 'Evidence bundle for debugging a symbol/keyword: matching definitions, containing files, recent commits touching them, and downstream importers.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      handler: wrap(async (a) => {
        const query = String(a.query || '').trim();
        if (!query) throw new Error('query is required');
        const g = graph();
        const q = query.toLowerCase();
        const symbols = [];
        for (const f of g.files) {
          for (const s of g.symbols.get(f.rel) || []) {
            if (s.name.toLowerCase().includes(q)) symbols.push({ name: s.name, kind: s.kind, path: f.rel, line: s.line });
          }
        }
        const files = [...new Set(symbols.map((s) => s.path))];
        let recent = '';
        try { recent = (await git(projectDir, ['log', '--oneline', '-5', '--', ...files.slice(0, 3)])).trim(); } catch (_) { recent = ''; }
        const impacted = [];
        for (const f of files) for (const imp of g.importers.get(f) || []) impacted.push({ path: imp, via: f });
        return { ok: true, query, symbols: symbols.slice(0, 30), files, recentCommits: recent ? recent.split(/\r?\n/) : [], impacted: impacted.slice(0, 30) };
      }),
    },
  ];

  function prompts() {
    return [
      { name: 'debug_issue', description: 'Guided debugging using search, flow tracing, and recent changes', arguments: [{ name: 'issue', description: 'Bug or symptom to investigate', required: false }] },
      { name: 'review_changes', description: 'Pre-commit review workflow: detect changes, test gaps and risk score', arguments: [] },
      { name: 'pre_merge_check', description: 'PR readiness check with risk scoring, test gaps and findings', arguments: [{ name: 'base', description: 'Base branch/ref (default main)', required: false }] },
      { name: 'architecture_map', description: 'Architecture map: communities, import flows, cycles and Mermaid diagram', arguments: [] },
      { name: 'onboard_developer', description: 'New developer orientation: stats, architecture communities and key flows', arguments: [] },
    ];
  }
  async function getPrompt(name, args) {
    const task = args && args.issue != null ? String(args.issue).trim() : '';
    const base = args && args.base != null ? String(args.base).trim() : '';
    if (name === 'debug_issue') {
      const text = 'Debug the following issue using Marina code-review tools' + (task ? ': ' + task : ' (ask the user what is broken)') + ':\n\n1. debug_context with the key symbol/keyword from the symptom.\n2. affected_flows for the suspected files to trace downstream impact.\n3. detect_changes + git log for recent changes to those files.\nForm a hypothesis from the evidence, verify with the smallest test, then report root cause with file/line references. Do not change code until the user agrees.';
      return { description: 'Guided debugging: search, flow tracing, recent changes', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    if (name === 'review_changes') {
      const text = 'Review the current uncommitted changes as a pre-commit review:\n\n1. Run code_review_review_changes (risk score, test gaps, findings) and code_review_detect_changes.\n2. Read the risky hunks yourself with git_own_diff / git_own_diff_staged.\n3. Report findings by severity with file/line references and a clear merge recommendation.\nDo not commit or push.';
      return { description: 'Pre-commit review with risk scoring and test gaps', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    if (name === 'pre_merge_check') {
      const text = 'Run a pre-merge readiness check' + (base ? ' against base: ' + base : '') + ':\n\n1. code_review_pre_merge_check for the verdict, checklist, risk and test gaps.\n2. Spot-check the highest-risk changed files yourself.\n3. Report ready / caution / blocked with the concrete reasons.\nDo not merge anything.';
      return { description: 'Merge readiness check with risk scoring and test gaps', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    if (name === 'architecture_map') {
      const text = 'Map this codebase architecture using Marina code-review tools:\n\n1. code_review_architecture_map for communities, cross-group edges, cycles and the Mermaid diagram.\n2. code_review_status for size/language overview.\n3. affected_flows on the most-coupled files to understand key flows.\nSummarize modules, coupling hotspots and any import cycles with file paths.';
      return { description: 'Architecture documentation via communities, flows and Mermaid', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    if (name === 'onboard_developer') {
      const text = 'Give a new developer an orientation to this codebase using Marina code-review tools:\n\n1. code_review_status for size and layout, then architecture_map for communities and flows.\n2. Call memory_project_list and read the project memories — they capture how this project actually works.\n3. Summarize: what the project does, how it is organized, where the main flows start, how to run tests, and the gotchas from project memories.';
      return { description: 'New developer orientation: stats, architecture and key flows', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    return null;
  }
  return { id: 'code-review', tools, prompts, getPrompt };
}

module.exports = { createCodeReviewAdapter };
