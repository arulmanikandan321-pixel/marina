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
function parse(res) { if (res && res.isError) throw new Error(res.content[0].text); return JSON.parse(res.content[0].text); }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('Spec Kit next-step clarity: Check quality explains read-only result inline, per-feature Next task button + shared packet helper, guide text', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p144.js' }));
  for (const marker of ['skAnalyzeMsg', 'data-act="sk-next-task"', 'skShowNextTask', 'Quality check passed (score', 'This check only reads your files', 'Next task packet', 'In your feature row click', 'does not change the table', "jSpecKit('/api/spec-kit/advance',{step:step,feature:feature,confirm:true})", "jSpecKit('/api/spec-kit/create',{kind:kind,title:title,confirm:true})", "jSpecKit('/api/spec-kit/task-update',{taskId:id,status:status,confirm:true})", 'typeof bodyObj.body===']) {
    assert.ok(html.includes(marker), 'missing next-step clarity wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p144-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Next step clarity feature', requirements: ['R1 clarity'], successCriteria: ['S1 clarity'] }));
    assert.equal(parse(await tool('plan').handler({ feature: spec.feature, architecture: 'Clarity arch' })).ok, true);
    assert.equal(parse(await tool('tasks').handler({ feature: spec.feature })).ok, true);

    const cfg = {
      version: 1, projectDir: dir, mode: 'interactive',
      dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { 'spec-kit': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    };
    const cfgPath = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Per-feature implement packet with confirm:true (interactive mode), read-only.
    // Regression: advance with plain payload (what jSpecKit now sends) works in interactive mode.
    const advPlain = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: spec.feature, confirm: true });
    assert.equal(advPlain.status, 200);
    assert.equal((await advPlain.json()).ok, true);
    // And the double-wrapped shape the dashboard used to send is rejected by step validation.
    const advWrapped = await postJson(dash.url + '/api/spec-kit/advance', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step: 'analyze', feature: spec.feature, confirm: true }) });
    assert.equal(advWrapped.status, 400);
    assert.match((await advWrapped.json()).error, /step must be/);
    const packet = await postJson(dash.url + '/api/spec-kit/implement', { feature: spec.feature, limit: 1, markInProgress: false, confirm: true });
    assert.equal(packet.status, 200);
    const packetBody = await packet.json();
    assert.equal(packetBody.ok, true, JSON.stringify(packetBody));
    assert.equal(packetBody.feature, spec.feature);
    assert.equal(packetBody.nextTasks[0].id, 'T001');
    assert.deepEqual(packetBody.markedInProgress, []);
    let st = await (await fetch(dash.url + '/api/spec-kit/status')).json();
    assert.equal(st.activeFeatureTasks[0].status, 'todo', 'packet did not mutate task status');

    // Analyze via advance endpoint is unchanged (read-only report).
    const an = await postJson(dash.url + '/api/spec-kit/advance', { step: 'analyze', feature: spec.feature, confirm: true });
    assert.equal(an.status, 200);
    const anBody = await an.json();
    assert.equal(anBody.ok, true);
    assert.equal(typeof anBody.score, 'number');
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
