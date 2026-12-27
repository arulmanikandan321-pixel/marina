'use strict';
/**
 * Semantic retrieval + symbol-level editing tools (Marina own, MIT, zero deps).
 *
 * A lightweight local code index (inverted term index + symbol index, TF-IDF/BM25-style
 * ranking with identifier/camelCase tokenization) designed for agentic coding workflows:
 * index_project, semantic_search, semantic_context, search_symbols, related_files, edit_symbol.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { text, errResult, insideAnyRoot } = require('./filesystem');
const { safeWriteText, checkReadableTarget } = require('./safeFs');
const { symbolContext, callGraph, typeHierarchy, fileDiagnostics, debugFailure } = require('./codeDepth');

const CODE_FIRST_DIRS = new Set([
  'lib', 'src', 'app', 'apps', 'packages', 'backend', 'frontend', 'server', 'client',
  'cmd', 'internal', 'pkg', 'modules', 'crates', 'sources',
]);
const SECONDARY_DIRS = new Set(['test', 'tests', '__tests__', 'spec', 'specs', 'scripts']);
const LOW_PRIORITY_DIRS = new Set([
  'docs', 'doc', 'site', 'uploads', 'assets', 'static', 'public', 'images', 'img', 'media',
  'examples', 'samples', 'knowledge', 'observability', 'vendor', 'third_party',
]);
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', '.vscode', 'coverage',
  '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.serena', '.marina', 'target', 'bin', 'obj', '.terraform', '.gradle', '.tox',
]);

const TEXT_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '.java', '.kt', '.kts',
  '.go', '.cs', '.rb', '.php', '.rs', '.swift', '.scala', '.lua', '.r', '.jl', '.ex', '.exs',
  '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh', '.m', '.mm', '.csproj', '.fs',
  '.json', '.jsonc', '.md', '.mdx', '.txt', '.rst', '.adoc',
  '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf', '.env.example', '.properties',
  '.html', '.htm', '.css', '.scss', '.sass', '.less', '.vue', '.svelte', '.astro',
  '.xml', '.svg', '.sql', '.graphql', '.gql', '.proto', '.gradle', '.cmake',
  '.sh', '.bash', '.zsh', '.ps1', '.psm1', '.bat', '.cmd', '.dockerfile',
]);

const TEXT_NAMES = new Set([
  'dockerfile', 'makefile', 'cmakelists.txt', 'readme', 'license', 'procfile',
  'jenkinsfile', 'vagrantfile', '.gitignore', '.dockerignore', '.editorconfig',
]);

const STOP = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'are', 'was', 'were', 'you', 'your',
  'not', 'but', 'have', 'has', 'had', 'can', 'will', 'would', 'should', 'could', 'into',
  'out', 'about', 'then', 'than', 'when', 'where', 'which', 'who', 'why', 'how', 'all',
  'any', 'each', 'some', 'more', 'most', 'other', 'such', 'only', 'also', 'use', 'using',
  'used', 'via', 'per', 'etc', 'let', 'var', 'const', 'function', 'class', 'return',
  'import', 'export', 'default', 'async', 'await', 'new', 'try', 'catch', 'else', 'true',
  'false', 'null', 'undefined', 'void', 'public', 'private', 'protected', 'static',
  'if', 'for', 'while', 'switch', 'case', 'break', 'continue', 'def', 'fn', 'func',
  'struct', 'interface', 'type', 'enum', 'extends', 'implements', 'package', 'module',
  'require', 'include', 'from', 'as', 'in', 'of', 'to', 'is', 'it', 'be', 'on', 'or',
  'an', 'at', 'by', 'do', 'no', 'so', 'we', 'he', 'she', 'they', 'them', 'their', 'our',
]);

const DEF_RE = /^\s*(?:export\s+|default\s+|public\s+|private\s+|protected\s+|static\s+|abstract\s+|async\s+|final\s+|sealed\s+|override\s+|declare\s+)*(function|class|interface|type|enum|struct|trait|impl|def|fn|func|const|let|var)\s+([A-Za-z_$][\w$]*)/;
const METHOD_RE = /^\s+(?:(?:public|private|protected|static|async|final|override|abstract)\s+)*(?:[A-Za-z_$][\w$<>,\[\]?|.]*\s+)?([A-Za-z_$][\w$]*)\s*\([^;{}]*\)\s*\{/;
const CONTROL_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'return', 'try', 'else', 'do', 'new', 'super', 'this', 'typeof', 'instanceof', 'delete']);

function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function rootsOf(cfg, ctx) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()];
  return raw.map((r) => path.resolve(String(r)));
}
function inside(p, roots) { return insideAnyRoot(p, roots); }
function normRel(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''); }

/** Tokenize text + identifiers: lowercases, splits camelCase/snake_case, keeps both compound and parts. */
function tokenize(textValue, maxTokens = 0) {
  const out = [];
  const str = String(textValue == null ? '' : textValue);
  const wordRe = /[A-Za-z_$][A-Za-z0-9_$]*/g;
  let m;
  while ((m = wordRe.exec(str)) !== null) {
    const word = m[0];
    const full = word.toLowerCase();
    if (full.length >= 2 && full.length <= 64 && !STOP.has(full)) out.push(full);
    // split camelCase, digits and underscores into parts
    const spaced = word
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/_/g, ' ');
    for (const part of spaced.split(/\s+/)) {
      const p = part.toLowerCase();
      if (p.length >= 2 && p.length <= 64 && p !== full && !STOP.has(p)) out.push(p);
    }
    if (maxTokens && out.length >= maxTokens) break;
  }
  return maxTokens ? out.slice(0, maxTokens) : out;
}
function uniqueTokens(str, max = 24) {
  const seen = new Set();
  const out = [];
  for (const t of tokenize(str)) {
    if (seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function isTextFile(abs, name, cfg) {
  if (cfg && cfg.allFiles === true) return true;
  const ext = path.extname(name).toLowerCase();
  if (TEXT_EXTS.has(ext)) return true;
  if (TEXT_NAMES.has(name.toLowerCase())) return true;
  if (name.startsWith('.') && ['.gitignore', '.dockerignore', '.editorconfig'].includes(name.toLowerCase())) return true;
  return false;
}

function collectFiles(roots, cfg) {
  const maxFiles = clamp(cfg.maxFiles || 4000, 1, 20000);
  const maxFileBytes = clamp(cfg.maxFileBytes || 1000000, 1000, 5000000);
  const files = [];
  const seen = new Set();
  function walk(root, dir) {
    if (files.length >= maxFiles) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    const dirRank = (e) => {
      const n = e.name.toLowerCase();
      if (e.isDirectory()) {
        if (CODE_FIRST_DIRS.has(n)) return 0;
        if (SECONDARY_DIRS.has(n)) return 2;
        if (LOW_PRIORITY_DIRS.has(n)) return 4;
        return 3;
      }
      return 1;
    };
    entries.sort((a, b) => (dirRank(a) - dirRank(b)) || a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (files.length >= maxFiles) break;
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        walk(root, abs);
        continue;
      }
      if (!ent.isFile()) continue;
      if (!isTextFile(abs, ent.name, cfg)) continue;
      let st; try { st = fs.statSync(abs); } catch (_) { continue; }
      if (st.size <= 0 || st.size > maxFileBytes) continue;
      if (st.nlink > 1) continue;
      const key = abs.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const rel = normRel(path.relative(root, abs));
      if (!rel || rel.startsWith('..')) continue;
      let content;
      try { content = fs.readFileSync(abs, 'utf8'); } catch (_) { continue; }
      if (content.indexOf('\u0000') >= 0) continue;
      files.push({ abs, rel, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: st.ino, ext: path.extname(ent.name).toLowerCase(), content });
    }
  }
  for (const root of roots) {
    try { if (fs.existsSync(root) && fs.statSync(root).isDirectory()) walk(root, root); } catch (_) { /* skip bad root */ }
  }
  return files;
}

function extractSymbols(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 2000) continue;
    let m = DEF_RE.exec(line);
    if (m) {
      const kind = m[1] === 'def' ? 'function' : (m[1] === 'fn' || m[1] === 'func' ? 'function' : m[1]);
      out.push({ name: m[2], kind, line: i + 1, col: Math.max(0, line.indexOf(m[2])), def: true });
      continue;
    }
    m = METHOD_RE.exec(line);
    if (m && !CONTROL_NAMES.has(m[1])) out.push({ name: m[1], kind: 'method', line: i + 1, col: Math.max(0, line.indexOf(m[1])), def: false });
  }
  return out;
}

