'use strict';
const fs = require('node:fs');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { text, errResult } = require('./filesystem');

function gitSafeEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}

function runGit(cwd, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const cleanArgs = [...(args || [])];
    // Patch-producing diff-family commands must not invoke repo-configured external
    // diff drivers or textconv filters (.gitattributes + .git/config in a hostile repo).
    if (['diff', 'log', 'show'].includes(cleanArgs[0])) cleanArgs.splice(1, 0, '--no-ext-diff', '--no-textconv');
    const safeArgs = ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...cleanArgs];
    execFile('git', safeArgs, { cwd, env: gitSafeEnv(), windowsHide: true, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout || ''), stderr: String(stderr || ''), code: err && typeof err.code === 'number' ? err.code : (err ? 1 : 0) });
    });
  });
}
function cap(s, n = 40000) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }
function output(r, fallback) {
  const out = [r.stdout, r.stderr].filter(Boolean).join('\n').trim();
  return r.ok ? text(cap(out || fallback)) : errResult(cap(out || (fallback + ' failed')));
}
function refOk(v) { const s = String(v || '').trim(); return s && !s.startsWith('-') && /^[A-Za-z0-9._/@{}~^:+-]+$/.test(s) ? s : null; }
function repoRel(cwd, p) {
  const s = String(p || '');
  if (path.isAbsolute(s)) {
    const rel = path.relative(cwd, s);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  }
  return s;
}
function fileList(a) {
  const raw = Array.isArray(a && a.files) ? a.files : ((a && a.path != null) ? [a.path] : []);
  return raw.map((f) => String(f == null ? '' : f)).filter(Boolean);
}

async function confinedStatusArgs(cwd, cfg, args, a) {
  // Default repoBoundary "project": when the project is nested inside a larger repo,
  // confine status to the project subtree instead of listing parent-repo entries.
  // Set adapters.git-own.repoBoundary="toplevel" to restore repo-wide status.
  if ((cfg && cfg.repoBoundary) === 'toplevel') return args;
  if (a && a.path) return args;
  const top = await runGit(cwd, ['rev-parse', '--show-toplevel'], 10000);
  if (!top.ok) return args;
  try {
    if (fs.realpathSync(top.stdout.trim()) !== fs.realpathSync(cwd)) return [...args, '--', '.'];
  } catch (_) { /* fall through to repo-wide status */ }
  return args;
}

