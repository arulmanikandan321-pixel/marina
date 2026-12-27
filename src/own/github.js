'use strict';
/**
 * GitHub own adapter (Marina, MIT, zero dependencies).
 * REST API wrapper covering the former 26 external server tools plus additional
 * read/write tools and MCP resources. Works keyless for public read-only calls;
 * set GITHUB_PERSONAL_ACCESS_TOKEN (or GITHUB_TOKEN) for authenticated access.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { text, errResult } = require('./filesystem');
const VERSION = require('../../package.json').version;

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function envOf(ctx, cfg) { return { ...(ctx && ctx.env ? ctx.env : {}), ...(cfg && cfg.envVars ? cfg.envVars : {}) }; }
function str(desc) { return { type: 'string', description: desc }; }
function num(desc) { return { type: 'number', description: desc }; }
function bool(desc) { return { type: 'boolean', description: desc }; }
function obj(desc) { return { type: 'object', description: desc }; }
function arr(desc) { return { type: 'array', description: desc }; }
function repoUrl(owner, repo) { return '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo); }
function encodePath(p) {
  const parts = String(p || '').split('/').filter((s) => s !== '');
  for (const seg of parts) {
    if (seg === '.' || seg === '..' || seg.includes('\\') || seg.includes('\u0000')) throw new Error('invalid GitHub path segment: ' + seg);
  }
  return parts.map(encodeURIComponent).join('/');
}
function encodeRef(branch) {
  const parts = String(branch || '').split('/');
  for (const seg of parts) {
    if (seg === '.' || seg === '..' || seg.includes('\\') || seg.includes('\u0000')) throw new Error('invalid GitHub ref segment: ' + seg);
  }
  return parts.map(encodeURIComponent).join('/');
}

function redactToken(text, tok) {
  const s = String(text == null ? '' : text);
  return tok ? s.split(String(tok)).join('[redacted]') : s;
}
async function readCappedText(res, maxBytes) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const t = await res.text();
    return { text: t.length > maxBytes ? t.slice(0, maxBytes) : t, truncated: t.length > maxBytes };
  }
  const reader = res.body.getReader();
  const chunks = []; let total = 0; let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const u8 = value instanceof Uint8Array ? value : Buffer.from(value);
      if (total + u8.length > maxBytes) {
        const remain = maxBytes - total;
        if (remain > 0) chunks.push(Buffer.from(u8.subarray(0, remain)));
        total = maxBytes; truncated = true;
        try { await reader.cancel(); } catch (_) { /* ignore */ }
        break;
      }
      chunks.push(Buffer.from(u8)); total += u8.length;
    }
  } finally { try { reader.releaseLock(); } catch (_) { /* ignore */ } }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

function safeRepoSegment(s) {
  const v = String(s || '');
  return /^[A-Za-z0-9_.-]+$/.test(v) && v !== '.' && v !== '..' && !v.includes('..');
}
function parseRepoArgs(a) {
  a = a || {};
  let owner = a.owner || a.org || a.organization || '';
  let repo = a.repo || a.repository || '';
  if ((!owner || !repo) && typeof a.repository === 'string' && a.repository.includes('/')) {
    const parts = a.repository.split('/');
    owner = owner || parts[0]; repo = repo || parts.slice(1).join('/');
  }
  owner = String(owner || '').trim();
  repo = String(repo || '').trim();
  if (typeof owner !== 'string' || typeof repo !== 'string') return null;
  if (!safeRepoSegment(owner) || !safeRepoSegment(repo)) return null;
  return { owner: owner, repo: repo };
}
function qsOf(query) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(query || {})) {
    if (v === undefined || v === null || v === '') continue;
    u.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = u.toString();
  return s ? '?' + s : '';
}

