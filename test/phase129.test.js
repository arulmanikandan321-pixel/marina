'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const signing = require('../src/signing');
const ecosystem = require('../src/ecosystem');
const { runEcosystemDoctor } = require('../src/ecosystemDoctor');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('Marina Team release key: built-in trust anchor, all own adapters signed/trusted, protected from removal, CLI/doctor', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p129-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    // Release public key exists and is the built-in trust anchor.
    assert.ok(fs.existsSync(signing.RELEASE_PUBLIC_KEY_FILE), 'release public key file present');
    const pubPem = fs.readFileSync(signing.RELEASE_PUBLIC_KEY_FILE, 'utf8');
    const releaseKeyId = signing.publicKeyId(pubPem);
    const keys = signing.listTrustedKeys(home);
    assert.equal(keys.length, 1);
    const builtin = keys[0];
    assert.equal(builtin.builtin, true);
    assert.equal(builtin.keyId, releaseKeyId);
    assert.equal(builtin.name, 'Marina Team');
    assert.equal(builtin.publisher, 'Marina Team');
    assert.equal(builtin.algorithm, 'ed25519');
    assert.equal(builtin.addedAt, null);

    // Every own manifest is signed with the release key and verifies as trusted.
    const adaptersDir = path.join(__dirname, '..', 'adapters');
    const ownFiles = fs.readdirSync(adaptersDir).filter((f) => f.endsWith('.json')).sort();
    let ownCount = 0;
    for (const f of ownFiles) {
      const manifest = JSON.parse(fs.readFileSync(path.join(adaptersDir, f), 'utf8'));
      if (manifest.type !== 'own') continue;
      ownCount += 1;
      assert.ok(Array.isArray(manifest.signatures) && manifest.signatures.length === 1, 'own manifest signed once: ' + f);
      assert.equal(manifest.signatures[0].keyId, releaseKeyId, 'own manifest signed by Marina Team release key: ' + f);
      assert.equal(manifest.signatures[0].publisher, 'Marina Team', 'publisher on ' + f);
      const v = signing.verifyManifestSignatures(manifest, { home });
      assert.equal(v.status, 'trusted', f + ' must verify trusted');
      assert.equal(v.signed, true);
      assert.equal(v.trusted, true);
      assert.equal(v.signatures[0].valid, true);
    }
    assert.equal(ownCount, 34);

    // Catalog view: all own entries are trusted; verified external entries stay unsigned.
    const cat = ecosystem.listCatalog({ home });
    const ownEntries = cat.entries.filter((e) => e.tier === 'own');
    assert.equal(ownEntries.length, ownCount);
    for (const e of ownEntries) {
      assert.equal(e.valid, true, e.id + ' valid');
      assert.equal(e.signed, true, e.id + ' signed');
      assert.equal(e.trusted, true, e.id + ' trusted');
      assert.equal(e.signatureStatus, 'trusted', e.id + ' trusted status');
    }
    const external = cat.entries.filter((e) => e.tier === 'verified');
    assert.ok(external.length > 0);
    assert.ok(external.every((e) => e.signatureStatus === 'unsigned'), 'verified third-party manifests are unsigned unless publisher-signed');
    const stats = ecosystem.catalogStats({ home });
    assert.ok(stats.signed >= ownCount);
    assert.ok(stats.trusted >= ownCount);
    assert.equal(stats.bySignature.trusted, ownCount);
    assert.equal(stats.bySignature.unsigned, external.length);

    // Built-in trust anchor cannot be removed (API + CLI) and is never written to the user trust file.
    assert.throws(() => signing.untrustKey(home, releaseKeyId), /built-in/);
    assert.ok(!fs.existsSync(path.join(home, 'catalog', 'trusted-keys.json')), 'built-in anchor is not copied into user trust store');

    // Explicitly trusting the release key is a no-op anchor-wise: it records a user-store
    // entry (existed=true, no duplicate key), and untrusting removes only that user entry —
    // the built-in anchor remains trusted.
    const reTrust = signing.trustKey(home, pubPem, { name: 'Marina Team (copy)' });
    assert.equal(reTrust.existed, true);
    assert.equal(reTrust.keyId, releaseKeyId);
    assert.equal(signing.listTrustedKeys(home).length, 1, 'no duplicate key after trusting the built-in anchor');
    const removedUserCopy = signing.untrustKey(home, releaseKeyId);
    assert.equal(removedUserCopy.removed, releaseKeyId);
    assert.equal(removedUserCopy.builtin, true);
    assert.match(removedUserCopy.note, /built-in anchor remains/);
    const afterCopyRemoval = signing.listTrustedKeys(home);
    assert.equal(afterCopyRemoval.length, 1);
    assert.equal(afterCopyRemoval[0].builtin, true);
    assert.equal(afterCopyRemoval[0].name, 'Marina Team');
    assert.throws(() => signing.untrustKey(home, releaseKeyId), /built-in/, 'anchor itself is still protected');

    const env = { ...process.env, MARINA_HOME: home };
    const keysCli = spawnSync(process.execPath, [CLI, 'ecosystem', 'keys', '--json'], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 30000 });
    assert.equal(keysCli.status, 0, keysCli.stderr);
    const kjson = JSON.parse(keysCli.stdout);
    assert.equal(kjson.keys.filter((k) => k.builtin).length, 1);
    assert.equal(kjson.keys.find((k) => k.builtin).keyId, releaseKeyId);
    const untrustCli = spawnSync(process.execPath, [CLI, 'ecosystem', 'untrust', releaseKeyId], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 30000 });
    assert.equal(untrustCli.status, 1);
    assert.match(untrustCli.stderr, /built-in/);

    const showCli = spawnSync(process.execPath, [CLI, 'catalog', 'show', 'lsp', '--json'], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 30000 });
    assert.equal(showCli.status, 0, showCli.stderr);
    const shown = JSON.parse(showCli.stdout);
    assert.equal(shown.signatureStatus, 'trusted');
    assert.equal(shown.trusted, true);
    assert.equal(shown.signed, true);
    assert.equal(shown.tier, 'own');

    // Doctor: clean, catalog has no untrusted local warnings, trusted-keys shows built-in anchor.
    const doctor = runEcosystemDoctor({ config: { version: 1, projectDir: process.cwd(), adapters: {} }, home });
    assert.equal(doctor.ok, true, JSON.stringify(doctor));
    const tk = doctor.checks.find((c) => c.id === 'trusted-keys');
    assert.equal(tk.details.count, 1);
    assert.equal(tk.details.builtin, 1);
    assert.equal(tk.details.user, 0);
    assert.match(tk.summary, /built-in/);
    const catCheck = doctor.checks.find((c) => c.id === 'catalog');
    assert.equal(catCheck.status, 'ok');
    assert.equal(catCheck.details.localUntrusted.length, 0);
    assert.equal(catCheck.details.signed, stats.signed);
    assert.equal(catCheck.details.trusted, stats.trusted);
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
