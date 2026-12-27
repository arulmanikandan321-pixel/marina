'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const bundles = require('../src/bundles');
const signing = require('../src/signing');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function sampleConfig() {
  return {
    version: 1, projectDir: '/tmp/proj', mode: 'editing',
    adapters: { filesystem: { enabled: true, roots: ['/tmp/proj'] }, lsp: { enabled: true, allowWrite: false } },
  };
}

test('bundle signing: unsigned/untrusted/trusted/invalid, tamper detection, required-signature gate, export --sign-key', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p119a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    const bundle = bundles.buildBundle({ config: sampleConfig(), name: 'Signed Profile', author: 'Marina Team' });
    const unsigned = bundles.validateBundle(bundle, { home });
    assert.equal(unsigned.ok, true, JSON.stringify(unsigned.errors));
    assert.equal(unsigned.hashVerified, true);
    assert.equal(unsigned.signature.status, 'unsigned');
    assert.equal(unsigned.signature.signed, false);

    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    const signed = bundles.signBundle(bundle, pair.privateKeyPem, { publisher: 'Marina Team' });
    assert.equal(Array.isArray(signed.signatures), true);
    assert.equal(signed.signatures.length, 1);
    assert.equal(signed.signatures[0].publisher, 'Marina Team');
    assert.equal(signed.contentHash, bundle.contentHash, 'signing does not change contentHash');

    const untrusted = bundles.validateBundle(signed, { home });
    assert.equal(untrusted.ok, true, JSON.stringify(untrusted.errors));
    assert.equal(untrusted.signature.status, 'untrusted');
    assert.equal(untrusted.signature.trusted, false);
    const requiredUntrusted = bundles.validateBundle(signed, { home, requireSignature: true });
    assert.equal(requiredUntrusted.ok, false);
    assert.match(requiredUntrusted.errors.join(' '), /trusted publisher signature/);

    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const trusted = bundles.validateBundle(signed, { home, requireSignature: true });
    assert.equal(trusted.ok, true, JSON.stringify(trusted.errors));
    assert.equal(trusted.signature.status, 'trusted');
    assert.equal(trusted.signature.trusted, true);
    assert.equal(trusted.signature.signatures[0].valid, true);

    // Re-signing with same key replaces, different key appends.
    const pair2 = signing.generateKeyPair({ name: 'Marina Team Alt' });
    const resigned = bundles.signBundle(signed, pair.privateKeyPem, { publisher: 'Marina Team' });
    assert.equal(resigned.signatures.length, 1);
    const twoSigs = bundles.signBundle(resigned, pair2.privateKeyPem, { publisher: 'Marina Team Alt' });
    assert.equal(twoSigs.signatures.length, 2);
    assert.equal(bundles.validateBundle(twoSigs, { home }).signature.status, 'trusted');

    // Tampered profile + recomputed hash: hash passes, signature fails.
    const tamperedHash = JSON.parse(JSON.stringify(signed));
    tamperedHash.profile.adapters.filesystem.enabled = false;
    tamperedHash.contentHash = bundles.bundleContentHash(tamperedHash);
    const vt = bundles.validateBundle(tamperedHash, { home });
    assert.equal(vt.hashVerified, true);
    assert.equal(vt.signature.status, 'invalid');
    assert.equal(vt.ok, false);
    assert.match(vt.errors.join(' '), /signature verification failed/);

    // Tampered profile without hash fix: both fail.
    const tamperedPlain = JSON.parse(JSON.stringify(signed));
    tamperedPlain.profile.mode = 'planning';
    const vp = bundles.validateBundle(tamperedPlain, { home });
    assert.equal(vp.ok, false);
    assert.match(vp.errors.join(' '), /contentHash mismatch/);

    // Tampered description (not covered by contentHash, covered by signature).
    const tamperedDesc = JSON.parse(JSON.stringify(signed));
    tamperedDesc.description = 'evil description';
    const vd = bundles.validateBundle(tamperedDesc, { home });
    assert.equal(vd.hashVerified, true);
    assert.equal(vd.signature.status, 'invalid');

    // Refusing to sign a corrupted bundle.
    const corrupt = JSON.parse(JSON.stringify(bundle));
    corrupt.contentHash = '0'.repeat(64);
    assert.throws(() => bundles.signBundle(corrupt, pair.privateKeyPem), /contentHash mismatch/);

    // Malformed signatures field.
    const badShape = { ...signed, signatures: 'nope' };
    assert.equal(bundles.validateBundle(badShape, { home }).ok, false);
    assert.match(bundles.validateBundle(badShape, { home }).errors.join(' '), /signatures must be an array/);

    // Inspect surfaces signature status.
    const insp = bundles.inspectBundle(signed, { home });
    assert.equal(insp.ok, true);
    assert.equal(insp.signature.status, 'trusted');
    assert.equal(insp.bundle.signatureStatus, 'trusted');

    // Import preview carries signature; required-trusted blocks untrusted imports.
    const targetConfig = { version: 1, projectDir: '/tmp/target', adapters: {} };
    const preview = bundles.importBundle(signed, { config: JSON.parse(JSON.stringify(targetConfig)), home, projectDir: '/tmp/target' });
    assert.equal(preview.ok, true);
    assert.equal(preview.signature.status, 'trusted');
    assert.throws(() => bundles.importBundle(bundle, { config: targetConfig, home, requireSignature: true }), /trusted publisher signature/);

    // exportBundle with sign key writes a signed, verifiable file.
    const out = path.join(home, 'signed-export.json');
    const res = bundles.exportBundle(sampleConfig(), out, { name: 'Exported Signed', signKeyPem: pair.privateKeyPem, publisher: 'Marina Team', home });
    assert.equal(res.bundle.signed, true);
    assert.equal(res.bundle.signatureStatus, 'trusted');
    const onDisk = bundles.readBundleInput(out);
    const vDisk = bundles.validateBundle(onDisk, { home, requireSignature: true });
    assert.equal(vDisk.ok, true, JSON.stringify(vDisk.errors));
    assert.equal(onDisk.signatures[0].publisher, 'Marina Team');
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('CLI bundles: export --sign-key, sign, verify, inspect signature, import --require-signature', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p119b-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  const run = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: proj, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } reject(new Error('CLI timed out: ' + args.join(' '))); }, 30000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
  try {
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify({
      version: 1, projectDir: proj, mode: 'editing',
      adapters: { filesystem: { enabled: true, roots: [proj] } },
    }, null, 2));

    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    const privPath = path.join(root, 'publisher.private.pem');
    const pubPath = path.join(root, 'publisher.public.pem');
    fs.writeFileSync(privPath, pair.privateKeyPem);
    fs.writeFileSync(pubPath, pair.publicKeyPem);

    const trust = await run(['ecosystem', 'trust', pubPath, '--name', 'Marina Team']);
    assert.equal(trust.status, 0, trust.stderr + trust.stdout);

    const bundleFile = path.join(root, 'profile.json');
    const exp = await run(['bundle', 'export', bundleFile, '--name', 'CLI Signed Profile']);
    assert.equal(exp.status, 0, exp.stderr + exp.stdout);
    assert.match(exp.stdout, /exported bundle/);

    const verifyUnsigned = await run(['bundle', 'verify', bundleFile, '--json']);
    assert.equal(verifyUnsigned.status, 0, verifyUnsigned.stderr);
    assert.equal(JSON.parse(verifyUnsigned.stdout).signature.status, 'unsigned');
    const verifyReq = await run(['bundle', 'verify', bundleFile, '--require-signature']);
    assert.equal(verifyReq.status, 1);
    assert.match(verifyReq.stdout + verifyReq.stderr, /trusted publisher signature/);

    const sign = await run(['bundle', 'sign', bundleFile, '--key', privPath]);
    assert.equal(sign.status, 0, sign.stderr + sign.stdout);
    assert.match(sign.stdout, /signed bundle/);

    const verifySigned = await run(['bundle', 'verify', bundleFile, '--require-signature', '--json']);
    assert.equal(verifySigned.status, 0, verifySigned.stderr + verifySigned.stdout);
    const vs = JSON.parse(verifySigned.stdout);
    assert.equal(vs.ok, true);
    assert.equal(vs.signature.status, 'trusted');
    assert.equal(JSON.parse(fs.readFileSync(bundleFile, 'utf8')).signatures[0].publisher, 'Marina Team');

    const inspect = await run(['bundle', 'inspect', bundleFile]);
    assert.equal(inspect.status, 0, inspect.stderr);
    assert.match(inspect.stdout, /signature trusted/);

    // Tamper on disk -> verify fails.
    const tampered = JSON.parse(fs.readFileSync(bundleFile, 'utf8'));
    tampered.profile.mode = 'planning';
    const tamperedFile = path.join(root, 'tampered.json');
    fs.writeFileSync(tamperedFile, JSON.stringify(tampered, null, 2));
    const verifyBad = await run(['bundle', 'verify', tamperedFile, '--require-signature']);
    assert.equal(verifyBad.status, 1);
    assert.match(verifyBad.stdout + verifyBad.stderr, /contentHash mismatch/);

    // Import gates.
    const importUnsigned = await run(['bundle', 'import', tamperedFile, '--require-signature']);
    assert.equal(importUnsigned.status, 1);
    const importSigned = await run(['bundle', 'import', bundleFile, '--require-signature', '--json']);
    assert.equal(importSigned.status, 0, importSigned.stderr + importSigned.stdout);
    const imp = JSON.parse(importSigned.stdout);
    assert.equal(imp.ok, true);
    assert.equal(imp.applied, false);
    assert.equal(imp.signature.status, 'trusted');

    // Export directly signed.
    const signedExport = path.join(root, 'signed-export.json');
    const expSigned = await run(['bundle', 'export', signedExport, '--name', 'Direct Signed', '--sign-key', privPath]);
    assert.equal(expSigned.status, 0, expSigned.stderr + expSigned.stdout);
    const vDirect = await run(['bundle', 'verify', signedExport, '--require-signature']);
    assert.equal(vDirect.status, 0, vDirect.stderr + vDirect.stdout);
    assert.match(vDirect.stdout, /signature trusted/);
  } finally {
    rmDir(root);
  }
});
