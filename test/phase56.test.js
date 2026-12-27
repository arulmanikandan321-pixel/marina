'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const presets = require('../src/presets');
const { OWN_FACTORIES } = require('../src/own');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); } catch (_) { /* ignore */ } }
function tool(adapter, name) {
  const found = adapter.tools.find((t) => t.name === name);
  assert.ok(found, 'missing tool ' + adapter.id + '__' + name);
  return found;
}
function json(res) {
  assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text);
  return JSON.parse(res.content[0].text);
}
function git(dir, args) {
  return execFileSync('git', ['-c', 'user.email=t@t.t', '-c', 'user.name=T', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('Pass 16 policy gating, allowlist dedup and stale copy fixes', () => {
  const allow = presets.MODES.find((m) => m.id === 'query-projects').allowTools;
  assert.equal(new Set(allow).size, allow.length, 'query-projects allowlist has no duplicate entries');
  for (const [adapter, name] of [
    ['filesystem', 'unified_diff'], ['dev-tools', 'npm_ls'], ['memory', 'memory_export'],
  ]) assert.equal(presets.isToolDisabledByMode('query-projects', adapter, name), false, adapter + '__' + name + ' must be allowed');
  for (const [adapter, name] of [
    ['filesystem', 'copy_file'], ['git-own', 'git_fetch'], ['git-own', 'git_stash_save'],
    ['git-own', 'git_branch_delete'], ['git-own', 'git_tag_create'], ['dev-tools', 'npm_outdated'],
    ['workflow', 'checkpoint_restore'], ['browser-own', 'browser_select_option'], ['browser-own', 'browser_reload'],
  ]) {
    assert.equal(presets.isToolDisabledByMode('planning', adapter, name), true, adapter + '__' + name + ' denied in planning');
    assert.equal(presets.isToolDisabledByMode('query-projects', adapter, name), true, adapter + '__' + name + ' denied in query-projects');
  }
  for (const [adapter, name] of [
    ['filesystem', 'copy_file'], ['git-own', 'git_fetch'], ['git-own', 'git_stash_save'],
    ['git-own', 'git_branch_delete'], ['git-own', 'git_tag_create'], ['workflow', 'checkpoint_restore'],
  ]) assert.equal(presets.modeRequiresConfirm('interactive', adapter, name), true, adapter + '__' + name + ' confirm-gated');
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  assert.ok(!readme.includes('(33, 544 tools)'), 'README old own tool count is not stale');
  assert.ok(readme.includes('(34, 565 tools)'), 'README reports 565 static own tools');
  assert.ok(!PAGE.includes("smoke matrix';;"), 'dashboard tooltip has no stray semicolon');
});

test('Pass 16 filesystem copy_file and unified_diff: overwrite guard, root containment, LCS hunks', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p56-fs-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\nfour\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'b.txt'), 'one\nTWO\nthree\nfive\nfour\n', 'utf8');
    const ctx = { projectDir: dir };
    const fso = OWN_FACTORIES.filesystem({ roots: [dir] }, ctx);
    const copy = await tool(fso, 'copy_file').handler({ from: 'a.txt', to: 'nested/copy.txt' });
    const copied = json(copy);
    assert.equal(copied.ok, true);
    assert.equal(copied.overwritten, false);
    assert.equal(copied.bytes, Buffer.byteLength('one\ntwo\nthree\nfour\n'));
    assert.equal(fs.readFileSync(path.join(dir, 'nested', 'copy.txt'), 'utf8'), 'one\ntwo\nthree\nfour\n');
    assert.equal((await tool(fso, 'copy_file').handler({ from: 'a.txt', to: 'nested/copy.txt' })).isError, true);
    const ow = json(await tool(fso, 'copy_file').handler({ from: 'b.txt', to: 'nested/copy.txt', overwrite: true }));
    assert.equal(ow.overwritten, true);
    assert.equal(fs.readFileSync(path.join(dir, 'nested', 'copy.txt'), 'utf8'), 'one\nTWO\nthree\nfive\nfour\n');
    assert.equal((await tool(fso, 'copy_file').handler({ from: 'a.txt', to: '../outside.txt' })).isError, true);
    const diff = json(await tool(fso, 'unified_diff').handler({ left: 'a.txt', right: 'b.txt', context: 1 }));
    assert.equal(diff.identical, false);
    assert.ok(diff.hunks >= 1);
    assert.ok(diff.diff.includes('--- a/a.txt') && diff.diff.includes('+++ b/b.txt'));
    assert.ok(diff.diff.includes('-two') && diff.diff.includes('+TWO') && diff.diff.includes('+five'));
    assert.match(diff.diff, /^@@ -\d+,\d+ \+\d+,\d+ @@/m);
    const same = json(await tool(fso, 'unified_diff').handler({ left: 'a.txt', right: 'nested/copy.txt', context: 1 }));
    assert.equal(same.identical, false);
    const itself = json(await tool(fso, 'unified_diff').handler({ left: 'a.txt', right: 'a.txt' }));
    assert.equal(itself.identical, true);
    assert.equal(itself.hunks, 0);
  } finally { rmDir(dir); }
});

