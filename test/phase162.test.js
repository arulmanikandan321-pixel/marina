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
const projects = require('../src/projects');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { if (res && res.isError) throw new Error(res.content[0].text); return JSON.parse(res.content[0].text); }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}
function cfgFor(dir) {
  return {
    version: 1, projectDir: dir, mode: 'editing',
    dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { 'spec-kit': { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
}
function writeConfig(dir) {
  const cfg = cfgFor(dir);
  fs.writeFileSync(path.join(dir, 'marina.config.json'), JSON.stringify(cfg, null, 2));
  return cfg;
}
async function initFeature(dir, title) {
  const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
  const tool = (n) => ad.tools.find((t) => t.name === n);
  const init = parse(await tool('init').handler({}));
  assert.equal(init.ok, true, JSON.stringify(init));
  const spec = parse(await tool('specify').handler({ feature: title, requirements: ['Requirement for ' + title], successCriteria: ['Success for ' + title] }));
  assert.equal(spec.ok, true, JSON.stringify(spec));
  const plan = parse(await tool('plan').handler({ feature: spec.feature, architecture: 'Architecture for ' + title }));
  assert.equal(plan.ok, true, JSON.stringify(plan));
  const tasks = parse(await tool('tasks').handler({ feature: spec.feature }));
  assert.equal(tasks.ok, true, JSON.stringify(tasks));
  return { feature: spec.feature, tasks: tasks.taskCount };
}

test('Spec Kit UI cards: Start something new + Suggested next step share one card, separate from Your features and to-do list; unavailable resets KPIs', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p162-cards.js' }));
  for (const marker of ['id="skFeaturesCard"', 'id="skStartCard"', 'id="skTodoCard"',
    '<h2>Your features</h2>', '<h2>Start something new</h2>', '<h2>Your to-do list (steps for the current feature)</h2>',
    'Suggested next step (easy buttons)', 'renderSpecKitUnavailable', 'function renderSpecKitUnavailable(', 'not available']) {
    assert.ok(html.includes(marker), 'missing Spec Kit card marker: ' + marker);
  }
  assert.ok(!html.includes('id="skNextCard"'), 'Suggested next step should live inside Start something new card, not its own card');
  const startIdx = html.indexOf('id="skFeaturesCard"');
  const startEnd = html.indexOf('</section>', startIdx);
  const featuresCard = html.slice(startIdx, startEnd);
  assert.ok(featuresCard.includes('id="skFeaturesTable"'));
  assert.ok(!featuresCard.includes('id="skQuickCreate"'), 'Start something new must not be inside Your features card');
  assert.ok(!featuresCard.includes('id="skTasksTable"'), 'to-do list must not be inside Your features card');
  const newIdx = html.indexOf('id="skStartCard"');
  const newEnd = html.indexOf('</section>', newIdx);
  const startCard = html.slice(newIdx, newEnd);
  assert.ok(startCard.includes('id="skQuickKind"') && startCard.includes('id="skQuickTitle"') && startCard.includes('id="skQuickCreate"'));
  assert.ok(startCard.includes('id="skNextActions"'), 'Suggested next step belongs in the Start something new card');
  assert.ok(startCard.includes('Suggested next step'), 'Suggested next step heading in Start something new card');
  assert.ok(!startCard.includes('id="skFeaturesTable"'));
  const todoIdx = html.indexOf('id="skTodoCard"');
  const todoEnd = html.indexOf('</section>', todoIdx);
  const todoCard = html.slice(todoIdx, todoEnd);
  assert.ok(todoCard.includes('id="skTasksTable"') && todoCard.includes('id="skImplementBtn"'));
  assert.ok(!todoCard.includes('id="skQuickCreate"'));
  assert.ok(!todoCard.includes('id="skNextActions"'));
  assert.equal((html.match(/\bid="skNextActions"/g) || []).length, 1, 'single Suggested next step container');
  assert.ok(html.includes("if($('#skKpiActive'))$('#skKpiActive').textContent='none';"), 'unavailable state clears old KPI feature');
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});

test('Spec Kit project selector: switch project live, each project shows its own .specify/state.json and to-do list', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p162.js' }));
  for (const marker of [
    'id="skProjectSel"', 'skPopulateProjectSel', 'loadSpecKitProjects', 'loadSpecKitLive',
    'setInterval(loadSpecKitLive,5000)', 'Switch Marina active project to',
    'reads and writes planning files only in the project selected above',
    'data-act="sk-dossier-field"', 'Spec Kit now follows',
    "window.addEventListener('focus',function(){if(SERVER_STOPPED)return;loadSpecKit();});",
  ]) assert.ok(html.includes(marker), 'missing project-scoped Spec Kit marker: ' + marker);
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p162-'));
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const dirA = path.join(root, 'alpha-proj'); fs.mkdirSync(dirA, { recursive: true });
  const dirB = path.join(root, 'beta-proj'); fs.mkdirSync(dirB, { recursive: true });
  const dirC = path.join(root, 'gamma-proj'); fs.mkdirSync(dirC, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const a = await initFeature(dirA, 'Alpha invoice reminders');
    const b = await initFeature(dirB, 'Beta driver map');
    const cfgA = writeConfig(dirA); writeConfig(dirB); writeConfig(dirC);
    projects.add(dirA, 'AlphaProj'); projects.add(dirB, 'BetaProj'); projects.add(dirC, 'GammaProj');

    marina = new Marina(cfgA, { projectDir: dirA, configPath: path.join(dirA, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Library lists all projects and marks only the active one.
    let list = await (await fetch(dash.url + '/api/projects')).json();
    assert.equal(list.ok, true);
    assert.equal(path.resolve(list.active), path.resolve(dirA));
    assert.equal(list.projects.filter((p) => p.active).length, 1);
    assert.equal(list.projects.find((p) => p.name === 'AlphaProj').active, true);
    assert.equal(list.projects.find((p) => p.name === 'BetaProj').active, false);

    // Active A: status/todo list belongs to A only.
    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(path.resolve(st.root), path.resolve(dirA));
    assert.deepEqual(st.features.map((f) => f.id), [a.feature]);
    assert.equal(st.state.activeFeature, a.feature);
    assert.ok(st.activeFeatureTasks.length >= 1, 'A to-do list loaded');
    assert.match(st.activeFeatureTasks[0].title, /Alpha/);

    // Switch live to B: same endpoint now returns B's files and B's to-do list.
    let sw = await postJson(dash.url + '/api/projects/switch', { path: dirB });
    assert.equal(sw.status, 200);
    let swBody = await sw.json();
    assert.equal(swBody.ok, true, JSON.stringify(swBody));
    assert.equal(path.resolve(swBody.active), path.resolve(dirB));
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(path.resolve(st.root), path.resolve(dirB));
    assert.deepEqual(st.features.map((f) => f.id), [b.feature]);
    assert.equal(st.state.activeFeature, b.feature);
    assert.ok(st.activeFeatureTasks.length >= 1, 'B to-do list loaded');
    assert.match(st.activeFeatureTasks[0].title, /Beta/);
    assert.ok(!st.features.some((f) => f.id === a.feature), 'A feature not shown under B');

    // A's files remain untouched after switching to B.
    assert.ok(fs.existsSync(path.join(dirA, '.specify', 'specs', a.feature, 'tasks.md')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirA, '.specify', 'state.json'), 'utf8')).activeFeature, a.feature);

    // Switch to C (no .specify yet): status shows not initialized in C, not A/B data.
    sw = await postJson(dash.url + '/api/projects/switch', { path: dirC });
    assert.equal(sw.status, 200);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.initialized, false);
    assert.equal(path.resolve(st.root), path.resolve(dirC));
    assert.deepEqual(st.features, []);
    assert.deepEqual(st.activeFeatureTasks, []);

    // Add Spec Kit to C through the live dashboard: it reflects immediately for C only.
    let r = await postJson(dash.url + '/api/spec-kit/init', { confirm: true });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);
    r = await postJson(dash.url + '/api/spec-kit/create', { kind: 'feature', title: 'Gamma notifications', confirm: true });
    assert.equal(r.status, 200);
    const created = await r.json();
    assert.equal(created.ok, true, JSON.stringify(created));
    assert.ok(created.feature, 'feature id returned');
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.initialized, true);
    assert.equal(path.resolve(st.root), path.resolve(dirC));
    assert.ok(st.features.some((f) => f.id === created.feature));
    assert.ok(!st.features.some((f) => f.id === a.feature || f.id === b.feature));
    assert.ok(fs.existsSync(path.join(dirC, '.specify', 'specs', created.feature, 'spec.md')));

    // Switch back to A: original A status/to-do list still there.
    sw = await postJson(dash.url + '/api/projects/switch', { path: dirA });
    assert.equal(sw.status, 200);
    st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(path.resolve(st.root), path.resolve(dirA));
    assert.deepEqual(st.features.map((f) => f.id), [a.feature]);
    assert.equal(st.state.activeFeature, a.feature);
    assert.ok(st.activeFeatureTasks.length >= 1);

    // Initialized C persists on disk.
    assert.ok(fs.existsSync(path.join(dirC, '.specify', 'state.json')));
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
