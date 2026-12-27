'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const { writeFileAtomicSync } = require('../src/atomicWrite');
const rel = require('../src/lspReleases');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('atomic writer: attacker mkdtemp dir with dangling out symlink fails closed (outside target never created)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89a-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89out-'));
  const attackerDir = path.join(dir, 'attacker-dir');
  fs.mkdirSync(attackerDir);
  const outsideTarget = path.join(outside, 'never.json');
  let planted = true;
  try { fs.symlinkSync(outsideTarget, path.join(attackerDir, 'out'), 'file'); } catch (_) { planted = false; }
  if (!planted) { rmDir(dir); rmDir(outside); return; }
  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = () => attackerDir;
  try {
    const target = path.join(dir, 'state.json');
    assert.throws(() => writeFileAtomicSync(target, '{"escaped":true}\n'), /temp path already exists|unsafe temp/);
    assert.ok(!fs.existsSync(outsideTarget), 'outside dangling target was not created');
    assert.ok(!fs.existsSync(target), 'target was not replaced by a symlink');
  } finally {
    fs.mkdtempSync = origMkdtemp;
    rmDir(dir);
    rmDir(outside);
  }
});

test('atomic writer: attacker mkdtemp dir with out as a directory fails closed and cleans up', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89b-'));
  const attackerDir = path.join(dir, 'attacker-dir');
  fs.mkdirSync(attackerDir);
  fs.mkdirSync(path.join(attackerDir, 'out'));
  const origMkdtemp = fs.mkdtempSync;
  fs.mkdtempSync = () => attackerDir;
  try {
    const target = path.join(dir, 'state.json');
    assert.throws(() => writeFileAtomicSync(target, 'data'), /temp path already exists|unsafe temp/);
    assert.ok(!fs.existsSync(target));
  } finally {
    fs.mkdtempSync = origMkdtemp;
    rmDir(dir);
  }
});

test('downloadHttp: attacker mkdtemp dir with dangling out symlink rejects without creating the outside target', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89c-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89cout-'));
  const attackerDir = path.join(dir, 'attacker-part');
  fs.mkdirSync(attackerDir);
  const outsideTarget = path.join(outside, 'escaped.bin');
  let planted = true;
  try { fs.symlinkSync(outsideTarget, path.join(attackerDir, 'out'), 'file'); } catch (_) { planted = false; }
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end('PAYLOAD'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const origMkdtemp = fs.mkdtempSync;
  try {
    if (!planted) return;
    const port = server.address().port;
    const dest = path.join(dir, 'download.bin');
    fs.mkdtempSync = () => attackerDir;
    await assert.rejects(
      rel.downloadHttp('http://127.0.0.1:' + port + '/file', dest, { allowHttp: true, timeoutMs: 5000 }),
      /cannot prepare download target|temp path already exists/,
    );
    assert.ok(!fs.existsSync(outsideTarget), 'outside dangling target was not created');
    assert.ok(!fs.existsSync(dest), 'destination was not created');
  } finally {
    fs.mkdtempSync = origMkdtemp;
    await new Promise((r) => server.close(r));
    rmDir(dir);
    rmDir(outside);
  }
});

test('downloadHttp still downloads normally after hardening', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89d-'));
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end('HELLO-ATOMIC'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const dest = path.join(dir, 'sub', 'file.bin');
    const res = await rel.downloadHttp('http://127.0.0.1:' + server.address().port + '/file', dest, { allowHttp: true, timeoutMs: 5000 });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'HELLO-ATOMIC');
    assert.equal(res.bytes, 'HELLO-ATOMIC'.length);
    const leftovers = fs.readdirSync(path.dirname(dest)).filter((f) => f.startsWith('.marina-part-'));
    assert.deepEqual(leftovers, [], 'no temp dirs left after success');
  } finally {
    await new Promise((r) => server.close(r));
    rmDir(dir);
  }
});

test('installReleasePackage rejects traversal in id and commandName', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89e-'));
  const outside = path.join(root, 'victim-dir');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep', 'utf8');
  try {
    await assert.rejects(
      rel.installReleasePackage({ id: '../../victim-dir', url: 'https://example.invalid/x.zip', root: path.join(root, 'home') }),
      /invalid release id/,
    );
    await assert.rejects(
      rel.installReleasePackage({ id: 'goodid', commandName: '../../escaped', url: 'https://example.invalid/x.zip', root: path.join(root, 'home') }),
      /invalid release commandName/,
    );
    assert.ok(fs.existsSync(path.join(outside, 'keep.txt')), 'outside directory untouched');
  } finally {
    rmDir(root);
  }
});

test('writeWrapper rejects traversal in commandName', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89f-'));
  try {
    assert.throws(() => rel.writeWrapper(path.join(root, 'home'), '../../escaped', '/bin/true', 'win32'), /invalid wrapper command name/);
    assert.throws(() => rel.writeWrapper(path.join(root, 'home'), 'a/b', '/bin/true', 'win32'), /invalid wrapper command name/);
    const ok = rel.writeWrapper(path.join(root, 'home'), 'my-lsp', '/bin/true', 'linux');
    assert.ok(fs.existsSync(ok) && !fs.lstatSync(ok).isSymbolicLink());
  } finally {
    rmDir(root);
  }
});

test('CLI init replaces a dangling symlink at marina.config.json without creating the outside target', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89g-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p89ghome-'));
  const outsideTarget = path.join(dir, 'outside', 'never-config.json');
  let planted = true;
  try { fs.symlinkSync(outsideTarget, path.join(dir, 'marina.config.json'), 'file'); } catch (_) { planted = false; }
  try {
    if (!planted) return;
    const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'bin', 'marina.js'), 'init'], {
      cwd: dir,
      env: { ...process.env, MARINA_HOME: home },
      encoding: 'utf8',
      timeout: 30000,
    });
    assert.match(out, /Created /);
    assert.ok(!fs.existsSync(outsideTarget), 'outside dangling target not created');
    const st = fs.lstatSync(path.join(dir, 'marina.config.json'));
    assert.ok(st.isFile() && !st.isSymbolicLink(), 'config is now a regular file');
    JSON.parse(fs.readFileSync(path.join(dir, 'marina.config.json'), 'utf8'));
  } finally {
    rmDir(dir);
    rmDir(home);
  }
});
