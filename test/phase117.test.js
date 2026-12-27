'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const packRemote = require('../src/packRemote');
const packs = require('../src/packs');
const signing = require('../src/signing');
const bundles = require('../src/bundles');
const { validateConfig } = require('../src/config');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function starterPack(overrides = {}) {
  return packs.buildPack({
    id: 'starter-pack', name: 'Starter Pack', version: '1.2.0', author: 'Marina Team', description: 'Remote starter pack',
    tags: ['starter', 'marina'],
    items: [
      { type: 'skill', id: 'remote-skill', files: [
        { path: 'SKILL.md', content: '---\nname: remote-skill\ndescription: Remote pack skill\n---\n\n# Remote Skill\nUse from a fetched pack.\n' },
        { path: 'notes.md', content: 'remote notes\n' },
      ] },
      { type: 'prompt', id: 'remote_prompt', description: 'Remote pack prompt', arguments: [{ name: 'topic', description: 'Topic' }], template: 'Remote hello {{topic}}.' },
    ],
    ...overrides,
  });
}
function startServer(routes) {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    const url = new URL(req.url, 'http://127.0.0.1');
    const payload = routes[url.pathname];
    if (payload == null) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{}'); return; }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    server, hits: () => hits,
    url: (p) => 'http://127.0.0.1:' + server.address().port + p,
    close: () => new Promise((r) => server.close(r)),
  })));
}
function withHomeEnv(home) {
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}

test('remote pack catalog: unsigned sync, relative URL install, hash pin, cache, tampered pack rejection', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p117a-'));
  const restore = withHomeEnv(home);
  let srv;
  try {
    const pack = starterPack();
    const index = {
      schema: packRemote.PACK_INDEX_SCHEMA, name: 'Unsigned test catalog',
      packs: [{ id: pack.id, name: pack.name, version: pack.version, author: pack.author, url: 'packs/starter.json', sha256: pack.contentHash, tags: pack.tags }],
    };
    srv = await startServer({ '/index.json': index, '/packs/starter.json': pack });
    const url = srv.url('/index.json');
    const config = { catalog: { packRemoteUrl: url, allowRemote: true } };
    await assert.rejects(() => packRemote.syncPackIndex({ config: { catalog: { packRemoteUrl: url, allowRemote: false } }, home }), /access is disabled/);

    const sync = await packRemote.syncPackIndex({ config, home });
    assert.equal(sync.ok, true, JSON.stringify(sync.errors));
    assert.equal(sync.cached, false);
    assert.equal(sync.envelopeSignature.status, 'unsigned');
    assert.equal(sync.entries.length, 1);
    assert.equal(sync.entries[0].valid, true);
    assert.equal(sync.entries[0].accepted, true);
    assert.match(sync.entries[0].url, /\/packs\/starter\.json$/);
    const hitsAfterSync = srv.hits();

    const cached = packRemote.listPackIndex({ config, home });
    assert.equal(cached.ok, true);
    assert.equal(cached.cached, true);
    assert.equal(srv.hits(), hitsAfterSync, 'cached index listing must not refetch');

    const wrongPin = await packRemote.syncPackIndex({ config, home, force: true, sha256: '0'.repeat(64) });
    assert.equal(wrongPin.ok, false);
    assert.equal(wrongPin.entries[0].accepted, false);
    assert.ok(wrongPin.errors.some((e) => /content hash mismatch/.test(e)));

    const installed = await packRemote.installRemotePack('starter-pack', { config, home });
    assert.equal(installed.ok, true);
    assert.deepEqual(installed.items.skills, ['remote-skill']);
    assert.deepEqual(installed.items.prompts, ['remote_prompt']);
    assert.ok(fs.existsSync(path.join(home, 'packs', 'starter-pack', 'skills', 'remote-skill', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(home, 'packs', 'starter-pack', 'prompts', 'remote_prompt.md')));
    const list = packs.listInstalledPacks({ home });
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'starter-pack');
  } finally {
    if (srv) await srv.close();
    restore();
    rmDir(home);
  }
});

