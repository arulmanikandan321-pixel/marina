'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard } = require('../src/dashboard');
const { buildContextExport, applyContextExport } = require('../src/contextExport');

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
function initRepo(dir) {
  git(dir, ['init', '-q']);
  git(dir, ['config', 'user.email', 't@t.t']);
  git(dir, ['config', 'user.name', 'Tester']);
}
function commitAll(dir, msg) {
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-qm', msg]);
}

test('code-review detect_changes: -z renames, staged+unstaged sums, base errors vs empty base diff', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p72a-'));
  try {
    fs.writeFileSync(path.join(dir, 'old.js'), 'one\ntwo\n');
    fs.writeFileSync(path.join(dir, 'tracked.js'), 'base\n');
    initRepo(dir);
    commitAll(dir, 'init');
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });

    // Staged rename + unstaged edit on the destination.
    git(dir, ['mv', 'old.js', 'new.js']);
    fs.appendFileSync(path.join(dir, 'new.js'), 'three\n');
    // Staged +2 lines, then unstaged +3 lines on a tracked file.
    fs.writeFileSync(path.join(dir, 'tracked.js'), 'base\ns1\ns2\n');
    git(dir, ['add', 'tracked.js']);
    fs.appendFileSync(path.join(dir, 'tracked.js'), 'u1\nu2\nu3\n');

    const detected = parse(await tool(adapter, 'detect_changes').handler({}));
    const renamed = detected.changes.find((c) => c.path === 'new.js');
    assert.ok(renamed, 'rename destination reported: ' + JSON.stringify(detected.changes));
    assert.equal(renamed.renamedFrom, 'old.js');
    assert.ok(!detected.changes.some((c) => c.path === 'old.js'), 'rename source not listed as a change');
    const tracked = detected.changes.find((c) => c.path === 'tracked.js');
    assert.ok(tracked, 'tracked change reported');
    assert.equal(tracked.added, 5, 'staged+unstaged added lines summed: ' + JSON.stringify(tracked));

    // Invalid base must surface as an error, never silently fall back to working tree.
    const badBase = await tool(adapter, 'detect_changes').handler({ base: 'no-such-ref-xyz' });
    assert.equal(badBase.isError, true, 'invalid base errors');

    // Commit everything, then dirty the tree: base...HEAD with HEAD as base is a
    // legitimately empty diff and must return zero changes (no working-tree fallback).
    commitAll(dir, 'rename+edit');
    fs.appendFileSync(path.join(dir, 'tracked.js'), 'dirty-uncommitted\n');
    const emptyBase = parse(await tool(adapter, 'detect_changes').handler({ base: 'HEAD' }));
    assert.equal(emptyBase.count, 0, 'empty base diff stays empty despite dirty tree');

    // Base diff across the rename commit reports the rename destination + source.
    const across = parse(await tool(adapter, 'detect_changes').handler({ base: 'HEAD~1' }));
    const acrossRenamed = across.changes.find((c) => c.path === 'new.js');
    assert.ok(acrossRenamed, 'base diff includes rename destination: ' + JSON.stringify(across.changes));
    assert.equal(acrossRenamed.renamedFrom, 'old.js');
  } finally { rmDir(dir); }
});

test('code-review test gaps: expanded counterpart layouts; affected_flows stem matching is exact', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p72b-'));
  try {
    const write = (rel, body) => {
      const abs = path.join(dir, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, body);
    };
    write('src/Foo.java', 'class Foo {}\n');
    write('src/FooTest.java', 'class FooTest {}\n');
    write('src/bar.py', 'def bar():\n    pass\n');
    write('tests/test_bar.py', 'def test_bar():\n    pass\n');
    write('src/util.js', 'function util() { return 1; }\nmodule.exports = { util };\n');
    write('tests/unit/src/util.test.js', 'test("u", () => {});\n');
    write('src/legacy.js', 'function legacy() { return 1; }\nmodule.exports = { legacy };\n');
    write('src/legacy.test.ts', 'test("l", () => {});\n');
    write('src/a.js', 'function aFn() { return 1; }\nmodule.exports = { aFn };\n');
    write('src/apple.js', 'function appleFn() { return 1; }\nmodule.exports = { appleFn };\n');
    write('tests/a.test.js', 'test("a", () => {});\n');
    write('tests/apple.test.js', 'test("apple", () => {});\n');
    initRepo(dir);
    commitAll(dir, 'init');

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const gaps = parse(await tool(adapter, 'test_gaps').handler({ files: ['src/Foo.java', 'src/bar.py', 'src/util.js', 'src/legacy.js'] }));
    assert.deepEqual(gaps.gaps, [], 'all expanded layouts count as covered: ' + JSON.stringify(gaps));
    assert.equal(gaps.covered.length, 4);

    const affected = parse(await tool(adapter, 'affected_flows').handler({ files: ['src/a.js'] }));
    assert.ok(affected.tests.includes('tests/a.test.js'), 'own test related: ' + affected.tests.join(', '));
    assert.ok(!affected.tests.includes('tests/apple.test.js'), 'apple test must not overmatch seed a.js');
  } finally { rmDir(dir); }
});

