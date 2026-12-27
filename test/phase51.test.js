'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runLspInstall, lspCatalog } = require('../src/lspInstall');
const { RECIPES } = require('../src/lsp');
const { MANUAL_GUIDES } = require('../src/lspManualGuides');
const { createLspService } = require('../src/lsp');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function touch(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '#!/usr/bin/env node\n', 'utf8'); }

test('lspInstall dry-run plan + manual providers + installer catalog metadata', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p51a-'));
  try {
    const env = { ...process.env, MARINA_HOME: home };
    const catalog = lspCatalog();
    assert.equal(catalog.length, 79, 'broad catalog (79 LSP recipes)');
    const manualIds = RECIPES.filter((r) => r.install && r.install.kind === 'manual').map((r) => r.id);
    assert.equal(manualIds.length, 24);
    assert.ok(Object.keys(MANUAL_GUIDES).length >= 48);
    for (const id of manualIds) {
      const g = MANUAL_GUIDES[id];
      assert.ok(g && g.summary, 'missing guide summary for ' + id);
      const hasSome = (Array.isArray(g.windows) && g.windows.length) || (Array.isArray(g.macos) && g.macos.length) || (Array.isArray(g.linux) && g.linux.length) || (Array.isArray(g.notes) && g.notes.length);
      assert.ok(hasSome, 'guide needs install commands/notes for ' + id);
    }
    const kinds = new Set(catalog.map((r) => r.install.kind));
    for (const k of ['npm', 'go', 'rustup', 'pip', 'gem', 'cargo', 'dotnet', 'composer', 'release', 'manual']) assert.ok(kinds.has(k), 'provider ' + k);
    assert.ok(catalog.find((r) => r.id === 'typescript').install.kind === 'npm');
    assert.ok(catalog.find((r) => r.id === 'go').install.package.includes('gopls'));
    assert.equal(catalog.find((r) => r.id === 'rust').install.kind, 'rustup');
    assert.equal(catalog.find((r) => r.id === 'dart').install.kind, 'release');
    assert.equal(catalog.find((r) => r.id === 'java').install.kind, 'release');
    assert.equal(catalog.find((r) => r.id === 'php').install.kind, 'composer');
    assert.equal(catalog.find((r) => r.id === 'swift').install.kind, 'manual');
    const res = await runLspInstall({ servers: ['typescript', 'yaml', 'json', 'go', 'rust', 'c', 'dart'], dryRun: true, force: true, env });
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.equal(res.root, path.join(home, 'lsp-servers'));
    assert.ok(res.plan.npm.packages.some((p) => p.startsWith('typescript-language-server@')));
    assert.ok(res.plan.npm.packages.some((p) => p.startsWith('typescript@5')));
    assert.ok(res.plan.npm.packages.some((p) => p.startsWith('yaml-language-server@')));
    assert.ok(res.plan.npm.packages.some((p) => p.startsWith('vscode-langservers-extracted@')));
    assert.ok(res.plan.go.packages.some((p) => p.includes('gopls')));
    assert.ok(res.plan.rustup.command.includes('rust-analyzer'));
    assert.deepEqual(res.manual, []);
    assert.ok(res.results.find((r) => r.server === 'c').status === 'dry-run');
    assert.ok(res.results.find((r) => r.server === 'dart').status === 'dry-run');
    assert.ok(res.plan.release.some((r) => r.server === 'c' && /clangd-windows|clangd-linux|clangd-mac/.test(r.url)));
    assert.ok(res.plan.release.some((r) => r.server === 'dart' && /dartsdk/.test(r.url)));
    assert.ok(res.results.find((r) => r.server === 'typescript').status === 'dry-run');
    const fakeBin = path.join(home, 'fakebin');
    touch(path.join(fakeBin, process.platform === 'win32' ? 'java.cmd' : 'java'));
    touch(path.join(fakeBin, process.platform === 'win32' ? 'composer.cmd' : 'composer'));
    touch(path.join(fakeBin, process.platform === 'win32' ? 'php.cmd' : 'php'));
    const env2 = { ...env, PATH: fakeBin + path.delimiter + (env.PATH || '') };
    const broad = await runLspInstall({ servers: ['fortran', 'ruby', 'toml', 'csharp', 'java', 'php', 'gleam', 'swift'], dryRun: true, force: true, env: env2 });
    assert.equal(broad.ok, true, JSON.stringify(broad.failed));
    assert.ok(broad.plan.pip.packages.includes('fortls'));
    assert.ok(broad.plan.gem.packages.includes('ruby-lsp'));
    assert.ok(broad.plan.cargo.packages.includes('taplo-cli'));
    assert.ok(broad.plan.dotnet.packages.includes('csharp-ls'));
    assert.ok(broad.plan.composer.packages.includes('phpactor/phpactor'));
    assert.ok(broad.plan.release.some((r) => r.server === 'java' && /jdtls/i.test(r.url)));
    assert.ok(broad.plan.release.some((r) => r.server === 'gleam' && /gleam/i.test(r.url)));
    assert.ok(broad.manual.some((m) => m.server === 'swift'));
    const missingPrereq = await runLspInstall({ servers: ['java'], dryRun: true, force: true, env: { ...env, PATH: '', Path: '' } });
    assert.equal(missingPrereq.ok, false);
    assert.match(missingPrereq.results.find((r) => r.server === 'java').error, /missing prerequisite.*java/i);
    const unknown = await runLspInstall({ servers: ['nope'], env });
    assert.equal(unknown.ok, false);
    assert.match(unknown.error, /unknown LSP server/);
    const none = await runLspInstall({ allMissing: true, env: env2, dryRun: true });
    assert.equal(none.ok, true, JSON.stringify(none.failed));
  } finally { rmDir(home); }
});

