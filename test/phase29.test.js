'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('adapter manifests API + structured edit preserves redacted envVars, null unsets fields, enables new adapter', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p29-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir,
    dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { 'http-client': { enabled: true, allowedDomains: [], envVars: { KEEP: 'real-secret-value' } } },
    policy: { default: 'allow', perTool: {} },
    audit: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = path.join(root, 'home'); fs.mkdirSync(process.env.MARINA_HOME, { recursive: true });
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = async (p, body) => {
    const r = await fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const man = await (await fetch(dash.url + '/api/adapters/manifests')).json();
    assert.equal(man.ok, true);
    assert.ok(Array.isArray(man.manifests));
    const httpM = man.manifests.find((m) => m.id === 'http-client');
    const memoryM = man.manifests.find((m) => m.id === 'memory');
    assert.ok(httpM && memoryM);
    assert.equal(httpM.configured, true);
    assert.equal(httpM.enabled, true);
    assert.equal(memoryM.configured, false);

    // Structured edit: add allowed domains, keep [redacted] secret, add a new env var, set URL.
    const edit = await post('/api/adapters/http-client/config', {
      config: {
        allowedDomains: ['*.example.com', 'api.github.com'],
        envVars: { KEEP: '[redacted]', NEW_FLAG: 'on' },
        url: 'https://httpbin.org/get',
        allowWrite: true,
      },
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.body.ok, true);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const ac = onDisk.adapters['http-client'];
    assert.deepEqual(ac.allowedDomains, ['*.example.com', 'api.github.com']);
    assert.equal(ac.envVars.KEEP, 'real-secret-value');
    assert.equal(ac.envVars.NEW_FLAG, 'on');
    assert.equal(ac.url, 'https://httpbin.org/get');
    assert.equal(ac.allowWrite, true);

    // Null removes optional override keys without disturbing other fields.
    const cleared = await post('/api/adapters/http-client/config', { config: { url: null, allowWrite: null } });
    assert.equal(cleared.status, 200);
    const onDisk2 = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const ac2 = onDisk2.adapters['http-client'];
    assert.equal(ac2.url, undefined);
    assert.equal(ac2.allowWrite, undefined);
    assert.deepEqual(ac2.allowedDomains, ['*.example.com', 'api.github.com']);
    assert.equal(ac2.envVars.KEEP, 'real-secret-value');

    // Add/enable an adapter that was not present in the config before.
    const added = await post('/api/adapters/memory', { enabled: true });
    assert.equal(added.status, 200);
    assert.equal(added.body.adapter.status, 'ready');
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).adapters.memory.enabled, true);
    const st = await (await fetch(dash.url + '/api/status')).json();
    assert.ok(st.adapters.some((a) => a.id === 'memory' && a.status === 'ready'));
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('adapter UI uses structured modal with allowed domains instead of code prompt', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-adapter-editor.js' }));
  assert.ok(!m[1].includes("window.prompt('Adapter settings JSON"), 'old JSON prompt removed');
  for (const needle of [
    'id="adapterAddBtn"', 'id="adapterFilter"', 'function openAdapterEditor(', 'function openAddAdapterModal(',
    'function makeTagEditor(', 'normalizeDomain', '/api/adapters/manifests', 'Allowed domains', 'Allowed roots',
    'adapterDomainInput', 'adapterDomainSuggest', 'adapterDomainsChips', 'adapterRootsChips', 'adapterEnvNamesChips',
    'adapterEnvRows', 'adapterAllowWrite', 'adapterDriver', 'adapterTimeoutMs', 'adapterSaveBtn', 'adapterCancelBtn',
  ]) assert.ok(html.includes(needle), 'adapter editor missing ' + needle);
  for (const cls of ['.adapter-form{', '.form-section{', '.tag-editor{', '.tag-chip{', '.env-row{', '.switch-inline{']) {
    assert.ok(html.includes(cls), 'adapter editor CSS missing ' + cls);
  }
});