function createGitAdapter(cfg, ctx) {
  const cwd = (cfg && cfg.cwd) ? String(cfg.cwd) : (ctx.projectDir || process.cwd());
  const tools = [
    {
      name: 'git_status', description: 'git status --short --branch',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const args = ['status', '--short', '--branch'];
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, await confinedStatusArgs(cwd, cfg, args, a)), '(clean)');
      },
    },
    {
      name: 'git_diff', description: 'git diff (optionally --staged), optional path filter',
      inputSchema: { type: 'object', properties: { staged: { type: 'boolean' }, path: { type: 'string' }, stat: { type: 'boolean' } } },
      handler: async (a) => {
        const args = ['diff', '--no-color'];
        if (a && a.staged === true) args.push('--staged');
        if (a && a.stat === true) args.push('--stat');
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args), '(no diff)');
      },
    },
    {
      name: 'git_diff_unstaged', description: 'git diff for unstaged working-tree changes (optional path filter)',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const args = ['diff', '--no-color'];
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args), '(no diff)');
      },
    },
    {
      name: 'git_diff_staged', description: 'git diff --staged for staged changes (optional path filter)',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const args = ['diff', '--no-color', '--staged'];
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args), '(no diff)');
      },
    },
    {
      name: 'git_log', description: 'Recent commits',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' }, path: { type: 'string' } } },
      handler: async (a) => {
        const n = Math.min(Math.max(Number(a && a.limit) || 10, 1), 100);
        const args = ['log', '--no-color', '-' + n, '--pretty=format:%h %ad %an %s', '--date=short'];
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args), '(no commits)');
      },
    },
    {
      name: 'git_branch', description: 'List local branches and current branch',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => output(await runGit(cwd, ['branch', '--no-color']), '(no branches)'),
    },
    {
      name: 'git_commit', description: 'Create a git commit with a message (optional files list).',
      inputSchema: { type: 'object', properties: { message: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } }, required: ['message'] },
      handler: async (a) => {
        const msg = String((a && a.message) || '').trim();
        if (!msg) return errResult('message is required');
        const args = ['commit', '-m', msg];
        const files = fileList(a);
        if (files.length) args.push('--', ...files);
        return output(await runGit(cwd, args, 30000), '(committed)');
      },
    },
    {
      name: 'git_add', description: 'Stage files for commit (files array or path).',
      inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } }, path: { type: 'string' } }, required: ['files'] },
      handler: async (a) => {
        const files = fileList(a);
        if (!files.length) return errResult('files or path is required');
        return output(await runGit(cwd, ['add', '--', ...files]), '(staged)');
      },
    },
    {
      name: 'git_reset', description: 'Unstage files / reset index (optional files list; hard:true resets working tree too).',
      inputSchema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } }, path: { type: 'string' }, hard: { type: 'boolean' } } },
      handler: async (a) => {
        const args = ['reset'];
        if (a && a.hard === true) args.push('--hard');
        const files = fileList(a);
        if (files.length) args.push('--', ...files);
        return output(await runGit(cwd, args), '(reset)');
      },
    },
    {
      name: 'git_create_branch', description: 'Create and checkout a new git branch (optional base ref).',
      inputSchema: { type: 'object', properties: { branch: { type: 'string' }, base: { type: 'string' } }, required: ['branch'] },
      handler: async (a) => {
        const branch = refOk(a && a.branch);
        if (!branch) return errResult('valid branch name is required');
        const args = ['checkout', '-b', branch];
        if (a && a.base) {
          const base = refOk(a.base);
          if (!base) return errResult('invalid base ref');
          args.push(base);
        }
        return output(await runGit(cwd, args), '(branch created)');
      },
    },
    {
      name: 'git_checkout', description: 'Checkout a git branch or ref.',
      inputSchema: { type: 'object', properties: { branch: { type: 'string' }, ref: { type: 'string' } }, required: ['branch'] },
      handler: async (a) => {
        const ref = refOk(a && (a.branch || a.ref));
        if (!ref) return errResult('valid branch/ref is required');
        return output(await runGit(cwd, ['checkout', ref]), '(checked out)');
      },
    },
    {
      name: 'git_blame', description: 'Show git blame for a file (whole file or a 1-based line range).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, line: { type: 'number' }, startLine: { type: 'number' }, endLine: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const file = String((a && a.path) || '').trim();
        if (!file) return errResult('path is required');
        let start = null;
        let end = null;
        if (a && a.line != null) { start = Number(a.line); end = start; }
        else if (a && (a.startLine != null || a.endLine != null)) { start = Number(a.startLine == null ? 1 : a.startLine); end = Number(a.endLine == null ? start : a.endLine); }
        if (start != null && (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start)) return errResult('line range must be positive integers with endLine >= startLine');
        const args = ['blame'];
        if (start != null) args.push('-L', start + ',' + end);
        args.push('--', file);
        return output(await runGit(cwd, args, 20000), '(no blame)');
      },
    },
    {
      name: 'git_ls_files', description: 'List tracked files (optional path prefix/pattern filter, bounded).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, pattern: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const r = await runGit(cwd, ['ls-files'], 20000);
        if (!r.ok) return output(r, '(no tracked files)');
        let files = r.stdout.split(/\r?\n/).filter(Boolean);
        const prefix = String((a && a.path) || '').replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '');
        if (prefix) files = files.filter((f) => f === prefix || f.startsWith(prefix + '/'));
        const pat = String((a && a.pattern) || '').toLowerCase();
        if (pat) files = files.filter((f) => f.toLowerCase().includes(pat));
        const limit = Math.min(Math.max(Number(a && a.limit) || 500, 1), 5000);
        const shown = files.slice(0, limit);
        const header = '# ' + files.length + ' tracked file' + (files.length === 1 ? '' : 's') + (files.length > limit ? ' (showing first ' + limit + ')' : '');
        return text(cap(header + '\n' + shown.join('\n'), 40000));
      },
    },
    {
      name: 'git_tags', description: 'List git tags (newest creator date first, bounded).',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const n = Math.min(Math.max(Number(a && a.limit) || 50, 1), 500);
        const r = await runGit(cwd, ['tag', '--sort=-creatordate', '--format=%(refname:short) %(objectname:short) %(creatordate:short)'], 15000);
        if (!r.ok) return output(r, '(no tags)');
        const lines = r.stdout.split(/\r?\n/).filter(Boolean).slice(0, n);
        return text(cap(lines.length ? lines.join('\n') : '(no tags)'));
      },
    },
    {
      name: 'git_stash_list', description: 'List git stashes.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => output(await runGit(cwd, ['stash', 'list'], 15000), '(no stashes)'),
    },
    {
      name: 'git_merge_base', description: 'Find the best common ancestor (merge base) of two refs.',
      inputSchema: { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a', 'b'] },
      handler: async (a) => {
        const refA = refOk(a && a.a);
        const refB = refOk(a && a.b);
        if (!refA || !refB) return errResult('valid refs (a, b) are required');
        const r = await runGit(cwd, ['merge-base', refA, refB], 15000);
        const sha = (r.stdout || '').trim();
        if (!r.ok) return output(r, '(no merge base)');
        return text(sha || '(no merge base)');
      },
    },
    {
      name: 'git_diff_refs', description: 'Diff two refs (base...head merge-base diff, optional path/stat).',
      inputSchema: { type: 'object', properties: { base: { type: 'string' }, head: { type: 'string' }, path: { type: 'string' }, stat: { type: 'boolean' } }, required: ['base'] },
      handler: async (a) => {
        const base = refOk(a && a.base);
        const head = refOk((a && a.head) || 'HEAD');
        if (!base || !head) return errResult('valid base and head refs are required');
        const args = ['diff', '--no-color'];
        if (a && a.stat === true) args.push('--stat');
        args.push(base + '...' + head);
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args, 20000), '(no differences)');
      },
    },
    {
      name: 'git_remotes', description: 'List git remotes with fetch/push URLs.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => output(await runGit(cwd, ['remote', '-v'], 15000), '(no remotes)'),
    },
    {
      name: 'git_worktrees', description: 'List git worktrees (path, HEAD commit, branch/bare/detached state).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const r = await runGit(cwd, ['worktree', 'list', '--porcelain'], 15000);
        if (!r.ok) return output(r, '(no worktrees)');
        const worktrees = [];
        let cur = null;
        const flush = () => { if (cur) worktrees.push(cur); cur = null; };
        for (const line of r.stdout.split(/\r?\n/)) {
          if (line.startsWith('worktree ')) { flush(); cur = { path: line.slice(9).trim(), head: null, branch: null, bare: false, detached: false, locked: false, prunable: false }; continue; }
          if (!cur) continue;
          if (line.startsWith('HEAD ')) cur.head = line.slice(5).trim() || null;
          else if (line.startsWith('branch ')) cur.branch = line.slice(7).trim() || null;
          else if (line === 'bare') cur.bare = true;
          else if (line === 'detached') cur.detached = true;
          else if (line.startsWith('locked')) cur.locked = true;
          else if (line.startsWith('prunable')) cur.prunable = true;
        }
        flush();
        return text(JSON.stringify({ ok: true, count: worktrees.length, worktrees }, null, 2));
      },
    },
    {
      name: 'git_show_file', description: 'Show a file at a ref (default HEAD), optionally one 1-based line or line range.',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' }, object: { type: 'string' }, path: { type: 'string' }, line: { type: 'number' }, startLine: { type: 'number' }, endLine: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const file = String((a && a.path) || '').trim();
        if (!file || file.startsWith('-')) return errResult('valid path is required');
        const ref = refOk((a && (a.ref || a.object)) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        let start = null;
        let end = null;
        if (a && a.line != null) { start = Number(a.line); end = start; }
        else if (a && (a.startLine != null || a.endLine != null)) { start = Number(a.startLine == null ? 1 : a.startLine); end = Number(a.endLine == null ? start : a.endLine); }
        if (start != null && (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start)) return errResult('line range must be positive integers with endLine >= startLine');
        const target = ref + ':' + repoRel(cwd, file).replace(/\\/g, '/');
        const r = await runGit(cwd, ['show', target], 20000);
        if (!r.ok) return output(r, '(file not found at ref)');
        const lines = r.stdout.split(/\r?\n/);
        const slice = start == null ? lines : lines.slice(start - 1, end);
        return text(cap(slice.join('\n')));
      },
    },
    {
      name: 'git_branch_info', description: 'Show branch info (commit, subject, upstream, ahead/behind) for a branch (default: current).',
      inputSchema: { type: 'object', properties: { branch: { type: 'string' } } },
      handler: async (a) => {
        let branch = a && a.branch ? refOk(a.branch) : null;
        if (a && a.branch && !branch) return errResult('invalid branch name');
        if (!branch) {
          const cur = await runGit(cwd, ['symbolic-ref', '--short', 'HEAD'], 10000);
          branch = (cur.stdout || '').trim() || null;
          if (!branch) {
            const head = await runGit(cwd, ['rev-parse', 'HEAD'], 10000);
            return text(JSON.stringify({ ok: true, branch: null, detached: true, head: (head.stdout || '').trim() || null, commit: null, subject: null, upstream: null, ahead: null, behind: null }, null, 2));
          }
        }
        const info = await runGit(cwd, ['show', '-s', '--format=%H|%h|%s', branch], 10000);
        if (!info.ok) return output(info, '(branch not found)');
        const parts = info.stdout.trim().split('|');
        const up = await runGit(cwd, ['rev-parse', '--abbrev-ref', branch + '@{upstream}'], 10000);
        const upstream = up.ok ? (up.stdout || '').trim() || null : null;
        let ahead = null;
        let behind = null;
        if (upstream) {
          const cnt = await runGit(cwd, ['rev-list', '--left-right', '--count', branch + '...' + upstream], 10000);
          if (cnt.ok) {
            const [ah, bh] = (cnt.stdout || '').trim().split(/\s+/).map((n) => Number(n));
            if (Number.isFinite(ah)) ahead = ah;
            if (Number.isFinite(bh)) behind = bh;
          }
        }
        return text(JSON.stringify({ ok: true, branch, commit: parts[0] || null, short: parts[1] || null, subject: parts.slice(2).join('|') || null, upstream, ahead, behind }, null, 2));
      },
    },
    {
      name: 'git_diff_name_status', description: 'Name-status diff between refs (or staged index with staged:true), optional path filter.',
      inputSchema: { type: 'object', properties: { base: { type: 'string' }, head: { type: 'string' }, path: { type: 'string' }, staged: { type: 'boolean' } } },
      handler: async (a) => {
        const args = ['diff', '--no-color', '--name-status'];
        if (a && a.staged === true) args.push('--cached');
        else {
          const base = refOk((a && a.base) || 'HEAD');
          const head = refOk((a && a.head) || 'HEAD');
          if (!base || !head) return errResult('valid base/head refs are required');
          args.push(base + '...' + head);
        }
        if (a && a.path) args.push('--', String(a.path));
        const r = await runGit(cwd, args, 20000);
        if (!r.ok) return output(r, '(no differences)');
        const lines = r.stdout.split(/\r?\n/).filter(Boolean);
        const header = '# ' + lines.length + ' changed file' + (lines.length === 1 ? '' : 's');
        return text(cap(lines.length ? header + '\n' + lines.join('\n') : '(no differences)', 40000));
      },
    },
    {
      name: 'git_file_history', description: 'History of a file (oldest recent first, bounded; follows renames by default).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, limit: { type: 'number' }, follow: { type: 'boolean' } }, required: ['path'] },
      handler: async (a) => {
        const file = String((a && a.path) || '').trim();
        if (!file || file.startsWith('-')) return errResult('valid path is required');
        const n = Math.min(Math.max(Number(a && a.limit) || 10, 1), 100);
        const args = ['log', '--no-color', '-' + n, '--pretty=format:%h %ad %an %s', '--date=short'];
        if (!a || a.follow !== false) args.push('--follow');
        args.push('--', file);
        return output(await runGit(cwd, args, 15000), '(no history)');
      },
    },
    {
      name: 'git_search_commits', description: 'Search commits by pickaxe text (string) or diff regex (regex) across all refs, optionally scoped to a path.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' }, mode: { type: 'string' }, path: { type: 'string' }, limit: { type: 'number' } }, required: ['text'] },
      handler: async (a) => {
        const text = String((a && a.text) || '');
        if (!text || text.startsWith('-')) return errResult('valid search text is required');
        const mode = String((a && a.mode) || 'string').toLowerCase();
        if (!['string', 'regex'].includes(mode)) return errResult('mode must be string or regex');
        const n = Math.min(Math.max(Number(a && a.limit) || 10, 1), 100);
        const args = ['log', '--all', '--no-color', '--no-textconv', '--no-ext-diff', '-' + n, '--pretty=format:%h %ad %an %s', '--date=short', mode === 'regex' ? '-G' + text : '-S' + text];
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args, 20000), '(no matching commits)');
      },
    },
    {
      name: 'git_describe', description: 'Describe HEAD (or a ref) relative to the nearest tag.',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' } } },
      handler: async (a) => {
        const ref = refOk((a && a.ref) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        const r = await runGit(cwd, ['describe', '--tags', '--always', ref], 15000);
        if (!r.ok) return output(r, '(no tags)');
        return text((r.stdout || '').trim() || '(no description)');
      },
    },
    {
      name: 'git_reflog', description: 'Recent reflog entries (bounded).',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const n = Math.min(Math.max(Number(a && a.limit) || 10, 1), 100);
        const r = await runGit(cwd, ['reflog', 'show', '-' + n, '--date=short', '--format=%gd %h %ad %gs'], 15000);
        return output(r, '(no reflog entries)');
      },
    },
    {
      name: 'git_commit_files', description: 'List files changed by a commit (name-status diff-tree, default HEAD; merges may show nothing).',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' }, path: { type: 'string' } } },
      handler: async (a) => {
        const ref = refOk((a && a.ref) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        const args = ['diff-tree', '--no-commit-id', '--root', '--name-status', '-r', ref];
        if (a && a.path) args.push('--', String(a.path));
        const r = await runGit(cwd, args, 15000);
        if (!r.ok) return output(r, '(no changes)');
        const lines = r.stdout.split(/\r?\n/).filter(Boolean);
        const header = '# ' + lines.length + ' changed file' + (lines.length === 1 ? '' : 's');
        return text(cap(lines.length ? header + '\n' + lines.join('\n') : '(no changes)', 40000));
      },
    },
    {
      name: 'git_branch_list', description: 'List local branches (upstream, head commit, date, subject) and mark the current branch.',
      inputSchema: { type: 'object', properties: { limit: { type: 'number' } } },
      handler: async (a) => {
        const limit = Math.min(Math.max(Number(a && a.limit) || 100, 1), 500);
        const curRes = await runGit(cwd, ['branch', '--show-current'], 10000);
        const current = (curRes.stdout || '').trim() || null;
        const fmt = '%(refname:short)%09%(upstream:short)%09%(objectname:short)%09%(creatordate:iso8601)%09%(subject)';
        const r = await runGit(cwd, ['for-each-ref', '--sort=-creatordate', '--format=' + fmt, 'refs/heads/'], 15000);
        if (!r.ok) return output(r, '(no branches)');
        const branches = r.stdout.split(/\r?\n/).filter(Boolean).slice(0, limit).map((line) => {
          const parts = line.split('\t');
          return { branch: parts[0] || null, upstream: parts[1] || null, commit: parts[2] || null, date: parts[3] || null, subject: parts.slice(4).join('\t') || null, current: current != null && parts[0] === current };
        });
        return text(JSON.stringify({ ok: true, current, count: branches.length, branches }, null, 2));
      },
    },
    {
      name: 'git_stash_show', description: 'Show name-status of a stash entry (default stash@{0}).',
      inputSchema: { type: 'object', properties: { index: { type: 'number' } } },
      handler: async (a) => {
        const idx = a && a.index != null ? Number(a.index) : 0;
        if (!Number.isInteger(idx) || idx < 0 || idx > 999) return errResult('index must be an integer between 0 and 999');
        const r = await runGit(cwd, ['stash', 'show', '--name-status', 'stash@{' + idx + '}'], 15000);
        if (!r.ok) return output(r, '(stash not found)');
        const lines = r.stdout.split(/\r?\n/).filter(Boolean);
        return text(cap(lines.length ? lines.join('\n') : '(no changes)'));
      },
    },
    {
      name: 'git_ls_tree', description: 'List entries of a tree at a ref (optional path prefix; recursive with recursive:true).',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' }, path: { type: 'string' }, recursive: { type: 'boolean' } } },
      handler: async (a) => {
        const ref = refOk((a && a.ref) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        const args = ['ls-tree'];
        if (a && a.recursive === true) args.push('-r');
        args.push(ref);
        if (a && a.path) args.push('--', repoRel(cwd, String(a.path)));
        const r = await runGit(cwd, args, 20000);
        if (!r.ok) return output(r, '(empty tree)');
        const lines = r.stdout.split(/\r?\n/).filter(Boolean);
        const header = '# ' + lines.length + ' entr' + (lines.length === 1 ? 'y' : 'ies');
        return text(cap(lines.length ? header + '\n' + lines.join('\n') : '(empty tree)', 40000));
      },
    },
    {
      name: 'git_log_range', description: 'Commit log for a ref range (from..to, default to HEAD), optional path filter.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, path: { type: 'string' }, limit: { type: 'number' } }, required: ['from'] },
      handler: async (a) => {
        const from = refOk(a && a.from);
        const to = refOk((a && a.to) || 'HEAD');
        if (!from || !to) return errResult('valid from/to refs are required');
        const n = Math.min(Math.max(Number(a && a.limit) || 10, 1), 100);
        const args = ['log', '--no-color', '-' + n, '--pretty=format:%h %ad %an %s', '--date=short', from + '..' + to];
        if (a && a.path) args.push('--', String(a.path));
        return output(await runGit(cwd, args, 20000), '(no commits in range)');
      },
    },
    {
      name: 'git_status_files', description: 'Structured git status (porcelain v2): branch/upstream/ahead/behind plus staged, unstaged, untracked and conflicted paths.',
      inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
      handler: async (a) => {
        const args = ['status', '--porcelain=v2', '--branch'];
        if (a && a.path) args.push('--', String(a.path));
        const r = await runGit(cwd, await confinedStatusArgs(cwd, cfg, args, a), 15000);
        if (!r.ok) return output(r, '(status unavailable)');
        let branch = null; let oid = null; let upstream = null; let ahead = null; let behind = null;
        const staged = []; const unstaged = []; const untracked = []; const conflicts = [];
        for (const line of r.stdout.split(/\r?\n/)) {
          if (line.startsWith('# branch.oid ')) { oid = line.slice(13).trim() || null; continue; }
          if (line.startsWith('# branch.head ')) { branch = line.slice(14).trim() || null; continue; }
          if (line.startsWith('# branch.upstream ')) { upstream = line.slice(18).trim() || null; continue; }
          if (line.startsWith('# branch.ab ')) {
            const m = /\+(\d+) -(\d+)/.exec(line);
            if (m) { ahead = Number(m[1]); behind = Number(m[2]); }
            continue;
          }
          if (line.startsWith('? ')) { untracked.push(line.slice(2)); continue; }
          if (line.startsWith('! ')) continue;
          if (line.startsWith('1 ') || line.startsWith('2 ')) {
            const isRename = line.startsWith('2 ');
            const headPart = isRename ? line.split('\t')[0] : line;
            const fields = headPart.split(' ');
            const xy = fields[1] || '';
            const x = xy[0] || '.'; const y = xy[1] || '.';
            const p = fields.slice(isRename ? 9 : 8).join(' ');
            const entry = { path: p, status: xy };
            if (x === 'U' || y === 'U' || xy === 'DD' || xy === 'AA') conflicts.push(entry);
            else {
              if (x !== '.' && x !== ' ') staged.push(entry);
              if (y !== '.' && y !== ' ') unstaged.push(entry);
            }
          }
        }
        return text(JSON.stringify({ ok: true, branch, oid, upstream, ahead, behind, staged, unstaged, untracked, conflicts }, null, 2));
      },
    },
    {
      name: 'git_show_commit', description: 'Show structured commit metadata (author/date/subject/body/parents) plus changed files for a ref (default HEAD).',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' } } },
      handler: async (a) => {
        const ref = refOk((a && a.ref) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        const fmt = '%H%x1f%P%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%b%x1e';
        const info = await runGit(cwd, ['show', '-s', '--date=iso', '--format=' + fmt, ref], 15000);
        if (!info.ok) return output(info, '(commit not found)');
        const record = info.stdout.split('\x1e')[0] || '';
        const f = record.split('\x1f');
        const dt = await runGit(cwd, ['diff-tree', '--no-commit-id', '--root', '--name-status', '-r', ref], 15000);
        const files = dt.ok ? dt.stdout.split(/\r?\n/).filter(Boolean).map((line) => { const parts = line.split('\t'); return { status: parts[0] || '', path: parts.slice(1).join('\t') }; }) : [];
        return text(JSON.stringify({
          ok: true, ref,
          commit: f[0] || null, parents: f[1] ? f[1].trim().split(/\s+/).filter(Boolean) : [],
          author: f[2] || null, email: f[3] || null, date: f[4] || null,
          subject: f[5] || null, body: (f.slice(6).join('\x1f') || '').trim(),
          files,
        }, null, 2));
      },
    },
    {
      name: 'git_tag_info', description: 'Show structured info for a tag (type, object/target commit, date, subject).',
      inputSchema: { type: 'object', properties: { tag: { type: 'string' } }, required: ['tag'] },
      handler: async (a) => {
        const tag = String((a && a.tag) || '').trim();
        if (!tag || tag.startsWith('-') || !/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,127}$/.test(tag)) return errResult('valid tag name is required');
        const fmt = '%(refname:short)%09%(objecttype)%09%(objectname)%09%(*objectname)%09%(creatordate:iso8601)%09%(subject)';
        const r = await runGit(cwd, ['for-each-ref', '--format=' + fmt, 'refs/tags/' + tag], 15000);
        if (!r.ok) return output(r, '(tag lookup failed)');
        const line = (r.stdout || '').split(/\r?\n/).filter(Boolean)[0];
        if (!line) {
          const listRes = await runGit(cwd, ['tag', '--list'], 10000);
          const tags = String(listRes.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
          const hint = tags.length ? ' (available tags: ' + tags.slice(0, 15).join(', ') + (tags.length > 15 ? ', ...' : '') + ')' : ' (this repository has no tags yet; create one with git_own_tag_create)';
          return errResult('tag not found: ' + tag + hint);
        }
        const parts = line.split('\t');
        return text(JSON.stringify({
          ok: true, tag: parts[0] || tag, type: parts[1] || null,
          object: parts[2] || null, target: parts[3] || parts[2] || null,
          date: parts[4] || null, subject: parts.slice(5).join('\t') || null,
          annotated: parts[1] === 'tag',
        }, null, 2));
      },
    },
    {
      name: 'git_branch_contains', description: 'List local branches containing a ref (default HEAD), marking the current branch.',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' } } },
      handler: async (a) => {
        const ref = refOk((a && a.ref) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        const r = await runGit(cwd, ['branch', '--contains', ref, '--format=%(refname:short)'], 15000);
        if (!r.ok) return output(r, '(no branches)');
        const curRes = await runGit(cwd, ['branch', '--show-current'], 10000);
        const currentName = (curRes.stdout || '').trim() || null;
        const branches = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const name = l.startsWith('* ') ? l.slice(2).trim() : l.replace(/^\*\s*/, ''); return { name, current: currentName != null && name === currentName }; });
        return text(JSON.stringify({ ok: true, ref, count: branches.length, branches }, null, 2));
      },
    },
    {
      name: 'git_rev_count', description: 'Count commits (rev-list --count) for HEAD or a from..to range.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } },
      handler: async (a) => {
        const to = refOk((a && a.to) || 'HEAD');
        if (!to) return errResult('invalid to ref');
        let range = to;
        if (a && a.from) {
          const from = refOk(a.from);
          if (!from) return errResult('invalid from ref');
          range = from + '..' + to;
        }
        const r = await runGit(cwd, ['rev-list', '--count', range], 15000);
        if (!r.ok) return output(r, '(no commits)');
        const count = Number((r.stdout || '').trim());
        return text(JSON.stringify({ ok: true, range, count: Number.isFinite(count) ? count : null }));
      },
    },
    {
      name: 'git_show', description: 'Show a git object/commit (default HEAD).',
      inputSchema: { type: 'object', properties: { ref: { type: 'string' }, object: { type: 'string' } } },
      handler: async (a) => {
        const raw = (a && (a.ref || a.object)) || 'HEAD';
        const ref = refOk(raw);
        if (!ref) return errResult('invalid ref');
        return output(await runGit(cwd, ['show', '--no-color', ref]), '(empty)');
      },
    },
    {
      name: 'git_diff_stats', description: 'Diff statistics (--stat or --numstat) between refs or working tree; returns parsed rows and totals.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, staged: { type: 'boolean' }, numstat: { type: 'boolean' }, path: { type: 'string' } } },
      handler: async (a) => {
        const args = ['diff', '--no-color', a && a.numstat ? '--numstat' : '--stat'];
        if (a && a.staged === true) args.push('--staged');
        if (a && a.from) { const f = refOk(a.from); if (!f) return errResult('invalid from ref'); args.push(f); }
        if (a && a.to) { const t = refOk(a.to); if (!t) return errResult('invalid to ref'); args.push(t); }
        if (a && a.path) args.push('--', String(a.path));
        const r = await runGit(cwd, args);
        if (!r.ok) return errResult(cap((r.stderr || r.stdout || 'git diff stats failed').trim()));
        const rows = [];
        let added = 0, removed = 0;
        for (const line of (r.stdout || '').split(/\r?\n/)) {
          if (a && a.numstat) {
            const m = line.match(/^(\d+)\t(\d+)\t(.+)$/);
            if (m) { const addN = Number(m[1]), delN = Number(m[2]); added += addN; removed += delN; rows.push({ file: m[3], added: addN, removed: delN }); }
          } else {
            const m = line.match(/^\s*(.+?)\s*\|\s*(\d+)\s*([+-]*)$/);
            if (m) {
              const plus = (m[3].match(/\+/g) || []).length, minus = (m[3].match(/-/g) || []).length;
              rows.push({ file: m[1].trim(), changes: Number(m[2]), plus, minus });
            }
          }
        }
        const summary = (r.stdout || '').split(/\r?\n/).filter((l) => /files? changed|insertions?|deletions?/.test(l)).slice(-1)[0] || '';
        return text(JSON.stringify({ ok: true, mode: a && a.numstat ? 'numstat' : 'stat', rows, files: rows.length, ...(a && a.numstat ? { added, removed } : { summary: summary.trim() }), raw: cap((r.stdout || '').trim(), 12000) }, null, 2));
      },
    },
    {
      name: 'git_file_at_rev', description: 'Read a file at a specific git revision (git show rev:path). Read-only.',
      inputSchema: { type: 'object', properties: { rev: { type: 'string' }, path: { type: 'string' }, maxBytes: { type: 'number' } }, required: ['path'] },
      handler: async (a) => {
        const rev = refOk((a && a.rev) || 'HEAD');
        if (!rev) return errResult('invalid rev');
        const rel = repoRel(cwd, String((a && a.path) || ''));
        if (!rel || rel.startsWith('..') || rel.startsWith('-')) return errResult('invalid path');
        const r = await runGit(cwd, ['show', rev + ':' + rel]);
        if (!r.ok) return errResult(cap((r.stderr || 'git show failed').trim()));
        const maxBytes = Math.min(Math.max(Number(a && a.maxBytes) || 200000, 1000), 2000000);
        const buf = Buffer.from(r.stdout, 'utf8');
        const truncated = buf.length > maxBytes;
        return text(JSON.stringify({ ok: true, rev, path: rel, bytes: buf.length, truncated, content: buf.slice(0, maxBytes).toString('utf8') + (truncated ? '\n...[truncated]' : '') }, null, 2));
      },
    },
    {
      name: 'git_changed_files', description: 'List changed files with status between two refs, since a ref, or in the working tree (--name-status). Read-only.',
      inputSchema: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' }, staged: { type: 'boolean' }, path: { type: 'string' }, status: { type: 'string' } } },
      handler: async (a) => {
        const args = ['diff', '--no-color', '--name-status'];
        if (a && a.staged === true) args.push('--staged');
        if (a && a.from) { const f = refOk(a.from); if (!f) return errResult('invalid from ref'); args.push(f); }
        if (a && a.to) { const t = refOk(a.to); if (!t) return errResult('invalid to ref'); args.push(t); }
        if (a && a.path) args.push('--', String(a.path));
        const r = await runGit(cwd, args);
        if (!r.ok) return errResult(cap((r.stderr || 'git diff name-status failed').trim()));
        let files = (r.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => {
          const [code, ...rest] = line.split('\t');
          return { status: code, file: rest.join('\t') };
        });
        if (a && a.status) files = files.filter((f) => f.status.startsWith(String(a.status).toUpperCase()));
        return text(JSON.stringify({ ok: true, total: files.length, files }, null, 2));
      },
    },
    {
      name: 'git_fetch', description: 'Fetch refs from a git remote (no credentials in output). Confirm-gated in interactive mode.',
      inputSchema: { type: 'object', properties: { remote: { type: 'string' }, prune: { type: 'boolean' }, tags: { type: 'boolean' }, timeoutMs: { type: 'number' } } },
      handler: async (a) => {
        const remote = refOk((a && a.remote) || 'origin');
        if (!remote || !/^[A-Za-z0-9._-]+$/.test(remote)) return errResult('invalid remote name');
        const args = ['fetch', '--no-tags'];
        if (a && a.prune === true) args.push('--prune');
        if (a && a.tags === true) args.push('--tags');
        args.push(remote);
        const r = await runGit(cwd, args, Math.min(Math.max(Number(a && a.timeoutMs) || 60000, 1000), 300000));
        return output(r, 'fetched ' + remote);
      },
    },
    {
      name: 'git_stash_save', description: 'Stash working-tree changes with optional message and --include-untracked. Confirm-gated in interactive mode.',
      inputSchema: { type: 'object', properties: { message: { type: 'string' }, includeUntracked: { type: 'boolean' } } },
      handler: async (a) => {
        const args = ['stash', 'push'];
        if (a && a.includeUntracked === true) args.push('--include-untracked');
        const msg = String((a && a.message) || '').replace(/[\r\n]+/g, ' ').trim();
        if (msg) args.push('-m', msg.slice(0, 200));
        const r = await runGit(cwd, args);
        return output(r, 'No local changes to save');
      },
    },
    {
      name: 'git_branch_delete', description: 'Delete a local branch with safe -d (refuses current branch and unmerged branches). Confirm-gated in interactive mode.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, force: { type: 'boolean' } } },
      handler: async (a) => {
        const name = String((a && a.name) || '').trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || name.includes('..') || name.endsWith('.lock') || name.endsWith('/')) return errResult('invalid branch name');
        const cur = await runGit(cwd, ['branch', '--show-current'], 10000);
        if (cur.ok && cur.stdout.trim() === name) return errResult('cannot delete the current branch: ' + name);
        const r = await runGit(cwd, ['branch', a && a.force === true ? '-D' : '-d', '--', name]);
        return output(r, 'deleted branch ' + name);
      },
    },
    {
      name: 'git_tag_create', description: 'Create a lightweight or annotated git tag at a ref (default HEAD). Confirm-gated in interactive mode.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, ref: { type: 'string' }, message: { type: 'string' } } },
      handler: async (a) => {
        const name = String((a && a.name) || '').trim();
        if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) || name.includes('..') || name.endsWith('.lock') || name.endsWith('/')) return errResult('invalid tag name');
        const ref = refOk((a && a.ref) || 'HEAD');
        if (!ref) return errResult('invalid ref');
        const msg = String((a && a.message) || '').replace(/[\r\n]+/g, ' ').trim();
        const args = ['tag'];
        if (msg) args.push('-a', '-m', msg.slice(0, 200));
        args.push('--', name, ref);
        const r = await runGit(cwd, args);
        return output(r, 'created tag ' + name + ' at ' + ref);
      },
    },
  ];
  function prompts() {
    return [
      { name: 'review_changes', description: 'Review uncommitted/staged changes for bugs, risks and clarity (read-only)', arguments: [] },
      { name: 'commit_message', description: 'Draft a conventional commit message from the staged diff (does not commit)', arguments: [] },
    ];
  }
  async function getPrompt(name, args) {
    if (name === 'review_changes') {
      const text = 'Review the current uncommitted changes using Marina git tools:\n\n1. git_status to see changed files.\n2. git_diff_staged and git_diff for the actual changes.\n3. Report bugs, security risks, and unclear code with file/line references, grouped by severity.\nThis is read-only: do not commit or push.';
      return { description: 'Guided review of current git changes', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    if (name === 'commit_message') {
      const text = 'Draft a commit message for the staged changes using Marina git tools:\n\n1. git_diff_staged to read exactly what is staged (if nothing is staged, say so and stop).\n2. Write a short conventional-commit subject (feat/fix/docs/test/chore: …) plus a brief body explaining why.\n3. Show the message and the git add/commit commands — do not run them unless the user asks.';
      return { description: 'Draft a conventional commit message from the staged diff', messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    return null;
  }
  return { id: 'git-own', tools, cwd, prompts, getPrompt };
}

module.exports = { createGitAdapter, runGit };
