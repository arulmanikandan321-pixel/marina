'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Marina } = require('../src/router');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}
function parse(res) {
  assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text);
  return JSON.parse(res.content[0].text);
}
function bugFiles() {
  return {
    'src/auth.js': [
      'const password = "super-secret-password";',
      'const hash = crypto.createHash("md5").update(password).digest("hex");',
      'function check(x) {',
      '  if (x == NaN) return false;',
      '  return eval(x);',
      '}',
      'try { doThing(); } catch (e) {}',
      'module.exports = { check };',
      '',
    ].join('\n'),
    'src/api.js': [
      "const db = require('./db');",
      'const child_process = require("node:child_process");',
      'function handler(req, res) {',
      '  db.query("SELECT * FROM users WHERE id = " + req.query.id);',
      '  document.getElementById("out").innerHTML = req.query.q;',
      '  child_process.exec("ls " + req.query.dir);',
      '  fs.readFileSync(req.query.file);',
      '  if (req.session = getSession()) return true;',
      '  debugger;',
      '  return res;',
      '}',
      'module.exports = handler;',
      '',
    ].join('\n'),
    'src/tls.js': [
      'const opts = { rejectUnauthorized: false };',
      'const token = Math.random().toString(36).slice(2);',
      'module.exports = { opts, token };',
      '',
    ].join('\n'),
    'src/server.js': [
      'const app = require("express")();',
      'app.listen(3000);',
      '',
    ].join('\n'),
    'src/clean.js': [
      'function add(a, b) { return a + b; }',
      'const token = process.env.API_TOKEN;',
      'el.textContent = name;',
      'try { safeCall(); } catch (err) { console.error(err); }',
      'module.exports = { add };',
      '',
    ].join('\n'),
    'docs/notes.md': '# Notes\n\nTODO: later mention eval( in docs only\n',
  };
}

