'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const presets = require('../src/presets');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
function parse(res) {
  assert.ok(!res.isError, (res.content || []).map((c) => c.text).join('\n'));
  return JSON.parse(res.content[0].text);
}
function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, 'git ' + args.join(' ') + ' failed: ' + r.stderr);
  return r.stdout;
}
function writeFile(dir, rel, body) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, 'utf8');
}

test('query-projects: token-leaking/spawning/write-capable tools denied, read tools still allowed', () => {
  const denied = [
    ['workspace', 'open_dashboard'], ['marina', 'open_dashboard'],
    ['bug-hunter', 'bug_hunter_report'], ['lsp', 'smoke'], ['semantic', 'index_project'],
  ];
  for (const [adapter, toolName] of denied) {
    assert.equal(presets.isToolDisabledByMode('query-projects', adapter, toolName), true, adapter + '/' + toolName + ' denied');
    assert.equal(presets.isToolDisabledByMode('planning', adapter, toolName), true, adapter + '/' + toolName + ' denied in planning');
  }
  const allowed = [
    ['bug-hunter', 'bug_hunter_scan'], ['bug-hunter', 'bug_hunter_diff_scan'],
    ['skills', 'skills_list'], ['skills', 'skills_get'],
    ['code-review', 'status'], ['code-review', 'detect_changes'], ['code-review', 'pre_merge_check'],
    ['semantic', 'search_symbols'], ['workspace', 'query_project'],
  ];
  for (const [adapter, toolName] of allowed) {
    assert.equal(presets.isToolDisabledByMode('query-projects', adapter, toolName), false, adapter + '/' + toolName + ' allowed');
  }
});

test('legacy prompt snapshot is not captured from a partial (starting-adapter) collection', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74a-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = { disabled: [] };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const fake = {
        id: 'fake-late', status: 'starting', kind: 'own', manifest: { type: 'own' },
        own: { prompts: () => [{ name: 'foo', description: 'late' }], getPrompt: async () => null },
      };
      marina.state.set('fake-late', fake);
      const during = marina.listPrompts().map((p) => p.name);
      assert.ok(during.includes('memory_recall'));
      assert.equal(marina._legacyPromptEnabledSnapshot, null, 'no snapshot capture while an adapter is starting');
      fake.status = 'ready';
      const after = marina.listPrompts({ includeDisabled: true });
      const fakeEntry = after.find((p) => p.name === 'fake_late_foo');
      assert.ok(fakeEntry && fakeEntry.disabled === false, 'adapter ready at capture time is in the snapshot baseline');
      assert.ok(marina._legacyPromptEnabledSnapshot && marina._legacyPromptEnabledSnapshot.has('fake-late\x00foo'));
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});

test('code-review: Go /v2 + dotless modules, Rust pub use/longest-prefix/nested groups, Java nested types', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74b-'));
  try {
    writeFile(dir, 'go.mod', 'module example.com/proj\n\ngo 1.22\n');
    writeFile(dir, 'main.go', 'package main\nimport (\n\t"example.com/proj/util/v2"\n\t"myapp/internal/foo"\n)\nfunc main() { util.Add(); foo.Run() }\n');
    writeFile(dir, 'util/util.go', 'package util\nfunc Add() {}\n');
    writeFile(dir, 'myapp/internal/foo/foo.go', 'package foo\nfunc Run() {}\n');
    writeFile(dir, 'src/lib.rs', 'pub use crate::foo::Bar;\nuse crate::{foo::Baz, baz::{Qux, Zap}};\npub fn run() {}\n');
    writeFile(dir, 'src/foo.rs', 'pub struct Bar;\npub struct Baz;\n');
    writeFile(dir, 'src/baz.rs', 'pub struct Qux;\npub struct Zap;\n');
    writeFile(dir, 'src/main/java/com/example/App.java', 'package com.example;\nimport com.example.lib.Helper.Inner;\nclass App { Helper.Inner inner; }\n');
    writeFile(dir, 'src/main/java/com/example/lib/Helper.java', 'package com.example.lib;\nclass Helper { static class Inner {} }\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const impactedOf = async (file) => (parse(await tool(adapter, 'affected_flows').handler({ files: [file] }))).impacted.map((i) => i.path);
    assert.ok((await impactedOf('util/util.go')).includes('main.go'), 'Go /v2 module import resolves');
    assert.ok((await impactedOf('myapp/internal/foo/foo.go')).includes('main.go'), 'dotless module import resolves');
    assert.ok((await impactedOf('src/foo.rs')).includes('src/lib.rs'), 'Rust pub use + longest-prefix resolves foo.rs');
    assert.ok((await impactedOf('src/baz.rs')).includes('src/lib.rs'), 'Rust nested group resolves baz.rs');
    assert.ok((await impactedOf('src/main/java/com/example/lib/Helper.java')).includes('src/main/java/com/example/App.java'), 'Java nested type import resolves to enclosing file');
  } finally { rmDir(dir); }
});

