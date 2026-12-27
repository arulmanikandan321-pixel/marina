'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const catalogRemote = require('../src/catalogRemote');
const packRemote = require('../src/packRemote');
const packs = require('../src/packs');
const signing = require('../src/signing');
const ecosystem = require('../src/ecosystem');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function manifest(id, version) {
  return {
    id, name: 'Remote ' + id, type: 'external-npm',
    source: { license: 'MIT', pkg: id + '-mcp', version },
    launch: { command: 'npx', args: ['-y', id + '-mcp'] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false,
    notes: 'manifest ' + id + ' v' + version, homepage: 'https://example.test/' + id, tags: ['remote', 'test'],
  };
}
function makePack(id, version) {
  return packs.buildPack({
    id, name: 'Pack ' + id, version, author: 'Marina Team',
    items: [
      { type: 'skill', id: 'ua-skill', files: [{ path: 'SKILL.md', content: '---\nname: ua-skill\ndescription: Skill v' + version + '\n---\n\n# Skill v' + version + '\n' }] },
      { type: 'prompt', id: 'ua_prompt', template: 'Hello {{x}} v' + version, arguments: [{ name: 'x', description: 'X' }] },
    ],
  });
}
function startServer(getState) {
  const server = http.createServer((req, res) => {
    const state = getState();
    const url = new URL(req.url, 'http://127.0.0.1');
    const payload = state.routes[url.pathname];
    if (payload == null) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, base: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((r) => server.close(r)),
  })));
}
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('dashboard Upgrade all: batch catalog+pack upgrades, refresh refetch, partial failures collected, disabled sides skipped', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p130.js' }));
  for (const marker of ['ecoUpgradeAllBtn', '/api/ecosystem/upgrade-all', 'Upgrade all']) {
    assert.ok(html.includes(marker), 'missing upgrade-all wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p130-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv; let dash; let marina;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const goodPackV1 = packs.signPack(makePack('ua-pack', '1.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const goodPackV2 = packs.signPack(makePack('ua-pack', '2.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const catPayload = (v) => catalogRemote.signCatalogPayload({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('ua-a', v)] }, pair.privateKeyPem, { publisher: 'Marina Team' });
    const packIdx = (p) => packRemote.signPackIndex({ schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: p.id, name: p.name, version: p.version, author: 'Marina Team', url: 'packs/ua-pack.json', sha256: p.contentHash }] }, pair.privateKeyPem, { publisher: 'Marina Team' });
    const state = { routes: { '/catalog.json': catPayload('1.0.0'), '/packs.json': packIdx(goodPackV1), '/packs/ua-pack.json': goodPackV1 } };
    srv = await startServer(() => state);
    const config = {
      version: 1, projectDir: proj, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} },
      catalog: { remoteUrl: srv.base + '/catalog.json', packRemoteUrl: srv.base + '/packs.json', allowRemote: true, requireRemoteSignature: true, packRequireRemoteSignature: true, remoteCacheTtlMs: 600000 },
    };
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(config, null, 2));
    await catalogRemote.syncRemoteCatalog({ config, home });
    catalogRemote.installRemoteManifest('ua-a', { config, home });
    await packRemote.syncPackIndex({ config, home });
    await packRemote.installRemotePack('ua-pack', { config, home });

    marina = new Marina(config, { projectDir: proj, configPath: path.join(proj, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Up to date: upgrade-all is a clean no-op (cached path).
    const noop = await (await postJson(dash.url + '/api/ecosystem/upgrade-all', {})).json();
    assert.equal(noop.ok, true, JSON.stringify(noop));
    assert.equal(noop.catalog.enabled, true);
    assert.equal(noop.packs.enabled, true);
    assert.equal(noop.totalUpdated, 0);
    assert.equal(noop.totalOutdated, 0);
    assert.equal(noop.refreshed.catalog, false);

    // Remote moves to v2 but cache is stale: non-refresh upgrade-all sees nothing...
    state.routes = { '/catalog.json': catPayload('2.0.0'), '/packs.json': packIdx(goodPackV2), '/packs/ua-pack.json': goodPackV2 };
    const stale = await (await postJson(dash.url + '/api/ecosystem/upgrade-all', {})).json();
    assert.equal(stale.ok, true);
    assert.equal(stale.totalUpdated, 0);

    // ...while refresh:true force-refetches and upgrades both sides in one call.
    const upgraded = await postJson(dash.url + '/api/ecosystem/upgrade-all', { refresh: true });
    assert.equal(upgraded.status, 200);
    const up = await upgraded.json();
    assert.equal(up.ok, true, JSON.stringify(up));
    assert.equal(up.refreshed.catalog, true);
    assert.equal(up.refreshed.packs, true);
    assert.equal(up.totalOutdated, 2);
    assert.equal(up.totalUpdated, 2);
    assert.equal(up.totalFailed, 0);
    assert.deepEqual(up.catalog.updated, [{ id: 'ua-a', from: '1.0.0', to: '2.0.0' }]);
    assert.deepEqual(up.packs.updated, [{ id: 'ua-pack', from: '1.0.0', to: '2.0.0' }]);
    assert.equal(ecosystem.inspectCatalogEntry('ua-a', { home }).version, '2.0.0');
    assert.equal(packs.readInstalledPack('ua-pack', { home }).version, '2.0.0');
    const detail = await (await fetch(dash.url + '/api/packs/ua-pack')).json();
    assert.equal(detail.verification.ok, true);

    // Now break the pack side remotely (tampered pack content): catalog upgrade still proceeds,
    // pack failure is collected instead of aborting the batch.
    const tamperedPack = JSON.parse(JSON.stringify(packs.signPack(makePack('ua-pack', '3.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' })));
    tamperedPack.items[0].files[0].content += '\ntampered\n';
    state.routes = {
      '/catalog.json': catPayload('3.0.0'),
      '/packs.json': packIdx(tamperedPack),
      '/packs/ua-pack.json': tamperedPack,
    };
    await catalogRemote.syncRemoteCatalog({ config, home, force: true });
    await packRemote.syncPackIndex({ config, home, force: true });
    const partial = await (await postJson(dash.url + '/api/ecosystem/upgrade-all', {})).json();
    assert.equal(partial.ok, false, JSON.stringify(partial));
    assert.equal(partial.totalUpdated, 1);
    assert.equal(partial.totalFailed, 1);
    assert.deepEqual(partial.catalog.updated, [{ id: 'ua-a', from: '2.0.0', to: '3.0.0' }]);
    assert.equal(partial.packs.failed.length, 1);
    assert.equal(partial.packs.failed[0].id, 'ua-pack');
    assert.match(partial.packs.failed[0].error, /contentHash|signature|invalid/i);
    assert.equal(ecosystem.inspectCatalogEntry('ua-a', { home }).version, '3.0.0', 'catalog side still upgraded');
    assert.equal(packs.readInstalledPack('ua-pack', { home }).version, '2.0.0', 'tampered pack not installed');

    // Malformed body rejected; existing routes unaffected.
    const badJson = await fetch(dash.url + '/api/ecosystem/upgrade-all', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    assert.equal((await fetch(dash.url + '/api/ecosystem/health')).status, 200);

    // Disabled remote: both sides skipped cleanly (no errors, structured).
    marina.config.catalog.allowRemote = false;
    const disabled = await postJson(dash.url + '/api/ecosystem/upgrade-all', { refresh: true });
    assert.equal(disabled.status, 200);
    const disabledBody = await disabled.json();
    assert.equal(disabledBody.ok, true, JSON.stringify(disabledBody));
    assert.equal(disabledBody.catalog.enabled, false);
    assert.equal(disabledBody.catalog.skippedReason, 'disabled');
    assert.equal(disabledBody.packs.enabled, false);
    assert.equal(disabledBody.packs.skippedReason, 'disabled');
    assert.equal(disabledBody.totalUpdated, 0);
    assert.deepEqual(disabledBody.errors, []);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
