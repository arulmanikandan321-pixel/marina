'use strict';
/**
 * Codebase memory / knowledge graph (Marina own, MIT, zero deps).
 * Indexes project files, symbols, imports, exports, routes and test links into a
 * persistent graph stored under $MARINA_HOME/graph/<project>.json; exposes search,
 * dependency, dependents, path, cycles, related, impact and stats tools.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { text, errResult } = require('./filesystem');
const { getHome } = require('../config');
const { extractSymbols } = require('./semantic');
const { checkReadableTarget, safeWriteText } = require('./safeFs');

const SKIP = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', '.vscode', 'coverage', '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.marina', '.serena', 'target']);
const EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.cs', '.vue', '.svelte']);
const MAX_FILES = 6000;
const MAX_BYTES = 400000;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
function validGraph(g) {
  return !!(g && typeof g === 'object' && !Array.isArray(g)
    && Array.isArray(g.nodes) && Array.isArray(g.edges)
    && g.aliases && typeof g.aliases === 'object' && !Array.isArray(g.aliases)
    && Array.isArray(g.roots) && g.stats && typeof g.stats === 'object' && !Array.isArray(g.stats));
}

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function rootsOf(cfg, ctx) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()];
  return raw.map((r) => path.resolve(String(r)));
}
function norm(p) { return String(p || '').replace(/\\/g, '/').replace(/^\.\//, ''); }
function graphPath(roots) {
  const key = crypto.createHash('sha1').update(roots.join('|')).digest('hex').slice(0, 12);
  return path.join(getHome(), 'graph', 'graph-' + key + '.json');
}

function parseImports(rel, content) {
  const out = [];
  const push = (spec) => { if (spec && !out.includes(spec)) out.push(String(spec).slice(0, 200)); };
  let m;
  const jsRe = /(?:import\s+(?:[^'"]*?\s+from\s+)?|export\s+[^'"]*?\s+from\s+|require\s*\(\s*|import\s*\(\s*)['"]([^'"]+)['"]/g;
  while ((m = jsRe.exec(content))) push(m[1]);
  const pyRe = /^\s*(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/gm;
  while ((m = pyRe.exec(content))) push('py:' + (m[1] || m[2]));
  const goRe = /^\s*"([^"\n]+)"\s*$/gm;
  if (rel.endsWith('.go')) while ((m = goRe.exec(content))) push('go:' + m[1]);
  const dartRe = /^\s*(?:import|export|part)\s+['"]([^'"]+)['"]/gm;
  while ((m = dartRe.exec(content))) push(m[1]);
  return out;
}

function resolveImport(fromRel, spec, fileSet) {
  if (spec.startsWith('py:')) {
    const mod = spec.slice(3).replace(/\./g, '/');
    for (const cand of [mod + '.py', mod + '/__init__.py']) if (fileSet.has(cand)) return cand;
    return null;
  }
  if (spec.startsWith('go:')) return null;
  if (!spec.startsWith('.') && !spec.startsWith('/') && !spec.startsWith('package:') && !spec.startsWith('dart:')) {
    // Dart relative imports are handled below; JS bare packages are external.
    if (!/\.(js|ts|dart|py)$/.test(spec)) return null;
  }
  if (/^(node:|https?:)/.test(spec)) return null;
  let base = spec;
  if (spec.startsWith('package:')) {
    const parts = spec.split('/');
    const pkg = parts[1] || '';
    const rest = parts.slice(2).join('/');
    for (const cand of ['lib/' + rest, 'lib/' + rest + '.dart', rest + '.dart']) if (fileSet.has(cand)) return cand;
    return null;
  }
  const fromDir = path.posix.dirname(fromRel);
  const joined = spec.startsWith('/') ? spec.replace(/^\/+/, '') : path.posix.normalize(path.posix.join(fromDir, spec));
  const exts = ['', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.dart', '.py', '/index.js', '/index.ts', '/index.tsx'];
  for (const e of exts) if (fileSet.has(joined + e)) return joined + e;
  return null;
}

function indexRoots(roots) {
  const files = new Map(); // rel -> { content, ext }
  const fileSet = new Set();
  let scanned = 0;
  let totalBytes = 0;
  function walk(root, dir) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of ents) {
      if (scanned >= MAX_FILES) return;
      if (SKIP.has(ent.name)) continue;
      if (ent.isSymbolicLink()) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(root, full); continue; }
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!EXTS.has(ext)) continue;
      let st; try { st = fs.lstatSync(full); } catch (_) { continue; }
      if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > MAX_BYTES) continue;
      if (totalBytes + st.size > MAX_TOTAL_BYTES) continue;
      const rel = norm(path.relative(root, full));
      if (fileSet.has(rel)) continue; // first root wins
      let content = '';
      try { content = fs.readFileSync(full, 'utf8'); } catch (_) { continue; }
      scanned += 1;
      totalBytes += st.size;
      fileSet.add(rel);
      files.set(rel, { content, ext });
    }
  }
  for (const root of roots) walk(root, root);

  const nodes = new Map();
  const edges = [];
  const edgeKeys = new Set();
  const addNode = (id, type, extra) => {
    if (!nodes.has(id)) nodes.set(id, { id, type, ...extra });
    return nodes.get(id);
  };
  const addEdge = (from, to, kind) => {
    const k = from + '|' + to + '|' + kind;
    if (edgeKeys.has(k)) return;
    edgeKeys.add(k);
    edges.push({ from, to, kind });
  };

  for (const [rel, f] of files.entries()) {
    addNode('file:' + rel, 'file', { path: rel, ext: f.ext, bytes: Buffer.byteLength(f.content), lines: f.content.split(/\r?\n/).length });
    for (const sym of extractSymbols(f.content.split(/\r?\n/))) {
      const sid = 'symbol:' + rel + ':' + sym.name + ':' + sym.line;
      addNode(sid, 'symbol', { name: sym.name, kind: sym.kind, path: rel, line: sym.line });
      addEdge('file:' + rel, sid, 'contains');
    }
    const routeRe = /\b(?:router|app)\.(get|post|put|patch|delete|all)\s*\(\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = routeRe.exec(f.content))) {
      const rid = 'route:' + m[1].toUpperCase() + ' ' + m[2];
      addNode(rid, 'route', { method: m[1].toUpperCase(), route: m[2], path: rel });
      addEdge('file:' + rel, rid, 'exposes');
    }
    for (const spec of parseImports(rel, f.content)) {
      const target = resolveImport(rel, spec, fileSet);
      if (target) addEdge('file:' + rel, 'file:' + target, 'imports');
    }
    if (/(\.test\.|\.spec\.|_test\.|test_)/.test(rel)) {
      const base = rel.replace(/(\.test|\.spec|_test)?\.(js|ts|tsx|jsx|mjs|cjs|py)$/, '');
      for (const cand of [...fileSet].filter((x) => x !== rel && !/(\.test\.|\.spec\.|_test\.)/.test(x) && x.startsWith(base))) {
        if (cand.includes(path.posix.basename(base).split('.')[0])) addEdge('file:' + rel, 'file:' + cand, 'tests');
      }
    }
  }
  const aliases = new Map();
  for (const n of nodes.values()) {
    if (n.type === 'file') aliases.set(n.path, n.id);
    if (n.type === 'symbol') aliases.set('symbol:' + n.name, aliases.get('symbol:' + n.name) || n.id);
    if (n.type === 'route') aliases.set(n.id, n.id);
  }
  const nodeArr = [...nodes.values()];
  const indeg = new Map(); const outdeg = new Map();
  for (const e of edges) { outdeg.set(e.from, (outdeg.get(e.from) || 0) + 1); indeg.set(e.to, (indeg.get(e.to) || 0) + 1); }
  return {
    version: 1, builtAt: new Date().toISOString(), roots,
    nodes: nodeArr, edges, aliases: Object.fromEntries(aliases),
    stats: {
      files: nodeArr.filter((n) => n.type === 'file').length,
      symbols: nodeArr.filter((n) => n.type === 'symbol').length,
      routes: nodeArr.filter((n) => n.type === 'route').length,
      imports: edges.filter((e) => e.kind === 'imports').length,
      tests: edges.filter((e) => e.kind === 'tests').length,
      edges: edges.length,
    },
  };
}

function resolveNode(g, query) {
  const q = String(query || '').trim();
  if (!q) return null;
  const aliases = g.aliases || {};
  if (aliases[q]) return g.nodes.find((n) => n.id === aliases[q]);
  const direct = g.nodes.find((n) => n.id === q || n.path === q || n.name === q);
  if (direct) return direct;
  const lower = q.toLowerCase();
  return g.nodes.find((n) => String(n.path || '').toLowerCase() === lower || String(n.name || '').toLowerCase() === lower)
    || g.nodes.find((n) => String(n.path || '').toLowerCase().includes(lower) || String(n.name || '').toLowerCase().includes(lower))
    || null;
}

function createCodeMemoryAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const roots = rootsOf(cfg, ctx);
  const store = graphPath(roots);
  let cache = null;
  function load() {
    if (cache) return cache;
    const homeRoots = [getHome()];
    if (checkReadableTarget(store, homeRoots)) return null;
    let st; try { st = fs.lstatSync(store); } catch (_) { return null; }
    if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1) return null;
    if (st.size > 50 * 1024 * 1024) return null;
    try {
      const g = JSON.parse(fs.readFileSync(store, 'utf8'));
      cache = validGraph(g) ? g : null;
    } catch (_) { cache = null; }
    return cache;
  }
  function ensure(rebuild) {
    if (rebuild || !load()) {
      cache = indexRoots(roots);
      try { safeWriteText(store, JSON.stringify(cache), [getHome()]); } catch (_) { /* read-only home or linked store */ }
    }
    return cache;
  }
  function adj(g) {
    const out = new Map(); const inn = new Map();
    for (const e of g.edges) {
      if (!out.has(e.from)) out.set(e.from, []); out.get(e.from).push(e);
      if (!inn.has(e.to)) inn.set(e.to, []); inn.get(e.to).push(e);
    }
    return { out, inn };
  }
  function related(g, node, depth) {
    const { out, inn } = adj(g);
    const seen = new Map([[node.id, 0]]);
    let frontier = [node.id];
    for (let d = 1; d <= depth; d++) {
      const next = [];
      for (const id of frontier) {
        for (const e of (out.get(id) || [])) if (!seen.has(e.to)) { seen.set(e.to, d); next.push(e.to); }
        for (const e of (inn.get(id) || [])) if (!seen.has(e.from)) { seen.set(e.from, d); next.push(e.from); }
      }
      frontier = next;
      if (!frontier.length) break;
    }
    const byId = new Map(g.nodes.map((n) => [n.id, n]));
    return [...seen.entries()].filter(([id]) => id !== node.id).map(([id, d]) => ({ ...(byId.get(id) || { id }), distance: d }));
  }
  const tools = [
    {
      name: 'index_repo', description: 'Build/refresh the persistent codebase knowledge graph (files, symbols, imports, routes, tests) for configured roots.',
      inputSchema: { type: 'object', properties: { rebuild: { type: 'boolean' } } },
      handler: async (a) => {
        const g = ensure(!a || a.rebuild !== false);
        return jsonText({ ok: true, builtAt: g.builtAt, roots: g.roots, store, stats: g.stats, cacheHit: false });
      },
    },
    {
      name: 'graph_search', description: 'Search codebase graph nodes by name/path/kind/type (symbols, files, routes).',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, type: { type: 'string' }, kind: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] },
      handler: async (a) => {
        const g = ensure(false); const q = String((a && a.query) || '').trim().toLowerCase();
        if (!q) return errResult('query is required');
        const limit = clamp(a && a.limit || 30, 1, 200);
        const hits = g.nodes.filter((n) => {
          if (a.type && n.type !== a.type) return false;
          if (a.kind && n.kind !== a.kind) return false;
          return String(n.id).toLowerCase().includes(q) || String(n.name || '').toLowerCase().includes(q) || String(n.path || '').toLowerCase().includes(q) || String(n.route || '').toLowerCase().includes(q);
        }).slice(0, limit);
        return jsonText({ ok: true, total: hits.length, nodes: hits });
      },
    },
    {
      name: 'graph_dependencies', description: 'List dependencies (imports) and dependents (reverse imports) of a file or symbol.',
      inputSchema: { type: 'object', properties: { node: { type: 'string' }, direction: { type: 'string', enum: ['out', 'in', 'both'] }, limit: { type: 'number' } }, required: ['node'] },
      handler: async (a) => {
        const g = ensure(false); const n = resolveNode(g, a && a.node);
        if (!n) return errResult('node not found in graph: ' + (a && a.node));
        const { out, inn } = adj(g);
        const dir = a.direction || 'both';
        const byId = new Map(g.nodes.map((x) => [x.id, x]));
        const pick = (list) => list.slice(0, clamp(a.limit || 100, 1, 500)).map((e) => ({ edge: e.kind, node: byId.get(e.to) || byId.get(e.from) }));
        const result = { ok: true, node: n, dependencies: dir === 'in' ? [] : pick(out.get(n.id) || []), dependents: dir === 'out' ? [] : pick(inn.get(n.id) || []) };
        return jsonText(result);
      },
    },
    {
      name: 'graph_path', description: 'Shortest path between two files/symbols in the knowledge graph.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, maxDepth: { type: 'number' } }, required: ['from', 'to'] },
      handler: async (a) => {
        const g = ensure(false); const s = resolveNode(g, a.from); const t = resolveNode(g, a.to);
        if (!s || !t) return errResult('from/to node not found');
        const { out, inn } = adj(g);
        const maxDepth = clamp(a.maxDepth || 8, 1, 20);
        const prev = new Map([[s.id, null]]); const q = [[s.id, 0]];
        while (q.length) {
          const [id, d] = q.shift();
          if (id === t.id) break;
          if (d >= maxDepth) continue;
          const nexts = [...(out.get(id) || []).map((e) => e.to), ...(inn.get(id) || []).map((e) => e.from)];
          for (const nx of nexts) if (!prev.has(nx)) { prev.set(nx, id); q.push([nx, d + 1]); }
        }
        if (!prev.has(t.id)) return jsonText({ ok: true, found: false, from: s.id, to: t.id });
        const byId = new Map(g.nodes.map((n) => [n.id, n])); const chain = [];
        for (let cur = t.id; cur != null; cur = prev.get(cur)) chain.push(byId.get(cur) || { id: cur });
        chain.reverse();
        return jsonText({ ok: true, found: true, length: chain.length - 1, path: chain });
      },
    },
    {
      name: 'graph_cycles', description: 'Detect circular import/file cycles in the knowledge graph.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const g = ensure(false);
        const fileEdges = g.edges.filter((e) => e.kind === 'imports' && e.from.startsWith('file:') && e.to.startsWith('file:'));
        const out = new Map();
        for (const e of fileEdges) { if (!out.has(e.from)) out.set(e.from, []); out.get(e.from).push(e.to); }
        const cycles = []; const seen = new Set();
        const dfs = (start, cur, stack, onStack) => {
          if (cycles.length >= 50) return;
          for (const nx of out.get(cur) || []) {
            if (nx === start) { const cyc = [...stack, nx].map((x) => x.replace(/^file:/, '')); const key = cyc.slice(0, -1).slice().sort().join('|'); if (!seen.has(key)) { seen.add(key); cycles.push(cyc); } }
            else if (!onStack.has(nx)) { onStack.add(nx); stack.push(nx); dfs(start, nx, stack, onStack); stack.pop(); onStack.delete(nx); }
          }
        };
        for (const start of out.keys()) { if (cycles.length >= 50) break; dfs(start, start, [start], new Set([start])); }
        const limit = clamp(a && a.limit || 20, 1, 50);
        return jsonText({ ok: true, total: cycles.length, cycles: cycles.slice(0, limit) });
      },
    },
    {
      name: 'graph_related', description: 'Graph-neighborhood related files/symbols/routes for a node up to a depth.',
      inputSchema: { type: 'object', properties: { node: { type: 'string' }, depth: { type: 'number' }, limit: { type: 'number' } }, required: ['node'] },
      handler: async (a) => {
        const g = ensure(false); const n = resolveNode(g, a.node);
        if (!n) return errResult('node not found: ' + (a && a.node));
        const list = related(g, n, clamp(a.depth || 2, 1, 4)).slice(0, clamp(a.limit || 40, 1, 200));
        return jsonText({ ok: true, node: n, related: list });
      },
    },
    {
      name: 'graph_impact', description: 'Transitive impact analysis: reverse dependencies (dependents) and test files likely affected by a file/symbol.',
      inputSchema: { type: 'object', properties: { node: { type: 'string' }, depth: { type: 'number' }, limit: { type: 'number' } }, required: ['node'] },
      handler: async (a) => {
        const g = ensure(false); const n = resolveNode(g, a.node);
        if (!n) return errResult('node not found: ' + (a && a.node));
        const { inn } = adj(g); const maxDepth = clamp(a.depth || 5, 1, 12);
        const seen = new Map([[n.id, 0]]); let frontier = [n.id];
        for (let d = 1; d <= maxDepth; d++) {
          const next = [];
          for (const id of frontier) for (const e of (inn.get(id) || [])) { const src = e.from; if (!seen.has(src)) { seen.set(src, d); next.push(src); } }
          frontier = next; if (!frontier.length) break;
        }
        const byId = new Map(g.nodes.map((x) => [x.id, x]));
        const all = [...seen.keys()].filter((id) => id !== n.id).map((id) => ({ ...(byId.get(id) || { id }), distance: seen.get(id) }));
        const affected = all.filter((x) => x.type === 'file').map((x) => x.path || '').filter(Boolean);
        const tests = g.edges.filter((e) => e.kind === 'tests' && affected.includes(String(e.to).replace(/^file:/, ''))).map((e) => String(e.from).replace(/^file:/, ''));
        const limit = clamp(a.limit || 100, 1, 500);
        return jsonText({ ok: true, node: n, impacted: all.slice(0, limit), files: affected.slice(0, limit), tests: [...new Set(tests)] });
      },
    },
    {
      name: 'graph_stats', description: 'Knowledge graph statistics, most-connected files (hotspots) and stale status.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const g = ensure(false); const { out, inn } = adj(g);
        const hot = g.nodes.filter((n) => n.type === 'file').map((n) => ({ path: n.path, imports: (out.get(n.id) || []).filter((e) => e.kind === 'imports').length, importedBy: (inn.get(n.id) || []).filter((e) => e.kind === 'imports').length, symbols: g.edges.filter((e) => e.from === n.id && e.kind === 'contains').length }))
          .sort((x, y) => (y.importedBy + y.imports) - (x.importedBy + x.imports)).slice(0, clamp(a && a.limit || 15, 1, 100));
        let storeMtime = null; try { storeMtime = fs.statSync(store).mtime.toISOString(); } catch (_) { /* ignore */ }
        return jsonText({ ok: true, builtAt: g.builtAt, store, storeMtime, roots: g.roots, stats: g.stats, hotspots: hot });
      },
    },
  ];
  function prompts() {
    return [{ name: 'architecture_map', description: 'Map the codebase architecture: modules, dependency graph, cycles and key flows', arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'architecture_map') return null;
    const text = 'Map this codebase architecture using Marina code-memory tools:\n\n1. code_memory_index_repo if the graph is empty/stale.\n2. code_memory_graph_stats for an overview, then graph_cycles for circular dependencies.\n3. graph_search / graph_dependencies / graph_path to trace the main flows and entry points.\nSummarize modules, key flows, coupling hotspots and cycles with concrete file paths.';
    return { description: 'Guided architecture mapping via the code graph', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return { id: 'code-memory', tools, prompts, getPrompt };
}

module.exports = { createCodeMemoryAdapter, indexRoots, graphPath };
