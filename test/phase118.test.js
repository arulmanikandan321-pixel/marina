'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const packs = require('../src/packs');
const packRemote = require('../src/packRemote');
const signing = require('../src/signing');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function withHome(home) {
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}
function buildStarter(version = '1.0.0', notes = 'pack notes v1') {
  return packs.buildPack({
    id: 'starter-pack', name: 'Starter Pack', version, author: 'Marina Team', description: 'Pack for integrity tests',
    tags: ['starter'],
    items: [
      { type: 'skill', id: 'pack-skill', files: [
        { path: 'SKILL.md', content: '---\nname: pack-skill\ndescription: Skill\n---\n\n# Skill\n' },
        { path: 'notes.md', content: notes + '\n' },
      ] },
      { type: 'prompt', id: 'pack_prompt', description: 'Prompt', arguments: [{ name: 'topic', description: 'Topic' }], template: 'Hello {{topic}} from v' + version },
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
    server,
    base: 'http://127.0.0.1:' + server.address().port,
    close: () => new Promise((r) => server.close(r)),
  })));
}

test('installed pack integrity: stored pack.json, verify drift, export, signatures, version ordering', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p118a-'));
  const restore = withHome(home);
  try {
    const pack = buildStarter();
    const installed = packs.installPack(pack, { home });
    assert.equal(installed.installed, true);
    assert.ok(fs.existsSync(path.join(home, 'packs', 'starter-pack', 'pack.json')), 'stored pack.json written on install');

    const stored = packs.readInstalledPack('starter-pack', { home });
    assert.equal(stored.id, 'starter-pack');
    assert.equal(stored.contentHash, pack.contentHash);
    assert.equal(stored.items.length, 2);

    const ok = packs.verifyInstalledPack('starter-pack', { home });
    assert.equal(ok.ok, true, JSON.stringify(ok.errors));
    assert.equal(ok.installed, true);
    assert.equal(ok.hashVerified, true);
    assert.equal(ok.signatureStatus, 'unsigned');
    assert.equal(ok.version, '1.0.0');
    assert.deepEqual(ok.missing, []);
    assert.deepEqual(ok.modified, []);
    assert.deepEqual(ok.unexpected, []);

    const secretUnknown = packs.verifyInstalledPack('no-such-pack', { home });
    assert.equal(secretUnknown.ok, false);
    assert.match(secretUnknown.errors.join(' '), /pack directory missing/);

    // Export round-trips the stored pack.json.
    const out = path.join(home, 'export', 'starter.json');
    const exported = packs.exportInstalledPack('starter-pack', out, { home });
    assert.equal(exported.ok, true);
    assert.equal(exported.verification.ok, true);
    const reread = packs.readPack(out);
    assert.equal(reread.contentHash, pack.contentHash);
    assert.equal(packs.validatePack(reread, { home }).ok, true);

    // Tampered working file is detected.
    fs.appendFileSync(path.join(home, 'packs', 'starter-pack', 'skills', 'pack-skill', 'SKILL.md'), '\n# injected\n');
    const modified = packs.verifyInstalledPack('starter-pack', { home });
    assert.equal(modified.ok, false);
    assert.deepEqual(modified.modified, ['skills/pack-skill/SKILL.md']);
    assert.match(modified.errors.join(' '), /modified file/);

    // Reinstall restores exactly; deleting a file and adding an extra file are both detected.
    packs.installPack(pack, { home, force: true });
    assert.equal(packs.verifyInstalledPack('starter-pack', { home }).ok, true);
    fs.unlinkSync(path.join(home, 'packs', 'starter-pack', 'prompts', 'pack_prompt.md'));
    fs.mkdirSync(path.join(home, 'packs', 'starter-pack', 'extras'), { recursive: true });
    fs.writeFileSync(path.join(home, 'packs', 'starter-pack', 'extras', 'evil.txt'), 'x');
    const drift = packs.verifyInstalledPack('starter-pack', { home });
    assert.equal(drift.ok, false);
    assert.deepEqual(drift.missing, ['prompts/pack_prompt.md']);
    assert.deepEqual(drift.unexpected, ['extras/evil.txt']);

    // Signed pack with trusted key verifies as trusted; stored metadata mismatch is flagged.
    packs.installPack(pack, { home, force: true });
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const signed = packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' });
    packs.installPack(signed, { home, force: true });
    const vSigned = packs.verifyInstalledPack('starter-pack', { home });
    assert.equal(vSigned.ok, true, JSON.stringify(vSigned.errors));
    assert.equal(vSigned.signatureStatus, 'trusted');
    assert.equal(vSigned.trusted, true);
    assert.equal(vSigned.signed, true);

    // Tampering stored pack.json without updating contentHash fails validation.
    const storedPath = path.join(home, 'packs', 'starter-pack', 'pack.json');
    const badStored = JSON.parse(fs.readFileSync(storedPath, 'utf8'));
    badStored.items[0].files[0].content += '\nchanged in pack.json\n';
    fs.writeFileSync(storedPath, JSON.stringify(badStored, null, 2));
    const vTamperedMeta = packs.verifyInstalledPack('starter-pack', { home });
    assert.equal(vTamperedMeta.ok, false);
    assert.equal(vTamperedMeta.hashVerified, false);
    assert.match(vTamperedMeta.errors.join(' '), /contentHash mismatch/);

    // Missing stored pack.json cannot be verified/exported.
    fs.unlinkSync(storedPath);
    const vNoMeta = packs.verifyInstalledPack('starter-pack', { home });
    assert.equal(vNoMeta.ok, false);
    assert.match(vNoMeta.errors.join(' '), /no stored pack\.json/);
    assert.throws(() => packs.exportInstalledPack('starter-pack', path.join(home, 'x.json'), { home }), /no stored pack\.json/);

    // Version ordering (semver-like, prerelease below release).
    const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta', '1.0.0', '1.0.1', '1.2.0', '2.0.0-rc.1', '2.0.0', '10.0.0'];
    for (let i = 0; i < order.length - 1; i++) {
      assert.ok(packs.compareVersions(order[i], order[i + 1]) < 0, order[i] + ' < ' + order[i + 1]);
      assert.ok(packs.compareVersions(order[i + 1], order[i]) > 0, order[i + 1] + ' > ' + order[i]);
    }
    assert.equal(packs.compareVersions('1.0', '1.0.0'), 0);
    assert.equal(packs.compareVersions('v2.0.0', '2.0.0+build'), 0);
    assert.equal(packs.compareVersions('not-a-version', '1.0.0'), -1);
  } finally {
    restore();
    rmDir(home);
  }
});

