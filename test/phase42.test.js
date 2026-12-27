'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');
const { detectProjectLanguages } = require('../src/languages');
const { validateConfig, defaultConfig } = require('../src/config');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('multi-mode management: add/remove/set/replace, safe restriction composition and persistence', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p42a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello');
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { filesystem: { enabled: true, roots: [dir] }, memory: { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, mode: 'editing',
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = async (p, b) => (await fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }));
  try {
    assert.deepEqual(marina.getActiveModes(), ['editing']);
    assert.equal(marina.getMode(), 'editing');

    const added = await (await post('/api/modes/add', { name: 'interactive' })).json();
    assert.equal(added.ok, true);
    assert.deepEqual(added.activeModes, ['editing', 'interactive']);
    assert.equal(added.active, 'editing');
    assert.ok(added.modes.find((m) => m.id === 'editing').active);
    assert.ok(added.modes.find((m) => m.id === 'interactive').active);
    let onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.mode, 'editing');
    assert.deepEqual(onDisk.modes, ['editing', 'interactive']);

    // editing + interactive: interactive confirmation requirement wins.
    const need = await marina.call('filesystem_write_file', { path: path.join(dir, 'w.txt'), content: 'x' });
    assert.equal(need.isError, true);
    assert.match(need.content[0].text, /Confirmation required/);
    const ok = await marina.call('filesystem_write_file', { path: path.join(dir, 'w.txt'), content: 'x', __confirm: true });
    assert.ok(!ok.isError);

    // add query-projects: allowlist restriction intersects, only allowlisted tools remain.
    const added2 = await (await post('/api/modes/add', { name: 'query-projects' })).json();
    assert.deepEqual(added2.activeModes, ['editing', 'interactive', 'query-projects']);
    const names = marina.listTools().map((t) => t.name);
    assert.ok(names.includes('filesystem_read_file'));
    assert.ok(!names.includes('filesystem_write_file'));
    assert.ok(!names.includes('filesystem_create_directory'));
    const all = marina.listAllTools();
    assert.equal(all.find((t) => t.name === 'filesystem_write_file').disabledByMode, true);

    // add planning: read-only wins even if editing/interactive remain.
    await post('/api/modes/add', { name: 'planning' });
    assert.ok(marina.getActiveModes().includes('planning'));
    assert.ok(!marina.listTools().some((t) => t.name === 'filesystem_write_file'));

    // remove modes one by one; removing last falls back to interactive.
    let r = await (await post('/api/modes/remove', { name: 'planning' })).json();
    assert.deepEqual(r.activeModes, ['editing', 'interactive', 'query-projects']);
    r = await (await post('/api/modes/remove', { name: 'query-projects' })).json();
    r = await (await post('/api/modes/remove', { name: 'interactive' })).json();
    assert.deepEqual(r.activeModes, ['editing']);
    r = await (await post('/api/modes/remove', { name: 'editing' })).json();
    assert.deepEqual(r.activeModes, ['interactive']);
    assert.equal((await post('/api/modes/remove', { name: 'editing' })).status, 400);

    // set multi via API + status exposes activeModes.
    const set = await (await post('/api/modes/set', { names: ['editing', 'interactive'] })).json();
    assert.deepEqual(set.activeModes, ['editing', 'interactive']);
    const st = await (await fetch(dash.url + '/api/status')).json();
    assert.deepEqual(st.activeModes, ['editing', 'interactive']);
    assert.deepEqual(st.currentConfig.activeModes, ['editing', 'interactive']);
    assert.equal((await post('/api/modes/set', { names: [] })).status, 400);
    assert.equal((await post('/api/modes/add', { name: 'nope' })).status, 400);

    // legacy setMode replaces modes and clears modes key on disk; invalid rejected.
    const single = marina.setMode('planning');
    assert.deepEqual(single.activeModes, ['planning']);
    onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.mode, 'planning');
    assert.equal(onDisk.modes, undefined);
    assert.throws(() => marina.addMode('nope'), /unknown mode/);
    assert.throws(() => marina.setModes([]), /non-empty/);
    // config validation for modes
    const bad = validateConfig({ ...defaultConfig(dir), mode: 'editing', modes: ['editing', 'bogus'] });
    assert.equal(bad.ok, false);
    assert.ok(bad.errors.some((e) => e.includes('modes')));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('language server auto-detection syncs project languages, respects excluded removals and auto toggle', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p42b-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'main.dart'), 'void main() {}');
  fs.writeFileSync(path.join(dir, 'app.ts'), 'export const x = 1;');
  fs.writeFileSync(path.join(dir, 'main.go'), 'package main');
  fs.writeFileSync(path.join(dir, 'schema.sql'), 'SELECT 1;');
  fs.writeFileSync(path.join(dir, 'style.css'), 'body{}');
  fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules', 'x.rs'), 'fn main(){}');
  const det = detectProjectLanguages(dir);
  assert.ok(det.languages.includes('dart'));
  assert.ok(det.languages.includes('typescript'));
  assert.ok(det.languages.includes('go'));
  assert.ok(det.languages.includes('sql'));
  assert.ok(!det.languages.includes('rust'), 'node_modules must be skipped');

  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { memory: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    assert.ok(marina.getLanguageServers().includes('go'), 'auto-detected go added on init');
    assert.ok(marina.getLanguageServers().includes('sql'), 'auto-detected sql added on init');
    assert.ok(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).languageServers.includes('go'));
    const info = marina.currentConfigInfo('0.0.1');
    assert.equal(info.languageServersAuto, true);
    assert.ok(info.languageServersDetected.includes('go'));
    await (await fetch(dash.url + '/api/status')).json().then((st) => {
      assert.equal(st.currentConfig.languageServersAuto, true);
      assert.ok(st.currentConfig.languageServersDetected.includes('sql'));
    });

    // explicit removal is persisted as excluded and not re-added by auto sync.
    marina.removeLanguageServer('go');
    assert.ok(!marina.getLanguageServers().includes('go'));
    let onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.ok(onDisk.languageServersExcluded.some((x) => x.toLowerCase() === 'go'));
    let sync = marina.syncLanguageServers();
    assert.ok(!sync.languageServers.includes('go'), 'excluded go should not be re-added');
    assert.ok(!sync.added.includes('go'));

    // explicit add removes exclusion.
    marina.addLanguageServer('go');
    onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.ok(!(onDisk.languageServersExcluded || []).some((x) => x.toLowerCase() === 'go'));

    // manual sync endpoint + auto toggle endpoint.
    marina.removeLanguageServer('sql');
    let res = await (await fetch(dash.url + '/api/language/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ force: true }) })).json();
    assert.equal(res.ok, true);
    assert.ok(!res.languageServers.includes('sql'), 'excluded sql stays excluded even with force sync');
    const autoOff = await (await fetch(dash.url + '/api/language/auto', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) })).json();
    assert.equal(autoOff.ok, true);
    assert.equal(autoOff.currentConfig.languageServersAuto, false);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).languageServersAuto, false);
    const g = marina.addLanguageServer('go');
    marina.removeLanguageServer('go');
    // auto off: syncLanguageServers no-op unless force; new language not auto-added.
    const cfg2 = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: { memory: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, languageServers: ['dart'], languageServersAuto: false };
    const m2 = new Marina(cfg2, { projectDir: dir, log: () => {} });
    await m2.init();
    assert.deepEqual(m2.getLanguageServers(), ['dart']);
    const forced = m2.syncLanguageServers({ force: true });
    assert.ok(forced.added.includes('go'));
    assert.ok(forced.languageServers.includes('go'));
    m2.stop();
    assert.ok(Array.isArray(g));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('dashboard UI wiring for multi-modes, language auto-sync and System Health policy/memory', async () => {
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-modes-langs-p42.js' }));
  for (const needle of [
    'id="modeChips"', 'id="modeAdd"', 'data-act="mode-remove"', 'function renderModeChips(', 'function applyModesInfo(',
    '/api/modes/add', '/api/modes/remove', 'Add mode', 'Replace', 'Multiple active modes combine safely',
    'id="langSync"', 'id="langAuto"', 'id="langDetected"', '/api/language/sync', '/api/language/auto',
    'healthPolicyBadge', 'healthMemoryBadge', 'Policy is enforced by Marina router', 'Persistent memory store',
  ]) assert.ok(html.includes(needle) || script.includes(needle), 'dashboard missing ' + needle);
  // UI still exposes legacy IDs expected by earlier dashboards.
  for (const id of ['modeSel', 'modeUse', 'modeDesc', 'ctxSel', 'ctxUse', 'ctxDesc', 'langAdd', 'cfgLangs']) assert.ok(html.includes('id="' + id + '"'));

  // System Health data is present on /api/status: policy details + memory count.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p42c-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: { memory: { enabled: true } }, policy: { default: 'deny', perTool: { 'memory_list': { allow: true } } }, audit: { enabled: false } };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    await fetch(dash.url + '/api/memory/add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Health note', content: 'check' }) });
    const st = await (await fetch(dash.url + '/api/status')).json();
    assert.equal(st.policy.default, 'deny');
    assert.ok(st.policy.perTool['memory_list']);
    assert.equal(st.memoryNotes, 1);
    assert.deepEqual(st.activeModes, ['interactive']);
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('CLI mode add/set/remove/list manage multiple modes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p42cli-'));
  try {
    const cfgPath = path.join(dir, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({ version: 1, projectDir: dir, adapters: {}, mode: 'interactive' }, null, 2));
    const BIN = path.join(__dirname, '..', 'bin', 'marina.js');
    let r = spawnSync(process.execPath, [BIN, 'mode', 'add', 'editing', '--config', cfgPath], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    let cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(cfg.mode, 'interactive');
    assert.deepEqual(cfg.modes, ['interactive', 'editing']);
    r = spawnSync(process.execPath, [BIN, 'mode', 'add', 'query-projects', '--config', cfgPath], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).modes, ['interactive', 'editing', 'query-projects']);
    r = spawnSync(process.execPath, [BIN, 'mode', 'remove', 'interactive', '--config', cfgPath], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).modes, ['editing', 'query-projects']);
    r = spawnSync(process.execPath, [BIN, 'mode', 'set', 'planning,benchmark', '--config', cfgPath], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.deepEqual(cfg.modes, ['planning', 'benchmark']);
    assert.equal(cfg.mode, 'planning');
    r = spawnSync(process.execPath, [BIN, 'mode', 'list', '--config', cfgPath], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\* planning/);
    assert.match(r.stdout, /Active modes: planning, benchmark/);
    // legacy use = replace single and clear modes list.
    r = spawnSync(process.execPath, [BIN, 'mode', 'use', 'editing', '--config', cfgPath], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(cfg.mode, 'editing');
    assert.equal(cfg.modes, undefined);
  } finally { rmDir(dir); }
});
