'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getHome } = require('../config');
const { text, errResult } = require('./filesystem');
const { writeFileAtomicSync } = require('../atomicWrite');

function storePath() { return path.join(getHome(), 'memory.json'); }
function load() {
  try {
    const p = storePath();
    // Refuse to read through a symlinked/hardlinked store: it could expose an
    // outside JSON file as memory notes.
    let lst = null;
    try { lst = fs.lstatSync(p); } catch (_) { lst = null; }
    if (lst && (lst.isSymbolicLink() || (lst.isFile() && lst.nlink > 1))) return [];
    const raw = fs.readFileSync(p, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (_) { return []; }
}
function save(notes) {
  writeFileAtomicSync(storePath(), JSON.stringify(notes, null, 2) + '\n', { encoding: 'utf8' });
}
function snippet(s, n = 120) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }
function normalizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.map((t) => String(t || '').trim().toLowerCase()).filter((t) => t && t.length <= 40))].slice(0, 20);
}
function queryTokens(query) {
  return [...new Set(String(query || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2))];
}
function hayWords(note) {
  return ((note.title || '') + ' ' + (note.tags || []).join(' ') + ' ' + (note.content || '')).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
function tokenMatchesWords(words, token) {
  // Word-start matching: 'mem' matches 'memory', but 'ai' does not match 'said'.
  return words.some((w) => w === token || w.startsWith(token));
}
function matchScore(note, query) {
  if (!String(query || '').trim()) return 0;
  const toks = queryTokens(query);
  if (!toks.length) return -1; // non-empty query with no usable tokens matches nothing
  const words = hayWords(note);
  let score = 0;
  for (const t of toks) if (tokenMatchesWords(words, t)) score++;
  return score;
}
function matches(note, query) {
  if (!String(query || '').trim()) return true;
  return matchScore(note, query) > 0;
}

function normalizeProject(value) {
  if (value == null) return null;
  let s = String(value).trim().replace(/\\/g, '/');
  if (!s) return null;
  if (s.includes('/')) s = s.split('/').filter(Boolean).pop() || '';
  s = s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || null;
}

// Distinguish "no filter" from "invalid filter" (junk like '!!!' normalizes to
// null, which must not silently widen the scope to every project).
function parseProjectFilter(value) {
  if (value == null) return { present: false, valid: true, value: null };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { present: true, valid: false, value: null }; // NaN/Infinity are junk filters, not projects
    value = String(value);
  } else if (typeof value !== 'string') return { present: true, valid: false, value: null };
  const raw = String(value);
  if (!raw.trim() || raw.trim().toLowerCase() === 'all') return { present: false, valid: true, value: null };
  const v = normalizeProject(raw);
  return v ? { present: true, valid: true, value: v } : { present: true, valid: false, value: null };
}

function summary(note) {
  return {
    id: note.id,
    title: note.title,
    tags: note.tags || [],
    project: normalizeProject(note.project),
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    snippet: snippet(note.content, 160),
  };
}

function listNotes() { return load(); }
function listNoteSummaries() {
  return load()
    .sort((x, y) => String(y.updatedAt).localeCompare(String(x.updatedAt)))
    .map(summary);
}

/** Save/create a memory note (throws Error with a user-facing message on invalid input). */
function saveNote(a = {}) {
  const content = String(a.content == null ? '' : a.content);
  if (!content.trim()) throw new Error('content required');
  if (content.length > 200000) throw new Error('content too large (max 200000 chars)');
  const notes = load();
  const now = new Date().toISOString();
  let note = null;
  if (a.id) {
    note = notes.find((n) => n.id === String(a.id));
    if (!note) throw new Error('memory not found: ' + a.id);
  }
  if (note) {
    note.title = a.title != null ? String(a.title).slice(0, 200) : note.title;
    note.content = content;
    if (a.tags !== undefined) note.tags = normalizeTags(a.tags);
    if (a.project !== undefined) note.project = normalizeProject(a.project);
    note.updatedAt = now;
  } else {
    if (notes.length >= 2000) throw new Error('memory store full (max 2000 notes)');
    note = {
      id: 'mem_' + crypto.randomBytes(6).toString('hex'),
      title: a.title != null ? String(a.title).slice(0, 200) : snippet(content, 60),
      content,
      tags: normalizeTags(a.tags),
      project: normalizeProject(a.project),
      createdAt: now,
      updatedAt: now,
    };
    notes.push(note);
  }
  save(notes);
  return note;
}

