'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createGithubOwnAdapter, defaultRepoFromDir, normalizeRepoList } = require('../src/own/github');
const { OWN_FACTORIES } = require('../src/own');
const presets = require('../src/presets');
const toolNames = require('../src/toolNames');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('github own adapter: 59 unique tools, legacy 26 names preserved, resources for docs + detected repos, no duplicate tools', () => {
  assert.equal(typeof OWN_FACTORIES.github, 'function');
  const ad = createGithubOwnAdapter({ repos: ['owner/repo'] }, { projectDir: process.cwd(), env: {} });
  const names = ad.tools.map((t) => t.name);
  assert.equal(names.length, 59);
  assert.equal(new Set(names).size, names.length, 'duplicate github tool names');
  // Legacy upstream tool names preserved for compatibility.
  for (const name of ['search_repositories', 'create_repository', 'get_file_contents', 'create_or_update_file', 'push_files', 'create_issue', 'create_pull_request', 'fork_repository', 'create_branch', 'list_commits', 'list_issues', 'update_issue', 'add_issue_comment', 'search_code', 'search_issues', 'search_users', 'get_issue', 'get_pull_request', 'list_pull_requests', 'create_pull_request_review', 'merge_pull_request', 'get_pull_request_files', 'get_pull_request_status', 'update_pull_request_branch', 'get_pull_request_comments', 'get_pull_request_reviews']) {
    assert.ok(names.includes(name), 'missing legacy github tool ' + name);
  }
  // Newly added tools.
  for (const name of ['get_repository', 'delete_file', 'get_readme', 'get_tree', 'list_branches', 'get_branch', 'delete_branch', 'get_commit', 'compare_commits', 'list_tags', 'list_releases', 'get_latest_release', 'create_release', 'list_contributors', 'get_languages', 'list_issue_comments', 'list_labels', 'update_pull_request', 'list_pull_requests_commits', 'search_commits', 'list_workflows', 'list_workflow_runs', 'get_workflow_run', 'trigger_workflow', 'get_authenticated_user', 'get_user', 'list_user_repos', 'list_org_repos', 'list_gists', 'get_gist', 'create_gist', 'list_notifications', 'get_rate_limit']) {
    assert.ok(names.includes(name), 'missing new github tool ' + name);
  }

  // canonical exposed names remain flat snake_case and unique
  const canon = names.map((n) => toolNames.canonicalLegacyFullName('github', n));
  assert.equal(new Set(canon).size, canon.length);
  for (const c of canon) assert.match(c, /^github_[a-z0-9_]+$/);

  // Resources: docs + 10 repo resources from normalized repo list, no duplicate URIs.
  const res = ad.resources();
  const uris = res.map((r) => r.uri);
  assert.equal(new Set(uris).size, uris.length, 'duplicate github resource URIs');
  assert.ok(res.filter((r) => r.uri.includes('/docs/')).length >= 7, 'docs resources present');
  assert.ok(uris.includes('github://repos/owner/repo/metadata'));
  assert.ok(uris.includes('github://repos/owner/repo/readme'));
  assert.ok(uris.includes('github://repos/owner/repo/workflows'));

  assert.deepEqual(normalizeRepoList('https://github.com/a/b.git, c/d\nbad'), ['a/b', 'c/d']);

  // Detected repo from package.json repository url
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p46r-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'x', repository: { type: 'git', url: 'git+https://github.com/octo/demo.git' } }));
    assert.equal(defaultRepoFromDir(dir), 'octo/demo');
    const ad2 = createGithubOwnAdapter({}, { projectDir: dir, env: {} });
    const uris2 = ad2.resources().map((r) => r.uri);
    assert.ok(uris2.includes('github://repos/octo/demo/metadata'));
    assert.ok(uris2.includes('github://repos/octo/demo/issues'));
  } finally { rmDir(dir); }

  // New mutating github tools denied in planning/one-shot modes.
  for (const tool of ['create_release', 'trigger_workflow', 'delete_file', 'create_gist', 'update_pull_request', 'delete_branch', 'create_repository']) {
    assert.equal(presets.isToolDisabledByMode('planning', 'github', tool), true, 'planning denies github ' + tool);
  }
  assert.equal(presets.isToolDisabledByMode('planning', 'github', 'get_repository'), false);
  assert.equal(presets.isToolDisabledByMode('planning', 'github', 'list_issues'), false);
});

