'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathKey, isUnder, insideAnyRoot, checkWritableTarget, checkReadableTarget, safeWriteText, createRegexMatcher } = require('./safeFs');

function text(s) { return { content: [{ type: 'text', text: String(s) }] }; }
function errResult(s) { return { content: [{ type: 'text', text: String(s) }], isError: true }; }
/** Collapse control characters/newlines in a prompt argument so it cannot inject new instructions/lines. */
function promptArg(v, max = 300) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function makeRoots(cfg, fallback) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [fallback];
  return raw.map((r) => path.resolve(String(r))).filter(Boolean);
}


/** LCS line diff producing unified-diff hunks (bounded n*m product). */
function unifiedLineDiff(aLines, bLines, context = 3) {
  const n = aLines.length, m = bLines.length;
  if (n * m > 4000000) throw new Error('files too large for line diff (product limit exceeded)');
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (aLines[i] === bLines[j]) { ops.push({ t: ' ', l: aLines[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', l: aLines[i] }); i++; }
    else { ops.push({ t: '+', l: bLines[j] }); j++; }
  }
  while (i < n) ops.push({ t: '-', l: aLines[i++] });
  while (j < m) ops.push({ t: '+', l: bLines[j++] });
  const groups = [];
  const c = Math.min(Math.max(Number(context) || 0, 0), 10);
  for (let k = 0; k < ops.length; k++) {
    if (ops[k].t === ' ') continue;
    const start = Math.max(0, k - c);
    let end = k;
    while (end + 1 < ops.length && (ops[end + 1].t !== ' ' || (end + 1 - k) <= c * 2)) end++;
    // Extend trailing context up to c lines after the last change in this group.
    let lastChange = k;
    for (let x = k; x <= end; x++) if (ops[x].t !== ' ') lastChange = x;
    end = Math.min(ops.length - 1, lastChange + c);
    if (groups.length && start <= groups[groups.length - 1].end + 1) {
      groups[groups.length - 1].end = Math.max(groups[groups.length - 1].end, end);
    } else groups.push({ start, end });
    k = end;
  }
  const oldAt = [], newAt = [], oldBefore = [], newBefore = [];
  let ol = 1, nl = 1;
  for (const o of ops) {
    oldBefore.push(ol); newBefore.push(nl);
    if (o.t !== '+') { oldAt.push(ol); ol++; } else oldAt.push(null);
    if (o.t !== '-') { newAt.push(nl); nl++; } else newAt.push(null);
  }
  const hunks = groups.map((g) => {
    const slice = ops.slice(g.start, g.end + 1);
    let oldStart = null, newStart = null, oldCount = 0, newCount = 0;
    for (let k = g.start; k <= g.end; k++) {
      if (oldAt[k] !== null) { if (oldStart === null) oldStart = oldAt[k]; oldCount++; }
      if (newAt[k] !== null) { if (newStart === null) newStart = newAt[k]; newCount++; }
    }
    const oldHeaderStart = oldStart == null ? Math.max(0, oldBefore[g.start] - 1) : oldStart;
    const newHeaderStart = newStart == null ? Math.max(0, newBefore[g.start] - 1) : newStart;
    return {
      header: '@@ -' + oldHeaderStart + ',' + oldCount + ' +' + newHeaderStart + ',' + newCount + ' @@',
      lines: slice.map((o) => o.t + o.l),
    };
  });
  return { hunks, added: ops.filter((o) => o.t === '+').length, removed: ops.filter((o) => o.t === '-').length };
}

function stripPatchPath(raw, strip) {
  let p = String(raw || '').trim().split(/\t/)[0];
  if (!p || p === '/dev/null') return '/dev/null';
  p = p.replace(/\\/g, '/').replace(/^\.?\//, '');
  const n = Math.min(Math.max(Number(strip) || 0, 0), 10);
  if (n) { const parts = p.split('/'); p = parts.slice(n).join('/'); }
  return p;
}
function parseUnifiedPatch(patch, strip) {
  const lines = String(patch || '').replace(/\r\n/g, '\n').split('\n');
  const autoStrip = strip == null ? (lines.some((l) => /^--- [ab]\//.test(l) || /^\+\+\+ [ab]\//.test(l)) ? 1 : 0) : Math.min(Math.max(Number(strip) || 0, 0), 10);
  const files = [];
  let cur = null, hunk = null, seenOld = 0, seenNew = 0;
  for (const ln of lines) {
    const hunkOpen = !!hunk && (seenOld < hunk.oldCount || seenNew < hunk.newCount);
    if (!hunkOpen && ln.startsWith('--- ')) {
      if (cur) files.push(cur);
      const op = stripPatchPath(ln.slice(4), autoStrip);
      cur = { path: op, oldPath: op, hunks: [], isNew: op === '/dev/null' };
      hunk = null; seenOld = 0; seenNew = 0;
      continue;
    }
    if (!hunkOpen && ln.startsWith('+++ ')) {
      const np = stripPatchPath(ln.slice(4), autoStrip);
      if (cur) cur.path = np;
      continue;
    }
    if (!cur) continue;
    const hm = ln.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hm && !hunkOpen) {
      hunk = { oldStart: Number(hm[1]), oldCount: hm[2] == null ? 1 : Number(hm[2]), newStart: Number(hm[3]), newCount: hm[4] == null ? 1 : Number(hm[4]), lines: [] };
      cur.hunks.push(hunk); seenOld = 0; seenNew = 0;
      continue;
    }
    if (!hunk || ln.startsWith('\\')) continue;
    if (seenOld >= hunk.oldCount && seenNew >= hunk.newCount) continue;
    if (ln.startsWith(' ')) { hunk.lines.push(ln); seenOld++; seenNew++; }
    else if (ln.startsWith('-')) { hunk.lines.push(ln); seenOld++; }
    else if (ln.startsWith('+')) { hunk.lines.push(ln); seenNew++; }
    else if (ln === '') { hunk.lines.push(' '); seenOld++; seenNew++; }
  }
  if (cur) files.push(cur);
  return files.filter((f) => f.path && f.path !== '/dev/null');
}
function applyHunks(content, hunks) {
  const trailingNewline = content.endsWith('\n');
  const lines = content === '' ? [] : content.replace(/\r\n/g, '\n').slice(0, trailingNewline ? -1 : undefined).split('\n');
  let offset = 0;
  for (const h of hunks) {
    const start = h.oldCount === 0 ? (h.oldStart + offset) : (h.oldStart - 1 + offset);
    if (start < 0 || start > lines.length) throw new Error('hunk start ' + (start + 1) + ' out of range (file has ' + lines.length + ' lines)');
    let oldIdx = start; const out = [];
    for (const l of h.lines) {
      if (l.startsWith(' ')) {
        if (lines[oldIdx] !== l.slice(1)) throw new Error('context mismatch near line ' + (oldIdx + 1) + ': expected ' + JSON.stringify(l.slice(1).slice(0, 80)) + ', found ' + JSON.stringify(String(lines[oldIdx]).slice(0, 80)));
        out.push(l.slice(1)); oldIdx++;
      } else if (l.startsWith('-')) {
        if (lines[oldIdx] !== l.slice(1)) throw new Error('deletion mismatch near line ' + (oldIdx + 1));
        oldIdx++;
      } else if (l.startsWith('+')) out.push(l.slice(1));
    }
    if (oldIdx - start !== h.oldCount) throw new Error('hunk old line count mismatch at ' + h.oldStart);
    lines.splice(start, oldIdx - start, ...out);
    offset += out.length - (oldIdx - start);
  }
  return lines.join('\n') + (trailingNewline ? '\n' : '');
}
function walkDirFiles(base, skip, maxFiles) {
  const out = [];
  (function visit(dir) {
    if (out.length >= maxFiles) return;
    let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of ents) {
      if (out.length >= maxFiles) break;
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) visit(p);
      else if (e.isFile()) {
        try { const st = fs.lstatSync(p); if (st.isSymbolicLink() || st.nlink > 1) continue; } catch (_) { continue; }
        out.push(p);
      }
    }
  })(base);
  return out;
}
function sha256File(p) {
  try { return require('node:crypto').createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
  catch (e) { return 'ERROR:' + e.message; }
}

function createFilesystemAdapter(cfg, ctx) {
  const roots = makeRoots(cfg, ctx.projectDir || process.cwd());
  const maxRead = Math.min(Number(cfg && cfg.maxReadBytes) || 200000, 2000000);
  const tools = [
    {
      name: 'read_file', description: 'Read a UTF-8 text file inside allowed roots.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxBytes: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const rawPath = String(a.path || '');
        if (!rawPath.trim()) return errResult('path is required: pass a file path inside the project, e.g. {"path":"lib/main.dart"} or {"path":"README.md"}. An empty path means the project folder, which is not a file.');
        const p = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(roots[0] || process.cwd(), rawPath);
        const guard = checkReadableTarget(p, roots);
        if (guard) return errResult(guard);
        let st; try { st = fs.statSync(p); } catch (e) { return errResult('cannot read file: ' + (e && e.message ? e.message : String(e))); }
        if (!st.isFile()) return errResult('not a file: ' + p + (st.isDirectory() ? ' (this is a folder — use list_dir to browse folders, or pass a file path)' : ''));
        const rawLim = Number(a && a.maxBytes);
        const lim = Number.isFinite(rawLim) && a && a.maxBytes != null ? Math.min(Math.max(0, rawLim), maxRead) : maxRead;
        const fd = fs.openSync(p, 'r');
        try {
          const buf = Buffer.alloc(Math.min(lim, st.size));
          const n = fs.readSync(fd, buf, 0, buf.length, 0);
          const truncated = st.size > n;
          return text(buf.slice(0, n).toString('utf8') + (truncated ? '\n...[truncated ' + (st.size - n) + ' bytes]' : ''));
        } catch (e) { return errResult('cannot read file: ' + (e && e.message ? e.message : String(e))); }
        finally { try { fs.closeSync(fd); } catch (_) { /* ignore */ } }
      },
    },
    {
      name: 'write_file', description: 'Write (create/overwrite) a UTF-8 text file inside allowed roots.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      handler: async (a) => {
        const rawPath = String(a.path || '');
        if (!rawPath.trim()) return errResult('path is required: pass a file path inside the project, e.g. {"path":"marina-example.txt","content":"Hello"}. An empty path means the project folder, which is not a file.');
        const p = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(roots[0] || process.cwd(), rawPath);
        try { safeWriteText(p, String(a.content == null ? '' : a.content), roots); }
        catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        return text('wrote ' + Buffer.byteLength(String(a.content || ''), 'utf8') + ' bytes to ' + p);
      },
    },
    {
      name: 'list_dir', description: 'List a directory inside allowed roots (non-recursive by default).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, recursive: { type: 'boolean' }, maxEntries: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const p = path.resolve(String(a.path || ''));
        if (!insideAnyRoot(p, roots)) return errResult('path outside allowed roots: ' + p);
        let rootStat;
        try { rootStat = fs.statSync(p); } catch (_) { return errResult('path not found: ' + p); }
        if (!rootStat.isDirectory()) return errResult('not a directory: ' + p);
        const max = Math.min(Number(a.maxEntries) || 500, 5000);
        const out = [];
        const walk = (dir, rel, depth) => {
          if (out.length >= max) return;
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (out.length >= max) return;
            const r = rel ? rel + '/' + ent.name : ent.name;
            out.push((ent.isDirectory() ? '[D] ' : '[F] ') + r);
            if (a.recursive === true && ent.isDirectory() && depth < 5 && !['node_modules', '.git'].includes(ent.name)) {
              walk(path.join(dir, ent.name), r, depth + 1);
            }
          }
        };
        walk(p, '', 0);
        return text(out.join('\n') + (out.length >= max ? '\n...[truncated at ' + max + ' entries]' : ''));
      },
    },
    {
      name: 'wait_for_file', description: 'Wait until a path exists (polling stat) or timeout elapses; returns exists/size/mtime.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, timeoutMs: { type: 'number' }, intervalMs: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const p = resolveInside(a && a.path);
        if (!p) return errResult('path outside allowed roots');
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 10000, 0), 60000);
        const intervalMs = Math.min(Math.max(Number(a && a.intervalMs) || 250, 50), 5000);
        const t0 = Date.now();
        let st = null;
        while (true) {
          try { st = fs.statSync(p); } catch (_) { st = null; }
          if (st) break;
          if (Date.now() - t0 >= timeoutMs) break;
          await new Promise((r) => setTimeout(r, intervalMs));
        }
        return text(JSON.stringify({
          ok: true, path: p, exists: !!st, waitedMs: Date.now() - t0,
          size: st ? st.size : null, isDirectory: st ? st.isDirectory() : null,
          mtime: st ? st.mtime.toISOString() : null,
        }, null, 2));
      },
    },
    {
      name: 'wait_for_change', description: 'Wait until a path changes (mtime/size/existence) or timeout elapses; optional baselineMtime (epoch ms) to compare against.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, timeoutMs: { type: 'number' }, intervalMs: { type: 'number' }, baselineMtime: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const p = resolveInside(a && a.path);
        if (!p) return errResult('path outside allowed roots');
        const timeoutMs = Math.min(Math.max(Number(a && a.timeoutMs) || 10000, 0), 60000);
        const intervalMs = Math.min(Math.max(Number(a && a.intervalMs) || 250, 50), 5000);
        const snap = () => {
          try { const st = fs.statSync(p); return { exists: true, size: st.size, mtimeMs: st.mtimeMs, isDirectory: st.isDirectory() }; }
          catch (_) { return { exists: false, size: null, mtimeMs: null, isDirectory: null }; }
        };
        const before = (a && a.baselineMtime != null && Number.isFinite(Number(a.baselineMtime)))
          ? { exists: true, size: null, mtimeMs: Number(a.baselineMtime), isDirectory: null }
          : snap();
        const t0 = Date.now();
        let after = before;
        let changed = false;
        while (true) {
          after = snap();
          changed = before.exists !== after.exists
            || before.mtimeMs !== after.mtimeMs
            || (before.size != null && before.size !== after.size);
          if (changed) break;
          if (Date.now() - t0 >= timeoutMs) break;
          await new Promise((r) => setTimeout(r, intervalMs));
        }
        return text(JSON.stringify({ ok: true, path: p, changed, waitedMs: Date.now() - t0, before, after }, null, 2));
      },
    },
    {
      name: 'stat', description: 'File/directory metadata inside allowed roots.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async (a) => {
        const p = path.resolve(String(a.path || ''));
        if (!insideAnyRoot(p, roots)) return errResult('path outside allowed roots: ' + p);
        let st;
        try { st = fs.statSync(p); } catch (_) { return errResult('path not found: ' + p); }
        return text(JSON.stringify({ path: p, size: st.size, isFile: st.isFile(), isDirectory: st.isDirectory(), mtime: st.mtime.toISOString() }));
      },
    },
    {
      name: 'search', description: 'Text search inside files under an allowed root (skips node_modules/.git/build).',
      inputSchema: { type: 'object', properties: { query: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } }, required: ['query'] },
      handler: async (a) => {
        const base = path.resolve(String(a.path || roots[0]));
        if (!insideAnyRoot(base, roots)) return errResult('path outside allowed roots: ' + base);
        const q = String(a.query || '');
        if (!q) return errResult('query required');
        const max = Math.min(Number(a.maxResults) || 50, 500);
        const skip = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', 'coverage']);
        const hits = [];
        const walk = (dir, depth) => {
          if (hits.length >= max || depth > 8) return;
          let ents;
          try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
          for (const ent of ents) {
            if (hits.length >= max) return;
            if (skip.has(ent.name)) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) { walk(full, depth + 1); continue; }
            if (!ent.isFile()) continue;
            let st; try { st = fs.lstatSync(full); } catch (_) { continue; }
            if (st.isSymbolicLink() || !st.isFile() || st.nlink > 1 || st.size > 512 * 1024) continue;
            let data; try { data = fs.readFileSync(full, 'utf8'); } catch (_) { continue; }
            const lines = data.split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
              if (lines[i].includes(q)) {
                hits.push(path.relative(base, full).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 200));
                if (hits.length >= max) return;
              }
            }
          }
        };
        walk(base, 0);
        return text(hits.length ? hits.join('\n') : 'no matches');
      },
    },
  ];
  // --- Own replicas of the upstream filesystem tool surface (original names + root guards) ---
  const readBase = tools.find((t) => t.name === 'read_file');
  const listBase = tools.find((t) => t.name === 'list_dir');
  const statBase = tools.find((t) => t.name === 'stat');
  const searchBase = tools.find((t) => t.name === 'search');
  function resolveInside(raw) {
    const rawStr = String(raw || '');
    const p = path.isAbsolute(rawStr) ? path.resolve(rawStr) : path.resolve(roots[0] || process.cwd(), rawStr);
    return insideAnyRoot(p, roots) ? p : null;
  }
  function listDirInfo(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).map((ent) => {
      const full = path.join(dir, ent.name);
      let size = null; let mtime = null;
      try { const st = fs.lstatSync(full); size = st.isSymbolicLink() ? null : st.size; mtime = st.mtime.toISOString(); } catch (_) { /* ignore */ }
      return { name: ent.name, type: ent.isDirectory() ? 'directory' : 'file', size, mtime };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return entries;
  }
  function treeOf(dir, depth, maxDepth) {
    const node = { name: path.basename(dir), path: dir, type: 'directory', children: [] };
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return node; }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        node.children.push(depth < maxDepth ? treeOf(full, depth + 1, maxDepth) : { name: ent.name, path: full, type: 'directory', children: [] });
      } else if (ent.isFile()) {
        let size = 0; try { const st = fs.lstatSync(full); if (!st.isSymbolicLink()) size = st.size; } catch (_) { /* ignore */ }
        node.children.push({ name: ent.name, path: full, type: 'file', size });
      }
    }
    return node;
  }
  function mimeFor(p) {
    const ext = path.extname(p).toLowerCase();
    const map = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.json': 'application/json', '.txt': 'text/plain', '.md': 'text/markdown', '.js': 'text/javascript', '.ts': 'text/typescript', '.html': 'text/html', '.css': 'text/css' };
    return map[ext] || 'application/octet-stream';
  }
  tools.push(
    {
      name: 'read_text_file', description: 'Read a UTF-8 text file inside allowed roots (optional head/tail line limits).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, head: { type: 'number' }, tail: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const p = resolveInside(a && a.path);
        if (!p) return errResult('path outside allowed roots');
        const r = await readBase.handler({ path: p, maxBytes: maxRead });
        if (r.isError) return r;
        let s = r.content[0].text;
        if (a && Number(a.head) > 0) s = s.split(/\r?\n/).slice(0, Number(a.head)).join('\n');
        else if (a && Number(a.tail) > 0) s = s.split(/\r?\n/).slice(-Number(a.tail)).join('\n');
        return text(s);
      },
    },
    {
      name: 'read_media_file', description: 'Read an image/PDF/media file inside allowed roots and return a base64 data URL.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async (a) => {
        if (!String((a && a.path) || '').trim()) return errResult('path is required: pass a file path inside the project, e.g. {"path":"lib/main.dart"} or {"path":"README.md"}. An empty path means the project folder, which is not a file.');
        const p = (() => { const raw = String((a && a.path) || ''); const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(roots[0] || process.cwd(), raw); return insideAnyRoot(abs, roots) ? abs : null; })();
        if (!p) return errResult('path outside allowed roots');
        const guard = checkReadableTarget(p, roots);
        if (guard) return errResult(guard);
        const st = fs.statSync(p);
        if (!st.isFile()) return errResult('not a file: ' + p + (st.isDirectory() ? ' (this is a folder — use list_dir to browse folders, or pass a file path)' : ''));
        if (st.size > 2 * 1024 * 1024) return errResult('media file too large (max 2 MB)');
        const mime = mimeFor(p);
        const b64 = fs.readFileSync(p).toString('base64');
        return text(JSON.stringify({ path: p, mimeType: mime, bytes: st.size, dataUrl: 'data:' + mime + ';base64,' + b64 }));
      },
    },
    {
      name: 'read_multiple_files', description: 'Read multiple text files inside allowed roots and return a path/content result list.',
      inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } }, maxBytesPerFile: { type: 'number' } }, required: ['paths'] },
      handler: async (a) => {
        const files = Array.isArray(a && a.paths) ? a.paths : [];
        if (!files.length || files.length > 50) return errResult('paths must be an array of 1..50 files');
        const lim = Math.min(Number(a.maxBytesPerFile) || maxRead, maxRead);
        const results = [];
        for (const raw of files) {
          const p = resolveInside(raw);
          if (!p) { results.push({ path: String(raw), error: 'outside allowed roots' }); continue; }
          const r = await readBase.handler({ path: p, maxBytes: lim });
          results.push(r.isError ? { path: p, error: r.content[0].text } : { path: p, content: r.content[0].text });
        }
        return text(JSON.stringify({ files: results }, null, 2));
      },
    },
    {
      name: 'edit_file', description: 'Apply literal text replacements to a file inside allowed roots (edits array or oldText/newText).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, edits: { type: 'array', items: { type: 'object', properties: { oldText: { type: 'string' }, newText: { type: 'string' } }, required: ['oldText', 'newText'] } }, oldText: { type: 'string' }, newText: { type: 'string' }, dryRun: { type: 'boolean' } }, required: ['path'] },
      handler: async (a) => {
        if (!String((a && a.path) || '').trim()) return errResult('path is required: pass a file path inside the project, e.g. {"path":"lib/main.dart"} or {"path":"README.md"}. An empty path means the project folder, which is not a file.');
        const p = (() => { const raw = String((a && a.path) || ''); const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(roots[0] || process.cwd(), raw); return insideAnyRoot(abs, roots) ? abs : null; })();
        if (!p) return errResult('path outside allowed roots');
        const guard = checkReadableTarget(p, roots);
        if (guard) return errResult(guard);
        let st; try { st = fs.statSync(p); } catch (e) { return errResult('cannot read file: ' + (e && e.message ? e.message : String(e))); }
        if (!st.isFile()) return errResult('not a file: ' + p + (st.isDirectory() ? ' (this is a folder — use list_dir to browse folders, or pass a file path)' : ''));
        if (st.size > maxRead) return errResult('file too large to edit');
        let content; try { content = fs.readFileSync(p, 'utf8'); } catch (e) { return errResult('cannot read file: ' + (e && e.message ? e.message : String(e))); }
        const edits = Array.isArray(a && a.edits) ? a.edits : ((a && a.oldText != null) ? [{ oldText: a.oldText, newText: a.newText == null ? '' : a.newText }] : []);
        if (!edits.length) return errResult('edits array or oldText/newText is required');
        let applied = 0;
        for (const e of edits) {
          const oldText = String(e && e.oldText != null ? e.oldText : '');
          if (!oldText) return errResult('each edit requires non-empty oldText');
          const idx = content.indexOf(oldText);
          if (idx < 0) return errResult('oldText not found in ' + p);
          content = content.slice(0, idx) + String(e.newText == null ? '' : e.newText) + content.slice(idx + oldText.length);
          applied += 1;
        }
        if (a && a.dryRun === true) return text(JSON.stringify({ applied: false, dryRun: true, edits: applied, bytes: Buffer.byteLength(content, 'utf8') }));
        try { safeWriteText(p, content, roots); }
        catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        return text(JSON.stringify({ applied: true, edits: applied, bytes: Buffer.byteLength(content, 'utf8') }));
      },
    },
    {
      name: 'create_directory', description: 'Create a directory (recursively) inside allowed roots.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async (a) => {
        const p = resolveInside(a && a.path);
        if (!p) return errResult('path outside allowed roots');
        let lst = null; try { lst = fs.lstatSync(p); } catch (_) { lst = null; }
        if (lst) {
          if (lst.isSymbolicLink()) return errResult('path is a symlink: ' + p);
          if (!lst.isDirectory()) return errResult('path exists and is not a directory: ' + p);
          return text('created directory ' + p);
        }
        try { fs.mkdirSync(p, { recursive: true }); } catch (e) { return errResult('cannot create directory: ' + (e && e.message ? e.message : String(e))); }
        return text('created directory ' + p);
      },
    },
    {
      name: 'list_directory', description: 'List directory entries (alias-compatible with upstream filesystem).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, recursive: { type: 'boolean' }, maxEntries: { type: 'number' } } },
      handler: async (a) => listBase.handler({ ...(a || {}), path: (a && a.path) || roots[0] }),
    },
    {
      name: 'list_directory_with_sizes', description: 'List directory entries with file/directory sizes and mtimes.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const p = resolveInside((a && a.path) || roots[0]);
        if (!p) return errResult('path outside allowed roots');
        let st;
        try { st = fs.statSync(p); } catch (_) { return errResult('path not found: ' + p); }
        if (!st.isDirectory()) return errResult('not a directory: ' + p);
        return text(JSON.stringify({ path: p, entries: listDirInfo(p) }, null, 2));
      },
    },
    {
      name: 'directory_tree', description: 'Return a recursive JSON directory tree under allowed roots.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, maxDepth: { type: 'number' } } },
      handler: async (a) => {
        const p = resolveInside((a && a.path) || roots[0]);
        if (!p) return errResult('path outside allowed roots');
        let st;
        try { st = fs.statSync(p); } catch (_) { return errResult('path not found: ' + p); }
        if (!st.isDirectory()) return errResult('not a directory: ' + p);
        const depth = Math.min(Math.max(Number(a && a.maxDepth) || 4, 1), 10);
        return text(JSON.stringify(treeOf(p, 0, depth), null, 2));
      },
    },
    {
      name: 'move_file', description: 'Move/rename a file or directory inside allowed roots.',
      inputSchema: { type: 'object', properties: { source: { type: 'string' }, destination: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, overwrite: { type: 'boolean' } } },
      handler: async (a) => {
        const rawFrom = a && (a.source || a.from);
        const rawTo = a && (a.destination || a.to);
        if (!String(rawFrom || '').trim() || !String(rawTo || '').trim()) return errResult('source and destination are required: pass e.g. {"source":"marina-example.txt","destination":"marina-renamed.txt"} (empty paths resolve to the project folder)');
        const from = resolveInside(rawFrom);
        const to = resolveInside(rawTo);
        if (!from || !to) return errResult('source/destination must be inside allowed roots');
        if (pathKey(from) === pathKey(to)) return errResult('source and destination are the same path: ' + from + ' (choose a different destination, e.g. marina-renamed.txt)');
        let srcLst; try { srcLst = fs.lstatSync(from); } catch (_) { srcLst = null; }
        if (!srcLst) return errResult('source not found: ' + from);
        if (!srcLst.isSymbolicLink() && srcLst.isFile() && srcLst.nlink > 1) return errResult('refusing to move a hardlinked file: ' + from);
        if (isUnder(to, from)) return errResult('cannot move a path into itself: ' + to);
        for (const root of roots) { if (isUnder(root, to)) return errResult('refusing to overwrite a path that contains an allowed root: ' + to); }
        let dstLst = null;
        try { dstLst = fs.lstatSync(to); } catch (_) { dstLst = null; }
        if (dstLst && !(a && a.overwrite === true)) return errResult('destination exists (pass overwrite:true): ' + to);
        if (dstLst) {
          if (dstLst.isDirectory()) return errResult('refusing to overwrite a directory: ' + to);
          if (dstLst.isSymbolicLink() || (dstLst.isFile() && dstLst.nlink > 1)) return errResult('refusing to overwrite a symlinked or hardlinked destination: ' + to);
        }
        const parent = path.dirname(to);
        try { fs.mkdirSync(parent, { recursive: true }); } catch (e) { return errResult('cannot create destination directory: ' + e.message); }
        if (!insideAnyRoot(parent, roots)) return errResult('destination parent outside allowed roots: ' + to);
        if (dstLst) { try { fs.unlinkSync(to); } catch (e) { return errResult('cannot replace destination: ' + e.message); } }
        try { fs.renameSync(from, to); }
        catch (e) {
          const code = e && e.code;
          if (code === 'EXDEV' && srcLst.isFile()) {
            try { const data = fs.readFileSync(from); safeWriteText(to, data, roots); fs.unlinkSync(from); }
            catch (e2) { return errResult('move failed (cross-device copy): ' + (e2 && e2.message ? e2.message : String(e2))); }
          } else return errResult('move failed: ' + (e && e.message ? e.message : String(e)));
        }
        return text('moved ' + from + ' -> ' + to);
      },
    },
    {
      name: 'search_files', description: 'Recursive search: with query does content search; with pattern does wildcard path matches.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, query: { type: 'string' }, pattern: { type: 'string' }, maxResults: { type: 'number' } } },
      handler: async (a) => {
        a = a || {};
        const base = resolveInside(a.path || roots[0]);
        if (!base) return errResult('path outside allowed roots');
        if (a.query) return searchBase.handler({ query: a.query, path: base, maxResults: a.maxResults });
        if (!a.pattern) return errResult('query or pattern is required');
        const esc = String(a.pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
        const re = new RegExp('^' + esc + '$', 'i');
        const max = Math.min(Number(a.maxResults) || 100, 1000);
        const hits = [];
        const skip = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', 'coverage']);
        const walk = (dir, depth) => {
          if (hits.length >= max || depth > 10) return;
          let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
          for (const ent of ents) {
            if (hits.length >= max) return;
            if (ent.isDirectory()) { if (!skip.has(ent.name)) walk(path.join(dir, ent.name), depth + 1); continue; }
            const rel = path.relative(base, path.join(dir, ent.name)).replace(/\\/g, '/');
            if (re.test(ent.name) || re.test(rel)) hits.push(rel);
          }
        };
        walk(base, 0);
        return text(hits.length ? hits.join('\n') : 'no matches');
      },
    },
    {
      name: 'get_file_info', description: 'Return file/directory metadata inside allowed roots.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
      handler: async (a) => statBase.handler(a),
    },
    {
      name: 'list_allowed_directories', description: 'List the filesystem roots this adapter is allowed to access.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => text(roots.map((r) => path.resolve(r)).join('\n')),
    },
  );
  function readLinesInfo(p) {
    const guard = checkReadableTarget(p, roots);
    if (guard) throw new Error(guard);
    let st; try { st = fs.statSync(p); } catch (e) { throw new Error('cannot read file: ' + (e && e.message ? e.message : String(e))); }
    if (!st.isFile()) throw new Error('not a file: ' + p);
    if (st.size > 2 * 1024 * 1024) throw new Error('file too large to edit (max 2 MB)');
    const content = fs.readFileSync(p, 'utf8');
    const eol = /\r\n/.test(content) ? '\r\n' : '\n';
    const trailing = content.endsWith('\n');
    const lines = content.split(/\r?\n/);
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return { content, eol, trailing, lines };
  }
  function writeLinesInfo(p, lines, eol, trailing) {
    safeWriteText(p, lines.join(eol) + (trailing ? eol : ''), roots);
  }
  function textLines(v) {
    const arr = String(v == null ? '' : v).replace(/\r\n/g, '\n').split('\n');
    if (arr.length && arr[arr.length - 1] === '') arr.pop();
    return arr;
  }
  function walkText(base, maxFiles = 5000) {
    const out = [];
    const skip = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', 'coverage', '.next', '.venv', '__pycache__']);
    const walk = (dir, depth) => {
      if (out.length >= maxFiles || depth > 12) return;
      let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const ent of ents) {
        if (out.length >= maxFiles) return;
        if (ent.isDirectory()) { if (!skip.has(ent.name)) walk(path.join(dir, ent.name), depth + 1); continue; }
        if (!ent.isFile()) continue;
        const full = path.join(dir, ent.name);
        let st; try { st = fs.statSync(full); } catch (_) { continue; }
        if (st.size > 1024 * 1024) continue;
        if (st.nlink > 1) continue;
        out.push(full);
      }
    };
    walk(base, 0);
    return out;
  }
  const writeBase = tools.find((t) => t.name === 'write_file');
  tools.push(
    {
      name: 'create_text_file', description: 'Create/overwrite a text file inside allowed roots (compatibility name for write_file).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
      handler: async (a) => writeBase.handler(a),
    },
    {
      name: 'replace_content', description: 'Replace literal text in a file (all occurrences unless replaceAll:false; dryRun supported).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, oldText: { type: 'string' }, needle: { type: 'string' }, newText: { type: 'string' }, replacement: { type: 'string' }, replaceAll: { type: 'boolean' }, dryRun: { type: 'boolean' } }, required: ['path'] },
      handler: async (a) => {
        a = a || {};
        const p = resolveInside(a.path);
        if (!p) return errResult('path outside allowed roots');
        const oldText = String(a.oldText != null ? a.oldText : (a.needle != null ? a.needle : ''));
        if (!oldText) return errResult('oldText/needle is required');
        const newText = String(a.newText != null ? a.newText : (a.replacement != null ? a.replacement : ''));
        let info; try { info = readLinesInfo(p); } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        if (!info.content.includes(oldText)) return errResult('oldText not found in ' + p);
        const replaceAll = a.replaceAll !== false;
        let count = 0;
        let out = info.content;
        if (replaceAll) { const parts = out.split(oldText); count = parts.length - 1; out = parts.join(newText); }
        else { const idx = out.indexOf(oldText); out = out.slice(0, idx) + newText + out.slice(idx + oldText.length); count = 1; }
        if (a.dryRun !== true) {
          try { safeWriteText(p, out, roots); }
          catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        }
        return text(JSON.stringify({ applied: a.dryRun !== true, dryRun: a.dryRun === true, replacements: count, path: p, bytes: Buffer.byteLength(out, 'utf8') }));
      },
    },
    {
      name: 'replace_lines', description: 'Replace a 1-based inclusive line range in a file with new content lines.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, startLine: { type: 'number' }, endLine: { type: 'number' }, content: { type: 'string' }, dryRun: { type: 'boolean' } }, required: ['path', 'startLine', 'endLine', 'content'] },
      handler: async (a) => {
        a = a || {};
        const p = resolveInside(a.path);
        if (!p) return errResult('path outside allowed roots');
        let info; try { info = readLinesInfo(p); } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        const start = Number(a.startLine); const end = Number(a.endLine);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > info.lines.length) return errResult('invalid line range (1..' + info.lines.length + ')');
        const next = info.lines.slice(0, start - 1).concat(textLines(a.content), info.lines.slice(end));
        if (a.dryRun !== true) {
          try { writeLinesInfo(p, next, info.eol, info.trailing); }
          catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        }
        return text(JSON.stringify({ applied: a.dryRun !== true, dryRun: a.dryRun === true, path: p, replacedLines: end - start + 1, newLineCount: next.length }));
      },
    },
    {
      name: 'insert_at_line', description: 'Insert content before a 1-based line number (line = lineCount+1 appends at end).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, content: { type: 'string' }, dryRun: { type: 'boolean' } }, required: ['path', 'line', 'content'] },
      handler: async (a) => {
        a = a || {};
        const p = resolveInside(a.path);
        if (!p) return errResult('path outside allowed roots');
        let info; try { info = readLinesInfo(p); } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        const line = Number(a.line);
        if (!Number.isInteger(line) || line < 1 || line > info.lines.length + 1) return errResult('invalid line number (1..' + (info.lines.length + 1) + ')');
        const next = info.lines.slice(0, line - 1).concat(textLines(a.content), info.lines.slice(line - 1));
        if (a.dryRun !== true) {
          try { writeLinesInfo(p, next, info.eol, info.trailing); }
          catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        }
        return text(JSON.stringify({ applied: a.dryRun !== true, dryRun: a.dryRun === true, path: p, line, newLineCount: next.length }));
      },
    },
    {
      name: 'delete_lines', description: 'Delete a 1-based inclusive line range from a file.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, startLine: { type: 'number' }, endLine: { type: 'number' }, dryRun: { type: 'boolean' } }, required: ['path', 'startLine', 'endLine'] },
      handler: async (a) => {
        a = a || {};
        const p = resolveInside(a.path);
        if (!p) return errResult('path outside allowed roots');
        let info; try { info = readLinesInfo(p); } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        const start = Number(a.startLine); const end = Number(a.endLine);
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > info.lines.length) return errResult('invalid line range (1..' + info.lines.length + ')');
        const next = info.lines.slice(0, start - 1).concat(info.lines.slice(end));
        if (a.dryRun !== true) {
          try { writeLinesInfo(p, next, info.eol, info.trailing); }
          catch (e) { return errResult(e && e.message ? e.message : String(e)); }
        }
        return text(JSON.stringify({ applied: a.dryRun !== true, dryRun: a.dryRun === true, path: p, deletedLines: end - start + 1, newLineCount: next.length }));
      },
    },
    {
      name: 'replace_in_files', description: 'Literal text replacement across files under an allowed root (optional wildcard pattern; dryRun supported).',
      inputSchema: { type: 'object', properties: { oldText: { type: 'string' }, newText: { type: 'string' }, path: { type: 'string' }, pattern: { type: 'string' }, dryRun: { type: 'boolean' }, maxFiles: { type: 'number' } }, required: ['oldText', 'newText'] },
      handler: async (a) => {
        a = a || {};
        const oldText = String(a.oldText == null ? '' : a.oldText);
        if (!oldText) return errResult('oldText is required');
        const newText = String(a.newText == null ? '' : a.newText);
        const base = resolveInside(a.path || roots[0]);
        if (!base) return errResult('path outside allowed roots');
        const maxFiles = Math.min(Math.max(Number(a.maxFiles) || 1000, 1), 5000);
        let re = null;
        if (a.pattern) {
          const esc = String(a.pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
          re = new RegExp('^' + esc + '$', 'i');
        }
        const files = walkText(base, maxFiles).filter((f) => !re || re.test(path.basename(f)) || re.test(path.relative(base, f).replace(/\\/g, '/')));
        const changed = []; let total = 0;
        const updates = [];
        for (const f of files) {
          let content; try { content = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
          if (content.includes('\u0000') || !content.includes(oldText)) continue;
          const guard = checkWritableTarget(f, roots);
          if (guard) return errResult(guard);
          const parts = content.split(oldText); const n = parts.length - 1; total += n;
          changed.push({ path: path.relative(base, f).replace(/\\/g, '/'), replacements: n });
          updates.push({ f, data: parts.join(newText) });
        }
        if (a.dryRun !== true) {
          for (const u of updates) {
            try { safeWriteText(u.f, u.data, roots); }
            catch (e) { return errResult(e && e.message ? e.message : String(e)); }
          }
        }
        return text(JSON.stringify({ applied: a.dryRun !== true, dryRun: a.dryRun === true, root: base, changedFiles: changed, totalReplacements: total }));
      },
    },
    {
      name: 'find_file', description: 'Find files by wildcard name/path pattern under allowed roots (compatibility with find_file).',
      inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, name: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' } } },
      handler: async (a) => {
        a = a || {};
        const pattern = a.pattern || a.name;
        if (!pattern) return errResult('pattern/name is required');
        const base = resolveInside(a.path || roots[0]);
        if (!base) return errResult('path outside allowed roots');
        const esc = String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
        const re = new RegExp('^' + esc + '$', 'i');
        const max = Math.min(Math.max(Number(a.maxResults) || 100, 1), 1000);
        const hits = [];
        for (const f of walkText(base, 20000)) {
          const rel = path.relative(base, f).replace(/\\/g, '/');
          if (re.test(path.basename(f)) || re.test(rel)) hits.push(rel);
          if (hits.length >= max) break;
        }
        return text(JSON.stringify({ root: base, count: hits.length, files: hits }));
      },
    },
    {
      name: 'search_for_pattern', description: 'Regex search across files under allowed roots returning path:line: match (compatibility name).',
      inputSchema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string' }, maxResults: { type: 'number' }, caseSensitive: { type: 'boolean' } }, required: ['pattern'] },
      handler: async (a) => {
        a = a || {};
        const base = resolveInside(a.path || roots[0]);
        if (!base) return errResult('path outside allowed roots');
        let matcher;
        try { matcher = createRegexMatcher(a.pattern, a.caseSensitive === false ? 'i' : '', 400); }
        catch (e) { return errResult('invalid regex: ' + (e && e.message ? e.message : String(e))); }
        const max = Math.min(Math.max(Number(a.maxResults) || 100, 1), 1000);
        const hits = [];
        const startedAt = Date.now();
        for (const f of walkText(base, 20000)) {
          let data; try { data = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
          if (data.includes('\u0000')) continue;
          const lines = data.split(/\r?\n/);
          let matched;
          try { matched = matcher(lines); }
          catch (e) { return errResult(e && e.message ? e.message : String(e)); }
          for (const i of matched) {
            hits.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + lines[i].trim().slice(0, 200));
            if (hits.length >= max) return text(hits.join('\n') + '\n...[truncated]');
          }
          if (Date.now() - startedAt > 15000) return text((hits.length ? hits.join('\n') + '\n' : '') + '...[search time budget reached]');
        }
        return text(hits.length ? hits.join('\n') : 'no matches');
      },
    },
    {
      name: 'apply_patch', description: 'Apply a unified diff patch to one or more files inside allowed roots. Strict context verification, all hunks validated before any write; dryRun defaults to true.',
      inputSchema: { type: 'object', properties: { patch: { type: 'string' }, dryRun: { type: 'boolean' }, strip: { type: 'number' } }, required: ['patch'] },
      handler: async (a) => {
        const rawPatch = String((a && a.patch) || '');
        if (!rawPatch.trim()) return errResult('patch is required');
        const dryRun = a && a.dryRun !== false;
        const parsed = parseUnifiedPatch(rawPatch, a && a.strip);
        if (!parsed.length) return errResult('no valid file hunks found in patch');
        const changes = [];
        for (const f of parsed) {
          const p = path.resolve(roots[0], f.path);
          if (!insideAnyRoot(p, roots)) return errResult('patch path outside allowed roots: ' + f.path);
          if (!f.hunks.length) return errResult('no hunks for file: ' + f.path);
          let before = '';
          if (f.isNew) {
            if (fs.existsSync(p)) return errResult('cannot create patched file that already exists: ' + f.path);
          } else {
            let st; try { st = fs.statSync(p); } catch (e) { return errResult('patch target not found: ' + f.path); }
            if (!st.isFile()) return errResult('patch target is not a file: ' + f.path);
            const readGuard = checkReadableTarget(p, roots);
            if (readGuard) return errResult(readGuard);
            before = fs.readFileSync(p, 'utf8');
          }
          try {
            const after = applyHunks(before, f.hunks);
            changes.push({ path: f.path, abs: p, before, after, hunks: f.hunks.length, isNew: f.isNew });
          } catch (e) { return errResult('patch verification failed for ' + f.path + ': ' + e.message); }
        }
        if (!dryRun) {
          for (const c of changes) {
            const guard = checkWritableTarget(c.abs, roots);
            if (guard) return errResult(guard);
          }
          for (const c of changes) {
            if (c.after === c.before && !c.isNew) continue;
            try { safeWriteText(c.abs, c.after, roots); }
            catch (e) { return errResult(e && e.message ? e.message : String(e)); }
          }
        }
        return text(JSON.stringify({
          ok: true, applied: !dryRun, dryRun, files: changes.map((c) => ({
            path: c.path, hunks: c.hunks, isNew: c.isNew,
            beforeLines: c.before ? c.before.split(/\r?\n/).length : 0,
            afterLines: c.after ? c.after.split(/\r?\n/).length : 0,
            changed: c.before !== c.after || c.isNew,
          })),
        }, null, 2));
      },
    },
    {
      name: 'copy_file', description: 'Copy a file inside allowed roots with overwrite guard and optional mkdir of parent directories.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['from', 'to'] },
      handler: async (a) => {
        if (!String((a && a.from) || '').trim() || !String((a && a.to) || '').trim()) return errResult('from and to are required: pass e.g. {"from":"marina-example.txt","to":"marina-renamed.txt"} (empty paths resolve to the project folder)');
        const src = path.resolve(roots[0], String((a && a.from) || ''));
        const dst = path.resolve(roots[0], String((a && a.to) || ''));
        const srcGuard = checkReadableTarget(src, roots);
        if (srcGuard) return errResult(srcGuard);
        if (!insideAnyRoot(dst, roots)) return errResult('from/to must be inside allowed roots');
        let st; try { st = fs.statSync(src); } catch (e) { return errResult('source file not found: ' + (a && a.from)); }
        if (!st.isFile()) return errResult('source is not a file: ' + (a && a.from));
        if (pathKey(src) === pathKey(dst)) return errResult('source and destination are the same file: ' + src + ' (choose a different destination, e.g. marina-renamed.txt)');
        let dstLst = null;
        try { dstLst = fs.lstatSync(dst); } catch (_) { dstLst = null; }
        const existed = !!dstLst;
        if (existed && !(a && a.overwrite === true)) return errResult('destination already exists (pass overwrite:true to replace): ' + (a && a.to));
        const dstGuard = checkWritableTarget(dst, roots);
        if (dstGuard) return errResult(dstGuard);
        try {
          const data = fs.readFileSync(src);
          safeWriteText(dst, data, roots);
          return text(JSON.stringify({ ok: true, from: path.relative(roots[0], src).replace(/\\/g, '/'), to: path.relative(roots[0], dst).replace(/\\/g, '/'), bytes: st.size, overwritten: existed }, null, 2));
        } catch (e) { return errResult('copy failed: ' + e.message); }
      },
    },
    {
      name: 'unified_diff', description: 'Unified line diff between two text files inside allowed roots (LCS-based, bounded, context lines configurable). Read-only.',
      inputSchema: { type: 'object', properties: { left: { type: 'string' }, right: { type: 'string' }, context: { type: 'number' }, maxChars: { type: 'number' } }, required: ['left', 'right'] },
      handler: async (a) => {
        const l = path.resolve(roots[0], String((a && a.left) || ''));
        const r = path.resolve(roots[0], String((a && a.right) || ''));
        if (!insideAnyRoot(l, roots) || !insideAnyRoot(r, roots)) return errResult('left/right must be inside allowed roots');
        let lt, rt;
        try {
          for (const p of [l, r]) {
            const g = checkReadableTarget(p, roots);
            if (g) return errResult(g);
            const st = fs.statSync(p);
            if (!st.isFile()) return errResult('not a file: ' + p);
            if (st.size > 2 * 1024 * 1024) return errResult('files too large for unified diff (max 2 MB each)');
          }
          lt = fs.readFileSync(l, 'utf8'); rt = fs.readFileSync(r, 'utf8');
        } catch (e) { return errResult('cannot read file: ' + e.message); }
        if (lt.includes('\u0000') || rt.includes('\u0000')) return errResult('binary files are not supported');
        const aLines = lt.replace(/\r\n/g, '\n').split('\n'), bLines = rt.replace(/\r\n/g, '\n').split('\n');
        try {
          const d = unifiedLineDiff(aLines, bLines, (a && a.context) == null ? 3 : a.context);
          const diffText = ['--- a/' + String(a.left), '+++ b/' + String(a.right), ...d.hunks.flatMap((h) => [h.header, ...h.lines])].join('\n') + '\n';
          const maxChars = Math.min(Math.max(Number(a && a.maxChars) || 40000, 500), 200000);
          return text(JSON.stringify({ ok: true, identical: d.added === 0 && d.removed === 0, hunks: d.hunks.length, added: d.added, removed: d.removed, truncated: diffText.length > maxChars, diff: diffText.slice(0, maxChars) }, null, 2));
        } catch (e) { return errResult('unified_diff failed: ' + e.message); }
      },
    },
    {
      name: 'dir_diff', description: 'Compare two directories recursively by file hash (added, removed, modified, identical). Read-only.',
      inputSchema: { type: 'object', properties: { left: { type: 'string' }, right: { type: 'string' }, maxFiles: { type: 'number' }, ignore: { type: 'array', items: { type: 'string' } } }, required: ['left', 'right'] },
      handler: async (a) => {
        const l = path.resolve(roots[0], String((a && a.left) || ''));
        const r = path.resolve(roots[0], String((a && a.right) || ''));
        if (!insideAnyRoot(l, roots) || !insideAnyRoot(r, roots)) return errResult('left/right must be inside allowed roots');
        for (const [label, p] of [['left', l], ['right', r]]) {
          try { if (!fs.statSync(p).isDirectory()) return errResult(label + ' is not a directory: ' + p); }
          catch (e) { return errResult(label + ' directory not found: ' + p); }
        }
        const skip = new Set(['node_modules', '.git', 'dist', 'build', 'coverage', '.next', '__pycache__', ...((a && Array.isArray(a.ignore)) ? a.ignore.map(String) : [])]);
        const maxFiles = Math.min(Math.max(Number(a && a.maxFiles) || 5000, 1), 20000);
        const mapDir = (base) => {
          const m = new Map();
          for (const f of walkDirFiles(base, skip, maxFiles)) m.set(path.relative(base, f).replace(/\\/g, '/'), sha256File(f));
          return m;
        };
        const lm = mapDir(l), rm = mapDir(r);
        const keys = [...new Set([...lm.keys(), ...rm.keys()])].sort();
        const added = [], removed = [], modified = [], identical = [];
        for (const k of keys) {
          const lv = lm.has(k) ? lm.get(k) : null, rv = rm.has(k) ? rm.get(k) : null;
          if (lv === null) added.push({ path: k, sha256: rv });
          else if (rv === null) removed.push({ path: k, sha256: lv });
          else if (lv !== rv) modified.push({ path: k, leftSha256: lv, rightSha256: rv });
          else identical.push(k);
        }
        return text(JSON.stringify({
          ok: true, left: l, right: r, truncated: lm.size >= maxFiles || rm.size >= maxFiles,
          counts: { added: added.length, removed: removed.length, modified: modified.length, identical: identical.length },
          added, removed, modified,
        }, null, 2));
      },
    },
  );
    function prompts() {
    return [{ name: "inspect_folder", description: "Inspect a folder: structure, key files and contents summary", arguments: [{ name: "path", description: "Folder to inspect (default: project root)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "inspect_folder") return null;
    const a0 = args && args.path ? String(args.path).trim() : '';
    const text = "Inspect a folder using Marina filesystem tools" + (a0 ? " " + a0 : " the active project root") + ":\n\n1. filesystem_list_directory_with_sizes (or list_dir) to map the structure.\n2. filesystem_search for key patterns (TODO, entry points, config files).\n3. filesystem_read_text_file for the important files (README, manifests, entrypoints).\nSummarize the layout, purpose of each part, and anything surprising, with file paths.";
    return { description: "Inspect a folder: structure, key files and contents summary", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'filesystem', tools, prompts, getPrompt };
}


module.exports = { createFilesystemAdapter, text, errResult, insideAnyRoot, promptArg };
