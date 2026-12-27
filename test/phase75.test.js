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
const { applyContextExport } = require('../src/contextExport');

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
async function withMarina(promptsCfg, mutateCfg, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = promptsCfg;
    if (mutateCfg) mutateCfg(cfg);
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try { return await fn(marina, dir); }
    finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
}

test('suffixed prompt collisions resolve to their own prompt and gate on their own entry', async () => {
  await withMarina({ disabled: [], enabled: ['x_foo_bar', 'x_foo_bar_2'] }, null, async (marina) => {
    marina.state.set('x', {
      id: 'x', status: 'ready', kind: 'own', manifest: { type: 'own' },
      own: {
        prompts: () => [{ name: 'Foo-Bar', description: 'first' }, { name: 'foo_bar', description: 'second' }],
        getPrompt: async (name) => ({ description: 'x', messages: [{ role: 'user', content: { type: 'text', text: 'got:' + name } }] }),
      },
    });
    const listed = marina.listPrompts({ includeDisabled: true }).filter((p) => p.adapter === 'x');
    assert.deepEqual(listed.map((p) => p.name), ['x_foo_bar', 'x_foo_bar_2']);
    assert.equal(listed[0].rawName, 'Foo-Bar');
    assert.equal(listed[1].rawName, 'foo_bar');

    const first = await marina.getPrompt('x_foo_bar', {});
    assert.ok(first && first.messages[0].content.text === 'got:Foo-Bar', 'flat base name executes the first prompt');
    const second = await marina.getPrompt('x_foo_bar_2', {});
    assert.ok(second && second.messages[0].content.text === 'got:foo_bar', 'suffixed name reaches the second prompt');
    const legacy = await marina.getPrompt('x__foo_bar', {});
    assert.ok(legacy && legacy.messages[0].content.text === 'got:foo_bar', 'legacy name resolves to its exact raw prompt');

    // Gate on the suffixed entry: base disabled, _2 enabled -> legacy form must succeed.
    marina.config.prompts = { disabled: ['x_foo_bar'], enabled: ['x_foo_bar_2'] };
    assert.equal(await marina.getPrompt('x_foo_bar', {}), null, 'disabled base blocked');
    const gated = await marina.getPrompt('x__foo_bar', {});
    assert.ok(gated && gated.messages[0].content.text === 'got:foo_bar', 'enabled _2 not blocked by base entry');
  });
});

test('legacy snapshot extends on adapter enable and on mode change', async () => {
  await withMarina({ disabled: [] }, (cfg) => { cfg.adapters['docker-own'].enabled = false; }, async (marina) => {
    marina.listPrompts(); // capture baseline (docker-own disabled)
    assert.ok(marina._legacyPromptEnabledSnapshot && marina._legacyPromptEnabledSnapshot.has('memory\x00recall'));
    assert.ok(!marina._legacyPromptEnabledSnapshot.has('docker-own\x00docker_status'), 'not captured while adapter disabled');
    await marina.setAdapterEnabled('docker-own', true);
    assert.ok(marina._legacyPromptEnabledSnapshot.has('docker-own\x00docker_status'), 'snapshot extended by _startAdapter hook on enable');
  });

  await withMarina({ disabled: [] }, (cfg) => { cfg.modes = ['no-memories']; }, async (marina) => {
    marina.listPrompts(); // capture while memory adapter is mode-denied
    assert.ok(marina._legacyPromptEnabledSnapshot);
    assert.ok(!marina._legacyPromptEnabledSnapshot.has('memory\x00recall'), 'mode-denied adapter prompts excluded at capture');
    marina.setMode('interactive');
    assert.ok(marina._legacyPromptEnabledSnapshot.has('memory\x00recall'), 'snapshot extended on mode change');
    assert.ok(presets.isToolDisabledByMode('planning', 'semantic', 'restart_language_server'), 'restart denied in planning');
    assert.equal(presets.isToolDisabledByMode('interactive', 'semantic', 'restart_language_server'), false, 'restart allowed in interactive');
  });
});

