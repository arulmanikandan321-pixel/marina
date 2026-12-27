'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const presets = require('../src/presets');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('listProjectMemories: .marina junction to outside yields empty listing (no title/snippet leak)', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p84mem-'));
  const projDir = path.join(home, 'proj');
  const outsideDir = path.join(home, 'outside');
  fs.mkdirSync(projDir, { recursive: true });
  fs.mkdirSync(path.join(outsideDir, 'memory'), { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'memory', 'leaked.md'), '# Outside Secret Title\nDASHBOARD-LIST-SNIPPET-MARKER body text\n', 'utf8');
  try {
    let linked = true;
    try { fs.symlinkSync(outsideDir, path.join(projDir, '.marina'), 'junction'); } catch (_) { linked = false; }
    if (!linked) { t.skip('symlink creation not permitted on this machine'); return; }
    const mem = require('../src/own/memory');
    const listed = mem.listProjectMemories(projDir);
    assert.deepEqual(listed.entries, [], 'outside listing suppressed fail-closed');
  } finally { rmDir(home); }
});

test('flutter_test is denied in all read-only modes (executes project code)', () => {
  for (const mode of ['planning', 'one-shot', 'benchmark', 'query-projects']) {
    assert.equal(presets.isToolDisabledByMode(mode, 'flutter', 'flutter_test'), true, mode + ' denies flutter_test');
  }
  assert.equal(presets.isToolDisabledByMode('interactive', 'flutter', 'flutter_test'), false, 'interactive allows flutter_test');
  assert.equal(presets.isToolDisabledByMode('planning', 'flutter', 'flutter_analyze'), false, 'flutter_analyze remains allowed in planning');
});

test('context export: hardlinked default target refused, outside inode untouched', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p84proj-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p84out-'));
  const victim = path.join(outside, 'victim.json');
  fs.writeFileSync(victim, 'ORIGINAL\n', 'utf8');
  let linked = true;
  try { fs.linkSync(victim, path.join(dir, 'opencode.json')); } catch (_) { linked = false; }
  if (!linked) { t.skip('hardlink creation not permitted'); rmDir(dir); rmDir(outside); return; }
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const res = await post('/api/contexts/export', { name: 'opencode-full', write: true });
    assert.equal(res.status, 400, 'hardlinked default target refused: ' + res.status);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIGINAL\n', 'outside inode untouched');
  } finally { await dash.close(); marina.stop(); rmDir(dir); rmDir(outside); }
});
