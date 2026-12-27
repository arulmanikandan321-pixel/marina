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

test('dashboard Spec Kit dossiers: status bugfixes/assessments summaries + tables/View wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p138.js' }));
  for (const marker of ['skBugfixesTable', 'skAssessmentsTable', 'skBugfixBadge', 'skAssessBadge', 'renderSpecKitDossiers', 'Bugfix dossiers', 'Idea assessments', 'renderSpecKitTasks(st);\n  renderSpecKitDossiers']) {
    assert.ok(html.includes(marker), 'missing Spec Kit dossier wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p138-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    assert.equal(parse(await tool('specify').handler({ feature: 'Dossiers board feature', requirements: ['Show dossiers'] })).ok, true);
    const b1 = parse(await tool('bugfix').handler({ title: 'Duplicate reminder email', rootCause: 'Missing idempotency key' }));
    const b2 = parse(await tool('bugfix').handler({ title: 'Timezone drift in scheduler', rootCause: 'Local time used instead of UTC' }));
    const a1 = parse(await tool('assess').handler({ idea: 'Usage-based billing alerts', decision: 'go' }));
    const a2 = parse(await tool('assess').handler({ idea: 'Rewrite dashboard in a new framework', decision: 'stop' }));
    assert.equal(b1.ok && b2.ok && a1.ok && a2.ok, true);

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

    const st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.ok, true, JSON.stringify(st));
    assert.equal(st.counts.bugfixes, 2);
    assert.equal(st.counts.assessments, 2);
    assert.ok(Array.isArray(st.bugfixes));
    assert.ok(Array.isArray(st.assessments));
    assert.equal(st.bugfixes.length, 2);
    assert.equal(st.assessments.length, 2);
    const bf1 = st.bugfixes.find((b) => b.id === b1.bugfix);
    assert.ok(bf1, 'bugfix listed: ' + JSON.stringify(st.bugfixes));
    assert.match(bf1.title, /Duplicate reminder email/);
    assert.equal(bf1.status, 'Investigation');
    assert.ok(bf1.bytes > 0);
    const bf2 = st.bugfixes.find((b) => b.id === b2.bugfix);
    assert.ok(bf2);
    assert.match(bf2.title, /Timezone drift in scheduler/);
    assert.equal(st.bugfixes[0].id < st.bugfixes[1].id, true, 'dossiers sorted by id');
    const as1 = st.assessments.find((a) => a.id === a1.assessment);
    assert.ok(as1, 'assessment listed: ' + JSON.stringify(st.assessments));
    assert.match(as1.title, /Usage-based billing alerts/);
    assert.equal(as1.decision, 'go');
    const as2 = st.assessments.find((a) => a.id === a2.assessment);
    assert.ok(as2);
    assert.match(as2.title, /Rewrite dashboard/);
    assert.equal(as2.decision, 'stop');
    assert.equal(st.state.activeBugfix, b2.bugfix);
    assert.equal(st.state.activeAssessment, a2.assessment);

    // Artifact files for every dossier are readable through the confined viewer.
    for (const id of [b1.bugfix, b2.bugfix]) {
      const r = await fetch(dash.url + '/api/spec-kit/file?path=' + encodeURIComponent('.specify/bugfixes/' + id + '/fix.md'));
      assert.equal(r.status, 200);
      assert.equal((await r.json()).ok, true);
    }
    for (const id of [a1.assessment, a2.assessment]) {
      const r = await fetch(dash.url + '/api/spec-kit/file?path=' + encodeURIComponent('.specify/assessments/' + id + '/assessment.md'));
      assert.equal(r.status, 200);
    }
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