function createBraceStripper() {
  // Stateful per-file stripper: block comments and template literals carry
  // across lines; regex character classes ([...]) do not end the regex at '/';
  // a closing quote/regex updates prevSig so a following '/' is division.
  const state = { quote: null, blockComment: false, prevSig: '' };
  const REGEX_AFTER = '(=,:[!&|?;{}+-*%<>^~';
  return function stripLine(line) {
    let out = '';
    let quote = state.quote === '`' ? '`' : null;
    let blockComment = state.blockComment;
    let inRegex = false;
    let inClass = false;
    let prevSig = state.prevSig || '';
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      const n = line[i + 1];
      if (blockComment) {
        if (c === '*' && n === '/') { blockComment = false; i++; }
        continue;
      }
      if (inRegex) {
        if (c === '\\') { i++; continue; }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) { inRegex = false; prevSig = '/'; }
        continue;
      }
      if (quote) {
        if (c === '\\') { i++; continue; }
        if (c === quote) { quote = null; prevSig = c; }
        continue;
      }
      if (c === '/' && n === '/') break;
      if (c === '/' && n === '*') { blockComment = true; i++; continue; }
      if (c === '/' && (prevSig === '' || REGEX_AFTER.includes(prevSig) || /(?:return|typeof|case|in|of|new|delete|void|instanceof)$/.test(out.trimEnd()))) { inRegex = true; continue; }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
      out += c;
      if (!/\s/.test(c)) prevSig = c;
    }
    state.quote = quote === '`' ? '`' : null;
    state.blockComment = blockComment;
    state.prevSig = prevSig;
    return out;
  };
}

function stripLineForBraces(line) {
  return createBraceStripper()(line);
}

/** Find inclusive 0-based end line for a symbol starting at startIdx. */
function findBlockEnd(lines, startIdx) {
  const startLine = lines[startIdx] || '';
  const trimmed = startLine.trim();
  if (/;\s*$/.test(trimmed) && !trimmed.includes('{')) return startIdx;
  // Python-style `def` signatures end with ':' and have no brace body; a dict/set
  // literal in the body must not be mistaken for one. Use indentation directly.
  const indentationFallback = () => {
    const baseIndent = startLine.length - startLine.trimStart().length;
    for (let i = startIdx + 1; i < lines.length; i++) {
      const l = lines[i] || '';
      if (!l.trim()) continue;
      const ind = l.length - l.trimStart().length;
      if (ind <= baseIndent) return i - 1;
    }
    return lines.length - 1;
  };
  if (/^\s*def\b/.test(startLine)) return indentationFallback();
  // Phase 1: find the body-opening brace within a generous signature window.
  // Braces inside the parameter list (destructuring, default objects) are skipped
  // via paren-depth tracking, so long multi-line signatures and `function f(a = {})`
  // followed by an Allman-style body resolve correctly.
  const WINDOW = 25;
  const strip = createBraceStripper();
  let parenDepth = 0;
  let bodyLine = -1;
  let depth = 0;
  const last = Math.min(lines.length - 1, startIdx + WINDOW);
  for (let i = startIdx; i <= last; i++) {
    const cleaned = strip(lines[i] || '');
    for (const ch of cleaned) {
      if (ch === '(') parenDepth++;
      else if (ch === ')') { if (parenDepth > 0) parenDepth--; }
      else if (ch === '{') {
        if (parenDepth > 0) continue;
        if (bodyLine === -1) { bodyLine = i; depth = 1; }
        else depth++;
      } else if (ch === '}' && bodyLine === i) depth--;
    }
    if (bodyLine === i) {
      if (depth <= 0) return i; // one-line body complete on this line
      for (let j = i + 1; j < lines.length; j++) {
        const c2 = strip(lines[j] || '');
        for (const ch of c2) {
          if (ch === '{') depth++;
          else if (ch === '}') depth--;
        }
        if (depth <= 0) return j;
      }
      return lines.length - 1;
    }
    if (i > startIdx && parenDepth === 0 && /;\s*$/.test((lines[i] || '').trim())) break;
  }
  return indentationFallback();
}

function chunkLines(lines) {
  const chunks = [];
  if (!lines.length) return [{ startLine: 1, endLine: 1, text: '' }];
  const MAX_LINES = 60;
  const STEP = 50;
  if (lines.length <= MAX_LINES) {
    return [{ startLine: 1, endLine: lines.length, text: lines.join('\n') }];
  }
  for (let start = 0; start < lines.length; start += STEP) {
    const end = Math.min(start + MAX_LINES, lines.length);
    chunks.push({ startLine: start + 1, endLine: end, text: lines.slice(start, end).join('\n') });
    if (end >= lines.length) break;
  }
  return chunks;
}

function fileLinesForIndex(content) {
  const eolMatch = content.match(/\r\n/);
  const lines = content.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return { lines, eol: eolMatch ? '\r\n' : '\n' };
}

function effectiveHashSweepMs(cfg) {
  const raw = cfg && cfg.hashSweepMs;
  if (raw == null) return 10000;
  let n = null;
  if (typeof raw === 'number' && Number.isFinite(raw)) n = raw;
  else if (typeof raw === 'string' && raw.trim() !== '' && Number.isFinite(Number(raw))) n = Number(raw);
  else return 10000;
  return n > 0 ? n : Infinity; // 0/negative (or numeric string <= 0) = sweep disabled
}

function contentHashOf(content) {
  return crypto.createHash('sha256').update(String(content || ''), 'utf8').digest('hex').slice(0, 16);
}

