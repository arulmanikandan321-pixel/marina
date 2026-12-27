'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');
const packs = require('../src/packs');
const signing = require('../src/signing');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function postJson(url, body) {
  return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
}

test('dashboard Ecosystem actions: trust/untrust publisher keys + remove installed pack (POST APIs + CSP-safe wiring)', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline dashboard script present');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p123.js' }), 'dashboard inline script must parse');
  for (const id of ['ecoKeyName', 'ecoKeyPem', 'ecoKeyAdd', 'ecoKeyMsg']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing ecosystem action element ' + id);
  }
  for (const marker of ['/api/ecosystem/trusted-keys', '/api/ecosystem/trusted-keys/remove', '/remove', 'data-act="eco-key-remove"', 'data-act="eco-pack-remove"', 'uiConfirm(', 'Trust this key', 'Remove pack']) {
    assert.ok(html.includes(marker), 'missing dashboard ecosystem action wiring: ' + marker);
  }
  for (const forbidden of ['onclick="', 'onClick="']) {
    assert.ok(!html.includes(forbidden), 'dashboard must not contain inline handlers: ' + forbidden);
  }
  assert.equal((html.match(/`/g) || []).length, 0, 'dashboard template must not contain literal backticks');
  assert.equal((html.match(/\$\{/g) || []).length, 0, 'dashboard template must not contain template interpolation');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p123-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const cfgPath = path.join(dir, 'marina.config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} } }, null, 2));
  let dash; let marina;
  try {
    const pack = packs.buildPack({
      id: 'action-pack', name: 'Action Pack', version: '1.0.0', author: 'Marina Team',
      items: [
        { type: 'skill', id: 'act-skill', files: [{ path: 'SKILL.md', content: '---\nname: act-skill\ndescription: Action skill\n---\n\n# Skill\n' }] },
        { type: 'prompt', id: 'act_prompt', template: 'Hello {{x}}', arguments: [{ name: 'x', description: 'X' }] },
      ],
    });
    packs.installPack(pack, { home });
    assert.equal(packs.listInstalledPacks({ home }).length, 1);

    marina = new Marina(JSON.parse(fs.readFileSync(cfgPath, 'utf8')), { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    // --- Trust a generated Marina Team key via the dashboard POST API ---
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    const badPem = await postJson(dash.url + '/api/ecosystem/trusted-keys', { publicKeyPem: 'not a pem at all' });
    assert.equal(badPem.status, 400);
    const missingPem = await postJson(dash.url + '/api/ecosystem/trusted-keys', { name: 'No Key' });
    assert.equal(missingPem.status, 400);

    const trustRes = await postJson(dash.url + '/api/ecosystem/trusted-keys', { publicKeyPem: pair.publicKeyPem, name: 'Marina Team', publisher: 'Marina Team' });
    assert.equal(trustRes.status, 200);
    const trustBody = await trustRes.json();
    assert.equal(trustBody.ok, true);
    assert.match(trustBody.keyId, /^ed25519:/);
    assert.ok(trustBody.keys.some((k) => k.keyId === trustBody.keyId && k.name === 'Marina Team'));
    let listed = await (await fetch(dash.url + '/api/ecosystem/trusted-keys')).json();
    assert.ok(listed.keys.some((k) => k.keyId === trustBody.keyId));

    // Re-trusting the same key updates instead of duplicating.
    const trustAgain = await postJson(dash.url + '/api/ecosystem/trusted-keys', { publicKeyPem: pair.publicKeyPem, name: 'Marina Team' });
    assert.equal(trustAgain.status, 200);
    const againBody = await trustAgain.json();
    assert.equal(againBody.existed, true);
    assert.equal(againBody.keys.filter((k) => !k.builtin).length, 1);
    assert.equal(againBody.keys.length, 2);
    const builtinKey = againBody.keys.find((k) => k.builtin);
    assert.ok(builtinKey && builtinKey.name === 'Marina Team');
    const builtinRemove = await postJson(dash.url + '/api/ecosystem/trusted-keys/remove', { keyId: builtinKey.keyId });
    assert.equal(builtinRemove.status, 400);
    assert.match((await builtinRemove.json()).error, /built-in/);

    // A pack signed by the newly trusted key verifies as trusted through the dashboard API.
    const signedPack = packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' });
    packs.installPack(signedPack, { home, force: true });
    let detail = await (await fetch(dash.url + '/api/packs/action-pack')).json();
    assert.equal(detail.verification.signatureStatus, 'trusted');

    // --- Remove the key: signed pack drops back to untrusted ---
    const noKeyId = await postJson(dash.url + '/api/ecosystem/trusted-keys/remove', {});
    assert.equal(noKeyId.status, 400);
    const unknownKey = await postJson(dash.url + '/api/ecosystem/trusted-keys/remove', { keyId: 'ed25519:deadbeef' });
    assert.equal(unknownKey.status, 400);
    const removeKey = await postJson(dash.url + '/api/ecosystem/trusted-keys/remove', { keyId: trustBody.keyId });
    assert.equal(removeKey.status, 200);
    const removeKeyBody = await removeKey.json();
    assert.equal(removeKeyBody.ok, true);
    assert.equal(removeKeyBody.removed, trustBody.keyId);
    assert.equal(removeKeyBody.keys.filter((k) => !k.builtin).length, 0);
    assert.equal(removeKeyBody.keys.length, 1, 'built-in key remains');
    detail = await (await fetch(dash.url + '/api/packs/action-pack')).json();
    assert.equal(detail.verification.signatureStatus, 'untrusted');

    // --- Remove the installed pack via the dashboard POST API ---
    const badId = await postJson(dash.url + '/api/packs/..%2Fescape/remove', {});
    assert.equal(badId.status, 400);
    const missingPack = await postJson(dash.url + '/api/packs/no-such-pack/remove', {});
    assert.equal(missingPack.status, 400);
    // GET detail still works and is not shadowed by the POST route.
    const before = await fetch(dash.url + '/api/packs/action-pack');
    assert.equal(before.status, 200);

    const removePackRes = await postJson(dash.url + '/api/packs/action-pack/remove', {});
    assert.equal(removePackRes.status, 200);
    const removedBody = await removePackRes.json();
    assert.equal(removedBody.ok, true);
    assert.equal(removedBody.removed, 'action-pack');
    assert.equal(removedBody.packs.length, 0);
    assert.ok(!fs.existsSync(path.join(home, 'packs', 'action-pack')), 'pack directory deleted');
    assert.equal(packs.listInstalledPacks({ home }).length, 0);

    const after = await fetch(dash.url + '/api/packs/action-pack');
    assert.equal(after.status, 404);
    const removeAgain = await postJson(dash.url + '/api/packs/action-pack/remove', {});
    assert.equal(removeAgain.status, 400);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});
