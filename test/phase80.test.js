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

test('SEP entry for an absent adapter does not resolve to a colliding present adapter', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p80-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p80home-'));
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
      assert.equal(entries.find((p) => p.adapter === 'x').disabled, false, 'intended prompt enabled once its adapter appears');
      assert.equal(entries.find((p) => p.adapter === 'x-foo').disabled, true, 'collider stays disabled');
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});

test('Go subdir module: missing /v2 subpackage creates no phantom edge to root or other dirs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p80b-'));
  try {
    writeFile(dir, 'myapp/go.mod', 'module example.com/myapp\n\ngo 1.22\n');
    writeFile(dir, 'myapp/root.go', 'package myapp\nfunc Root() {}\n');
    writeFile(dir, 'myapp/main.go', 'package main\nimport "example.com/myapp/v2"\nfunc main() { v2.Run() }\n');
    writeFile(dir, 'other/v2/x.go', 'package v2\nfunc Run() {}\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const impactedOf = async (file) => (parse(await tool(adapter, 'affected_flows').handler({ files: [file] }))).impacted.map((i) => i.path);
    assert.ok(!(await impactedOf('other/v2/x.go')).includes('myapp/main.go'), 'no edge to unrelated other/v2 package');
    assert.ok(!(await impactedOf('myapp/root.go')).includes('myapp/main.go'), 'no phantom edge to module-root package');
  } finally { rmDir(dir); }
});

test('code-review in a repo subdir project uses project-relative paths', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p80repo-'));
  try {
    const sub = path.join(repo, 'sub');
    writeFile(repo, 'sub/src/x.js', 'function xFn() { return 1; }\nmodule.exports = { xFn };\n');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 't@t.t']);
    git(repo, ['config', 'user.name', 'Tester']);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'init']);
    fs.appendFileSync(path.join(sub, 'src', 'x.js'), '// TODO: subdir finding\n');

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: sub });
    const detected = parse(await tool(adapter, 'detect_changes').handler({}));
    assert.ok(detected.changes.some((c) => c.path === 'src/x.js'), 'project-relative change path: ' + JSON.stringify(detected.changes));
    assert.ok(!detected.changes.some((c) => c.path === 'sub/src/x.js'), 'repo-root-relative path not leaked');

    const review = parse(await tool(adapter, 'review_changes').handler({}));
    assert.ok(review.findings.some((f) => f.kind === 'todo' && f.path === 'src/x.js'), 'finding keyed project-relative: ' + JSON.stringify(review.findings));
  } finally { rmDir(repo); }
});