function buildIndex(roots, cfg) {
  const started = Date.now();
  const files = collectFiles(roots, cfg);
  const docs = [];
  const symbols = [];
  const df = new Map();
  const fileInfos = [];
  let totalTokens = 0;
  for (const f of files) {
    const { lines } = fileLinesForIndex(f.content);
    const fileSymbols = extractSymbols(lines).map((s) => {
      let endLine = s.line;
      try { endLine = findBlockEnd(lines, s.line - 1) + 1; } catch (_) { /* keep line */ }
      return { ...s, path: f.rel, abs: f.abs, endLine: Math.max(endLine, s.line) };
    });
    const CONTAINER_KINDS = new Set(['class', 'function', 'interface', 'enum', 'struct', 'trait', 'impl', 'const', 'let', 'var']);
    const isContainerOf = (o, s) => {
      if (o === s || o.def === false || !CONTAINER_KINDS.has(o.kind)) return false;
      if (o.line < s.line) return o.endLine >= s.line;
      if (o.line > s.line) return false;
      // Same line: the container's body must open before s starts on that line
      // (covers one-line nesting like `function outer() { function inner() {} }`).
      if ((o.col || 0) >= (s.col || 0)) return false;
      const lt = lines[o.line - 1] || '';
      const openIdx = lt.indexOf('{', o.col || 0);
      return openIdx >= 0 && openIdx < (s.col || 0);
    };
    for (const s of fileSymbols) {
      const containers = fileSymbols.filter((o) => isContainerOf(o, s));
      // Innermost first: smallest range wins; ties broken by later start position.
      containers.sort((a, b) => ((a.endLine - a.line) - (b.endLine - b.line)) || (b.line - a.line) || ((b.col || 0) - (a.col || 0)));
      const chain = [...containers].reverse().map((o) => o.name); // outermost .. innermost
      s.container = containers.length ? containers[0].name : null;
      s.containerChain = chain;
      s.qualifiedName = chain.length ? [...chain, s.name].join('.') : s.name;
    }
    symbols.push(...fileSymbols);
    const chunks = chunkLines(lines);
    for (const ch of chunks) {
      const toks = tokenize(ch.text, 8000);
      if (!toks.length) continue;
      const tf = new Map();
      for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
      for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
      const chunkSymbols = fileSymbols
        .filter((s) => s.line >= ch.startLine && s.line <= ch.endLine)
        .map((s) => ({ name: s.name, kind: s.kind, line: s.line, endLine: s.endLine, container: s.container, containerChain: s.containerChain || [], qualifiedName: s.qualifiedName }));
      const pathTokens = new Set(tokenize(f.rel));
      const symbolNames = chunkSymbols.map((s) => s.name.toLowerCase());
      docs.push({
        path: f.rel, abs: f.abs, ext: f.ext, startLine: ch.startLine, endLine: ch.endLine,
        tf, length: toks.length, symbols: chunkSymbols, pathTokens, symbolNames,
      });
      totalTokens += toks.length;
    }
    fileInfos.push({
      path: f.rel, abs: f.abs, ext: f.ext, size: f.size, mtimeMs: f.mtimeMs || 0, ctimeMs: f.ctimeMs || 0, ino: f.ino || 0,
      hash: contentHashOf(f.content), lines: lines.length,
      symbols: fileSymbols.map((s) => ({ name: s.name, kind: s.kind, line: s.line, endLine: s.endLine, container: s.container, containerChain: s.containerChain || [], qualifiedName: s.qualifiedName })),
    });
  }
  let avgLen = totalTokens / (docs.length || 1);
  if (!Number.isFinite(avgLen) || avgLen <= 0) avgLen = 1;
  return {
    builtAt: new Date().toISOString(), builtAtMs: started,
    signature: indexSignature(roots, cfg, fileInfos),
    tookMs: Date.now() - started,
    roots, config: { maxFiles: cfg.maxFiles || 4000, maxFileBytes: cfg.maxFileBytes || 1000000, hashSweepMs: (() => { const e = effectiveHashSweepMs(cfg); return e === Infinity ? 0 : e; })() },
    files: fileInfos, docs, symbols, df, totalTokens, avgLen,
    totalFiles: files.length, totalChunks: docs.length, totalTerms: df.size,
  };
}
function mixInto(h, s) {
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
// Signature part 1: stats of the indexed files themselves. At build time these
// come from the same collectFiles snapshot as the indexed content (no second
// walk/stat pass, and no "fresh mark over older content" race).
function signatureFromFileInfos(fileInfos) {
  let h = 2166136261;
  for (const f of fileInfos || []) h = mixInto(h, f.abs + ':' + f.size + ':' + Math.round(f.mtimeMs || 0) + ':' + Math.round(f.ctimeMs || 0) + ':' + (f.ino || 0) + ';');
  return 'files-' + (h >>> 0).toString(16) + '-' + (fileInfos || []).length;
}
function liveFileInfosSignature(fileInfos) {
  let h = 2166136261;
  for (const f of fileInfos || []) {
    let st; try { st = fs.statSync(f.abs); } catch (_) { h = mixInto(h, f.abs + ':missing;'); continue; }
    h = mixInto(h, f.abs + ':' + st.size + ':' + Math.round(st.mtimeMs) + ':' + Math.round(st.ctimeMs || 0) + ':' + (st.ino || 0) + ';');
  }
  return 'files-' + (h >>> 0).toString(16) + '-' + (fileInfos || []).length;
}
// Signature part 2: eligible file NAMES only (directory walk, no per-file stat).
// Detects additions/removals between rebuilds; content edits are covered by part 1.
function namesSignature(roots, cfg) {
  let h = 2166136261;
  let visited = 0;
  function walk(dir) {
    if (visited >= 20000) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (visited >= 20000) break;
      if (ent.isSymbolicLink()) continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.github') continue;
        walk(abs);
        continue;
      }
      if (!ent.isFile()) continue;
      if (!isTextFile(abs, ent.name, cfg)) continue;
      visited++;
      h = mixInto(h, abs + ';');
    }
  }
  for (const root of roots) {
    try { if (fs.existsSync(root) && fs.statSync(root).isDirectory()) walk(root); } catch (_) { /* skip bad root */ }
  }
  return 'names-' + (h >>> 0).toString(16) + '-' + visited;
}
function indexSignature(roots, cfg, fileInfos) {
  return signatureFromFileInfos(fileInfos) + '|' + namesSignature(roots, cfg);
}
function liveIndexSignature(roots, cfg, idx) {
  return liveFileInfosSignature(idx && idx.files) + '|' + namesSignature(roots, cfg);
}
function indexStats(idx) {
  return {
    builtAt: idx.builtAt, tookMs: idx.tookMs, roots: idx.roots,
    files: idx.totalFiles, chunks: idx.totalChunks, symbols: idx.symbols.length,
    terms: idx.totalTerms, totalTokens: idx.totalTokens,
    ...(idx.autoRebuilt ? { autoRebuilt: true, rebuiltReason: idx.rebuiltReason || 'stale' } : {}),
  };
}
function idfOf(idx, term) {
  const df = idx.df.get(term) || 0;
  const n = idx.totalChunks || 1;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}
function pathFilterMatches(doc, filter) {
  if (!filter) return true;
  const raw = String(filter).trim();
  if (!raw) return true;
  const rel = normRel(raw).replace(/\/+$/, '');
  if (path.isAbsolute(raw)) {
    const abs = path.resolve(raw).toLowerCase();
    const docAbs = doc.abs ? String(doc.abs).toLowerCase() : '';
    if (docAbs) return docAbs === abs || docAbs.startsWith((abs + path.sep).toLowerCase());
  }
  const docPath = doc.path ? String(doc.path) : '';
  if (docPath === rel) return true;
  if (docPath.startsWith(rel + '/')) return true;
  // allow filtering by a file basename/path fragment when prefix doesn't match exactly
  return docPath === rel || docPath.toLowerCase().startsWith(rel.toLowerCase() + '/') || docPath.toLowerCase() === rel.toLowerCase();
}
function normalizeExts(ext) {
  if (ext == null) return null;
  const list = Array.isArray(ext) ? ext : String(ext).split(',');
  const out = list.map((x) => String(x).trim().toLowerCase()).filter(Boolean).map((x) => x.startsWith('.') ? x : '.' + x);
  return out.length ? new Set(out) : null;
}

function searchIndex(idx, query, opts = {}) {
  const started = Date.now();
  const qTokens = uniqueTokens(query, 24);
  if (!qTokens.length) return { query, tokens: [], results: [], tookMs: Date.now() - started };
  const limit = clamp(opts.limit || 10, 1, 50);
  const exts = normalizeExts(opts.extensions);
  const qIdf = new Map(qTokens.map((t) => [t, idfOf(idx, t)]));
  const scored = [];
  for (const doc of idx.docs) {
    if (opts.path && !pathFilterMatches(doc, opts.path)) continue;
    if (exts && !exts.has(doc.ext)) continue;
    let score = 0;
    const matched = [];
    for (const term of qTokens) {
      const tf = doc.tf.get(term);
      if (!tf) continue;
      const norm = (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (doc.length / idx.avgLen)));
      score += (qIdf.get(term) || 0) * norm;
      matched.push(term);
    }
    if (!score) continue;
    for (const term of qTokens) {
      const w = qIdf.get(term) || 0;
      if (doc.pathTokens.has(term)) score += 0.35 * w;
      if (doc.symbolNames.some((n) => n.includes(term))) score += 0.45 * w;
    }
    scored.push({ doc, score, matched });
  }
  scored.sort((a, b) => b.score - a.score || a.doc.path.localeCompare(b.doc.path) || a.doc.startLine - b.doc.startLine);
  const results = [];
  for (const { doc, score, matched } of scored.slice(0, limit)) {
    let snippet = '';
    try {
      const { lines } = fileLinesForIndex(fs.readFileSync(doc.abs, 'utf8'));
      snippet = lines.slice(doc.startLine - 1, doc.endLine).join('\n');
    } catch (_) { snippet = ''; }
    if (snippet.length > 4000) snippet = snippet.slice(0, 4000) + '\n...[truncated]';
    results.push({
      path: doc.path, startLine: doc.startLine, endLine: doc.endLine,
      score: Math.round(score * 10000) / 10000,
      matchedTerms: matched, symbols: doc.symbols, snippet,
    });
  }
  return { query, tokens: qTokens, totalChunks: idx.totalChunks, tookMs: Date.now() - started, results };
}

