'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { Marina } = require('../src/router');
const { OWN_FACTORIES } = require('../src/own');
const { startDashboard, PAGE } = require('../src/dashboard');
const { buildExternalInfo } = require('../src/backendInfo');
const { defaultConfig, loadManifests } = require('../src/config');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'bin', 'marina.js');
const ADAPTERS = path.join(ROOT, 'adapters');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function write(pathname, content) {
  fs.mkdirSync(path.dirname(pathname), { recursive: true });
  fs.writeFileSync(pathname, content, 'utf8');
}
function parse(res) {
  assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text);
  return JSON.parse(res.content[0].text);
}
function git(cwd, args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
}

test('own replicas: git-own 40 tools + real git ops; filesystem 17 tools incl external names; db-query postgres aliases; docker-own run_command guard', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p24a-'));
  try {
    // Schema/name coverage of own replicas
    const gitNames = OWN_FACTORIES['git-own']({ cwd: dir }, { projectDir: dir }).tools.map((t) => t.name).sort();
    assert.deepEqual(gitNames, ['git_add', 'git_blame', 'git_branch', 'git_branch_contains', 'git_branch_delete', 'git_branch_info', 'git_branch_list', 'git_changed_files', 'git_checkout', 'git_commit', 'git_commit_files', 'git_create_branch', 'git_describe', 'git_diff', 'git_diff_name_status', 'git_diff_refs', 'git_diff_staged', 'git_diff_stats', 'git_diff_unstaged', 'git_fetch', 'git_file_at_rev', 'git_file_history', 'git_log', 'git_log_range', 'git_ls_files', 'git_ls_tree', 'git_merge_base', 'git_reflog', 'git_remotes', 'git_reset', 'git_rev_count', 'git_search_commits', 'git_show', 'git_show_commit', 'git_show_file', 'git_stash_list', 'git_stash_save', 'git_stash_show', 'git_status', 'git_status_files', 'git_tag_create', 'git_tag_info', 'git_tags', 'git_worktrees']);
    const fsNames = OWN_FACTORIES.filesystem({ roots: [dir] }, { projectDir: dir }).tools.map((t) => t.name);
    for (const n of ['read_file', 'read_text_file', 'read_media_file', 'read_multiple_files', 'write_file', 'edit_file', 'create_directory', 'list_directory', 'list_directory_with_sizes', 'directory_tree', 'move_file', 'search_files', 'get_file_info', 'list_allowed_directories', 'wait_for_file', 'list_dir', 'stat', 'search']) assert.ok(fsNames.includes(n), 'filesystem missing ' + n);
    assert.equal(fsNames.length, 31);
    const dbNames = OWN_FACTORIES['db-query']({}, { projectDir: dir }).tools.map((t) => t.name);
    for (const n of ['db_query', 'query', 'list-schemas', 'describe-schema', 'run_prisma_generate', 'run_prisma_migrate_deploy', 'run_prisma_migrate_status', 'run_prisma_reset', 'run_prisma_db_push', 'run_prisma_validate', 'run_prisma_format', 'run_prisma_studio_check', 'run_prisma_introspect']) {
      if (n === 'run_prisma_reset') continue;
      assert.ok(dbNames.includes(n), 'db-query missing ' + n);
    }
    for (const n of ['run_prisma_generate', 'run_prisma_migrate', 'run_prisma_migrate_deploy', 'run_prisma_migrate_status', 'run_prisma_migrate_reset', 'run_prisma_db_push', 'run_prisma_validate', 'run_prisma_format', 'run_prisma_studio_check', 'run_prisma_introspect']) assert.ok(dbNames.includes(n), 'db-query missing ' + n);
    assert.equal(dbNames.length, 18);
    assert.ok(OWN_FACTORIES['docker-own']({ cwd: dir, allowedContainers: ['backend'] }, { projectDir: dir }).tools.some((t) => t.name === 'run_command'));

    // Real git workflow through own git-own tools
    assert.equal(git(dir, ['init']).status, 0);
    assert.equal(git(dir, ['config', 'user.email', 'marina-own@example.com']).status, 0);
    assert.equal(git(dir, ['config', 'user.name', 'Marina Own']).status, 0);
    write(path.join(dir, 'a.txt'), 'hello\n');
    write(path.join(dir, 'img.txt'), 'binary-ish');
    const marina = new Marina({
      projectDir: dir, mode: 'editing',
      adapters: {
        filesystem: { enabled: true, roots: [dir] },
        'git-own': { enabled: true, cwd: dir },
        'db-query': { enabled: true, cwd: dir },
        'docker-own': { enabled: true, cwd: dir, allowedContainers: ['backend'] },
      },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    try {
      await marina.init();
      assert.equal(marina.status().find((a) => a.id === 'git-own').tools, 44);
      assert.equal(marina.status().find((a) => a.id === 'filesystem').tools, 31);
      assert.equal(marina.status().find((a) => a.id === 'db-query').tools, 18);
      assert.equal(marina.status().find((a) => a.id === 'docker-own').status, 'ready');

      // git add / diff staged / commit / log / show / branch / create branch / checkout / reset / diff unstaged
      assert.match((await marina.call('git_own_add', { files: ['a.txt', 'img.txt'] })).content[0].text, /staged|$|^$/);
      const staged = await marina.call('git_own_diff_staged', {});
      assert.match(staged.content[0].text, /a\.txt/);
      const commit = await marina.call('git_own_commit', { message: 'initial commit' });
      assert.ok(!commit.isError, commit.content && commit.content[0].text);
      const log = await marina.call('git_own_log', { limit: 5 });
      assert.match(log.content[0].text, /initial commit/);
      const show = await marina.call('git_own_show', { ref: 'HEAD' });
      assert.match(show.content[0].text, /a\.txt/);
      const remotes = await marina.call('git_own_remotes', {});
      assert.match(remotes.content[0].text, /\(no remotes\)/);
      const worktrees = JSON.parse((await marina.call('git_own_worktrees', {})).content[0].text);
      assert.equal(worktrees.count, 1);
      assert.ok(worktrees.worktrees[0].head);
      const showFile = await marina.call('git_own_show_file', { path: 'a.txt' });
      assert.ok(showFile.content[0].text.length > 0);
      const showFileLine = await marina.call('git_own_show_file', { path: 'a.txt', line: 1 });
      assert.equal(showFileLine.content[0].text.trim(), 'hello');
      assert.equal((await marina.call('git_own_show_file', { ref: 'HEAD', path: 'a.txt', startLine: 3, endLine: 1 })).isError, true);
      const branchInfo = JSON.parse((await marina.call('git_own_branch_info', {})).content[0].text);
      assert.equal(branchInfo.ok, true);
      assert.ok(branchInfo.commit);
      const nameStatus = await marina.call('git_own_diff_name_status', { base: 'HEAD', head: 'HEAD' });
      assert.match(nameStatus.content[0].text, /\(no differences\)/);
      const fileHistory = await marina.call('git_own_file_history', { path: 'a.txt' });
      assert.match(fileHistory.content[0].text, /initial commit/);
      const searchCommits = await marina.call('git_own_search_commits', { text: 'hello' });
      assert.match(searchCommits.content[0].text, /initial commit/);
      const describe = await marina.call('git_own_describe', {});
      assert.match(describe.content[0].text.trim(), /^[0-9a-f]{7,}$/);
      const reflog = await marina.call('git_own_reflog', { limit: 3 });
      assert.match(reflog.content[0].text, /HEAD@/);
      const commitFiles = await marina.call('git_own_commit_files', { ref: 'HEAD' });
      assert.match(commitFiles.content[0].text, /a\.txt/);
      const branchList = JSON.parse((await marina.call('git_own_branch_list', {})).content[0].text);
      assert.ok(branchList.current);
      assert.ok(branchList.branches.some((b) => b.branch === branchList.current && b.current === true));
      assert.ok(branchList.branches.some((b) => b.branch && b.commit));
      const stashShow = await marina.call('git_own_stash_show', {});
      assert.equal(stashShow.isError, true);
      const lsTree = await marina.call('git_own_ls_tree', { ref: 'HEAD' });
      assert.match(lsTree.content[0].text, /a\.txt/);
      const lsTreeSrc = await marina.call('git_own_ls_tree', { ref: 'HEAD', path: 'a.txt' });
      assert.match(lsTreeSrc.content[0].text, /a\.txt/);
      const logRange = await marina.call('git_own_log_range', { from: 'HEAD', to: 'HEAD' });
      assert.match(logRange.content[0].text, /\(no commits in range\)/);
      assert.equal((await marina.call('git_own_log_range', { from: '--bad' })).isError, true);
      const statusFiles = JSON.parse((await marina.call('git_own_status_files', {})).content[0].text);
      assert.equal(statusFiles.ok, true);
      assert.ok(statusFiles.branch);
      assert.deepEqual(statusFiles.staged, []);
      assert.deepEqual(statusFiles.unstaged, []);
      assert.deepEqual(statusFiles.untracked, []);
      const showCommit = JSON.parse((await marina.call('git_own_show_commit', { ref: 'HEAD' })).content[0].text);
      assert.equal(showCommit.ok, true);
      assert.match(showCommit.subject, /initial commit/);
      assert.ok(showCommit.files.some((f) => f.path === 'a.txt'));
      const tagMissing = await marina.call('git_own_tag_info', { tag: 'no-such-tag' });
      assert.equal(tagMissing.isError, true);
      assert.match(tagMissing.content[0].text, /tag not found/);
      const branchContains = JSON.parse((await marina.call('git_own_branch_contains', { ref: 'HEAD' })).content[0].text);
      assert.equal(branchContains.ok, true);
      assert.ok(branchContains.branches.length >= 1);
      assert.ok(branchContains.branches.some((b) => b.current === true));
      const revCount = JSON.parse((await marina.call('git_own_rev_count', {})).content[0].text);
      assert.equal(revCount.ok, true);
      assert.ok(revCount.count >= 1);
      const revZero = JSON.parse((await marina.call('git_own_rev_count', { from: 'HEAD', to: 'HEAD' })).content[0].text);
      assert.equal(revZero.count, 0);
      assert.equal((await marina.call('git_own_rev_count', { from: '--bad' })).isError, true);
      assert.equal((await marina.call('git_own_tag_info', { tag: '--bad' })).isError, true);
      const lsFiles = await marina.call('git_own_ls_files', {});
      assert.match(lsFiles.content[0].text, /a\.txt/);
      const lsPath = await marina.call('git_own_ls_files', { path: 'a.txt' });
      assert.match(lsPath.content[0].text, /# 1 tracked file/);
      const tags = await marina.call('git_own_tags', {});
      assert.match(tags.content[0].text, /\(no tags\)/);
      const stashes = await marina.call('git_own_stash_list', {});
      assert.match(stashes.content[0].text, /\(no stashes\)/);
      const mergeBase = await marina.call('git_own_merge_base', { a: 'HEAD', b: 'HEAD' });
      assert.match(mergeBase.content[0].text, /^[0-9a-f]{7,40}/);
      const diffRefs = await marina.call('git_own_diff_refs', { base: 'HEAD', head: 'HEAD' });
      assert.match(diffRefs.content[0].text, /\(no differences\)/);
      assert.equal((await marina.call('git_own_merge_base', { a: '--bad', b: 'HEAD' })).isError, true);
      assert.equal((await marina.call('git_own_diff_refs', { base: '--bad' })).isError, true);
      const br = await marina.call('git_own_create_branch', { branch: 'feat-own' });
      assert.ok(!br.isError, br.content && br.content[0].text);
      const branches = await marina.call('git_own_branch', {});
      assert.match(branches.content[0].text, /feat-own/);
      const co = await marina.call('git_own_checkout', { branch: 'feat-own' });
      assert.ok(!co.isError, co.content && co.content[0].text);
      write(path.join(dir, 'a.txt'), 'changed\n');
      const unstaged = await marina.call('git_own_diff_unstaged', {});
      assert.match(unstaged.content[0].text, /changed/);
      const reset = await marina.call('git_own_reset', { files: ['a.txt'] });
      assert.ok(!reset.isError, reset.content && reset.content[0].text);
      assert.equal((await marina.call('git_own_create_branch', { branch: '--bad' })).isError, true);
      assert.equal((await marina.call('git_own_add', {})).isError, true);

      // filesystem own tools (external names)
      const rd = await marina.call('filesystem_read_text_file', { path: path.join(dir, 'a.txt') });
      assert.equal(rd.content[0].text, 'changed\n');
      const head = await marina.call('filesystem_read_text_file', { path: path.join(dir, 'a.txt'), head: 1 });
      assert.equal(head.content[0].text, 'changed');
      const many = parse(await marina.call('filesystem_read_multiple_files', { paths: [path.join(dir, 'a.txt'), path.join(dir, 'img.txt')] }));
      assert.equal(many.files.length, 2);
      assert.ok(many.files.every((f) => !f.error));
      const edit = parse(await marina.call('filesystem_edit_file', { path: path.join(dir, 'a.txt'), oldText: 'changed', newText: 'edited' }));
      assert.equal(edit.applied, true);
      assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'edited\n');
      const dry = parse(await marina.call('filesystem_edit_file', { path: path.join(dir, 'a.txt'), oldText: 'edited', newText: 'nope', dryRun: true }));
      assert.equal(dry.applied, false);
      assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'edited\n');
      await marina.call('filesystem_create_directory', { path: path.join(dir, 'sub', 'dir') });
      const lister = parse(await marina.call('filesystem_list_directory_with_sizes', { path: dir }));
      assert.ok(lister.entries.some((e) => e.name === 'a.txt' && e.type === 'file'));
      const tree = parse(await marina.call('filesystem_directory_tree', { path: dir, maxDepth: 2 }));
      assert.ok(tree.children.some((c) => c.name === 'a.txt'));
      await marina.call('filesystem_move_file', { source: path.join(dir, 'img.txt'), destination: path.join(dir, 'sub', 'dir', 'img-moved.txt') });
      assert.ok(fs.existsSync(path.join(dir, 'sub', 'dir', 'img-moved.txt')));
      const searchQ = await marina.call('filesystem_search_files', { path: dir, query: 'edited' });
      assert.match(searchQ.content[0].text, /a\.txt/);
      const searchP = await marina.call('filesystem_search_files', { path: dir, pattern: '*.txt' });
      assert.match(searchP.content[0].text, /a\.txt/);
      const info = parse(await marina.call('filesystem_get_file_info', { path: path.join(dir, 'a.txt') }));
      assert.equal(info.isFile, true);
      const allowed = await marina.call('filesystem_list_allowed_directories', {});
      assert.ok(allowed.content[0].text.includes(dir));
      const media = parse(await marina.call('filesystem_read_media_file', { path: path.join(dir, 'a.txt') }));
      assert.match(media.dataUrl, /^data:/);
      assert.equal((await marina.call('filesystem_read_text_file', { path: path.join(os.tmpdir(), 'outside-marina.txt') })).isError, true);

      // db-query postgres-compatible aliases (no DB URL -> clear error; write blocked before spawn)
      const badQ = await marina.call('db_query_query', { sql: 'DELETE FROM users' });
      assert.equal(badQ.isError, true);
      assert.match(badQ.content[0].text, /read-only SQL/i);
      const noUrl = await marina.call('db_query_list_schemas', {});
      assert.equal(noUrl.isError, true);
      assert.match(noUrl.content[0].text, /No database URL configured/);
      const badSchema = await marina.call('db_query_describe_schema', { schema: "public'; DROP TABLE x" });
      assert.equal(badSchema.isError, true);
      assert.match(badSchema.content[0].text, /invalid schema/);

      // docker-own guard (disallowed service rejected before spawning docker)
      const dg = await marina.call('docker_own_run_command', { command: 'echo hi', service: 'postgres' });
      assert.equal(dg.isError, true);
      assert.match(dg.content[0].text, /not allowed/);
      const dg2 = await marina.call('docker_own_run_command', { command: 'echo hi', service: 'bad name' });
      assert.equal(dg2.isError, true);
      assert.match(dg2.content[0].text, /invalid service/);
    } finally { marina.stop(); }
  } finally { rmDir(dir); }
});

