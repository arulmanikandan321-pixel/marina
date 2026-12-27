'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');
const { RECIPES } = require('../src/lsp');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fake-lsp-server.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('Language Servers -> Add -> Automatically Sync (LSP): /api/lsp/sync detects languages, enables lsp adapter, matches LSP servers; UI wires button + Sync detected', async () => {
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.ok(script.includes('id="langAutoSyncLsp"'));
  assert.ok(script.includes('Automatically Sync (LSP)'));
  assert.ok(html.includes('id="langAutoInstallLsp"'));
  assert.ok(script.includes('autoInstall'));
  assert.ok(script.includes("j('/api/lsp/sync'"));
  assert.ok(script.includes('/api/language/sync'), 'legacy sync endpoint fallback preserved');
  assert.ok(html.includes('id="langSync"'));

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p50-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'export const demo = 1;\n', 'utf8');
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE], installHint: 'fake fixture' };
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { lsp: { enabled: false, servers, syncIntervalMs: 0, cacheDir: path.join(home, 'cache') } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    languageServers: [], languageServersAuto: false,
  };
  const cfgPath = path.join(dir, 'marina.config.json');
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const res = await fetch(dash.url + '/api/lsp/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.ok(body.detected.includes('typescript'));
    assert.ok(body.added.includes('typescript'));
    assert.ok(body.languageServers.includes('typescript'));
    assert.equal(body.lsp.ok, true);
    assert.ok(Array.isArray(body.lsp.available));
    assert.ok(body.lsp.available.includes('typescript'));
    const match = (body.lsp.matched || []).find((m) => m.server === 'typescript');
    assert.ok(match, 'typescript matched for detected language');
    assert.equal(match.available, true);
    assert.equal(match.language, 'typescript');
    // autoInstall when all matched servers are available skips downloads
    const auto = await (await fetch(dash.url + '/api/lsp/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoInstall: true }) })).json();
    assert.equal(auto.ok, true);
    assert.equal(auto.autoInstall, true);
    assert.ok(auto.install && auto.install.skipped === true);
    // lsp adapter auto-enabled and persisted
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'marina.config.json'), 'utf8'));
    assert.equal(saved.adapters.lsp.enabled, true);
    // Language Servers row LSP status reflects it
    const st = await (await fetch(dash.url + '/api/lsp/status')).json();
    assert.equal(st.ok, true);
    assert.ok(st.available.includes('typescript'));
    // Tool catalog now exposes the lsp tools
    const tools = marina.listTools().map((t) => t.name);
    assert.ok(tools.includes('lsp_status'));
    assert.ok(tools.includes('lsp_rename_preview'));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
