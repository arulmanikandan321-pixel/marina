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
async function withMarina(promptsCfg, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p77-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p77home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = promptsCfg;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try { return await fn(marina, dir); }
    finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
}
function trySymlinks(build) {
  try { build(); return true; } catch (_) { return false; }
}

test('memory: nested relative-symlink depth-trick cannot escape .marina/memory', async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p77mem-'));
  const projDir = path.join(home, 'proj');
  const memDir = path.join(projDir, '.marina', 'memory');
  try {
    fs.mkdirSync(path.join(memDir, 'a', 'b'), { recursive: true });
    fs.mkdirSync(path.join(memDir, 'realdir'), { recursive: true });
    const ok = trySymlinks(() => {
      fs.symlinkSync(path.join(memDir, 'realdir'), path.join(memDir, 'a', 'b', 'linkdir'), 'dir');
      fs.symlinkSync(path.join('..', '..', 'outsideX'), path.join(memDir, 'realdir', 'sub'), 'dir');
    });
    if (!ok) { t.skip('symlink creation not permitted on this machine'); return; }
    const mem = require('../src/own/memory');
    assert.throws(() => mem.writeProjectMemory(projDir, 'a/b/linkdir/sub/note.md', '# escaped\n'), /invalid memory name/, 'depth-trick write refused');
    assert.ok(!fs.existsSync(path.join(projDir, '.marina', 'outsideX', 'note.md')), 'nothing written at the ../../ target');
    assert.ok(!fs.existsSync(path.join(projDir, 'outsideX', 'note.md')), 'nothing written at the project-root target');
  } finally { rmDir(home); }
});

test('context export: symlinked default-path dir cannot redirect writes outside the project', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p77proj-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p77out-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const ok = trySymlinks(() => fs.symlinkSync(outside, path.join(dir, '.codex'), 'dir'));
  if (!ok) { t.skip('symlink creation not permitted on this machine'); rmDir(dir); rmDir(outside); return; }
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const res = await post('/api/contexts/export', { name: 'codex', write: true });
    assert.equal(res.status, 400, 'default-path escape refused: ' + res.status);
    assert.ok(!fs.existsSync(path.join(outside, 'config.toml')), 'nothing written outside the project');
  } finally { await dash.close(); marina.stop(); rmDir(dir); rmDir(outside); }
});

test('snapshot laundering: prompts discovered after capture on a contributing adapter stay disabled', async () => {
  await withMarina({ disabled: [] }, async (marina) => {
    const fake = {
      id: 'fakeone', status: 'ready', kind: 'own', manifest: { type: 'own' },
      own: {
        prompts: () => [{ name: 'foo', description: 'base' }],
        getPrompt: async () => ({ description: 'x', messages: [{ role: 'user', content: { type: 'text', text: 'hi' } }] }),
      },
    };
    marina.state.set('fakeone', fake);
    marina._promptCache = undefined;
    const before = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === 'fakeone_foo');
    assert.ok(before && before.disabled === false, 'baseline prompt enabled at capture');

    // Adapter "discovers" a new prompt later (restart would re-run the extension hook).
    fake.own.prompts = () => [{ name: 'foo', description: 'base' }, { name: 'late_foo', description: 'new' }];
    fake._promptCache = ['foo', 'late_foo'];
    marina._extendLegacyPromptSnapshot();
    let entry = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === 'fakeone_late_foo');
    assert.ok(entry && entry.disabled === true, 'extension does not adopt new prompts from a contributing adapter');

    marina.setMode('interactive'); // same-mode persist also runs extension
    entry = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === 'fakeone_late_foo');
    assert.ok(entry && entry.disabled === true, 'mode-change extension does not launder it either');
    assert.equal(await marina.getPrompt('fakeone_late_foo', {}), null);
  });
});

test('app-settings: all persists failing leaves memory and file consistent (single write)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p77b-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const before = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    marina._persistConfig = () => false;
    const res = await post('/api/app-settings', { modes: ['planning'], dashboard: { navHighlight: 'scroll' } });
    assert.equal(res.status, 500);
    assert.deepEqual(marina.getActiveModes(), ['interactive'], 'memory modes rolled back');
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.deepEqual(onDisk, before, 'file untouched (single-persist design: no staged divergence)');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});
