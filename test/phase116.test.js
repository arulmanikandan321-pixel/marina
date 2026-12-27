'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const catalogRemote = require('../src/catalogRemote');
const signing = require('../src/signing');
const ecosystem = require('../src/ecosystem');
const { validateConfig } = require('../src/config');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function manifest(id, pkg) {
  return {
    id, name: 'Remote ' + id, type: 'external-npm',
    source: { license: 'MIT', pkg: pkg || id + '-mcp', version: '1.0.0' },
    launch: { command: 'npx', args: ['-y', pkg || id + '-mcp'] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false,
    notes: 'phase116 manifest ' + id, homepage: 'https://example.test/' + id, tags: ['remote', 'test'],
  };
}
function startServer(payloadOrFn) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    const payload = typeof payloadOrFn === 'function' ? payloadOrFn(hits, req) : payloadOrFn;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, url: 'http://127.0.0.1:' + server.address().port + '/catalog.json', hits: () => hits,
    close: () => new Promise((r) => server.close(r)),
  })));
}

test('signed remote catalog envelope + hash pin + required signature + cache revalidation', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p116a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const unsigned = { schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('signed-a')] };
    const signed = catalogRemote.signCatalogPayload(unsigned, pair.privateKeyPem, { publisher: 'Marina Team' });
    srv = await startServer(signed);
    const cfg = { catalog: { remoteUrl: srv.url, allowRemote: true } };

    const sync = await catalogRemote.syncRemoteCatalog({ config: cfg, home });
    assert.equal(sync.ok, true, JSON.stringify(sync.errors));
    assert.equal(sync.envelopeSignature.status, 'trusted');
    assert.equal(sync.envelopeSignature.trusted, true);
    assert.equal(sync.contentHash, catalogRemote.payloadContentHash(signed));
    assert.equal(sync.entries[0].valid, true);
    assert.equal(sync.entries[0].accepted, true);
    assert.equal(srv.hits(), 1);

    // Cached listing re-verifies the envelope without hitting the network.
    const cached = catalogRemote.listRemoteCatalog({ config: cfg, home });
    assert.equal(cached.ok, true);
    assert.equal(cached.envelopeSignature.status, 'trusted');
    assert.equal(srv.hits(), 1, 'cache listing must not fetch');

    // Correct hash pin passes; wrong pin and required-signature-on-unsigned fail.
    const pinned = await catalogRemote.syncRemoteCatalog({ config: cfg, home, force: true, sha256: sync.contentHash });
    assert.equal(pinned.ok, true);
    assert.equal(srv.hits(), 2);
    const wrong = await catalogRemote.syncRemoteCatalog({ config: cfg, home, force: true, sha256: '0'.repeat(64) });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.entries[0].accepted, false);
    assert.ok(wrong.errors.some((e) => /content hash mismatch/.test(e)));
    assert.equal(srv.hits(), 3);

    // Trusted signed manifest installs as community (manifest itself is unsigned).
    const installed = catalogRemote.installRemoteManifest('signed-a', { config: cfg, home });
    assert.equal(installed.ok, true);
    assert.equal(installed.trusted, false);
    assert.equal(installed.tier, 'community');
    assert.equal(ecosystem.inspectCatalogEntry('signed-a', { home }).valid, true);
  } finally {
    if (srv) await srv.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('remote catalog policy: unsigned rejected when required, tampered envelope rejected, hash mismatch not cached', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p116b-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let srv; let srv2;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const unsigned = { schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('unsigned-a')] };
    srv = await startServer(unsigned);
    const cfgUnsigned = { catalog: { remoteUrl: srv.url, allowRemote: true } };
    const reqSync = await catalogRemote.syncRemoteCatalog({ config: cfgUnsigned, home, requireSignature: true, force: true });
    assert.equal(reqSync.ok, false);
    assert.equal(reqSync.envelopeSignature.status, 'unsigned');
    assert.equal(reqSync.entries[0].valid, true, 'manifest itself is structurally valid');
    assert.equal(reqSync.entries[0].accepted, false);
    assert.ok(reqSync.errors.some((e) => /requires a trusted publisher signature/.test(e)));
    assert.throws(() => catalogRemote.installRemoteManifest('unsigned-a', { config: cfgUnsigned, home, requireSignature: true }), /envelope|signature/);

    const signed = catalogRemote.signCatalogPayload({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('tamper-a')] }, pair.privateKeyPem);
    const tampered = JSON.parse(JSON.stringify(signed));
    tampered.manifests[0].notes = 'tampered after signing';
    srv2 = await startServer(tampered);
    const cfgTampered = { catalog: { remoteUrl: srv2.url, allowRemote: true } };
    const tamperedSync = await catalogRemote.syncRemoteCatalog({ config: cfgTampered, home, requireSignature: true });
    assert.equal(tamperedSync.ok, false);
    assert.equal(tamperedSync.envelopeSignature.status, 'invalid');
    assert.equal(tamperedSync.entries[0].accepted, false);
    assert.throws(() => catalogRemote.installRemoteManifest('tamper-a', { config: cfgTampered, home, requireSignature: true }), /envelope|signature|invalid/);
    assert.equal(ecosystem.catalogStats({ home }).local, 0, 'nothing from rejected envelopes is installed');
  } finally {
    if (srv) await srv.close();
    if (srv2) await srv2.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('multi-source remote catalog: priority dedupe, per-source metadata, first-source-wins install', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p116c-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let a; let b;
  try {
    a = await startServer({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('shared-a', 'first-a-mcp'), manifest('only-a')] });
    b = await startServer({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('shared-a', 'second-a-mcp'), manifest('only-b')] });
    const config = { catalog: { allowRemote: true, sources: [{ url: a.url, name: 'first' }, { url: b.url, name: 'second' }] } };
    assert.deepEqual(catalogRemote.resolveRemoteUrls(config).map((s) => s.name), ['first', 'second']);
    const sync = await catalogRemote.syncRemoteCatalog({ config, home });
    assert.equal(sync.ok, false, 'duplicate across sources makes aggregate invalid');
    assert.equal(sync.sourceCount, 2);
    assert.deepEqual(sync.sources.map((s) => s.name), ['first', 'second']);
    assert.equal(sync.entries.length, 4);
    const shared = sync.entries.filter((e) => e.id === 'shared-a');
    assert.equal(shared[0].valid, true);
    assert.equal(shared[0].summary.pkg, 'first-a-mcp');
    assert.equal(shared[0].sourceName, 'first');
    assert.equal(shared[1].valid, false);
    assert.match(shared[1].errors.join(' '), /duplicate manifest id from source second/);
    assert.ok(sync.entries.some((e) => e.id === 'only-b' && e.sourceName === 'second' && e.valid));

    const installed = catalogRemote.installRemoteManifest('shared-a', { config, home });
    assert.equal(installed.ok, true);
    assert.equal(installed.remoteSourceName, 'first');
    const local = ecosystem.inspectCatalogEntry('shared-a', { home });
    assert.equal(local.pkg, 'first-a-mcp');
    assert.equal(local.valid, true);

    // Cached multi-source listing does not refetch.
    const hitsBefore = a.hits() + b.hits();
    const listed = catalogRemote.listRemoteCatalog({ config, home });
    assert.equal(a.hits() + b.hits(), hitsBefore);
    assert.ok(listed.entries.some((e) => e.id === 'only-b'));
  } finally {
    if (a) await a.close();
    if (b) await b.close();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('catalog config validation for sources, hash pin and required signature', () => {
  assert.equal(validateConfig({ catalog: { remoteUrl: 'https://example.test/c.json', allowRemote: true, remoteSha256: 'a'.repeat(64), requireRemoteSignature: true, sources: [{ url: 'https://a.test/c.json', name: 'A', sha256: 'b'.repeat(64), requireSignature: true }, 'https://b.test/c.json'] } }).ok, true);
  assert.equal(validateConfig({ catalog: { remoteSha256: 'xyz' } }).ok, false);
  assert.equal(validateConfig({ catalog: { requireRemoteSignature: 'yes' } }).ok, false);
  assert.equal(validateConfig({ catalog: { sources: [{ sha256: 'nope' }] } }).ok, false);
  assert.equal(validateConfig({ catalog: { sources: 'https://a.test/c.json' } }).ok, false);
  assert.equal(validateConfig({ catalog: { sources: [42] } }).ok, false);
});

test('remote catalog CLI: sources listing + sha/require-signature enforcement', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p116d-'));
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
  let srv;
  try {
    srv = await startServer({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('cli-a')] });
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify({
      version: 1, projectDir: proj,
      catalog: { allowRemote: false, sources: [{ url: srv.url, name: 'primary' }] },
    }, null, 2));
    const sources = await run(['catalog', 'sources', '--json']);
    assert.equal(sources.status, 0, sources.stderr);
    const sj = JSON.parse(sources.stdout);
    assert.equal(sj.sources.length, 1);
    assert.equal(sj.sources[0].name, 'primary');
    assert.match(sj.sources[0].url, /catalog\.json$/);

    const wrongHash = await run(['catalog', 'sync', '--allow-remote', '--sha256', '0'.repeat(64)]);
    assert.equal(wrongHash.status, 1);
    assert.match(wrongHash.stdout + wrongHash.stderr, /content hash mismatch/);

    const unsigned = await run(['catalog', 'sync', '--allow-remote', '--require-signature']);
    assert.equal(unsigned.status, 1);
    assert.match(unsigned.stdout + unsigned.stderr, /requires a trusted publisher signature/);

    const goodHash = catalogRemote.payloadContentHash({ schema: catalogRemote.CATALOG_SCHEMA, manifests: [manifest('cli-a')] });
    const good = await run(['catalog', 'sync', '--allow-remote', '--sha256', goodHash]);
    assert.equal(good.status, 0, good.stderr + good.stdout);
    assert.match(good.stdout, /valid/);
    const install = await run(['catalog', 'install-remote', 'cli-a', '--allow-remote', '--sha256', goodHash]);
    assert.equal(install.status, 0, install.stderr + install.stdout);
    assert.ok(fs.existsSync(path.join(home, 'catalog', 'manifests', 'cli-a.json')));
  } finally {
    if (srv) await srv.close();
    rmDir(root);
  }
});