test('bug-hunter: scan/recon/verify/report with masked secrets, filters, clean files, mode gating', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p22a-'));
  const home = path.join(dir, 'home');
  const project = path.join(dir, 'project');
  fs.mkdirSync(project, { recursive: true });
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  writeTree(project, bugFiles());
  const marina = new Marina({
    projectDir: project,
    adapters: { 'bug-hunter': { enabled: true, roots: [project] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const st = marina.status().find((a) => a.id === 'bug-hunter');
    assert.equal(st.status, 'ready');
    assert.equal(st.tools, 5);
    const names = marina.listTools().filter((t) => t.name.startsWith('bug_hunter_')).map((t) => t.name).sort();
    assert.deepEqual(names, [
      'bug_hunter_diff_scan', 'bug_hunter_recon',
      'bug_hunter_report', 'bug_hunter_scan', 'bug_hunter_verify',
    ]);

    const scanRes = await marina.call('bug_hunter_scan', {});
    const scan = parse(scanRes);
    assert.equal(scan.ok, true);
    assert.ok(scan.filesScanned >= 6);
    assert.ok(scan.total >= 12, 'expected many findings, got ' + scan.total);
    const byRule = {};
    for (const f of scan.findings) {
      byRule[f.rule] = byRule[f.rule] || [];
      byRule[f.rule].push(f);
    }
    for (const rule of [
      'hardcoded-secret', 'weak-hash', 'nan-comparison', 'dynamic-code-execution', 'empty-catch',
      'sql-injection', 'xss-innerhtml', 'command-injection', 'path-injection',
      'assignment-in-condition', 'debugger-statement', 'tls-verification-disabled', 'insecure-random',
    ]) assert.ok(byRule[rule] && byRule[rule].length, 'missing rule ' + rule);
    // Hardcoded secret is never emitted raw; secret findings mask the value + snippet.
    const secret = byRule['hardcoded-secret'][0];
    assert.equal(secret.severity, 'high');
    assert.equal(secret.category, 'secret');
    assert.match(secret.id, /^bh_[a-f0-9]{10}$/);
    assert.match(secret.path, /^src\//);
    assert.ok(secret.snippet.includes('[redacted]'));
    assert.ok(!JSON.stringify(scan).includes('super-secret-password'), 'raw secret leaked in scan output');
    // Clean file has no findings.
    assert.ok(!scan.findings.some((f) => f.path === 'src/clean.js'), 'clean file should have no findings');
    // Docs-only eval( is ignored (comment line) but TODO is info and excluded by default.
    assert.ok(!scan.findings.some((f) => f.path === 'docs/notes.md'));

    // Filters: minSeverity, categories, rules, maxFindings, path.
    const high = parse(await marina.call('bug_hunter_scan', { minSeverity: 'high' }));
    assert.ok(high.findings.length > 0);
    assert.ok(high.findings.every((f) => ['critical', 'high'].includes(f.severity)));
    const injection = parse(await marina.call('bug_hunter_scan', { categories: 'injection' }));
    assert.ok(injection.findings.length >= 3);
    assert.ok(injection.findings.every((f) => f.category === 'injection'));
    const onlyRule = parse(await marina.call('bug_hunter_scan', { rules: 'weak-hash' }));
    assert.equal(onlyRule.findings.length, 1);
    assert.equal(onlyRule.findings[0].path, 'src/auth.js');
    const limited = parse(await marina.call('bug_hunter_scan', { maxFindings: 2 }));
    assert.equal(limited.findings.length, 2);
    assert.equal(limited.truncated, true);
    const clean = parse(await marina.call('bug_hunter_scan', { path: 'src/clean.js' }));
    assert.equal(clean.total, 0);
    assert.deepEqual(clean.findings, []);
    const outside = await marina.call('bug_hunter_scan', { path: path.join(os.tmpdir(), 'nope') });
    assert.equal(outside.isError, true);
    const infoScan = parse(await marina.call('bug_hunter_scan', { path: 'docs/notes.md', includeInfo: true, minSeverity: 'info' }));
    assert.ok(infoScan.findings.some((f) => f.rule === 'todo-marker' && f.severity === 'info'));

    // Recon
    const recon = parse(await marina.call('bug_hunter_recon', { top: 5 }));
    assert.equal(recon.ok, true);
    assert.ok(recon.summary.files >= 6);
    assert.ok(recon.summary.findings >= 12);
    assert.ok(recon.summary.bySeverity.critical >= 1);
    assert.ok(recon.hotspots.length > 0);
    assert.ok(['src/api.js', 'src/auth.js'].includes(recon.hotspots[0].path));
    assert.ok(recon.hotspots[0].signals.length > 0);
    assert.ok(recon.entryPoints.includes('src/server.js'));
    assert.ok(recon.recommendation);

    // Verify by id + by path/line
    const target = byRule['xss-innerhtml'][0];
    const verify = parse(await marina.call('bug_hunter_verify', { findingId: target.id }));
    assert.equal(verify.ok, true);
    assert.equal(verify.status, 'candidate-needs-review');
    assert.equal(verify.finding.id, target.id);
    assert.ok(verify.context.lines.length >= 3);
    assert.ok(verify.context.lines.some((l) => l.focus && l.code.includes('innerHTML')));
    assert.ok(Array.isArray(verify.falsePositiveHints) && verify.falsePositiveHints.length > 0);
    assert.ok(verify.nearbyFindings.length > 0);
    const byLine = parse(await marina.call('bug_hunter_verify', { path: 'src/api.js', line: byRule['sql-injection'][0].line }));
    assert.equal(byLine.finding.rule, 'sql-injection');
    const notFound = await marina.call('bug_hunter_verify', { findingId: 'bh_0000000000' });
    assert.equal(notFound.isError, true);

    // Report markdown + json + save
    const md = parse(await marina.call('bug_hunter_report', {}));
    assert.equal(md.ok, true);
    assert.equal(md.format, 'markdown');
    assert.match(md.report, /^# Marina Bug Hunter Report/);
    assert.ok(md.report.includes('sql-injection'));
    assert.ok(md.report.includes('src/auth.js'));
    assert.ok(!md.report.includes('super-secret-password'));
    assert.equal(md.summary.total, scan.total);
    const js = parse(await marina.call('bug_hunter_report', { format: 'json', minSeverity: 'high', limit: 50 }));
    assert.equal(js.format, 'json');
    assert.ok(Array.isArray(js.findings));
    assert.ok(js.findings.every((f) => ['critical', 'high'].includes(f.severity)));
    const saved = parse(await marina.call('bug_hunter_report', { save: true, minSeverity: 'medium', __confirm: true }));
    assert.ok(saved.savedPath);
    assert.ok(saved.savedPath.startsWith(path.join(home, 'reports')));
    assert.ok(fs.existsSync(saved.savedPath));
    assert.match(fs.readFileSync(saved.savedPath, 'utf8'), /Marina Bug Hunter Report/);

    // Mode gating: read-only modes still allow bug hunting; no edit tool exists in this adapter.
    marina.setMode('planning');
    const planTools = marina.listTools().map((t) => t.name);
    assert.ok(planTools.includes('bug_hunter_scan'));
    marina.setMode('query-projects');
    const qTools = marina.listTools().map((t) => t.name);
    assert.ok(qTools.includes('bug_hunter_recon'));
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir);
  }
});

test('bug-hunter diff_scan: scans changed/untracked files only via git', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p22b-'));
  const runGit = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true });
  try {
    const hasGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
    assert.ok(hasGit, 'git required for diff scan test');
    writeTree(dir, {
      'src/existing.js': 'const x = eval(input);\n', // pre-existing bug, unchanged
      'src/clean.js': 'function add(a, b) { return a + b; }\n',
    });
    assert.equal(runGit(['init']).status, 0);
    assert.equal(runGit(['config', 'user.email', 'marina-test@example.com']).status, 0);
    assert.equal(runGit(['config', 'user.name', 'Marina Test']).status, 0);
    assert.equal(runGit(['add', '-A']).status, 0);
    assert.equal(runGit(['-c', 'commit.gpgsign=false', 'commit', '-m', 'init']).status, 0);
    // Change clean file + add an untracked file with bugs.
    fs.writeFileSync(path.join(dir, 'src/clean.js'), 'function add(a, b) { return a + b; }\ndebugger;\n', 'utf8');
    writeTree(dir, { 'src/newbug.js': 'try { risky(); } catch (e) {}\nconst secret = "another-real-secret-value";\n' });
    const marina = new Marina({
      projectDir: dir,
      adapters: { 'bug-hunter': { enabled: true, roots: [dir] } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    try {
      await marina.init();
      const diff = parse(await marina.call('bug_hunter_diff_scan', {}));
      assert.equal(diff.ok, true);
      assert.equal(diff.mode, 'working-tree');
      assert.ok(diff.changedFiles.some((f) => f.replace(/\\/g, '/') === 'src/clean.js'));
      assert.ok(diff.changedFiles.some((f) => f.replace(/\\/g, '/') === 'src/newbug.js'));
      assert.ok(diff.findings.some((f) => f.path === 'src/clean.js' && f.rule === 'debugger-statement'));
      assert.ok(diff.findings.some((f) => f.path === 'src/newbug.js' && f.rule === 'empty-catch'));
      assert.ok(diff.findings.some((f) => f.path === 'src/newbug.js' && f.rule === 'hardcoded-secret'));
      assert.ok(!diff.findings.some((f) => f.path === 'src/existing.js'), 'unchanged pre-existing bug must not appear in diff scan');
      assert.ok(!JSON.stringify(diff).includes('another-real-secret-value'));

      // Staged-only scan after staging the new file: clean.js unstaged change excluded, newbug staged included.
      assert.equal(runGit(['add', 'src/newbug.js']).status, 0);
      const staged = parse(await marina.call('bug_hunter_diff_scan', { staged: true }));
      assert.equal(staged.mode, 'staged');
      assert.ok(staged.changedFiles.some((f) => f.replace(/\\/g, '/') === 'src/newbug.js'));
      assert.ok(!staged.findings.some((f) => f.path === 'src/clean.js'));
      assert.ok(staged.findings.some((f) => f.path === 'src/newbug.js'));
    } finally { marina.stop(); }
  } finally { rmDir(dir); }
});
