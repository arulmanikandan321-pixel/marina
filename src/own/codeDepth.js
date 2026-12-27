'use strict';
/**
 * Marina own code-depth analysis (MIT, zero deps): static symbol context,
 * call graph and type hierarchy built on the local semantic index.
 * Heuristic by design; no JetBrains/paid backend or external code required.
 */
const fs = require('node:fs');
const path = require('node:path');

const CALL_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'return', 'typeof', 'instanceof', 'delete',
  'new', 'throw', 'else', 'do', 'try', 'await', 'yield', 'super', 'this', 'constructor', 'case', 'when',
  'match', 'sizeof', 'alignof', 'assert', 'print', 'println', 'printf', 'require', 'import', 'lambda',
  'async', 'of', 'in', 'is', 'as', 'not', 'and', 'or', 'def', 'fn', 'func', 'class', 'interface', 'struct',
  'enum', 'type', 'const', 'let', 'var', 'public', 'private', 'protected', 'static', 'final', 'abstract',
  'override', 'void', 'int', 'long', 'float', 'double', 'bool', 'boolean', 'string', 'str', 'number', 'any',
  'unknown', 'never', 'object', 'Array', 'Map', 'Set', 'Promise', 'String', 'Number', 'Boolean', 'Object',
  'Math', 'JSON', 'Date', 'RegExp', 'Error', 'console', 'ifelse', 'elif', 'unless', 'until', 'foreach',
]);
const TYPE_KINDS = new Set(['class', 'interface', 'type', 'enum', 'struct', 'trait', 'impl']);
const EXT_TO_LANG = new Map([
  ['.js', 'js'], ['.mjs', 'js'], ['.cjs', 'js'], ['.jsx', 'js'], ['.ts', 'ts'], ['.tsx', 'ts'],
  ['.py', 'py'], ['.java', 'java'], ['.kt', 'kt'], ['.kts', 'kt'], ['.cs', 'cs'], ['.go', 'go'],
  ['.rs', 'rs'], ['.dart', 'dart'], ['.swift', 'swift'], ['.php', 'php'], ['.rb', 'rb'],
  ['.scala', 'scala'], ['.c', 'c'], ['.h', 'c'], ['.cc', 'c'], ['.cpp', 'c'], ['.cxx', 'c'], ['.hpp', 'c'],
]);
const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.py', '.java', '.kt', '.kts', '.cs', '.go', '.rs', '.dart', '.swift', '.php', '.rb', '.scala', '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.vue', '.svelte', '.astro']);
function isCodeFile(f) { return CODE_EXT.has(String((f && path.extname(f.path || f.abs || '')) || '').toLowerCase()); }

