'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const sdk = require('../src/pluginSdk');
const signing = require('../src/signing');
const ecosystem = require('../src/ecosystem');
const catalogRemote = require('../src/catalogRemote');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function baseManifest(id) {
  return sdk.scaffoldManifest({ id, name: 'Signed ' + id, type: 'external-npm', pkg: id + '-mcp', version: '1.0.0', env: ['SIGNED_TOKEN?'], homepage: 'https://example.test/' + id, tags: ['signed', 'test'], author: 'Publisher' });
}
function withHome(home, fn) {
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const cleanup = () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
  let result;
  try { result = fn(); } catch (e) { cleanup(); throw e; }
  if (result && typeof result.then === 'function') return result.finally(cleanup);
  cleanup();
  return result;
}

test('Ed25519 manifest signing: keygen, trust store, verify statuses, trusted catalog tier, invalid/tampered rejection', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p114a-'));
  await withHome(home, async () => {
    const pair = signing.generateKeyPair({ name: 'Test Publisher' });
    assert.match(pair.keyId, /^ed25519:[a-f0-9]{32}$/);
    assert.match(pair.publicKeyPem, /BEGIN PUBLIC KEY/);
    assert.match(pair.privateKeyPem, /BEGIN PRIVATE KEY/);
    assert.equal(signing.publicKeyId(pair.publicKeyPem), pair.keyId);
    assert.throws(() => signing.loadPublicKey('not a key'), /invalid public key/);

    const manifest = baseManifest('signed-demo');
    assert.equal(signing.verifyManifestSignatures(manifest, { home }).status, 'unsigned');
    const signed = signing.signManifest(manifest, pair.privateKeyPem, { publisher: 'Test Publisher' });
    assert.equal(signed.signatures.length, 1);
    assert.equal(signed.signatures[0].algorithm, 'ed25519');
    assert.equal(signed.signatures[0].keyId, pair.keyId);
    assert.equal(sdk.validateManifest(signed).ok, true);
    assert.equal(sdk.validateManifest({ ...signed, signatures: [{ algorithm: 'rsa', keyId: 'bad', value: '!!' }] }).ok, false);
    assert.equal(signing.verifyManifestSignatures(signed, { home }).status, 'untrusted');
    assert.equal(signing.verifyManifestSignatures(signed, { home }).trusted, false);
    assert.equal(signing.verifyManifestSignatures(signed, { home }).valid, false, 'unknown key cannot be verified as valid');

    const trusted = signing.trustKey(home, pair.publicKeyPem, { name: 'Test Publisher' });
    assert.equal(trusted.keyId, pair.keyId);
    assert.equal(trusted.existed, false);
    assert.equal(signing.listTrustedKeys(home).filter((k) => !k.builtin).length, 1);
    assert.ok(signing.listTrustedKeys(home).some((k) => k.builtin), 'built-in Marina Team release key is always trusted');
    const vTrusted = signing.verifyManifestSignatures(signed, { home });
    assert.equal(vTrusted.status, 'trusted');
    assert.equal(vTrusted.trusted, true);
    assert.equal(vTrusted.valid, true);

    const tampered = JSON.parse(JSON.stringify(signed));
    tampered.notes = 'tampered notes';
    const vTampered = signing.verifyManifestSignatures(tampered, { home });
    assert.equal(vTampered.status, 'invalid');
    assert.equal(vTampered.valid, false);
    await assert.rejects(async () => ecosystem.addLocalManifest(tampered, { home }), /invalid manifest signature/);

    const baseStats = ecosystem.catalogStats({ home });
    const added = ecosystem.addLocalManifest(signed, { home });
    assert.equal(added.ok, true);
    assert.equal(added.tier, 'verified', 'trusted signature auto-promotes without explicit tier');
    assert.equal(added.signed, true);
    assert.equal(added.trusted, true);
    assert.equal(added.signatureStatus, 'trusted');
    const entry = ecosystem.inspectCatalogEntry('signed-demo', { home });
    assert.equal(entry.signed, true);
    assert.equal(entry.trusted, true);
    assert.equal(entry.signatureStatus, 'trusted');
    assert.equal(entry.tier, 'verified');
    assert.equal(entry.valid, true);
    assert.equal(entry.signatures[0].keyId, pair.keyId);
    const stats = ecosystem.catalogStats({ home });
    assert.equal(stats.local, 1);
    assert.equal(stats.signed, baseStats.signed + 1);
    assert.equal(stats.trusted, baseStats.trusted + 1);
    assert.equal(stats.bySignature.trusted, (baseStats.bySignature.trusted || 0) + 1);
    const trustedList = ecosystem.listCatalog({ home, trustedOnly: true });
    assert.ok(trustedList.entries.some((e) => e.id === 'signed-demo'));

    ecosystem.removeLocalManifest('signed-demo', { home });
    const addedUntrusted = ecosystem.addLocalManifest(signed, { home, tier: 'community' });
    assert.equal(addedUntrusted.tier, 'community');
    assert.equal(addedUntrusted.trusted, true);

    // Tamper the on-disk local manifest after installation: validation must flag it invalid.
    const localFile = path.join(ecosystem.catalogManifestsDir(home), 'signed-demo.json');
    const raw = JSON.parse(fs.readFileSync(localFile, 'utf8'));
    raw.notes = 'changed after install';
    fs.writeFileSync(localFile, JSON.stringify(raw, null, 2));
    const bad = ecosystem.inspectCatalogEntry('signed-demo', { home });
    assert.equal(bad.valid, false);
    assert.equal(bad.signatureStatus, 'invalid');
    assert.ok(bad.errors.some((e) => /signature/.test(e)));
    assert.equal(ecosystem.validateCatalog({ home }).ok, false);
    ecosystem.removeLocalManifest('signed-demo', { home });

    // Revoking trust changes verification status without touching the manifest.
    assert.equal(signing.untrustKey(home, pair.keyId).removed, pair.keyId);
    assert.equal(signing.listTrustedKeys(home).filter((k) => !k.builtin).length, 0);
    assert.equal(signing.listTrustedKeys(home).length, 1, 'built-in key remains');
    assert.equal(signing.verifyManifestSignatures(signed, { home }).status, 'untrusted');
  });
  rmDir(home);
});

