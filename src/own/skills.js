'use strict';
/**
 * Skills adapter (Marina own, MIT): discovers agent skills (SKILL.md folders) from
 * OpenCode, Claude, Agents, Gemini/Antigravity, project and Marina-home roots;
 * de-duplicates by normalized skill name; exposes list/search/get/context/stats tools
 * plus MCP resources (one per skill). Progressive disclosure keeps the tool catalog small.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { text, errResult } = require('./filesystem');
const { getHome } = require('../config');

const MAX_SKILL_BYTES = 512 * 1024;
const MAX_FILES_LIST = 120;

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function normalizeId(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9._-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
}
function stripQuotes(s) {
  let v = String(s == null ? '' : s).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  return v;
}

function installedPackSkillRoots(marinaHome) {
  const out = [];
  const packsDir = path.join(marinaHome, 'packs');
  try {
    for (const ent of fs.readdirSync(packsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(packsDir, ent.name, 'skills');
      if (fs.existsSync(dir)) out.push({ label: 'marina pack ' + ent.name + ' skills', kind: 'marina-pack', dir });
    }
  } catch (_) { /* no packs installed */ }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

function skillRoots(projectDir) {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  const marinaHome = getHome();
  const proj = path.resolve(projectDir || process.cwd());
  const bundled = path.resolve(__dirname, '..', '..', 'resources', 'skills');
  return [
    { label: 'project .claude/skills', kind: 'project', dir: path.join(proj, '.claude', 'skills') },
    { label: 'project .opencode/skills', kind: 'project', dir: path.join(proj, '.opencode', 'skills') },
    { label: 'project .agents/skills', kind: 'project', dir: path.join(proj, '.agents', 'skills') },
    { label: 'project .gemini/skills', kind: 'project', dir: path.join(proj, '.gemini', 'skills') },
    { label: 'marina bundled skills', kind: 'marina-bundled', dir: bundled },
    { label: 'marina home skills', kind: 'marina', dir: path.join(marinaHome, 'skills') },
    ...installedPackSkillRoots(marinaHome),
    { label: 'claude global skills', kind: 'claude', dir: path.join(home, '.claude', 'skills') },
    { label: 'opencode global skills', kind: 'opencode', dir: path.join(home, '.opencode', 'skills') },
    { label: 'agents global skills', kind: 'agents', dir: path.join(home, '.agents', 'skills') },
    { label: 'gemini antigravity skills', kind: 'gemini', dir: path.join(home, '.gemini', 'antigravity', 'skills') },
    { label: 'gemini antigravity builtin skills', kind: 'gemini-builtin', dir: path.join(home, '.gemini', 'antigravity', 'builtin', 'skills') },
    { label: 'gemini antigravity-ide skills', kind: 'gemini', dir: path.join(home, '.gemini', 'antigravity-ide', 'skills') },
    { label: 'gemini antigravity-ide builtin skills', kind: 'gemini-builtin', dir: path.join(home, '.gemini', 'antigravity-ide', 'builtin', 'skills') },
    { label: 'gemini global skills', kind: 'gemini', dir: path.join(home, '.gemini', 'skills') },
    { label: 'config opencode skills', kind: 'opencode', dir: path.join(home, '.config', 'opencode', 'skills') },
  ];
}

function parseFrontmatter(content, folderName) {
  const meta = { name: '', description: '' };
  let body = String(content || '');
  if (body.startsWith('---')) {
    const end = body.indexOf('\n---', 3);
    if (end > 0) {
      const fm = body.slice(3, end).replace(/^\r?\n/, '');
      body = body.slice(end + 4).replace(/^\r?\n/, '');
      const lines = fm.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
        if (!m) continue;
        const key = m[1].toLowerCase();
        let val = m[2].trim();
        if (val === '>' || val === '|' || val === '>-' || val === '|-') {
          const buf = [];
          for (let j = i + 1; j < lines.length && /^\s+/.test(lines[j]); j++) { buf.push(lines[j].trim()); i = j; }
          val = buf.join(' ');
        } else val = stripQuotes(val);
        if (key === 'name' && !meta.name) meta.name = val;
        if (key === 'description' && !meta.description) meta.description = val;
      }
    }
  }
  if (!meta.name) meta.name = folderName;
  if (!meta.description) {
    const first = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith('#') && !l.startsWith('```'));
    meta.description = first ? first.slice(0, 300) : '';
  }
  return { name: meta.name, description: meta.description, body };
}

