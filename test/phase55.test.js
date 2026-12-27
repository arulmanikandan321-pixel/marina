'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const presets = require('../src/presets');
const { PAGE } = require('../src/dashboardPage');
const { OWN_FACTORIES } = require('../src/own');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); } catch (_) { /* ignore */ } }
function tool(adapter, name) {
  const found = adapter.tools.find((t) => t.name === name);
  assert.ok(found, 'missing tool ' + adapter.id + '__' + name);
  return found;
}
function json(res) { return JSON.parse(res.content[0].text); }
function git(dir, args) {
  return execFileSync('git', ['-c', 'user.email=t@t.t', '-c', 'user.name=T', ...args], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

test('Pass 15 policy, deduplication and stale-copy fixes', () => {
  const allow = presets.MODES.find((m) => m.id === 'query-projects').allowTools;
  assert.equal(new Set(allow).size, allow.length, 'query-projects allowlist has no duplicate entries');
  assert.equal(presets.isToolDisabledByMode('planning', 'filesystem', 'apply_patch'), true);
  assert.equal(presets.isToolDisabledByMode('query-projects', 'filesystem', 'apply_patch'), true);
  assert.equal(presets.modeRequiresConfirm('interactive', 'filesystem', 'apply_patch'), true);
  assert.equal(presets.isToolDisabledByMode('planning', 'workflow', 'checkpoint_save'), true);
  assert.equal(presets.isToolDisabledByMode('query-projects', 'workflow', 'checkpoint_save'), true);
  assert.equal(presets.isToolDisabledByMode('planning', 'browser-own', 'browser_press_key'), true);
  assert.equal(presets.isToolDisabledByMode('planning', 'browser-own', 'browser_dom_html'), true);
  for (const [adapter, name] of [
    ['filesystem', 'dir_diff'], ['git-own', 'git_diff_stats'], ['git-own', 'git_file_at_rev'],
    ['git-own', 'git_changed_files'], ['dev-tools', 'lockfile_diff'],
    ['deps-audit', 'sbom'], ['workflow', 'checkpoint_list'],
  ]) assert.equal(presets.isToolDisabledByMode('query-projects', adapter, name), false, adapter + '__' + name + ' must be allowed');
  assert.ok(PAGE.includes('69 LSP tools'), 'dashboard tooltip reports actual LSP tool count');
  assert.ok(!PAGE.includes('63 LSP tools'), 'no stale 63 LSP tools copy');
  const lspSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'lsp.js'), 'utf8');
  const ret = lspSrc.slice(lspSrc.lastIndexOf('  return {'));
  assert.equal((ret.match(/^\s{4}(rangeFormattingPreview|onTypeFormattingPreview),$/gm) || []).length, 2, 'LSP return object has no duplicate keys');
});

test('Pass 15 unified diff apply_patch and dir_diff: dry-run, strict context, add-file, zero-context hunk, root containment', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p55-fs-'));
  try {
    fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'a', 'app.js'), 'const x = 1;\nfunction f(){\n  return x;\n}\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'b'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'b', 'app.js'), 'const x = 2;\n', 'utf8');
    const ctx = { projectDir: dir };
    const fso = OWN_FACTORIES.filesystem({ roots: [dir] }, ctx);
    const patch = [
      '--- a/a/app.js', '+++ b/a/app.js', '@@ -1,3 +1,4 @@',
      ' const x = 1;', ' function f(){', '+  console.log(x);', '   return x;',
    ].join('\n') + '\n';
    const dry = json(await tool(fso, 'apply_patch').handler({ patch }));
    assert.equal(dry.applied, false);
    assert.equal(dry.files[0].path, 'a/app.js');
    assert.ok(!fs.readFileSync(path.join(dir, 'a', 'app.js'), 'utf8').includes('console.log'), 'dry-run writes nothing');
    const applied = json(await tool(fso, 'apply_patch').handler({ patch, dryRun: false }));
    assert.equal(applied.applied, true);
    assert.ok(fs.readFileSync(path.join(dir, 'a', 'app.js'), 'utf8').includes('console.log(x)'));
    const bad = await tool(fso, 'apply_patch').handler({ patch: patch.replace(' const x = 1;', ' const x = 999;') });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /context mismatch/);
    const add = ['--- /dev/null', '+++ b/a/new.js', '@@ -0,0 +1,2 @@', '+export const a=1;', '+export const b=2;'].join('\n') + '\n';
    const added = json(await tool(fso, 'apply_patch').handler({ patch: add, dryRun: false }));
    assert.equal(added.files[0].isNew, true);
    assert.equal(fs.readFileSync(path.join(dir, 'a', 'new.js'), 'utf8').trim().split('\n').length, 2);
    const escape = await tool(fso, 'apply_patch').handler({ patch: add.replace('+++ b/a/new.js', '+++ b/../outside.js') });
    assert.equal(escape.isError, true);
    const diff = json(await tool(fso, 'dir_diff').handler({ left: 'a', right: 'b' }));
    assert.equal(diff.counts.modified, 1);
    assert.equal(diff.counts.removed, 1, "new.js only in left directory");
    assert.equal(diff.counts.added, 0);
  } finally { rmDir(dir); }
});