test('CLI publisher trust: ecosystem keygen/trust/keys/untrust, catalog sign/verify, catalog add/show', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p114b-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: proj, env, encoding: 'utf8', timeout: 30000 });
  try {
    const manifestFile = path.join(proj, 'manifest.json');
    fs.writeFileSync(manifestFile, JSON.stringify(baseManifest('cli-signed'), null, 2));
    const prefix = path.join(root, 'pub');
    const kg = run(['ecosystem', 'keygen', '--out', prefix, '--name', 'CLI Publisher']);
    assert.equal(kg.status, 0, kg.stderr);
    const priv = prefix + '.private.pem'; const pub = prefix + '.public.pem';
    assert.ok(fs.existsSync(priv) && fs.existsSync(pub));
    const m = /ed25519:[a-f0-9]{32}/.exec(kg.stdout);
    assert.ok(m, 'keyId printed: ' + kg.stdout);
    const keyId = m[0];
    const kgAgain = run(['ecosystem', 'keygen', '--out', prefix]);
    assert.equal(kgAgain.status, 1);
    assert.match(kgAgain.stderr, /exist/);

    const signUntrusted = run(['catalog', 'sign', manifestFile, '--key', priv, '--out', path.join(proj, 'signed.json')]);
    assert.equal(signUntrusted.status, 0, signUntrusted.stderr);
    const verifyUntrusted = run(['catalog', 'verify', path.join(proj, 'signed.json'), '--json']);
    assert.equal(verifyUntrusted.status, 0, verifyUntrusted.stderr);
    assert.equal(JSON.parse(verifyUntrusted.stdout).signature.status, 'untrusted');

    const trust = run(['ecosystem', 'trust', pub, '--name', 'CLI Publisher']);
    assert.equal(trust.status, 0, trust.stderr);
    assert.match(trust.stdout, new RegExp(keyId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const keys = run(['ecosystem', 'keys', '--json']);
    assert.equal(keys.status, 0, keys.stderr);
    const keysJson = JSON.parse(keys.stdout).keys;
    assert.equal(keysJson.filter((k) => !k.builtin).length, 1);
    assert.ok(keysJson.some((k) => k.builtin && k.name === 'Marina Team'));

    const verifyTrusted = run(['catalog', 'verify', path.join(proj, 'signed.json'), '--json']);
    assert.equal(verifyTrusted.status, 0, verifyTrusted.stderr);
    const vt = JSON.parse(verifyTrusted.stdout);
    assert.equal(vt.signature.status, 'trusted');
    assert.equal(vt.signature.trusted, true);

    const add = run(['catalog', 'add', path.join(proj, 'signed.json')]);
    assert.equal(add.status, 0, add.stderr);
    assert.match(add.stdout, /verified/);
    const show = run(['catalog', 'show', 'cli-signed', '--json']);
    assert.equal(show.status, 0, show.stderr);
    const shown = JSON.parse(show.stdout);
    assert.equal(shown.trusted, true);
    assert.equal(shown.signatureStatus, 'trusted');
    assert.equal(shown.tier, 'verified');

    const tamperedFile = path.join(proj, 'signed-tampered.json');
    const tampered = JSON.parse(fs.readFileSync(path.join(proj, 'signed.json'), 'utf8'));
    tampered.notes = 'tamper';
    fs.writeFileSync(tamperedFile, JSON.stringify(tampered, null, 2));
    const verifyTampered = run(['catalog', 'verify', tamperedFile, '--json']);
    assert.equal(verifyTampered.status, 1);
    assert.equal(JSON.parse(verifyTampered.stdout).signature.status, 'invalid');

    const untrust = run(['ecosystem', 'untrust', keyId]);
    assert.equal(untrust.status, 0, untrust.stderr);
    const keys2 = run(['ecosystem', 'keys', '--json']);
    const keys2Json = JSON.parse(keys2.stdout).keys;
    assert.equal(keys2Json.filter((k) => !k.builtin).length, 0);
    assert.equal(keys2Json.length, 1, 'built-in key remains');
  } finally { rmDir(root); }
});