function listSkillFiles(skillDir) {
  const out = [];
  function walk(dir, depth) {
    if (depth > 4 || out.length >= MAX_FILES_LIST) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (out.length >= MAX_FILES_LIST) break;
      if (ent.name === '.git' || ent.name === 'node_modules') continue;
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(abs, depth + 1);
      else if (ent.isFile()) {
        let size = 0;
        try { size = fs.statSync(abs).size; } catch (_) { /* ignore */ }
        out.push({ path: path.relative(skillDir, abs).replace(/\\/g, '/'), bytes: size });
      }
    }
  }
  walk(skillDir, 0);
  return out;
}

function scanSkillDir(skillDir, source, rootDir) {
  const skillFile = path.join(skillDir, 'SKILL.md');
  let st;
  try { st = fs.statSync(skillFile); if (!st.isFile() || st.size > MAX_SKILL_BYTES) return null; } catch (_) { return null; }
  let content;
  try { content = fs.readFileSync(skillFile, 'utf8'); } catch (_) { return null; }
  const folderName = path.basename(skillDir);
  const fm = parseFrontmatter(content, folderName);
  const id = normalizeId(folderName) || normalizeId(fm.name);
  const files = listSkillFiles(skillDir);
  const hasScripts = files.some((f) => /^(?:scripts?|bin)\//i.test(f.path)) || files.some((f) => /\.(?:cjs|mjs|js|ts|py|sh|ps1)$/i.test(f.path));
  const preview = String(fm.body || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  return {
    id,
    name: fm.name || folderName,
    description: fm.description || '',
    source,
    root: rootDir,
    path: skillDir,
    skillFile,
    bytes: Buffer.byteLength(content, 'utf8'),
    content: null,
    preview,
    files: files.filter((f) => f.path !== 'SKILL.md'),
    hasScripts,
  };
}

const CONTENT_CACHE_MAX = 64;
const contentCache = new Map(); // key: skillFile -> { mtimeMs, size, content }
function readSkillContent(skill) {
  if (!skill || !skill.skillFile) return '';
  if (typeof skill.content === 'string') return skill.content;
  let st;
  try { st = fs.statSync(skill.skillFile); } catch (_) { return ''; }
  const key = skill.skillFile;
  const cached = contentCache.get(key);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached.content;
  let content = '';
  try { content = fs.readFileSync(skill.skillFile, 'utf8'); } catch (_) { content = ''; }
  contentCache.set(key, { mtimeMs: st.mtimeMs, size: st.size, content });
  while (contentCache.size > CONTENT_CACHE_MAX) {
    const first = contentCache.keys().next().value;
    if (!first) break;
    contentCache.delete(first);
  }
  return content;
}

function buildIndex(projectDir) {
  const roots = skillRoots(projectDir);
  const byId = new Map();
  const aliases = new Map();
  const duplicates = [];
  const rootStats = [];
  let totalSkillFiles = 0;
  for (const r of roots) {
    const stat = { label: r.label, kind: r.kind, dir: r.dir, exists: false, discovered: 0, kept: 0, skippedDuplicates: 0 };
    let entries;
    try { entries = fs.readdirSync(r.dir, { withFileTypes: true }); stat.exists = true; } catch (_) { rootStats.push(stat); continue; }
    entries = entries.filter((e) => {
      if (!e.isDirectory()) return false;
      try { return fs.existsSync(path.join(r.dir, e.name, 'SKILL.md')); } catch (_) { return false; }
    }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const skill = scanSkillDir(path.join(r.dir, ent.name), r.label, r.dir);
      if (!skill) continue;
      stat.discovered += 1;
      totalSkillFiles += 1;
      const keys = [skill.id, normalizeId(skill.name)].filter(Boolean);
      const dupKey = keys.find((k) => byId.has(k));
      if (dupKey) {
        stat.skippedDuplicates += 1;
        duplicates.push({ id: skill.id, name: skill.name, keptFrom: byId.get(dupKey).source, skipped: r.label, path: skill.path });
        for (const k of keys) if (!aliases.has(k)) aliases.set(k, byId.get(dupKey).id);
        continue;
      }
      byId.set(skill.id, skill);
      for (const k of keys) { if (!aliases.has(k)) aliases.set(k, skill.id); }
      // Also index normalized meta.name if it differs from folder id.
      const metaKey = normalizeId(skill.name);
      if (metaKey && !byId.has(metaKey)) aliases.set(metaKey, skill.id);
      stat.kept += 1;
    }
    rootStats.push(stat);
  }
  const skills = [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
  const bySource = {};
  let totalBytes = 0; let withScripts = 0;
  for (const s of skills) { bySource[s.source] = (bySource[s.source] || 0) + 1; totalBytes += s.bytes; if (s.hasScripts) withScripts += 1; }
  return {
    builtAt: new Date().toISOString(),
    roots: rootStats,
    skills,
    byId,
    aliases,
    duplicates,
    stats: {
      totalSkillFiles,
      unique: skills.length,
      duplicatesRemoved: duplicates.length,
      rootsScanned: rootStats.filter((r) => r.exists).length,
      rootsMissing: rootStats.filter((r) => !r.exists).length,
      bySource,
      withScripts,
      totalBytes,
    },
  };
}

function summaryOf(s) {
  const desc = String(s.description || '');
  return {
    id: s.id, name: s.name, description: desc.length > 120 ? desc.slice(0, 119).trimEnd() + '…' : desc, source: s.source,
    root: s.root, path: s.path, bytes: s.bytes, filesCount: s.files.length, hasScripts: s.hasScripts,
  };
}
function resolveSkill(index, name) {
  const raw = String(name == null ? '' : name).trim();
  if (!raw) return null;
  const normalized = normalizeId(raw);
  const key = index.byId.has(raw) ? raw : (index.aliases.get(raw) || index.aliases.get(normalized) || normalized);
  return index.byId.get(key) || index.skills.find((s) => s.name.toLowerCase() === raw.toLowerCase()) || null;
}
function tokenizeQuery(q) {
  return String(q || '').toLowerCase().split(/[^a-z0-9_.-]+/).map((x) => x.trim()).filter((x) => x.length >= 2);
}

function createSkillsAdapter(cfg, ctx) {
  const projectDir = path.resolve((ctx && ctx.projectDir) || (cfg && cfg.projectDir) || process.cwd());
  let cache = null;
  let cacheAt = 0;
  const ttlInput = cfg && cfg.cacheTtlMs != null ? cfg.cacheTtlMs : 3000;
  const ttlNum = typeof ttlInput === 'number' ? ttlInput : (typeof ttlInput === 'string' && ttlInput.trim() !== '' ? Number(ttlInput) : NaN);
  const ttl = Number.isFinite(ttlNum) && ttlNum > 0 ? Math.max(ttlNum, 100) : 3000;
  function getIndex(refresh) {
    if (!refresh && cache && (Date.now() - cacheAt) < ttl) return cache;
    cache = buildIndex(projectDir);
    cacheAt = Date.now();
    return cache;
  }

  const tools = [
    {
      name: 'skills_list',
      description: 'List all deduplicated skills discovered from OpenCode, Claude, Agents, Gemini/Antigravity and project skill folders (summary metadata; use skills_get for instructions).',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' }, source: { type: 'string', description: 'Filter by source label substring.' },
          limit: { type: 'number' }, offset: { type: 'number' }, refresh: { type: 'boolean' },
        },
      },
      handler: async (a) => {
        a = a || {};
        const idx = getIndex(a.refresh === true);
        let list = idx.skills;
        if (a.query) {
          const q = String(a.query).toLowerCase();
          list = list.filter((s) => s.id.includes(q) || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q));
        }
        if (a.source) {
          const src = String(a.source).toLowerCase();
          list = list.filter((s) => s.source.toLowerCase().includes(src));
        }
        const limit = clamp(a.limit || 100, 1, 500);
        const offset = clamp(a.offset || 0, 0, 1000000);
        const page = list.slice(offset, offset + limit).map(summaryOf);
        return jsonText({
          ok: true, total: list.length, uniqueTotal: idx.stats.unique,
          offset, limit, nextOffset: offset + page.length < list.length ? offset + page.length : null,
          stats: idx.stats, roots: idx.roots.map((r) => ({ label: r.label, dir: r.dir, exists: r.exists, discovered: r.discovered, kept: r.kept, skippedDuplicates: r.skippedDuplicates })),
          skills: page,
        });
      },
    },
    {
      name: 'skills_search',
      description: 'Search deduplicated skills by name, description and SKILL.md content; ranked results with match reasons.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' }, limit: { type: 'number' }, refresh: { type: 'boolean' } },
        required: ['query'],
      },
      handler: async (a) => {
        a = a || {};
        const query = String(a.query == null ? '' : a.query).trim();
        if (!query) return errResult('query is required');
        const idx = getIndex(a.refresh === true);
        const q = query.toLowerCase();
        const toks = tokenizeQuery(query);
        const scored = [];
        for (const s of idx.skills) {
          let score = 0; const why = [];
          const name = s.name.toLowerCase(); const id = s.id.toLowerCase(); const desc = s.description.toLowerCase();
          if (name === q || id === q) { score += 100; why.push('exact-name'); }
          else if (name.startsWith(q) || id.startsWith(q)) { score += 50; why.push('name-prefix'); }
          else if (name.includes(q) || id.includes(q)) { score += 30; why.push('name'); }
          if (desc.includes(q)) { score += 15; why.push('description'); }
          let contentLower = '';
          let needsContent = score === 0 || toks.length > 0;
          if (needsContent) {
            const content = readSkillContent(s);
            contentLower = content.toLowerCase();
            for (const t of toks) {
              if (name.includes(t) || id.includes(t)) score += 8;
              if (desc.includes(t)) score += 4;
              if (contentLower.includes(t)) score += 2;
            }
            if (score > 0) {
              const bodyIdx = contentLower.indexOf(q);
              let snippet = '';
              if (bodyIdx >= 0) snippet = content.slice(Math.max(0, bodyIdx - 80), bodyIdx + 180).replace(/\s+/g, ' ').trim();
              if (!snippet) snippet = (s.preview || desc || '').slice(0, 180);
              scored.push({ ...summaryOf(s), score, matched: why, snippet });
            }
          } else if (score > 0) {
            const snippet = (s.preview || desc || '').slice(0, 180);
            scored.push({ ...summaryOf(s), score, matched: why, snippet });
          }
        }
        scored.sort((x, y) => y.score - x.score || x.id.localeCompare(y.id));
        const limit = clamp(a.limit || 20, 1, 100);
        return jsonText({ ok: true, query, total: scored.length, skills: scored.slice(0, limit) });
      },
    },
    {
      name: 'skills_get',
      description: 'Read a skill by id/name: metadata, SKILL.md instructions and file manifest (scripts/references).',
      inputSchema: {
        type: 'object',
        properties: { name: { type: 'string' }, maxChars: { type: 'number' }, refresh: { type: 'boolean' } },
        required: ['name'],
      },
      handler: async (a) => {
        a = a || {};
        const idx = getIndex(a.refresh === true);
        const s = resolveSkill(idx, a.name);
        if (!s) return errResult('skill not found: ' + a.name + ' (use skills_list or skills_search)');
        const maxChars = clamp(a.maxChars || 120000, 500, 500000);
        const content = readSkillContent(s);
        const truncated = content.length > maxChars;
        return jsonText({
          ok: true,
          id: s.id, name: s.name, description: s.description, source: s.source, root: s.root, path: s.path,
          bytes: s.bytes, truncated, files: s.files,
          content: truncated ? content.slice(0, maxChars) + '\n...[truncated]' : content,
        });
      },
    },
    {
      name: 'skills_context',
      description: 'Build a prompt-ready context bundle from one or more named skills (or top search matches) trimmed to maxChars.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' }, names: { type: 'array', items: { type: 'string' } },
          query: { type: 'string' }, maxChars: { type: 'number' }, refresh: { type: 'boolean' },
        },
      },
      handler: async (a) => {
        a = a || {};
        const idx = getIndex(a.refresh === true);
        const maxChars = clamp(a.maxChars || 20000, 500, 200000);
        const names = [];
        if (a.name) names.push(a.name);
        if (Array.isArray(a.names)) names.push(...a.names);
        let selected = [];
        if (names.length) {
          for (const n of names) { const s = resolveSkill(idx, n); if (s && !selected.includes(s)) selected.push(s); }
        } else if (a.query) {
          const q = String(a.query).toLowerCase(); const toks = tokenizeQuery(a.query);
          const scored = idx.skills.map((s) => {
            let sc = 0;
            const name = s.name.toLowerCase();
            const desc = s.description.toLowerCase();
            if (s.id.includes(q) || name.includes(q)) sc += 30;
            if (desc.includes(q)) sc += 10;
            let body = null;
            const needBody = sc === 0 || toks.length > 0 || q.length > 0;
            if (needBody) { body = readSkillContent(s).toLowerCase(); if (body.includes(q)) sc += 6; }
            for (const t of toks) {
              if (s.id.includes(t) || name.includes(t)) sc += 5;
              if (desc.includes(t)) sc += 2;
              if ((body || '').includes(t)) sc += 1;
            }
            return { s, sc };
          }).filter((x) => x.sc > 0).sort((x, y) => y.sc - x.sc || x.s.id.localeCompare(y.s.id));
          selected = scored.slice(0, clamp(a.maxResults || 3, 1, 10)).map((x) => x.s);
        }
        if (!selected.length) return errResult('no matching skills (pass name/names or a better query)');
        let out = '';
        const included = [];
        for (const s of selected) {
          const content = readSkillContent(s);
          const block = '## Skill: ' + s.name + ' (' + s.id + ')\n- Source: ' + s.source + '\n- Path: ' + s.path + '\n- Files: ' + (s.files.slice(0, 12).map((f) => f.path).join(', ') || '(none)') + '\n\n' + content + '\n\n';
          if (out.length + block.length > maxChars) {
            const room = maxChars - out.length;
            if (room > 300 && !included.length) {
              const marker = '\n...[truncated]\n';
              out += block.slice(0, Math.max(0, room - marker.length)) + marker;
              included.push(s.id);
            }
            break;
          }
          out += block; included.push(s.id);
        }
        return jsonText({ ok: true, requested: { name: a.name || null, names: a.names || null, query: a.query || null }, usedChars: out.length, maxChars, included, context: out });
      },
    },
    {
      name: 'skills_stats',
      description: 'Skill discovery statistics: roots scanned, unique skills, duplicates removed, source breakdown, cache build time.',
      inputSchema: { type: 'object', properties: { refresh: { type: 'boolean' } } },
      handler: async (a) => {
        const idx = getIndex(a && a.refresh === true);
        return jsonText({
          ok: true, builtAt: idx.builtAt, stats: idx.stats,
          roots: idx.roots,
          duplicates: idx.duplicates.slice(0, 200),
          duplicateTotal: idx.duplicates.length,
        });
      },
    },
  ];

  function resources() {
    try {
      const idx = getIndex(false);
      const seen = new Set();
      const out = [];
      for (const s of idx.skills) {
        const key = String(s.id || '').toLowerCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({
          uri: 'skill://' + s.id,
          name: s.name,
          description: s.description,
          mimeType: 'text/markdown',
        });
      }
      return out;
    } catch (_) { return []; }
  }
  function readResource(uri) {
    const id = String(uri || '').replace(/^skill:\/\//, '');
    try {
      const idx = getIndex(false);
      const s = resolveSkill(idx, id);
      if (!s) return null;
      return { contents: [{ uri: 'skill://' + s.id, mimeType: 'text/markdown', text: readSkillContent(s) }] };
    } catch (_) { return null; }
  }

  function prompts() {
    try {
      const idx = getIndex(false);
      const seen = new Set();
      const out = [];
      for (const s of idx.skills) {
        const slug = normalizeId(s.id) || normalizeId(s.name);
        const promptName = slug.replace(/-/g, '_');
        // Dedupe by the final snake-normalized router name (a.b and a_b collide there).
        const dedupeKey = promptName.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (!slug || !promptName || !dedupeKey || seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        out.push({
          name: promptName,
          description: s.description || ('Use the ' + s.name + ' skill'),
          arguments: [{ name: 'task', description: 'Optional task or request to apply this skill to', required: false }],
        });
        if (out.length >= 500) break;
      }
      return out;
    } catch (_) { return []; }
  }
  async function getPrompt(name, args) {
    const raw = String(name || '').trim();
    if (!raw) return null;
    try {
      const idx = getIndex(false);
      const slug = normalizeId(raw.replace(/_/g, '-'));
      const s = resolveSkill(idx, slug) || resolveSkill(idx, raw);
      if (!s) return null;
      const task = args && args.task != null ? String(args.task).trim() : '';
      const body = String(readSkillContent(s) || '').slice(0, 120000);
      return {
        description: s.description || ('Skill: ' + s.name),
        messages: [{
          role: 'user',
          content: {
            type: 'text',
            text: 'Use the following skill: ' + s.name + ' (' + s.id + ').\n' + (task ? 'Task: ' + task + '\n' : '') + '\n' + body,
          },
        }],
      };
    } catch (_) { return null; }
  }

  return { id: 'skills', tools, resources, readResource, prompts, getPrompt };
}

module.exports = { createSkillsAdapter, skillRoots, buildIndex, normalizeId };
