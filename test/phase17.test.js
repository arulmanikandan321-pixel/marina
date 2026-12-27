'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { defaultConfig, globalConfigPath } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function withHome(dir) {
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}
function baseCfg(dir) {
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  cfg.adapters = { filesystem: { enabled: true, roots: [dir] } };
  return cfg;
}

test('Add Language API: records project/global target metadata, added flag, duplicate handling', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p17a-'));
  const restore = withHome(home);
  const dir = path.join(home, 'delivery_app'); fs.mkdirSync(dir);
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = baseCfg(dir);
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const base = dash.url;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const added = await (await post('/api/language/add', { name: 'rust' })).json();
    assert.equal(added.ok, true);
    assert.equal(added.added, true);
    assert.equal(added.language, 'rust');
    assert.equal(added.target, 'project');
    assert.equal(added.persisted, true);
    assert.equal(added.configPath, cfgPath);
    assert.equal(added.project.name, 'delivery_app');
    assert.equal(added.project.path, dir);
    assert.equal(added.languageServer.status, 'ready');
    assert.equal(added.languageServer.backend, 'built-in');
    assert.equal(added.languageServer.referenceOnly, true);
    assert.match(added.languageServer.note, /language server|analyzers/i);
    assert.match(added.languageServer.note, /no dependencies are downloaded/i);
    assert.ok(added.languageServers.includes('rust'));
    assert.ok(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).languageServers.includes('rust'));

    // Duplicate (case-insensitive) is reported but remains idempotent.
    const dup = await (await post('/api/language/add', { name: 'RUST' })).json();
    assert.equal(dup.ok, true);
    assert.equal(dup.added, false);
    assert.equal(dup.language, 'rust');
    assert.equal(dup.languageServer.status, 'configured');
    assert.equal(dup.languageServers.filter((x) => x.toLowerCase() === 'rust').length, 1);

    // Invalid name rejected, list unchanged.
    assert.equal((await post('/api/language/add', { name: 'bad name!' })).status, 400);
    const after = await (await fetch(base + '/api/tools/all')).status;
    assert.equal(after, 200);
    assert.ok(!marina.getLanguageServers().includes('bad name!'));

    const removed = await (await post('/api/language/remove', { name: 'rust' })).json();
    assert.equal(removed.ok, true);
    assert.equal(removed.removed, 'rust');
    assert.ok(!removed.languageServers.includes('rust'));
  } finally {
    await dash.close(); marina.stop(); restore(); rmDir(home);
  }

  // Global config target
  const home2 = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p17b-'));
  const restore2 = withHome(home2);
  const dir2 = path.join(home2, 'proj'); fs.mkdirSync(dir2);
  const gp = globalConfigPath();
  const cfg2 = baseCfg(dir2);
  fs.writeFileSync(gp, JSON.stringify(cfg2, null, 2));
  const marina2 = new Marina(cfg2, { projectDir: dir2, configPath: gp, log: () => {} });
  await marina2.init();
  const dash2 = await startDashboard(marina2, { port: 0 });
  try {
    const r = await (await fetch(dash2.url + '/api/language/add', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'lua' }) })).json();
    assert.equal(r.ok, true);
    assert.equal(r.added, true);
    assert.equal(r.target, 'global');
    assert.equal(r.configPath, gp);
    assert.ok(JSON.parse(fs.readFileSync(gp, 'utf8')).languageServers.includes('lua'));
  } finally {
    await dash2.close(); marina2.stop(); restore2(); rmDir(home2);
  }
});

test('Add Language modal: page has project-aware dialog, dropdown, reference-only note, submit, no old prompt', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline script present');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p17.js' }));
  assert.match(m[1], /function openAddLanguageModal\(/);
  assert.ok(m[1].includes("openModal('Add Language Server'"));
  assert.ok(m[1].includes("Adding a language server reference to Marina config of project <b>'"));
  assert.ok(m[1].includes('No dependencies are downloaded and no external language server is started'));
  assert.ok(m[1].includes('reference hint for agents'));
  assert.ok(m[1].includes('<select id="langNameInput"'));
  assert.ok(m[1].includes('id="langSubmit"'));
  assert.ok(m[1].includes("'/api/language/add'"));
  assert.ok(!m[1].includes("window.prompt('Add language"), 'old prompt-based add should be replaced by the modal');
  assert.ok(html.includes('id="langAdd"'));
});