test('remote pack outdated/upgrade: dry-run, version upgrade, downgrade protection, force, not-in-catalog', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p118b-'));
  const restore = withHome(home);
  let srv;
  try {
    const v1 = buildStarter('1.0.0', 'notes v1');
    const v2 = buildStarter('1.1.0', 'notes v2');
    const state = {
      routes: {
        '/index.json': { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: v1.id, name: v1.name, version: v1.version, author: 'Marina Team', url: 'packs/starter.json', sha256: v1.contentHash }] },
        '/packs/starter.json': v1,
      },
    };
    srv = await startServer(() => state);
    const config = { catalog: { packRemoteUrl: srv.base + '/index.json', allowRemote: true } };

    await packRemote.syncPackIndex({ config, home });
    assert.equal(packs.listInstalledPacks({ home }).length, 0);
    await packRemote.installRemotePack('starter-pack', { config, home });
    assert.equal(packs.verifyInstalledPack('starter-pack', { home }).ok, true);

    const upToDate = packRemote.outdatedPacks({ config, home });
    assert.equal(upToDate.ok, true);
    assert.equal(upToDate.totalInstalled, 1);
    assert.equal(upToDate.outdated.length, 0);
    assert.equal(upToDate.packs[0].status, 'up-to-date');
    assert.equal(upToDate.packs[0].installed, '1.0.0');
    assert.equal(upToDate.packs[0].latest, '1.0.0');

    // New remote release: cached listing stays stale until refreshed.
    state.routes = {
      '/index.json': { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: v2.id, name: v2.name, version: v2.version, author: 'Marina Team', url: 'packs/starter.json', sha256: v2.contentHash }] },
      '/packs/starter.json': v2,
    };
    const cached = packRemote.outdatedPacks({ config, home });
    assert.equal(cached.outdated.length, 0, 'cached index is not re-fetched without refresh');
    await packRemote.syncPackIndex({ config, home, force: true });
    const stale = packRemote.outdatedPacks({ config, home });
    assert.equal(stale.outdated.length, 1);
    assert.equal(stale.packs[0].status, 'update-available');
    assert.equal(stale.packs[0].latest, '1.1.0');

    const dry = await packRemote.upgradeRemotePack('starter-pack', { config, home, dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.updated, false);
    assert.equal(dry.wouldUpdate, true);
    assert.equal(dry.previousVersion, '1.0.0');
    assert.equal(dry.latest, '1.1.0');
    assert.equal(packs.readInstalledPack('starter-pack', { home }).version, '1.0.0');

    const upgraded = await packRemote.upgradeRemotePack('starter-pack', { config, home });
    assert.equal(upgraded.ok, true);
    assert.equal(upgraded.installed, true);
    assert.equal(upgraded.updated, true);
    assert.equal(upgraded.previousVersion, '1.0.0');
    assert.equal(upgraded.version, '1.1.0');
    const stored = packs.readInstalledPack('starter-pack', { home });
    assert.equal(stored.version, '1.1.0');
    assert.equal(stored.contentHash, v2.contentHash);
    assert.match(fs.readFileSync(path.join(home, 'packs', 'starter-pack', 'skills', 'pack-skill', 'notes.md'), 'utf8'), /notes v2/);
    assert.equal(packs.verifyInstalledPack('starter-pack', { home }).ok, true);

    const again = await packRemote.upgradeRemotePack('starter-pack', { config, home });
    assert.equal(again.ok, true);
    assert.equal(again.updated, false);
    assert.equal(again.reason, 'up-to-date');

    // Older remote version does not downgrade unless forced.
    state.routes = {
      '/index.json': { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: v1.id, name: v1.name, version: v1.version, author: 'Marina Team', url: 'packs/starter.json', sha256: v1.contentHash }] },
      '/packs/starter.json': v1,
    };
    await packRemote.syncPackIndex({ config, home, force: true });
    const older = await packRemote.upgradeRemotePack('starter-pack', { config, home });
    assert.equal(older.updated, false);
    assert.equal(older.reason, 'installed-version-newer');
    assert.equal(packs.readInstalledPack('starter-pack', { home }).version, '1.1.0');
    const forced = await packRemote.upgradeRemotePack('starter-pack', { config, home, force: true });
    assert.equal(forced.updated, true);
    assert.equal(forced.previousVersion, '1.1.0');
    assert.equal(forced.version, '1.0.0');

    // Installed pack absent from remote catalog is reported, not upgraded.
    const orphan = packs.buildPack({ id: 'orphan-pack', name: 'Orphan', version: '0.1.0', items: [{ type: 'prompt', id: 'orphan_prompt', template: 'hi' }] });
    packs.installPack(orphan, { home });
    const withOrphan = packRemote.outdatedPacks({ config, home });
    assert.equal(withOrphan.ok, true);
    const orphanRow = withOrphan.packs.find((p) => p.id === 'orphan-pack');
    assert.equal(orphanRow.status, 'not-in-catalog');
    assert.equal(orphanRow.updateAvailable, false);
    await assert.rejects(() => packRemote.upgradeRemotePack('missing-pack', { config, home }), /not found in catalog/);
  } finally {
    if (srv) await srv.close();
    restore();
    rmDir(home);
  }
});