test('code-review findings: added secret at EOF without newline is keyed correctly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74c-'));
  try {
    writeFile(dir, 'src/app.js', 'function app() { return 1; }\nconst apiKey = "sk_live_aaaa1111";');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    writeFile(dir, 'src/app.js', 'function app() { return 1; }\nconst apiKey = "sk_live_bbbb2222";');
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const review = parse(await tool(adapter, 'review_changes').handler({}));
    assert.ok(review.findings.some((f) => f.kind === 'possible-secret' && f.line === 2), 'EOF secret line keyed at line 2: ' + JSON.stringify(review.findings));
  } finally { rmDir(dir); }
});

test('memory recall: invalid project filter yields nothing; explicit other project skips project files', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74home-'));
  const projDir = path.join(home, 'proj', 'delivery_app');
  fs.mkdirSync(projDir, { recursive: true });
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const mem = require('../src/own/memory');
    mem.saveNote({ title: 'Universal marker note', content: 'always relevant content here', project: '' });
    writeFile(projDir, '.marina/memory/projfile.md', '# Project file note\nunique token content here\n');
    const adapter = OWN_FACTORIES.memory({}, { projectDir: projDir });

    const invalid = await adapter.getPrompt('recall', { query: '', project: '!!!' });
    assert.ok(!invalid.messages[0].content.text.includes('Universal marker note'), 'invalid filter returns no global notes');
    assert.ok(!invalid.messages[0].content.text.includes('Project file note'), 'invalid filter returns no project files');

    const other = await adapter.getPrompt('recall', { query: 'unique token', project: 'someone_else' });
    assert.ok(!other.messages[0].content.text.includes('Project file note'), 'explicit other project skips current project files');

    const current = await adapter.getPrompt('recall', { query: 'unique token' });
    assert.ok(current.messages[0].content.text.includes('Project file note'), 'default recall includes current project files');
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('semantic hashSweepMs=0 (sweep disabled) is accepted; stat signature still rebuilds on real edits', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74d-'));
  try {
    const file = path.join(dir, 'a.js');
    fs.writeFileSync(file, 'function alphaFn() { return 1; }\n', 'utf8');
    const sem = OWN_FACTORIES.semantic({ roots: [dir], hashSweepMs: 0 }, { projectDir: dir });
    await tool(sem, 'index_project').handler({});
    const before = parse(await tool(sem, 'search_symbols').handler({ query: 'alphaFn', exact: true, lsp: false }));
    assert.ok(before.symbols.some((s) => s.name === 'alphaFn'));
    fs.writeFileSync(file, 'function omegaFn() { return 1; }\n', 'utf8');
    const after = parse(await tool(sem, 'search_symbols').handler({ query: 'omegaFn', exact: true, lsp: false }));
    assert.ok(after.symbols.some((s) => s.name === 'omegaFn'), 'stat-signature rebuild still works with the sweep disabled');
  } finally { rmDir(dir); }
});

test('dashboard: app-settings type strictness + broken-symlink export containment', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74e-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p74out-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    assert.equal((await post('/api/app-settings', { dashboard: { port: true } })).status, 400, 'boolean port rejected');
    assert.equal((await post('/api/app-settings', { fileEncoding: 123 })).status, 400, 'numeric encoding rejected');
    assert.equal((await post('/api/app-settings', { modes: [123] })).status, 400, 'numeric mode rejected');
    assert.equal((await post('/api/app-settings', { dashboard: 'nope' })).status, 400, 'non-object dashboard rejected');

    const outsideFile = path.join(outside, 'target.toml');
    fs.writeFileSync(outsideFile, 'ORIGINAL\n');
    const linkPath = path.join(dir, 'link.toml');
    let linked = true;
    try { fs.symlinkSync(outsideFile, linkPath, 'file'); } catch (_) { linked = false; }
    if (!linked) { t.skip('symlink creation not permitted on this machine'); return; }
    const res = await post('/api/contexts/export', { name: 'codex', out: 'link.toml', write: true });
    assert.equal(res.status, 400, 'broken/escaping symlink target refused: ' + res.status);
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'ORIGINAL\n', 'outside target untouched');
  } finally { await dash.close(); marina.stop(); rmDir(dir); rmDir(outside); }
});
