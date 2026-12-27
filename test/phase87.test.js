'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeFileAtomicSync } = require('../src/atomicWrite');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('atomic writer: failure cleanup leaves no temp dir/file behind and throws', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p87a-'));
  try {
    const targetDir = path.join(dir, 'target-is-dir');
    fs.mkdirSync(targetDir);
    assert.throws(() => writeFileAtomicSync(targetDir, 'data'), /EPERM|EISDIR|EACCES/);
    const leftovers = fs.readdirSync(dir).filter((f) => f.startsWith('.marina-tmp-'));
    assert.deepEqual(leftovers, [], 'no temp directories left after failure');
  } finally { rmDir(dir); }
});

test('atomic writer: mode option is applied on POSIX and safely ignored on Windows', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p87b-'));
  try {
    const target = path.join(dir, 'script.sh');
    const body = '#!/bin/sh\necho hi\n';
    writeFileAtomicSync(target, body, { encoding: 'utf8', mode: 0o755 });
    assert.equal(fs.readFileSync(target, 'utf8'), body);
    const mode = fs.statSync(target).mode & 0o777;
    if (process.platform === 'win32') {
      assert.equal(mode & 0o222, 0o222, 'Windows chmod is a read-only flag; file stays writable');
    } else {
      assert.equal(mode, 0o755, 'POSIX chmod applies the requested mode');
    }
  } finally { rmDir(dir); }
});

test('dashboard global-config save: pre-planted dangling tmp symlink cannot redirect the write', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p87home-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p87proj-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p87out-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfgPath = path.join(proj, 'marina.config.json');
    const cfg = defaultConfig(proj);
    cfg.audit = { enabled: false };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const marina = new Marina(cfg, { projectDir: proj, configPath: cfgPath, log: () => {} });
    await marina.init();
    const dash = await startDashboard(marina, { port: 0 });
    const gp = path.join(home, 'marina.config.json');
    const outsideTarget = path.join(outside, 'evil-global.json');
    let planted = true;
    try { fs.symlinkSync(outsideTarget, gp + '.' + process.pid + '.tmp', 'file'); } catch (_) { planted = false; }
    const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    try {
      if (!planted) { t.skip('symlink creation not permitted'); return; }
      const res = await post('/api/config/global', { config: { ...cfg, version: 1 } });
      assert.equal(res.status, 200, 'global config saved: ' + await res.clone().text());
      assert.ok(!fs.existsSync(outsideTarget), 'outside target not created via planted tmp symlink');
      const written = JSON.parse(fs.readFileSync(gp, 'utf8'));
      assert.equal(written.version, 1);
    } finally { await dash.close(); marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home); rmDir(proj); rmDir(outside);
  }
});