test('CLI pack inspect / export / outdated / upgrade', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p118c-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  delete env.MARINA_ALLOW_REMOTE_PACKS;
  delete env.MARINA_PACK_CATALOG_URL;
  const run = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: proj, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* ignore */ } reject(new Error('CLI timed out: ' + args.join(' '))); }, 30000);
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
  const v1 = buildStarter('1.0.0', 'notes v1');
  const v2 = buildStarter('1.2.0', 'notes v2');
  const state = {
    routes: {
      '/index.json': { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: v1.id, name: v1.name, version: v1.version, author: 'Marina Team', url: 'packs/starter.json', sha256: v1.contentHash }] },
      '/packs/starter.json': v1,
    },
  };
  let srv;
  try {
    srv = await startServer(() => state);
    const packFile = path.join(root, 'starter-v1.json');
    packs.writePackFile(v1, packFile);
    const install = await run(['pack', 'install', packFile, '--json']);
    assert.equal(install.status, 0, install.stderr);
    assert.equal(JSON.parse(install.stdout).installed, true);

    const inspect = await run(['pack', 'inspect', 'starter-pack', '--json']);
    assert.equal(inspect.status, 0, inspect.stderr + inspect.stdout);
    const ij = JSON.parse(inspect.stdout);
    assert.equal(ij.ok, true);
    assert.equal(ij.version, '1.0.0');
    assert.equal(ij.hashVerified, true);

    fs.writeFileSync(path.join(home, 'packs', 'starter-pack', 'skills', 'pack-skill', 'notes.md'), 'tampered\n');
    const drift = await run(['pack', 'inspect', 'starter-pack']);
    assert.equal(drift.status, 1);
    assert.match(drift.stdout, /DRIFT/);
    assert.match(drift.stdout, /modified: skills\/pack-skill\/notes\.md/);
    const restoreInstall = await run(['pack', 'install', packFile, '--force', '--json']);
    assert.equal(restoreInstall.status, 0, restoreInstall.stderr);

    const exportedFile = path.join(root, 'exported.json');
    const exported = await run(['pack', 'export', 'starter-pack', exportedFile]);
    assert.equal(exported.status, 0, exported.stderr + exported.stdout);
    assert.equal(packs.validatePack(packs.readPack(exportedFile), { home }).ok, true);

    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify({
      version: 1, projectDir: proj,
      catalog: { packRemoteUrl: srv.base + '/index.json', allowRemote: false },
    }, null, 2));

    const outdated0 = await run(['pack', 'outdated', '--allow-remote', '--json']);
    assert.equal(outdated0.status, 0, outdated0.stderr + outdated0.stdout);
    const oj0 = JSON.parse(outdated0.stdout);
    assert.equal(oj0.outdated.length, 0);
    assert.equal(oj0.packs[0].status, 'up-to-date');

    state.routes = {
      '/index.json': { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: v2.id, name: v2.name, version: v2.version, author: 'Marina Team', url: 'packs/starter.json', sha256: v2.contentHash }] },
      '/packs/starter.json': v2,
    };
    const outdated1 = await run(['pack', 'outdated', '--allow-remote', '--refresh', '--json']);
    assert.equal(outdated1.status, 0, outdated1.stderr + outdated1.stdout);
    const oj1 = JSON.parse(outdated1.stdout);
    assert.equal(oj1.outdated.length, 1);
    assert.equal(oj1.packs[0].latest, '1.2.0');

    const dry = await run(['pack', 'upgrade', 'starter-pack', '--allow-remote', '--refresh', '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr + dry.stdout);
    assert.match(dry.stdout, /would upgrade pack starter-pack from 1\.0\.0 to 1\.2\.0/);
    assert.equal(packs.readInstalledPack('starter-pack', { home }).version, '1.0.0');

    const up = await run(['pack', 'upgrade', 'starter-pack', '--allow-remote', '--refresh', '--json']);
    assert.equal(up.status, 0, up.stderr + up.stdout);
    const uj = JSON.parse(up.stdout);
    assert.equal(uj.updated, true);
    assert.equal(uj.previousVersion, '1.0.0');
    assert.equal(uj.version, '1.2.0');
    assert.equal(packs.readInstalledPack('starter-pack', { home }).version, '1.2.0');
    assert.equal(packs.verifyInstalledPack('starter-pack', { home }).ok, true);

    const noop = await run(['pack', 'upgrade', 'starter-pack', '--allow-remote', '--refresh']);
    assert.equal(noop.status, 0, noop.stderr + noop.stdout);
    assert.match(noop.stdout, /up-to-date/);
  } finally {
    if (srv) await srv.close();
    rmDir(root);
  }
});
