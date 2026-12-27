'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { defaultConfig, validateConfig } = require('../src/config');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('config validation accepts prompts.disabled string arrays and rejects bad shapes', () => {
  assert.equal(validateConfig({ prompts: { disabled: ['skills_agent_browser'] } }).ok, true);
  assert.equal(validateConfig({ prompts: { disabled: 'skills_agent_browser' } }).ok, false);
  assert.equal(validateConfig({ prompts: [] }).ok, false);
});

test('router: disabled commands are excluded from listPrompts/getPrompt unless includeDisabled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p67a-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p67home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    cfg.prompts = { disabled: ['memory_recall'] };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const visible = marina.listPrompts();
      assert.ok(!visible.some((p) => p.name === 'memory_recall'), 'disabled command hidden from OpenCode list');
      assert.ok(visible.some((p) => p.name === 'workflow_plan_task'), 'other commands still listed');
      const all = marina.listPrompts({ includeDisabled: true });
      const recalled = all.find((p) => p.name === 'memory_recall');
      assert.ok(recalled && recalled.disabled === true, 'includeDisabled shows it flagged disabled');
      assert.equal(await marina.getPrompt('memory_recall', { query: 'x' }), null, 'getPrompt blocked for disabled command');
      assert.ok(await marina.getPrompt('workflow_plan_task', { task: 'demo' }), 'enabled command still resolves');
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});

test('router default: without explicit prompts.disabled only important commands are active', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p67def-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p67defhome-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    delete cfg.prompts;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const visible = marina.listPrompts();
      const names = visible.map((p) => p.name);
      assert.ok(names.includes('memory_recall'), 'important: memory_recall active by default');
      assert.ok(names.includes('workflow_plan_task'), 'important: curated prompts active by default');
      assert.ok(!names.some((n) => n.startsWith('skills_')), 'skills commands are available-to-add by default, not active');
      const all = marina.listPrompts({ includeDisabled: true });
      const skill = all.find((p) => p.name.startsWith('skills_'));
      assert.ok(skill && skill.disabled === true, 'skills prompt flagged disabled-by-default in management view');
      if (skill) assert.equal(await marina.getPrompt(skill.name, {}), null, 'default-disabled command cannot be fetched');
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});

test('dashboard API: /api/app-commands/toggle hides and re-shows a command, persisted to config', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p67b-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const bad = await post('/api/app-commands/toggle', { name: 'memory_recall' });
    assert.equal(bad.status, 400);
    const off = await (await post('/api/app-commands/toggle', { name: 'memory_recall', enabled: false })).json();
    assert.equal(off.ok, true);
    assert.equal(off.enabled, false);
    assert.ok(off.disabled.includes('memory_recall'));
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.ok((onDisk.prompts.disabled || []).includes('memory__recall'), 'disabled persisted to config file (legacy identity-stable form)');
    const list = await (await fetch(dash.url + '/api/prompts?scope=own')).json();
    assert.ok(!list.prompts.some((p) => p.name === 'memory_recall'), 'hidden from prompts API');
    const withDisabled = await (await fetch(dash.url + '/api/prompts?scope=own&includeDisabled=1')).json();
    assert.ok(withDisabled.prompts.some((p) => p.name === 'memory_recall' && p.disabled === true), 'management view still lists it as disabled');

    const on = await (await post('/api/app-commands/toggle', { name: 'memory_recall', enabled: true })).json();
    assert.equal(on.enabled, true);
    assert.ok(!on.disabled.includes('memory_recall'));
    const list2 = await (await fetch(dash.url + '/api/prompts?scope=own')).json();
    assert.ok(list2.prompts.some((p) => p.name === 'memory_recall'), 're-shown in prompts API');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('dashboard API: reset-default restores most-important-only active set and clears explicit list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p67reset-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  cfg.prompts = { disabled: ['workflow_plan_task'] }; // important command manually hidden + everything else explicit-on
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const before = await (await fetch(dash.url + '/api/prompts?scope=all')).json();
    assert.ok(!before.prompts.some((p) => p.name === 'workflow_plan_task'), 'precondition: important command hidden by explicit list');
    assert.ok(before.prompts.some((p) => p.name.startsWith('skills_')), 'precondition: skills visible under explicit list');

    const res = await fetch(dash.url + '/api/app-commands/reset-default', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.names.includes('workflow_plan_task'), 'important command active again after reset');
    assert.ok(!body.names.some((n) => n.startsWith('skills_')), 'skills back to available-to-add after reset');
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.prompts, undefined, 'explicit prompts key removed (backend default applies)');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('dashboard: App Commands page has Hide/Show management wiring', () => {
  assert.ok(PAGE.includes('data-cmd-toggle'), 'per-command Hide/Show button present');
  assert.ok(PAGE.includes('/api/app-commands/toggle'), 'toggle endpoint wired');
  assert.ok(PAGE.includes('includeDisabled=1'), 'management list includes hidden commands');
});
