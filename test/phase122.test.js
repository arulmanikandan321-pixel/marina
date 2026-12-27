'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { runEcosystemDoctor } = require('../src/ecosystemDoctor');
const packs = require('../src/packs');
const signing = require('../src/signing');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function makePack(id, version = '1.0.0') {
  return packs.buildPack({
    id, name: 'Pack ' + id, version, author: 'Marina Team',
    items: [
      { type: 'skill', id: 'eco-skill', files: [{ path: 'SKILL.md', content: '---\nname: eco-skill\ndescription: Doctor skill\n---\n\n# Skill\n' }] },
      { type: 'prompt', id: 'eco_prompt', template: 'Hello {{x}}', arguments: [{ name: 'x', description: 'X' }] },
    ],
  });
}
function localManifest(id) {
  return {
    id, name: 'Local ' + id, type: 'external-npm',
    source: { license: 'MIT', pkg: id + '-mcp', version: '1.0.0' },
    launch: { command: 'npx', args: ['-y', id + '-mcp'] },
    env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false,
    notes: 'local manifest ' + id, homepage: 'https://example.test/' + id, tags: ['local'],
  };
}
function baseConfig(dir) {
  return { version: 1, projectDir: dir, adapters: {}, policy: { default: 'allow', perTool: {} } };
}
function checkById(report, id) { return report.checks.find((c) => c.id === id); }