test('portable bundles carry scrubbed multi-source catalog settings', () => {
  const bundles = require('../src/bundles');
  const source = {
    version: 1, projectDir: '/tmp/proj', mode: 'editing',
    adapters: { filesystem: { enabled: true, roots: ['/tmp/proj'] } },
    catalog: {
      remoteUrl: 'https://user:pass@catalog.example.test/main.json?token=secret',
      allowRemote: true, remoteCacheTtlMs: 300000, remoteSha256: 'a'.repeat(64), requireRemoteSignature: true,
      sources: [
        { url: 'https://user:pass@one.example.test/c.json?token=x', name: 'one', sha256: 'b'.repeat(64), requireSignature: true },
        'https://two.example.test/c.json',
      ],
      secretJunk: 'must-not-export',
    },
  };
  const bundle = bundles.buildBundle({ config: source, name: 'Catalog Profile' });
  const raw = JSON.stringify(bundle);
  assert.ok(!raw.includes('pass'));
  assert.ok(!raw.includes('token=secret'));
  assert.ok(!raw.includes('secretJunk'));
  assert.equal(bundle.profile.catalog.remoteUrl, 'https://catalog.example.test/main.json');
  assert.equal(bundle.profile.catalog.sources[0].url, 'https://one.example.test/c.json');
  assert.equal(bundle.profile.catalog.sources[0].requireSignature, true);
  assert.equal(bundle.profile.catalog.requireRemoteSignature, true);
  assert.equal(bundle.profile.catalog.remoteSha256, 'a'.repeat(64));
  const insp = bundles.inspectBundle(bundle);
  assert.equal(insp.ok, true);
  assert.equal(insp.profileSummary.catalog.sources, 2);
  assert.equal(insp.profileSummary.catalog.requireRemoteSignature, true);
  const merged = bundles.mergeProfileIntoConfig({ version: 1, projectDir: '/tmp/target', catalog: { remoteCacheTtlMs: 600000 } }, bundle, { projectDir: '/tmp/target' });
  assert.equal(merged.config.catalog.requireRemoteSignature, true);
  assert.equal(merged.config.catalog.remoteCacheTtlMs, 300000);
  assert.equal(merged.config.catalog.sources.length, 2);
  assert.ok(merged.changes.topLevel.includes('catalog'));
});