test('dashboard reset: persist failure restores config AND legacy snapshot', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75b-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  cfg.prompts = { disabled: [] };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    marina.listPrompts(); // capture snapshot
    const snapBefore = marina._legacyPromptEnabledSnapshot;
    assert.ok(snapBefore && snapBefore.size > 0);
    marina._persistConfig = () => false;
    const res = await post('/api/app-commands/reset-default', {});
    assert.equal(res.status, 500);
    assert.equal(marina._legacyPromptEnabledSnapshot, snapBefore, 'snapshot object restored after failed reset');
    assert.deepEqual(marina.config.prompts, { disabled: [] }, 'prompts config restored after failed reset');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('code-review: Go /v2 module in go.mod, Rust spaced use groups', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75c-'));
  try {
    writeFile(dir, 'go2/go.mod', 'module example.com/myapp/v2\n\ngo 1.22\n');
    writeFile(dir, 'go2/main.go', 'package main\nimport "example.com/myapp/v2/internal/foo"\nfunc main() { foo.Run() }\n');
    writeFile(dir, 'go2/internal/foo/foo.go', 'package foo\nfunc Run() {}\n');
    writeFile(dir, 'src/foo.rs', 'pub struct Bar;\n');
    writeFile(dir, 'src/spaced.rs', 'use crate :: foo :: { Bar };\npub fn f() { let _ = Bar; }\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const impactedOf = async (file) => (parse(await tool(adapter, 'affected_flows').handler({ files: [file] }))).impacted.map((i) => i.path);
    assert.ok((await impactedOf('go2/internal/foo/foo.go')).includes('go2/main.go'), 'Go module ending /v2 resolves subpackages');
    assert.ok((await impactedOf('src/foo.rs')).includes('src/spaced.rs'), 'spaced Rust use group resolves');
  } finally { rmDir(dir); }
});

test('memory: broken-symlink intermediate dir cannot escape project-memory containment', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75mem-'));
  const projDir = path.join(home, 'proj');
  const memDir = path.join(projDir, '.marina', 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  const outsideDir = path.join(home, 'outside-target');
  try {
    let linked = true;
    try { fs.symlinkSync(outsideDir, path.join(memDir, 'sub'), 'dir'); } catch (_) { linked = false; }
    if (!linked) { t.skip('symlink creation not permitted on this machine'); return; }
    const mem = require('../src/own/memory');
    assert.throws(() => mem.writeProjectMemory(projDir, 'sub/note.md', '# escaped\n'), /invalid memory name/, 'write through broken intermediate symlink refused');
    assert.ok(!fs.existsSync(path.join(outsideDir, 'note.md')), 'nothing written outside the project');
  } finally { rmDir(home); }
});

test('context export: attached-comment TOML header is replaced, not duplicated', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75d-'));
  try {
    const tomlPath = path.join(dir, 'config.toml');
    fs.writeFileSync(tomlPath, '[mcp_servers.marina]#comment\ncommand = "old"\n\n[other]\nvalue = 1\n');
    applyContextExport('codex', { out: tomlPath, cwd: dir });
    const merged = fs.readFileSync(tomlPath, 'utf8');
    assert.equal((merged.match(/mcp_servers\.marina/g) || []).length, 1, 'single marina section after merge: ' + merged);
    assert.equal((merged.match(/\[other\]/g) || []).length, 1);
  } finally { rmDir(dir); }
});

test('semantic: junk hashSweepMs values fall back to the default instead of a sweep storm', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p75e-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.js'), 'function alphaFn() { return 1; }\n', 'utf8');
    for (const junk of [true, 'abc', NaN]) {
      const sem = OWN_FACTORIES.semantic({ roots: [dir], hashSweepMs: junk }, { projectDir: dir });
      await tool(sem, 'index_project').handler({});
      const res = parse(await tool(sem, 'search_symbols').handler({ query: 'alphaFn', exact: true, lsp: false }));
      assert.ok(res.symbols.some((s) => s.name === 'alphaFn'), 'works with hashSweepMs=' + String(junk));
    }
  } finally { rmDir(dir); }
});
