'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const presets = require('../src/presets');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
async function withHome(home, fn) {
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try { return await fn(); } finally { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; }
}
function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ' failed: ' + r.stderr);
  return r.stdout.trim();
}

test('workflow: prototype-pollution lookups ignored; sessions/plans/steps are capped', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93wf-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93wfhome-'));
  try {
    await withHome(home, async () => {
      const wf = OWN_FACTORIES.workflow({}, { projectDir: dir });
      const call = async (name, args) => tool(wf, name).handler(args || {});
      const upd = await call('plan_update_step', { id: '__proto__', title: 'PWN_PROTO' });
      assert.equal(upd.isError, true);
      assert.match(upd.content[0].text, /plan not found/);
      assert.equal(({}).title, undefined, 'Object.prototype not polluted');
      assert.match((await call('plan_get', { id: '__proto__' })).content[0].text, /not found/);
      assert.match((await call('plan_get', { id: 'constructor' })).content[0].text, /not found/);
      assert.match((await call('checkpoint_list', { id: '__proto__' })).content[0].text, /not found/);
      assert.match((await call('checkpoint_restore', { id: '__proto__' })).content[0].text, /not found/);
      const th = JSON.parse((await call('think_step', { thought: 'hello', sessionId: '__proto__' })).content[0].text);
      assert.ok(th.sessionId && th.sessionId.startsWith('think_'));
      assert.equal(({}).steps, undefined);

      // Plans cap at 100 (oldest pruned), each plan's steps cap at 200.
      const many = Array.from({ length: 205 }, (_, i) => 'step ' + i);
      const created = JSON.parse((await call('plan_create', { title: 'big plan', steps: many })).content[0].text);
      assert.equal(created.plan.steps.length, 200);
      for (let i = 0; i < 105; i++) await call('plan_create', { title: 'p' + i });
      const listed = JSON.parse((await call('plan_list', { limit: 500 })).content[0].text);
      assert.equal(listed.total, 100);
      const store = JSON.parse(fs.readFileSync(path.join(home, 'workflows.json'), 'utf8'));
      assert.equal(Object.keys(store.plans).length, 100);
      assert.equal(Object.prototype.hasOwnProperty.call(store.plans, '__proto__'), false);

      // Session step cap (200) and session cap (100).
      const s1 = JSON.parse((await call('think_step', { thought: 'x' })).content[0].text).sessionId;
      for (let i = 0; i < 205; i++) await call('think_step', { thought: 't' + i, sessionId: s1 });
      const sess = JSON.parse((await call('think_history', { sessionId: s1, limit: 500 })).content[0].text).session;
      assert.equal(sess.steps.length, 200);
      for (let i = 0; i < 103; i++) await call('think_step', { thought: 'new' });
      const store2 = JSON.parse(fs.readFileSync(path.join(home, 'workflows.json'), 'utf8'));
      assert.ok(Object.keys(store2.sessions).length <= 100);
    });
  } finally { rmDir(dir); rmDir(home); }
});