test('remote catalog signed entries: trusted signature upgrades remote summary, invalid signatures rejected', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p114c-'));
  await withHome(home, async () => {
    const pair = signing.generateKeyPair({ name: 'Remote Publisher' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Remote Publisher' });
    const good = signing.signManifest(baseManifest('remote-signed'), pair.privateKeyPem);
    const bad = signing.signManifest(baseManifest('remote-bad'), pair.privateKeyPem);
    bad.notes = 'tampered after signing';
    const payload = { schema: catalogRemote.CATALOG_SCHEMA, manifests: [good, bad] };
    const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const url = 'http://127.0.0.1:' + server.address().port + '/catalog.json';
    try {
      const res = await catalogRemote.syncRemoteCatalog({ config: { catalog: { remoteUrl: url, allowRemote: true } }, home });
      assert.equal(res.ok, false, 'invalid signed entry makes catalog invalid');
      const goodEntry = res.entries.find((e) => e.id === 'remote-signed');
      assert.ok(goodEntry.valid);
      assert.equal(goodEntry.summary.trusted, true);
      assert.equal(goodEntry.summary.tier, 'verified');
      assert.equal(goodEntry.summary.signatureStatus, 'trusted');
      const badEntry = res.entries.find((e) => e.id === 'remote-bad');
      assert.equal(badEntry.valid, false);
      assert.ok(badEntry.errors.some((e) => /signature/.test(e)));
      const installed = catalogRemote.installRemoteManifest('remote-signed', { config: { catalog: { remoteUrl: url, allowRemote: true } }, home });
      assert.equal(installed.tier, 'verified');
      assert.equal(installed.trusted, true);
      await assert.rejects(async () => catalogRemote.installRemoteManifest('remote-bad', { config: { catalog: { remoteUrl: url, allowRemote: true } }, home }), /invalid/);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
  rmDir(home);
});
