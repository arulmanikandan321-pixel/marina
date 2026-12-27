'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const catalogRemote = require('../src/catalogRemote');
const ecosystem = require('../src/ecosystem');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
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
function catalogPayload(list) { return { schema: catalogRemote.CATALOG_SCHEMA, manifests: list }; }

test('remote adapter catalog outdated/upgrade: version + content-change detection, dry-run, downgrade guard, built-in refusal', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p121a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv;
  try {
    const v1 = manifest('upg-a', '1.0.0');
    const v2 = manifest('upg-a', '1.1.0', 'manifest upg-a v1.1.0 with new notes');
    const state = { routes: { '/catalog.json': catalogPayload([v1]) } };
    srv = await startServer(() => state);
    const config = { catalog: { remoteUrl: srv.base + '/catalog.json', allowRemote: true } };

    await catalogRemote.syncRemoteCatalog({ config, home });
    catalogRemote.installRemoteManifest('upg-a', { config, home });
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).version, '1.0.0');

    const upToDate = catalogRemote.outdatedManifests({ config, home });
    assert.equal(upToDate.ok, true, JSON.stringify(upToDate.errors));
    assert.equal(upToDate.totalLocal, 1);
    assert.equal(upToDate.outdated.length, 0);
    assert.equal(upToDate.manifests[0].status, 'up-to-date');
    assert.equal(upToDate.manifests[0].installed, '1.0.0');
    assert.equal(upToDate.manifests[0].latest, '1.0.0');

    // Newer remote version: cached listing stays stale until refresh.
    state.routes = { '/catalog.json': catalogPayload([v2]) };
    const cached = catalogRemote.outdatedManifests({ config, home });
    assert.equal(cached.outdated.length, 0);
    await catalogRemote.syncRemoteCatalog({ config, home, force: true });
    const stale = catalogRemote.outdatedManifests({ config, home });
    assert.equal(stale.outdated.length, 1);
    assert.equal(stale.manifests[0].status, 'update-available');
    assert.equal(stale.manifests[0].latest, '1.1.0');

    const dry = await catalogRemote.upgradeRemoteManifest('upg-a', { config, home, dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.updated, false);
    assert.equal(dry.wouldUpdate, true);
    assert.equal(dry.previousVersion, '1.0.0');
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).version, '1.0.0', 'dry-run writes nothing');

    const upgraded = await catalogRemote.upgradeRemoteManifest('upg-a', { config, home });
    assert.equal(upgraded.ok, true);
    assert.equal(upgraded.updated, true);
    assert.equal(upgraded.previousVersion, '1.0.0');
    assert.equal(upgraded.latest, '1.1.0');
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).version, '1.1.0');
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).manifest.notes, v2.notes);

    const again = await catalogRemote.upgradeRemoteManifest('upg-a', { config, home });
    assert.equal(again.updated, false);
    assert.equal(again.reason, 'up-to-date');

    // Same version but changed content counts as an update.
    const v2Changed = manifest('upg-a', '1.1.0', 'notes changed without a version bump');
    state.routes = { '/catalog.json': catalogPayload([v2Changed]) };
    await catalogRemote.syncRemoteCatalog({ config, home, force: true });
    const changed = catalogRemote.outdatedManifests({ config, home });
    assert.equal(changed.outdated.length, 1);
    assert.equal(changed.manifests[0].status, 'update-available');
    assert.equal(changed.manifests[0].contentChanged, true);
    const applied = await catalogRemote.upgradeRemoteManifest('upg-a', { config, home });
    assert.equal(applied.updated, true);
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).manifest.notes, v2Changed.notes);

    // Older remote version does not downgrade unless forced.
    state.routes = { '/catalog.json': catalogPayload([v1]) };
    await catalogRemote.syncRemoteCatalog({ config, home, force: true });
    const older = await catalogRemote.upgradeRemoteManifest('upg-a', { config, home });
    assert.equal(older.updated, false);
    assert.equal(older.reason, 'installed-version-newer');
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).version, '1.1.0');
    const forced = await catalogRemote.upgradeRemoteManifest('upg-a', { config, home, force: true });
    assert.equal(forced.updated, true);
    assert.equal(forced.previousVersion, '1.1.0');
    assert.equal(forced.latest, '1.0.0');
    assert.equal(ecosystem.inspectCatalogEntry('upg-a', { home }).version, '1.0.0');

    // Local manifest absent from remote catalog is reported, not upgraded.
    ecosystem.addLocalManifest(manifest('orphan-a', '0.1.0'), { home, tier: 'local' });
    const withOrphan = catalogRemote.outdatedManifests({ config, home });
    assert.equal(withOrphan.manifests.find((m) => m.id === 'orphan-a').status, 'not-in-catalog');
    await assert.rejects(() => catalogRemote.upgradeRemoteManifest('missing-a', { config, home }), /not found in catalog/);

    // Built-in adapters cannot be "upgraded" (they are not local manifests).
    state.routes = { '/catalog.json': catalogPayload([manifest('lsp', '9.9.9')]) };
    await assert.rejects(() => catalogRemote.upgradeRemoteManifest('lsp', { config, home, refresh: true }), /not a local catalog manifest/);
  } finally {
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('CLI catalog outdated/upgrade + dashboard outdated API and badge wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p121.js' }));
  assert.ok(html.includes('id="ecoOutdatedBadge"'), 'dashboard outdated badge present');
  assert.ok(html.includes('/api/catalog/outdated'), 'dashboard calls outdated API');
  assert.equal((html.match(/`/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p121b-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  delete env.MARINA_ALLOW_REMOTE_CATALOG;
  const run = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: proj, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } reject(new Error('CLI timed out: ' + args.join(' '))); }, 30000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
  const v1 = manifest('cli-upg', '1.0.0');
  const v2 = manifest('cli-upg', '2.0.0', 'manifest cli-upg v2.0.0');
  const state = { routes: { '/catalog.json': catalogPayload([v1]) } };
  let srv; let dash; let marina;
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    srv = await startServer(() => state);
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify({
      version: 1, projectDir: proj,
      catalog: { remoteUrl: srv.base + '/catalog.json', allowRemote: false },
    }, null, 2));

    const sync = await run(['catalog', 'sync', '--allow-remote', '--json']);
    assert.equal(sync.status, 0, sync.stderr + sync.stdout);
    const install = await run(['catalog', 'install-remote', 'cli-upg', '--allow-remote']);
    assert.equal(install.status, 0, install.stderr + install.stdout);

    const out0 = await run(['catalog', 'outdated', '--allow-remote', '--json']);
    assert.equal(out0.status, 0, out0.stderr + out0.stdout);
    const oj0 = JSON.parse(out0.stdout);
    assert.equal(oj0.outdated.length, 0);
    assert.equal(oj0.manifests[0].status, 'up-to-date');

    // Dashboard outdated API is cache-only and reflects the same state.
    const cfgObj = JSON.parse(fs.readFileSync(path.join(proj, 'marina.config.json'), 'utf8'));
    cfgObj.catalog.allowRemote = true;
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(cfgObj, null, 2));
    marina = new Marina(cfgObj, { projectDir: proj, configPath: path.join(proj, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const apiOut = await (await fetch(dash.url + '/api/catalog/outdated')).json();
    assert.equal(apiOut.ok, true, JSON.stringify(apiOut));
    assert.equal(apiOut.manifests.find((x) => x.id === 'cli-upg').status, 'up-to-date');
    // Unknown id still routes to :id handler (404), not the outdated route.
    const notFound = await fetch(dash.url + '/api/catalog/no-such-adapter-xyz');
    assert.equal(notFound.status, 404);
    await dash.close(); dash = null;

    state.routes = { '/catalog.json': catalogPayload([v2]) };
    const out1 = await run(['catalog', 'outdated', '--allow-remote', '--refresh', '--json']);
    assert.equal(out1.status, 0, out1.stderr + out1.stdout);
    const oj1 = JSON.parse(out1.stdout);
    assert.equal(oj1.outdated.length, 1);
    assert.equal(oj1.manifests[0].latest, '2.0.0');

    const dry = await run(['catalog', 'upgrade', 'cli-upg', '--allow-remote', '--refresh', '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr + dry.stdout);
    assert.match(dry.stdout, /would upgrade manifest cli-upg from 1\.0\.0 to 2\.0\.0/);

    const up = await run(['catalog', 'upgrade', 'cli-upg', '--allow-remote', '--refresh', '--json']);
    assert.equal(up.status, 0, up.stderr + up.stdout);
    const uj = JSON.parse(up.stdout);
    assert.equal(uj.updated, true);
    assert.equal(uj.previousVersion, '1.0.0');
    assert.equal(uj.latest, '2.0.0');
    assert.equal(ecosystem.inspectCatalogEntry('cli-upg', { home }).version, '2.0.0');

    const noop = await run(['catalog', 'upgrade', 'cli-upg', '--allow-remote', '--refresh']);
    assert.equal(noop.status, 0, noop.stderr + noop.stdout);
    assert.match(noop.stdout, /up-to-date/);
  } finally {
    if (dash) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (srv) await srv.close();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});
