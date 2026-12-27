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
function fakeAdapter(id, status, rawNames) {
  return {
    id, status, kind: 'own', manifest: { type: 'own' },
    own: {
      prompts: () => rawNames.map((n) => ({ name: n, description: 'fake ' + n })),
      getPrompt: async (name) => ({ description: 'fake', messages: [{ role: 'user', content: { type: 'text', text: 'got:' + name } }] }),
    },
  };
}

test('SEP-form entries never fall through to a colliding adapter listed name (F1)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p79-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p79home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = { disabled: [], enabled: ['x__foo_bar'] };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      marina.state.set('x-foo', fakeAdapter('x-foo', 'ready', ['bar']));
      let entry = marina.listPrompts({ includeDisabled: true }).find((p) => p.adapter === 'x-foo');
      assert.ok(entry && entry.name === 'x_foo_bar');
      assert.equal(entry.disabled, true, 'absent adapter x entry must not enable colliding x-foo/bar');
      assert.equal(await marina.getPrompt('x-foo__bar', {}), null);

      marina.state.set('x', fakeAdapter('x', 'ready', ['foo_bar']));
      const entries = marina.listPrompts({ includeDisabled: true }).filter((p) => p.adapter === 'x' || p.adapter === 'x-foo');
      const intended = entries.find((p) => p.adapter === 'x');
      const collider = entries.find((p) => p.adapter === 'x-foo');
      assert.equal(intended.disabled, false, 'intended prompt enabled once its adapter appears');
      assert.equal(collider.disabled, true, 'colliding prompt stays disabled');
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});

test('Go: missing /vN subpackage does not collapse onto the module-root package', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p79b-'));
  try {
    writeFile(dir, 'go.mod', 'module example.com/myapp\n\ngo 1.22\n');
    writeFile(dir, 'root.go', 'package myapp\nfunc Root() {}\n');
    writeFile(dir, 'sub/main.go', 'package main\nimport "example.com/myapp/v2"\nfunc main() { v2.Run() }\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const affected = parse(await tool(adapter, 'affected_flows').handler({ files: ['root.go'] }));
    assert.ok(!affected.impacted.some((i) => i.path === 'sub/main.go'), 'no phantom edge from missing /v2 package to module root: ' + JSON.stringify(affected.impacted));
  } finally { rmDir(dir); }
});

test('one-shot description carries the deny-list qualifier', () => {
  assert.ok(presets.getMode('one-shot').description.includes('(deny-list based)'), presets.getMode('one-shot').description);
  assert.ok(presets.getMode('planning').description.includes('(deny-list based)'));
  assert.ok(presets.getMode('benchmark').description.includes('(deny-list based)'));
});
