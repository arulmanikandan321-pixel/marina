'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { return JSON.parse(res.content[0].text); }

test('dashboard Spec Kit artifact viewer: confined .specify file reads, traversal guards, UI wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p137.js' }));
  for (const marker of ['/api/spec-kit/file', 'skViewConstitution', 'skViewBugfix', 'skViewAssessment', 'data-act="sk-view-file"', 'openSpecKitFile']) {
    assert.ok(html.includes(marker), 'missing artifact viewer wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p137-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Artifact viewer feature', requirements: ['REQ-1: view spec files safely'] }));
    assert.equal(spec.ok, true);
    const bug = parse(await tool('bugfix').handler({ title: 'Viewer traversal bug', rootCause: 'Missing confinement check' }));
    assert.equal(bug.ok, true);
    const assess = parse(await tool('assess').handler({ idea: 'Dashboard artifact viewer', decision: 'go' }));
    assert.equal(assess.ok, true);

    const cfg = {
      version: 1, projectDir: dir, mode: 'editing',
      dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { 'spec-kit': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    };
    const cfgPath = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    const getFile = (p) => fetch(dash.url + '/api/spec-kit/file?path=' + encodeURIComponent(p));

    // Spec file (with .specify/ prefix and without).
    const specRes = await getFile('.specify/specs/' + spec.feature + '/spec.md');
    assert.equal(specRes.status, 200);
    const specBody = await specRes.json();
    assert.equal(specBody.ok, true);
    assert.equal(specBody.path, '.specify/specs/' + spec.feature + '/spec.md');
    assert.match(specBody.content, /Artifact viewer feature/);
    assert.ok(specBody.bytes > 0);
    const specNoPrefix = await getFile('specs/' + spec.feature + '/spec.md');
    assert.equal(specNoPrefix.status, 200);
    assert.equal((await specNoPrefix.json()).path, '.specify/specs/' + spec.feature + '/spec.md');

    // Constitution, bugfix, assessment artifacts.
    const constBody = await (await getFile('.specify/memory/constitution.md')).json();
    assert.equal(constBody.ok, true);
    assert.match(constBody.content, /Project Constitution/);
    const bugBody = await (await getFile('.specify/bugfixes/' + bug.bugfix + '/fix.md')).json();
    assert.equal(bugBody.ok, true);
    assert.match(bugBody.content, /Missing confinement check/);
    const assessBody = await (await getFile('.specify/assessments/' + assess.assessment + '/assessment.md')).json();
    assert.equal(assessBody.ok, true);
    assert.match(assessBody.content, /Dashboard artifact viewer/);

    // Guards: traversal, absolute, outside .specify, non-md, missing param, missing file.
    for (const attempt of ['../outside.md', '.specify/../secret.md', '/etc/passwd', 'C:\\windows\\win.ini', 'memory/constitution.txt', '.specify/state.json', '']) {
      const r = await getFile(attempt);
      assert.equal(r.status, 400, 'should reject path: ' + attempt);
    }
    const missingFile = await getFile('.specify/specs/no-such-feature/spec.md');
    assert.equal(missingFile.status, 404);
    // A real file outside .specify in the project root is never served.
    fs.writeFileSync(path.join(dir, 'outside.md'), '# secret\n');
    const outside = await getFile('outside.md');
    // 'outside.md' has no .specify/ prefix, so it resolves INSIDE .specify and 404s — it must not leak the project-root file.
    assert.equal(outside.status, 404);
    const outside2 = await getFile('.specify/../outside.md');
    assert.equal(outside2.status, 400);

    // Oversized file rejected.
    fs.mkdirSync(path.join(dir, '.specify', 'specs'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.specify', 'big.md'), 'x'.repeat(300 * 1024));
    const big = await getFile('.specify/big.md');
    assert.equal(big.status, 400);
    assert.match((await big.json()).error, /too large/);

    await dash.close(); dash = null;
    marina.stop();

    // Disabled adapter: file endpoint rejected cleanly.
    const cfg2 = { ...cfg, adapters: { 'spec-kit': { enabled: false } } };
    const cfgPath2 = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath2, JSON.stringify(cfg2, null, 2));
    marina = new Marina(cfg2, { projectDir: dir, configPath: cfgPath2, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const disabled = await getFile('.specify/memory/constitution.md');
    assert.equal(disabled.status, 400);
    assert.match((await disabled.json()).error, /not enabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});

test('dashboard Spec Kit artifact viewer accepts a symlinked project directory (macOS /var -> /private/var)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p137sym-'));
  const realDir = path.join(root, 'real');
  const linkDir = path.join(root, 'link');
  fs.mkdirSync(path.join(realDir, '.specify', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(realDir, '.specify', 'memory', 'constitution.md'), '# Project Constitution\n');
  let linked = false;
  try { fs.symlinkSync(realDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir'); linked = true; } catch (_) { /* symlinks unavailable */ }
  if (!linked) { rmDir(root); return; }
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = path.join(root, 'home');
  let marina = null; let dash = null;
  try {
    const cfg = {
      version: 1, projectDir: linkDir, mode: 'editing',
      dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { 'spec-kit': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    };
    const cfgPath = path.join(root, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: linkDir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const r = await fetch(dash.url + '/api/spec-kit/file?path=' + encodeURIComponent('.specify/memory/constitution.md'));
    assert.equal(r.status, 200);
    assert.match((await r.json()).content, /Project Constitution/);
    // A symlinked .specify inside the project is still refused.
    fs.rmSync(path.join(realDir, '.specify'), { recursive: true, force: true });
    const outside = path.join(root, 'outside');
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, path.join(realDir, '.specify'), process.platform === 'win32' ? 'junction' : 'dir');
    const bad = await fetch(dash.url + '/api/spec-kit/file?path=' + encodeURIComponent('.specify/memory/constitution.md'));
    assert.equal(bad.status, 400);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