test('ecosystem doctor: clean state, installed/tampered packs, untrusted local manifest, invalid config, remote warnings', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p122a-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    const config = baseConfig(dir);
    const clean = runEcosystemDoctor({ config, home });
    assert.equal(clean.ok, true, JSON.stringify(clean));
    assert.equal(clean.summary.errors, 0);
    assert.equal(clean.summary.status, 'ok');
    assert.deepEqual(clean.checks.map((c) => c.id), ['config', 'catalog', 'packs', 'trusted-keys', 'remote-catalog', 'remote-packs']);
    assert.equal(checkById(clean, 'config').status, 'ok');
    const cat = checkById(clean, 'catalog');
    assert.equal(cat.status, 'ok');
    assert.ok(cat.details.total >= 58);
    assert.equal(cat.details.invalid, 0);
    const packsCheck = checkById(clean, 'packs');
    assert.equal(packsCheck.status, 'ok');
    assert.match(packsCheck.summary, /no packs installed/);
    assert.equal(checkById(clean, 'trusted-keys').details.count, 1);
    assert.equal(checkById(clean, 'trusted-keys').details.builtin, 1);
    assert.equal(checkById(clean, 'trusted-keys').details.user, 0);
    assert.equal(checkById(clean, 'remote-catalog').summary, 'not configured');
    assert.equal(checkById(clean, 'remote-packs').summary, 'not configured');

    // Signed trusted pack verifies cleanly.
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const pack = makePack('doctor-pack');
    packs.installPack(packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' }), { home });
    const withPack = runEcosystemDoctor({ config, home });
    assert.equal(withPack.ok, true, JSON.stringify(withPack));
    assert.equal(withPack.summary.status, 'ok');
    const pc = checkById(withPack, 'packs');
    assert.equal(pc.status, 'ok');
    assert.equal(pc.details.installed, 1);
    assert.equal(pc.details.verified, 1);
    assert.equal(pc.details.bySignature.trusted, 1);
    assert.equal(checkById(withPack, 'trusted-keys').details.count, 2);
    assert.equal(checkById(withPack, 'trusted-keys').details.user, 1);

    // Tampering a pack file is a doctor error.
    fs.appendFileSync(path.join(home, 'packs', 'doctor-pack', 'skills', 'eco-skill', 'SKILL.md'), '\n# drift\n');
    const tampered = runEcosystemDoctor({ config, home });
    assert.equal(tampered.ok, false);
    assert.equal(tampered.summary.status, 'error');
    assert.ok(tampered.summary.failedChecks.includes('packs'));
    const badPacks = checkById(tampered, 'packs');
    assert.equal(badPacks.status, 'error');
    assert.equal(badPacks.details.failing.length, 1);
    assert.deepEqual(badPacks.details.failing[0].modified, ['skills/eco-skill/SKILL.md']);
    assert.match(badPacks.errors.join(' '), /modified file/);

    // Reinstall clean, then add a local manifest signed with an untrusted key -> warning.
    packs.installPack(packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' }), { home, force: true });
    const other = signing.generateKeyPair({ name: 'Unknown Publisher' });
    const signedManifest = signing.signManifest(localManifest('untrusted-local'), other.privateKeyPem, { publisher: 'Unknown Publisher' });
    const manifestsDir = path.join(home, 'catalog', 'manifests');
    fs.mkdirSync(manifestsDir, { recursive: true });
    fs.writeFileSync(path.join(manifestsDir, 'untrusted-local.json'), JSON.stringify(signedManifest, null, 2));
    const warned = runEcosystemDoctor({ config, home });
    assert.equal(warned.ok, true, JSON.stringify(warned));
    assert.equal(warned.summary.status, 'warn');
    assert.ok(warned.summary.warnChecks.includes('catalog'));
    const catWarn = checkById(warned, 'catalog');
    assert.equal(catWarn.status, 'warn');
    assert.deepEqual(catWarn.details.localUntrusted, ['untrusted-local']);
    assert.match(catWarn.warnings.join(' '), /untrusted key: untrusted-local/);

    // Trusting that key clears the untrusted warning (manifest becomes trusted tier).
    signing.trustKey(home, other.publicKeyPem, { name: 'Unknown Publisher' });
    const trusted = runEcosystemDoctor({ config, home });
    assert.equal(trusted.ok, true);
    assert.equal(trusted.summary.status, 'ok');
    assert.equal(checkById(trusted, 'catalog').details.localUntrusted.length, 0);

    // Invalid config is reported as a configuration error.
    const invalid = runEcosystemDoctor({ config: { version: 1, projectDir: dir, adapters: {}, catalog: { remoteSha256: 'not-hex' } }, home });
    assert.equal(invalid.ok, false);
    assert.ok(invalid.summary.failedChecks.includes('config'));
    assert.equal(checkById(invalid, 'config').status, 'error');
    assert.match(checkById(invalid, 'config').errors.join(' '), /remoteSha256/);

    // Configured-but-disabled remote catalogs warn; enabled-but-unsynced warn with a sync hint.
    const disabledCfg = { ...baseConfig(dir), catalog: { remoteUrl: 'https://example.test/catalog.json', allowRemote: false, packRemoteUrl: 'https://example.test/packs.json' } };
    const disabled = runEcosystemDoctor({ config: disabledCfg, home });
    assert.equal(disabled.ok, true);
    assert.equal(checkById(disabled, 'remote-catalog').status, 'warn');
    assert.match(checkById(disabled, 'remote-catalog').summary, /configured but disabled/);
    assert.equal(checkById(disabled, 'remote-packs').status, 'warn');
    const enabledCfg = { ...baseConfig(dir), catalog: { remoteUrl: 'https://example.test/catalog.json', allowRemote: true, packRemoteUrl: 'https://example.test/packs.json' } };
    const unsynced = runEcosystemDoctor({ config: enabledCfg, home });
    assert.equal(unsynced.ok, true);
    assert.equal(checkById(unsynced, 'remote-catalog').status, 'warn');
    assert.match(checkById(unsynced, 'remote-catalog').summary, /not synced/);
    assert.match(checkById(unsynced, 'remote-catalog').details.cacheHint, /marina catalog sync/);
    assert.equal(checkById(unsynced, 'remote-catalog').details.envelopeSignature, undefined);
    assert.equal(checkById(unsynced, 'remote-packs').status, 'warn');
    assert.match(checkById(unsynced, 'remote-packs').details.cacheHint, /marina pack sync/);
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});

test('CLI ecosystem doctor + dashboard /api/ecosystem/health + Run doctor wiring', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p122.js' }));
  assert.ok(html.includes('id="ecoDoctorBtn"'), 'dashboard Run doctor button present');
  assert.ok(html.includes('/api/ecosystem/health'), 'dashboard calls ecosystem health API');
  assert.equal((html.match(/`/g) || []).length, 0);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p122b-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  delete env.MARINA_ALLOW_REMOTE_CATALOG; delete env.MARINA_ALLOW_REMOTE_PACKS; delete env.MARINA_CATALOG_URL; delete env.MARINA_PACK_CATALOG_URL;
  const run = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: proj, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } reject(new Error('CLI timed out: ' + args.join(' '))); }, 30000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
  let dash; let marina;
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    const cfg = baseConfig(proj);
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(cfg, null, 2));

    const cleanCli = await run(['ecosystem', 'doctor', '--json']);
    assert.equal(cleanCli.status, 0, cleanCli.stderr + cleanCli.stdout);
    const cleanJson = JSON.parse(cleanCli.stdout);
    assert.equal(cleanJson.ok, true);
    assert.equal(cleanJson.checks.length, 6);
    assert.equal(cleanJson.summary.status, 'ok');

    const human = await run(['ecosystem', 'doctor']);
    assert.equal(human.status, 0, human.stderr + human.stdout);
    assert.match(human.stdout, /Marina ecosystem doctor: OK/);
    assert.match(human.stdout, /OK +Adapter catalog/);

    // Seed trusted key + signed pack, then tamper -> CLI exits 1 and dashboard reports the error.
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const pack = makePack('dash-doctor-pack');
    packs.installPack(packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' }), { home });

    marina = new Marina(cfg, { projectDir: proj, configPath: path.join(proj, 'marina.config.json'), log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });
    const healthy = await (await fetch(dash.url + '/api/ecosystem/health')).json();
    assert.equal(healthy.ok, true, JSON.stringify(healthy));
    assert.equal(healthy.summary.status, 'ok');
    assert.equal(checkById(healthy, 'trusted-keys').details.count, 2);
    assert.equal(checkById(healthy, 'trusted-keys').details.user, 1);
    assert.equal(checkById(healthy, 'packs').details.verified, 1);
    assert.equal(checkById(healthy, 'packs').details.bySignature.trusted, 1);

    fs.appendFileSync(path.join(home, 'packs', 'dash-doctor-pack', 'skills', 'eco-skill', 'SKILL.md'), '\n# drift\n');
    const bad = await (await fetch(dash.url + '/api/ecosystem/health')).json();
    assert.equal(bad.ok, false);
    assert.ok(bad.summary.failedChecks.includes('packs'));
    assert.match(checkById(bad, 'packs').errors.join(' '), /modified file/);

    const badCli = await run(['ecosystem', 'doctor', '--json']);
    assert.equal(badCli.status, 1, badCli.stderr + badCli.stdout);
    const badJson = JSON.parse(badCli.stdout);
    assert.equal(badJson.ok, false);
    assert.ok(badJson.summary.failedChecks.includes('packs'));

    const humanBad = await run(['ecosystem', 'doctor']);
    assert.equal(humanBad.status, 1);
    assert.match(humanBad.stdout, /ERROR/);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(root);
  }
});
