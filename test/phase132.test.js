'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const bundles = require('../src/bundles');
const signing = require('../src/signing');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('dashboard bundles panel: inspect + dry-run import preview APIs, signature gating, path-string rejection, CSP wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p132.js' }));
  for (const marker of ['ecoBundleJson', 'ecoBundleInspectBtn', 'ecoBundlePreviewBtn', 'ecoBundleRequireSig', 'ecoBundleOut', '/api/bundles/inspect', '/api/bundles/import-preview', 'dry-run only']) {
    assert.ok(html.includes(marker), 'missing dashboard bundles wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.equal((html.match(/\$\{/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p132-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let dash; let marina;
  try {
    const cfgPath = path.join(dir, 'marina.config.json');
    const cfg = {
      version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
      adapters: { filesystem: { enabled: true, roots: [dir] } },
      policy: { default: 'allow', perTool: {} },
    };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const diskBefore = fs.readFileSync(cfgPath, 'utf8');

    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const unsignedBundle = bundles.buildBundle({
      config: { version: 1, projectDir: dir, mode: 'planning', adapters: { filesystem: { enabled: true, roots: [dir] } } },
      name: 'Preview Profile',
    });
    const signedBundle = bundles.signBundle(unsignedBundle, pair.privateKeyPem, { publisher: 'Marina Team' });

    marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // Inspect: object form.
    const insp = await postJson(dash.url + '/api/bundles/inspect', { bundle: signedBundle });
    assert.equal(insp.status, 200);
    const inspBody = await insp.json();
    assert.equal(inspBody.ok, true, JSON.stringify(inspBody.errors));
    assert.equal(inspBody.hashVerified, true);
    assert.equal(inspBody.signature.status, 'trusted');
    assert.equal(inspBody.bundle.name, 'Preview Profile');
    assert.equal(inspBody.bundle.signatureStatus, 'trusted');
    assert.equal(inspBody.profileSummary.mode, 'planning');

    // Inspect: JSON string form also works.
    const inspStr = await postJson(dash.url + '/api/bundles/inspect', { bundle: JSON.stringify(unsignedBundle) });
    assert.equal(inspStr.status, 200);
    const inspStrBody = await inspStr.json();
    assert.equal(inspStrBody.signature.status, 'unsigned');
    assert.equal(inspStrBody.ok, true);

    // Inspect guards: file paths and non-objects are rejected (no local file reads via API).
    const pathAttempt = await postJson(dash.url + '/api/bundles/inspect', { bundle: path.join(dir, 'marina.config.json') });
    assert.equal(pathAttempt.status, 400);
    const missing = await postJson(dash.url + '/api/bundles/inspect', {});
    assert.equal(missing.status, 400);
    const badJsonText = await postJson(dash.url + '/api/bundles/inspect', { bundle: '{not json' });
    assert.equal(badJsonText.status, 400);
    assert.match((await badJsonText.json()).error, /invalid bundle JSON/);

    // Tampered bundle: hash mismatch reported in inspect (ok:false, still 200 structured).
    const tampered = JSON.parse(JSON.stringify(signedBundle));
    tampered.profile.mode = 'editing';
    const inspBad = await postJson(dash.url + '/api/bundles/inspect', { bundle: tampered });
    assert.equal(inspBad.status, 200);
    const inspBadBody = await inspBad.json();
    assert.equal(inspBadBody.ok, false);
    assert.match(inspBadBody.errors.join(' '), /contentHash mismatch/);

    // Import preview (dry-run): changes reported, nothing written.
    const prev1 = await postJson(dash.url + '/api/bundles/import-preview', { bundle: signedBundle });
    assert.equal(prev1.status, 200);
    const prevBody = await prev1.json();
    assert.equal(prevBody.ok, true, JSON.stringify(prevBody.errors));
    assert.equal(prevBody.applied, false);
    assert.equal(prevBody.dryRun, true);
    assert.equal(prevBody.signature.status, 'trusted');
    assert.equal(prevBody.bundle.signatureStatus, 'trusted');
    assert.ok(prevBody.changes.topLevel.includes('mode'), 'preview reports mode change: ' + JSON.stringify(prevBody.changes));
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), diskBefore, 'preview must not write config');

    // Require-signature gate: unsigned bundle rejected in preview.
    const gated = await postJson(dash.url + '/api/bundles/import-preview', { bundle: unsignedBundle, requireSignature: true });
    assert.equal(gated.status, 400);
    assert.match((await gated.json()).error, /trusted publisher signature/);
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), diskBefore);

    // Without the gate, unsigned bundle previews fine.
    const prevUnsigned = await postJson(dash.url + '/api/bundles/import-preview', { bundle: unsignedBundle });
    assert.equal(prevUnsigned.status, 200);
    assert.equal((await prevUnsigned.json()).signature.status, 'unsigned');
    assert.equal(fs.readFileSync(cfgPath, 'utf8'), diskBefore);

    // Malformed outer body rejected.
    const badOuter = await fetch(dash.url + '/api/bundles/inspect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
    assert.equal(badOuter.status, 400);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
