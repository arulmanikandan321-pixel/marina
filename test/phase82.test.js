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
const audit = require('../src/audit');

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

test('memory: .marina symlink pointing outside the project is refused', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p82mem-'));
  const projDir = path.join(home, 'proj');
  const outsideDir = path.join(home, 'outside');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  try {
    let linked = true;
    try { fs.symlinkSync(outsideDir, path.join(projDir, '.marina'), 'junction'); } catch (_) { linked = false; }
    if (!linked) { t.skip('symlink creation not permitted on this machine'); return; }
    const mem = require('../src/own/memory');
    assert.throws(() => mem.writeProjectMemory(projDir, 'note.md', '# escaped\n'), /escapes project memory directory/, '.marina junction outside the project refused');
    assert.ok(!fs.existsSync(path.join(outsideDir, 'memory', 'note.md')), 'nothing written outside the project');
  } finally { rmDir(home); }
});

test('Go: relocated nested module resolves via cross-module trial after own-module miss', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p82go-'));
  try {
    writeFile(dir, 'go.mod', 'module example.com/myapp\n\ngo 1.22\n');
    writeFile(dir, 'main.go', 'package main\nimport "example.com/myapp/sub/pkg"\nfunc main() { pkg.Run() }\n');
    writeFile(dir, 'libs/sub/go.mod', 'module example.com/myapp/sub\n\ngo 1.22\n');
    writeFile(dir, 'libs/sub/pkg/pkg.go', 'package pkg\nfunc Run() {}\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const affected = parse(await tool(adapter, 'affected_flows').handler({ files: ['libs/sub/pkg/pkg.go'] }));
    assert.ok(affected.impacted.some((i) => i.path === 'main.go'), 'relocated nested module package edges to outer importer: ' + JSON.stringify(affected.impacted));
  } finally { rmDir(dir); }
});

test('activateProject does not resurrect cleared token stats', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p82home-'));
  const proj1 = path.join(home, 'proj1');
  const proj2 = path.join(home, 'proj2');
  fs.mkdirSync(proj1, { recursive: true });
  fs.mkdirSync(proj2, { recursive: true });
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const projects = require('../src/projects');
    projects.add(proj2);
    const cfg = defaultConfig(proj1);
    cfg.audit = { enabled: true };
    const marina = new Marina(cfg, { projectDir: proj1, log: () => {} });
    await marina.init();
    try {
      audit.record({ ts: '2020-01-01T00:00:00.000Z', adapter: 'filesystem', tool: 'read_file', status: 'ok', inputChars: 40, outputChars: 80 });
      const callsOf = (s) => (s.tools || []).reduce((n, t) => n + (Number(t.calls) || 0), 0);
      assert.ok(callsOf(marina.getTokenStats()) >= 1, 'old audit entry counted before clear');
      marina.clearTokenStats();
      assert.equal(callsOf(marina.getTokenStats()), 0, 'cleared');
      await marina.activateProject(proj2);
      assert.equal(callsOf(marina.getTokenStats()), 0, 'project switch does not resurrect pre-clear audit entries');
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
