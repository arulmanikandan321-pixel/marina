'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');
const projects = require('../src/projects');
const { removeProjectSpecKit } = require('../src/specKitCleanup');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { if (res && res.isError) throw new Error(res.content[0].text); return JSON.parse(res.content[0].text); }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}
function cfgFor(dir, overrides) {
  return {
    version: 1, projectDir: dir, mode: 'editing',
    dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { 'spec-kit': { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    ...(overrides || {}),
  };
}
function writeProjectConfig(dir, overrides) {
  const cfg = cfgFor(dir, overrides);
  fs.writeFileSync(path.join(dir, 'marina.config.json'), JSON.stringify(cfg, null, 2));
  return cfg;
}
async function makeSpecKitProject(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep me', 'utf8');
  const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
  const tool = (n) => ad.tools.find((t) => t.name === n);
  assert.equal(parse(await tool('init').handler({})).ok, true);
  const feature = parse(await tool('specify').handler({ feature: 'Cleanup feature', requirements: ['R1'], successCriteria: ['SC1'] }));
  const bug = parse(await tool('bugfix').handler({ title: 'Cleanup bug', rootCause: 'Cause' }));
  const assess = parse(await tool('assess').handler({ idea: 'Cleanup idea', decision: 'clarify' }));
  return { feature: feature.feature, bugfix: bug.bugfix, assessment: assess.assessment };
}

test('Spec Kit dossiers are manageable: update status/decision, activate, delete, with guards + plain UI wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p161.js' }));
  for (const marker of [
    'data-act="sk-dossier-field"', 'data-act="sk-dossier-activate"', 'data-act="sk-dossier-delete"',
    '/api/spec-kit/dossier-update', '/api/spec-kit/dossier-delete', 'skDossierOptions',
    'skDossierFieldChange', 'skDossierTableClick', 'data-kind="bugfix"', 'data-kind="assessment"',
    'Use the status menu to update', 'Use the decision menu to update', 'active</span>',
  ]) assert.ok(html.includes(marker), 'missing Spec Kit dossier management marker: ' + marker);
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p161-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'app file', 'utf8');
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const feat = parse(await tool('specify').handler({ feature: 'Dossier management', requirements: ['R1'], successCriteria: ['SC1'] }));
    const b1 = parse(await tool('bugfix').handler({ title: 'First bug', rootCause: 'Cause one' }));
    const b2 = parse(await tool('bugfix').handler({ title: 'Second bug', rootCause: 'Cause two' }));
    const a1 = parse(await tool('assess').handler({ idea: 'First idea', decision: 'go' }));
    const a2 = parse(await tool('assess').handler({ idea: 'Second idea', decision: 'stop' }));
    assert.equal(b2.bugfix, b2.bugfix);
    assert.equal(a2.assessment, a2.assessment);

    const cfg = writeProjectConfig(dir);
    const cfgPath = path.join(dir, 'marina.config.json');
    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.state.activeBugfix, b2.bugfix, 'second bugfix active initially');
    assert.equal(st.state.activeAssessment, a2.assessment, 'second assessment active initially');
    assert.equal(st.state.activeFeature, feat.feature);

    // Activate bugfix b1: only activeBugfix changes.
    let r = await postJson(dash.url + '/api/spec-kit/active', { kind: 'bugfix', id: b1.bugfix });
    assert.equal(r.status, 200);
    let body = await r.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.equal(body.activeBugfix, b1.bugfix);
    assert.equal(body.activeFeature, feat.feature);
    assert.equal(body.activeAssessment, a2.assessment);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.state.activeBugfix, b1.bugfix);
    assert.equal(st.state.activeFeature, feat.feature);

    // Activate assessment a1: only activeAssessment changes.
    r = await postJson(dash.url + '/api/spec-kit/active', { kind: 'assessment', id: a1.assessment });
    assert.equal(r.status, 200);
    body = await r.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.equal(body.activeAssessment, a1.assessment);
    assert.equal(body.activeBugfix, b1.bugfix);
    assert.equal(body.activeFeature, feat.feature);

    // Active endpoint guards for dossier kinds.
    assert.equal((await postJson(dash.url + '/api/spec-kit/active', { kind: 'bogus', id: b1.bugfix })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/active', { kind: 'bugfix' })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/active', { kind: 'assessment', id: '../escape' })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/active', { kind: 'bugfix', id: '999-missing' })).status, 404);

    // Update bugfix status.
    let bf = b1.bugfix;
    let af = a1.assessment;
    r = await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'bugfix', id: b1.bugfix, status: 'Resolved' });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /confirm:true is required/);
    r = await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'bugfix', id: b1.bugfix, status: 'Nonsense', confirm: true });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /status must be/);
    r = await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'bugfix', id: b1.bugfix, status: 'Resolved', confirm: true });
    assert.equal(r.status, 200);
    body = await r.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.equal(body.status, 'Resolved');
    assert.equal(body.kind, 'bugfix');
    assert.equal(body.id, b1.bugfix);
    const fixFile = path.join(dir, '.specify', 'bugfixes', b1.bugfix, 'fix.md');
    assert.match(fs.readFileSync(fixFile, 'utf8'), /^- Status: Resolved$/m);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.bugfixes.find((x) => x.id === b1.bugfix).status, 'Resolved');
    assert.equal(st.bugfixes.find((x) => x.id === b2.bugfix).status, 'Investigation');

    // Update assessment decision.
    r = await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'assessment', id: a2.assessment, decision: 'maybe', confirm: true });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /decision must be/);
    r = await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'assessment', id: a2.assessment, decision: 'go', confirm: true });
    assert.equal(r.status, 200);
    body = await r.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.equal(body.decision, 'go');
    const assessFile = path.join(dir, '.specify', 'assessments', a2.assessment, 'assessment.md');
    assert.match(fs.readFileSync(assessFile, 'utf8'), /^- Recommendation: go$/m);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.assessments.find((x) => x.id === a2.assessment).decision, 'go');

    // Dossier update guards.
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'feature', id: feat.feature, status: 'Resolved', confirm: true })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'bugfix', id: '../escape', status: 'Resolved', confirm: true })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-update', { kind: 'bugfix', id: '999-missing', status: 'Resolved', confirm: true })).status, 404);
    const badJson = await fetch(dash.url + '/api/spec-kit/dossier-update', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);

    // Delete guards.
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'bugfix', id: b2.bugfix })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'feature', id: feat.feature, confirm: true })).status, 400);
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'bugfix', id: '999-missing', confirm: true })).status, 404);
    assert.equal((await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'bugfix', id: '../escape', confirm: true })).status, 400);
    assert.ok(fs.existsSync(fixFile), 'guards kept the dossier');

    // Delete active bugfix b1 -> clears activeBugfix, keeps other state + b2 + app files.
    r = await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'bugfix', id: b1.bugfix, confirm: true });
    assert.equal(r.status, 200);
    body = await r.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.equal(body.wasActive, true);
    assert.equal(body.state.activeBugfix, null);
    assert.equal(body.state.activeFeature, feat.feature);
    assert.equal(body.state.activeAssessment, a1.assessment);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'bugfixes', b1.bugfix)));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'bugfixes', b2.bugfix, 'fix.md')));

    // Delete non-active assessment a2 -> keeps active a1 and file folder removed.
    r = await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'assessment', id: a2.assessment, confirm: true });
    assert.equal(r.status, 200);
    body = await r.json();
    assert.equal(body.wasActive, false);
    assert.equal(body.state.activeAssessment, a1.assessment);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'assessments', a2.assessment)));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'assessments', a1.assessment, 'assessment.md')));

    // Delete active assessment a1 -> clears activeAssessment.
    r = await postJson(dash.url + '/api/spec-kit/dossier-delete', { kind: 'assessment', id: a1.assessment, confirm: true });
    assert.equal(r.status, 200);
    body = await r.json();
    assert.equal(body.wasActive, true);
    assert.equal(body.state.activeAssessment, null);
    assert.equal(body.state.activeFeature, feat.feature);

    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.counts.bugfixes, 1);
    assert.equal(st.counts.assessments, 0);
    assert.equal(st.state.activeFeature, feat.feature);
    assert.equal(fs.readFileSync(path.join(dir, 'keep.txt'), 'utf8'), 'app file');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'state.json')));
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});