test('memory recall: relevance outranks recency, invalid project filter matches nothing, word-start tokens', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p72home-'));
  const projDir = path.join(home, 'proj', 'delivery_app');
  fs.mkdirSync(projDir, { recursive: true });
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const mem = require('../src/own/memory');
    mem.saveNote({ title: 'Zebra project note', content: 'zebrauniq deployment steps for this project', project: 'delivery_app' });
    for (let i = 0; i < 12; i++) {
      mem.saveNote({ title: 'Universal filler ' + i, content: 'general note number ' + i + ' about other things', project: '' });
    }
    mem.saveNote({ title: 'Other project note', content: 'zebrauniq secret from another project', project: 'marina' });

    const adapter = OWN_FACTORIES.memory({}, { projectDir: projDir });
    const recalled = await adapter.getPrompt('recall', { query: 'zebrauniq' });
    const body = recalled.messages[0].content.text;
    assert.ok(body.includes('Zebra project note'), 'matching project note survives 12 newer universal notes');
    assert.ok(!body.includes('Other project note'), 'other-project note never leaks into recall');
    const universalInBody = (body.match(/Universal filler/g) || []).length;
    assert.ok(universalInBody <= 9, 'non-matching universal notes only fill remaining slots: ' + universalInBody);

    const listTool = tool(adapter, 'memory_list');
    const invalid = parse(await listTool.handler({ project: '!!!' }));
    assert.deepEqual(invalid, [], 'invalid project filter matches nothing');
    const filtered = parse(await listTool.handler({ project: 'delivery_app' }));
    assert.ok(filtered.some((n) => n.title === 'Zebra project note'));
    assert.ok(!filtered.some((n) => n.title === 'Other project note'), 'project filter excludes other projects');

    mem.saveNote({ title: 'Substring trap', content: 'he said it is available', project: '' });
    const aiQuery = parse(await listTool.handler({ query: 'ai' }));
    assert.ok(!aiQuery.some((n) => n.title === 'Substring trap'), "'ai' must not substring-match 'said/available'");
    const prefixQuery = parse(await listTool.handler({ query: 'zebra' }));
    assert.ok(prefixQuery.some((n) => n.title === 'Zebra project note'), "word-prefix 'zebra' matches 'zebrauniq'");
    const cppQuery = parse(await listTool.handler({ query: 'C++' }));
    assert.deepEqual(cppQuery, [], 'zero-token query matches nothing');
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('semantic: long signatures and Allman bodies get correct end lines; wrong-class edit fallback guarded', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p72c-'));
  try {
    fs.writeFileSync(path.join(dir, 'sig.js'), [
      'function longSig(',
      '  alpha,',
      '  beta,',
      '  gamma,',
      '  delta',
      ') {',
      '  return alpha;',
      '}',
      'function withDefaults(opts = {})',
      '{',
      '  return opts;',
      '}',
      'function afterAll() { return 1; }',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'cls.js'), [
      'class Bar {',
      '  bar() { return 1; }',
      '}',
      '',
    ].join('\n'));
    const sem = OWN_FACTORIES.semantic({ roots: [dir], allowWrite: true }, { projectDir: dir });
    await tool(sem, 'index_project').handler({});

    const search = tool(sem, 'search_symbols');
    const longRes = parse(await search.handler({ query: 'longSig', lsp: false }));
    const longSym = longRes.symbols.find((s) => s.name === 'longSig');
    assert.ok(longSym, 'longSig found');
    assert.equal(longSym.endLine, 8, 'long signature block ends at closing brace line: ' + JSON.stringify(longSym));

    const defRes = parse(await search.handler({ query: 'withDefaults', lsp: false }));
    const defSym = defRes.symbols.find((s) => s.name === 'withDefaults');
    assert.ok(defSym, 'withDefaults found');
    assert.equal(defSym.endLine, 12, 'Allman body not truncated at the default-object line: ' + JSON.stringify(defSym));

    const afterRes = parse(await search.handler({ query: 'afterAll', lsp: false }));
    const afterSym = afterRes.symbols.find((s) => s.name === 'afterAll');
    assert.ok(afterSym, 'afterAll found');
    assert.equal(afterSym.container, null, 'top-level symbol after long signatures has no false container');
    assert.equal(afterSym.qualifiedName, 'afterAll');

    // Qualified edit for a non-existent class must not silently edit another class's method.
    const edit = tool(sem, 'edit_symbol');
    const wrong = await edit.handler({ name: 'Foo.bar', action: 'replace', text: 'bar() { return 2; }', dryRun: true });
    assert.equal(wrong.isError, true, 'Foo.bar without path disambiguation must not edit Bar.bar: ' + wrong.content[0].text);
    const right = parse(await edit.handler({ name: 'Bar.bar', action: 'replace', text: 'bar() { return 2; }', dryRun: true }));
    assert.equal(right.symbol.name, 'bar');
  } finally { rmDir(dir); }
});