test('remote pack catalog: signed envelope trusted / required / tampered, duplicate entries, packs signature policy', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p117b-'));
  const restore = withHomeEnv(home);
  let srv; let srv2;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const pack = starterPack();
    const signedPack = packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' });
    const baseIndex = { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: pack.id, name: pack.name, version: pack.version, author: 'Marina Team', url: 'packs/starter.json', sha256: pack.contentHash }] };
    const signedIndex = packRemote.signPackIndex(baseIndex, pair.privateKeyPem, { publisher: 'Marina Team' });
    srv = await startServer({ '/index.json': signedIndex, '/packs/starter.json': signedPack });
    const url = srv.url('/index.json');
    const config = { catalog: { packRemoteUrl: url, allowRemote: true, packRequireRemoteSignature: true } };
    const sync = await packRemote.syncPackIndex({ config, home });
    assert.equal(sync.ok, true, JSON.stringify(sync.errors));
    assert.equal(sync.envelopeSignature.status, 'trusted');
    assert.equal(sync.envelopeSignature.trusted, true);
    const installed = await packRemote.installRemotePack('starter-pack', { config, home });
    assert.equal(installed.installed, true);
    assert.equal(installed.trusted, true, 'pack signature itself is trusted');

    // Tampered envelope: change an entry after signing.
    const tampered = JSON.parse(JSON.stringify(signedIndex));
    tampered.packs[0].version = '9.9.9';
    srv2 = await startServer({ '/index.json': tampered, '/packs/starter.json': signedPack });
    const cfg2 = { catalog: { packRemoteUrl: srv2.url('/index.json'), allowRemote: true, packRequireRemoteSignature: true } };
    const bad = await packRemote.syncPackIndex({ config: cfg2, home, force: true });
    assert.equal(bad.ok, false);
    assert.equal(bad.envelopeSignature.status, 'invalid');
    assert.equal(bad.entries[0].accepted, false);
    await assert.rejects(() => packRemote.installRemotePack('starter-pack', { config: cfg2, home }), /envelope|signature/);

    // Duplicate ids inside one index: second entry invalid at validation level.
    const dup = packRemote.validatePackIndex({ schema: packRemote.PACK_INDEX_SCHEMA, packs: [
      { id: 'dup-pack', name: 'Dup', version: '1.0.0', url: 'https://example.test/a.json' },
      { id: 'dup-pack', name: 'Dup2', version: '2.0.0', url: 'https://example.test/b.json' },
    ] }, { home, url: 'https://example.test/index.json' });
    assert.equal(dup.ok, false);
    assert.equal(dup.entries[0].valid, true);
    assert.equal(dup.entries[1].valid, false);
    assert.match(dup.entries[1].errors.join(' '), /duplicate pack id/);
  } finally {
    if (srv) await srv.close();
    if (srv2) await srv2.close();
    restore();
    rmDir(home);
  }
});

test('remote pack config validation + bundle scrubbing of pack catalog settings', () => {
  assert.equal(validateConfig({ catalog: { packRemoteUrl: 'https://example.test/packs.json', packRemoteSha256: 'a'.repeat(64), packRequireRemoteSignature: true } }).ok, true);
  assert.equal(validateConfig({ catalog: { packRemoteSha256: 'nope' } }).ok, false);
  assert.equal(validateConfig({ catalog: { packRequireRemoteSignature: 'yes' } }).ok, false);
  assert.equal(validateConfig({ catalog: { packRemoteUrl: 42 } }).ok, false);

  const bundles = require('../src/bundles');
  const bundle = bundles.buildBundle({
    config: {
      version: 1, projectDir: '/tmp/proj', mode: 'editing', adapters: {},
      catalog: { packRemoteUrl: 'https://user:pass@packs.example.test/index.json?token=secret', packRemoteSha256: 'c'.repeat(64), packRequireRemoteSignature: true, allowRemote: true },
    },
    name: 'Pack Catalog Profile',
  });
  const raw = JSON.stringify(bundle);
  assert.ok(!raw.includes('pass'));
  assert.ok(!raw.includes('token=secret'));
  assert.equal(bundle.profile.catalog.packRemoteUrl, 'https://packs.example.test/index.json');
  assert.equal(bundle.profile.catalog.packRequireRemoteSignature, true);
  assert.equal(bundle.profile.catalog.packRemoteSha256, 'c'.repeat(64));
});

test('CLI remote packs: sync / require-signature / install-remote / list', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p117c-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  delete env.MARINA_ALLOW_REMOTE_PACKS;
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
    const pack = starterPack();
    const index = { schema: packRemote.PACK_INDEX_SCHEMA, packs: [{ id: pack.id, name: pack.name, version: pack.version, author: 'Marina Team', url: 'packs/starter.json', sha256: pack.contentHash }] };
    srv = await startServer({ '/index.json': index, '/packs/starter.json': pack });
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify({
      version: 1, projectDir: proj,
      catalog: { packRemoteUrl: srv.url('/index.json'), allowRemote: false },
    }, null, 2));

    const denied = await run(['pack', 'sync', '--json']);
    assert.equal(denied.status, 1);
    assert.match(denied.stderr, /remote pack catalog access is disabled/);

    const sync = await run(['pack', 'sync', '--allow-remote', '--json']);
    assert.equal(sync.status, 0, sync.stderr + sync.stdout);
    const sj = JSON.parse(sync.stdout);
    assert.equal(sj.ok, true);
    assert.equal(sj.entries.length, 1);
    assert.equal(sj.entries[0].id, 'starter-pack');

    const reqSig = await run(['pack', 'sync', '--allow-remote', '--require-signature', '--force']);
    assert.equal(reqSig.status, 1);
    assert.match(reqSig.stdout + reqSig.stderr, /requires a trusted publisher signature/);

    const install = await run(['pack', 'install-remote', 'starter-pack', '--allow-remote']);
    assert.equal(install.status, 0, install.stderr + install.stdout);
    assert.match(install.stdout, /installed remote pack starter-pack/);
    assert.ok(fs.existsSync(path.join(home, 'packs', 'starter-pack', 'skills', 'remote-skill', 'SKILL.md')));

    const list = await run(['pack', 'list', '--json']);
    assert.equal(list.status, 0, list.stderr);
    assert.equal(JSON.parse(list.stdout).packs.length, 1);
  } finally {
    if (srv) await srv.close();
    rmDir(root);
  }
});