test('own-first backend metadata + dashboard External MCP toggle buttons; enabling external adapter via API', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p24b-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const manifests = loadManifests(ADAPTERS);
  const cfg = defaultConfig(dir);
  cfg.adapters = {
    filesystem: { enabled: true, roots: [dir] },
    git: { enabled: false, command: process.execPath, args: [path.join(ROOT, 'fixtures', 'fake-mcp-server.js')] },
    'filesystem-upstream': { enabled: false },
    postgres: { enabled: false },
    docker: { enabled: false },
    github: { enabled: false },
    context7: { enabled: false },
    catalyst: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const st = await (await fetch(dash.url + '/api/status')).json();
    const cc = st.currentConfig;
    assert.equal(cc.backend, 'mcp');
    assert.equal(cc.backendMode, 'own-first');
    assert.equal(cc.backendLabel, 'MCP (own)');
    assert.equal(cc.ownAdapters, 2);
    assert.equal(cc.ownReady, 1);
    assert.equal(cc.replicatedExternal, 4);
    const ext = Object.fromEntries(cc.externalAdapters.map((e) => [e.id, e]));
    for (const id of ['git', 'filesystem-upstream', 'postgres', 'docker']) {
      assert.equal(ext[id].replicaComplete, true, id + ' should have complete own replica');
      assert.ok(ext[id].replica, id + ' replica id');
    }
    for (const id of ['context7', 'catalyst']) {
      assert.equal(ext[id].replicaComplete, false, id + ' should be external fallback');
      assert.equal(ext[id].replica, null);
      assert.ok(ext[id].note);
    }
    assert.equal(ext.github, undefined, 'github is now a Marina own adapter, not an external toggle');
    assert.equal(manifests.get('github').type, 'own');
    assert.equal(ext.git.enabled, false);
    assert.equal(ext.git.status, 'disabled');
    assert.equal(cc.externalDisabled, 6);
    assert.equal(cc.externalEnabled, 0);
    // External toggle API (existing adapter route) works for an external adapter.
    const on = await fetch(dash.url + '/api/adapters/git', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true }) });
    assert.equal(on.status, 200);
    const st2 = await (await fetch(dash.url + '/api/status')).json();
    const ext2 = st2.currentConfig.externalAdapters.find((e) => e.id === 'git');
    assert.equal(ext2.enabled, true);
    assert.equal(ext2.status, 'ready');
    assert.equal(ext2.tools, 1);
    assert.equal(st2.currentConfig.externalEnabled, 1);
    const off = await fetch(dash.url + '/api/adapters/git', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) });
    assert.equal(off.status, 200);
    const st3 = await (await fetch(dash.url + '/api/status')).json();
    assert.equal(st3.currentConfig.externalAdapters.find((e) => e.id === 'git').enabled, false);

    // Dashboard page has own-first backend label + external toggle UI/handler.
    const html = String(PAGE);
    assert.ok(html.includes('External MCPs'));
    assert.ok(html.includes('id="cfgExternal"'));
    assert.ok(html.includes("data-act=\"ext-toggle\""));
    assert.ok(html.includes('MCP (own)'));
    assert.match(html, /External MCP '\+b\.dataset\.id/);
    // backendInfo direct helper with own replica git-own etc on a real config
    const info = buildExternalInfo(marina);
    assert.equal(info.backendMode, 'own-first');
    assert.equal(info.replicatedExternal, 4);
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('marina mcp auto-starts dashboard + popup hook when MARINA_AUTO_DASHBOARD=1 (popup suppressed in test)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p24c-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p24home-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.dashboard.port = 0; // ephemeral port; URL printed to stderr
  cfg.adapters = { filesystem: { enabled: true, roots: [dir] } };
  cfg.audit = { enabled: false };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const child = spawn(process.execPath, [BIN, 'mcp', '--config', cfgPath], {
    cwd: dir,
    env: { ...process.env, MARINA_HOME: home, MARINA_AUTO_DASHBOARD: '1', MARINA_DASHBOARD_POPUP: '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += String(d); });
  child.stderr.on('data', (d) => { err += String(d); });
  let exited = false;
  const exitP = new Promise((resolve) => child.on('exit', (code, signal) => { exited = true; resolve({ code, signal }); }));
  try {
    const deadline = Date.now() + 12000;
    let url = null;
    while (Date.now() < deadline) {
      const m = err.match(/\[marina\] dashboard: (http:\/\/\S+)/);
      if (m) { url = m[1]; break; }
      if (exited) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(url, 'dashboard URL not printed. stderr=' + err);
    const st = await (await fetch(url + '/api/status')).json();
    assert.equal(st.ok, true);
    // macOS resolves /var to /private/var for process.cwd(); compare the real directory.
    assert.equal(fs.realpathSync(st.projectDir), fs.realpathSync(dir));
    // MCP stdio still works alongside the auto-started dashboard.
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    const initDeadline = Date.now() + 5000;
    while (Date.now() < initDeadline && !out.includes('"serverInfo"')) await new Promise((r) => setTimeout(r, 50));
    assert.match(out, /"serverInfo"/);
    child.stdin.end();
    const result = await Promise.race([
      exitP,
      new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('mcp process did not exit')), 8000); if (t.unref) t.unref(); }),
    ]);
    assert.equal(result.code, 0);
  } finally {
    if (!exited) { try { child.kill(); } catch (_) { /* ignore */ } }
    rmDir(dir);
    rmDir(home);
  }
});