function deleteNote(id) {
  const notes = load();
  const idx = notes.findIndex((n) => n.id === String(id || ''));
  if (idx < 0) return null;
  const [removed] = notes.splice(idx, 1);
  save(notes);
  return removed;
}

/* ---------- Project memories (.marina/memory/*.md, project-memory workflow) ---------- */

function projectMemoryDir(projectDir) {
  return path.join(path.resolve(projectDir || process.cwd()), '.marina', 'memory');
}

function sanitizeProjectMemoryName(name) {
  let s = String(name == null ? '' : name).replace(/\\/g, '/').trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1).trim();
  if (!s) throw new Error('memory name is required');
  if (s.startsWith('/') || /^[A-Za-z]:/.test(s)) throw new Error('invalid memory name: ' + name);
  if (!s.toLowerCase().endsWith('.md')) s += '.md';
  const parts = s.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..' || !/^[A-Za-z0-9._-]+$/.test(part)) throw new Error('invalid memory name: ' + name);
  }
  return parts.join('/');
}

function realTarget(absTarget, depth) {
  // Real path of the target via an lstat walk: broken symlinks count as existing
  // components (existsSync would miss them and let writes escape through them).
  const d = depth || 0;
  let cur = absTarget;
  const suffix = [];
  for (;;) {
    let lst = null;
    try { lst = fs.lstatSync(cur); } catch (e) {
      if (e && e.code === 'ENOENT') lst = null;
      else if (e && e.code === 'ENOTDIR') throw new Error('invalid memory name: (.marina/memory is not a directory — escapes project memory directory)');
      else throw new Error('invalid memory name: escapes project memory directory');
    }
    if (lst) {
      if (lst.isSymbolicLink()) {
        if (d > 10) throw new Error('invalid memory name: escapes project memory directory');
        let link;
        try { link = fs.readlinkSync(cur); } catch (_) { throw new Error('invalid memory name: escapes project memory directory'); }
        // Resolve relative links against the REAL parent directory: the lexical
        // parent may itself contain symlinks at different depths (depth-trick).
        const parentReal = realTarget(path.dirname(cur), d + 1);
        const realLink = realTarget(path.resolve(parentReal, link), d + 1);
        return suffix.length ? path.join(realLink, ...suffix) : realLink;
      }
      let realCur;
      try { realCur = fs.realpathSync(cur); } catch (_) { throw new Error('invalid memory name: escapes project memory directory'); }
      return suffix.length ? path.join(realCur, ...suffix) : realCur;
    }
    suffix.unshift(path.basename(cur));
    const parent = path.dirname(cur);
    if (parent === cur) return absTarget;
    cur = parent;
  }
}

function memoryNormCmp(p) {
  return (process.platform === 'win32' || process.platform === 'darwin') ? String(p).toLowerCase() : String(p);
}

// Boundary anchor for the memory dir: the '.marina' segment may be symlinked
// only to somewhere INSIDE the real project root; the final 'memory' segment
// stays lexical (a symlinked memory dir must not redefine the boundary either).
// Throws the escapes error when the boundary itself escapes.
function projectMemoryDirReal(projectDir, dir, nameForError) {
  const normCmp = memoryNormCmp;
  const rootReal = realTarget(path.resolve(projectDir || process.cwd()));
  const marinaReal = realTarget(path.dirname(dir));
  const rootPrefix = normCmp(rootReal).replace(/[\\/]+$/, '') + path.sep;
  if (normCmp(marinaReal) !== normCmp(path.join(rootReal, '.marina'))
    && normCmp(marinaReal) !== normCmp(rootReal)
    && !normCmp(marinaReal).startsWith(rootPrefix)) {
    throw new Error('invalid memory name: ' + (nameForError || '') + ' (escapes project memory directory)');
  }
  return path.join(marinaReal, path.basename(dir));
}

