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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78home-'));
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
function fakeAdapter(id, status, rawNames) {
  return {
    id, status, kind: 'own', manifest: { type: 'own' },
    own: {
      prompts: () => rawNames.map((n) => ({ name: n, description: 'fake ' + n })),
      getPrompt: async (name) => ({ description: 'fake', messages: [{ role: 'user', content: { type: 'text', text: 'got:' + name } }] }),
    },
  };
}

test('identity resolution is SEP-first: legacy enabled entry survives suffix reassignment', async () => {
  await withMarina({ disabled: [], enabled: ['x__foo_bar'] }, async (marina) => {
    const xFoo = fakeAdapter('x-foo', 'disabled', ['bar']);
    const x = fakeAdapter('x', 'ready', ['foo_bar']);
    marina.state.set('x-foo', xFoo);
    marina.state.set('x', x);
    let entries = marina.listPrompts({ includeDisabled: true }).filter((p) => p.adapter === 'x' || p.adapter === 'x-foo');
    const target1 = entries.find((p) => p.adapter === 'x');
    assert.equal(target1.name, 'x_foo_bar');
    assert.equal(target1.disabled, false, 'legacy entry enables x/foo_bar initially');

    // Canonical-colliding adapter appears earlier in collection order and takes the base name.
    xFoo.status = 'ready';
    entries = marina.listPrompts({ includeDisabled: true }).filter((p) => p.adapter === 'x' || p.adapter === 'x-foo');
    const taken = entries.find((p) => p.adapter === 'x-foo');
    const intended = entries.find((p) => p.adapter === 'x');
    assert.equal(taken.name, 'x_foo_bar');
    assert.equal(intended.name, 'x_foo_bar_2');
    assert.equal(intended.disabled, false, 'legacy-form intent follows the identity, not the listed name');
    assert.equal(taken.disabled, true, 'colliding adapter does not inherit the enabled state');
  });
});

test('zero-at-capture own adapter adopts later prompts via live cache refresh (non-contributor)', async () => {
  await withMarina({ disabled: [] }, async (marina) => {
    const fake = fakeAdapter('fakezero', 'ready', []);
    marina.state.set('fakezero', fake);
    marina.listPrompts(); // capture baseline; fakezero contributed nothing
    assert.ok(marina._legacySnapshotAdapters && !marina._legacySnapshotAdapters.has('fakezero'));
    fake.own.prompts = () => [{ name: 'late_foo', description: 'appeared later' }];
    marina._extendLegacyPromptSnapshot();
    const entry = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === 'fakezero_late_foo');
    assert.ok(entry && entry.disabled === false, 'non-contributor adoption works with live refresh');
  });
});

test('dashboard reset persist failure restores _legacySnapshotAdapters too', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78b-'));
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
    marina.listPrompts();
    const adaptersBefore = marina._legacySnapshotAdapters;
    assert.ok(adaptersBefore && adaptersBefore.size > 0);
    marina._persistConfig = () => false;
    const res = await post('/api/app-commands/reset-default', {});
    assert.equal(res.status, 500);
    assert.equal(marina._legacySnapshotAdapters, adaptersBefore, 'contributor set restored after failed reset');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('code-review Go: repo-root module package resolves to root files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78c-'));
  try {
    writeFile(dir, 'go.mod', 'module example.com/myapp\n\ngo 1.22\n');
    writeFile(dir, 'x.go', 'package myapp\nfunc Root() {}\n');
    writeFile(dir, 'sub/main.go', 'package main\nimport "example.com/myapp"\nfunc main() { myapp.Root() }\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const affected = parse(await tool(adapter, 'affected_flows').handler({ files: ['x.go'] }));
    assert.ok(affected.impacted.some((i) => i.path === 'sub/main.go'), 'root package import edges to root files: ' + JSON.stringify(affected.impacted));
  } finally { rmDir(dir); }
});

test('context export: array-of-tables for marina is refused; invalid \\U escape does not throw', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78d-'));
  try {
    const aotPath = path.join(dir, 'aot.toml');
    fs.writeFileSync(aotPath, '[[mcp_servers.marina]]\ncommand = "old"\n');
    assert.throws(() => applyContextExport('codex', { out: aotPath, cwd: dir }), /array-of-tables/, 'AoT refused instead of duplicated');

    const escPath = path.join(dir, 'esc.toml');
    fs.writeFileSync(escPath, '["\\UFFFFFFFF".marina]\nfoo = 1\n');
    const res = applyContextExport('codex', { out: escPath, cwd: dir });
    assert.equal(res.written, true, 'invalid unicode escape handled without RangeError');
  } finally { rmDir(dir); }
});

test('context export default path: invalid-JSON outside file content never surfaces (containment first)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78proj-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p78out-'));
  const outsideFile = path.join(outside, 'secret.json');
  fs.writeFileSync(outsideFile, '{"a": secret_xyz_123}');
  let linked = true;
  try { fs.symlinkSync(outsideFile, path.join(dir, 'opencode.json'), 'file'); } catch (_) { linked = false; }
  if (!linked) { t.skip('symlink creation not permitted on this machine'); rmDir(dir); rmDir(outside); return; }
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const res = await post('/api/contexts/export', { name: 'opencode-full', write: true });
    const text = await res.text();
    assert.equal(res.status, 400, 'escaping default path refused before any read: ' + text);
    assert.ok(!text.includes('secret_xyz_123'), 'outside file content not leaked in error');
  } finally { await dash.close(); marina.stop(); rmDir(dir); rmDir(outside); }
});