function searchSymbolsIndex(idx, opts = {}) {
  const q = String(opts.query == null ? '' : opts.query).trim().toLowerCase();
  const qTokens = tokenize(q);
  const kindFilter = opts.kind ? String(opts.kind).toLowerCase() : null;
  const exts = normalizeExts(opts.extensions);
  const limit = clamp(opts.limit || 20, 1, 100);
  let entries = idx.symbols.map((s) => ({
    name: s.name, kind: s.kind, path: s.path, abs: s.abs, line: s.line,
    endLine: s.endLine || s.line, container: s.container || null, qualifiedName: s.qualifiedName || s.name,
  }));
  if (opts.path) entries = entries.filter((s) => pathFilterMatches({ path: s.path, abs: s.abs }, opts.path));
  if (kindFilter) entries = entries.filter((s) => s.kind === kindFilter);
  if (exts) entries = entries.filter((s) => exts.has(path.extname(s.path).toLowerCase()));
  const exactOnly = opts.exact === true;
  const rawQuery = String(opts.query == null ? '' : opts.query).trim();
  const scored = [];
  for (const s of entries) {
    const lower = s.name.toLowerCase();
    let score = 0;
    let match = '';
    const qQualified = q.replace(/\//g, '.');
    const lowerQualified = String(s.qualifiedName || s.name).toLowerCase();
    if (!q) { score = 1; match = 'all'; }
    else if (exactOnly) {
      if (lower === q || lowerQualified === qQualified) { score = 100 + (s.name === rawQuery || s.qualifiedName === rawQuery ? 5 : 0); match = 'exact'; }
    } else if (q.includes('.') || q.includes('/')) {
      if (lowerQualified === qQualified) { score += 100; match = 'exact'; if (s.qualifiedName === rawQuery) score += 5; }
      else if (lowerQualified.startsWith(qQualified)) { score += 60; match = 'prefix'; }
      else if (lowerQualified.includes(qQualified)) { score += 40; match = 'substring'; }
      if (!match && lowerQualified.includes(q.split(/[.]/).pop())) { score += 12; match = 'token'; }
    } else {
      const nameToks = tokenize(lower);
      if (lower === q) { score += 100; match = 'exact'; if (s.name === rawQuery) score += 5; }
      else if (lower.startsWith(q)) { score += 60; match = 'prefix'; }
      else if (nameToks.some((t, i) => i > 0 && t.startsWith(q))) { score += 50; match = 'segment'; }
      else if (lower.includes(q)) { score += 40; match = 'substring'; }
      for (const qt of qTokens) {
        if (nameToks.includes(qt)) score += 12;
        else if (lower.includes(qt)) score += 6;
        if (tokenize(s.path).includes(qt)) score += 1;
      }
      if (!match && qTokens.some((qt) => nameToks.includes(qt))) match = 'token';
      if (!match && q.length >= 3) {
        let qi = 0;
        for (const ch of lower) { if (ch === q[qi]) qi++; if (qi >= q.length) break; }
        if (qi >= q.length) { score += 20; match = 'fuzzy'; }
      }
    }
    if (score > 0) scored.push({ ...s, score: Math.round(score * 100) / 100, match });
  }
  scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path) || a.line - b.line);
  return { query: String(opts.query == null ? '' : opts.query), total: scored.length, symbols: scored.slice(0, limit) };
}

function resolveInsideFile(roots, projectDir, p) {
  const raw = String(p || '').trim();
  if (!raw) return null;
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(projectDir || roots[0], raw);
  if (!inside(abs, roots)) return null;
  return abs;
}