function defaultRepoFromDir(dir) {
  if (!dir) return null;
  try {
    const r = spawnSync('git', ['config', '--get', 'remote.origin.url'], { cwd: dir, encoding: 'utf8', timeout: 2500, windowsHide: true });
    if (r && !r.error && r.status === 0 && r.stdout) {
      const m = String(r.stdout).trim().match(/github\.com[:/]+([^/]+)\/([^/#]+?)(?:\.git)?$/i);
      if (m) return m[1] + '/' + m[2].replace(/\.git$/i, '');
    }
  } catch (_) { /* ignore */ }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    const u = typeof pkg.repository === 'string' ? pkg.repository : (pkg.repository && pkg.repository.url);
    if (u) { const m = String(u).match(/github\.com[:/]+([^/]+)\/([^/#]+?)(?:\.git)?$/i); if (m) return m[1] + '/' + m[2].replace(/\.git$/i, ''); }
  } catch (_) { /* ignore */ }
  return null;
}
function normalizeRepoList(value) {
  const items = Array.isArray(value) ? value : String(value || '').split(/[,\n]+/);
  const out = [];
  for (const raw of items) {
    const s = String(raw || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '');
    const m = s.match(/^([^/]+)\/([^/]+)$/);
    if (m && safeRepoSegment(m[1]) && safeRepoSegment(m[2])) out.push(m[1] + '/' + m[2]);
  }
  return out;
}

const DOC_RESOURCES = [
  { key: 'docs/rest-search', name: 'GitHub REST search guide', description: 'Search qualifiers and endpoints for repositories, code, issues, commits and users.', mimeType: 'text/markdown', body: '# GitHub search\n\nEndpoints: GET /search/repositories?q=, /search/code?q=, /search/issues?q=, /search/commits?q=, /search/users?q=.\nUseful qualifiers: repo:owner/name, org:name, user:name, language:ts, stars:>100, fork:false, is:issue, is:pr, state:open, label:bug, author:name, created:>=2025-01-01.\nPaginate with per_page (max 100) + page; responses include total_count and incomplete_results.' },
  { key: 'docs/rest-repositories', name: 'GitHub repositories API guide', description: 'Repository, contents, branches, commits, releases, tags and contributors endpoints.', mimeType: 'text/markdown', body: '# Repositories API\n\n- GET /repos/{owner}/{repo} — metadata\n- GET /repos/{owner}/{repo}/contents/{path}?ref= — files or directory listing (base64 content)\n- PUT /repos/{owner}/{repo}/contents/{path} — create/update file (message, base64 content, sha for updates, branch)\n- GET /repos/{owner}/{repo}/branches, /branches/{branch}\n- GET /repos/{owner}/{repo}/commits?path=&sha=, /commits/{ref}\n- GET /repos/{owner}/{repo}/releases, /releases/latest\n- GET /repos/{owner}/{repo}/tags, /contributors, /languages\n- POST /repos/{owner}/{repo}/forks, /user/repos (create repository)' },
  { key: 'docs/rest-issues-prs', name: 'GitHub issues and pull requests guide', description: 'Issue, comment, pull request, review, status and merge endpoints.', mimeType: 'text/markdown', body: '# Issues & Pull Requests\n\nIssues: GET/POST /repos/{owner}/{repo}/issues, GET/PATCH /issues/{number}, GET/POST /issues/{number}/comments.\nPull requests: GET/POST /repos/{owner}/{repo}/pulls, GET/PATCH /pulls/{number}, GET /pulls/{number}/files, /commits, /comments, /reviews, POST /reviews, PUT /pulls/{number}/merge, PUT /pulls/{number}/update-branch.\nStatus: GET /repos/{owner}/{repo}/commits/{ref}/status.\nUse state=open|closed, labels, head, base, per_page, page for filtering. Mutating calls require a token with repo scope.' },
  { key: 'docs/rest-actions', name: 'GitHub Actions API guide', description: 'Workflow listing, run inspection and workflow_dispatch triggering.', mimeType: 'text/markdown', body: '# Actions API\n\n- GET /repos/{owner}/{repo}/actions/workflows — workflows in repo\n- GET /repos/{owner}/{repo}/actions/runs?branch=&event=&status=&workflow_id= — workflow runs\n- GET /repos/{owner}/{repo}/actions/runs/{run_id} — run details with jobs link\n- POST /repos/{owner}/{repo}/actions/workflows/{workflow_id}/dispatches — body: {ref, inputs}\nWorkflow id may be a numeric id or filename such as ci.yml.' },
  { key: 'docs/rest-auth', name: 'GitHub authentication and token scopes', description: 'Optional PAT setup, fine-grained token scopes and keyless public access.', mimeType: 'text/markdown', body: '# Authentication\n\nPublic read-only endpoints work without a token (60 requests/hour per IP). Set GITHUB_PERSONAL_ACCESS_TOKEN (or GITHUB_TOKEN) in Marina Security & env to unlock 5,000 requests/hour, private repos and write operations. Classic tokens need repo/public_repo, workflow and notifications scopes. Fine-grained tokens need repository contents/issues/pull requests/actions permissions. Marina sends Authorization: Bearer <token> to https://api.github.com only.' },
  { key: 'docs/rest-rate-limits', name: 'GitHub API rate limits guide', description: 'How to inspect GitHub API rate-limit status and handle 403/429 responses.', mimeType: 'text/markdown', body: '# Rate limits\n\nCall github_get_rate_limit (GET /rate_limit, never counted against quota) to read remaining core/search/graphql limits and reset times. GitHub returns HTTP 403 or 429 with X-RateLimit-Remaining: 0 when exhausted; back off until X-RateLimit-Reset (Unix seconds) or use a token for a higher quota.' },
  { key: 'docs/mcp-tools', name: 'Marina GitHub tools reference', description: 'List of GitHub tools exposed by the Marina GitHub adapter.', mimeType: 'text/markdown', body: '# Marina GitHub adapter tools\n\nRepositories & code: github_search_repositories, github_get_repository, github_get_file_contents, github_create_or_update_file, github_delete_file, github_push_files, github_get_readme, github_get_tree, github_list_branches, github_get_branch, github_create_branch, github_delete_branch, github_list_commits, github_get_commit, github_compare_commits, github_list_tags, github_list_releases, github_get_latest_release, github_create_release, github_list_contributors, github_get_languages, github_fork_repository, github_create_repository.\nIssues & PRs: github_list_issues, github_get_issue, github_create_issue, github_update_issue, github_add_issue_comment, github_list_issue_comments, github_list_labels, github_list_pull_requests, github_get_pull_request, github_create_pull_request, github_update_pull_request, github_get_pull_request_files, github_get_pull_request_status, github_get_pull_request_comments, github_get_pull_request_reviews, github_create_pull_request_review, github_merge_pull_request, github_update_pull_request_branch, github_list_pull_requests_commits.\nSearch & users: github_search_code, github_search_issues, github_search_users, github_search_commits, github_get_authenticated_user, github_get_user, github_list_user_repos, github_list_org_repos.\nActions & account: github_list_workflows, github_list_workflow_runs, github_get_workflow_run, github_trigger_workflow, github_list_gists, github_get_gist, github_create_gist, github_list_notifications, github_get_rate_limit.' },
];
const DOC_MAP = new Map(DOC_RESOURCES.map((d) => [d.key, d]));

const REPO_RESOURCE_DEFS = [
  { key: 'metadata', label: 'Repository metadata', desc: 'Description, stars, forks, default branch, topics and URLs.', mime: 'application/json' },
  { key: 'readme', label: 'README', desc: 'Repository README rendered from GitHub contents API.', mime: 'text/markdown' },
  { key: 'languages', label: 'Languages', desc: 'Language byte counts for the repository.', mime: 'application/json' },
  { key: 'contributors', label: 'Contributors', desc: 'Top contributors with commit counts.', mime: 'application/json' },
  { key: 'issues', label: 'Open issues', desc: 'Latest 30 open issues (with labels and assignees).', mime: 'application/json' },
  { key: 'pulls', label: 'Open pull requests', desc: 'Latest 30 open pull requests.', mime: 'application/json' },
  { key: 'branches', label: 'Branches', desc: 'Repository branches with head commit SHAs.', mime: 'application/json' },
  { key: 'releases', label: 'Releases', desc: 'Recent releases with tags, names and assets summary.', mime: 'application/json' },
  { key: 'commits', label: 'Recent commits', desc: 'Latest 30 commits on the default branch.', mime: 'application/json' },
  { key: 'workflows', label: 'Workflows', desc: 'GitHub Actions workflows configured in the repository.', mime: 'application/json' },
];

function createGithubOwnAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const projectDir = (ctx && ctx.projectDir) || process.cwd();
  const baseUrl = String(cfg.apiBase || 'https://api.github.com').replace(/\/+$/, '');
  let baseError = null;
  try {
    const bu = new URL(baseUrl);
    if (bu.protocol !== 'https:' && !(bu.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(bu.hostname))) baseError = 'GitHub apiBase must use https (http is allowed only for loopback)';
    if (bu.username || bu.password) baseError = 'GitHub apiBase must not contain credentials';
  } catch (_) { baseError = 'invalid GitHub apiBase URL'; }

  function token() {
    const e = envOf(ctx, cfg);
    return cfg.token || e.GITHUB_PERSONAL_ACCESS_TOKEN || e.GITHUB_TOKEN || process.env.GITHUB_PERSONAL_ACCESS_TOKEN || process.env.GITHUB_TOKEN || '';
  }
  async function api(method, pathname, opts = {}) {
    if (baseError) return { ok: false, error: baseError };
    if (!/^\//.test(String(pathname || ''))) return { ok: false, error: 'invalid GitHub API path' };
    const url = baseUrl + pathname + qsOf(opts.query);
    const headers = {
      accept: opts.accept || 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'marina-github-own/' + VERSION,
    };
    const tok = token();
    if (tok && /[\r\n\0]/.test(tok)) return { ok: false, error: 'GitHub token contains invalid header characters' };
    if (tok) headers.authorization = 'Bearer ' + tok;
    let body;
    if (opts.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.body); }
    const ac = new AbortController();
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || (cfg.timeoutMs || 20000), 2000), 60000);
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, { method: method || 'GET', headers, body, signal: ac.signal });
      const capped = await readCappedText(res, 2 * 1024 * 1024);
      const raw = capped.text;
      const ct = String(res.headers.get('content-type') || '');
      let data = raw;
      if (ct.includes('json') || /^[\s]*[[{]/.test(raw)) { try { data = JSON.parse(raw); } catch (_) { data = raw; } }
      if (!res.ok) {
        let msg = data && typeof data === 'object' && data.message ? data.message : (typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300));
        if (Array.isArray(data) && data[0] && data[0].message) msg = data[0].message;
        msg = redactToken(String(msg), tok);
        const authHint = (res.status === 401 || res.status === 403) && !tok ? ' (set GITHUB_PERSONAL_ACCESS_TOKEN for authenticated access)' : '';
        return { ok: false, status: res.status, error: 'GitHub API HTTP ' + res.status + ': ' + msg + authHint, data };
      }
      return { ok: true, status: res.status, data, headers: res.headers, ...(capped.truncated ? { truncated: true } : {}) };
    } catch (e) {
      const baseMsg = (e && e.name === 'AbortError') ? 'timeout' : (e && e.message ? e.message : String(e));
      const causeMsg = e && e.cause && e.cause.message ? ' (' + e.cause.message + ')' : '';
      return { ok: false, error: 'GitHub request failed: ' + redactToken(baseMsg + causeMsg, tok) };
    } finally { clearTimeout(timer); }
  }
  function needRepo(a) {
    const r = parseRepoArgs(a);
    if (!r) throw new Error('owner and repo (or repository "owner/name") are required');
    return r;
  }
  function decodeContents(data) {
    if (Array.isArray(data)) {
      return data.map((x) => ({ name: x.name, path: x.path, type: x.type, sha: x.sha, size: x.size, html_url: x.html_url }));
    }
    if (data && typeof data === 'object' && data.encoding === 'base64' && typeof data.content === 'string' && Number(data.size || 0) <= 1000000) {
      let content = '';
      try { content = Buffer.from(data.content.replace(/\s+/g, ''), 'base64').toString('utf8'); } catch (_) { content = ''; }
      return { name: data.name, path: data.path, sha: data.sha, size: data.size, type: data.type, html_url: data.html_url, encoding: 'utf8', content };
    }
    return data;
  }
  function wrap(handler) { return async (args) => { try { return await handler(args || {}); } catch (e) { return errResult(e && e.message ? e.message : String(e)); } }; }
  function fail(r) { return errResult(r.error || 'GitHub request failed'); }
  function ok(r) { return jsonText(r.data); }

  const repoOnly = { type: 'object', properties: { owner: str('Repository owner / organization'), repo: str('Repository name') }, required: ['owner', 'repo'] };
  const repoPaging = { type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), per_page: num('Items per page (1-100)'), page: num('Page number') }, required: ['owner', 'repo'] };

  const tools = [];
  const add = (name, description, inputSchema, handler) => tools.push({ name, description, inputSchema, handler: wrap(handler) });

  // Search
  add('search_repositories', 'Search GitHub repositories with query qualifiers.', {
    type: 'object', properties: { query: str('Search query (e.g. "mcp server language:typescript")'), sort: str('stars|forks|help-wanted-issues|updated'), order: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['query'],
  }, async (a) => { const r = await api('GET', '/search/repositories', { query: { q: a.query, sort: a.sort, order: a.order, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('search_code', 'Search code across GitHub repositories.', {
    type: 'object', properties: { query: str('Search query (e.g. "router language:javascript repo:owner/name")'), sort: str('indexed|best-match'), order: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['query'],
  }, async (a) => { const r = await api('GET', '/search/code', { query: { q: a.query, sort: a.sort, order: a.order, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('search_issues', 'Search issues and pull requests across GitHub.', {
    type: 'object', properties: { query: str('Issue search query'), sort: str('comments|reactions|created|updated|interactions'), order: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['query'],
  }, async (a) => { const r = await api('GET', '/search/issues', { query: { q: a.query, sort: a.sort, order: a.order, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('search_users', 'Search GitHub users and organizations.', {
    type: 'object', properties: { query: str('User search query'), sort: str('followers|repositories|joined'), order: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['query'],
  }, async (a) => { const r = await api('GET', '/search/users', { query: { q: a.query, sort: a.sort, order: a.order, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('search_commits', 'Search commits across GitHub repositories.', {
    type: 'object', properties: { query: str('Commit search query'), sort: str('author-date|committer-date'), order: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['query'],
  }, async (a) => { const r = await api('GET', '/search/commits', { accept: 'application/vnd.github.cloak-preview+json', query: { q: a.query, sort: a.sort, order: a.order, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });

  // Repositories
  add('get_repository', 'Get metadata for a GitHub repository.', repoOnly, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo)); return r.ok ? ok(r) : fail(r); });
  add('create_repository', 'Create a new GitHub repository for the authenticated user.', {
    type: 'object', properties: { name: str('Repository name'), description: str('Description'), private: bool('Private repository'), auto_init: bool('Initialize with README'), homepage: str('Homepage URL'), topics: arr('Topic names') }, required: ['name'],
  }, async (a) => { const body = { name: a.name, description: a.description, private: !!a.private, auto_init: !!a.auto_init, homepage: a.homepage }; if (Array.isArray(a.topics)) body.topics = a.topics; const r = await api('POST', '/user/repos', { body }); return r.ok ? ok(r) : fail(r); });
  add('fork_repository', 'Fork a repository to your account or an organization.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), organization: str('Optional target organization') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = a.organization ? { organization: a.organization } : {}; const r = await api('POST', repoUrl(owner, repo) + '/forks', { body }); return r.ok ? ok(r) : fail(r); });
  add('get_file_contents', 'Get file or directory contents from a GitHub repository.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), path: str('File or directory path (blank for repo root)'), ref: str('Branch, tag or commit SHA') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const p = encodePath(a.path); const r = await api('GET', repoUrl(owner, repo) + '/contents' + (p ? '/' + p : ''), { query: { ref: a.ref } }); return r.ok ? jsonText(decodeContents(r.data)) : fail(r); });
  add('create_or_update_file', 'Create or update a file in a GitHub repository (plain text content; auto-fetches sha when updating if omitted).', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), path: str('File path'), message: str('Commit message'), content: str('File content (plain text)'), branch: str('Target branch'), sha: str('Existing blob sha for update') }, required: ['owner', 'repo', 'path', 'message', 'content'],
  }, async (a) => {
    const { owner, repo } = needRepo(a); const p = encodePath(a.path); if (!p) throw new Error('path is required');
    let sha = a.sha;
    if (!sha) {
      const existing = await api('GET', repoUrl(owner, repo) + '/contents/' + p, { query: { ref: a.branch } });
      if (existing.ok && existing.data && !Array.isArray(existing.data) && existing.data.sha) sha = existing.data.sha;
    }
    const body = { message: a.message, content: Buffer.from(String(a.content), 'utf8').toString('base64') };
    if (sha) body.sha = sha; if (a.branch) body.branch = a.branch;
    const r = await api('PUT', repoUrl(owner, repo) + '/contents/' + p, { body });
    return r.ok ? ok(r) : fail(r);
  });
  add('delete_file', 'Delete a file from a GitHub repository via a commit.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), path: str('File path'), message: str('Commit message'), sha: str('Blob sha (auto-fetched when omitted)'), branch: str('Target branch') }, required: ['owner', 'repo', 'path', 'message'],
  }, async (a) => {
    const { owner, repo } = needRepo(a); const p = encodePath(a.path); if (!p) throw new Error('path is required');
    let sha = a.sha;
    if (!sha) { const existing = await api('GET', repoUrl(owner, repo) + '/contents/' + p, { query: { ref: a.branch } }); if (existing.ok && existing.data && !Array.isArray(existing.data)) sha = existing.data.sha; }
    if (!sha) throw new Error('file sha is required to delete ' + a.path);
    const body = { message: a.message, sha }; if (a.branch) body.branch = a.branch;
    const r = await api('DELETE', repoUrl(owner, repo) + '/contents/' + p, { body });
    return r.ok ? jsonText({ ok: true, status: r.status, data: r.data }) : fail(r);
  });
  add('push_files', 'Create a single commit updating multiple files using the Git Data API.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), branch: str('Target branch'), message: str('Commit message'), files: arr('Array of { path, content } objects') }, required: ['owner', 'repo', 'branch', 'message', 'files'],
  }, async (a) => {
    const { owner, repo } = needRepo(a);
    if (!Array.isArray(a.files) || !a.files.length) throw new Error('files array is required');
    const branch = String(a.branch);
    const refRes = await api('GET', repoUrl(owner, repo) + '/git/ref/heads/' + encodeRef(branch));
    if (!refRes.ok) return fail(refRes);
    const headSha = refRes.data && refRes.data.object && refRes.data.object.sha;
    if (!headSha) return errResult('branch head sha not found for ' + branch);
    const commitRes = await api('GET', repoUrl(owner, repo) + '/git/commits/' + headSha);
    if (!commitRes.ok) return fail(commitRes);
    const baseTree = commitRes.data && commitRes.data.tree && commitRes.data.tree.sha;
    if (!baseTree) return errResult('base tree sha not found');
    const treeEntries = [];
    for (const f of a.files) {
      if (!f || !f.path) return errResult('each file needs a path');
      const segs = String(f.path).replace(/\\/g, '/').replace(/^\/+/, '').split('/').filter(Boolean);
      if (!segs.length || segs.some((s) => s === '.' || s === '..' || s.includes('\u0000'))) return errResult('invalid file path: ' + f.path);
      treeEntries.push({ path: segs.join('/'), mode: '100644', type: 'blob', content: f.content == null ? '' : String(f.content) });
    }
    const treeRes = await api('POST', repoUrl(owner, repo) + '/git/trees', { body: { base_tree: baseTree, tree: treeEntries } });
    if (!treeRes.ok) return fail(treeRes);
    const newCommitRes = await api('POST', repoUrl(owner, repo) + '/git/commits', { body: { message: a.message, tree: treeRes.data.sha, parents: [headSha] } });
    if (!newCommitRes.ok) return fail(newCommitRes);
    const updateRes = await api('PATCH', repoUrl(owner, repo) + '/git/refs/heads/' + encodeRef(branch), { body: { sha: newCommitRes.data.sha, force: false } });
    if (!updateRes.ok) return fail(updateRes);
    return jsonText({ ok: true, branch, commit: { sha: newCommitRes.data.sha, message: a.message, files: treeEntries.length } });
  });
  add('get_readme', 'Get the README of a GitHub repository as markdown/text.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), ref: str('Optional ref') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/readme', { query: { ref: a.ref } }); if (!r.ok) return fail(r); const d = decodeContents(r.data); return text(d && typeof d.content === 'string' ? d.content : JSON.stringify(d, null, 2)); });
  add('get_tree', 'Get a git tree recursively from a repository (branch or tree SHA).', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), tree_sha: str('Branch name or tree SHA'), recursive: bool('Recursive (default true)') }, required: ['owner', 'repo', 'tree_sha'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/git/trees/' + encodeURIComponent(a.tree_sha), { query: { recursive: a.recursive === false ? undefined : 1 } }); return r.ok ? ok(r) : fail(r); });

  // Branches
  add('list_branches', 'List branches in a GitHub repository.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), protected: bool('Filter protected branches'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/branches', { query: { protected: a.protected, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_branch', 'Get details for one branch.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), branch: str('Branch name') }, required: ['owner', 'repo', 'branch'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/branches/' + encodeRef(a.branch)); return r.ok ? ok(r) : fail(r); });
  add('create_branch', 'Create a new branch from an existing branch or commit SHA.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), branch: str('New branch name'), from: str('Source branch (default main)'), sha: str('Source commit SHA (overrides from)') }, required: ['owner', 'repo', 'branch'],
  }, async (a) => {
    const { owner, repo } = needRepo(a);
    let sha = a.sha;
    if (!sha) { const from = a.from || 'main'; const ref = await api('GET', repoUrl(owner, repo) + '/git/ref/heads/' + encodeRef(from)); if (!ref.ok) return fail(ref); sha = ref.data && ref.data.object && ref.data.object.sha; }
    if (!sha) return errResult('could not resolve source sha');
    const r = await api('POST', repoUrl(owner, repo) + '/git/refs', { body: { ref: 'refs/heads/' + a.branch, sha } });
    return r.ok ? ok(r) : fail(r);
  });
  add('delete_branch', 'Delete a branch from a GitHub repository.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), branch: str('Branch name') }, required: ['owner', 'repo', 'branch'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('DELETE', repoUrl(owner, repo) + '/git/refs/heads/' + encodeRef(a.branch)); return r.ok ? jsonText({ ok: true, status: r.status }) : fail(r); });

  // Commits / releases / tags / contributors
  add('list_commits', 'List commits on a repository branch or path.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), sha: str('Branch/tag/SHA'), path: str('Only commits touching path'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/commits', { query: { sha: a.sha, path: a.path, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_commit', 'Get a single commit with files and stats.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), ref: str('Commit SHA or branch') }, required: ['owner', 'repo', 'ref'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/commits/' + encodeRef(a.ref)); return r.ok ? ok(r) : fail(r); });
  add('compare_commits', 'Compare two commits/branches (base...head).', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), base: str('Base ref'), head: str('Head ref') }, required: ['owner', 'repo', 'base', 'head'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/compare/' + encodeRef(a.base) + '...' + encodeRef(a.head)); return r.ok ? ok(r) : fail(r); });
  add('list_tags', 'List tags in a repository.', repoPaging, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/tags', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('list_releases', 'List releases in a repository.', repoPaging, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/releases', { query: { per_page: clamp(a.per_page || 20, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_latest_release', 'Get the latest release of a repository.', repoOnly, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/releases/latest'); return r.ok ? ok(r) : fail(r); });
  add('create_release', 'Create a GitHub release for a tag.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), tag_name: str('Tag name'), target_commitish: str('Commitish (default default branch)'), name: str('Release title'), body: str('Release notes'), draft: bool('Draft'), prerelease: bool('Prerelease'), generate_release_notes: bool('Auto-generate notes') }, required: ['owner', 'repo', 'tag_name'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { tag_name: a.tag_name, target_commitish: a.target_commitish, name: a.name, body: a.body, draft: !!a.draft, prerelease: !!a.prerelease, generate_release_notes: !!a.generate_release_notes }; const r = await api('POST', repoUrl(owner, repo) + '/releases', { body }); return r.ok ? ok(r) : fail(r); });
  add('list_contributors', 'List repository contributors.', repoPaging, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/contributors', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_languages', 'Get repository language byte counts.', repoOnly, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/languages'); return r.ok ? ok(r) : fail(r); });

  // Issues
  add('list_issues', 'List issues in a repository with filters and pagination.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), state: str('open|closed|all'), labels: str('Comma-separated labels'), assignee: str('Assignee login'), creator: str('Creator login'), sort: str('created|updated|comments'), direction: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/issues', { query: { state: a.state, labels: a.labels, assignee: a.assignee, creator: a.creator, sort: a.sort, direction: a.direction, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_issue', 'Get details for a specific issue or pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), issue_number: num('Issue or PR number') }, required: ['owner', 'repo', 'issue_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/issues/' + clamp(a.issue_number, 1, 1e9)); return r.ok ? ok(r) : fail(r); });
  add('create_issue', 'Create a new issue in a repository.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), title: str('Issue title'), body: str('Issue body (markdown)'), labels: arr('Label names'), assignees: arr('Assignee logins'), milestone: str('Milestone number or title') }, required: ['owner', 'repo', 'title'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { title: a.title, body: a.body, labels: a.labels, assignees: a.assignees, milestone: a.milestone }; const r = await api('POST', repoUrl(owner, repo) + '/issues', { body }); return r.ok ? ok(r) : fail(r); });
  add('update_issue', 'Update an existing issue (state, title, body, labels, assignees).', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), issue_number: num('Issue number'), title: str('Title'), body: str('Body'), state: str('open|closed'), labels: arr('Label names'), assignees: arr('Assignee logins') }, required: ['owner', 'repo', 'issue_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { title: a.title, body: a.body, state: a.state, labels: a.labels, assignees: a.assignees }; const r = await api('PATCH', repoUrl(owner, repo) + '/issues/' + clamp(a.issue_number, 1, 1e9), { body }); return r.ok ? ok(r) : fail(r); });
  add('add_issue_comment', 'Add a comment to an issue or pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), issue_number: num('Issue or PR number'), body: str('Comment body (markdown)') }, required: ['owner', 'repo', 'issue_number', 'body'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('POST', repoUrl(owner, repo) + '/issues/' + clamp(a.issue_number, 1, 1e9) + '/comments', { body: { body: a.body } }); return r.ok ? ok(r) : fail(r); });
  add('list_issue_comments', 'List comments on an issue or pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), issue_number: num('Issue or PR number'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo', 'issue_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/issues/' + clamp(a.issue_number, 1, 1e9) + '/comments', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('list_labels', 'List labels in a repository.', repoPaging, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/labels', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });

  // Pull requests
  add('list_pull_requests', 'List and filter pull requests in a repository.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), state: str('open|closed|all'), head: str('Filter by head branch (owner:branch)'), base: str('Filter by base branch'), sort: str('created|updated|popularity|long-running'), direction: str('asc|desc'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/pulls', { query: { state: a.state || 'open', head: a.head, base: a.base, sort: a.sort, direction: a.direction, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_pull_request', 'Get details for a specific pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9)); return r.ok ? ok(r) : fail(r); });
  add('create_pull_request', 'Create a new pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), title: str('PR title'), body: str('PR description'), head: str('Source branch'), base: str('Target branch'), draft: bool('Create as draft') }, required: ['owner', 'repo', 'title', 'head', 'base'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { title: a.title, body: a.body, head: a.head, base: a.base, draft: !!a.draft }; const r = await api('POST', repoUrl(owner, repo) + '/pulls', { body }); return r.ok ? ok(r) : fail(r); });
  add('update_pull_request', 'Update a pull request (title, body, state, base).', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), title: str('Title'), body: str('Body'), state: str('open|closed'), base: str('New base branch') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { title: a.title, body: a.body, state: a.state, base: a.base }; const r = await api('PATCH', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9), { body }); return r.ok ? ok(r) : fail(r); });
  add('get_pull_request_files', 'Get the list of files changed in a pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/files', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_pull_request_status', 'Get the combined commit status for a pull request (or ref).', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), ref: str('Commit ref (alternative to pull_number)') }, required: ['owner', 'repo'],
  }, async (a) => {
    const { owner, repo } = needRepo(a);
    let ref = a.ref;
    if (!ref) {
      if (a.pull_number == null) throw new Error('pull_number or ref is required');
      const pr = await api('GET', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9));
      if (!pr.ok) return fail(pr);
      ref = pr.data && pr.data.head && pr.data.head.sha;
      if (!ref) return errResult('could not resolve pull request head sha');
    }
    const r = await api('GET', repoUrl(owner, repo) + '/commits/' + encodeRef(ref) + '/status');
    return r.ok ? ok(r) : fail(r);
  });
  add('get_pull_request_comments', 'Get review comments on a pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/comments', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_pull_request_reviews', 'Get reviews on a pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/reviews', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('create_pull_request_review', 'Submit a review on a pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), body: str('Review body'), event: str('APPROVE|REQUEST_CHANGES|COMMENT'), comments: arr('Optional inline comments array') }, required: ['owner', 'repo', 'pull_number', 'event'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { body: a.body, event: a.event }; if (Array.isArray(a.comments)) body.comments = a.comments; const r = await api('POST', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/reviews', { body }); return r.ok ? ok(r) : fail(r); });
  add('merge_pull_request', 'Merge a pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), commit_title: str('Merge commit title'), commit_message: str('Merge commit message'), sha: str('Expected head sha'), merge_method: str('merge|squash|rebase') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = { commit_title: a.commit_title, commit_message: a.commit_message, sha: a.sha, merge_method: a.merge_method }; const r = await api('PUT', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/merge', { body }); return r.ok ? ok(r) : fail(r); });
  add('update_pull_request_branch', 'Update a pull request branch with the latest changes from the base branch.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), expected_head_sha: str('Expected head sha') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const body = a.expected_head_sha ? { expected_head_sha: a.expected_head_sha } : {}; const r = await api('PUT', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/update-branch', { body }); return r.ok ? ok(r) : fail(r); });
  add('list_pull_requests_commits', 'List commits on a pull request.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), pull_number: num('Pull request number'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo', 'pull_number'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/pulls/' + clamp(a.pull_number, 1, 1e9) + '/commits', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });

  // Actions / workflows
  add('list_workflows', 'List GitHub Actions workflows in a repository.', repoPaging, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/actions/workflows', { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('list_workflow_runs', 'List GitHub Actions workflow runs for a repository.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), workflow_id: str('Workflow id or filename'), branch: str('Branch filter'), event: str('Event filter'), status: str('Status filter'), per_page: num('1-100'), page: num('Page number') }, required: ['owner', 'repo'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/actions/runs', { query: { workflow_id: a.workflow_id, branch: a.branch, event: a.event, status: a.status, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_workflow_run', 'Get details for a GitHub Actions workflow run.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), run_id: num('Workflow run id') }, required: ['owner', 'repo', 'run_id'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('GET', repoUrl(owner, repo) + '/actions/runs/' + encodeURIComponent(String(a.run_id))); return r.ok ? ok(r) : fail(r); });
  add('trigger_workflow', 'Trigger a workflow_dispatch event for a GitHub Actions workflow.', {
    type: 'object', properties: { owner: str('Repository owner'), repo: str('Repository name'), workflow_id: str('Workflow id or filename (e.g. ci.yml)'), ref: str('Git ref (branch/tag)'), inputs: obj('Workflow inputs') }, required: ['owner', 'repo', 'workflow_id', 'ref'],
  }, async (a) => { const { owner, repo } = needRepo(a); const r = await api('POST', repoUrl(owner, repo) + '/actions/workflows/' + encodeURIComponent(String(a.workflow_id)) + '/dispatches', { body: { ref: a.ref, inputs: a.inputs || {} } }); return r.ok ? jsonText({ ok: true, status: r.status }) : fail(r); });

  // Users / orgs / gists / notifications
  add('get_authenticated_user', 'Get the authenticated GitHub user profile (requires token).', { type: 'object', properties: {} }, async () => { const r = await api('GET', '/user'); return r.ok ? ok(r) : fail(r); });
  add('get_user', 'Get a public GitHub user profile.', { type: 'object', properties: { username: str('GitHub username') }, required: ['username'] }, async (a) => { const r = await api('GET', '/users/' + encodeURIComponent(a.username)); return r.ok ? ok(r) : fail(r); });
  add('list_user_repos', 'List public repositories for a GitHub user.', {
    type: 'object', properties: { username: str('GitHub username'), type: str('all|owner|member'), sort: str('created|updated|pushed|full_name'), per_page: num('1-100'), page: num('Page number') }, required: ['username'],
  }, async (a) => { const r = await api('GET', '/users/' + encodeURIComponent(a.username) + '/repos', { query: { type: a.type, sort: a.sort, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('list_org_repos', 'List repositories for a GitHub organization.', {
    type: 'object', properties: { org: str('Organization login'), type: str('all|public|private|forks|sources|member'), sort: str('created|updated|pushed|full_name'), per_page: num('1-100'), page: num('Page number') }, required: ['org'],
  }, async (a) => { const r = await api('GET', '/orgs/' + encodeURIComponent(a.org) + '/repos', { query: { type: a.type, sort: a.sort, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('list_gists', 'List gists for a user (or authenticated user when username omitted).', {
    type: 'object', properties: { username: str('Optional GitHub username'), per_page: num('1-100'), page: num('Page number') },
  }, async (a) => { const p = a.username ? '/users/' + encodeURIComponent(a.username) + '/gists' : '/gists'; const r = await api('GET', p, { query: { per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_gist', 'Get a gist by id.', { type: 'object', properties: { gist_id: str('Gist id') }, required: ['gist_id'] }, async (a) => { const r = await api('GET', '/gists/' + encodeURIComponent(a.gist_id)); return r.ok ? ok(r) : fail(r); });
  add('create_gist', 'Create a gist (requires token).', {
    type: 'object', properties: { description: str('Gist description'), public: bool('Public gist'), files: obj('Map of filename to { content }') }, required: ['files'],
  }, async (a) => { if (!a.files || typeof a.files !== 'object' || Array.isArray(a.files)) throw new Error('files object is required'); const r = await api('POST', '/gists', { body: { description: a.description || '', public: a.public !== false, files: a.files } }); return r.ok ? ok(r) : fail(r); });
  add('list_notifications', 'List GitHub notifications for the authenticated user (requires token).', {
    type: 'object', properties: { all: bool('Include read notifications'), participating: bool('Only participating'), per_page: num('1-100'), page: num('Page number') },
  }, async (a) => { const r = await api('GET', '/notifications', { query: { all: a.all, participating: a.participating, per_page: clamp(a.per_page || 30, 1, 100), page: clamp(a.page || 1, 1, 1000) } }); return r.ok ? ok(r) : fail(r); });
  add('get_rate_limit', 'Get GitHub API rate-limit status for core, search and graphql resources.', { type: 'object', properties: {} }, async () => { const r = await api('GET', '/rate_limit'); return r.ok ? ok(r) : fail(r); });

  // Resources
  function configuredRepos() {
    const e = envOf(ctx, cfg);
    const list = [];
    const addList = (v) => { for (const r of normalizeRepoList(v)) list.push(r); };
    addList(cfg.repos); addList(cfg.repo); addList(e.GITHUB_REPOS); addList(e.GITHUB_REPOSITORY);
    try {
      const p = path.join(projectDir, '.marina-github-repos');
      if (fs.existsSync(p)) addList(fs.readFileSync(p, 'utf8'));
    } catch (_) { /* ignore */ }
    const detected = defaultRepoFromDir(projectDir);
    if (detected) list.push(detected);
    return [...new Set(list)];
  }
  function resources() {
    const out = [];
    for (const d of DOC_RESOURCES) out.push({ uri: 'github://' + d.key, name: d.name, description: d.description, mimeType: d.mimeType });
    for (const full of configuredRepos()) {
      for (const def of REPO_RESOURCE_DEFS) {
        out.push({
          uri: 'github://repos/' + full + '/' + def.key,
          name: full + ' · ' + def.label,
          description: def.desc,
          mimeType: def.mime,
        });
      }
    }
    return out;
  }
  async function readResource(uri) {
    const raw = String(uri || '').replace(/^github:\/\//, '');
    const doc = DOC_MAP.get(raw);
    if (doc) return { contents: [{ uri: uri, mimeType: doc.mimeType, text: doc.body }] };
    const m = raw.match(/^repos\/([^/]+)\/([^/]+)\/([a-z]+)$/);
    if (!m || !safeRepoSegment(m[1]) || !safeRepoSegment(m[2])) return { contents: [{ uri: uri, mimeType: 'text/plain', text: 'Unknown GitHub resource: ' + uri }] };
    const owner = m[1]; const repo = m[2]; const kind = m[3];
    const errContent = (r) => ({ contents: [{ uri: uri, mimeType: 'text/plain', text: r.error || 'GitHub request failed' }] });
    if (kind === 'readme') {
      const r = await api('GET', repoUrl(owner, repo) + '/readme');
      if (!r.ok) return errContent(r);
      const d = decodeContents(r.data);
      return { contents: [{ uri: uri, mimeType: 'text/markdown', text: d && typeof d.content === 'string' ? d.content : JSON.stringify(d, null, 2) }] };
    }
    const map = {
      metadata: [repoUrl(owner, repo), {}],
      languages: [repoUrl(owner, repo) + '/languages', {}],
      contributors: [repoUrl(owner, repo) + '/contributors', { query: { per_page: 30 } }],
      issues: [repoUrl(owner, repo) + '/issues', { query: { state: 'open', per_page: 30 } }],
      pulls: [repoUrl(owner, repo) + '/pulls', { query: { state: 'open', per_page: 30 } }],
      branches: [repoUrl(owner, repo) + '/branches', { query: { per_page: 50 } }],
      releases: [repoUrl(owner, repo) + '/releases', { query: { per_page: 20 } }],
      commits: [repoUrl(owner, repo) + '/commits', { query: { per_page: 30 } }],
      workflows: [repoUrl(owner, repo) + '/actions/workflows', { query: { per_page: 30 } }],
    };
    const spec = map[kind];
    if (!spec) return { contents: [{ uri: uri, mimeType: 'text/plain', text: 'Unknown GitHub resource kind: ' + kind }] };
    const r = await api('GET', spec[0], spec[1]);
    if (!r.ok) return errContent(r);
    return { contents: [{ uri: uri, mimeType: 'application/json', text: JSON.stringify(r.data, null, 2) }] };
  }

    function prompts() {
    return [{ name: "overview", description: "GitHub repo overview: metadata, open issues/PRs, languages and rate-limit headroom", arguments: [{ name: "repo", description: "Optional owner/repo (default: detected repo remote)", required: false }] }];
  }
  async function getPrompt(name, args) {
    if (name !== "overview") return null;
    const a0 = args && args.repo ? String(args.repo).trim() : '';
    const text = "Give a GitHub overview using Marina github tools" + (a0 ? " " + a0 : " for the detected repository") + ":\n\n1. github_get_repository + github_get_languages for the basics.\n2. github_list_issues and github_list_pull_requests (open state) for current work.\n3. github_get_rate_limit to confirm API headroom.\nSummarize concisely; make no changes.";
    return { description: "GitHub repo overview: metadata, open issues/PRs, languages and rate-limit headroom", messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
return { id: 'github', tools, resources, readResource, prompts, getPrompt };
}

module.exports = { createGithubOwnAdapter, DOC_RESOURCES, REPO_RESOURCE_DEFS, defaultRepoFromDir, normalizeRepoList };