test('Pass 15 git / dev-tools / deps-audit / workflow coding tools on a real git repo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p55-git-'));
  try {
    git(dir, ['init', '-q']);
    git(dir, ['commit', '--allow-empty', '-q', '-m', 'c0']);
    fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'a', 'app.js'), 'const x = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'p', version: '1.0.0', lockfileVersion: 3,
      packages: { '': { name: 'p', version: '1.0.0' }, 'node_modules/alpha': { version: '1.0.0', integrity: 'sha512-AAAA' }, 'node_modules/beta': { version: '2.0.0', dev: true } },
    }, null, 2));
    git(dir, ['add', '.']);
    git(dir, ['commit', '-q', '-m', 'c1']);
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({
      name: 'p', version: '1.0.0', lockfileVersion: 3,
      packages: { '': { name: 'p', version: '1.0.0' }, 'node_modules/alpha': { version: '1.1.0', integrity: 'sha512-AAAA' }, 'node_modules/gamma': { version: '3.0.0', integrity: 'sha512-BBBB' } },
    }, null, 2));
    const ctx = { projectDir: dir };
    const gitO = OWN_FACTORIES['git-own']({ cwd: dir }, ctx);
    const stats = json(await tool(gitO, 'git_diff_stats').handler({ from: 'HEAD~1', to: 'HEAD', numstat: true }));
    assert.equal(stats.files, 2);
    assert.equal(stats.added > 0, true);
    const atRev = json(await tool(gitO, 'git_file_at_rev').handler({ rev: 'HEAD', path: 'a/app.js' }));
    assert.equal(atRev.content, 'const x = 1;\n');
    const changed = json(await tool(gitO, 'git_changed_files').handler({ from: 'HEAD~1', to: 'HEAD' }));
    assert.equal(changed.files.some((f) => f.status === 'A' && f.file === 'a/app.js'), true);
    const dt = OWN_FACTORIES['dev-tools']({ cwd: dir, roots: [dir] }, ctx);
    const ld = json(await tool(dt, 'lockfile_diff').handler({ from: 'HEAD:package-lock.json', to: 'package-lock.json' }));
    assert.deepEqual(ld.changed.map((x) => x.name + '@' + x.from + '->' + x.to), ['alpha@1.0.0->1.1.0']);
    assert.deepEqual(ld.added.map((x) => x.name), ['gamma']);
    assert.deepEqual(ld.removed.map((x) => x.name), ['beta']);
    const da = OWN_FACTORIES['deps-audit']({ root: dir }, ctx);
    const sbom = json(await tool(da, 'sbom').handler({ includeDev: false }));
    assert.equal(sbom.bom.bomFormat, 'CycloneDX');
    assert.equal(sbom.bom.specVersion, '1.5');
    assert.equal(sbom.componentCount, 2);
    const wf = OWN_FACTORIES.workflow({}, ctx);
    const saved = json(await tool(wf, 'checkpoint_save').handler({ label: 'p55-check', note: 'probe', tags: ['t1'], projectDir: dir }));
    assert.equal(saved.ok, true);
    assert.equal(saved.checkpoint.label, 'p55-check');
    assert.equal(saved.checkpoint.head.length, 40);
    const listed = json(await tool(wf, 'checkpoint_list').handler({ id: saved.checkpoint.id }));
    assert.equal(listed.checkpoint.note, 'probe');
  } finally { rmDir(dir); }
});