function findSymbolForEdit(idx, args) {
  const name = String(args.name || '').trim();
  if (!name) return { error: 'name is required' };
  const qualified = name.replace(/\//g, '.');
  let candidates = idx.symbols.filter((s) => s.name === name || s.qualifiedName === qualified);
  // Leaf fallback (Class.method -> any .method) is only safe when the caller
  // disambiguated by path and/or line; otherwise it can edit the wrong class.
  if (!candidates.length && qualified.includes('.') && (args.path || args.line != null)) {
    const leaf = qualified.split('.').pop();
    candidates = idx.symbols.filter((s) => s.name === leaf);
  }
  if (args.path) {
    candidates = candidates.filter((s) => pathFilterMatches(s, args.path));
  }
  if (args.line != null) {
    const ln = Number(args.line);
    candidates = candidates.filter((s) => s.line === ln);
  }
  if (!candidates.length) {
    const ci = idx.symbols.filter((s) => s.name.toLowerCase() === name.toLowerCase());
    if (ci.length && !args.path) candidates = ci;
  }
  if (!candidates.length) return { error: 'symbol not found: ' + name };
  if (candidates.length > 1) {
    return {
      error: 'ambiguous symbol "' + name + '" — pass path and/or line. Candidates: ' +
        candidates.slice(0, 12).map((s) => s.path + ':' + s.line + ' (' + s.kind + ')').join(', '),
    };
  }
  return { symbol: candidates[0] };
}

function editSymbolInFile(cfg, roots, projectDir, args, idx, onApplied) {
  const action = String(args.action || 'replace').toLowerCase();
  if (!['replace', 'insert_before', 'insert_after', 'delete'].includes(action)) {
    return errResult('invalid action (use replace | insert_before | insert_after | delete)');
  }
  const found = findSymbolForEdit(idx, args);
  if (found.error) return errResult(found.error);
  const sym = found.symbol;
  const abs = sym.abs || path.join(roots[0], sym.path);
  const guard = checkReadableTarget(abs, roots);
  if (guard) return errResult(guard);
  if (!fs.existsSync(abs)) return errResult('file not found: ' + sym.path);
  const content = fs.readFileSync(abs, 'utf8');
  const eolMatch = content.match(/\r\n/);
  const eol = eolMatch ? '\r\n' : '\n';
  const trailing = content.endsWith('\n');
  const lines = content.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const startIdx = sym.line - 1;
  if (startIdx < 0 || startIdx >= lines.length) return errResult('symbol line out of range');
  // Never trust a stale index line blindly: the target line must still define the symbol.
  {
    const escName = String(sym.name).replace(/[^A-Za-z0-9_$]/g, (c) => '\\' + c);
    const defRe = new RegExp('(^|[^A-Za-z0-9_$])' + escName + '([^A-Za-z0-9_$]|$)');
    if (!defRe.test(lines[startIdx] || '')) {
      return errResult('symbol line changed since indexing: line ' + sym.line + ' no longer defines "' + sym.name + '" in ' + sym.path + ' — rebuild the index (semantic_index_project) and retry');
    }
  }
  const endIdx = findBlockEnd(lines, startIdx);
  let deleteRefs = null;
  if (action === 'delete') {
    const esc = String(sym.name).replace(/[^A-Za-z0-9_]/g, (c) => '\\' + c);
    const re = new RegExp('(^|[^A-Za-z0-9_$])' + esc + '(?![A-Za-z0-9_$])', 'g');
    const refFiles = [];
    let refOccurrences = 0;
    let sameFileOccurrences = 0;
    for (const f of (idx && idx.files) || []) {
      if (!f.abs) continue;
      const isOwnFile = path.resolve(f.abs).toLowerCase() === path.resolve(abs).toLowerCase();
      let data; try { data = fs.readFileSync(f.abs, 'utf8'); } catch (_) { continue; }
      if (data.includes('\u0000')) continue;
      let cnt;
      if (isOwnFile) {
        // Same-file references outside the definition range count (and block) too.
        cnt = 0;
        const ownLines = data.split(/\r?\n/);
        for (let li = 0; li < ownLines.length; li++) {
          if (li >= startIdx && li <= endIdx) continue;
          cnt += (ownLines[li].match(re) || []).length;
        }
        sameFileOccurrences = cnt;
      } else {
        cnt = (data.match(re) || []).length;
      }
      if (cnt) {
        const entry = { path: f.path, occurrences: cnt };
        if (isOwnFile) entry.sameFile = true;
        refFiles.push(entry);
        refOccurrences += cnt;
      }
    }
    refFiles.sort((x, y) => y.occurrences - x.occurrences || x.path.localeCompare(y.path));
    deleteRefs = { totalFiles: refFiles.length, totalOccurrences: refOccurrences, sameFileOccurrences, files: refFiles.slice(0, 10) };
  }
  const dryRun = args.dryRun !== false;
  if (!dryRun && cfg.allowWrite !== true) {
    return errResult('Writing is disabled for semantic adapter: set adapters.semantic.allowWrite=true to apply edits (or keep dryRun:true for preview).');
  }
  let newLines;
  const textLines = () => {
    const raw = String(args.text == null ? '' : args.text).replace(/\r\n/g, '\n');
    const arr = raw.split('\n');
    if (arr.length && arr[arr.length - 1] === '') arr.pop();
    return arr;
  };
  if (action === 'delete') {
    newLines = lines.slice(0, startIdx).concat(lines.slice(endIdx + 1));
  } else {
    const tLines = textLines();
    if (args.text == null) return errResult('text is required for action ' + action);
    if (action === 'replace') newLines = lines.slice(0, startIdx).concat(tLines, lines.slice(endIdx + 1));
    else if (action === 'insert_before') newLines = lines.slice(0, startIdx).concat(tLines, lines.slice(startIdx));
    else newLines = lines.slice(0, endIdx + 1).concat(tLines, lines.slice(endIdx + 1));
  }
  const newContent = newLines.join(eol) + (trailing ? eol : '');
  const changed = newContent !== content;
  const before = lines.slice(Math.max(0, startIdx - 2), Math.min(lines.length, endIdx + 3)).join('\n');
  const afterStart = action === 'replace' || action === 'delete' ? Math.max(0, startIdx - 2) : startIdx;
  const previewCount = action === 'replace' || action === 'delete'
    ? Math.max((endIdx - startIdx) + 5, (args.text ? String(args.text).split('\n').length : 0) + 4)
    : (args.text ? String(args.text).split('\n').length : 0) + (endIdx - startIdx + 1) + 4;
  const after = newLines.slice(Math.max(0, afterStart), Math.min(newLines.length, afterStart + previewCount)).join('\n');
  const result = {
    applied: false,
    dryRun: true,
    action,
    symbol: { name: sym.name, kind: sym.kind, path: sym.path, line: sym.line, endLine: sym.endLine || sym.line, qualifiedName: sym.qualifiedName || sym.name },
    startLine: startIdx + 1,
    endLine: endIdx + 1,
    changedLines: newLines.length - lines.length,
    bytesBefore: Buffer.byteLength(content, 'utf8'),
    bytesAfter: Buffer.byteLength(newContent, 'utf8'),
    preview: { before: before.slice(0, 2500), after: after.slice(0, 2500) },
    ...(deleteRefs ? { references: deleteRefs, blockedByReferences: deleteRefs.totalFiles > 0 && args.force !== true } : {}),
  };
  if (action === 'delete' && !dryRun && args.force !== true && deleteRefs && deleteRefs.totalFiles > 0) {
    return errResult('safe_delete blocked: "' + sym.name + '" is still referenced in ' + deleteRefs.totalFiles + ' file(s) (' + deleteRefs.files.map((f) => f.path).join(', ') + '). Pass force:true to delete anyway.');
  }
  if (dryRun || !changed) return jsonText(result);
  try { safeWriteText(abs, newContent, roots); }
  catch (e) { return errResult(e && e.message ? e.message : String(e)); }
  if (typeof onApplied === 'function') onApplied();
  result.applied = true;
  result.dryRun = false;
  return jsonText(result);
}

function inlineSymbolInFile(cfg, roots, projectDir, args, onApplied) {
  const name = String(args && args.name || '').trim();
  if (!/^[A-Za-z_$][\w$]*$/.test(name)) return errResult('name must be a valid identifier');
  const abs = resolveInsideFile(roots, projectDir, args && args.path);
  if (!abs) return errResult('path is required and must be inside allowed roots');
  const guard = checkReadableTarget(abs, roots);
  if (guard) return errResult(guard);
  if (!fs.existsSync(abs)) return errResult('file not found: ' + (args && args.path));
  const content = fs.readFileSync(abs, 'utf8');
  const eol = /\r\n/.test(content) ? '\r\n' : '\n';
  const trailing = content.endsWith('\n');
  const lines = content.split(/\r?\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const escName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declRe = new RegExp('^(\\s*)(?:export\\s+)?(?:const|let|var)\\s+' + escName + '\\s*=\\s*(.+?);?\\s*$');
  let declIdx = -1; let expr = '';
  for (let i = 0; i < lines.length; i++) {
    const m = declRe.exec(lines[i]);
    if (m) { declIdx = i; expr = String(m[2] || '').trim().replace(/;$/, ''); break; }
  }
  if (declIdx < 0) return errResult('inline_symbol could not find a simple const/let/var declaration for "' + name + '"');
  if (!expr || /[;{}]/.test(expr)) return errResult('inline_symbol supports simple single-line expression initializers only');
  const useRe = new RegExp('\\b' + escName + '\\b', 'g');
  const outLines = []; let replacements = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i === declIdx) continue;
    if (i > declIdx) {
      const lineRe = new RegExp('\\b' + escName + '\\b', 'g');
      if (lineRe.test(lines[i])) {
        const replaced = lines[i].replace(useRe, function () { replacements += 1; return '(' + expr + ')'; });
        outLines.push(replaced); continue;
      }
    }
    outLines.push(lines[i]);
  }
  const newContent = outLines.join(eol) + (trailing ? eol : '');
  const dryRun = args.dryRun !== false;
  const result = {
    applied: false, dryRun: true, action: 'inline', name,
    path: path.relative(projectDir || roots[0], abs).replace(/\\/g, '/'),
    line: declIdx + 1, expression: expr, replacements, changed: newContent !== content,
    preview: {
      before: lines.slice(Math.max(0, declIdx - 2), Math.min(lines.length, declIdx + 6)).join('\n').slice(0, 2500),
      after: outLines.slice(Math.max(0, declIdx - 2), Math.min(outLines.length, declIdx + 6)).join('\n').slice(0, 2500),
    },
  };
  if (dryRun || !result.changed) return jsonText(result);
  if (cfg.allowWrite !== true) return errResult('inline_symbol writes are disabled; set adapters.semantic.allowWrite=true and pass dryRun:false');
  try { safeWriteText(abs, newContent, roots); }
  catch (e) { return errResult(e && e.message ? e.message : String(e)); }
  if (typeof onApplied === 'function') onApplied();
  result.applied = true; result.dryRun = false;
  return jsonText(result);
}

function fileTokenWeights(idx, filePath) {
  const weights = new Map();
  let total = 0;
  for (const doc of idx.docs) {
    if (doc.path !== filePath) continue;
    for (const [term, tf] of doc.tf) {
      weights.set(term, (weights.get(term) || 0) + tf);
      total += tf;
    }
  }
  const out = new Map();
  for (const [term, tf] of weights) {
    const w = (1 + Math.log(tf)) * idfOf(idx, term);
    out.set(term, w);
  }
  let norm = 0;
  for (const w of out.values()) norm += w * w;
  return { weights: out, norm: Math.sqrt(norm) || 1, total };
}

function relatedFiles(idx, filePath, opts = {}) {
  const limit = clamp(opts.limit || 8, 1, 30);
  const target = idx.files.find((f) => f.path.toLowerCase() === String(filePath).toLowerCase());
  if (!target) return { path: filePath, results: [] };
  const a = fileTokenWeights(idx, target.path);
  const scored = [];
  for (const f of idx.files) {
    if (f.path === target.path) continue;
    const b = fileTokenWeights(idx, f.path);
    let dot = 0;
    const shared = [];
    for (const [term, wa] of a.weights) {
      const wb = b.weights.get(term);
      if (!wb) continue;
      dot += wa * wb;
      shared.push({ term, score: wa * wb });
    }
    if (!shared.length) continue;
    shared.sort((x, y) => y.score - x.score);
    scored.push({
      path: f.path,
      score: Math.round((dot / (a.norm * b.norm)) * 10000) / 10000,
      sharedTerms: shared.slice(0, 8).map((x) => x.term),
      symbols: (f.symbols || []).slice(0, 6).map((s) => s.name),
    });
  }
  scored.sort((x, y) => y.score - x.score || x.path.localeCompare(y.path));
  return { path: target.path, results: scored.slice(0, limit) };
}