function resolveProjectMemory(projectDir, name) {
  const dir = projectMemoryDir(projectDir);
  const rel = sanitizeProjectMemoryName(name);
  const abs = path.resolve(dir, rel);
  if (abs !== dir && !abs.startsWith(dir + path.sep)) throw new Error('invalid memory name: ' + name);
  // Lexical containment is not enough: a symlinked .marina/memory dir or file
  // must not escape the project memory directory either.
  try {
    const normCmp = memoryNormCmp;
    const dirReal = projectMemoryDirReal(projectDir, dir, name);
    const targetReal = realTarget(abs);
    if (normCmp(targetReal) !== normCmp(dirReal) && !normCmp(targetReal).startsWith(normCmp(dirReal) + path.sep)) throw new Error('invalid memory name: ' + name + ' (escapes project memory directory)');
    // Hardlinked memory files share an inode with the outside file: refuse them
    // like the context-export hardlink guard (fail-closed, consistent policy).
    // statSync follows a final symlink so an alias to a hardlinked file is refused too.
    let lst = null;
    try { lst = fs.statSync(abs); } catch (_) { lst = null; }
    if (lst && lst.isFile() && lst.nlink > 1) throw new Error('invalid memory name: ' + name + ' (hardlinked file refused — escapes project memory directory)');
  } catch (e) {
    if (e && e.message && e.message.includes('escapes project memory')) throw e;
    // Unresolvable paths (missing parents on a fresh write) fall back to lexical check.
  }
  return { dir, rel, abs, name: rel.replace(/\.md$/i, '') };
}

function projectMemoryTitle(content, fallback) {
  const m = /^#\s+(.+)$/m.exec(String(content || ''));
  return m ? m[1].trim().slice(0, 120) : fallback;
}

function listProjectMemories(projectDir) {
  const dir = projectMemoryDir(projectDir);
  const out = [];
  if (!fs.existsSync(dir)) return { dir, entries: out };
  // Listing must honor the same containment boundary as read/write/delete:
  // an escaping .marina/memory symlink yields an empty listing, never
  // outside titles/snippets.
  try {
    const normCmp = memoryNormCmp;
    const dirReal = projectMemoryDirReal(projectDir, dir, '');
    const realDir = realTarget(dir);
    if (normCmp(realDir) !== normCmp(dirReal) && !normCmp(realDir).startsWith(normCmp(dirReal) + path.sep)) return { dir, entries: out };
  } catch (_) { return { dir, entries: out }; }
  const walk = (current, depth) => {
    if (depth > 4 || out.length >= 500) return;
    let items;
    try { items = fs.readdirSync(current, { withFileTypes: true }); } catch (_) { return; }
    for (const item of items) {
      const full = path.join(current, item.name);
      if (item.isDirectory()) walk(full, depth + 1);
      else if (item.isFile() && item.name.toLowerCase().endsWith('.md')) {
        let st; try { st = fs.lstatSync(full); } catch (_) { continue; }
        if (st.nlink > 1) continue; // hardlinked file: same fail-closed policy as read/write
        const rel = path.relative(dir, full).split(path.sep).join('/');
        let title = rel.replace(/\.md$/i, '');
        let tags = [];
        let preview = '';
        try {
          const fd = fs.openSync(full, 'r');
          let head = '';
          try {
            const buf = Buffer.alloc(Math.min(st.size, 8000));
            fs.readSync(fd, buf, 0, buf.length, 0);
            head = buf.toString('utf8');
          } finally { fs.closeSync(fd); }
          title = projectMemoryTitle(head, title);
          const tagMatch = /^Tags:\s*(.+)$/m.exec(head);
          if (tagMatch) tags = tagMatch[1].split(',').map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 20);
          const bodyLines = head.split(/\r?\n/).filter((l) => {
            const t = l.trim();
            return t && !t.startsWith('#') && !/^Tags:/i.test(t);
          });
          preview = snippet(bodyLines.join(' '), 160);
        } catch (_) { /* ignore */ }
        out.push({ name: rel.replace(/\.md$/i, ''), title, tags, snippet: preview, bytes: st.size, updatedAt: st.mtime.toISOString() });
      }
    }
  };
  walk(dir, 0);
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return { dir, entries: out };
}

function readProjectMemory(projectDir, name) {
  const { abs, rel } = resolveProjectMemory(projectDir, name);
  if (!fs.existsSync(abs)) throw new Error('project memory not found: ' + rel.replace(/\.md$/i, ''));
  let st;
  try { st = fs.statSync(abs); } catch (_) { throw new Error('project memory not found: ' + rel.replace(/\.md$/i, '')); }
  if (st.size > 200000) throw new Error('project memory too large (max 200000 chars)');
  const content = fs.readFileSync(abs, 'utf8');
  if (content.length > 200000) throw new Error('project memory too large (max 200000 chars)');
  return { name: rel.replace(/\.md$/i, ''), path: rel, content };
}