test('Project removal deletes only .specify planning folder (API, workspace tool, CLI, symlink/file guards) and refuses active project', async () => {
  const html = String(PAGE);
  for (const marker of [
    'deletes only its .specify planning folder', 'permanently deletes its .specify planning folder',
    'The active project cannot be removed', 'r.specKit&&r.specKit.removed',
  ]) assert.ok(html.includes(marker), 'missing project cleanup copy/marker: ' + marker);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p161b-'));
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const dirA = path.join(root, 'projA'); fs.mkdirSync(dirA, { recursive: true });
    const dirB = path.join(root, 'projB'); fs.mkdirSync(dirB, { recursive: true });
    fs.writeFileSync(path.join(dirA, 'keep-a.txt'), 'A', 'utf8');
    const specA = await makeSpecKitProject(dirA);
    const specB = await makeSpecKitProject(dirB);
    const cfgA = writeProjectConfig(dirA);
    writeProjectConfig(dirB);
    fs.writeFileSync(path.join(dirB, 'keep-b.txt'), 'B', 'utf8');
    projects.add(dirA, 'ProjA');

    marina = new Marina(cfgA, { projectDir: dirA, configPath: path.join(dirA, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Register project B.
    let r = await postJson(dash.url + '/api/projects/add', { path: dirB, name: 'ProjB' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);

    // Removing the active project is refused and deletes nothing.
    r = await postJson(dash.url + '/api/projects/remove', { path: dirA });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /active project/);
    assert.ok(fs.existsSync(path.join(dirA, '.specify')), 'active project planning folder kept');
    assert.ok(fs.existsSync(path.join(dirA, '.specify', 'bugfixes', specA.bugfix, 'fix.md')));

    // Switch to B, then remove A: A's .specify is deleted, other files stay, B untouched.
    r = await postJson(dash.url + '/api/projects/switch', { path: dirB });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
    let st = await (await fetch(dash.url + '/api/status')).json();
    assert.equal(path.resolve(st.projectDir), path.resolve(dirB));
    assert.ok(fs.existsSync(path.join(dirB, '.specify', 'assessments', specB.assessment, 'assessment.md')));

    r = await postJson(dash.url + '/api/projects/remove', { path: dirA });
    assert.equal(r.status, 200);
    const removed = await r.json();
    assert.equal(removed.ok, true, JSON.stringify(removed));
    assert.equal(removed.specKit.removed, true);
    assert.ok(!fs.existsSync(path.join(dirA, '.specify')), 'removed project .specify deleted');
    assert.ok(fs.existsSync(path.join(dirA, 'keep-a.txt')), 'other project files kept');
    assert.ok(fs.existsSync(path.join(dirA, 'marina.config.json')), 'project config kept');
    assert.ok(fs.existsSync(path.join(dirB, '.specify', 'state.json')), 'active project .specify untouched');
    assert.ok(!projects.list().some((p) => path.resolve(p.path) === path.resolve(dirA)));

    // Second remove -> 404.
    assert.equal((await postJson(dash.url + '/api/projects/remove', { path: dirA })).status, 404);
    // Active B still cannot be removed.
    r = await postJson(dash.url + '/api/projects/remove', { path: dirB });
    assert.equal(r.status, 400);
    assert.ok(fs.existsSync(path.join(dirB, '.specify')));

    // Workspace own tool remove_project does the same cleanup.
    const dirC = path.join(root, 'projC'); fs.mkdirSync(dirC, { recursive: true });
    const specC = await makeSpecKitProject(dirC);
    writeProjectConfig(dirC);
    projects.add(dirC, 'ProjC');
    const dirActive = path.join(root, 'projActive'); fs.mkdirSync(dirActive, { recursive: true });
    const cfgActive = writeProjectConfig(dirActive, { adapters: { workspace: { enabled: true }, 'spec-kit': { enabled: true } } });
    const m2 = new Marina(cfgActive, { projectDir: dirActive, configPath: path.join(dirActive, 'marina.config.json'), log: () => {} });
    await m2.init();
    try {
      const res = await m2.call('workspace_remove_project', { project: 'ProjC' });
      assert.equal(res.isError, undefined, JSON.stringify(res));
      const out = parse(res);
      assert.equal(out.ok, true);
      assert.equal(out.specKit.removed, true);
      assert.ok(!fs.existsSync(path.join(dirC, '.specify')));
      assert.ok(fs.existsSync(path.join(dirC, 'keep.txt')));
      assert.ok(fs.existsSync(path.join(dirC, '.specify', 'state.json')) === false);
      assert.ok(specC.bugfix);
    } finally { m2.stop(); }

    // CLI project remove cleans up .specify too.
    const dirCli = path.join(root, 'projCli'); fs.mkdirSync(dirCli, { recursive: true });
    await makeSpecKitProject(dirCli);
    const env = { ...process.env, MARINA_HOME: home };
    let cli = spawnSync(process.execPath, [BIN, 'project', 'add', dirCli, '--name', 'CliCleanup'], { cwd: home, env, encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    cli = spawnSync(process.execPath, [BIN, 'project', 'remove', 'CliCleanup'], { cwd: home, env, encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /removed CliCleanup/);
    assert.match(cli.stdout, /deleted Spec Kit planning folder/);
    assert.ok(!fs.existsSync(path.join(dirCli, '.specify')));
    assert.ok(fs.existsSync(path.join(dirCli, 'keep.txt')));

    // Direct cleanup guards: missing project, missing .specify, regular file, symlink escape.
    const missing = path.join(root, 'does-not-exist');
    assert.equal(removeProjectSpecKit(missing).removed, false);
    const dirPlain = path.join(root, 'plain'); fs.mkdirSync(dirPlain);
    assert.equal(removeProjectSpecKit(dirPlain).removed, false);
    const dirFile = path.join(root, 'specify-is-file'); fs.mkdirSync(dirFile);
    fs.writeFileSync(path.join(dirFile, '.specify'), 'not a folder', 'utf8');
    const fileRes = removeProjectSpecKit(dirFile);
    assert.equal(fileRes.removed, false);
    assert.equal(fs.readFileSync(path.join(dirFile, '.specify'), 'utf8'), 'not a folder');
    const outside = path.join(root, 'outside-target'); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside', 'utf8');
    const dirLink = path.join(root, 'specify-link'); fs.mkdirSync(dirLink);
    let linkMade = false;
    try {
      fs.symlinkSync(outside, path.join(dirLink, '.specify'), process.platform === 'win32' ? 'junction' : 'dir');
      linkMade = true;
    } catch (_) { linkMade = false; }
    if (linkMade) {
      const linkRes = removeProjectSpecKit(dirLink);
      assert.equal(linkRes.removed, false);
      assert.match(linkRes.reason, /not a regular folder/);
      assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'outside');
      try { fs.unlinkSync(path.join(dirLink, '.specify')); } catch (_) { /* ignore */ }
    }
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