test('workflow checkpoints: projectDir confined to allowed roots; GIT_* env scrubbed; checkpoint_save confirm-gated', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cp-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cphome-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cpout-'));
  try {
    const allowed = path.join(root, 'repoA');
    const hostile = path.join(root, 'repoB');
    fs.mkdirSync(allowed); fs.mkdirSync(hostile);
    for (const d of [allowed, hostile]) {
      git(d, ['init', '-q']);
      git(d, ['config', 'user.email', 't@example.invalid']);
      git(d, ['config', 'user.name', 'T']);
    }
    fs.writeFileSync(path.join(allowed, 'a.txt'), 'a', 'utf8');
    fs.writeFileSync(path.join(hostile, 'b.txt'), 'b', 'utf8');
    git(allowed, ['add', '.']); git(allowed, ['commit', '-q', '-m', 'A']);
    git(hostile, ['add', '.']); git(hostile, ['commit', '-q', '-m', 'B']);
    const headA = git(allowed, ['rev-parse', 'HEAD']);
    const headB = git(hostile, ['rev-parse', 'HEAD']);

    await withHome(home, async () => {
      const wf = OWN_FACTORIES.workflow({}, { projectDir: allowed });
      // Outside projectDir refused before any git execution.
      const bad = await tool(wf, 'checkpoint_save').handler({ label: 'bad', projectDir: hostile });
      assert.equal(bad.isError, true);
      assert.match(bad.content[0].text, /projectDir outside allowed roots/);

      // GIT_DIR pointing at repoB must be scrubbed: checkpoint records repoA's HEAD.
      const prevGitDir = process.env.GIT_DIR;
      process.env.GIT_DIR = path.join(hostile, '.git');
      try {
        const saved = JSON.parse((await tool(wf, 'checkpoint_save').handler({ label: 'good', projectDir: allowed })).content[0].text);
        assert.equal(saved.ok, true);
        assert.equal(saved.checkpoint.head, headA, 'used repoA HEAD, not GIT_DIR repoB');
        assert.notEqual(saved.checkpoint.head, headB);
      } finally {
        if (prevGitDir == null) delete process.env.GIT_DIR; else process.env.GIT_DIR = prevGitDir;
      }
      // checkpoint_restore ignores stored projectDir outside allowed roots (no git there).
      const cpFile = path.join(home, 'checkpoints.json');
      const store = JSON.parse(fs.readFileSync(cpFile, 'utf8'));
      const id = Object.keys(store)[0];
      store[id].projectDir = hostile;
      fs.writeFileSync(cpFile, JSON.stringify(store), 'utf8');
      const res = JSON.parse((await tool(wf, 'checkpoint_restore').handler({ id })).content[0].text);
      assert.equal(res.ok, true);
      assert.equal(res.git.currentHead, null, 'git not run in outside projectDir');
    });

    assert.equal(presets.modeRequiresConfirm('interactive', 'workflow', 'checkpoint_save'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'workflow', 'checkpoint_save'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'code-memory', 'index_repo'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'code-memory', 'index_repo'), true);
  } finally { rmDir(root); rmDir(home); rmDir(outside); }
});

test('code-memory: linked/corrupt store hardened, index skips symlinks/hardlinks, normal graph works', async () => {
  const home1 = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cm1-'));
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cm2-'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cmd-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93cmout-'));
  try {
    const key = crypto.createHash('sha1').update([dir].join('|')).digest('hex').slice(0, 12);
    const relStore = path.join('graph', 'graph-' + key + '.json');
    const victim = path.join(outside, 'victim.json');
    fs.writeFileSync(victim, 'VICTIM-CONTENT', 'utf8');

    // Symlinked store must not be overwritten/read through.
    await withHome(home1, async () => {
      fs.mkdirSync(path.join(home1, 'graph'), { recursive: true });
      const store = path.join(home1, relStore);
      let linked = true;
      try { fs.symlinkSync(victim, store, 'file'); } catch (_) { linked = false; }
      if (linked) {
        fs.writeFileSync(path.join(dir, 'normal.js'), 'function insideFn() { return 1; }\n', 'utf8');
        const adapter = OWN_FACTORIES['code-memory']({ roots: [dir] }, { projectDir: dir });
        const idx = JSON.parse((await tool(adapter, 'index_repo').handler({ rebuild: true })).content[0].text);
        assert.equal(idx.ok, true);
        assert.equal(fs.readFileSync(victim, 'utf8'), 'VICTIM-CONTENT', 'symlinked store target untouched');
        assert.ok(fs.lstatSync(store).isSymbolicLink(), 'symlink store left in place');
      }
    });

    await withHome(home2, async () => {
      // Corrupt store shape is rejected and rebuilt.
      fs.mkdirSync(path.join(home2, 'graph'), { recursive: true });
      fs.writeFileSync(path.join(home2, relStore), '{}', 'utf8');
      fs.writeFileSync(path.join(outside, 'secret.js'), "function outsideSym() { return 'S_SYM'; }\n", 'utf8');
      fs.writeFileSync(path.join(outside, 'secret2.js'), "function outsideHard() { return 'S_HARD'; }\n", 'utf8');
      fs.writeFileSync(path.join(dir, 'normal.js'), 'function insideFn() { return 1; }\n', 'utf8');
      let planted = true;
      try { fs.symlinkSync(path.join(outside, 'secret.js'), path.join(dir, 'sym.js'), 'file'); } catch (_) { planted = false; }
      try { fs.linkSync(path.join(outside, 'secret2.js'), path.join(dir, 'hard.js')); } catch (_) { /* cross-device */ }
      const adapter = OWN_FACTORIES['code-memory']({ roots: [dir] }, { projectDir: dir });
      const stats = JSON.parse((await tool(adapter, 'graph_stats').handler({})).content[0].text);
      assert.equal(stats.ok, true, JSON.stringify(stats));
      const searchSym = JSON.parse((await tool(adapter, 'graph_search').handler({ query: 'outsideSym' })).content[0].text);
      assert.equal(searchSym.nodes.length, 0, 'symlinked file not indexed');
      const searchHard = JSON.parse((await tool(adapter, 'graph_search').handler({ query: 'outsideHard' })).content[0].text);
      assert.equal(searchHard.nodes.length, 0, 'hardlinked file not indexed');
      const searchIn = JSON.parse((await tool(adapter, 'graph_search').handler({ query: 'insideFn' })).content[0].text);
      assert.ok(searchIn.nodes.length >= 1, 'normal project file indexed');
      if (planted) assert.ok(fs.lstatSync(path.join(dir, 'sym.js')).isSymbolicLink());
    });
  } finally { rmDir(home1); rmDir(home2); rmDir(dir); rmDir(outside); }
});