test('lspInstall installs into $MARINA_HOME/lsp-servers (fake runner), makes servers available without global installs, and honors npm prereq errors', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p51b-'));
  const project = path.join(home, 'proj'); fs.mkdirSync(project, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  // Stub `go` on PATH so the gopls install path is exercised on machines without a Go toolchain.
  const fakeBin = path.join(home, 'fakebin'); fs.mkdirSync(fakeBin, { recursive: true });
  if (process.platform === 'win32') fs.writeFileSync(path.join(fakeBin, 'go.cmd'), '@echo off\r\ngo version\r\n', 'utf8');
  else { fs.writeFileSync(path.join(fakeBin, 'go'), '#!/bin/sh\necho "go version go1.22.0 linux"\n', 'utf8'); fs.chmodSync(path.join(fakeBin, 'go'), 0o755); }
  env.PATH = fakeBin + path.delimiter + (env.PATH || env.Path || '');
  env.Path = env.PATH;
  const calls = [];
  const runner = async (exe, args, opts) => {
    calls.push({ exe, args });
    if (args[0] === 'install' && args.includes('--prefix')) {
      const prefix = args[args.indexOf('--prefix') + 1];
      const bins = path.join(prefix, 'node_modules', '.bin');
      for (const pkg of args.filter((a) => /@/.test(a) && !a.startsWith('--'))) {
        if (pkg.startsWith('typescript-language-server')) touch(path.join(bins, process.platform === 'win32' ? 'typescript-language-server.cmd' : 'typescript-language-server'));
        if (pkg.startsWith('typescript@')) touch(path.join(prefix, 'node_modules', 'typescript', 'lib', 'tsserver.js'));
        if (pkg.startsWith('yaml-language-server')) touch(path.join(bins, process.platform === 'win32' ? 'yaml-language-server.cmd' : 'yaml-language-server'));
        if (pkg.startsWith('vscode-langservers-extracted')) {
          touch(path.join(bins, process.platform === 'win32' ? 'vscode-json-language-server.cmd' : 'vscode-json-language-server'));
          touch(path.join(bins, process.platform === 'win32' ? 'vscode-html-language-server.cmd' : 'vscode-html-language-server'));
        }
      }
      return { ok: true, status: 0 };
    }
    if (args[0] === 'install') {
      touch(path.join(opts.env.GOBIN, process.platform === 'win32' ? 'gopls.exe' : 'gopls'));
      return { ok: true, status: 0 };
    }
    return { ok: true, status: 0 };
  };
  try {
    const res = await runLspInstall({ servers: ['typescript', 'yaml', 'json', 'go'], env, runner, force: true });
    assert.equal(res.ok, true, JSON.stringify(res.failed));
    assert.deepEqual(res.installed.map((x) => x.server).sort(), ['go', 'json', 'typescript', 'yaml']);
    assert.ok(calls.some((c) => c.args[0] === 'install' && c.args.includes('--prefix')));
    assert.ok(calls.some((c) => c.args[0] === 'install' && String(c.args[1]).includes('gopls')));

    const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
    const svc = createLspService({}, { projectDir: project });
    try {
      const st = svc.status();
      for (const id of ['typescript', 'yaml', 'json', 'go']) {
        const srv = st.servers.find((x) => x.id === id);
        assert.equal(srv.available, true, id + ' should resolve from managed bin dirs');
        assert.equal(srv.managed, true, id + ' should be marked managed');
        assert.ok(srv.installer && srv.installer.supported);
      }
      assert.ok(st.managedRoot.includes('lsp-servers'));
      const ts = st.servers.find((x) => x.id === 'typescript');
      const recipes = svc.recipes().find((r) => r.id === 'typescript');
      assert.ok(recipes, 'recipe present');
    } finally { svc.dispose(); if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; }

    // If npm prerequisite is missing, mark failed with clear message and do not run install.
    const noPathEnv = { ...process.env, MARINA_HOME: path.join(home, 'no-npm-home'), PATH: '', Path: '' };
    let called = false;
    const bad = await runLspInstall({ servers: ['typescript'], env: noPathEnv, force: true, runner: async () => { called = true; return { ok: true }; } });
    assert.equal(bad.ok, false);
    assert.equal(called, false);
    assert.equal(bad.failed[0].server, 'typescript');
    assert.match(bad.failed[0].error, /npm not found on PATH/);
  } finally { rmDir(home); }
});

