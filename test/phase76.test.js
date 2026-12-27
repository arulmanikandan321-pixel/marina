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
async function withMarina(promptsCfg, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p76-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p76home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = promptsCfg;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try { return await fn(marina, dir); }
    finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
}
function fakeAdapter(id, status, rawName) {
  return {
    id, status, kind: 'own', manifest: { type: 'own' },
    own: {
      prompts: () => [{ name: rawName, description: 'fake' }],
      getPrompt: async (name) => ({ description: 'fake', messages: [{ role: 'user', content: { type: 'text', text: 'got:' + name } }] }),
    },
  };
}

test('snapshot extension is global: canonical-colliding adapter cannot steal a suffix name', async () => {
  await withMarina({ disabled: [] }, async (marina) => {
    const earlyUnderscore = fakeAdapter('collide_own', 'disabled', 'status');
    const lateHyphen = fakeAdapter('collide-own', 'ready', 'status');
    marina.state.set('collide_own', earlyUnderscore);
    marina.state.set('collide-own', lateHyphen);
    marina.listPrompts(); // capture baseline with collide-own ready, collide_own disabled
    expectEntry(marina, 'collide_own_status', 'collide-own', false);

    earlyUnderscore.status = 'ready';
    marina._extendLegacyPromptSnapshot(); // what _startAdapter/mode-change now do (global)
    expectEntry(marina, 'collide_own_status', 'collide_own', false);
    expectEntry(marina, 'collide_own_status_2', 'collide-own', false);
  });
  function expectEntry(marina, name, adapter, disabled) {
    const e = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === name);
    assert.ok(e, 'entry listed: ' + name);
    assert.equal(e.adapter, adapter, name + ' owned by ' + adapter);
    assert.equal(e.disabled, disabled, name + ' disabled=' + disabled);
  }
});

test('stuttered hand-written prompts.disabled entries resolve by identity; mixed-case flat getPrompt works', async () => {
  await withMarina({ disabled: ['memory__memory_recall'] }, async (marina) => {
    const visible = marina.listPrompts().map((p) => p.name);
    assert.ok(!visible.includes('memory_recall'), 'stuttered disabled entry disables memory_recall');
    const entry = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === 'memory_recall');
    assert.ok(entry && entry.disabled === true);
    assert.equal(await marina.getPrompt('memory_recall', {}), null);
  });
  await withMarina(undefined, async (marina) => {
    const got = await marina.getPrompt('Memory_Recall', { query: '' });
    assert.ok(got && got.messages && got.messages[0], 'mixed-case flat prompt name resolves');
  });
});

test('code-review Go: unstripped /v2 dir wins over root; known-module miss is authoritative (no suffix phantom)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p76b-'));
  try {
    writeFile(dir, 'go.mod', 'module example.com/myapp\n\ngo 1.22\n');
    writeFile(dir, 'a/main.go', 'package main\nimport ("example.com/myapp/v2"; "example.com/myapp/v9/foo")\nfunc main() { v2.Run(); foo.Run() }\n');
    writeFile(dir, 'v2/v2.go', 'package v2\nfunc Run() {}\n');
    writeFile(dir, 'foo/foo.go', 'package foo\nfunc Run() {}\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const impactedOf = async (file) => (parse(await tool(adapter, 'affected_flows').handler({ files: [file] }))).impacted.map((i) => i.path);
    assert.ok((await impactedOf('v2/v2.go')).includes('a/main.go'), 'real v2/ package dir wins over root-package stripping');
    assert.ok(!(await impactedOf('foo/foo.go')).includes('a/main.go'), 'module-relative miss does not edge to same-named suffix dir');
  } finally { rmDir(dir); }
});

test('memory: long symlink chain escaping the project is refused fail-closed', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p76mem-'));
  const projDir = path.join(home, 'proj');
  const memDir = path.join(projDir, '.marina', 'memory');
  const outsideDir = path.join(home, 'outside');
  fs.mkdirSync(memDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  try {
    let linked = true;
    try {
      fs.symlinkSync(outsideDir, path.join(memDir, 'a12'), 'dir');
      for (let i = 11; i >= 1; i--) fs.symlinkSync(path.join(memDir, 'a' + (i + 1)), path.join(memDir, 'a' + i), 'dir');
    } catch (_) { linked = false; }
    if (!linked) { t.skip('symlink creation not permitted on this machine'); return; }
    const mem = require('../src/own/memory');
    assert.throws(() => mem.writeProjectMemory(projDir, 'a1/note.md', '# escaped\n'), /invalid memory name/, 'depth-exceeded symlink chain refused');
    assert.ok(!fs.existsSync(path.join(outsideDir, 'note.md')), 'nothing written outside the project');
  } finally { rmDir(home); }
});

test('context export: single-quoted-segment dotted TOML key is not false-matched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p76d-'));
  try {
    const tomlPath = path.join(dir, 'config.toml');
    fs.writeFileSync(tomlPath, '["mcp_servers.marina"]\nfoo = 1\n\n[other]\nvalue = 1\n');
    applyContextExport('codex', { out: tomlPath, cwd: dir });
    const merged = fs.readFileSync(tomlPath, 'utf8');
    assert.ok(merged.includes('foo = 1'), 'pre-existing quoted-key section preserved: ' + merged);
    assert.equal((merged.match(/\[mcp_servers\.marina\]/g) || []).length, 1, 'real marina section appended exactly once');
  } finally { rmDir(dir); }
});
