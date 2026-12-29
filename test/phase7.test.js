'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('CLI init --enable enables requested adapters and rejects unknown ids', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-init-'));
  try {
    const r = spawnSync(process.execPath, [BIN, 'init', '--enable', 'file-tools,code-tools'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'marina.config.json'), 'utf8'));
    assert.equal(cfg.adapters['file-tools'].enabled, true);
    assert.equal(cfg.adapters['code-tools'].enabled, true);
    assert.equal(cfg.adapters.filesystem.enabled, true);
    assert.deepEqual(cfg.adapters.filesystem.roots.map((r) => fs.realpathSync(r)), [fs.realpathSync(dir)]);

    // Refuses to overwrite without --force.
    const r2 = spawnSync(process.execPath, [BIN, 'init', '--enable', 'git'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r2.status, 0);
    assert.match(r2.stdout, /already exists/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'marina.config.json'), 'utf8')).adapters.git, undefined);

    // Unknown adapter id fails loudly.
    const r3 = spawnSync(process.execPath, [BIN, 'init', '--force', '--enable', 'nope'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r3.status, 1);
    assert.match(r3.stderr, /unknown adapter id/);

    // No GPL adapter ships with Marina: the former serena manifest is gone, so
    // enabling it is now an unknown-id error like any other removed adapter.
    const r4 = spawnSync(process.execPath, [BIN, 'init', '--force', '--enable', 'serena'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r4.status, 1, r4.stderr);
    assert.match(r4.stderr, /unknown adapter id/);
  } finally {
    rmDir(dir);
  }
});

test('package metadata includes docs for publishing', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.name, 'marina-mcp');
  assert.ok(pkg.files.includes('CHANGELOG.md'));
  assert.ok(pkg.files.includes('CODE_OF_CONDUCT.md'));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'CHANGELOG.md')));
});
