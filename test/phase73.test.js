'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { OWN_FACTORIES } = require('../src/own');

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

test('code-review graph: Go module imports, Rust mod/use paths, Java imports resolve to local files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p73a-'));
  try {
    writeFile(dir, 'main.go', 'package main\n\nimport (\n\t"fmt"\n\t"example.com/proj/util"\n)\n\nfunc main() { fmt.Println(util.Add(1, 2)) }\n');
    writeFile(dir, 'util/util.go', 'package util\n\nfunc Add(a, b int) int { return a + b }\n');
    writeFile(dir, 'src/lib.rs', 'pub mod util;\nuse crate::util::helper;\nuse crate::util::inner::deep;\npub fn run() { helper(); deep(); }\n');
    writeFile(dir, 'src/util.rs', 'pub mod inner;\npub fn helper() {}\n');
    writeFile(dir, 'src/util/inner.rs', 'pub fn deep() {}\n');
    writeFile(dir, 'src/main/java/com/example/App.java', 'package com.example;\nimport com.example.lib.Helper;\nclass App { Helper helper; }\n');
    writeFile(dir, 'src/main/java/com/example/lib/Helper.java', 'package com.example.lib;\nclass Helper {}\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const impactedOf = async (file) => {
      const res = parse(await tool(adapter, 'affected_flows').handler({ files: [file] }));
      return res.impacted.map((i) => i.path);
    };
    assert.ok((await impactedOf('util/util.go')).includes('main.go'), 'Go: main imports util package');
    assert.ok((await impactedOf('src/util.rs')).includes('src/lib.rs'), 'Rust: lib mod/use reaches util');
    const innerImpact = await impactedOf('src/util/inner.rs');
    assert.ok(innerImpact.includes('src/util.rs'), 'Rust: util mod inner reaches inner.rs: ' + innerImpact.join(', '));
    assert.ok(innerImpact.includes('src/lib.rs'), 'Rust: crate:: util::inner::deep reaches lib.rs');
    assert.ok((await impactedOf('src/main/java/com/example/lib/Helper.java')).includes('src/main/java/com/example/App.java'), 'Java: App imports Helper');
  } finally { rmDir(dir); }
});

test('code-review findings are hunk-scoped: pre-existing secret in a touched file is not reported', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p73b-'));
  try {
    writeFile(dir, 'src/app.js', 'function app() { return 1; }\nconst apiKey = "sk_live_oldsecret0001";\nmodule.exports = { app };\n');
    git(dir, ['init', '-q']);
    git(dir, ['config', 'user.email', 't@t.t']);
    git(dir, ['config', 'user.name', 'Tester']);
    git(dir, ['add', '-A']);
    git(dir, ['commit', '-qm', 'init']);
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const reviewOf = async () => parse(await tool(adapter, 'review_changes').handler({}));

    // Touch the file without changing the secret line: no secret finding.
    fs.appendFileSync(path.join(dir, 'src/app.js'), '// harmless comment\n');
    let review = await reviewOf();
    assert.ok(!review.findings.some((f) => f.kind === 'possible-secret'), 'unchanged secret line excluded from diff findings: ' + JSON.stringify(review.findings));

    // Now change the secret line itself: it is an added line in the diff -> reported (masked).
    writeFile(dir, 'src/app.js', 'function app() { return 1; }\nconst apiKey = "sk_live_newsecret0002";\nmodule.exports = { app };\n// harmless comment\n');
    review = await reviewOf();
    assert.ok(review.findings.some((f) => f.kind === 'possible-secret'), 'changed secret line reported');
    assert.ok(!JSON.stringify(review.findings).includes('sk_live_newsecret0002'), 'secret value masked');
  } finally { rmDir(dir); }
});

test('semantic index: content-hash sweep catches same-size/same-mtime edits', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p73c-'));
  try {
    const file = path.join(dir, 'a.js');
    fs.writeFileSync(file, 'function alphaFn() { return 1; }\n', 'utf8');
    const sem = OWN_FACTORIES.semantic({ roots: [dir], hashSweepMs: 1 }, { projectDir: dir });
    await tool(sem, 'index_project').handler({});
    const before = parse(await tool(sem, 'search_symbols').handler({ query: 'alphaFn', lsp: false }));
    assert.ok(before.symbols.some((s) => s.name === 'alphaFn'), 'alphaFn indexed initially');

    const st = fs.statSync(file);
    fs.writeFileSync(file, 'function omegaFn() { return 1; }\n', 'utf8'); // same size
    fs.utimesSync(file, st.atime, st.mtime); // restore timestamps: stat signature alone cannot see this

    await new Promise((r) => setTimeout(r, 10)); // let the 1ms hash sweep become due
    const after = parse(await tool(sem, 'search_symbols').handler({ query: 'omegaFn', lsp: false }));
    assert.ok(after.symbols.some((s) => s.name === 'omegaFn'), 'hash sweep rebuilt the index: ' + JSON.stringify(after.symbols.map((s) => s.name)));
    const stale = parse(await tool(sem, 'search_symbols').handler({ query: 'alphaFn', exact: true, lsp: false }));
    assert.ok(!stale.symbols.some((s) => s.name === 'alphaFn'), 'stale symbol gone after sweep rebuild');
  } finally { rmDir(dir); }
});