test('context export: TOML apply merges exactly once; header variants recognized; JSON conflicts refused', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p72d-'));
  try {
    const tomlPath = path.join(dir, 'config.toml');
    fs.writeFileSync(tomlPath, '[model_providers.custom]\nname = "test"\n\n[mcp_servers.marina]\ncommand = "old"\n\n[other]\nvalue = 1\n');
    applyContextExport('codex', { out: tomlPath, cwd: dir });
    const merged = fs.readFileSync(tomlPath, 'utf8');
    assert.equal((merged.match(/\[model_providers\.custom\]/g) || []).length, 1, 'other section appears once: ' + merged);
    assert.equal((merged.match(/\[other\]/g) || []).length, 1, 'trailing section appears once');
    assert.equal((merged.match(/\[mcp_servers\.marina\]/g) || []).length, 1, 'marina section appears once');
    assert.ok(!merged.includes('"old"'), 'old command replaced');

    const variantPath = path.join(dir, 'variant.toml');
    fs.writeFileSync(variantPath, '[mcp_servers.marina] # from an older config\ncommand = "old"\n\n[other]\nvalue = 2\n');
    applyContextExport('codex', { out: variantPath, cwd: dir });
    const variant = fs.readFileSync(variantPath, 'utf8');
    assert.equal((variant.match(/mcp_servers\.marina/g) || []).length, 1, 'commented header recognized and replaced once: ' + variant);
    assert.equal((variant.match(/\[other\]/g) || []).length, 1);

    const jsonPath = path.join(dir, 'opencode.json');
    fs.writeFileSync(jsonPath, JSON.stringify({ mcp: { servers: 'not-an-object' } }));
    assert.throws(() => buildContextExport('opencode-full', { out: jsonPath, cwd: dir }), /merge conflict/, 'non-object kind path refused');
    fs.writeFileSync(jsonPath, JSON.stringify({ mcp: 'text' }));
    assert.throws(() => buildContextExport('opencode-full', { out: jsonPath, cwd: dir }), /merge conflict/, 'non-object intermediate refused');
    // Sibling servers still merge cleanly.
    fs.writeFileSync(jsonPath, JSON.stringify({ mcp: { servers: { other: { command: 'x' } } } }));
    const built = buildContextExport('opencode-full', { out: jsonPath, cwd: dir });
    assert.ok(built.config.mcp.servers.other, 'sibling server preserved');
    assert.ok(built.config.mcp.servers.marina, 'marina entry merged');
  } finally { rmDir(dir); }
});

test('app-settings: invalid context/modes/encoding rejected before any mutation is persisted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p72e-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const badCtx = await post('/api/app-settings', { dashboard: { host: 'localhost' }, context: 'no-such-context' });
    assert.equal(badCtx.status, 400);
    let onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.dashboard.host, '127.0.0.1', 'host change must not persist when context is invalid');
    assert.equal(marina.config.dashboard.host, '127.0.0.1', 'in-memory host unchanged on rejected request');

    const badModes = await post('/api/app-settings', { dashboard: { host: 'localhost' }, modes: [] });
    assert.equal(badModes.status, 400);
    const badModeName = await post('/api/app-settings', { modes: ['no-such-mode'] });
    assert.equal(badModeName.status, 400);
    const badEncoding = await post('/api/app-settings', { dashboard: { host: 'localhost' }, fileEncoding: 'bogus-encoding-xyz' });
    assert.equal(badEncoding.status, 400);
    onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.dashboard.host, '127.0.0.1', 'no partial mutation persisted');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});