test('LSP install API + dashboard LSP Servers modal wiring (opt-in; no downloads on status)', async () => {
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new (require('node:vm').Script)(script));
  for (const needle of ['id="langLspServersBtn"', 'id="langLspManage"', 'openLspServersModal', 'id="lspSrvList"', 'id="lspInstallAll"', 'data-lsp-install', 'data-lsp-guide', 'openLspInstallGuide', 'lspManualGuideText', 'Copy instructions', 'info-btn', '/api/lsp/install', 'lspPageSmoke', 'lspPageSmokeLive', '/api/lsp/smoke', 'runLspSmoke', 'Smoke matrix', 'Server info &amp; install', 'Server info: ', 'openLspInfoModal', 'data-lsp-run-server', '/api/lsp/run-command', 'lspRunOutput', 'Detected OS: ', 'lspManualRunButtonHtml', 'data-lsp-manual-run', 'runLspTableManualCommand', 'lsp-manual-run-btn', 'Install missing (auto)', 'no admin/global install', 'nothing downloads until you click', 'data-nav="sec-lsp"', 'href="#sec-lsp"', 'id="sec-lsp"', 'id="lspPageList"', 'id="lspPageSummary"', 'id="lspPageRefresh"', 'id="lspPageSync"', 'id="lspPageInstallMissing"', 'id="lspPageGuide"', 'function loadLspPage(', 'function installLspPageServers(', "{id:'sec-lsp'", 'loadLspPage()']) {
    assert.ok(html.includes(needle) || script.includes(needle), 'UI missing ' + needle);
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p51c-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const r = await fetch(dash.url + '/api/lsp/install', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ servers: ['typescript'], dryRun: true, force: true }) });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.dryRun, true);
    assert.ok(body.plan.npm.packages.some((p) => p.startsWith('typescript-language-server@')));
    assert.ok(body.lsp && body.lsp.managedRoot.includes('lsp-servers'));
    const st = await (await fetch(dash.url + '/api/lsp/status')).json();
    assert.ok(st.servers.every((s) => s.installer && typeof s.installer.supported === 'boolean'));
    assert.ok(st.servers.find((s) => s.id === 'json').installer.supported === true);
    assert.equal(st.servers.find((s) => s.id === 'dart').installer.supported, true);
    assert.equal(st.servers.find((s) => s.id === 'java').installer.supported, true);
    assert.equal(st.servers.find((s) => s.id === 'swift').installer.supported, false);
    const tsGuide = await (await fetch(dash.url + '/api/lsp/guide?server=typescript')).json();
    assert.equal(tsGuide.ok, true);
    assert.match(tsGuide.guide.summary, /Automatic managed install: npm package/);
    assert.ok(tsGuide.guide.windows.includes('marina lsp install typescript'));
    assert.ok(tsGuide.server.settings && Object.keys(tsGuide.server.settings).length > 0);
    const javaGuide = await (await fetch(dash.url + '/api/lsp/guide?server=java')).json();
    assert.equal(javaGuide.ok, true);
    assert.ok(/JDT|jdtls|JDK/i.test(javaGuide.guide.summary));
    assert.ok(javaGuide.guide.windows.length > 0);
    assert.match(javaGuide.guide.summary, /Automatic managed install: official release asset jdtls/);
    const dartGuide = await (await fetch(dash.url + '/api/lsp/guide?server=dart')).json();
    assert.ok(/Flutter|Dart/i.test(dartGuide.guide.summary));
    assert.ok(dartGuide.server && dartGuide.server.settings && Object.keys(dartGuide.server.settings).length > 0);
    assert.ok(dartGuide.server.initOptions && Object.keys(dartGuide.server.initOptions).length > 0);
    const smokeApi = await (await fetch(dash.url + '/api/lsp/smoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) })).json();
    assert.equal(smokeApi.ok, true);
    assert.equal(smokeApi.total, 79);
    assert.equal(smokeApi.mapped, 79);
    assert.equal(smokeApi.live, false);
    assert.equal((await fetch(dash.url + '/api/lsp/guide?server=nope')).status, 404);
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
