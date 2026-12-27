'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const catalogRemote = require('../src/catalogRemote');
const ecosystem = require('../src/ecosystem');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
const VALID = {
  id: 'remote-demo', name: 'Remote Demo', type: 'external-npm',
  source: { license: 'MIT', pkg: 'remote-demo-mcp', version: '1.0.0' },
  launch: { command: 'npx', args: ['-y', 'remote-demo-mcp'] },
  env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false,
  notes: 'Remote catalog test manifest', homepage: 'https://example.test/remote-demo', tags: ['remote', 'test'],
};
const INVALID = {
  id: 'invalid-demo', name: 'Invalid Demo', type: 'external-npm',
  source: { license: 'MIT', pkg: 'invalid-demo-mcp' }, launch: { command: 'npx', args: [] },
  risk: 'low', distribution: 'upstream-mit', defaultEnabled: true,
};

function startServer(payloads) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    const payload = typeof payloads === 'function' ? payloads(hits, req) : payloads;
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port + '/catalog.json', hits: () => hits, close: () => new Promise((r) => server.close(r)) })));
}

test('remote catalog: opt-in URL safety, schema validation, cache, explicit local install', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p113a-'));
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  delete process.env.MARINA_ALLOW_REMOTE_CATALOG;
  let srv;
  try {
    const payload = { schema: catalogRemote.CATALOG_SCHEMA, name: 'Test catalog', manifests: [VALID, INVALID] };
    srv = await startServer(payload);
    const config = { catalog: { remoteUrl: srv.url, allowRemote: false, remoteCacheTtlMs: 600000 } };
    await assert.rejects(() => catalogRemote.syncRemoteCatalog({ config, home }), /remote catalog access is disabled/);
    const cfg = { catalog: { remoteUrl: srv.url, allowRemote: true, remoteCacheTtlMs: 600000 } };
    const first = await catalogRemote.syncRemoteCatalog({ config: cfg, home });
    assert.equal(first.ok, false, 'invalid manifest makes overall catalog invalid');
    assert.equal(first.cached, false);
    assert.equal(first.entries.length, 2);
    assert.equal(first.entries.find((e) => e.id === 'remote-demo').valid, true);
    assert.equal(first.entries.find((e) => e.id === 'invalid-demo').valid, false);
    assert.ok(first.entries.find((e) => e.id === 'invalid-demo').errors.some((x) => /defaultEnabled/.test(x)));
    assert.equal(srv.hits(), 1);
    assert.ok(first.cacheFile && fs.existsSync(first.cacheFile));
    const cached = catalogRemote.listRemoteCatalog({ config: cfg, home });
    assert.equal(cached.cached, true);
    assert.equal(cached.entries.length, 2);
    assert.equal(srv.hits(), 1, 'fresh cache does not hit network');
    const forced = await catalogRemote.syncRemoteCatalog({ config: cfg, home, force: true });
    assert.equal(srv.hits(), 2);
    assert.equal(forced.entries.length, 2);

    const installed = catalogRemote.installRemoteManifest('remote-demo', { config: cfg, home });
    assert.equal(installed.ok, true);
    assert.equal(installed.id, 'remote-demo');
    assert.equal(installed.tier, 'community');
    assert.ok(fs.existsSync(installed.path));
    assert.equal(installed.installedFrom, srv.url);
    const local = ecosystem.inspectCatalogEntry('remote-demo', { home });
    assert.equal(local.local, true);
    assert.equal(local.tier, 'community');
    assert.equal(local.valid, true);
    assert.equal(local.manifest.catalog.sourceUrl, srv.url);
    assert.equal(local.manifest.catalog.publisher, 'remote catalog');
    assert.equal(ecosystem.catalogStats({ home }).local, 1);
    await assert.rejects(async () => catalogRemote.installRemoteManifest('invalid-demo', { config: cfg, home }), /invalid/);
    await assert.rejects(async () => catalogRemote.installRemoteManifest('missing', { config: cfg, home }), /not found/);

    assert.throws(() => catalogRemote.normalizeCatalogUrl('http://example.com/catalog.json'), /loopback/);
    assert.throws(() => catalogRemote.normalizeCatalogUrl('https://user:pass@example.com/catalog.json'), /credentials/);
    assert.throws(() => catalogRemote.normalizeCatalogUrl('https://example.com/catalog.json#frag'), /fragment/);
    assert.throws(() => catalogRemote.normalizeCatalogUrl('ftp://example.com/catalog.json'), /http or https/);
    assert.equal(catalogRemote.redactUrl('https://example.com/catalog.json?token=secret'), 'https://example.com/catalog.json?redacted');

    const badSchema = await startServer({ schema: 'marina.catalog/v2', manifests: [VALID] });
    try {
      const bad = await catalogRemote.syncRemoteCatalog({ config: { catalog: { remoteUrl: badSchema.url, allowRemote: true } }, home, force: true });
      assert.equal(bad.ok, false);
      assert.ok(bad.errors.some((e) => /schema/.test(e)));
      assert.equal(ecosystem.catalogStats({ home }).local, 1, 'bad-schema manifest is not installed');
    } finally { await badSchema.close(); }
  } finally {
    if (srv) await srv.close();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(home);
  }
});

test('remote catalog CLI: sync/remote/install-remote explicit opt-in and local persistence', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p113b-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const payload = { schema: catalogRemote.CATALOG_SCHEMA, manifests: [VALID, INVALID] };
  let srv;
  const env = { ...process.env, MARINA_HOME: home };
  delete env.MARINA_ALLOW_REMOTE_CATALOG;
  const run = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: proj, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } reject(new Error('CLI command timed out: ' + args.join(' '))); }, 30000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
  try {
    srv = await startServer(payload);
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify({ version: 1, projectDir: proj, catalog: { remoteUrl: srv.url, allowRemote: false } }, null, 2));
    const denied = await run(['catalog', 'sync', '--json']);
    assert.equal(denied.status, 1);
    assert.match(denied.stderr, /remote catalog access is disabled/);
    const sync = await run(['catalog', 'sync', '--allow-remote', '--json']);
    assert.equal(sync.status, 1, 'invalid manifest returns nonzero');
    const syncBody = JSON.parse(sync.stdout);
    assert.equal(syncBody.entries.length, 2);
    assert.equal(syncBody.entries.find((e) => e.id === 'remote-demo').valid, true);
    const remote = await run(['catalog', 'remote', '--allow-remote', '--json']);
    assert.equal(remote.status, 1);
    const remoteBody = JSON.parse(remote.stdout);
    assert.equal(remoteBody.cached, true);
    const install = await run(['catalog', 'install-remote', 'remote-demo', '--allow-remote']);
    assert.equal(install.status, 0, install.stderr);
    assert.match(install.stdout, /installed remote manifest remote-demo/);
    assert.ok(fs.existsSync(path.join(home, 'catalog', 'manifests', 'remote-demo.json')));
    const list = await run(['catalog', 'list', '--tier', 'community', '--json']);
    assert.equal(list.status, 0, list.stderr);
    assert.ok(JSON.parse(list.stdout).entries.some((e) => e.id === 'remote-demo' && e.local));
    const badInstall = await run(['catalog', 'install-remote', 'invalid-demo', '--allow-remote']);
    assert.equal(badInstall.status, 1);
    assert.match(badInstall.stderr, /invalid/);
  } finally {
    if (srv) await srv.close();
    rmDir(root);
  }
});
