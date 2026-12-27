'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawn } = require('node:child_process');
const { defaultConfig, validateConfig, globalConfigPath } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');
const memory = require('../src/own/memory');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');
const PKG_VERSION = require('../package.json').version;

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function withHome(dir) {
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}
function baseCfg(dir, overrides = {}) {
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  return { ...cfg, ...overrides };
}

test('config: languageServers + fileEncoding defaults/validation; router add/remove persists', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p16a-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = baseCfg(dir);
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  try {
    assert.deepEqual(marina.getLanguageServers(), ['dart', 'typescript', 'json', 'yaml', 'markdown', 'html', 'bash', 'python']);
    assert.equal(marina.getFileEncoding(), 'utf-8');
    const info = marina.currentConfigInfo('0.0.1');
    assert.equal(info.version, '0.0.1');
    assert.equal(info.interface, 'tools');
    assert.equal(info.backend, 'mcp');
    assert.equal(info.activeProject.name, 'proj');
    assert.equal(info.fileEncoding, 'utf-8');
    assert.deepEqual(info.activeModes, ['interactive']);

    const list = marina.addLanguageServer('rust');
    assert.ok(list.includes('rust'));
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).languageServers, list);
    assert.equal(marina.addLanguageServer('RUST').filter((x) => x.toLowerCase() === 'rust').length, 1, 'case-insensitive dedupe');
    const afterRemove = marina.removeLanguageServer('dart');
    assert.ok(!afterRemove.includes('dart'));
    assert.ok(!JSON.parse(fs.readFileSync(cfgPath, 'utf8')).languageServers.includes('dart'));
    assert.throws(() => marina.addLanguageServer(''), /required/);
    assert.throws(() => marina.addLanguageServer('bad name!'), /invalid language server/);
    assert.throws(() => marina.removeLanguageServer('nope'), /not found/);

    const badLang = validateConfig({ ...baseCfg(dir), languageServers: 'dart' });
    assert.equal(badLang.ok, false);
    assert.ok(badLang.errors.some((e) => e.includes('languageServers')));
    const badEnc = validateConfig({ ...baseCfg(dir), fileEncoding: 42 });
    assert.equal(badEnc.ok, false);
    assert.ok(badEnc.errors.some((e) => e.includes('fileEncoding')));
  } finally { marina.stop(); restore(); rmDir(home); }
});

