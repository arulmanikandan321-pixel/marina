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
    id: 'browse-pack', name: 'Browse Pack', version, author: 'Marina Team',
    items: [
      { type: 'skill', id: 'browse-skill', files: [{ path: 'SKILL.md', content: '---\nname: browse-skill\ndescription: Browse skill v' + version + '\n---\n\n# Skill v' + version + '\n' }] },
      { type: 'prompt', id: 'browse_prompt', template: 'Browse {{x}} v' + version, arguments: [{ name: 'x', description: 'X' }] },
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

test('dashboard remote browse + install: catalog/remote and packs/remote cache APIs, install-remote endpoints, disabled guards', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p125.js' }));
  for (const marker of ['ecoRemotePacksTable', 'ecoRemotePacksNote', 'data-act="eco-catalog-install"', 'data-act="eco-remote-pack-install"', '/api/catalog/remote', '/api/packs/remote', '/install-remote', 'Install manifest', 'Install pack']) {
    assert.ok(html.includes(marker), 'missing dashboard remote browse wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.equal((html.match(/\$\{/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p125-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv; let dash; let marina;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const pack = packs.signPack(makePack('1.5.0'), pair.privateKeyPem, { publisher: 'Marina Team' });
    const state = {
      routes: {
        '/catalog.json': catalogRemote.signCatalogPayload({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('browse-a', '1.2.0'), manifest('browse-b', '0.9.0')] }, pair.privateKeyPem, { publisher: 'Marina Team' }),
        '/packs.json': packRemote.signPackIndex({ schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: pack.id, name: pack.name, version: pack.version, author: 'Marina Team', url: 'packs/browse-pack.json', sha256: pack.contentHash }] }, pair.privateKeyPem, { publisher: 'Marina Team' }),
        '/packs/browse-pack.json': pack,
      },
    };
    srv = await startServer(() => state);
    const config = {
      version: 1, projectDir: proj, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} },
      catalog: { remoteUrl: srv.base + '/catalog.json', packRemoteUrl: srv.base + '/packs.json', allowRemote: true, requireRemoteSignature: true, packRequireRemoteSignature: true },
    };
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(config, null, 2));

    // Sync caches only; nothing installed yet.
    assert.equal((await catalogRemote.syncRemoteCatalog({ config, home })).ok, true);
    assert.equal((await packRemote.syncPackIndex({ config, home })).ok, true);
    assert.equal(ecosystem.catalogStats({ home }).local, 0);
    assert.equal(packs.listInstalledPacks({ home }).length, 0);

    marina = new Marina(config, { projectDir: proj, configPath: path.join(proj, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Catalog remote browse (cache-only, summaries).
    const rcRes = await fetch(dash.url + '/api/catalog/remote');
    assert.equal(rcRes.status, 200);
    const rc = await rcRes.json();
    assert.equal(rc.ok, true, JSON.stringify(rc));
    assert.equal(rc.cached, true);
    assert.equal(rc.entries.length, 2);
    const browseA = rc.entries.find((e) => e.id === 'browse-a');
    assert.ok(browseA);
    assert.equal(browseA.name, 'Remote browse-a');
    assert.equal(browseA.version, '1.2.0');
    assert.equal(browseA.pkg, 'browse-a-mcp');
    assert.equal(browseA.valid, true);
    assert.equal(browseA.accepted, true);
    assert.equal(browseA.tier, 'community');
    assert.ok(!('manifest' in browseA), 'browse payload must not leak full manifests');

    // Pack remote browse.
    const rpRes = await fetch(dash.url + '/api/packs/remote');
    assert.equal(rpRes.status, 200);
    const rp = await rpRes.json();
    assert.equal(rp.ok, true, JSON.stringify(rp));
    assert.equal(rp.entries.length, 1);
    assert.equal(rp.entries[0].id, 'browse-pack');
    assert.equal(rp.entries[0].version, '1.5.0');
    assert.equal(rp.entries[0].author, 'Marina Team');
    assert.equal(rp.entries[0].valid, true);
    assert.equal(rp.entries[0].accepted, true);

    // Install the adapter manifest through the dashboard endpoint.
    const instCat = await postJson(dash.url + '/api/catalog/browse-a/install-remote', {});
    assert.equal(instCat.status, 200);
    const instCatBody = await instCat.json();
    assert.equal(instCatBody.ok, true);
    assert.equal(instCatBody.id, 'browse-a');
    assert.equal(instCatBody.tier, 'community');
    const localCat = await (await fetch(dash.url + '/api/catalog/browse-a')).json();
    assert.equal(localCat.id, 'browse-a');
    assert.equal(localCat.local, true);
    assert.equal(localCat.signed, false, 'manifest itself is unsigned (envelope was signed)');
    // Second install without force is rejected.
    const again = await postJson(dash.url + '/api/catalog/browse-a/install-remote', {});
    assert.equal(again.status, 400);

    // Install the pack through the dashboard endpoint.
    const instPack = await postJson(dash.url + '/api/packs/browse-pack/install-remote', {});
    assert.equal(instPack.status, 200, await instPack.clone().text().catch(() => ''));
    const instPackBody = await instPack.json();
    assert.equal(instPackBody.ok, true);
    assert.equal(instPackBody.id, 'browse-pack');
    assert.equal(instPackBody.installed, true);
    assert.deepEqual(instPackBody.items.skills, ['browse-skill']);
    assert.equal(packs.readInstalledPack('browse-pack', { home }).version, '1.5.0');
    const detail = await (await fetch(dash.url + '/api/packs/browse-pack')).json();
    assert.equal(detail.verification.ok, true, JSON.stringify(detail.verification.errors));
    assert.equal(detail.verification.signatureStatus, 'trusted');
    // Second pack install without force is rejected.
    const againPack = await postJson(dash.url + '/api/packs/browse-pack/install-remote', {});
    assert.equal(againPack.status, 400);

    // Error handling: invalid ids, unknown ids, malformed JSON.
    assert.equal((await postJson(dash.url + '/api/catalog/Bad_ID/install-remote', {})).status, 400);
    assert.equal((await postJson(dash.url + '/api/catalog/no-such-xyz/install-remote', {})).status, 400);
    assert.equal((await postJson(dash.url + '/api/packs/Bad_ID/install-remote', {})).status, 400);
    assert.equal((await postJson(dash.url + '/api/packs/no-such-pack/install-remote', {})).status, 400);
    const badJson = await fetch(dash.url + '/api/catalog/browse-b/install-remote', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badJson.status, 400);

    // Existing routes are not shadowed.
    assert.equal((await fetch(dash.url + '/api/catalog/browse-a')).status, 200);
    assert.equal((await fetch(dash.url + '/api/catalog/outdated')).status, 200);
    assert.equal((await fetch(dash.url + '/api/packs/outdated')).status, 200);
    assert.equal((await fetch(dash.url + '/api/packs/browse-pack')).status, 200);

    // Disable remote access: browse endpoints return structured 200; installs reject.
    marina.config.catalog.allowRemote = false;
    const rcOff = await fetch(dash.url + '/api/catalog/remote');
    assert.equal(rcOff.status, 200);
    const rcOffBody = await rcOff.json();
    assert.equal(rcOffBody.ok, false);
    assert.match(rcOffBody.error, /disabled/);
    assert.deepEqual(rcOffBody.entries, []);
    const rpOff = await fetch(dash.url + '/api/packs/remote');
    assert.equal(rpOff.status, 200);
    const rpOffBody = await rpOff.json();
    assert.equal(rpOffBody.ok, false);
    assert.match(rpOffBody.error, /disabled/);
    const blockedCat = await postJson(dash.url + '/api/catalog/browse-b/install-remote', {});
    assert.equal(blockedCat.status, 400);
    assert.match((await blockedCat.json()).error, /disabled/);
    const blockedPack = await postJson(dash.url + '/api/packs/browse-pack/install-remote', {});
    assert.equal(blockedPack.status, 400);
    assert.match((await blockedPack.json()).error, /disabled/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
