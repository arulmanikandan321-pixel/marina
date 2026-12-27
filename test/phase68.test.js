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
function fixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p68-'));
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'util.js'), 'function helperTotal(a, b) { return a + b; }\nmodule.exports = { helperTotal };\n');
  fs.writeFileSync(path.join(dir, 'src', 'main.js'), 'const { helperTotal } = require("./util.js");\nfunction runMain() { return helperTotal(1, 2); }\nmodule.exports = { runMain };\n');
  git(dir, ['init', '-q']);
  git(dir, ['-c', 'user.email=t@t.t', '-c', 'user.name=Tester', 'add', '-A']);
  git(dir, ['-c', 'user.email=t@t.t', '-c', 'user.name=Tester', 'commit', '-qm', 'init']);
  return dir;
}

test('own code-review adapter: status/architecture/affected/test-gaps on a fixture repo', async () => {
  const dir = fixtureRepo();
  try {
    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const status = parse(await tool(adapter, 'status').handler({}));
    assert.ok(status.files >= 2);
    assert.equal(status.git.available, true);
    assert.equal(status.git.dirty, 0);

    const arch = parse(await tool(adapter, 'architecture_map').handler({}));
    assert.ok(arch.groups.some((g) => g.name === 'src'));
    assert.match(arch.mermaid, /graph TD/);

    const affected = parse(await tool(adapter, 'affected_flows').handler({ files: ['src/util.js'] }));
    assert.ok(affected.impacted.some((i) => i.path === 'src/main.js'), 'main imports util: ' + JSON.stringify(affected.impacted));

    const gaps = parse(await tool(adapter, 'test_gaps').handler({ files: ['src/util.js'] }));
    assert.deepEqual(gaps.gaps, ['src/util.js']);
    fs.writeFileSync(path.join(dir, 'src', 'util.test.js'), 'test("x", () => {});\n');
    const gaps2 = parse(await tool(adapter, 'test_gaps').handler({ files: ['src/util.js'] }));
    assert.equal(gaps2.gaps.length, 0);
    assert.equal(gaps2.covered[0].test, 'src/util.test.js');

    const dbg = parse(await tool(adapter, 'debug_context').handler({ query: 'helperTotal' }));
    assert.ok(dbg.symbols.some((s) => s.name === 'helperTotal'));
    assert.ok(dbg.impacted.some((i) => i.path === 'src/main.js'));
  } finally { rmDir(dir); }
});

test('own code-review adapter: detect_changes, review risk/findings, pre-merge verdict', async () => {
  const dir = fixtureRepo();
  try {
    fs.writeFileSync(path.join(dir, 'src', 'util.js'), 'function helperTotal(a, b) { return a + b; }\n// TODO: tighten this up\nconst apiKey = "sk_live_1234567890abcdef";\nmodule.exports = { helperTotal };\n');
    git(dir, ['-c', 'user.email=t@t.t', '-c', 'user.name=Tester', 'add', '-A']);
    git(dir, ['-c', 'user.email=t@t.t', '-c', 'user.name=Tester', 'commit', '-qm', 'second']);
    fs.writeFileSync(path.join(dir, 'src', 'util.js'), 'function helperTotal(a, b) { return a + b; }\n// TODO: tighten this up\nconst apiKey = "sk_live_1234567890abcdef";\n// TODO: follow up on this later\nconst deployToken = "sk_live_9999999999abcdef";\nfunction extraFn() { return 7; }\nmodule.exports = { helperTotal, extraFn };\n');

    const adapter = OWN_FACTORIES['code-review']({}, { projectDir: dir });
    const detected = parse(await tool(adapter, 'detect_changes').handler({}));
    assert.ok(detected.changes.some((c) => c.path === 'src/util.js'), 'modified util detected: ' + JSON.stringify(detected.changes));

    const review = parse(await tool(adapter, 'review_changes').handler({}));
    assert.ok(['low', 'medium', 'high'].includes(review.risk.level));
    assert.ok(review.findings.some((f) => f.kind === 'possible-secret'), 'secret finding: ' + JSON.stringify(review.findings));
    assert.ok(review.findings.some((f) => f.kind === 'todo'), 'todo finding present');
    assert.ok(!JSON.stringify(review.findings).includes('sk_live_9999999999abcdef'), 'secret value masked in findings');
    assert.ok(!JSON.stringify(review.findings).includes('sk_live_1234567890abcdef'), 'pre-existing committed secret (not in this diff) is not re-reported');

    const pre = parse(await tool(adapter, 'pre_merge_check').handler({ base: 'HEAD~1' }));
    assert.equal(pre.base, 'HEAD~1');
    assert.ok(['ready', 'caution', 'blocked'].includes(pre.verdict));
    assert.ok(pre.checklist.length >= 4);
  } finally { rmDir(dir); }
});

test('router: own code-review prompts listed by default alongside external ones', async () => {
  const dir = fixtureRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p68home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    delete cfg.prompts;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const visible = marina.listPrompts().map((p) => p.name);
      for (const n of ['code_review_debug_issue', 'code_review_review_changes', 'code_review_pre_merge_check', 'code_review_architecture_map', 'code_review_onboard_developer']) {
        assert.ok(visible.includes(n), 'own prompt active by default: ' + n);
      }
      const got = await marina.getPrompt('code_review_review_changes', {});
      assert.ok(got, 'own review_changes prompt resolves');
      assert.match(got.messages[0].content.text, /code_review_review_changes/);
      const onboard = await marina.getPrompt('code_review_onboard_developer', {});
      assert.match(onboard.messages[0].content.text, /memory_project_list/);
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
