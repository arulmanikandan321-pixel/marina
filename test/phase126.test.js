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
function makePack(version) {
  return packs.buildPack({
    id: 'sync-pack', name: 'Sync Pack', version, author: 'Marina Team',
    items: [
      { type: 'skill', id: 'sync-skill', files: [{ path: 'SKILL.md', content: '---\nname: sync-skill\ndescription: Sync skill v' + version + '\n---\n\n# Skill v' + version + '\n' }] },
      { type: 'prompt', id: 'sync_prompt', template: 'Sync {{x}} v' + version, arguments: [{ name: 'x', description: 'X' }] },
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

test('dashboard remote sync endpoints: force fetch ignores fresh cache, no auto-install, envelope failures structured, disabled guarded', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p126.js' }));
  for (const marker of ['ecoRemoteSyncBtn', '/api/catalog/sync', '/api/packs/sync', 'Sync remote', 'Syncing...', 'Remote sync complete']) {
    assert.ok(html.includes(marker), 'missing dashboard remote sync wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.equal((html.match(/\$\{/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p126-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv; let dash; let marina;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const p1 = packs.signPack(makePack('1.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const p2 = packs.signPack(makePack('2.0.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const cat = (v) => catalogRemote.signCatalogPayload({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('sync-a', v)] }, pair.privateKeyPem, { publisher: 'Marina Team' });
    const idx = (p) => packRemote.signPackIndex({ schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: p.id, name: p.name, version: p.version, author: 'Marina Team', url: 'packs/sync-pack.json', sha256: p.contentHash }] }, pair.privateKeyPem, { publisher: 'Marina Team' });
    const state = { routes: { '/catalog.json': cat('1.0.0'), '/packs.json': idx(p1), '/packs/sync-pack.json': p1 } };
    srv = await startServer(() => state);
    const config = {
      version: 1, projectDir: proj, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} },
      catalog: { remoteUrl: srv.base + '/catalog.json', packRemoteUrl: srv.base + '/packs.json', allowRemote: true, requireRemoteSignature: true, packRequireRemoteSignature: true, remoteCacheTtlMs: 600000 },
    };
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(config, null, 2));

    marina = new Marina(config, { projectDir: proj, configPath: path.join(proj, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Before any sync: browse endpoints report structured not-ok (cache missing), never throw.
    const preCat = await (await fetch(dash.url + '/api/catalog/remote')).json();
    assert.equal(preCat.ok, false);
    assert.deepEqual(preCat.entries, []);
    const prePack = await (await fetch(dash.url + '/api/packs/remote')).json();
    assert.equal(prePack.ok, false);
    assert.deepEqual(prePack.entries, []);

    // Sync both catalogs through the dashboard endpoints (force default = true).
    const syncCat = await postJson(dash.url + '/api/catalog/sync', {});
    assert.equal(syncCat.status, 200);
    const sc = await syncCat.json();
    assert.equal(sc.ok, true, JSON.stringify(sc));
    assert.equal(sc.cached, false);
    assert.equal(sc.sourceCount, 1);
    assert.equal(sc.envelopeSignature.status, 'trusted');
    assert.equal(sc.entries.length, 1);
    assert.equal(sc.entries[0].id, 'sync-a');
    assert.equal(sc.entries[0].version, '1.0.0');
    assert.ok(!('manifest' in sc.entries[0]), 'sync response must not leak full manifests');

    const syncPack = await postJson(dash.url + '/api/packs/sync', {});
    assert.equal(syncPack.status, 200);
    const sp = await syncPack.json();
    assert.equal(sp.ok, true, JSON.stringify(sp));
    assert.equal(sp.cached, false);
    assert.equal(sp.envelopeSignature.status, 'trusted');
    assert.equal(sp.entries.length, 1);
    assert.equal(sp.entries[0].id, 'sync-pack');
    assert.equal(sp.entries[0].version, '1.0.0');

    // Browse now works; nothing was auto-installed.
    const browseCat = await (await fetch(dash.url + '/api/catalog/remote')).json();
    assert.equal(browseCat.ok, true, JSON.stringify(browseCat.errors));
    assert.equal(browseCat.entries[0].id, 'sync-a');
    const browsePack = await (await fetch(dash.url + '/api/packs/remote')).json();
    assert.equal(browsePack.ok, true);
    assert.equal(browsePack.entries[0].id, 'sync-pack');
    assert.equal(ecosystem.catalogStats({ home }).local, 0, 'sync must not install manifests');
    assert.equal(packs.listInstalledPacks({ home }).length, 0, 'sync must not install packs');

    // Remote moves to v2 while the cache TTL is still fresh: sync force-refetches.
    state.routes = { '/catalog.json': cat('2.0.0'), '/packs.json': idx(p2), '/packs/sync-pack.json': p2 };
    const sc2 = await (await postJson(dash.url + '/api/catalog/sync', {})).json();
    assert.equal(sc2.ok, true, JSON.stringify(sc2));
    assert.equal(sc2.entries[0].version, '2.0.0');
    const sp2 = await (await postJson(dash.url + '/api/packs/sync', {})).json();
    assert.equal(sp2.ok, true, JSON.stringify(sp2));
    assert.equal(sp2.entries[0].version, '2.0.0');
    const listedCat = await (await fetch(dash.url + '/api/catalog/remote')).json();
    assert.equal(listedCat.entries[0].version, '2.0.0');
    const listedPack = await (await fetch(dash.url + '/api/packs/remote')).json();
    assert.equal(listedPack.entries[0].version, '2.0.0');

    // Malformed body rejected.
    const badCat = await fetch(dash.url + '/api/catalog/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badCat.status, 400);
    const badPack = await fetch(dash.url + '/api/packs/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badPack.status, 400);

    // Tampered envelopes: sync returns structured ok:false with invalid envelope status.
    const tamperedCat = JSON.parse(JSON.stringify(cat('2.0.0')));
    tamperedCat.manifests[0].notes = 'tampered after signing';
    const tamperedIdx = JSON.parse(JSON.stringify(idx(p2)));
    tamperedIdx.packs[0].version = '9.9.9';
    state.routes = { '/catalog.json': tamperedCat, '/packs.json': tamperedIdx, '/packs/sync-pack.json': p2 };
    const badSigCat = await (await postJson(dash.url + '/api/catalog/sync', {})).json();
    assert.equal(badSigCat.ok, false);
    assert.equal(badSigCat.envelopeSignature.status, 'invalid');
    assert.ok(badSigCat.entries.every((e) => e.accepted === false));
    const badSigPack = await (await postJson(dash.url + '/api/packs/sync', {})).json();
    assert.equal(badSigPack.ok, false);
    assert.equal(badSigPack.envelopeSignature.status, 'invalid');
    assert.ok(badSigPack.entries.every((e) => e.accepted === false));

    // Disabled remote access: sync endpoints return structured 200 ok:false (no throw).
    marina.config.catalog.allowRemote = false;
    const offCat = await postJson(dash.url + '/api/catalog/sync', {});
    assert.equal(offCat.status, 200);
    const offCatBody = await offCat.json();
    assert.equal(offCatBody.ok, false);
    assert.match(offCatBody.error, /disabled/);
    const offPack = await postJson(dash.url + '/api/packs/sync', {});
    assert.equal(offPack.status, 200);
    const offPackBody = await offPack.json();
    assert.equal(offPackBody.ok, false);
    assert.match(offPackBody.error, /disabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