test('dashboard APIs: current config, languages, memory CRUD, advanced stats, configuration guide', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p16b-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'A', 'utf8');
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = baseCfg(dir, { adapters: { filesystem: { enabled: true, roots: [dir] }, memory: { enabled: true } } });
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const base = dash.url;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const st = await (await fetch(base + '/api/status')).json();
    assert.equal(st.ok, true);
    assert.equal(st.version, PKG_VERSION);
    assert.equal(st.currentConfig.version, PKG_VERSION);
    assert.equal(st.currentConfig.activeProject.name, 'proj');
    assert.equal(st.currentConfig.interface, 'tools');
    assert.equal(st.currentConfig.backend, 'mcp');
    assert.deepEqual(st.currentConfig.languageServers, ['dart', 'typescript', 'json', 'yaml', 'markdown', 'html', 'bash', 'python']);
    assert.equal(st.currentConfig.context, 'opencode-full');
    assert.equal(st.currentConfig.fileEncoding, 'utf-8');
    assert.equal(st.currentConfig.configPath, cfgPath);
    assert.equal(st.globalConfigPath, path.join(home, 'marina.config.json'));
    assert.equal(st.memoryNotes, 0);

    // Language server add/remove
    const addL = await (await post('/api/language/add', { name: 'go' })).json();
    assert.ok(addL.languageServers.includes('go'));
    assert.ok(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).languageServers.includes('go'));
    assert.equal((await post('/api/language/add', { name: '' })).status, 400);
    const rmL = await (await post('/api/language/remove', { name: 'go' })).json();
    assert.ok(!rmL.languageServers.includes('go'));
    assert.equal((await post('/api/language/remove', { name: 'go' })).status, 400);

    // Memory: empty list -> add -> persisted -> delete -> 404
    let mem = await (await fetch(base + '/api/memory')).json();
    assert.equal(mem.ok, true);
    assert.deepEqual(mem.notes, []);
    assert.equal((await post('/api/memory/add', { content: '   ' })).status, 400);
    const added = await (await post('/api/memory/add', { title: 'Dash note', content: 'hello from dashboard memory', tags: ['ops', 'Dash'] })).json();
    assert.equal(added.ok, true);
    assert.match(added.note.id, /^mem_/);
    assert.equal(added.note.title, 'Dash note');
    assert.deepEqual(added.note.tags, ['ops', 'dash']);
    assert.equal(added.notes.length, 1);
    assert.ok(fs.existsSync(path.join(home, 'memory.json')));
    assert.equal(memory.listNoteSummaries().length, 1);
    const id = added.note.id;
    const stMem = await (await fetch(base + '/api/status')).json();
    assert.equal(stMem.memoryNotes, 1);
    // add a second note then delete the first
    const added2 = await (await post('/api/memory/add', { content: 'second note', tags: 'a,b' })).json();
    assert.equal(added2.notes.length, 2);
    const del = await (await post('/api/memory/delete', { id })).json();
    assert.equal(del.ok, true);
    assert.equal(del.removed, id);
    assert.equal(del.notes.length, 1);
    assert.equal((await post('/api/memory/delete', { id })).status, 404);
    assert.equal((await post('/api/memory/delete', {})).status, 400);
    // memory adapter still sees the remaining note
    const listRes = await marina.call('memory_list', {});
    assert.equal(JSON.parse(listRes.content[0].text).length, 1);

    // Advanced stats
    const stats = await (await fetch(base + '/api/stats/advanced')).json();
    assert.equal(stats.ok, true);
    assert.equal(stats.version, PKG_VERSION);
    assert.ok(stats.server.uptimeSec >= 0);
    assert.equal(stats.project.active, 'proj');
    assert.equal(stats.project.path, dir);
    assert.equal(stats.project.configPath, cfgPath);
    assert.equal(stats.adapters.total, 2);
    assert.equal(stats.adapters.ready, 2);
    assert.ok(stats.tools.total > 0);
    assert.ok(stats.tools.enabled > 0);
    assert.equal(stats.memory.notes, 1);
    assert.equal(stats.languageServers.length, 8);
    assert.equal(stats.fileEncoding, 'utf-8');
    assert.equal(stats.context, 'opencode-full');
    assert.equal(stats.modes.active, 'interactive');
    assert.ok(stats.process.node);
    assert.ok(stats.process.rssBytes > 0);

    // Configuration guide
    const g = await (await fetch(base + '/api/config/guide')).json();
    assert.equal(g.ok, true);
    for (const needle of ['Marina configuration guide', 'Global config', path.join(home, 'marina.config.json'), cfgPath, 'interactive', 'opencode-full', 'languageServers', 'fileEncoding', 'Shutdown Server', 'Edit Global Config', 'Change Project']) {
      assert.ok(g.guide.includes(needle), 'guide missing ' + needle);
    }
    assert.equal(g.paths.projectConfig, cfgPath);
    assert.equal(g.paths.globalConfig, path.join(home, 'marina.config.json'));
  } finally {
    await dash.close(); marina.stop(); restore(); rmDir(home);
  }
});

test('global config: redacted read, validation, save keeps secret envVars and applies when active', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p16c-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'A', 'utf8');
  const gp = globalConfigPath();
  assert.equal(gp, path.join(home, 'marina.config.json'));
  const cfg = baseCfg(dir, {
    adapters: {
      filesystem: { enabled: true, roots: [dir] },
      'http-client': { enabled: true, allowedDomains: [], envVars: { SECRET_TOKEN: 'super-secret-value' } },
    },
  });
  fs.writeFileSync(gp, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: gp, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const base = dash.url;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const g = await (await fetch(base + '/api/config/global')).json();
    assert.equal(g.ok, true);
    assert.equal(g.exists, true);
    assert.equal(g.path, gp);
    assert.equal(g.config.projectDir, dir);
    assert.equal(g.config.adapters['http-client'].envVars.SECRET_TOKEN, '[redacted]');
    assert.ok(!JSON.stringify(g).includes('super-secret-value'));

    // invalid config rejected, file unchanged
    const bad = await post('/api/config/global', { config: { ...g.config, mode: 'nope' } });
    assert.equal(bad.status, 400);
    const badJson = await (await bad.json());
    assert.equal(badJson.ok, false);
    assert.ok(badJson.errors.some((e) => e.includes('mode')));
    assert.equal(JSON.parse(fs.readFileSync(gp, 'utf8')).mode, 'interactive');

    // valid save: redacted env var is preserved on disk, mode/context/languageServers updated + applied live
    const nextCfg = {
      ...g.config,
      mode: 'planning',
      context: 'claude-code',
      languageServers: ['dart', 'rust'],
      fileEncoding: 'utf-8',
    };
    const saved = await (await post('/api/config/global', { config: nextCfg })).json();
    assert.equal(saved.ok, true);
    assert.equal(saved.saved, true);
    assert.equal(saved.applied, true);
    assert.equal(saved.config.adapters['http-client'].envVars.SECRET_TOKEN, '[redacted]');
    assert.ok(!JSON.stringify(saved).includes('super-secret-value'));
    const onDisk = JSON.parse(fs.readFileSync(gp, 'utf8'));
    assert.equal(onDisk.mode, 'planning');
    assert.equal(onDisk.context, 'claude-code');
    assert.deepEqual(onDisk.languageServers, ['dart', 'rust']);
    assert.equal(onDisk.adapters['http-client'].envVars.SECRET_TOKEN, 'super-secret-value');
    const st = await (await fetch(base + '/api/status')).json();
    assert.equal(st.mode, 'planning');
    assert.equal(st.context, 'claude-code');
    assert.deepEqual(st.currentConfig.languageServers, ['dart', 'rust']);
    // new marina instance active after reload
    const tools = await (await fetch(base + '/api/tools')).json();
    assert.ok(tools.tools.some((t) => t.name === 'filesystem_read_file'));
    const cfgView = await (await fetch(base + '/api/config')).json();
    assert.ok(!JSON.stringify(cfgView).includes('super-secret-value'));
    assert.equal(cfgView.config.adapters['http-client'].envVars.SECRET_TOKEN, '[redacted]');
  } finally {
    await dash.close(); marina.stop(); restore(); rmDir(home);
  }
});