function makeContext(idx, roots, args) {
  const query = String(args.query || '').trim();
  if (!query) return null;
  const maxChars = clamp(args.maxChars || 12000, 500, 100000);
  const maxResults = clamp(args.maxResults || 8, 1, 25);
  const search = searchIndex(idx, query, { limit: maxResults, path: args.path, extensions: args.extensions });
  const sym = searchSymbolsIndex(idx, { query, limit: 12, path: args.path, extensions: args.extensions });
  const sections = [];
  let out = '# Semantic context: ' + query + '\n\n';
  if (args.includeSymbols !== false && sym.symbols.length) {
    const symBlock = '## Relevant symbols\n' + sym.symbols.map((s) => '- ' + s.path + ':' + s.line + ' — ' + s.kind + ' ' + s.name).join('\n') + '\n\n';
    if (out.length + symBlock.length < maxChars) { out += symBlock; sections.push('symbols'); }
  }
  const picked = [];
  for (const r of search.results) {
    const block = '## ' + r.path + ':' + r.startLine + '-' + r.endLine + ' (score ' + r.score + ')\n```\n' + r.snippet + '\n```\n\n';
    if (out.length + block.length > maxChars) {
      const room = maxChars - out.length;
      if (room > 120 && !picked.length) {
        out += block.slice(0, room);
        picked.push({ ...r, truncated: true });
      }
      break;
    }
    out += block;
    picked.push(r);
  }
  return {
    query, maxChars, usedChars: out.length,
    results: picked, symbols: sym.symbols,
    context: out.length > maxChars ? out.slice(0, maxChars) : out,
  };
}

function getLspServiceShared(cfg, ctx) {
  if (cfg && cfg._lspService) return cfg._lspService;
  try {
    const st = ctx && ctx.marina && ctx.marina.state && typeof ctx.marina.state.get === 'function' ? ctx.marina.state.get('lsp') : null;
    if (st && st.own && st.own.service) return st.own.service;
  } catch (_) { /* no shared service: heuristic only */ }
  return null;
}
function withTimeout(promise, ms) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((_, reject) => setTimeout(() => reject(new Error('lsp-timeout')), ms)),
  ]);
}

