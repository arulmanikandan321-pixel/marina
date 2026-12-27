'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { getContexts } = require('../src/presets');
const { buildContextExport, applyContextExport, CONTEXT_RECIPES } = require('../src/contextExport');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');
const BUILTINS = ['agent', 'antigravity', 'chatgpt', 'claude-code', 'codebuddy', 'codex', 'context.template', 'copilot-cli', 'desktop-app', 'grok', 'ide', 'jb-ai-assistant', 'jb-copilot-plugin', 'junie', 'oaicompat-agent', 'opencode-full', 'vscode', 'zcode'];

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('all 18 built-in contexts produce valid, client-shaped MCP exports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p57a-'));
  try {
    assert.equal(BUILTINS.length, 18);
    for (const id of BUILTINS) {
      assert.ok(getContexts().some((c) => c.id === id), 'missing context ' + id);
      const res = buildContextExport(id, { cwd: dir, dryRun: true });
      assert.equal(res.ok, true);
      assert.equal(res.id, id);
      assert.equal(res.written, false);
      assert.ok(res.text.length > 10);
      assert.ok(res.cli.length > 5);
      assert.ok(res.configPath.startsWith(dir));
      if (res.format === 'json') {
        const parsed = JSON.parse(res.text);
        assert.ok(parsed && typeof parsed === 'object');
      }
    }
    const oc = buildContextExport('opencode-full', { cwd: dir, dryRun: true });
    assert.equal(oc.transport, 'stdio');
    assert.equal(oc.configKind, 'mcp.servers');
    assert.equal(oc.configPath, path.join(dir, 'opencode.json'));
    assert.equal(oc.config.mcp.servers.marina.type, 'local');
    assert.ok(oc.config.mcp.servers.marina.args.includes('mcp'));

    const vs = buildContextExport('vscode', { cwd: dir, dryRun: true });
    assert.equal(vs.configKind, 'servers');
    assert.equal(vs.config.servers.marina.type, 'stdio');

    const codex = buildContextExport('codex', { cwd: dir, dryRun: true });
    assert.equal(codex.format, 'toml');
    assert.equal(codex.configKind, 'mcp_servers');
    assert.match(codex.text, /^\[mcp_servers\.marina\]\r?\ncommand = "/);
    assert.match(codex.text, /args = \["/);

    const cgpt = buildContextExport('chatgpt', { cwd: dir, dryRun: true, port: 4399 });
    assert.equal(cgpt.transport, 'http');
    assert.equal(cgpt.entry.url, 'http://127.0.0.1:4399/mcp');
    assert.equal(cgpt.entry.headers, undefined);
    const cgptTok = buildContextExport('chatgpt', { cwd: dir, dryRun: true, token: 'secret-xyz' });
    assert.equal(cgptTok.entry.headers['x-marina-token'], 'secret-xyz');

    const stdioForHttp = buildContextExport('chatgpt', { cwd: dir, dryRun: true, stdio: true });
    assert.equal(stdioForHttp.transport, 'stdio');
    const forcedHttp = buildContextExport('codex', { cwd: dir, dryRun: true, http: true });
    assert.equal(forcedHttp.transport, 'http');
    assert.throws(() => buildContextExport('nope', { cwd: dir }), /unknown context/);
    assert.throws(() => buildContextExport('chatgpt', { cwd: dir, port: 99999 }), /invalid port/);
  } finally { rmDir(dir); }
});

test('safe merge: preserves unrelated keys, idempotent re-export, refuses invalid JSON, custom context fallback', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p57b-'));
  try {
    const ocPath = path.join(dir, 'opencode.json');
    fs.writeFileSync(ocPath, JSON.stringify({ theme: 'dark', mcp: { servers: { existing: { type: 'local', command: ['x'] } } } }, null, 2));
    const first = applyContextExport('opencode-full', { cwd: dir });
    assert.equal(first.written, true);
    let cfg = JSON.parse(fs.readFileSync(ocPath, 'utf8'));
    assert.equal(cfg.theme, 'dark');
    assert.deepEqual(cfg.mcp.servers.existing, { type: 'local', command: ['x'] });
    assert.ok(cfg.mcp.servers.marina);
    const second = applyContextExport('opencode-full', { cwd: dir });
    assert.equal(JSON.stringify(second.config), JSON.stringify(cfg));

    // TOML section replacement keeps other sections untouched.
    const tomlPath = path.join(dir, 'config.toml');
    fs.writeFileSync(tomlPath, '[model_providers.custom]\nname = "test"\n\n[mcp_servers.marina]\ncommand = "old"\n\n[other]\nvalue = 1\n');
    applyContextExport('codex', { cwd: dir, out: tomlPath });
    const toml = fs.readFileSync(tomlPath, 'utf8');
    assert.match(toml, /\[model_providers\.custom\]/);
    assert.match(toml, /value = 1/);
    assert.equal((toml.match(/\[mcp_servers\.marina\]/g) || []).length, 1);
    assert.ok(!toml.includes('command = "old"'));
    applyContextExport('codex', { cwd: dir, out: tomlPath });
    assert.equal((fs.readFileSync(tomlPath, 'utf8').match(/\[mcp_servers\.marina\]/g) || []).length, 1);

    // Invalid JSON must not be clobbered.
    const bad = path.join(dir, 'opencode.json');
    fs.writeFileSync(bad, '{not-json');
    assert.throws(() => applyContextExport('opencode-full', { cwd: dir }), /not valid JSON/);
    assert.equal(fs.readFileSync(bad, 'utf8'), '{not-json');

    // Custom context metadata gets a standard mcpServers fallback.
    const home = path.join(dir, 'home');
    const ctxDir = path.join(home, 'contexts'); fs.mkdirSync(ctxDir, { recursive: true });
    fs.writeFileSync(path.join(ctxDir, 'my-client.json'), JSON.stringify({ name: 'My Client', description: 'Custom', transport: 'stdio' }));
    const prev = process.env.MARINA_HOME;
    process.env.MARINA_HOME = home;
    try {
      const custom = buildContextExport('my-client', { cwd: dir, dryRun: true });
      assert.equal(custom.source, 'custom');
      assert.equal(custom.configKind, 'mcpServers');
      assert.equal(custom.configPath, path.join(dir, 'mcp.json'));
      assert.ok(JSON.parse(custom.text).mcpServers.marina.command);
    } finally {
      if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    }
    assert.equal(Object.keys(CONTEXT_RECIPES).length, 18);
  } finally { rmDir(dir); }
});