function writeProjectMemory(projectDir, name, content) {
  const body = String(content == null ? '' : content);
  if (!body.trim()) throw new Error('content required');
  if (body.length > 200000) throw new Error('content too large (max 200000 chars)');
  if (!fs.existsSync(path.resolve(projectDir || process.cwd()))) throw new Error('project directory not found: ' + path.resolve(projectDir || process.cwd()));
  const { abs, rel } = resolveProjectMemory(projectDir, name);
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true });
  } catch (e) {
    if (e && (e.code === 'ENOTDIR' || e.code === 'EEXIST')) throw new Error('invalid memory name: ' + name + ' (.marina/memory is not a directory)');
    throw e;
  }
  try {
    writeFileAtomicSync(abs, body, { encoding: 'utf8' });
  } catch (e) {
    if (e && (e.code === 'ENOTDIR' || e.code === 'EEXIST')) throw new Error('invalid memory name: ' + name + ' (.marina/memory is not a directory)');
    if (e && (e.code === 'EPERM' || e.code === 'EISDIR')) throw new Error('invalid memory name: ' + name + ' (target is a directory or cannot be replaced)');
    throw e;
  }
  let updatedAt = new Date().toISOString();
  try { updatedAt = fs.statSync(abs).mtime.toISOString(); } catch (_) { /* ignore */ }
  return { name: rel.replace(/\.md$/i, ''), path: rel, bytes: Buffer.byteLength(body, 'utf8'), updatedAt };
}

function deleteProjectMemory(projectDir, name) {
  const { abs, rel } = resolveProjectMemory(projectDir, name);
  if (!fs.existsSync(abs)) return null;
  fs.unlinkSync(abs);
  return { name: rel.replace(/\.md$/i, ''), path: rel };
}