function normPath(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function wordRe(name) { return new RegExp('(^|[^A-Za-z0-9_$])' + escapeRe(name) + '(?![A-Za-z0-9_$])', 'g'); }
function symbolId(s) { return (s.path || '') + ':' + s.line + ':' + (s.qualifiedName || s.name); }
function symSummary(s) {
  if (!s) return null;
  return { name: s.name, qualifiedName: s.qualifiedName || s.name, kind: s.kind, path: s.path, line: s.line, endLine: s.endLine, container: s.container || null, containerChain: s.containerChain || [], def: s.def !== false };
}

/** Mask comments and string literals with spaces while preserving offsets/newlines. */
function maskCodeText(data, ext) {
  const e = String(ext || '').toLowerCase();
  const hashComment = ['.py', '.rb', '.sh', '.bash', '.ps1', '.yml', '.yaml', '.toml'].includes(e);
  const slashComment = !hashComment || e === '.php';
  const s = String(data || '');
  const out = s.split('');
  const n = s.length;
  const blank = (i) => { if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' '; };
  const jsRegex = ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.vue', '.svelte', '.astro'].includes(e);
  const regexOpeners = '(,=:[!&|?{};+-*%<>^~';
  let prevSig = '';
  let i = 0;
  while (i < n) {
    const c = s[i], next = s[i + 1];
    if (hashComment && c === '#') {
      while (i < n && s[i] !== '\n') { blank(i); i++; }
      continue;
    }
    if (slashComment && c === '/' && next === '/') {
      while (i < n && s[i] !== '\n') { blank(i); i++; }
      continue;
    }
    if (slashComment && c === '/' && next === '*') {
      blank(i); blank(i + 1); i += 2;
      while (i < n && !(s[i] === '*' && s[i + 1] === '/')) { blank(i); i++; }
      if (i < n) { blank(i); blank(i + 1); i += 2; }
      continue;
    }
    if (jsRegex && c === '/' && next !== '/' && next !== '*'
      && (prevSig === '' || regexOpeners.includes(prevSig)
        || /(?:^|[^A-Za-z0-9_$])(?:return|case|throw|typeof|void|delete|in|of|yield|await)\s*$/.test(s.slice(Math.max(0, i - 24), i)))) {
      blank(i); i++;
      let inClass = false;
      while (i < n && s[i] !== '\n' && s[i] !== '\r') {
        const ch = s[i];
        if (ch === '\\' && i + 1 < n) { blank(i); blank(i + 1); i += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        blank(i);
        if (ch === '/' && !inClass) { i++; break; }
        i++;
      }
      while (i < n && /[A-Za-z]/.test(s[i])) { blank(i); i++; }
      prevSig = '/';
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const q = c;
      const triple = (e === '.py' || e === '.rb') && s.slice(i, i + 3) === q.repeat(3);
      const len = triple ? 3 : 1;
      for (let k = 0; k < len; k++) blank(i + k);
      i += len;
      while (i < n) {
        if (s[i] === '\\' && i + 1 < n) { blank(i); blank(i + 1); i += 2; continue; }
        if (triple ? s.slice(i, i + 3) === q.repeat(3) : s[i] === q) {
          for (let k = 0; k < len; k++) blank(i + k);
          i += len;
          break;
        }
        blank(i); i++;
      }
      prevSig = q;
      continue;
    }
    if (!/\s/.test(c)) prevSig = c;
    i++;
  }
  return out.join('');
}

function createReader(maxCache = 80) {
  const cache = new Map();
  function get(file) {
    const key = file.abs || file.path;
    const hit = cache.get(key);
    if (hit && hit.mtimeMs === file.mtimeMs && hit.size === file.size) return hit;
    let content = '';
    try {
      const st = fs.statSync(file.abs);
      if (st.isFile() && st.size <= 1024 * 1024) content = fs.readFileSync(file.abs, 'utf8');
    } catch (_) { content = ''; }
    const lines = content ? content.split(/\r?\n/) : [];
    const ext = path.extname(file.abs || file.path || '').toLowerCase();
    const masked = content ? maskCodeText(content, ext) : '';
    const maskedLines = masked ? masked.split(/\r?\n/) : [];
    const entry = { content, lines, masked, maskedLines, mtimeMs: file.mtimeMs, size: file.size, ext, lang: EXT_TO_LANG.get(ext) || '' };
    cache.set(key, entry);
    if (cache.size > maxCache) { const first = cache.keys().next().value; if (first) cache.delete(first); }
    return entry;
  }
  return { get };
}

function rankSymbolCandidates(idx, name, opts) {
  const raw = String(name || '').trim();
  if (!raw) return [];
  const norm = raw.replace(/\//g, '.');
  const pathFilter = opts && opts.path ? normPath(opts.path).toLowerCase() : '';
  const lineFilter = opts && Number.isFinite(Number(opts.line)) ? Number(opts.line) : null;
  const kindFilter = opts && opts.kind ? String(opts.kind).toLowerCase() : '';
  const all = (idx.symbols || []).filter((s) => isCodeFile({ path: s.path || s.abs }));
  let cands = all.filter((s) => s.name === raw || (s.qualifiedName || '') === norm);
  if (!cands.length) cands = all.filter((s) => s.name.toLowerCase() === raw.toLowerCase() || String(s.qualifiedName || '').toLowerCase() === norm.toLowerCase());
  if (!cands.length && raw.includes('.')) {
    const tail = raw.split('.').pop();
    cands = all.filter((s) => s.name === tail && String(s.qualifiedName || '').endsWith('.' + raw));
  }
  if (pathFilter) cands = cands.filter((s) => normPath(s.path).toLowerCase().includes(pathFilter) || String(s.abs || '').toLowerCase().includes(pathFilter));
  if (kindFilter) cands = cands.filter((s) => String(s.kind || '').toLowerCase() === kindFilter);
  cands.sort((a, b) => {
    const aExact = a.name === raw || a.qualifiedName === norm ? 0 : 1;
    const bExact = b.name === raw || b.qualifiedName === norm ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;
    if (lineFilter != null) { const d = Math.abs(a.line - lineFilter) - Math.abs(b.line - lineFilter); if (d) return d; }
    if ((a.def !== false ? 0 : 1) !== (b.def !== false ? 0 : 1)) return (a.def !== false ? 0 : 1) - (b.def !== false ? 0 : 1);
    return (normPath(a.path)).localeCompare(normPath(b.path)) || a.line - b.line;
  });
  return cands;
}

function findEnclosingSymbol(fileSymbols, line) {
  let best = null;
  for (const s of fileSymbols || []) {
    if (s.kind === 'const' || s.kind === 'let' || s.kind === 'var') continue;
    if (s.line <= line && (s.endLine || s.line) >= line) {
      if (!best || ((s.endLine || s.line) - s.line) < ((best.endLine || best.line) - best.line)) best = s;
    }
  }
  return best;
}

function classifyReference(rawLine, maskedLine, matchIndex, name, ext) {
  const trimmed = rawLine.trim();
  if (/^\s*(?:import|from|use|using|include|require|#include|require_once)\b/.test(rawLine) || (ext === '.js' || ext === '.ts') && /\brequire\s*\(\s*['"]/.test(rawLine)) return 'import';
  const after = maskedLine.slice(matchIndex + name.length);
  const before = maskedLine.slice(Math.max(0, matchIndex - 24), matchIndex);
  if (/^\s*\(/.test(after)) return 'call';
  if (/\b(?:new|extends|implements|instanceof|as|with|mixin)\s+$/.test(before) || /[:<]\s*$/.test(before)) return 'type';
  if (/\b(?:class|interface|type|enum|struct|trait|def|function|class|fn|func)\s+$/.test(before)) return 'definition';
  if (/(?:\.|::|->)\s*$/.test(before)) return 'member';
  if (/=>\s*$/.test(before) || /\b(?:const|let|var|final|val)\s+$/.test(before)) return 'variable';
  return 'reference';
}

function scanSymbolReferences(idx, symbol, reader, opts) {
  const maxFiles = clamp(opts.maxScanFiles || 1800, 1, 4000);
  const maxRefs = clamp(opts.maxReferences || 60, 1, 300);
  const maxItems = clamp(opts.maxItems || 120, 1, 500);
  const targetPath = normPath(symbol.path);
  const allFiles = idx.files || [];
  const targetFile = allFiles.find((f) => normPath(f.path) === targetPath) || null;
  const codeFiles = allFiles.filter((f) => isCodeFile(f) && f.size <= 512 * 1024);
  const ordered = targetFile ? [targetFile, ...codeFiles.filter((f) => f !== targetFile)] : codeFiles;
  const files = ordered.slice(0, maxFiles);
  const outFiles = [];
  let total = 0;
  const items = [];
  const callers = [];
  for (const f of files) {
    if (f.size > 512 * 1024) continue;
    let rawContent;
    try { rawContent = fs.readFileSync(f.abs, 'utf8'); } catch (_) { continue; }
    if (rawContent.indexOf(symbol.name) < 0) continue;
    const r = reader.get(f);
    if (!r.content) continue;
    const re = wordRe(symbol.name);
    let m;
    let fileCount = 0;
    const fileLines = new Set();
    while ((m = re.exec(r.masked)) !== null) {
      const start = m.index + (m[1] ? m[1].length : 0);
      const lineIdx = (r.masked.slice(0, start).match(/\n/g) || []).length; // 0-based
      const lineNo = lineIdx + 1;
      const sameFile = normPath(f.path) === targetPath;
      if (sameFile && lineNo === symbol.line) continue;
      if (sameFile && lineIdx < (symbol.line - 1)) continue;
      if (sameFile && symbol.endLine && lineNo <= symbol.endLine) {
        // keep calls/references inside the body, but skip the declaration line itself
      }
      const rawLine = r.lines[lineIdx] || '';
      const maskedLine = r.maskedLines[lineIdx] || '';
      const colInLine = start - (r.masked.lastIndexOf('\n', start - 1) + 1);
      const kind = classifyReference(rawLine, maskedLine, colInLine, symbol.name, r.ext);
      if (kind === 'definition') continue;
      fileCount++;
      total++;
      if (items.length < maxItems) {
        const enclosing = findEnclosingSymbol(f.symbols || [], lineNo);
        const sameEnclosing = sameFile && enclosing && enclosing.name === symbol.name && enclosing.line === symbol.line;
        if (!sameEnclosing || lineNo !== symbol.line) {
          items.push({
            path: normPath(f.path), line: lineNo, column: colInLine + 1, kind,
            snippet: rawLine.trim().slice(0, 180),
            enclosing: enclosing ? { name: enclosing.name, qualifiedName: enclosing.qualifiedName || enclosing.name, kind: enclosing.kind, line: enclosing.line } : null,
          });
        }
        if (kind === 'call' && (!enclosing || sameFile && enclosing.name === symbol.name && enclosing.line === symbol.line)) {
          if (callers.length < maxRefs) callers.push({ path: normPath(f.path), line: lineNo, snippet: rawLine.trim().slice(0, 160) });
        } else if (kind === 'call' && enclosing && enclosing.name !== symbol.name) {
          if (callers.length < maxRefs) {
            callers.push({
              path: normPath(f.path), line: lineNo, snippet: rawLine.trim().slice(0, 160),
              enclosing: { name: enclosing.name, qualifiedName: enclosing.qualifiedName || enclosing.name, kind: enclosing.kind, path: normPath(f.path), line: enclosing.line },
            });
          }
        }
      }
      fileLines.add(lineNo);
      if (items.length >= maxItems && total > maxItems) break;
    }
    if (fileCount) outFiles.push({ path: normPath(f.path), occurrences: fileCount, lines: [...fileLines].slice(0, 20) });
  }
  outFiles.sort((a, b) => b.occurrences - a.occurrences || a.path.localeCompare(b.path));
  return { total, files: outFiles.slice(0, 40), items, callers, scannedFiles: files.length, truncated: total > items.length };
}

function extractParams(declText, name) {
  const re = new RegExp('\\b' + escapeRe(name) + '\\s*\\(([^)]*)\\)');
  const m = re.exec(declText);
  if (!m) return [];
  return m[1].split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20).map((x) => x.slice(0, 120));
}

function extractDocComment(lines, lineNo) {
  const out = [];
  let i = lineNo - 2;
  let guard = 0;
  while (i >= 0 && guard < 10) {
    const l = (lines[i] || '').trim();
    if (!l) { i--; guard++; continue; }
    if (/^(\/\/|#|\*|\/\*|--|"""|''')/.test(l)) { out.unshift(l); i--; guard++; continue; }
    break;
  }
  return out.join('\n').slice(0, 1200);
}

function calleesOf(symbol, reader, idx) {
  const file = (idx.files || []).find((f) => normPath(f.path) === normPath(symbol.path));
  if (!file) return [];
  const r = reader.get(file);
  const start = Math.max(0, (symbol.line || 1) - 1);
  const end = Math.min(r.lines.length, symbol.endLine || symbol.line || start + 1);
  const body = r.maskedLines.slice(start, end).join('\n');
  const defsByName = new Map();
  for (const s of idx.symbols || []) {
    if (!isCodeFile({ path: s.path || s.abs })) continue;
    if (s.def === false) continue;
    if (!defsByName.has(s.name)) defsByName.set(s.name, []);
    defsByName.get(s.name).push(s);
  }
  const seen = new Set();
  const out = [];
  const BUILTINS = new Set(['map', 'filter', 'reduce', 'reduceRight', 'forEach', 'push', 'pop', 'shift', 'unshift', 'slice', 'splice', 'concat', 'join', 'split', 'replace', 'replaceAll', 'match', 'includes', 'indexOf', 'lastIndexOf', 'startsWith', 'endsWith', 'toLowerCase', 'toUpperCase', 'trim', 'trimStart', 'trimEnd', 'then', 'catch', 'finally', 'fetch', 'json', 'stringify', 'parse', 'keys', 'values', 'entries', 'assign', 'create', 'defineProperty', 'defineProperties', 'ceil', 'floor', 'round', 'abs', 'min', 'max', 'random', 'now', 'sort', 'reverse', 'find', 'findIndex', 'some', 'every', 'flat', 'flatMap', 'get', 'set', 'has', 'add', 'delete', 'clear', 'call', 'apply', 'bind', 'toString', 'valueOf', 'test', 'exec']);
  const re = /([A-Za-z_$][\w$]*)\s*\(/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const name = m[1];
    if (!name || CALL_KEYWORDS.has(name) || seen.has(name)) continue;
    if (/^(?:if|for|while|switch|catch|return|function|new|typeof|await|yield|throw|delete|void|sizeof)$/.test(name)) continue;
    const before = body.slice(Math.max(0, m.index - 3), m.index);
    const isMember = /(?:\.|\?\.|->|::)\s*$/.test(before);
    const defs = defsByName.get(name) || [];
    let def = null;
    if (isMember) {
      if (BUILTINS.has(name)) continue;
      def = defs.find((s) => s.kind === 'method' && s.container === symbol.container && normPath(s.path) === normPath(symbol.path))
        || defs.find((s) => s.kind === 'method' && normPath(s.path) === normPath(symbol.path))
        || defs.find((s) => s.kind === 'method') || null;
      if (!def) continue; // unknown member call: skip noise (e.g. Date.now, console.log)
    } else {
      if (BUILTINS.has(name) && !defs.length) continue;
      const sameFile = defs.find((s) => normPath(s.path) === normPath(symbol.path));
      def = sameFile || defs[0] || null;
      if (!def && BUILTINS.has(name)) continue;
    }
    if (seen.has(name) && !def) continue;
    seen.add(name);
    const lineIdx = start + (body.slice(0, m.index).match(/\n/g) || []).length;
    out.push({
      name,
      member: isMember,
      resolved: !!def,
      callee: def ? symSummary(def) : null,
      evidence: { path: normPath(symbol.path), line: lineIdx + 1, snippet: (r.lines[lineIdx] || '').trim().slice(0, 160) },
    });
    if (out.length >= 60) break;
  }
  return out;
}

function symbolContext(idx, args) {
  const name = String(args.name || args.symbol || '').trim();
  if (!name) return { ok: false, error: 'name is required' };
  const cands = rankSymbolCandidates(idx, name, args);
  if (!cands.length) return { ok: false, error: 'symbol not found: ' + name, suggestions: (idx.symbols || []).filter((s) => s.name.toLowerCase().includes(name.toLowerCase())).slice(0, 10).map(symSummary) };
  const symbol = cands[0];
  const file = (idx.files || []).find((f) => normPath(f.path) === normPath(symbol.path)) || { path: symbol.path, abs: symbol.abs };
  const reader = createReader();
  const r = reader.get(file);
  const declText = r.lines.slice(Math.max(0, (symbol.line || 1) - 1), Math.min(r.lines.length, (symbol.endLine || symbol.line || 1))).slice(0, Math.min(12, r.lines.length)).join('\n');
  const signature = (r.lines[(symbol.line || 1) - 1] || '').trim().slice(0, 300);
  const visibility = (/\bexport\b/.test(signature) ? 'export' : (/\bpublic\b/.test(signature) ? 'public' : (/\bprivate\b/.test(signature) ? 'private' : (/\bprotected\b/.test(signature) ? 'protected' : 'local'))));
  const refs = scanSymbolReferences(idx, symbol, reader, args);
  const imports = r.lines.slice(0, Math.min(r.lines.length, 120)).filter((l) => /^\s*(?:import|from|use|using|include|require|#include|require_once)\b/.test(l)).slice(0, 25).map((l) => l.trim().slice(0, 200));
  return {
    ok: true,
    engine: 'own-code-depth-v1',
    confidence: 'heuristic',
    symbol: symSummary(symbol),
    candidates: cands.length > 1 ? cands.slice(0, 10).map(symSummary) : undefined,
    signature,
    visibility,
    parameters: extractParams(declText, symbol.name),
    doc: extractDocComment(r.lines, symbol.line || 1),
    imports,
    references: { total: refs.total, files: refs.files, items: refs.items, scannedFiles: refs.scannedFiles, truncated: refs.truncated },
    callers: refs.callers.slice(0, clamp(args.maxReferences || 40, 1, 200)),
    callees: calleesOf(symbol, reader, idx),
  };
}

function buildDefIndex(idx) {
  const byName = new Map();
  for (const s of idx.symbols || []) {
    if (!s || !s.name) continue;
    if (!isCodeFile({ path: s.path || s.abs })) continue;
    if (!byName.has(s.name)) byName.set(s.name, []);
    byName.get(s.name).push(s);
  }
  return byName;
}

function pickDefinition(defs, preferPath) {
  if (!defs || !defs.length) return null;
  if (preferPath) {
    const p = normPath(preferPath).toLowerCase();
    const same = defs.find((s) => normPath(s.path).toLowerCase() === p || String(s.abs || '').toLowerCase().endsWith(p));
    if (same) return same;
  }
  return defs.find((s) => s.def !== false) || defs[0];
}

function callGraph(idx, args) {
  const name = String(args.name || args.symbol || '').trim();
  if (!name) return { ok: false, error: 'name is required' };
  const cands = rankSymbolCandidates(idx, name, args);
  if (!cands.length) return { ok: false, error: 'symbol not found: ' + name };
  const symbol = cands[0];
  const direction = ['callers', 'callees', 'both'].includes(args.direction) ? args.direction : 'both';
  const depth = clamp(args.depth || 1, 1, 3);
  const maxNodes = clamp(args.maxNodes || 40, 1, 120);
  const maxEdges = clamp(args.maxEdges || 100, 1, 300);
  const reader = createReader();
  const defsByName = buildDefIndex(idx);
  const nodes = new Map();
  const edges = [];
  const edgeSeen = new Set();
  const queue = [];
  const rootId = symbolId(symbol);
  nodes.set(rootId, symSummary(symbol));
  queue.push({ sym: symbol, id: rootId, level: 0 });
  let truncated = false;
  const addEdge = (fromId, toId, type, evidence, level) => {
    const key = fromId + '->' + toId + ':' + type;
    if (edgeSeen.has(key)) return;
    edgeSeen.add(key);
    if (edges.length < maxEdges) edges.push({ from: fromId, to: toId, type, evidence, level });
    else truncated = true;
  };
  const ensureNode = (sym, id) => {
    if (!sym) return null;
    if (!nodes.has(id)) {
      if (nodes.size >= maxNodes) { truncated = true; return null; }
      nodes.set(id, symSummary(sym));
    }
    return id;
  };
  while (queue.length) {
    const cur = queue.shift();
    if (cur.level >= depth) continue;
    if (direction !== 'callers') {
      for (const c of calleesOf(cur.sym, reader, idx)) {
        if (!c.callee) continue;
        const cid = symbolId(c.callee);
        if (!ensureNode(c.callee, cid)) continue;
        addEdge(cur.id, cid, 'calls', c.evidence, cur.level + 1);
        if (cur.level + 1 < depth) queue.push({ sym: c.callee, id: cid, level: cur.level + 1 });
      }
    }
    if (direction !== 'callees') {
      const refs = scanSymbolReferences(idx, cur.sym, reader, { maxReferences: 80, maxItems: 160, maxScanFiles: args.maxScanFiles });
      for (const caller of refs.callers) {
        if (!caller.enclosing) {
          // top-level/script reference: represent as synthetic file node only when safe
          continue;
        }
        const defs = defsByName.get(caller.enclosing.name) || [];
        const csym = pickDefinition(defs, caller.path);
        const fallback = csym || { name: caller.enclosing.name, qualifiedName: caller.enclosing.qualifiedName || caller.enclosing.name, kind: caller.enclosing.kind || 'function', path: caller.path, line: caller.enclosing.line, endLine: caller.enclosing.line };
        const cid = symbolId(fallback);
        if (!ensureNode(fallback, cid)) continue;
        addEdge(cid, cur.id, 'calls', { path: caller.path, line: caller.line, snippet: caller.snippet }, cur.level + 1);
        if (csym && cur.level + 1 < depth) queue.push({ sym: csym, id: cid, level: cur.level + 1 });
      }
    }
  }
  return {
    ok: true,
    engine: 'own-code-depth-v1',
    confidence: 'heuristic',
    symbol: symSummary(symbol),
    direction, depth,
    nodes: [...nodes.values()],
    edges,
    stats: { nodes: nodes.size, edges: edges.length, truncated },
  };
}

function parseTypeDeclaration(sym, r) {
  const start = Math.max(0, (sym.line || 1) - 1);
  const chunk = r.lines.slice(start, Math.min(r.lines.length, start + 5)).join(' ').replace(/\s+/g, ' ');
  let rest = chunk.slice(Math.max(0, chunk.indexOf(sym.name) + sym.name.length));
  const brace = rest.indexOf('{');
  if (brace >= 0) rest = rest.slice(0, brace);
  const extendsSet = [];
  const implementsSet = [];
  const pushNames = (arr, text) => {
    for (const raw of String(text || '').split(',')) {
      const cleaned = raw.trim().replace(/\([^)]*\)/g, '').replace(/<[^>]*>/g, '').split(/\s+/)[0];
      if (!cleaned || !/^[A-Za-z_$][\w$]*$/.test(cleaned)) continue;
      if (['extends', 'implements', 'with', 'class', 'interface', 'struct', 'trait', 'enum', 'type', 'final', 'abstract', 'sealed', 'public', 'private', 'protected'].includes(cleaned)) continue;
      if (!arr.includes(cleaned)) arr.push(cleaned);
    }
  };
  const lang = r.lang;
  if (lang === 'py') {
    const m = /^\s*\(([^)]*)\)/.exec(rest);
    if (m) pushNames(extendsSet, m[1]);
    else {
      const colon = rest.indexOf(':');
      if (colon > 0) pushNames(extendsSet, rest.slice(0, colon));
    }
  } else if (lang === 'ts' || lang === 'js' || lang === 'java' || lang === 'cs' || lang === 'dart' || lang === 'php' || lang === 'swift' || lang === 'kotlin' || lang === 'kt') {
    let m;
    const extRe = /\bextends\s+([^{:]*?)(?=\bimplements\b|\bwith\b|$)/;
    if ((m = extRe.exec(rest))) pushNames(extendsSet, m[1]);
    const impRe = /\bimplements\s+([^{]*?)(?=\bextends\b|\bwith\b|$)/;
    if ((m = impRe.exec(rest))) pushNames(implementsSet, m[1]);
    const withRe = /\bwith\s+([^{]*?)(?=\bextends\b|\bimplements\b|$)/;
    if ((m = withRe.exec(rest))) pushNames(implementsSet, m[1]);
    if (lang === 'swift' || lang === 'kotlin' || lang === 'kt' || lang === 'dart') {
      const colon = rest.indexOf(':');
      if (colon >= 0) pushNames(extendsSet, rest.slice(colon + 1));
    }
    if (lang === 'dart' && /\bimplements\b/.test(rest)) pushNames(implementsSet, rest.split(/\bimplements\b/)[1] || '');
  } else if (lang === 'rs') {
    const m = /\bfor\s+([A-Za-z_$][\w$]*)/.exec(rest);
    if (m) pushNames(implementsSet, m[1]);
  }
  return {
    extends: extendsSet.slice(0, 20),
    implements: [...new Set([...implementsSet, ...extendsSet])].slice(0, 20),
    language: lang || null,
  };
}

function typeMembers(typeSym, file, r) {
  const out = [];
  const seen = new Set();
  const end = Math.min(r.lines.length, typeSym.endLine || typeSym.line || 1);
  const direct = (file.symbols || []).filter((s) => s !== typeSym && s.line > typeSym.line && s.line <= end && s.container === typeSym.name);
  const methodRanges = direct.filter((s) => s.kind === 'method').map((s) => [s.line, s.endLine || s.line]);
  const insideMethod = (line) => methodRanges.some((rg) => line >= rg[0] && line <= rg[1]);
  for (const s of direct) {
    if (s.kind !== 'method' && insideMethod(s.line)) continue; // skip locals inside method bodies
    if (seen.has(s.name)) continue;
    seen.add(s.name);
    const sig = (r.lines[s.line - 1] || '').trim().slice(0, 240);
    out.push({ ...symSummary(s), signature: sig });
    if (out.length >= 100) break;
  }
  // lightweight field extraction for common class body forms (only outside method bodies)
  const fieldRe = /^\s*(?:(?:public|private|protected|static|readonly|final|const|let|var|lateinit|val|override|abstract)\s+)*(?:[A-Za-z_$][\w$<>\[\]?.,| ]*\s+)?([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?\s*(?:=|;|$)/;
  for (let li = Math.max(0, (typeSym.line || 1) - 1); li < end && li < r.lines.length && out.length < 140; li++) {
    const lineNo = li + 1;
    if (insideMethod(lineNo)) continue;
    const raw = r.lines[li] || '';
    if (!raw.trim() || raw.trim() === '{' || raw.trim() === '}') continue;
    if (/[()]/.test(raw)) continue;
    if (/^\s*(?:class|interface|enum|struct|trait|def|function|fn|func|return|import|export|package|extends|implements|with|type)\b/.test(raw)) continue;
    const m = fieldRe.exec(raw);
    if (!m) continue;
    const name = m[1];
    if (!name || CALL_KEYWORDS.has(name) || seen.has(name)) continue;
    if (/\b(?:return|throw|new|await|yield)\b/.test(raw)) continue;
    seen.add(name);
    out.push({ name, qualifiedName: (typeSym.name + '.' + name), kind: 'field', path: typeSym.path, line: lineNo, endLine: lineNo, signature: raw.trim().slice(0, 240) });
  }
  return out;
}

function typeHierarchy(idx, args) {
  const name = String(args.name || args.type || '').trim();
  if (!name) return { ok: false, error: 'name is required' };
  const cands = rankSymbolCandidates(idx, name, args).filter((s) => TYPE_KINDS.has(String(s.kind || '').toLowerCase()));
  if (!cands.length) {
    const other = rankSymbolCandidates(idx, name, args)[0];
    return { ok: false, error: other ? ('symbol is not a type/class/interface: ' + other.name + ' (' + other.kind + ')') : ('type not found: ' + name) };
  }
  const target = cands[0];
  const reader = createReader();
  const typeDefs = (idx.symbols || []).filter((s) => isCodeFile({ path: s.path || s.abs }) && TYPE_KINDS.has(String(s.kind || '').toLowerCase()));
  const byName = new Map();
  for (const t of typeDefs) {
    if (!byName.has(t.name)) byName.set(t.name, []);
    byName.get(t.name).push(t);
  }
  const parseCache = new Map();
  const parseType = (t) => {
    const key = symbolId(t);
    if (parseCache.has(key)) return parseCache.get(key);
    const file = (idx.files || []).find((f) => normPath(f.path) === normPath(t.path)) || { path: t.path, abs: t.abs };
    const r = reader.get(file);
    const decl = parseTypeDeclaration(t, r);
    const res = { extends: decl.extends, implements: decl.implements, language: decl.language, file, reader: r };
    parseCache.set(key, res);
    return res;
  };
  const relations = [];
  const childEdges = new Map();
  const parentEdges = new Map();
  for (const t of typeDefs.slice(0, 1500)) {
    const parsed = parseType(t);
    for (const p of parsed.extends) {
      const key = t.name + '|extends|' + p;
      relations.push({ from: t.name, to: p, kind: 'extends', fromPath: normPath(t.path), fromLine: t.line });
      if (!parentEdges.has(t.name)) parentEdges.set(t.name, []);
      parentEdges.get(t.name).push({ name: p, kind: 'extends', from: t.name });
      if (!childEdges.has(p)) childEdges.set(p, []);
      childEdges.get(p).push({ name: t.name, kind: 'extends', from: p, to: t.name, evidence: { path: normPath(t.path), line: t.line } });
    }
    for (const p of parsed.implements) {
      if (parsed.extends.includes(p)) continue; // plain extends handled above
      relations.push({ from: t.name, to: p, kind: 'implements', fromPath: normPath(t.path), fromLine: t.line });
      if (!childEdges.has(p)) childEdges.set(p, []);
      childEdges.get(p).push({ name: t.name, kind: 'implements', from: p, to: t.name, evidence: { path: normPath(t.path), line: t.line } });
    }
  }
  const maxNodes = clamp(args.maxNodes || 60, 1, 200);
  const depth = clamp(args.depth || 2, 1, 4);
  const direction = ['up', 'down', 'both'].includes(args.direction) ? args.direction : 'both';
  const targetParsed = parseType(target);
  const members = typeMembers(target, targetParsed.file, targetParsed.reader).slice(0, 120);
  const up = [];
  const down = [];
  const seenUp = new Set([target.name]);
  const seenDown = new Set([target.name]);
  const queueUp = parentEdges.get(target.name) ? parentEdges.get(target.name).map((p) => ({ name: p.name, kind: p.kind, level: 1, via: target.name })) : [];
  if (direction !== 'down') {
    while (queueUp.length && up.length < maxNodes) {
      const cur = queueUp.shift();
      if (cur.level > depth || seenUp.has(cur.name)) continue;
      seenUp.add(cur.name);
      const defs = byName.get(cur.name) || [];
      const resolved = pickDefinition(defs, cur.path);
      up.push({ name: cur.name, kind: cur.kind, level: cur.level, via: cur.via, resolved: !!resolved, definition: resolved ? symSummary(resolved) : null });
      if (resolved) {
        for (const p of (parentEdges.get(cur.name) || [])) queueUp.push({ name: p.name, kind: p.kind, level: cur.level + 1, via: cur.name });
      }
    }
  }
  const queueDown = (childEdges.get(target.name) || []).map((c) => ({ ...c, level: 1, via: target.name }));
  if (direction !== 'up') {
    while (queueDown.length && down.length < maxNodes) {
      const cur = queueDown.shift();
      if (cur.level > depth || seenDown.has(cur.name)) continue;
      seenDown.add(cur.name);
      const defs = byName.get(cur.name) || [];
      const resolved = pickDefinition(defs, cur.evidence && cur.evidence.path);
      down.push({ name: cur.name, kind: cur.kind, level: cur.level, via: cur.via, resolved: !!resolved, definition: resolved ? symSummary(resolved) : null, evidence: cur.evidence || null });
      for (const child of (childEdges.get(cur.name) || [])) queueDown.push({ ...child, level: cur.level + 1, via: cur.name });
    }
  }
  return {
    ok: true,
    engine: 'own-code-depth-v1',
    confidence: 'heuristic',
    symbol: symSummary(target),
    language: targetParsed.language,
    members,
    extends: targetParsed.extends,
    implements: targetParsed.implements,
    up,
    down,
    relations: relations.filter((r) => r.from === target.name || r.to === target.name || up.some((u) => u.name === r.from || u.name === r.to) || down.some((d) => d.name === r.from || d.name === r.to)).slice(0, 300),
    stats: { typeDefs: typeDefs.length, up: up.length, down: down.length, members: members.length, truncated: up.length >= maxNodes || down.length >= maxNodes },
  };
}

const IMPORT_EXTS = {
  js: ['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte', '.astro'],
  ts: ['.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.json', '.vue', '.svelte', '.astro'],
  dart: ['.dart'],
  py: ['.py', '.pyi'],
};

function fileDiagnostics(idx, args = {}) {
  const rawPath = String(args.path || '').trim();
  if (!rawPath) return { ok: false, error: 'path is required' };
  const want = normPath(rawPath).toLowerCase();
  const files = idx.files || [];
  const file = files.find((f) => normPath(f.path).toLowerCase() === want)
    || files.find((f) => String(f.abs || '').toLowerCase() === rawPath.toLowerCase())
    || files.find((f) => normPath(f.path).toLowerCase().endsWith('/' + want))
    || files.find((f) => path.basename(f.path).toLowerCase() === want && isCodeFile(f));
  if (!file) return { ok: false, error: 'file not indexed: ' + rawPath };
  const reader = createReader();
  const r = reader.get(file);
  if (!r.content) return { ok: false, error: 'file is empty or too large to analyze: ' + file.path };
  const maxDiagnostics = clamp(args.maxDiagnostics || 100, 1, 500);
  const diagnostics = [];
  const addDiag = (severity, code, message, line, column, extra) => {
    if (diagnostics.length >= maxDiagnostics) return;
    diagnostics.push({ severity, code, message, line, column, ...(extra || {}) });
  };
  // 1) Bracket balance using masked code (comments/strings ignored).
  const masked = r.masked || '';
  const pairs = { ')': '(', ']': '[', '}': '{' };
  const opens = { '(': ')', '[': ']', '{': '}' };
  const stack = [];
  let line = 1, col = 0;
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '\n') { line++; col = 0; continue; }
    col++;
    if (opens[c]) { stack.push({ ch: c, line, col }); continue; }
    if (pairs[c]) {
      if (!stack.length) addDiag('error', 'UNMATCHED_CLOSING_BRACKET', 'Unmatched closing ' + c + ' (line ' + line + ', col ' + col + ')', line, col);
      else if (stack[stack.length - 1].ch !== pairs[c]) {
        const top = stack.pop();
        addDiag('error', 'MISMATCHED_BRACKET', 'Mismatched bracket: expected ' + opens[top.ch] + ' to close ' + top.ch + ' from line ' + top.line + ', found ' + c, line, col, { openingLine: top.line, openingColumn: top.col });
      } else stack.pop();
    }
  }
  for (const open of stack.slice(0, 20)) addDiag('error', 'UNCLOSED_BRACKET', 'Unclosed ' + open.ch + ' opened at line ' + open.line + ', column ' + open.col, open.line, open.col);
  // 2) Relative import resolution (JS/TS/Dart/Python).
  let importsChecked = 0, importsResolved = 0;
  const seenImports = new Set();
  const addImportDiagnostic = (spec, lineNo, colNo) => {
    if (seenImports.has(spec + '|' + lineNo)) return;
    seenImports.add(spec + '|' + lineNo);
    importsChecked++;
    const clean = spec.split(/[?#]/)[0];
    if (!clean || clean.startsWith('node:') || clean.startsWith('#') || !clean.startsWith('.')) { importsResolved++; return; }
    const baseDir = path.dirname(file.abs || file.path);
    const candidates = [];
    const pushCandidate = (p) => { if (!candidates.includes(p)) candidates.push(p); };
    if (r.ext === '.py' || r.ext === '.pyi') {
      // Python relative import handled below separately
      importsResolved++;
      return;
    }
    const exts = r.ext === '.dart' ? IMPORT_EXTS.dart : IMPORT_EXTS.js;
    const resolvedBase = path.resolve(baseDir, clean);
    pushCandidate(resolvedBase);
    for (const e of exts) {
      pushCandidate(resolvedBase + e);
      pushCandidate(path.join(resolvedBase, 'index' + e));
    }
    if (/\.jsx?$/i.test(resolvedBase)) {
      const noExt = resolvedBase.replace(/\.jsx?$/i, '');
      for (const e of ['.ts', '.tsx']) pushCandidate(noExt + e);
    }
    if (/\.mjs$/i.test(resolvedBase)) pushCandidate(resolvedBase.replace(/\.mjs$/i, '.mts'));
    const exists = candidates.some((p) => { try { return fs.existsSync(p); } catch (_) { return false; } });
    if (exists) importsResolved++;
    else addDiag('warning', 'UNRESOLVED_IMPORT', 'Relative import not found: ' + spec + ' (from ' + normPath(file.path) + ')', lineNo, colNo, { import: spec });
  };
  const content = r.content;
  const lineColAt = (idxPos) => {
    const before = content.slice(0, idxPos);
    const lns = before.split(/\n/);
    return { line: lns.length, column: lns[lns.length - 1].length + 1 };
  };
  if (r.lang === 'js' || r.lang === 'ts' || r.lang === 'dart' || ['vue', 'svelte', 'astro'].includes(r.ext.slice(1))) {
    const pats = r.lang === 'dart'
      ? [/\b(?:import|export|part)\s+['"]([^'"]+)['"]/g]
      : [
        /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
        /\brequire\s*\(\s*['"]([^'"]+)['"]/g,
        /\bimport\s*\(\s*['"]([^'"]+)['"]/g,
      ];
    for (const re of pats) {
      let m;
      while ((m = re.exec(content)) !== null) {
        if (!m[1].startsWith('.')) continue;
        const lc = lineColAt(m.index);
        addImportDiagnostic(m[1], lc.line, lc.column);
      }
    }
  }
  if (r.lang === 'py') {
    const relRe = /^\s*from\s+(\.+)([A-Za-z0-9_.]*)\s+import\s+([^\n#]+)/gm;
    let m;
    while ((m = relRe.exec(content)) !== null) {
      const dots = m[1].length, mod = m[2] || '', namesRaw = m[3] || '';
      const lc = lineColAt(m.index);
      importsChecked++;
      let base = path.dirname(file.abs || file.path);
      for (let i = 1; i < dots; i++) base = path.dirname(base);
      if (mod) {
        const target = path.join(base, ...mod.split('.'));
        const ok = fs.existsSync(target + '.py') || fs.existsSync(path.join(target, '__init__.py')) || fs.existsSync(target + '.pyi');
        if (ok) importsResolved++;
        else addDiag('warning', 'UNRESOLVED_IMPORT', 'Relative import not found: ' + m[1] + m[2], lc.line, lc.column, { import: m[1] + m[2] });
      } else {
        const names = namesRaw.replace(/[()]/g, '').split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter((x) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x));
        if (!names.length) { importsResolved++; continue; }
        const missing = names.filter((n) => !fs.existsSync(path.join(base, n + '.py')) && !fs.existsSync(path.join(base, n, '__init__.py')) && !fs.existsSync(path.join(base, n + '.pyi')));
        if (!missing.length) importsResolved++;
        else addDiag('warning', 'UNRESOLVED_IMPORT', 'Relative import not found: ' + m[1] + ' ' + missing.join(', '), lc.line, lc.column, { import: m[1] + namesRaw.trim(), missing });
      }
    }
  }
  // 3) Optional TODO/FIXME markers (info only; capped).
  const todoRe = /\b(TODO|FIXME|HACK|XXX)\b/g;
  const tlines = content.split(/\r?\n/);
  for (let li = 0; li < tlines.length && diagnostics.length < maxDiagnostics; li++) {
    const maskedLine = (r.maskedLines && r.maskedLines[li]) || '';
    const rawLine = tlines[li];
    const isComment = /^\s*(?:\/\/|#|\/\*|\*|<!--|--)/.test(rawLine) || /\/\/|#/.test(rawLine.slice(0, Math.max(0, rawLine.indexOf('TODO') >= 0 ? rawLine.indexOf('TODO') : rawLine.length)));
    if (!isComment) continue;
    const m = todoRe.exec(rawLine);
    todoRe.lastIndex = 0;
    if (m) addDiag('info', 'TODO_FIXME', m[1] + ' marker: ' + rawLine.trim().slice(0, 160), li + 1, rawLine.indexOf(m[1]) + 1, { kind: m[1] });
  }
  diagnostics.sort((a, b) => a.line - b.line || a.column - b.column || String(a.code).localeCompare(String(b.code)));
  const summary = { total: diagnostics.length, errors: diagnostics.filter((d) => d.severity === 'error').length, warnings: diagnostics.filter((d) => d.severity === 'warning').length, infos: diagnostics.filter((d) => d.severity === 'info').length };
  return {
    ok: true, engine: 'own-code-depth-v1', confidence: 'heuristic', path: normPath(file.path), language: r.lang || r.ext,
    diagnostics: diagnostics.slice(0, maxDiagnostics), summary,
    imports: { checked: importsChecked, resolved: importsResolved, unresolved: Math.max(0, importsChecked - importsResolved) },
    note: 'Static own diagnostics without LSP; use lsp_diagnostics for full semantic/type diagnostics when a server is available.',
  };
}

function findFrameSymbol(fileSymbols, line) {
  let best = null;
  for (const s of fileSymbols || []) {
    if (['const', 'let', 'var'].includes(s.kind)) continue;
    if (s.line <= line && (s.endLine || s.line) >= line) {
      if (!best || ((s.endLine || s.line) - s.line) < ((best.endLine || best.line) - best.line)) best = s;
    }
  }
  return best;
}

function extractErrorFrames(errorText) {
  const frames = [];
  const seen = new Set();
  const push = (file, lineNo, columnNo, func) => {
    let f = String(file || '').trim().replace(/^['"]|['"]$/g, '').replace(/^file:\/\//i, '');
    if (!f) return;
    const n = Number(lineNo);
    if (!Number.isFinite(n) || n <= 0) return;
    const key = f.toLowerCase() + ':' + n + ':' + (columnNo || 0);
    if (seen.has(key)) return;
    seen.add(key);
    frames.push({ file: f, line: Math.floor(n), column: Number.isFinite(Number(columnNo)) && Number(columnNo) > 0 ? Math.floor(Number(columnNo)) : null, function: func ? String(func).trim().slice(0, 160) : null });
  };
  const lines = String(errorText || '').split(/\r?\n/).slice(0, 500);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    let m;
    if ((m = /^File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+))?/i.exec(line))) { push(m[1], m[2], null, m[3]); continue; }
    if ((m = /^at\s+(.+?)\s+\((.+?):(\d+)(?::(\d+))?\)\s*$/.exec(line))) { push(m[2], m[3], m[4], m[1]); continue; }
    if ((m = /^at\s+(.+?):(\d+)(?::(\d+))?\s*$/.exec(line))) { push(m[1], m[2], m[3], null); continue; }
    if ((m = /^#\d+\s+(.+?)\s+\((.+?):(\d+)(?::(\d+))?\)/.exec(line))) { push(m[2], m[3], m[4], m[1]); continue; }
    if ((m = /^at\s+([\w.$<>]+)\(([^():]+):(\d+)\)/.exec(line))) { push(m[2], m[3], null, m[1]); continue; }
    if ((m = /^(.+?)\((.+?):(\d+)(?::(\d+))?\)$/.exec(line)) && /\.(?:js|mjs|cjs|ts|tsx|jsx|py|java|kt|go|rs|dart|cs|rb|php|swift|c|cc|cpp|h)\b/i.test(m[2])) { push(m[2], m[3], m[4], m[1]); continue; }
    // Generic path:line(:col) occurrences in arbitrary error output
    const generic = /((?:[A-Za-z]:[\\/][^\s:()]+|(?:[\w.-]+[\\/])*[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|java|kt|go|rs|dart|cs|rb|php|swift|c|cc|cpp|h|hpp))):(\d+)(?::(\d+))?/g;
    while ((m = generic.exec(line)) !== null) push(m[1], m[2], m[3], null);
  }
  return frames;
}

function normalizeFramePath(rawFile) {
  let raw = String(rawFile || '').trim().replace(/^['"]|['"]$/g, '').replace(/^file:\/\//i, '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (/^\/[A-Za-z]:\//.test(raw)) raw = raw.slice(1);
  return raw;
}

function findContainingRoot(abs, roots) {
  const target = path.resolve(abs);
  let best = null;
  for (const r of roots || []) {
    const root = path.resolve(String(r));
    let rel;
    try { rel = path.relative(root, target); } catch (_) { continue; }
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (!best || root.length > best.length) best = root;
  }
  return best;
}

function makeFileEntry(abs, root) {
  let st;
  try { st = fs.statSync(abs); } catch (_) { return null; }
  if (!st.isFile()) return null;
  const resolved = path.resolve(abs);
  let rel = root ? path.relative(root, resolved) : path.basename(resolved);
  rel = normPath(rel);
  if (!rel || rel.startsWith('..')) rel = path.basename(resolved);
  return { abs: resolved, path: rel, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ext: path.extname(resolved).toLowerCase(), _direct: true };
}

function resolveDirectFile(rawIn, roots, baseDir) {
  if (!rawIn || !Array.isArray(roots) || !roots.length) return null;
  const raw = normalizeFramePath(rawIn);
  if (!raw) return null;
  const candidates = [];
  const add = (c) => { if (c && !candidates.includes(c)) candidates.push(c); };
  if (path.isAbsolute(raw)) add(path.resolve(raw));
  else {
    if (baseDir) add(path.resolve(baseDir, raw));
    for (const r of roots) add(path.resolve(String(r), raw));
  }
  const exts = ['', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.py', '.pyi', '.dart', '.go', '.rs', '.java', '.kt', '.cs', '.rb', '.php', '.swift', '/index.js', '/index.ts', '/index.tsx', '/__init__.py'];
  for (const c of candidates) {
    for (const e of exts) {
      const cand = c + e;
      const root = findContainingRoot(cand, roots);
      if (!root) continue;
      let st;
      try { st = fs.statSync(cand); } catch (_) { continue; }
      if (st.isFile()) return makeFileEntry(cand, root);
    }
  }
  return null;
}

function quickSymbols(file, r) {
  const out = [];
  const ext = String((file && file.ext) || path.extname((file && file.path) || '') || '').toLowerCase();
  const lines = (r && r.lines) || [];
  const maskedLines = (r && r.maskedLines) || [];
  const indentLang = ext === '.py' || ext === '.rb' || ext === '.pyi';
  const seen = new Set();
  const pushSymbol = (name, kind, lineNo) => {
    if (!name || CALL_KEYWORDS.has(name)) return;
    const key = name + ':' + lineNo;
    if (seen.has(key)) return;
    seen.add(key);
    let endLine = lineNo;
    if (!indentLang && maskedLines[lineNo - 1] && maskedLines[lineNo - 1].includes('{')) {
      let depth = 0, opened = false, closed = false;
      const maxLine = Math.min(lines.length, lineNo + 400);
      for (let li = lineNo - 1; li < maxLine && !closed; li++) {
        const ml = maskedLines[li] || '';
        for (let k = 0; k < ml.length; k++) {
          const ch = ml[k];
          if (ch === '{') { depth++; opened = true; }
          else if (ch === '}') {
            depth--;
            if (opened && depth <= 0) { endLine = li + 1; closed = true; break; }
          }
        }
        if (!closed && opened) endLine = li + 1;
      }
    } else if (indentLang) {
      const base = ((lines[lineNo - 1] || '').match(/^\s*/) || [''])[0].length;
      endLine = lineNo;
      const maxLine = Math.min(lines.length, lineNo + 300);
      for (let li = lineNo; li < maxLine; li++) {
        const l = lines[li];
        if (!l.trim()) continue;
        const ind = (l.match(/^\s*/) || [''])[0].length;
        if (ind <= base) break;
        endLine = li + 1;
      }
    }
    out.push({ name, kind, line: lineNo, endLine, col: Math.max(0, (lines[lineNo - 1] || '').indexOf(name)), def: true });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || line.length > 2000) continue;
    const lineNo = i + 1;
    let m;
    if ((m = /^\s*(?:export\s+|default\s+|pub\s+|public\s+|private\s+|protected\s+|internal\s+|static\s+|async\s+|final\s+|abstract\s+|open\s+|override\s+|suspend\s+|inline\s+|operator\s+)*(?:function|func|fn|fun|def)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(line))) {
      pushSymbol(m[1], m[0].includes('def ') && indentLang ? 'function' : 'function', lineNo);
      continue;
    }
    if ((m = /^\s*(?:export\s+|default\s+|pub\s+|public\s+|private\s+|protected\s+|internal\s+|static\s+|async\s+|final\s+|abstract\s+|open\s+|override\s+|sealed\s+|data\s+|partial\s+)*(?:class|interface|enum|struct|trait|impl|record|type)\s+([A-Za-z_$][A-Za-z0-9_$]*)/.exec(line))) {
      pushSymbol(m[1], 'class', lineNo);
      continue;
    }
    if ((m = /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)/.exec(line))) {
      pushSymbol(m[1], 'function', lineNo);
      continue;
    }
    if (!indentLang) {
      if ((m = /^\s*(?:(?:public|private|protected|internal|static|async|final|override|abstract|open|suspend|inline|readonly|get|set)\s+)*([A-Za-z_$][A-Za-z0-9_$]*)\s*\([^;{}]*\)\s*(?::\s*[^{;=]+)?\{?\s*$/.exec(line))) {
        if (!CALL_KEYWORDS.has(m[1]) && !['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'throw', 'new', 'typeof', 'await', 'yield', 'super', 'this'].includes(m[1])) pushSymbol(m[1], 'method', lineNo);
      }
    }
  }
  return out;
}

function resolveFrameFile(idx, frameFile, roots) {
  const raw = normalizeFramePath(frameFile);
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const files = ((idx && idx.files) || []).filter((f) => isCodeFile(f));
  let hit = files.find((f) => normPath(f.abs || '').toLowerCase() === lower);
  if (hit) return hit;
  hit = files.find((f) => normPath(f.path).toLowerCase() === lower);
  if (hit) return hit;
  hit = files.find((f) => normPath(f.path).toLowerCase().endsWith('/' + lower) || normPath(f.abs || '').toLowerCase().endsWith('/' + lower));
  if (hit) return hit;
  const direct = resolveDirectFile(raw, roots, null);
  if (direct) return direct;
  const base = path.basename(raw).toLowerCase();
  hit = files.find((f) => path.basename(f.path).toLowerCase() === base);
  return hit || null;
}

function debugFailure(idx, args = {}, opts = {}) {
  const errorText = String(args.error || args.stack || args.text || '').trim();
  if (!errorText) return { ok: false, error: 'error (stack trace or failure output) is required' };
  if (errorText.length > 200000) return { ok: false, error: 'error text too large (max 200000 chars)' };
  const maxFrames = clamp(args.maxFrames || 12, 1, 30);
  const roots = [];
  const addRoot = (r) => { if (!r) return; const p = path.resolve(String(r)); if (!roots.includes(p)) roots.push(p); };
  if (Array.isArray(opts.roots)) for (const r of opts.roots) addRoot(r);
  if (idx && Array.isArray(idx.roots)) for (const r of idx.roots) addRoot(r);
  const files = (idx && Array.isArray(idx.files)) ? idx.files.slice() : [];
  const symbols = (idx && Array.isArray(idx.symbols)) ? idx.symbols.slice() : [];
  const reader = createReader();
  const known = new Map();
  for (const f of files) known.set(normPath(f.abs || f.path).toLowerCase(), f);
  const ensureFile = (file) => {
    if (!file) return null;
    const key = normPath(file.abs || file.path).toLowerCase();
    if (known.has(key)) return known.get(key);
    const r = reader.get(file);
    if (!Array.isArray(file.symbols) || !file.symbols.length) file.symbols = quickSymbols(file, r);
    files.push(file);
    for (const sym of file.symbols) {
      if (!sym.path) sym.path = file.path;
      if (!sym.abs) sym.abs = file.abs;
      if (sym.def === undefined) sym.def = true;
      symbols.push(sym);
    }
    known.set(key, file);
    return file;
  };
  const rawFrames = extractErrorFrames(errorText).slice(0, maxFrames);
  const frames = [];
  let primary = null;
  for (const frame of rawFrames) {
    const resolved = resolveFrameFile({ files, symbols }, frame.file, roots);
    const file = resolved ? ensureFile(resolved) : null;
    const entry = { ...frame, resolved: !!file, projectPath: file ? normPath(file.path) : null };
    if (file) {
      const r = reader.get(file);
      const start = Math.max(0, frame.line - 4), end = Math.min(r.lines.length, frame.line + 3);
      entry.context = r.lines.slice(start, end).map((text, i) => ({ line: start + i + 1, text: text.slice(0, 240), current: start + i + 1 === frame.line }));
      entry.sourceLine = (r.lines[frame.line - 1] || '').trim().slice(0, 240);
      const sym = findFrameSymbol(file.symbols || [], frame.line);
      if (sym) entry.enclosingSymbol = symSummary(sym);
      entry.diagnostics = fileDiagnostics({ files }, { path: file.path, maxDiagnostics: 30 }).diagnostics.slice(0, 30);
      if (!primary) primary = { frame: entry, file, reader: r };
    }
    if (frames.length < maxFrames) frames.push(entry);
  }
  // Expand direct relative imports from the primary file so focused debugging has useful callees.
  if (primary && roots.length) {
    const importRe = /(?:from\s+|require\s*\(\s*|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
    let added = 0;
    let m;
    while ((m = importRe.exec(primary.reader.content || '')) !== null && added < 24) {
      const spec = m[1];
      if (!spec || !/^\.\.?\//.test(spec)) continue;
      const direct = resolveDirectFile(spec, roots, path.dirname(primary.file.abs));
      if (direct && !known.has(normPath(direct.abs || direct.path).toLowerCase())) { ensureFile(direct); added++; }
    }
  }
  const testFiles = [];
  const testSeen = new Set();
  const pushTest = (p) => {
    const q = normPath(p);
    if (!q || testSeen.has(q) || testFiles.length >= 10) return;
    testSeen.add(q);
    testFiles.push(q);
  };
  const primaryBase = primary ? path.basename(primary.file.path).replace(/\.[^.]+$/, '') : '';
  if (primaryBase) {
    for (const f of files) {
      if (!isCodeFile(f) || (primary && f === primary.file)) continue;
      const p = normPath(f.path);
      if (!/(?:^|\/)(?:test|tests|__tests__|spec)\//i.test(p) && !/\.(?:test|spec)\.[^.]+$/i.test(p) && !/_test\./.test(p)) continue;
      const r = reader.get(f);
      if (!r.content) continue;
      if (r.content.toLowerCase().includes(primaryBase.toLowerCase())) pushTest(p);
    }
  }
  if (primary && roots.length) {
    const pext = path.extname(primary.file.path || '');
    const dir = path.dirname(primary.file.abs);
    const names = [
      primaryBase + '.test' + pext, primaryBase + '.spec' + pext, primaryBase + '_test' + pext,
      primaryBase + '.test.js', primaryBase + '.test.ts', primaryBase + '.spec.js',
      'test_' + primaryBase + '.py', primaryBase + '_test.py', primaryBase + '_test.dart',
    ];
    const candidateDirs = [dir, path.join(dir, '__tests__'), path.join(dir, 'test'), path.join(dir, 'tests')];
    for (const root of roots) candidateDirs.push(path.join(root, 'test'), path.join(root, 'tests'), path.join(root, '__tests__'));
    for (const d of candidateDirs) {
      for (const n of names) {
        const cand = path.resolve(d, n);
        const root = findContainingRoot(cand, roots);
        if (!root) continue;
        try { if (fs.statSync(cand).isFile()) pushTest(normPath(path.relative(root, cand))); } catch (_) { /* missing */ }
        if (testFiles.length >= 10) break;
      }
      if (testFiles.length >= 10) break;
    }
  }
  const view = { files, symbols, roots };
  let symbolContextOut = null;
  let graphOut = null;
  if (primary && primary.frame.enclosingSymbol) {
    const sym = primary.frame.enclosingSymbol;
    try { symbolContextOut = symbolContext(view, { name: sym.name, path: primary.file.path, line: sym.line, maxReferences: 12, maxScanFiles: 800 }); } catch (_) { symbolContextOut = null; }
    try { graphOut = callGraph(view, { name: sym.name, path: primary.file.path, line: sym.line, direction: 'both', depth: 1, maxNodes: 15, maxEdges: 25, maxScanFiles: 800 }); } catch (_) { graphOut = null; }
  }
  const suggestions = [];
  if (primary) {
    if (primary.frame.enclosingSymbol) suggestions.push('Inspect symbol with semantic_symbol_context and callers/callees with semantic_call_graph');
    suggestions.push('Run semantic_diagnostics on ' + primary.file.path + ' and lsp_code_intelligence if an LSP server is installed');
    if (testFiles.length) suggestions.push('Reproduce with the matching test files: ' + testFiles.slice(0, 3).join(', '));
    suggestions.push('Check recent edits with git_own_diff and verify the failing path with filesystem_apply_patch / workspace_repl_run');
  } else {
    suggestions.push('No stack frame matched an indexed project file. Provide a stack trace with file:line references or verify the failing command manually.');
  }
  return {
    ok: true, engine: 'own-code-depth-v1', confidence: 'heuristic',
    errorSummary: errorText.split(/\r?\n/).slice(0, 3).join('\n').slice(0, 500),
    frames, primaryFrameIndex: primary ? frames.indexOf(primary.frame) : null,
    primary: primary ? {
      path: normPath(primary.file.path), line: primary.frame.line, column: primary.frame.column,
      enclosingSymbol: primary.frame.enclosingSymbol || null,
      snippet: primary.frame.sourceLine,
    } : null,
    tests: testFiles,
    symbolContext: symbolContextOut ? {
      symbol: symbolContextOut.symbol,
      signature: symbolContextOut.signature,
      parameters: symbolContextOut.parameters,
      references: { total: symbolContextOut.references?.total || 0, files: (symbolContextOut.references?.files || []).slice(0, 8), items: (symbolContextOut.references?.items || []).slice(0, 10) },
      callers: (symbolContextOut.callers || []).slice(0, 8),
      callees: (symbolContextOut.callees || []).slice(0, 12),
    } : null,
    callGraph: graphOut && graphOut.ok ? { nodes: graphOut.nodes.slice(0, 15), edges: graphOut.edges.slice(0, 25), stats: graphOut.stats } : null,
    suggestions,
    note: 'Static debugging dossier without LSP/JetBrains. Attach full stack/error output for best frame matching.',
  };
}

module.exports = { maskCodeText, symbolContext, callGraph, typeHierarchy, fileDiagnostics, debugFailure, rankSymbolCandidates, createReader };
