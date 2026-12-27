'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const ecosystem = require('../src/ecosystem');
const packs = require('../src/packs');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function localManifest(id) {
  return {
    id, name: 'Local ' + id, type: 'external-npm',
    source: { license: 'MIT', pkg: id + '-mcp', version: '1.0.0' },
    launch: { command: 'npx', args: ['-y', id + '-mcp'] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false,
    notes: 'local manifest ' + id, homepage: 'https://example.test/' + id, tags: ['local'],
  };
}
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('dashboard remove local catalog manifest: POST /api/catalog/:id/remove, built-in/unknown guards, UI wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p127.js' }));
  for (const marker of ['data-act="eco-catalog-remove"', '/remove', 'Remove manifest', 'eco-catalog-remove']) {
    assert.ok(html.includes(marker), 'missing dashboard catalog remove wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p127-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    ecosystem.addLocalManifest(localManifest('removable-a'), { home, tier: 'local', publisher: 'Marina Team' });
    ecosystem.addLocalManifest(localManifest('removable-b'), { home, tier: 'community' });
    const stats0 = ecosystem.catalogStats({ home });
    assert.ok(stats0.local >= 2);
    assert.equal(ecosystem.inspectCatalogEntry('removable-a', { home }).local, true);

    const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} } };
    fs.writeFileSync(path.join(dir, 'marina.config.json'), JSON.stringify(cfg, null, 2));
    marina = new Marina(cfg, { projectDir: dir, configPath: path.join(dir, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Local entries are listed with local:true; built-ins are not local.
    const cat = await (await fetch(dash.url + '/api/catalog?validOnly=1')).json();
    const localA = cat.entries.find((e) => e.id === 'removable-a');
    assert.ok(localA);
    assert.equal(localA.local, true);
    const lsp = cat.entries.find((e) => e.id === 'lsp');
    assert.ok(lsp);
    assert.equal(lsp.local, false);

    // Built-in manifests cannot be removed.
    const builtin = await postJson(dash.url + '/api/catalog/lsp/remove', {});
    assert.equal(builtin.status, 400);
    assert.match((await builtin.json()).error, /cannot remove built-in/);
    assert.equal((await fetch(dash.url + '/api/catalog/lsp')).status, 200, 'built-in still present');

    // Guards: invalid id, unknown id, malformed JSON.
    assert.equal((await postJson(dash.url + '/api/catalog/Bad_ID/remove', {})).status, 400);
    const unknown = await postJson(dash.url + '/api/catalog/no-such-xyz/remove', {});
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /not found/);
    const badJson = await fetch(dash.url + '/api/catalog/removable-a/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    assert.equal(ecosystem.inspectCatalogEntry('removable-a', { home }).id, 'removable-a', 'bad JSON must not delete');

    // Successful removal of one local manifest; the other remains.
    const removed = await postJson(dash.url + '/api/catalog/removable-a/remove', {});
    assert.equal(removed.status, 200);
    const removedBody = await removed.json();
    assert.equal(removedBody.ok, true);
    assert.equal(removedBody.removed, 'removable-a');
    assert.ok(String(removedBody.path).includes('removable-a.json'));
    assert.ok(!fs.existsSync(removedBody.path), 'manifest file deleted');
    assert.throws(() => ecosystem.inspectCatalogEntry('removable-a', { home }), /not found in catalog/);
    assert.equal((await fetch(dash.url + '/api/catalog/removable-a')).status, 404);
    assert.equal(ecosystem.inspectCatalogEntry('removable-b', { home }).id, 'removable-b');

    // Repeat removal rejects; GET detail route is not shadowed.
    const again = await postJson(dash.url + '/api/catalog/removable-a/remove', {});
    assert.equal(again.status, 400);
    assert.equal((await fetch(dash.url + '/api/catalog/removable-b')).status, 200);
    assert.equal((await fetch(dash.url + '/api/catalog/outdated')).status, 200);
    assert.equal((await fetch(dash.url + '/api/catalog/validate')).status, 200);

    // Doctor reflects the new local count.
    const health = await (await fetch(dash.url + '/api/ecosystem/health')).json();
    assert.equal(health.ok, true, JSON.stringify(health));
    const catCheck = health.checks.find((c) => c.id === 'catalog');
    assert.equal(catCheck.details.local, stats0.local - 1);

    // Remove the second one too, leaving the catalog clean.
    const removed2 = await postJson(dash.url + '/api/catalog/removable-b/remove', {});
    assert.equal(removed2.status, 200);
    assert.equal(ecosystem.catalogStats({ home }).local, 0);
    // Sanity: packs lib untouched by catalog removal.
    assert.equal(packs.listInstalledPacks({ home }).length, 0);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