test('CLI context export + context use --export', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p57c-'));
  try {
    const home = path.join(dir, 'home'); fs.mkdirSync(home);
    const env = { ...process.env, MARINA_HOME: home };
    const run = (args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
    assert.equal(run(['init']).status, 0);

    const preview = run(['context', 'export', 'opencode-full']);
    assert.equal(preview.status, 0);
    assert.match(preview.stdout, /"servers": \{\s*"marina"/);
    assert.equal(fs.existsSync(path.join(dir, 'opencode.json')), false);

    const written = run(['context', 'export', 'opencode-full', '--write', '--auto-dashboard']);
    assert.equal(written.status, 0);
    const oc = JSON.parse(fs.readFileSync(path.join(dir, 'opencode.json'), 'utf8'));
    assert.equal(oc.mcp.servers.marina.env.MARINA_AUTO_DASHBOARD, '1');

    const used = run(['context', 'use', 'claude-code', '--export', '--out', 'custom-mcp.json', '--project', 'demo']);
    assert.equal(used.status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'marina.config.json'), 'utf8')).context, 'claude-code');
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'custom-mcp.json'), 'utf8')).mcpServers.marina.args.includes('--project'));

    const codexOut = run(['context', 'export', 'codex', '--write', '--out', 'codex.toml']);
    assert.equal(codexOut.status, 0);
    assert.match(fs.readFileSync(path.join(dir, 'codex.toml'), 'utf8'), /\[mcp_servers\.marina\]/);

    const bad = run(['context', 'export', 'unknown-id']);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /unknown context/);
  } finally { rmDir(dir); }
});

test('projects: quoted paths and ~ home expansion are accepted', () => {
  const projects = require('../src/projects');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p57proj-'));
  const src = path.join(home, 'srcproj'); fs.mkdirSync(src);
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    assert.equal(projects.expandHome('"C:\\some\\where"'), 'C:\\some\\where');
    assert.equal(projects.expandHome('~'), os.homedir());
    const quoted = projects.add('"' + src + '"');
    assert.equal(path.resolve(quoted.path).toLowerCase(), path.resolve(src).toLowerCase());
    const homeEntry = projects.add('~');
    assert.equal(path.resolve(homeEntry.path).toLowerCase(), path.resolve(os.homedir()).toLowerCase());
    assert.ok(projects.list().length >= 2);
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('dashboard /api/contexts/export preview + redaction + safe write', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p57d-'));
  const marina = new Marina(defaultConfig(dir), { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (body) => fetch(dash.url + '/api/contexts/export', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  try {
    const preview = await post({ name: 'vscode' });
    assert.equal(preview.status, 200);
    const p = await preview.json();
    assert.equal(p.ok, true);
    assert.equal(p.configKind, 'servers');
    assert.equal(p.written, false);
    assert.equal(fs.existsSync(path.join(dir, '.vscode', 'mcp.json')), false);

    const redacted = await (await post({ name: 'chatgpt', token: 'top-secret' })).json();
    assert.equal(redacted.entry.headers['x-marina-token'], '[redacted]');
    assert.ok(!redacted.text.includes('top-secret'));

    const write = await post({ name: 'opencode-full', write: true });
    assert.equal(write.status, 200);
    assert.equal((await write.json()).written, true);
    assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'opencode.json'), 'utf8')).mcp.servers.marina);

    const escape = await post({ name: 'ide', write: true, out: '../escape.json' });
    assert.equal(escape.status, 400);
    assert.match((await escape.json()).error, /projectDir/);

    const bad = await post({ name: 'missing' });
    assert.equal(bad.status, 400);

    // /api/contexts carries per-context config info for the dashboard info line.
    const ctxs = await (await fetch(dash.url + '/api/contexts')).json();
    const vsInfo = ctxs.contexts.find((c) => c.id === 'vscode');
    assert.equal(vsInfo.configKind, 'servers');
    assert.equal(vsInfo.configPath, '.vscode/mcp.json');
    assert.equal(vsInfo.format, 'json');
    assert.ok(vsInfo.notes.length > 5);
    const codexInfo = ctxs.contexts.find((c) => c.id === 'codex');
    assert.equal(codexInfo.configKind, 'mcp_servers');
    assert.equal(codexInfo.format, 'toml');
    const chatgptInfo = ctxs.contexts.find((c) => c.id === 'chatgpt');
    assert.equal(chatgptInfo.transport, 'http');
    assert.ok(chatgptInfo.notes.includes('4312'));

    // Add-project guidance: empty input must explain itself, Enter key submits.
    const page = await (await fetch(dash.url + '/')).text();
    assert.ok(page.includes('Type a project folder path first'), 'empty add-project guidance present');
    assert.ok(page.includes('addProjectFromInput'), 'add project handler present');
    assert.ok(page.includes("ev.key==='Enter'"), 'Enter key submits add project');
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});