test('POST /api/shutdown responds, calls onShutdown, closes server and stops Marina', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p16d-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  const cfg = baseCfg(dir, { adapters: { filesystem: { enabled: true, roots: [dir] } } });
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  let shutdownCalled = 0;
  let marinaStopped = 0;
  const origStop = marina.stop.bind(marina);
  marina.stop = () => { marinaStopped += 1; return origStop(); };
  const dash = await startDashboard(marina, { port: 0, onShutdown: () => { shutdownCalled += 1; } });
  try {
    const unconfirmed = await fetch(dash.url + '/api/shutdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(unconfirmed.status, 400, 'unconfirmed shutdown must be refused');
    assert.equal(shutdownCalled, 0);
    const res = await fetch(dash.url + '/api/shutdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    await Promise.race([
      dash.closed,
      new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('shutdown timeout')), 5000); if (t.unref) t.unref(); }),
    ]);
    assert.equal(shutdownCalled, 1);
    assert.ok(marinaStopped >= 1);
    await dash.close(); // idempotent
    assert.equal(shutdownCalled, 1);
    await assert.rejects(fetch(dash.url + '/api/status'));
  } finally {
    await dash.close(); restore(); rmDir(home);
  }
});

test('CLI start: POST /api/shutdown exits the process cleanly', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p16e-'));
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  const cfg = baseCfg(dir, { adapters: { filesystem: { enabled: true, roots: [dir] } } });
  fs.writeFileSync(path.join(dir, 'marina.config.json'), JSON.stringify(cfg, null, 2));
  const env = { ...process.env, MARINA_HOME: home };
  const child = spawn(process.execPath, [BIN, 'start', '--port', '0'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; let err = '';
  child.stdout.on('data', (d) => { out += String(d); });
  child.stderr.on('data', (d) => { err += String(d); });
  let exited = false;
  const exitP = new Promise((resolve) => child.on('exit', (code, signal) => { exited = true; resolve({ code, signal }); }));
  try {
    const deadline = Date.now() + 12000;
    let m = null;
    while (Date.now() < deadline) {
      m = out.match(/Marina dashboard: (http:\/\/\S+)/);
      if (m) break;
      if (exited) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(m, 'dashboard URL not printed. stdout=' + out + ' stderr=' + err);
    const url = m[1];
    const res = await fetch(url + '/api/shutdown', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
    assert.equal(res.status, 200);
    const result = await Promise.race([
      exitP,
      new Promise((_, rej) => { const t = setTimeout(() => rej(new Error('CLI did not exit after shutdown')), 8000); if (t.unref) t.unref(); }),
    ]);
    assert.equal(result.code, 0, 'exit code; stderr=' + err);
  } finally {
    if (!exited) { try { child.kill(); } catch (_) { /* ignore */ } }
    await Promise.race([exitP, new Promise((r) => setTimeout(r, 2000))]);
    rmDir(home);
  }
});

test('dashboard page exposes the new Current Configuration / Memory / modal UI and endpoints', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline script present');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p16.js' }));
  for (const needle of [
    'Current Configuration', 'Advanced Stats', 'View Configuration Guide', 'Edit Global Config',
    'Change Project', 'Delete Project', 'Shutdown Server', '+ Add Memory', 'Delete Memory',
    'Version', 'Active Project', 'Interface', 'Backend', 'Language Servers', 'Context',
    'Active Modes', 'File Encoding',
  ]) assert.ok(html.includes(needle), 'page missing ' + needle);
  for (const endpoint of [
    '/api/stats/advanced', '/api/config/guide', '/api/config/global', '/api/memory',
    '/api/memory/add', '/api/memory/delete', '/api/language/add', '/api/language/remove', '/api/shutdown',
  ]) assert.ok(m[1].includes(endpoint), 'page script missing endpoint ' + endpoint);
});