test('github: path traversal and dot-only repo names rejected; malformed token redacted; non-loopback http apiBase refused', async () => {
  const hits = [];
  const server = http.createServer((req, res) => { hits.push(req.url); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const adapter = OWN_FACTORIES.github({ apiBase: base, token: 'SECRET_GH_TOKEN_ABC' }, { projectDir: os.tmpdir() });
    for (const [name, args] of [
      ['get_file_contents', { owner: 'o', repo: 'r', path: '../../rate_limit' }],
      ['create_or_update_file', { owner: 'o', repo: 'r', path: '../../evil', content: 'x', message: 'm' }],
      ['delete_file', { owner: 'o', repo: 'r', path: '../../../user', message: 'm' }],
      ['get_repository', { owner: '..', repo: '..' }],
      ['get_repository', { owner: 'o', repo: '../r' }],
    ]) {
      const res = await tool(adapter, name).handler(args);
      assert.equal(res.isError, true, name + ' ' + JSON.stringify(args) + ' should be rejected');
      assert.match(res.content[0].text, /invalid GitHub path|owner and repo/, name + ' ' + JSON.stringify(args) + ': ' + res.content[0].text);
    }
    assert.deepEqual(hits, [], 'no HTTP requests sent for rejected paths');

    // Malformed token (CRLF) is refused without echoing the token value.
    const badTok = OWN_FACTORIES.github({ apiBase: base, token: 'SECRET_TOKEN_ABC\r\nX-Injected: yes' }, { projectDir: os.tmpdir() });
    const res = await tool(badTok, 'get_repository').handler({ owner: 'o', repo: 'r' });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /invalid header characters/);
    assert.ok(!res.content[0].text.includes('SECRET_TOKEN_ABC'));
    assert.deepEqual(hits, [], 'malformed token never sent');

    // Non-loopback plain http apiBase refused before fetch.
    const badBase = OWN_FACTORIES.github({ apiBase: 'http://example.invalid', token: 'T' }, { projectDir: os.tmpdir() });
    const r2 = await tool(badBase, 'get_repository').handler({ owner: 'o', repo: 'r' });
    assert.equal(r2.isError, true);
    assert.match(r2.content[0].text, /must use https/);

    // Normal request goes through and does not leak the token in output/error.
    const normal = await tool(adapter, 'get_repository').handler({ owner: 'o', repo: 'r' });
    assert.equal(normal.isError, undefined);
    assert.ok(hits.some((u) => u === '/repos/o/r'));
  } finally { await new Promise((r) => server.close(r)); }
});

