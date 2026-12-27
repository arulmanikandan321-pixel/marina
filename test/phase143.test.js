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

test('Spec Kit confirm safety net: page served no-store, dashboard retries policy-confirm once, server still enforces confirm', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p143.js' }));
  for (const marker of ['async function jSpecKit(', 'Confirmation required by Marina policy', 'confirm:true', "jSpecKit('/api/spec-kit/advance'", "jSpecKit('/api/spec-kit/create'", "jSpecKit('/api/spec-kit/task-update'", "jSpecKit('/api/spec-kit/implement'", "jSpecKit('/api/spec-kit/init'", "jSpecKit('/api/spec-kit/delete-feature'"]) {
    assert.ok(html.includes(marker), 'missing Spec Kit confirm safety net: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p143-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.equal(parse(await tool('init').handler({})).ok, true);
    const spec = parse(await tool('specify').handler({ feature: 'Confirm retry feature', requirements: ['R1 retry'], successCriteria: ['S1 retry'] }));
    assert.equal(parse(await tool('plan').handler({ feature: spec.feature, architecture: 'Retry arch' })).ok, true);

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

    // HTML is never cached, so a refreshed tab always gets the fixed script.
    const pageRes = await fetch(dash.url + '/');
    assert.equal(pageRes.status, 200);
    assert.match(String(pageRes.headers.get('cache-control') || ''), /no-store/);
    await pageRes.text();

    // Server enforcement unchanged: no confirm -> policy error naming spec-kit__tasks.
    const noConfirm = await postJson(dash.url + '/api/spec-kit/advance', { step: 'tasks', feature: spec.feature });
    assert.equal(noConfirm.status, 400);
    assert.match((await noConfirm.json()).error, /Confirmation required by Marina policy for spec-kit__tasks/);

    // With confirm -> succeeds (this is what the dashboard retry-once sends after a click).
    const withConfirm = await postJson(dash.url + '/api/spec-kit/advance', { step: 'tasks', feature: spec.feature, confirm: true });
    assert.equal(withConfirm.status, 200);
    const body = await withConfirm.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.ok(body.taskCount >= 1);
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', spec.feature, 'tasks.md')));
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
