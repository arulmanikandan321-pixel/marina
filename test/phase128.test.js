'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('ecosystem remote summary (opt-in hint) + unsigned own adapter labelling', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p128.js' }));
  for (const marker of ['ecoRemoteHint', 'trusted (own)', 'unsigned (own)', 'remote disabled (opt-in)', 'remote: ', 'Built-in Marina own adapter', 'signed with the Marina Team release key', 'catalog.allowRemote=true', 'protected']) {
    assert.ok(html.includes(marker), 'missing dashboard clarity marker: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.equal((html.match(/\$\{/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p128-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const saved = {};
  const envKeys = ['MARINA_HOME', 'MARINA_ALLOW_REMOTE_CATALOG', 'MARINA_ALLOW_REMOTE_PACKS', 'MARINA_CATALOG_URL', 'MARINA_PACK_CATALOG_URL'];
  for (const k of envKeys) { saved[k] = process.env[k]; }
  process.env.MARINA_HOME = home;
  for (const k of ['MARINA_ALLOW_REMOTE_CATALOG', 'MARINA_ALLOW_REMOTE_PACKS', 'MARINA_CATALOG_URL', 'MARINA_PACK_CATALOG_URL']) delete process.env[k];
  let dash; let marina;
  try {
    const cfgPath = path.join(dir, 'marina.config.json');
    const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} } };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Default: remote disabled and unconfigured, no secrets/URLs in payload.
    let eco = await (await fetch(dash.url + '/api/ecosystem')).json();
    assert.equal(eco.ok, true);
    assert.equal(eco.remote.catalog.configured, false);
    assert.equal(eco.remote.catalog.allowed, false);
    assert.equal(eco.remote.packs.configured, false);
    assert.equal(eco.remote.packs.allowed, false);
    assert.deepEqual(Object.keys(eco.remote.catalog).sort(), ['allowed', 'configured', 'requireSignature']);
    assert.deepEqual(Object.keys(eco.remote.packs).sort(), ['allowed', 'configured', 'requireSignature']);

    // Configured but not allowed.
    marina.config.catalog = { allowRemote: false, remoteUrl: 'https://user:pass@catalog.example.test/c.json?token=secret', packRemoteUrl: 'https://packs.example.test/p.json', requireRemoteSignature: true, packRequireRemoteSignature: true };
    eco = await (await fetch(dash.url + '/api/ecosystem')).json();
    assert.equal(eco.remote.catalog.configured, true);
    assert.equal(eco.remote.catalog.allowed, false);
    assert.equal(eco.remote.catalog.requireSignature, true);
    assert.equal(eco.remote.packs.configured, true);
    assert.equal(eco.remote.packs.allowed, false);
    assert.equal(eco.remote.packs.requireSignature, true);
    assert.ok(!JSON.stringify(eco).includes('token=secret'), 'ecosystem payload must not leak remote URL secrets');

    // Allowed via config: both sides enabled.
    marina.config.catalog.allowRemote = true;
    eco = await (await fetch(dash.url + '/api/ecosystem')).json();
    assert.equal(eco.remote.catalog.allowed, true);
    assert.equal(eco.remote.packs.allowed, true);

    // Sources array counts as configured.
    marina.config.catalog = { allowRemote: false, sources: [{ url: 'https://a.example.test/c.json', name: 'a' }] };
    eco = await (await fetch(dash.url + '/api/ecosystem')).json();
    assert.equal(eco.remote.catalog.configured, true);
    assert.equal(eco.remote.catalog.allowed, false);
    assert.equal(eco.remote.packs.configured, false);

    // Env opt-in is reflected for allowed.
    process.env.MARINA_ALLOW_REMOTE_CATALOG = '1';
    eco = await (await fetch(dash.url + '/api/ecosystem')).json();
    assert.equal(eco.remote.catalog.allowed, true);
    assert.equal(eco.remote.packs.allowed, false);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    for (const k of envKeys) { if (saved[k] == null) delete process.env[k]; else process.env[k] = saved[k]; }
    rmDir(root);
  }
});