test('apply_patch handles deletion/addition lines beginning with -- / ++ and still creates new files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93pt-'));
  try {
    fs.writeFileSync(path.join(dir, 'f.txt'), 'keep\n-- comment\nold\n', 'utf8');
    const adapter = OWN_FACTORIES.filesystem({ roots: [dir] }, { projectDir: dir });
    const patch = '--- a/f.txt\n+++ b/f.txt\n@@ -1,3 +1,2 @@\n keep\n--- comment\n-old\n+++ added\n';
    const res = await tool(adapter, 'apply_patch').handler({ patch, dryRun: false });
    assert.equal(res.isError, undefined, res.content[0].text);
    assert.equal(fs.readFileSync(path.join(dir, 'f.txt'), 'utf8'), 'keep\n++ added\n');
    const np = '--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,2 @@\n+line1\n+line2\n';
    const r2 = await tool(adapter, 'apply_patch').handler({ patch: np, dryRun: false });
    assert.equal(r2.isError, undefined, r2.content[0].text);
    assert.equal(fs.readFileSync(path.join(dir, 'new.txt'), 'utf8'), 'line1\nline2');
  } finally { rmDir(dir); }
});

test('filesystem: negative maxBytes, read errors, hardlink-via-symlink, search skips hardlinks, symlink create_directory', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93fs-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93fsout-'));
  try {
    const adapter = OWN_FACTORIES.filesystem({ roots: [dir] }, { projectDir: dir });
    const f = path.join(dir, 'a.txt');
    fs.writeFileSync(f, 'hello world\n', 'utf8');
    const neg = await tool(adapter, 'read_file').handler({ path: f, maxBytes: -5 });
    assert.equal(neg.isError, undefined, neg.content[0].text);
    const missing = await tool(adapter, 'edit_file').handler({ path: path.join(dir, 'missing.txt'), oldText: 'a', newText: 'b' });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /cannot read file/);

    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'SECRET_SEARCH_VALUE\n', 'utf8');
    const hard = path.join(dir, 'hard.txt');
    let linked = true;
    try { fs.linkSync(victim, hard); } catch (_) { linked = false; }
    if (linked) {
      const link = path.join(dir, 'link.txt');
      try { fs.symlinkSync(hard, link, 'file'); } catch (_) { /* ignore */ }
      let linkLst = null;
      try { linkLst = fs.lstatSync(link); } catch (_) { linkLst = null; }
      if (linkLst) {
        const viaLink = await tool(adapter, 'read_file').handler({ path: link });
        assert.equal(viaLink.isError, true, 'symlink to hardlinked file refused');
        assert.match(viaLink.content[0].text, /hardlinked/);
      }
      const srch = await tool(adapter, 'search').handler({ query: 'SECRET_SEARCH_VALUE', path: dir });
      assert.ok(!srch.content[0].text.includes('SECRET_SEARCH_VALUE'));
    }
    fs.mkdirSync(path.join(dir, 'real'));
    const dlink = path.join(dir, 'dlink');
    let dirLinked = true;
    try { fs.symlinkSync(path.join(dir, 'real'), dlink, process.platform === 'win32' ? 'junction' : 'dir'); } catch (_) { dirLinked = false; }
    if (dirLinked) {
      const cdir = await tool(adapter, 'create_directory').handler({ path: dlink });
      assert.equal(cdir.isError, true);
      assert.match(cdir.content[0].text, /symlink/);
    }
    // Overwriting an existing regular file via move_file still works.
    fs.writeFileSync(path.join(dir, 'src.txt'), 'SRC', 'utf8');
    fs.writeFileSync(path.join(dir, 'dst.txt'), 'DST', 'utf8');
    const mv = await tool(adapter, 'move_file').handler({ source: path.join(dir, 'src.txt'), destination: path.join(dir, 'dst.txt'), overwrite: true });
    assert.equal(mv.isError, undefined, mv.content[0].text);
    assert.equal(fs.readFileSync(path.join(dir, 'dst.txt'), 'utf8'), 'SRC');
    assert.ok(!fs.existsSync(path.join(dir, 'src.txt')));
  } finally { rmDir(dir); rmDir(outside); }
});

