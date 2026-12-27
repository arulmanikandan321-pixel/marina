'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyContextExport } = require('../src/contextExport');
const { writeFileAtomicSync } = require('../src/atomicWrite');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function plantDanglingSymlink(linkPath, outsideTarget) {
  try { fs.symlinkSync(outsideTarget, linkPath, 'file'); return true; } catch (_) { return false; }
}

test('atomic writer: pre-planted predictable tmp symlink cannot redirect writes (random tmp name)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86a-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86out-'));
  const target = path.join(dir, 'config.json');
  const outsideTarget = path.join(outside, 'evil.json');
  const planted = plantDanglingSymlink(target + '.' + process.pid + '.tmp', outsideTarget);
  try {
    writeFileAtomicSync(target, JSON.stringify({ ok: true }) + '\n');
    assert.equal(fs.readFileSync(target, 'utf8'), JSON.stringify({ ok: true }) + '\n');
    assert.ok(!fs.existsSync(outsideTarget), 'outside target not created via planted tmp symlink');
    if (planted) assert.ok(fs.lstatSync(target + '.' + process.pid + '.tmp').isSymbolicLink(), 'planted link left untouched and unused');
    const leftovers = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert.equal(leftovers.length, planted ? 1 : 0, 'no leftover random temp files');
  } finally { rmDir(dir); rmDir(outside); }
});

test('context export: pre-planted dangling tmp symlink cannot redirect the write outside', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86b-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86bout-'));
  const out = path.join(dir, 'opencode.json');
  const outsideTarget = path.join(outside, 'evil.json');
  if (!plantDanglingSymlink(out + '.' + process.pid + '.tmp', outsideTarget)) { t.skip('symlink creation not permitted'); rmDir(dir); rmDir(outside); return; }
  try {
    applyContextExport('opencode-full', { out, cwd: dir });
    assert.ok(!fs.existsSync(outsideTarget), 'outside file not created');
    const parsed = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.ok(parsed.mcp && parsed.mcp.servers && parsed.mcp.servers.marina, 'config written normally');
  } finally { rmDir(dir); rmDir(outside); }
});

test('global memory store: symlinked memory.json is not read; tmp symlink plant cannot redirect save', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86home-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86memout-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const mem = require('../src/own/memory');
    const secretStore = path.join(outside, 'secret.json');
    fs.writeFileSync(secretStore, JSON.stringify([{ id: 'x', title: 'OUTSIDE_GLOBAL_TITLE', content: 'OUTSIDE_SECRET', tags: [], createdAt: '2025-01-01', updatedAt: '2025-01-01' }]), 'utf8');
    if (!plantDanglingSymlink(path.join(home, 'memory.json'), secretStore)) { t.skip('symlink creation not permitted'); return; }
    assert.deepEqual(mem.listNotes(), [], 'symlinked global store reads as empty (no outside notes leak)');

    // Replace with a fresh store, then plant a dangling tmp symlink at the old predictable name.
    fs.unlinkSync(path.join(home, 'memory.json'));
    const outsideTarget = path.join(outside, 'evil-memory.json');
    const planted = plantDanglingSymlink(path.join(home, 'memory.json.' + process.pid + '.tmp'), outsideTarget);
    mem.saveNote({ title: 'Note', content: 'hello world' });
    assert.ok(!fs.existsSync(outsideTarget), 'outside target not created via planted tmp symlink');
    assert.equal(mem.listNotes().length, 1, 'note saved normally');
    if (planted) fs.unlinkSync(path.join(home, 'memory.json.' + process.pid + '.tmp'));
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home); rmDir(outside);
  }
});

test('router config persist: pre-planted dangling tmp symlink cannot redirect write', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86d-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86dout-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  fs.writeFileSync(cfgPath, JSON.stringify(defaultConfig(dir), null, 2));
  const outsideTarget = path.join(outside, 'evil-config.json');
  if (!plantDanglingSymlink(cfgPath + '.' + process.pid + '.tmp', outsideTarget)) { t.skip('symlink creation not permitted'); rmDir(dir); rmDir(outside); return; }
  const marina = new Marina(defaultConfig(dir), { projectDir: dir, configPath: cfgPath, log: () => {} });
  try {
    const ok = marina._persistConfig((raw) => { raw.probe = 'dangling-write'; });
    assert.equal(ok, true);
    assert.ok(!fs.existsSync(outsideTarget), 'outside target not created');
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).probe, 'dangling-write');
  } finally { rmDir(dir); rmDir(outside); }
});

test('projects registry: pre-planted tmp symlink cannot overwrite an outside victim', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86prhome-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p86prout-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const projects = require('../src/projects');
    const victim = path.join(outside, 'victim.json');
    fs.writeFileSync(victim, 'VICTIM CONTENT', 'utf8');
    const registry = path.join(home, 'projects.json');
    // Pre-plant the predictable existing-style tmp name an attacker might guess.
    const planted1 = plantDanglingSymlink(registry + '.' + process.pid + '.tmp', victim);
    const projDir = path.join(outside, 'projdir');
    fs.mkdirSync(projDir, { recursive: true });
    projects.add(projDir);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'VICTIM CONTENT', 'victim untouched');
    assert.ok(projects.list().length >= 1, 'registry saved');
    if (planted1) fs.unlinkSync(registry + '.' + process.pid + '.tmp');
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home); rmDir(outside);
  }
});
