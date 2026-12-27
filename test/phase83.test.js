'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
function fakeAdapter(id, rawNames) {
  return {
    id, status: 'ready', kind: 'own', manifest: { type: 'own' },
    own: {
      prompts: () => rawNames.map((n) => ({ name: n, description: 'fake ' + n })),
      getPrompt: async (name) => ({ description: 'fake', messages: [{ role: 'user', content: { type: 'text', text: 'got:' + name } }] }),
    },
  };
}
async function withDash(promptsCfg, inject, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p83-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p83home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = promptsCfg;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    inject(marina);
    const dash = await startDashboard(marina, { port: 0 });
    const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    try { return await fn(marina, post); }
    finally { await dash.close(); marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
}

test('toggle pass-3: suffixed listed name toggles its own prompt, not a later snake-legacy match', async () => {
  await withDash({ disabled: [], enabled: ['x__foo_bar', 'x__foo_bar_2', 'x-foo__bar', 'x-foo__bar_3'] }, (marina) => {
    marina.state.set('x', fakeAdapter('x', ['foo_bar', 'foo_bar_2']));
    marina.state.set('x-foo', fakeAdapter('x-foo', ['bar', 'bar_3']));
  }, async (marina, post) => {
    const listed = marina.listPrompts({ includeDisabled: true }).filter((p) => p.adapter === 'x' || p.adapter === 'x-foo');
    assert.deepEqual(listed.map((p) => [p.name, p.adapter]), [
      ['x_foo_bar', 'x'], ['x_foo_bar_2', 'x'], ['x_foo_bar_3', 'x-foo'], ['x_foo_bar_3_2', 'x-foo'],
    ]);
    const res = await (await post('/api/app-commands/toggle', { name: 'x_foo_bar_3', enabled: false })).json();
    assert.equal(res.ok, true);
    assert.equal(res.name, 'x_foo_bar_3', 'candidate is the listed owner x-foo/bar');
    assert.ok(res.disabled.includes('x_foo_bar_3'));
    assert.ok(!res.disabled.includes('x_foo_bar_3_2'), 'later snake-legacy match not toggled');
    const persisted = marina.config.prompts.disabled;
    assert.ok(persisted.includes('x-foo__bar'), 'persisted legacy form of the intended prompt');
    assert.ok(!persisted.includes('x-foo__bar_3'), 'sibling legacy form untouched');
  });
});

test('toggle pass-2: case-variant legacy name resolves adapter-aware', async () => {
  await withDash({ disabled: [], enabled: ['x__foo_bar', 'x-foo__bar'] }, (marina) => {
    marina.state.set('x', fakeAdapter('x', ['foo_bar']));
    marina.state.set('x-foo', fakeAdapter('x-foo', ['bar']));
  }, async (marina, post) => {
    const res = await (await post('/api/app-commands/toggle', { name: 'x-foo__BAR', enabled: false })).json();
    assert.equal(res.ok, true);
    assert.equal(res.name, 'x_foo_bar_2', 'case-variant legacy resolves to x-foo/bar (adapter-aware)');
    assert.ok(res.disabled.includes('x_foo_bar_2'));
    assert.ok(!res.disabled.includes('x_foo_bar'), 'x/foo_bar untouched');
  });
});

test('memory: regular-file .marina segment surfaces a friendly error without absolute paths', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p83mem-'));
  const projDir = path.join(home, 'proj');
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, '.marina'), 'not a directory\n', 'utf8');
  try {
    const mem = require('../src/own/memory');
    assert.throws(
      () => mem.writeProjectMemory(projDir, 'note.md', '# hi\n'),
      (e) => /not a directory/.test(e.message) && !e.message.includes(projDir),
      'friendly error, no absolute path leak'
    );
  } finally { rmDir(home); }
});

test('code-review status: depth-capped Go walk reported separately from files truncation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p83go-'));
  try {
    const deep = path.join(dir, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k');
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(deep, 'x.js'), 'function deepFn() { return 1; }\n', 'utf8');
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const status = parse(await tool(adapter, 'status').handler({}));
    assert.equal(status.files, 1);
    assert.equal(status.filesTruncated, false, 'file walk itself not truncated');
    assert.equal(status.goModulesTruncated, false, 'visited cap not hit');
    assert.equal(status.goModulesDepthLimited, true, 'depth cap surfaced separately');
  } finally { rmDir(dir); }
});