test('memory rename_memory requires id or non-empty old_title', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93mem-'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93memd-'));
  try {
    await withHome(home, async () => {
      const adapter = OWN_FACTORIES.memory({ roots: [dir] }, { projectDir: dir });
      const saved = await tool(adapter, 'memory_save').handler({ title: 'Note', content: 'body' });
      assert.equal(saved.isError, undefined, saved.content[0].text);
      const bad = await tool(adapter, 'rename_memory').handler({ title: 'Renamed' });
      assert.equal(bad.isError, true);
      assert.match(bad.content[0].text, /id or old_title is required/);
    });
  } finally { rmDir(home); rmDir(dir); }
});

test('bug-hunter report save refuses a symlinked reports directory (outside untouched)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93bh-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93bhp-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93bho-'));
  try {
    fs.writeFileSync(path.join(project, 'x.js'), 'const x = 1;\n', 'utf8');
    let linked = true;
    try { fs.symlinkSync(outside, path.join(home, 'reports'), process.platform === 'win32' ? 'junction' : 'dir'); } catch (_) { linked = false; }
    if (!linked) return;
    await withHome(home, async () => {
      const adapter = OWN_FACTORIES['bug-hunter']({ roots: [project] }, { projectDir: project });
      const res = await tool(adapter, 'bug_hunter_report').handler({ save: true, path: project });
      assert.equal(res.isError, undefined);
      const parsed = JSON.parse(res.content[0].text);
      assert.equal(parsed.savedPath, null, 'symlinked reports dir must not be written');
      assert.deepEqual(fs.readdirSync(outside), [], 'outside dir untouched');
    });
  } finally { rmDir(home); rmDir(project); rmDir(outside); }
});

test('git-own scrubs GIT_* environment overrides', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93git-'));
  try {
    const repoA = path.join(base, 'a'); const repoB = path.join(base, 'b');
    fs.mkdirSync(repoA); fs.mkdirSync(repoB);
    for (const d of [repoA, repoB]) {
      git(d, ['init', '-q']);
      git(d, ['config', 'user.email', 't@example.invalid']);
      git(d, ['config', 'user.name', 'T']);
    }
    fs.writeFileSync(path.join(repoA, 'a.txt'), 'a', 'utf8');
    fs.writeFileSync(path.join(repoB, 'b.txt'), 'b', 'utf8');
    git(repoA, ['add', '.']); git(repoA, ['commit', '-q', '-m', 'A']);
    git(repoB, ['add', '.']); git(repoB, ['commit', '-q', '-m', 'B']);
    const adapter = OWN_FACTORIES['git-own']({ roots: [repoA], cwd: repoA }, { projectDir: repoA });
    const prev = process.env.GIT_DIR;
    process.env.GIT_DIR = path.join(repoB, '.git');
    try {
      const res = await tool(adapter, 'git_status').handler({});
      assert.equal(res.isError, undefined, res.content[0].text);
      assert.ok(!res.content[0].text.includes('b.txt'), 'GIT_DIR pointing at repoB ignored');
    } finally {
      if (prev == null) delete process.env.GIT_DIR; else process.env.GIT_DIR = prev;
    }
  } finally { rmDir(base); }
});

test('workspace open_dashboard brackets IPv6 hosts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93ws-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p93wsh-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  const m = new Marina({
    projectDir: dir, mode: 'editing',
    dashboard: { host: '::1', port: 4310 },
    adapters: { workspace: { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await m.init();
    const res = JSON.parse((await m.call('workspace_open_dashboard', { open: false })).content[0].text);
    assert.equal(res.url, 'http://[::1]:4310');
  } finally {
    m.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
