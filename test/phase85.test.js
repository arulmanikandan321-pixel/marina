'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function linkInto(target, linkPath) {
  try { fs.linkSync(target, linkPath); return true; } catch (_) { return false; }
}
function symlinkInto(target, linkPath, type) {
  try { fs.symlinkSync(target, linkPath, type); return true; } catch (_) { return false; }
}

test('context export: symlink to an in-project hardlink is refused (hardlink guard not bypassed)', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p85proj-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p85out-'));
  const victim = path.join(outside, 'victim.json');
  fs.writeFileSync(victim, JSON.stringify({ outsideKey: 'VICTIM' }), 'utf8');
  const hl = path.join(dir, 'hl-in.json');
  const sym = path.join(dir, 'opencode.json');
  if (!linkInto(victim, hl) || !symlinkInto(hl, sym, 'file')) {
    t.skip('hardlink/symlink creation not permitted');
    rmDir(dir); rmDir(outside); return;
  }
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const res = await post('/api/contexts/export', { name: 'opencode-full', write: true });
    const text = await res.text();
    assert.equal(res.status, 400, 'symlink -> in-project hardlink refused: ' + res.status + ' ' + text.slice(0, 120));
    assert.ok(!text.includes('VICTIM'), 'outside inode content not merged/leaked');
    assert.equal(fs.readFileSync(victim, 'utf8'), JSON.stringify({ outsideKey: 'VICTIM' }), 'outside inode untouched');
  } finally { await dash.close(); marina.stop(); rmDir(dir); rmDir(outside); }
});

test('memory: hardlinked .md file is not listed and read/write are refused', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p85mem-'));
  const projDir = path.join(home, 'proj');
  const memDir = path.join(projDir, '.marina', 'memory');
  fs.mkdirSync(memDir, { recursive: true });
  const outside = path.join(home, 'secret.md');
  fs.writeFileSync(outside, '# Secret Title\nLEAK-MARKER body\n', 'utf8');
  const hard = path.join(memDir, 'hard.md');
  if (!linkInto(outside, hard)) { t.skip('hardlink creation not permitted'); rmDir(home); return; }
  let aliasLinked = symlinkInto(hard, path.join(memDir, 'alias.md'), 'file');
  try {
    const mem = require('../src/own/memory');
    const listed = mem.listProjectMemories(projDir);
    assert.deepEqual(listed.entries, [], 'hardlinked memory file excluded from listing');
    assert.throws(() => mem.readProjectMemory(projDir, 'hard'), /escapes project memory directory/, 'read refused');
    assert.throws(() => mem.writeProjectMemory(projDir, 'hard', '# overwrite\n'), /escapes project memory directory/, 'write refused');
    assert.throws(() => mem.deleteProjectMemory(projDir, 'hard'), /escapes project memory directory/, 'delete refused');
    if (aliasLinked) {
      assert.throws(() => mem.readProjectMemory(projDir, 'alias'), /escapes project memory directory/, 'read through symlink alias to hardlink refused');
    }
    assert.equal(fs.readFileSync(outside, 'utf8'), '# Secret Title\nLEAK-MARKER body\n', 'outside inode content unchanged');
  } finally { rmDir(home); }
});