test('Pass 16 git fetch / stash_save / branch_delete / tag_create on a real git repo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p56-git-'));
  const remote = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p56-remote-'));
  try {
    git(remote, ['init', '-q', '--bare']);
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'T']);
    git(dir, ['commit', '--allow-empty', '-q', '-m', 'c0']);
    fs.writeFileSync(path.join(dir, 'app.js'), 'const x = 1;\n', 'utf8');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-q', '-m', 'c1']);
    git(dir, ['remote', 'add', 'origin', remote.replace(/\\/g, '/')]);
    git(dir, ['push', '-q', 'origin', 'HEAD']);
    const ctx = { projectDir: dir };
    const gitO = OWN_FACTORIES['git-own']({ cwd: dir }, ctx);
    const fetched = await tool(gitO, 'git_fetch').handler({ remote: 'origin' });
    assert.ok(!fetched.isError, fetched.content[0].text);
    assert.equal((await tool(gitO, 'git_fetch').handler({ remote: '--upload-pack=evil' })).isError, true);
    const tag = await tool(gitO, 'git_tag_create').handler({ name: 'v1.0.0', message: 'release 1' });
    assert.ok(!tag.isError, tag.content[0].text);
    assert.ok(git(dir, ['tag', '--list']).includes('v1.0.0'));
    assert.equal((await tool(gitO, 'git_tag_create').handler({ name: 'bad..tag' })).isError, true);
    git(dir, ['branch', 'feature']);
    const delBranch = await tool(gitO, 'git_branch_delete').handler({ name: 'feature' });
    assert.ok(!delBranch.isError, delBranch.content[0].text);
    const cur = git(dir, ['branch', '--show-current']).trim();
    assert.equal((await tool(gitO, 'git_branch_delete').handler({ name: cur })).isError, true);
    fs.writeFileSync(path.join(dir, 'app.js'), 'const x = 2;\n', 'utf8');
    const stashed = await tool(gitO, 'git_stash_save').handler({ message: 'wip pass16' });
    assert.ok(!stashed.isError, stashed.content[0].text);
    assert.match(git(dir, ['stash', 'list']), /wip pass16/);
    assert.equal(git(dir, ['status', '--short']).trim(), '');
  } finally { rmDir(dir); rmDir(remote); }
});

test('Pass 16 dev-tools npm_ls, workflow checkpoint_restore and memory_export', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p56-misc-'));
  const oldHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  try {
    const fixture = path.join(dir, 'npmproj');
    fs.mkdirSync(path.join(fixture, 'node_modules', 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ name: 'p16', version: '1.0.0', dependencies: { alpha: '1.0.0' } }));
    fs.writeFileSync(path.join(fixture, 'node_modules', 'alpha', 'package.json'), JSON.stringify({ name: 'alpha', version: '1.0.0' }));
    const dt = OWN_FACTORIES['dev-tools']({ cwd: fixture, roots: [fixture] }, { projectDir: fixture });
    const ls = json(await tool(dt, 'npm_ls').handler({ timeoutMs: 60000 }));
    assert.equal(ls.ok, true);
    assert.equal(ls.name, 'p16');
    assert.equal(ls.count, 1, 'npm ls reports installed packages');
    assert.equal(ls.missing, 0);

    const wf = OWN_FACTORIES.workflow({}, { projectDir: dir });
    const plan = json(await tool(wf, 'plan_create').handler({ title: 'Pass 16', steps: ['a', 'b', 'c'] }));
    await tool(wf, 'plan_update_step').handler({ id: plan.plan.id, stepNumber: 1, status: 'done' });
    await tool(wf, 'plan_update_step').handler({ id: plan.plan.id, stepNumber: 2, status: 'done' });
    const cp = json(await tool(wf, 'checkpoint_save').handler({ label: 'p16-cp', projectDir: dir }));
    assert.equal(cp.checkpoint.plans.find((p) => p.id === plan.plan.id).done, 2);
    await tool(wf, 'plan_update_step').handler({ id: plan.plan.id, stepNumber: 1, status: 'pending' });
    await tool(wf, 'plan_update_step').handler({ id: plan.plan.id, stepNumber: 2, status: 'pending' });
    const restored = json(await tool(wf, 'checkpoint_restore').handler({ id: cp.checkpoint.id }));
    assert.equal(restored.ok, true);
    assert.equal(restored.restoredPlans[0].done, 2);
    assert.equal(json(await tool(wf, 'plan_get').handler({ id: plan.plan.id })).plan.steps.filter((s) => s.status === 'done').length, 2);
    assert.equal((await tool(wf, 'checkpoint_restore').handler({ id: 'nope' })).isError, true);

    const mem = OWN_FACTORIES.memory({}, { projectDir: dir });
    await tool(mem, 'memory_save').handler({ title: 'Note A', content: 'Marina checkpoint context', tags: ['p16', 'qa'] });
    const expJson = json(await tool(mem, 'memory_export').handler({ query: 'checkpoint' }));
    assert.equal(expJson.count, 1);
    assert.equal(expJson.notes[0].title, 'Note A');
    const md = (await tool(mem, 'memory_export').handler({ format: 'markdown', tag: 'p16' })).content[0].text;
    assert.match(md, /## Note A/);
    assert.match(md, /Tags: p16, qa/);
    assert.match(md, /Marina checkpoint context/);
  } finally {
    if (oldHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = oldHome;
    rmDir(dir);
  }
});
