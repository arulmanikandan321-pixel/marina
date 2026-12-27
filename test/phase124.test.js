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
function manifest(id, version, notes) {
  return {
    id, name: 'Remote ' + id, type: 'external-npm',
    source: { license: 'MIT', pkg: id + '-mcp', version },
    launch: { command: 'npx', args: ['-y', id + '-mcp'] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false,
    notes: notes || ('manifest ' + id + ' v' + version), homepage: 'https://example.test/' + id, tags: ['remote', 'test'],
  };
}
function makePack(version) {
  return packs.buildPack({
    id: 'dash-pack', name: 'Dash Pack', version, author: 'Marina Team',
    items: [
      { type: 'skill', id: 'dash-skill', files: [{ path: 'SKILL.md', content: '---\nname: dash-skill\ndescription: Dash skill v' + version + '\n---\n\n# Skill v' + version + '\n' }] },
      { type: 'prompt', id: 'dash_prompt', template: 'Hello {{x}} v' + version, arguments: [{ name: 'x', description: 'X' }] },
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

test('dashboard remote upgrades: catalog + pack outdated APIs, confirmed upgrade endpoints, refresh and disabled guards', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p124.js' }));
  for (const marker of ['ecoPacksOutdatedBadge', 'data-act="eco-catalog-upgrade"', 'data-act="eco-pack-upgrade"', '/api/packs/outdated', '/upgrade', 'Upgrade manifest', 'Upgrade pack']) {
    assert.ok(html.includes(marker), 'missing dashboard remote upgrade wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.equal((html.match(/\$\{/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p124-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv; let dash; let marina;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const signedCatalog = (list) => catalogRemote.signCatalogPayload({ schema: catalogRemote.CATALOG_SCHEMA, manifests: list }, pair.privateKeyPem, { publisher: 'Marina Team' });
    const signedPackIdx = (pack) => packRemote.signPackIndex({ schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: pack.id, name: pack.name, version: pack.version, author: 'Marina Team', url: 'packs/dash-pack.json', sha256: pack.contentHash }] }, pair.privateKeyPem, { publisher: 'Marina Team' });
    const p1 = packs.signPack(makePack('1.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const p2 = packs.signPack(makePack('2.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const state = {
      routes: {
        '/catalog.json': signedCatalog([manifest('dash-upg', '1.0.0')]),
        '/packs.json': signedPackIdx(p1),
        '/packs/dash-pack.json': p1,
      },
    };
    srv = await startServer(() => state);
    const config = {
      version: 1, projectDir: proj, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} },
      catalog: {
        remoteUrl: srv.base + '/catalog.json', packRemoteUrl: srv.base + '/packs.json',
        allowRemote: true, requireRemoteSignature: true, packRequireRemoteSignature: true, remoteCacheTtlMs: 600000,
      },
    };
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(config, null, 2));

    // Seed local manifest + pack v1 from the signed remote catalogs.
    const catSync1 = await catalogRemote.syncRemoteCatalog({ config, home });
    assert.equal(catSync1.ok, true, JSON.stringify(catSync1.errors));
    catalogRemote.installRemoteManifest('dash-upg', { config, home });
    const packSync1 = await packRemote.syncPackIndex({ config, home });
    assert.equal(packSync1.ok, true, JSON.stringify(packSync1.errors));
    await packRemote.installRemotePack('dash-pack', { config, home });
    assert.equal(ecosystem.inspectCatalogEntry('dash-upg', { home }).version, '1.0.0');
    assert.equal(packs.readInstalledPack('dash-pack', { home }).version, '1.0.0');

    marina = new Marina(config, { projectDir: proj, configPath: path.join(proj, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Baseline: both up to date (cache-only endpoints return 200).
    const cat0 = await (await fetch(dash.url + '/api/catalog/outdated')).json();
    assert.equal(cat0.ok, true, JSON.stringify(cat0));
    assert.equal(cat0.outdated.length, 0);
    assert.equal(cat0.manifests.find((x) => x.id === 'dash-upg').status, 'up-to-date');
    const pk0Res = await fetch(dash.url + '/api/packs/outdated');
    assert.equal(pk0Res.status, 200);
    const pk0 = await pk0Res.json();
    assert.equal(pk0.ok, true, JSON.stringify(pk0));
    assert.equal(pk0.outdated.length, 0);
    assert.equal(pk0.packs.find((x) => x.id === 'dash-pack').status, 'up-to-date');

    // Remote moves to v2; sync caches; outdated APIs surface both updates.
    state.routes = {
      '/catalog.json': signedCatalog([manifest('dash-upg', '2.0.0')]),
      '/packs.json': signedPackIdx(p2),
      '/packs/dash-pack.json': p2,
    };
    assert.equal((await catalogRemote.syncRemoteCatalog({ config, home, force: true })).ok, true);
    assert.equal((await packRemote.syncPackIndex({ config, home, force: true })).ok, true);
    const cat1 = await (await fetch(dash.url + '/api/catalog/outdated')).json();
    assert.equal(cat1.outdated.length, 1);
    assert.equal(cat1.manifests.find((x) => x.id === 'dash-upg').latest, '2.0.0');
    const pk1 = await (await fetch(dash.url + '/api/packs/outdated')).json();
    assert.equal(pk1.outdated.length, 1);
    assert.equal(pk1.packs.find((x) => x.id === 'dash-pack').latest, '2.0.0');

    // Upgrade adapter manifest through the dashboard POST API.
    const upCat = await postJson(dash.url + '/api/catalog/dash-upg/upgrade', {});
    assert.equal(upCat.status, 200);
    const upCatBody = await upCat.json();
    assert.equal(upCatBody.ok, true);
    assert.equal(upCatBody.updated, true);
    assert.equal(upCatBody.previousVersion, '1.0.0');
    assert.equal(upCatBody.latest, '2.0.0');

    // Upgrade pack through the dashboard POST API.
    const upPack = await postJson(dash.url + '/api/packs/dash-pack/upgrade', {});
    assert.equal(upPack.status, 200);
    const upPackBody = await upPack.json();
    assert.equal(upPackBody.ok, true);
    assert.equal(upPackBody.updated, true);
    assert.equal(upPackBody.previousVersion, '1.0.0');
    assert.equal(upPackBody.latest, '2.0.0');
    assert.equal(packs.readInstalledPack('dash-pack', { home }).version, '2.0.0');
    const detail = await (await fetch(dash.url + '/api/packs/dash-pack')).json();
    assert.equal(detail.verification.ok, true, JSON.stringify(detail.verification.errors));
    assert.equal(detail.verification.signatureStatus, 'trusted');

    // Both now report up to date.
    const pk2 = await (await fetch(dash.url + '/api/packs/outdated')).json();
    assert.equal(pk2.outdated.length, 0);
    const cat2 = await (await fetch(dash.url + '/api/catalog/outdated')).json();
    assert.equal(cat2.outdated.length, 0);

    // Remote moves to v3 but cache is stale: default upgrade says up-to-date; refresh:true updates.
    const p3 = packs.signPack(makePack('3.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    state.routes = {
      '/catalog.json': signedCatalog([manifest('dash-upg', '3.0.0')]),
      '/packs.json': signedPackIdx(p3),
      '/packs/dash-pack.json': p3,
    };
    const stalePack = await (await postJson(dash.url + '/api/packs/dash-pack/upgrade', {})).json();
    assert.equal(stalePack.updated, false);
    assert.equal(stalePack.reason, 'up-to-date');
    const freshPack = await (await postJson(dash.url + '/api/packs/dash-pack/upgrade', { refresh: true })).json();
    assert.equal(freshPack.ok, true);
    assert.equal(freshPack.updated, true);
    assert.equal(freshPack.latest, '3.0.0');
    assert.equal(packs.readInstalledPack('dash-pack', { home }).version, '3.0.0');

    const staleCat = await (await postJson(dash.url + '/api/catalog/dash-upg/upgrade', {})).json();
    assert.equal(staleCat.updated, false);
    assert.equal(staleCat.reason, 'up-to-date');
    const freshCat = await (await postJson(dash.url + '/api/catalog/dash-upg/upgrade', { refresh: true })).json();
    assert.equal(freshCat.ok, true);
    assert.equal(freshCat.updated, true);
    assert.equal(freshCat.latest, '3.0.0');
    assert.equal(ecosystem.inspectCatalogEntry('dash-upg', { home }).version, '3.0.0');

    // Error handling: invalid ids, unknown ids, malformed JSON.
    assert.equal((await postJson(dash.url + '/api/catalog/Invalid_ID/upgrade', {})).status, 400);
    assert.equal((await postJson(dash.url + '/api/catalog/no-such-xyz/upgrade', {})).status, 400);
    assert.equal((await postJson(dash.url + '/api/packs/Invalid_ID/upgrade', {})).status, 400);
    assert.equal((await postJson(dash.url + '/api/packs/no-such-pack/upgrade', {})).status, 400);
    const badJson = await fetch(dash.url + '/api/packs/dash-pack/upgrade', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);
    // Existing GET detail route is not shadowed by /api/packs/outdated.
    const k = await fetch(dash.url + '/api/packs/outdated');
    assert.equal(k.status, 200);
    assert.equal((await fetch(dash.url + '/api/packs/dash-pack')).status, 200);

    // Disable remote access: upgrade endpoints reject, outdated APIs still return structured 200.
    marina.config.catalog.allowRemote = false;
    const blockedCat = await postJson(dash.url + '/api/catalog/dash-upg/upgrade', {});
    assert.equal(blockedCat.status, 400);
    assert.match((await blockedCat.json()).error, /disabled/);
    const blockedPack = await postJson(dash.url + '/api/packs/dash-pack/upgrade', {});
    assert.equal(blockedPack.status, 400);
    assert.match((await blockedPack.json()).error, /disabled/);
    const catDisabled = await fetch(dash.url + '/api/catalog/outdated');
    assert.equal(catDisabled.status, 200);
    assert.equal((await catDisabled.json()).ok, false);
    const packDisabled = await fetch(dash.url + '/api/packs/outdated');
    assert.equal(packDisabled.status, 200);
    assert.equal((await packDisabled.json()).ok, false);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