function createSemanticAdapter(cfg, ctx) {
  cfg = cfg || {};
  ctx = ctx || {};
  const roots = rootsOf(cfg, ctx);
  const projectDir = ctx.projectDir || roots[0];
  function getLspService() { return getLspServiceShared(cfg, ctx); }
  async function enrichSymbolsWithLsp(results) {
    const service = getLspService();
    if (!service || typeof service.documentSymbols !== 'function' || !results.length) return false;
    const byFile = new Map();
    for (const s of results) {
      const key = s.abs || s.path;
      if (!byFile.has(key)) byFile.set(key, []);
      byFile.get(key).push(s);
    }
    let enriched = 0;
    let fileCount = 0;
    for (const [file, list] of byFile) {
      if (fileCount >= 8) break;
      fileCount++;
      let flat = null;
      try {
        const doc = await withTimeout(service.documentSymbols({ path: file }), 8000);
        flat = (doc && (doc.symbolsFlat || doc.symbols)) || null;
        if (!flat && doc && Array.isArray(doc.symbols)) flat = doc.symbols;
      } catch (_) { flat = null; }
      if (!Array.isArray(flat) || !flat.length) continue;
      for (const s of list) {
        const candidates = flat.filter((x) => x && x.name === s.name);
        if (!candidates.length) continue;
        candidates.sort((x, y) => Math.abs((x.line || 0) - s.line) - Math.abs((y.line || 0) - s.line));
        const best = candidates[0];
        if (Math.abs((best.line || s.line) - s.line) > 5) continue;
        const namePath = String(best.namePath || '');
        const parts = namePath.split('/').filter(Boolean);
        s.source = 'lsp';
        if (best.endLine) s.endLine = best.endLine;
        if (best.line) s.line = best.line;
        if (parts.length > 1) {
          s.container = parts.slice(0, -1).join('.');
          s.qualifiedName = parts.join('.');
        }
        if (best.kindName) s.kindName = best.kindName;
        s.lsp = { line: best.line, endLine: best.endLine, column: best.column, endColumn: best.endColumn };
        enriched++;
      }
    }
    return enriched > 0;
  }
  let indexCache = null; // per-adapter instance (isolated between Marina instances / projects)
  const INDEX_TTL_MS = 60000;
  const HASH_SWEEP_MS = effectiveHashSweepMs(cfg);
  function contentHashSweepChanged(idx) {
    // Periodic content-hash sweep catches same-size/same-mtime edits that the
    // fast stat signature cannot see (amortized: at most once per HASH_SWEEP_MS).
    for (const f of idx.files || []) {
      if (!f.hash) continue;
      let content;
      try { content = fs.readFileSync(f.abs, 'utf8'); } catch (_) { return true; }
      if (contentHashOf(content) !== f.hash) return true;
    }
    return false;
  }
  function freshIndex(rebuild) {
    if (rebuild || !indexCache) { indexCache = buildIndex(roots, cfg); indexCache._hashSweepAt = Date.now(); return indexCache; }
    const age = Date.now() - (indexCache.builtAtMs || 0);
    let reason = null;
    if (age > INDEX_TTL_MS) reason = 'ttl-expired';
    else {
      try { if (liveIndexSignature(roots, cfg, indexCache) !== indexCache.signature) reason = 'files-changed'; } catch (_) { reason = 'files-changed'; }
      if (!reason && Date.now() - (indexCache._hashSweepAt || 0) >= HASH_SWEEP_MS) {
        indexCache._hashSweepAt = Date.now();
        try { if (contentHashSweepChanged(indexCache)) reason = 'content-changed'; } catch (_) { reason = 'content-changed'; }
      }
    }
    if (reason) {
      indexCache = buildIndex(roots, cfg);
      indexCache._hashSweepAt = Date.now();
      indexCache.autoRebuilt = true;
      indexCache.rebuiltReason = reason;
    }
    return indexCache;
  }
  const tools = [
    {
      name: 'index_project',
      description: 'Build/refresh the local semantic index (terms, ranked chunks, symbols) for the configured roots.',
      inputSchema: { type: 'object', properties: { rebuild: { type: 'boolean' } } },
      handler: async (a) => {
        const idx = freshIndex(a && a.rebuild !== false);
        return jsonText({ ok: true, ...indexStats(idx) });
      },
    },
    {
      name: 'semantic_search',
      description: 'Ranked semantic/full-text retrieval over code and docs using a local TF-IDF/BM25 index (camelCase/snake_case aware, path/symbol boosted). Returns chunks with path, lines, score and snippet.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
          path: { type: 'string', description: 'Optional file/directory prefix filter (relative or absolute inside roots).' },
          extensions: { type: 'array', items: { type: 'string' }, description: 'Optional extension filter, e.g. [".js", ".md"].' },
        },
        required: ['query'],
      },
      handler: async (a) => {
        const query = String(a && a.query != null ? a.query : '').trim();
        if (!query) return errResult('query is required');
        const idx = freshIndex(false);
        const res = searchIndex(idx, query, { limit: a.limit, path: a.path, extensions: a.extensions });
        return jsonText({ ok: true, ...res });
      },
    },
    {
      name: 'semantic_context',
      description: 'Build a compact context bundle for a task/query: top ranked snippets plus matching symbol definitions, trimmed to maxChars for an agent prompt.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          maxChars: { type: 'number' },
          maxResults: { type: 'number' },
          path: { type: 'string' },
          extensions: { type: 'array', items: { type: 'string' } },
          includeSymbols: { type: 'boolean' },
        },
        required: ['query'],
      },
      handler: async (a) => {
        const bundle = makeContext(freshIndex(false), roots, a || {});
        return bundle ? jsonText({ ok: true, ...bundle }) : errResult('query is required');
      },
    },
    {
      name: 'search_symbols',
      description: 'Fuzzy/ranked symbol search over definitions extracted from the project (name, qualifiedName like Class.method, kind, path, line, endLine, score, match type: exact/prefix/segment/substring/token/fuzzy; exact:true returns exact names only; qualified queries accept Class.method or Class/method).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          kind: { type: 'string', description: 'Optional kind filter: function, class, method, interface, type, const, ...' },
          path: { type: 'string' },
          exact: { type: 'boolean', description: 'When true, only exact (case-insensitive) name matches are returned.' },
          lsp: { type: 'boolean', description: 'When true (default), enrich top results with true LSP documentSymbol ranges/containers when a language server is available; falls back to heuristic ranges.' },
          limit: { type: 'number' },
        },
      },
      handler: async (a) => {
        const idx = freshIndex(false);
        const res = searchSymbolsIndex(idx, a || {});
        let engine = 'heuristic';
        if (!a || a.lsp !== false) {
          try { if (await enrichSymbolsWithLsp(res.symbols)) engine = 'lsp+heuristic'; } catch (_) { /* heuristic only */ }
        }
        return jsonText({ ok: true, engine, ...res });
      },
    },
    {
      name: 'impact_analysis',
      description: 'Analyze impact of a file: its defined symbols, TF-IDF related files, and other files referencing those symbol names (word-boundary occurrences). When a language server is available, also returns true LSP references (lspReferences); set lsp:false for heuristic only.',
      inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'File path (relative or absolute inside roots)' }, limit: { type: 'number', description: 'Max related files (default 8, max 30)' }, lsp: { type: 'boolean', description: 'Enrich with LSP references when available (default true).' } }, required: ['path'] },
      handler: async (a) => {
        const idx = freshIndex(false);
        const rawPath = String((a && a.path) || '').trim();
        if (!rawPath) return errResult('path is required');
        const relWant = normRel(rawPath).toLowerCase().replace(/^\.\//, '');
        const absWant = path.resolve(rawPath).toLowerCase();
        const target = idx.files.find((f) => f.path.toLowerCase() === relWant)
          || idx.files.find((f) => String(f.abs || '').toLowerCase() === absWant)
          || idx.files.find((f) => f.path.toLowerCase().endsWith('/' + relWant));
        if (!target) return errResult('file not indexed: ' + rawPath + ' (run index_project first)');
        const symbols = target.symbols || [];
        const names = [...new Set(symbols.map((x) => x.name).filter((n) => n && n.length >= 2))];
        const referencing = [];
        let totalOccurrences = 0;
        for (const f of idx.files) {
          if (f.path === target.path) continue;
          let data; try { data = fs.readFileSync(f.abs, 'utf8'); } catch (_) { continue; }
          if (data.includes('\u0000')) continue;
          const hits = []; const bySymbol = {}; let occ = 0;
          const patterns = [];
          for (const name of names) {
            const esc = name.replace(/[^A-Za-z0-9_]/g, (c) => '\\' + c);
            const re = new RegExp('(^|[^A-Za-z0-9_$])' + esc + '(?![A-Za-z0-9_$])', 'g');
            const cnt = (data.match(re) || []).length;
            if (cnt) { hits.push(name); bySymbol[name] = cnt; occ += cnt; patterns.push({ name, re: new RegExp('(^|[^A-Za-z0-9_$])' + esc + '(?![A-Za-z0-9_$])') }); }
          }
          if (occ) {
            const samples = [];
            const fileLines = data.split(/\r?\n/);
            for (let li = 0; li < fileLines.length && samples.length < 3; li++) {
              const hit = patterns.find((p) => p.re.test(fileLines[li]));
              if (hit) samples.push({ symbol: hit.name, line: li + 1, text: fileLines[li].trim().slice(0, 160) });
            }
            referencing.push({ path: f.path, occurrences: occ, symbols: hits.slice(0, 10), bySymbol, samples }); totalOccurrences += occ;
          }
        }
        referencing.sort((x, y) => y.occurrences - x.occurrences || x.path.localeCompare(y.path));
        const related = relatedFiles(idx, target.path, { limit: a && a.limit });
        let engine = 'heuristic';
        let lspReferences = null;
        if (!a || a.lsp !== false) {
          try {
            const service = getLspService();
            if (service && typeof service.references === 'function') {
              const targetLines = fs.readFileSync(target.abs, 'utf8').split(/\r?\n/);
              const agg = new Map();
              let serverId = null;
              let anyOk = false;
              for (const sym of symbols.filter((x) => x.name && x.name.length >= 3).slice(0, 5)) {
                const lineText = targetLines[sym.line - 1] || '';
                const colIdx = lineText.indexOf(sym.name);
                const character = colIdx >= 0 ? colIdx + 1 : 1;
                let out;
                try { out = await withTimeout(service.references({ path: target.abs, line: sym.line, character, includeDeclaration: false }), 8000); }
                catch (_) { continue; }
                if (!out || out.ok === false) continue;
                anyOk = true;
                serverId = out.server || serverId;
                for (const loc of (out.locations || [])) {
                  const locPath = loc.path || loc.file;
                  if (!locPath) continue;
                  const absLoc = path.resolve(String(locPath));
                  if (absLoc.toLowerCase() === path.resolve(target.abs).toLowerCase()) continue;
                  let rel = idx.files.find((f) => path.resolve(f.abs).toLowerCase() === absLoc.toLowerCase())?.path;
                  if (!rel) {
                    const relToProject = path.relative(projectDir, absLoc);
                    rel = relToProject && !relToProject.startsWith('..') ? relToProject.split(path.sep).join('/') : path.basename(absLoc);
                  }
                  if (!agg.has(rel)) agg.set(rel, { path: rel, occurrences: 0, lines: [] });
                  const entry = agg.get(rel);
                  entry.occurrences++;
                  const ln = loc.start && loc.start.line;
                  if (ln && !entry.lines.includes(ln)) entry.lines.push(ln);
                }
              }
              if (anyOk) {
                engine = 'lsp+heuristic';
                const files = [...agg.values()].sort((x, y) => y.occurrences - x.occurrences || x.path.localeCompare(y.path));
                for (const f of files) f.lines.sort((x, y) => x - y);
                lspReferences = { server: serverId, totalFiles: files.length, totalOccurrences: files.reduce((n, f) => n + f.occurrences, 0), files: files.slice(0, 50) };
              }
            }
          } catch (_) { /* heuristic only */ }
        }
        return jsonText({
          ok: true, engine, path: target.path, symbols,
          relatedFiles: related.results,
          referencingFiles: referencing.slice(0, 50),
          ...(lspReferences ? { lspReferences } : {}),
          totals: { referencingFiles: referencing.length, occurrences: totalOccurrences },
        });
      },
    },
    {
      name: 'related_files',
      description: 'Find files semantically related to a given file (TF-IDF cosine similarity over shared terms). Useful for discovering tests, callers and sibling modules.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' }, limit: { type: 'number' } },
        required: ['path'],
      },
      handler: async (a) => {
        const abs = resolveInsideFile(roots, projectDir, a && a.path);
        if (!abs) return errResult('path is required and must be inside allowed roots');
        const idx = freshIndex(false);
        let rel = idx.files.find((f) => f.abs.toLowerCase() === abs.toLowerCase())?.path;
        if (!rel) {
          // Also accept root-relative index paths.
          rel = idx.files.find((f) => f.path.toLowerCase() === normRel(a.path).toLowerCase())?.path;
        }
        if (!rel) return errResult('file not indexed: ' + (a && a.path));
        return jsonText({ ok: true, ...relatedFiles(idx, rel, a || {}) });
      },
    },
    {
      name: 'edit_symbol',
      description: 'Preview/apply a symbol-level edit (replace, insert_before, insert_after, delete) using a regex/heuristic definition locator. dryRun defaults true; writing requires adapters.semantic.allowWrite=true.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          action: { type: 'string', enum: ['replace', 'insert_before', 'insert_after', 'delete'] },
          text: { type: 'string' },
          path: { type: 'string', description: 'Optional file path filter (relative or absolute) to disambiguate.' },
          line: { type: 'number', description: 'Optional definition line number to disambiguate.' },
          dryRun: { type: 'boolean' },
          force: { type: 'boolean', description: 'For delete: allow deletion even when the symbol is referenced in other files (safe_delete guard).' },
        },
        required: ['name'],
      },
      handler: async (a) => editSymbolInFile(cfg, roots, projectDir, a || {}, freshIndex(false), () => { indexCache = null; }),
    },
  ];
  // Symbol-editing compatibility names (own implementation backed by edit_symbol).
  const aliasDefs = [
    ['replace_symbol_body', 'replace', 'Replace a symbol definition body (compatibility name for edit_symbol replace).'],
    ['insert_before_symbol', 'insert_before', 'Insert text before a symbol definition (compatibility name for edit_symbol insert_before).'],
    ['insert_after_symbol', 'insert_after', 'Insert text after a symbol definition (compatibility name for edit_symbol insert_after).'],
    ['safe_delete_symbol', 'delete', 'Preview/apply deletion of a symbol definition (compatibility name for edit_symbol delete). Blocked when other files still reference the symbol unless force:true (Serena-style safe_delete).'],
  ];
  for (const [aliasName, action, description] of aliasDefs) {
    tools.push({
      name: aliasName, description,
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' }, name_path: { type: 'string' }, body: { type: 'string' }, content: { type: 'string' }, text: { type: 'string' },
          path: { type: 'string' }, relative_path: { type: 'string' }, line: { type: 'number' }, dryRun: { type: 'boolean' }, force: { type: 'boolean' },
        },
        required: ['name'],
      },
      handler: async (a) => {
        a = a || {};
        const textVal = a.body != null ? a.body : (a.content != null ? a.content : a.text);
        return editSymbolInFile(cfg, roots, projectDir, {
          ...a, action, text: textVal, name: a.name || a.name_path || '',
          path: a.path || a.relative_path,
        }, freshIndex(false), () => { indexCache = null; });
      },
    });
  }
  tools.push({
    name: 'inline_symbol',
    description: 'Inline a simple single-line const/let/var declaration in a file: removes the declaration and replaces later references with the initializer expression (dryRun defaults true; writing requires adapters.semantic.allowWrite=true).',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path (relative or absolute) inside allowed roots.' },
        name: { type: 'string', description: 'Variable/constant identifier to inline.' },
        dryRun: { type: 'boolean' },
      },
      required: ['path', 'name'],
    },
    handler: async (a) => inlineSymbolInFile(cfg, roots, projectDir, a || {}, () => { indexCache = null; }),
  });
  tools.push({
    name: 'restart_language_server', description: 'Rebuild the own semantic/language index (own equivalent of restart_language_server; no external LSP required).',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => {
      indexCache = null;
      const idx = freshIndex(true);
      return jsonText({ ok: true, backend: 'own-semantic-index', restarted: true, ...indexStats(idx) });
    },
  });
  tools.push({
    name: 'symbol_context',
    description: 'Deep own static symbol context: definition, signature, parameters, doc comment, classified references (call/import/type/reference), callers, callees and imports. Works without JetBrains/LSP (heuristic index; no paid backend).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Symbol name or qualified name (Class.method)' },
        path: { type: 'string', description: 'Optional file path filter to disambiguate definitions' },
        line: { type: 'number', description: 'Optional definition line to disambiguate' },
        maxReferences: { type: 'number', description: 'Max references/callers (default 60, max 300)' },
        maxScanFiles: { type: 'number', description: 'Max indexed files to scan (default 800, max 3000)' },
      },
      required: ['name'],
    },
    handler: async (a) => {
      const res = symbolContext(freshIndex(false), a || {});
      return res.ok ? jsonText(res) : errResult(res.error + (res.suggestions && res.suggestions.length ? ' | suggestions: ' + res.suggestions.map((s) => s.qualifiedName || s.name).join(', ') : ''));
    },
  });
  tools.push({
    name: 'call_graph',
    description: 'Own static call graph for a symbol: callers and callees (depth 1-3), bounded nodes/edges with evidence locations. Works without LSP/JetBrains using heuristic symbol resolution.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Symbol name or qualified name' },
        path: { type: 'string', description: 'Optional file path filter to disambiguate' },
        line: { type: 'number' },
        direction: { type: 'string', enum: ['callers', 'callees', 'both'], description: 'Traversal direction (default both)' },
        depth: { type: 'number', description: 'Depth 1-3 (default 1)' },
        maxNodes: { type: 'number', description: 'Max graph nodes (default 40, max 120)' },
        maxEdges: { type: 'number', description: 'Max graph edges (default 100, max 300)' },
        maxScanFiles: { type: 'number', description: 'Max indexed files scanned for callers (default 800, max 3000)' },
      },
      required: ['name'],
    },
    handler: async (a) => {
      const res = callGraph(freshIndex(false), a || {});
      return res.ok ? jsonText(res) : errResult(res.error);
    },
  });
  tools.push({
    name: 'type_hierarchy',
    description: 'Own static class/interface/type hierarchy: extends/implements relations, ancestors, descendants and members (fields/methods) with locations. Heuristic across common languages; no JetBrains/LSP required.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Type/class/interface name' },
        path: { type: 'string', description: 'Optional file path filter' },
        line: { type: 'number' },
        direction: { type: 'string', enum: ['up', 'down', 'both'], description: 'Traverse ancestors, descendants or both (default both)' },
        depth: { type: 'number', description: 'Traversal depth 1-4 (default 2)' },
        maxNodes: { type: 'number', description: 'Max nodes per direction (default 60, max 200)' },
      },
      required: ['name'],
    },
    handler: async (a) => {
      const res = typeHierarchy(freshIndex(false), a || {});
      return res.ok ? jsonText(res) : errResult(res.error);
    },
  });
  tools.push({
    name: 'diagnostics',
    description: 'Own static file diagnostics without LSP/JetBrains: unmatched/mismatched/unclosed brackets (comments/strings masked), unresolved relative imports (JS/TS/Dart/Python), and TODO/FIXME markers. Structured severities/locations.',
    inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'File path inside project roots' }, maxDiagnostics: { type: 'number', description: 'Max diagnostics (default 100, max 500)' } }, required: ['path'] },
    handler: async (a) => {
      const args = a || {};
      const abs = resolveInsideFile(roots, projectDir, args.path);
      if (!abs) return errResult('path is required and must be inside allowed roots');
      let st; try { st = fs.statSync(abs); } catch (_) { return errResult('cannot read file: ' + args.path); }
      if (!st.isFile()) return errResult('not a file: ' + args.path);
      const root = roots.find((r) => { try { const rel = path.relative(r, abs); return rel && !rel.startsWith('..') && !path.isAbsolute(rel); } catch (_) { return false; } }) || projectDir;
      const rel = normRel(path.relative(root, abs));
      const entry = { abs, path: rel || path.basename(abs), size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ext: path.extname(abs).toLowerCase() };
      const res = fileDiagnostics({ files: [entry] }, args);
      return res.ok ? jsonText(res) : errResult(res.error);
    },
  });
  tools.push({
    name: 'debug_failure',
    description: 'Debug dossier from error/stack-trace text without LSP/JetBrains: parses JS/TS/Python/Java/Kotlin/Dart/.NET/Go/Rust frames, resolves them to project files, includes source snippets, enclosing symbols, static diagnostics, related test files, callers/callees and next-step suggestions.',
    inputSchema: { type: 'object', properties: { error: { type: 'string', description: 'Stack trace, test failure or error output' }, maxFrames: { type: 'number', description: 'Max stack frames to analyze (default 12, max 30)' } }, required: ['error'] },
    handler: async (a) => {
      const res = debugFailure(null, a || {}, { roots, projectDir });
      return res.ok ? jsonText(res) : errResult(res.error);
    },
  });
  function prompts() {
    return [{ name: 'explain_code', description: 'Explain code/symbols with semantic search, symbol lookup and project memories', arguments: [{ name: 'query', description: 'Symbol, file or question to explain', required: true }] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'explain_code') return null;
    const query = args && args.query != null ? String(args.query).trim() : '';
    const text = 'Explain the following using Marina semantic tools' + (query ? ': ' + query : ' (ask the user what to explain)') + ':\n\n1. memory_project_list first — read any relevant project memories for context.\n2. semantic_context for a compact context bundle; search_symbols for exact definitions (qualified names like Class.method work too).\n3. impact_analysis or related_files when asked about effects/callers.\nAnswer with concrete file paths and line numbers; admit when something is not found in the index.';
    return { description: 'Guided code explanation via semantic search and project memories', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return { id: 'semantic', tools, prompts, getPrompt };
}

module.exports = { createSemanticAdapter, tokenize, extractSymbols, findBlockEnd };