test('github own adapter: REST tools and resources against a local GitHub-like server (token header, bounded errors)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p46a-'));
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = null; try { body = raw ? JSON.parse(raw) : null; } catch (_) { body = raw; }
      seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', ua: req.headers['user-agent'] || '', body });
      const send = (status, obj) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url.startsWith('/search/repositories')) return send(200, { total_count: 1, incomplete_results: false, items: [{ full_name: 'octo/demo' }] });
      if (req.url.startsWith('/repos/octo/demo/contents/README.md')) {
        return send(200, { name: 'README.md', path: 'README.md', sha: 'abc123', size: 5, encoding: 'base64', content: Buffer.from('hello').toString('base64') });
      }
      if (req.url.startsWith('/repos/octo/demo/contents/new.md') && req.method === 'GET') return send(404, { message: 'Not Found' });
      if (req.url.startsWith('/repos/octo/demo/contents/new.md') && req.method === 'PUT') return send(201, { content: { path: 'new.md', sha: 'def456' }, commit: { sha: 'c1' } });
      if (req.url.startsWith('/repos/octo/demo/readme')) return send(200, { name: 'README.md', path: 'README.md', sha: 'abc123', size: 5, encoding: 'base64', content: Buffer.from('# Demo').toString('base64') });
      if (req.url.startsWith('/repos/octo/demo')) return send(200, { full_name: 'octo/demo', stargazers_count: 7 });
      if (req.url.startsWith('/user')) return send(401, { message: 'Requires authentication' });
      return send(404, { message: 'Not Found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const ad = createGithubOwnAdapter({ apiBase: 'http://127.0.0.1:' + port, token: 'test-token-123', repos: ['octo/demo'] }, { projectDir: dir, env: {} });
    const call = async (name, args) => ad.tools.find((t) => t.name === name).handler(args || {});
    const parsed = async (r) => { assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };

    const sr = await parsed(await call('search_repositories', { query: 'mcp' }));
    assert.equal(sr.total_count, 1);
    const fc = await parsed(await call('get_file_contents', { owner: 'octo', repo: 'demo', path: 'README.md' }));
    assert.equal(fc.content, 'hello');
    const up = await parsed(await call('create_or_update_file', { owner: 'octo', repo: 'demo', path: 'new.md', message: 'add', content: 'x' }));
    assert.equal(up.content.path, 'new.md');
    assert.ok(seen.some((s) => s.url.startsWith('/search/repositories') && s.auth === 'Bearer test-token-123' && /marina-github-own/.test(s.ua)));
    assert.ok(seen.some((s) => s.method === 'PUT' && s.url === '/repos/octo/demo/contents/new.md' && s.body && Buffer.from(s.body.content, 'base64').toString('utf8') === 'x'));

    // Missing repo validation returns a tool error, not a crash.
    const bad = await call('get_repository', { owner: 'bad owner', repo: 'demo' });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /owner and repo/);

    // 401 hints at token configuration when tokenless.
    const prevPat = process.env.GITHUB_PERSONAL_ACCESS_TOKEN; const prevTok = process.env.GITHUB_TOKEN;
    delete process.env.GITHUB_PERSONAL_ACCESS_TOKEN; delete process.env.GITHUB_TOKEN;
    try {
      const noTok = createGithubOwnAdapter({ apiBase: 'http://127.0.0.1:' + port }, { projectDir: dir, env: {} });
      const unauth = await noTok.tools.find((t) => t.name === 'get_authenticated_user').handler({});
      assert.equal(unauth.isError, true);
      assert.match(unauth.content[0].text, /GITHUB_PERSONAL_ACCESS_TOKEN/);
    } finally {
      if (prevPat == null) delete process.env.GITHUB_PERSONAL_ACCESS_TOKEN; else process.env.GITHUB_PERSONAL_ACCESS_TOKEN = prevPat;
      if (prevTok == null) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = prevTok;
    }

    // Resource reads: docs + live repo metadata/readme.
    const md = await ad.readResource('github://repos/octo/demo/metadata');
    assert.match(md.contents[0].text, /octo\/demo/);
    const readme = await ad.readResource('github://repos/octo/demo/readme');
    assert.equal(readme.contents[0].text, '# Demo');
    const docs = await ad.readResource('github://docs/rest-auth');
    assert.match(docs.contents[0].text, /GITHUB_PERSONAL_ACCESS_TOKEN/);
    // Unknown resource returns readable text (not throw).
    const unknown = await ad.readResource('github://unknown/x');
    assert.match(unknown.contents[0].text, /Unknown GitHub resource/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmDir(dir);
  }
});