function createMemoryAdapter(cfg, ctx) {
  const tools = [
    {
      name: 'memory_save', description: 'Save/update a persistent memory note (id optional to overwrite). Set project to scope the note to one project (blank = all projects/universal).',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, project: { type: 'string', description: 'Optional project name this note belongs to (blank = all projects).' } }, required: ['content'] },
      handler: async (a) => {
        try {
          const note = saveNote(a);
          return text(JSON.stringify({ id: note.id, title: note.title, tags: note.tags, project: note.project || null, updatedAt: note.updatedAt }));
        } catch (e) { return errResult(e.message); }
      },
    },
    {
      name: 'memory_list', description: 'List/search memory notes (summaries). Filter project=delivery_app returns universal notes plus that project notes only.',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, tag: { type: 'string' }, project: { type: 'string', description: 'Optional project filter: notes for this project plus universal (blank project) notes. Use "all" for unfiltered.' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const limit = Math.min(Math.max(Number(a.limit) || 50, 1), 500);
        const tag = a.tag ? String(a.tag).trim().toLowerCase() : '';
        const pf = parseProjectFilter(a.project);
        if (pf.present && !pf.valid) return text('[]'); // invalid filter matches nothing (never widens scope)
        const wantProject = pf.present ? pf.value : null;
        const list = load()
          .filter((n) => matches(n, a.query) && (!tag || (n.tags || []).includes(tag)) && (!wantProject || !normalizeProject(n.project) || normalizeProject(n.project) === wantProject))
          .sort((x, y) => String(y.updatedAt).localeCompare(String(x.updatedAt)))
          .slice(0, limit)
          .map((n) => ({ id: n.id, title: n.title, tags: n.tags || [], project: normalizeProject(n.project), updatedAt: n.updatedAt, snippet: snippet(n.content, 160) }));
        return text(JSON.stringify(list, null, 2));
      },
    },
    {
      name: 'memory_get', description: 'Get a memory note by id.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      handler: async (a) => {
        const notes = load();
        const note = notes.find((n) => n.id === String(a.id || ''));
        if (note) return text(JSON.stringify(note, null, 2));
        const ids = notes.slice(0, 10).map((n) => n.id);
        return errResult('memory not found: ' + a.id + (ids.length ? ' (available ids: ' + ids.join(', ') + ')' : ' (no memories saved yet; use memory_save to add one)'));
      },
    },
    {
      name: 'memory_stats', description: 'Summarize the memory store (note count, chars/bytes, tag counts, oldest/newest, largest notes).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const notes = load();
        let totalChars = 0;
        const tagCounts = {};
        let oldest = null; let newest = null;
        const bySize = [];
        for (const n of notes) {
          const chars = String(n.title || '').length + String(n.content || '').length;
          totalChars += chars;
          bySize.push({ id: n.id, title: n.title || '', chars });
          for (const t of n.tags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
          if (n.createdAt && (!oldest || String(n.createdAt) < String(oldest))) oldest = n.createdAt;
          if (n.updatedAt && (!newest || String(n.updatedAt) > String(newest))) newest = n.updatedAt;
        }
        bySize.sort((x, y) => y.chars - x.chars);
        return text(JSON.stringify({
          ok: true, count: notes.length, totalChars,
          totalBytes: Buffer.byteLength(JSON.stringify(notes), 'utf8'),
          tags: tagCounts, untagged: notes.filter((n) => !(n.tags || []).length).length,
          oldestCreatedAt: oldest, newestUpdatedAt: newest, largest: bySize.slice(0, 5),
        }, null, 2));
      },
    },
    {
      name: 'memory_export', description: 'Export matching memory notes as JSON or Markdown (read-only, bounded). Optional project filter: notes for this project plus universal notes.',
      inputSchema: { type: 'object', properties: { format: { type: 'string', enum: ['json', 'markdown'] }, query: { type: 'string' }, tag: { type: 'string' }, project: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const pf = parseProjectFilter(a && a.project);
        const notes = (pf.present && !pf.valid ? [] : load()).filter((n) => matches(n, a && a.query) && (!(a && a.tag) || (n.tags || []).includes(String(a.tag).toLowerCase())) && (!pf.present || !normalizeProject(n.project) || normalizeProject(n.project) === pf.value))
          .sort((x, y) => String(x.createdAt).localeCompare(String(y.createdAt)));
        const limit = Math.min(Math.max(Number(a && a.limit) || 100, 1), 500);
        const sliced = notes.slice(0, limit);
        const format = (a && a.format) || 'json';
        const body = format === 'markdown'
          ? sliced.map((n) => '## ' + (n.title || n.id) + '\n' + (n.project ? 'Project: ' + n.project + '\n' : '') + ((n.tags || []).length ? 'Tags: ' + n.tags.join(', ') + '\n' : '') + '\n' + String(n.content || '')).join('\n\n---\n\n')
          : JSON.stringify({ ok: true, format: 'json', count: sliced.length, total: notes.length, truncated: notes.length > limit, exportedAt: new Date().toISOString(), notes: sliced }, null, 2);
        return text(body);
      },
    },
    {
      name: 'memory_delete', description: 'Delete a memory note by id.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      handler: async (a) => {
        const removed = deleteNote(a.id);
        return removed ? text('deleted ' + removed.id) : errResult('memory not found: ' + a.id);
      },
    },
    {
      name: 'project_list', description: 'List this project memories (.marina/memory/*.md files that travel with the project).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const dirOf = (ctx && ctx.marina && ctx.marina.projectDir) || (ctx && ctx.projectDir) || process.cwd();
        const { dir, entries } = listProjectMemories(dirOf);
        return text(JSON.stringify({ ok: true, dir: path.relative(path.resolve(dirOf), dir).split(path.sep).join('/'), count: entries.length, memories: entries }, null, 2));
      },
    },
    {
      name: 'project_read', description: 'Read one project memory file by name (without .md extension).',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      handler: async (a) => {
        const dirOf = (ctx && ctx.marina && ctx.marina.projectDir) || (ctx && ctx.projectDir) || process.cwd();
        try { return text(JSON.stringify(readProjectMemory(dirOf, a && a.name), null, 2)); }
        catch (e) { return errResult(e.message); }
      },
    },
    {
      name: 'project_write', description: 'Write/update a project memory file (.marina/memory/<name>.md) so future chats remember it.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, content: { type: 'string' } }, required: ['name', 'content'] },
      handler: async (a) => {
        const dirOf = (ctx && ctx.marina && ctx.marina.projectDir) || (ctx && ctx.projectDir) || process.cwd();
        try { return text(JSON.stringify(writeProjectMemory(dirOf, a && a.name, a && a.content), null, 2)); }
        catch (e) { return errResult(e.message); }
      },
    },
    {
      name: 'project_delete', description: 'Delete a project memory file by name.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      handler: async (a) => {
        const dirOf = (ctx && ctx.marina && ctx.marina.projectDir) || (ctx && ctx.projectDir) || process.cwd();
        try {
          const removed = deleteProjectMemory(dirOf, a && a.name);
          return removed ? text(JSON.stringify({ ok: true, deleted: removed.name })) : errResult('project memory not found: ' + (a && a.name));
        } catch (e) { return errResult(e.message); }
      },
    },
  ];
  // Original-compatible memory tool names (write/read/list/delete/edit/rename memory).
  const saveBase = tools.find((t) => t.name === 'memory_save');
  const getBase = tools.find((t) => t.name === 'memory_get');
  const listBase = tools.find((t) => t.name === 'memory_list');
  const delBase = tools.find((t) => t.name === 'memory_delete');
  tools.push(
    { name: 'write_memory', description: 'Save a persistent memory note (compatibility name for memory_save).', inputSchema: { type: 'object', properties: { title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['content'], additionalProperties: true }, handler: saveBase.handler },
    { name: 'read_memory', description: 'Read a persistent memory note by id (compatibility name for memory_get).', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: true }, handler: getBase.handler },
    { name: 'list_memories', description: 'List/search memory notes (compatibility name for memory_list).', inputSchema: { type: 'object', properties: { query: { type: 'string' }, tag: { type: 'string' }, project: { type: 'string' }, limit: { type: 'number' } }, additionalProperties: true }, handler: listBase.handler },
    { name: 'delete_memory', description: 'Delete a memory note by id (compatibility name for memory_delete).', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: true }, handler: delBase.handler },
    { name: 'edit_memory', description: 'Edit a memory note by id (compatibility name for memory_save with id).', inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['id', 'content'], additionalProperties: true }, handler: saveBase.handler },
    {
      name: 'rename_memory', description: 'Rename/retitle a memory note by id or current title.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, old_title: { type: 'string' }, title: { type: 'string' }, new_title: { type: 'string' } }, additionalProperties: true },
      handler: async (a) => {
        const notes = load();
        const newTitle = String((a && (a.new_title != null ? a.new_title : a.title)) || '').trim();
        if (!newTitle) return errResult('new title is required');
        const id = a && a.id ? String(a.id) : '';
        const oldRaw = a && a.old_title != null ? String(a.old_title).trim() : '';
        if (!id && !oldRaw) return errResult('id or old_title is required');
        const oldTitle = oldRaw.toLowerCase();
        const note = id ? notes.find((n) => n.id === id) : notes.find((n) => String(n.title || '').toLowerCase() === oldTitle);
        if (!note) return errResult('memory not found: ' + (id || oldRaw));
        note.title = newTitle.slice(0, 200);
        note.updatedAt = new Date().toISOString();
        save(notes);
        return text(JSON.stringify({ id: note.id, title: note.title, updatedAt: note.updatedAt }));
      },
    },
  );

  function projectDirOf() {
    return (ctx && ctx.marina && ctx.marina.projectDir) || (ctx && ctx.projectDir) || process.cwd();
  }
  function resources() {
    const global = load().map((n) => ({
      uri: 'memory://' + n.id,
      name: n.title || n.id,
      description: snippet(n.content, 100),
      mimeType: 'text/markdown',
    }));
    const project = listProjectMemories(projectDirOf()).entries.map((m) => ({
      uri: 'memory://project/' + encodeURIComponent(m.name),
      name: 'Project memory: ' + m.title,
      description: 'Project memory file .marina/memory/' + m.name + '.md',
      mimeType: 'text/markdown',
    }));
    return [...project, ...global];
  }
  function readResource(uri) {
    const raw = String(uri || '').replace(/^memory:\/\//, '');
    if (raw.startsWith('project/')) {
      try {
        const got = readProjectMemory(projectDirOf(), decodeURIComponent(raw.slice('project/'.length)));
        return { contents: [{ uri: 'memory://project/' + encodeURIComponent(got.name), mimeType: 'text/markdown', text: got.content }] };
      } catch (_) { return null; }
    }
    const note = load().find((n) => n.id === raw);
    if (!note) return null;
    return { contents: [{ uri: 'memory://' + note.id, mimeType: 'text/markdown', text: note.content }] };
  }
  function prompts() {
    return [{ name: 'recall', description: 'Recall relevant Marina memory notes for a query as context.', arguments: [{ name: 'query', description: 'What to recall (empty lists recent notes)', required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'recall') return null;
    const query = args && args.query != null ? String(args.query) : '';
    const pf = parseProjectFilter(args && args.project);
    const filterInvalid = pf.present && !pf.valid;
    const currentProject = pf.present ? (pf.valid ? pf.value : null) : normalizeProject(path.basename(projectDirOf()));
    const hasQuery = !!query.trim();
    const zeroTokenQuery = hasQuery && queryTokens(query).length === 0; // no-match everywhere (mirrors memory_list)
    // Relevance first: matching notes ranked by token coverage, then recency.
    // Non-matching universal notes only fill remaining slots, so recent universal
    // notes can never crowd out a precise project match. Other projects' notes
    // never leak into recall (no query-mention bypass).
    const matching = [];
    const universalFill = [];
    // An invalid explicit filter matches nothing at all (mirrors memory_list:
    // never widen scope to universal notes on junk input).
    if (!filterInvalid) {
      for (const n of load()) {
        const proj = normalizeProject(n.project);
        if (proj && proj !== currentProject) continue;
        const score = hasQuery ? matchScore(n, query) : 0;
        if (hasQuery && score <= 0) {
          if (!proj && !zeroTokenQuery) universalFill.push(n);
          continue;
        }
        matching.push({ n, score });
      }
    }
    const byRecency = (x, y) => String(y.updatedAt || '').localeCompare(String(x.updatedAt || ''));
    matching.sort((a, b) => (b.score - a.score) || byRecency(a.n, b.n));
    universalFill.sort(byRecency);
    const notes = matching.slice(0, 10).map((x) => x.n);
    for (const n of universalFill) {
      if (notes.length >= 10) break;
      notes.push(n);
    }
    let notesBody = notes.length
      ? notes.map((n) => '## ' + (n.title || n.id) + ' (' + n.id + ')\n' + String(n.content || '').slice(0, 20000) + (String(n.content || '').length > 20000 ? '\n…[truncated]' : '')).join('\n\n')
      : 'No matching Marina memory notes found.';
    if (notesBody.length > 120000) notesBody = notesBody.slice(0, 120000) + '\n…[truncated]';
    // Project file memories belong to the current project only: skip the section
    // for an invalid filter or an explicit filter naming a different project.
    const includeProjectMemories = !filterInvalid && (!pf.present || pf.value === normalizeProject(path.basename(projectDirOf())));
    const pm = includeProjectMemories ? listProjectMemories(projectDirOf()) : { entries: [] };
    const toks = queryTokens(query);
    const globalContentKeys = new Set(notes.map((n) => String(n.content || '').trim().replace(/\s+/g, ' ').toLowerCase()));
    const projectParts = [];
    for (const m of pm.entries) {
      if (projectParts.length >= 5) break;
      try {
        const got = readProjectMemory(projectDirOf(), m.name);
        if (hasQuery && !toks.length) continue;
        const words = (got.name + ' ' + m.title + ' ' + got.content).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
        if (toks.length && !toks.some((t) => tokenMatchesWords(words, t))) continue;
        const key = String(got.content || '').trim().replace(/\s+/g, ' ').toLowerCase();
        if (globalContentKeys.has(key)) continue; // same note already recalled from the global store
        projectParts.push('## Project memory: ' + got.name + '\n' + got.content.slice(0, 20000) + (got.content.length > 20000 ? '\n…[truncated]' : ''));
      } catch (_) { /* ignore */ }
    }
    const projectBody = projectParts.length ? projectParts.join('\n\n') : 'No matching project memories (.marina/memory) found.';
    let body = notesBody + '\n\n---\n\n' + projectBody;
    if (body.length > 220000) body = body.slice(0, 220000) + '\n…[truncated]';
    const truncatedAny = body.includes('…[truncated]');
    return { description: truncatedAny ? 'Recalled memory notes and project memories (truncated to fit)' : 'Recalled ' + notes.length + ' memory note(s) and ' + projectParts.length + ' project memories', messages: [{ role: 'user', content: { type: 'text', text: 'Use these Marina memory notes as context:\n\n' + body } }] };
  }

  return { id: 'memory', tools, resources, readResource, prompts, getPrompt };
}

module.exports = { createMemoryAdapter, storePath, listNotes, listNoteSummaries, saveNote, deleteNote, normalizeProject, parseProjectFilter, projectMemoryDir, listProjectMemories, readProjectMemory, writeProjectMemory, deleteProjectMemory, sanitizeProjectMemoryName };
