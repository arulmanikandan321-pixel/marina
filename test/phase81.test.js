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

test('replacing a stdio adapter does not resurrect the old runtime as an orphan', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p81-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p81home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  const script = path.join(dir, 'fake-mcp.js');
  const logFile = path.join(dir, 'pids.log');
  fs.writeFileSync(script, [
    "const fs = require('node:fs');",
    "let buf = '';",
    "process.stdin.setEncoding('utf8');",
    "process.stdin.on('data', (d) => {",
    "  buf += d; let i;",
    "  while ((i = buf.indexOf('\\n')) >= 0) {",
    "    const line = buf.slice(0, i); buf = buf.slice(i + 1);",
    "    if (!line.trim()) continue;",
    '    let msg; try { msg = JSON.parse(line); } catch (_) { continue; }',
    "    const send = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\\n');",
    "    if (msg.method === 'initialize') { fs.appendFileSync(process.env.FAKE_LOG, String(process.pid) + '\\n'); send({ protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1.0.0' } }); }",
    "    else if (msg.method === 'tools/list') send({ tools: [] });",
    "    else if (msg.id !== undefined) send({});",
    '  }',
    '});',
    '',
  ].join('\n'), 'utf8');
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.adapters = { fakeext: { enabled: true, command: process.execPath, args: [script], envVars: { FAKE_LOG: logFile } } };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      assert.equal(marina.state.get('fakeext').status, 'ready');
      await marina.updateAdapterConfig('fakeext', { envVars: { FAKE_LOG: logFile } });
      assert.equal(marina.state.get('fakeext').status, 'ready');
      await new Promise((r) => setTimeout(r, 1600)); // longer than the 500ms crash-restart delay
      const pids = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [];
      assert.equal(pids.length, 2, 'exactly one replacement process initialized (no orphan restart): ' + pids.join(','));
      assert.notEqual(pids[0], pids[1]);
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});

test('Go subdir module: phantom /v2 edges absent, cross-module root import resolves', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p81b-'));
  try {
    writeFile(dir, 'myapp/go.mod', 'module example.com/myapp\n\ngo 1.22\n');
    writeFile(dir, 'myapp/root.go', 'package myapp\nfunc Root() {}\n');
    writeFile(dir, 'myapp/main.go', 'package main\nimport "example.com/myapp/v2"\nfunc main() { v2.Run() }\n');
    writeFile(dir, 'other/v2/x.go', 'package v2\nfunc Run() {}\n');
    writeFile(dir, 'app2/go.mod', 'module example.com/app2\n\ngo 1.22\n');
    writeFile(dir, 'app2/main.go', 'package main\nimport "example.com/myapp"\nfunc main() { myapp.Root() }\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const impactedOf = async (file) => (parse(await tool(adapter, 'affected_flows').handler({ files: [file] }))).impacted.map((i) => i.path);
    assert.ok(!(await impactedOf('other/v2/x.go')).includes('myapp/main.go'), 'no edge to unrelated other/v2 package');
    const rootImpact = await impactedOf('myapp/root.go');
    assert.ok(!rootImpact.includes('myapp/main.go'), 'no phantom edge to module-root package from missing /v2');
    assert.ok(rootImpact.includes('app2/main.go'), 'cross-module root-package import resolves: ' + rootImpact.join(', '));
  } finally { rmDir(dir); }
});

test('code-review subdir project: changes outside the project are scoped out', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p81repo-'));
  try {
    const sub = path.join(repo, 'sub');
    writeFile(repo, 'sub/src/x.js', 'function xFn() { return 1; }\nmodule.exports = { xFn };\n');
    writeFile(repo, 'other/y.js', 'function yFn() { return 2; }\nmodule.exports = { yFn };\n');
    git(repo, ['init', '-q']);
    git(repo, ['config', 'user.email', 't@t.t']);
    git(repo, ['config', 'user.name', 'Tester']);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-qm', 'init']);
    fs.appendFileSync(path.join(sub, 'src', 'x.js'), '// harmless\n');
    fs.appendFileSync(path.join(repo, 'other', 'y.js'), 'const apiKey = "sk_live_outside0001";\n');

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: sub });
    const detected = parse(await tool(adapter, 'detect_changes').handler({}));
    assert.ok(detected.changes.some((c) => c.path === 'src/x.js'), 'inside change listed project-relative');
    assert.ok(!detected.changes.some((c) => c.path.includes('other')), 'outside change scoped out: ' + JSON.stringify(detected.changes.map((c) => c.path)));
    const review = parse(await tool(adapter, 'review_changes').handler({}));
    assert.ok(!review.findings.some((f) => f.path.includes('other')), 'no findings attributed to outside files: ' + JSON.stringify(review.findings));
  } finally { rmDir(repo); }
});
