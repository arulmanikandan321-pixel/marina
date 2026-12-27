'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const presets = require('../src/presets');
const { defaultConfig, validateConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function withHome(dir) {
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}
const BUILTINS = ['agent', 'antigravity', 'chatgpt', 'claude-code', 'codebuddy', 'codex', 'context.template', 'copilot-cli', 'desktop-app', 'grok', 'ide', 'jb-ai-assistant', 'jb-copilot-plugin', 'junie', 'oaicompat-agent', 'opencode-full', 'vscode', 'zcode'];

test('contexts: built-in 18 + custom contexts from $MARINA_HOME/contexts (YAML/JSON metadata only)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p18a-'));
  const restore = withHome(home);
  const ctxDir = path.join(home, 'contexts'); fs.mkdirSync(ctxDir, { recursive: true });
  fs.writeFileSync(path.join(ctxDir, 'rust-dev.yml'), [
    'name: Rust Dev',
    'description: "Rust development context for Marina tests"',
    'transport: stdio',
    'prompt: |',
    '  secret prompt body should not be exposed',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(ctxDir, 'remote-ctx.json'), JSON.stringify({ name: 'Remote CTX', description: 'HTTP teammate context', transport: 'http' }));
  fs.writeFileSync(path.join(ctxDir, 'opencode-full.yml'), 'description: duplicate builtin id should be ignored\n');
  fs.writeFileSync(path.join(ctxDir, 'bad name.yml'), 'description: invalid id ignored\n');
  fs.writeFileSync(path.join(ctxDir, 'ignored.txt'), 'not a context');
  fs.mkdirSync(path.join(ctxDir, 'nested.yml')); // directory, must be ignored

  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  const marina = new Marina(defaultConfig(dir), { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const base = dash.url;
  try {
    const all = presets.getContexts();
    for (const id of BUILTINS) assert.ok(all.some((c) => c.id === id), 'missing builtin ' + id);
    const rust = all.find((c) => c.id === 'rust-dev');
    assert.ok(rust, 'custom yaml context discovered');
    assert.equal(rust.name, 'Rust Dev');
    assert.equal(rust.description, 'Rust development context for Marina tests');
    assert.equal(rust.source, 'custom');
    assert.equal(all.filter((c) => c.id === 'opencode-full').length, 1, 'custom file must not duplicate builtin');
    assert.ok(!all.some((c) => c.id === 'bad name' || c.id === 'nested' || c.id === 'ignored'));
    const remote = all.find((c) => c.id === 'remote-ctx');
    assert.ok(remote);
    assert.equal(remote.transport, 'http');
    assert.equal(remote.description, 'HTTP teammate context');

    // Never leak prompt bodies from custom context files.
    assert.ok(!JSON.stringify(all).includes('secret prompt body'));

    const info = marina.getContextInfo();
    const rInfo = info.contexts.find((c) => c.id === 'rust-dev');
    assert.equal(rInfo.source, 'custom');
    assert.equal(rInfo.custom, true);
    const builtinInfo = info.contexts.find((c) => c.id === 'vscode');
    assert.equal(builtinInfo.source, 'built-in');
    assert.equal(builtinInfo.custom, false);

    // Selecting custom context works + persists to config.
    const cfgPath = path.join(dir, 'marina.config.json');
    const cfg = defaultConfig(dir); cfg.audit = { enabled: false }; cfg.adapters = { filesystem: { enabled: true, roots: [dir] } };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const marina2 = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina2.init();
    try {
      const c2 = marina2.setContext('rust-dev');
      assert.equal(c2.active, 'rust-dev');
      assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).context, 'rust-dev');
      assert.equal(marina2.currentConfigInfo('0.0.1').context, 'rust-dev');
      assert.equal(validateConfig({ ...cfg, context: 'rust-dev' }).ok, true);
      assert.equal(validateConfig({ ...cfg, context: 'nope' }).ok, false);
      assert.throws(() => marina2.setContext('nope'), /unknown context/);
    } finally { marina2.stop(); }

    // Dashboard APIs + guide expose custom context metadata, not prompt body.
    const apiCtx = await (await fetch(base + '/api/contexts')).json();
    assert.ok(apiCtx.contexts.some((c) => c.id === 'rust-dev' && c.source === 'custom'));
    assert.ok(apiCtx.contexts.some((c) => c.id === 'remote-ctx' && c.transport === 'http'));
    const setCtx = await fetch(base + '/api/context', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'remote-ctx' }) });
    assert.equal(setCtx.status, 200);
    assert.equal((await setCtx.json()).active, 'remote-ctx');
    const guide = await (await fetch(base + '/api/config/guide')).json();
    assert.ok(guide.guide.includes('`rust-dev` (stdio, custom) — Rust development context for Marina tests'));
    assert.ok(!guide.guide.includes('secret prompt body'));
  } finally {
    await dash.close(); marina.stop(); restore(); rmDir(home);
  }
});

test('CLI context list/use includes custom contexts from MARINA_HOME/contexts', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p18b-'));
  const ctxDir = path.join(home, 'contexts'); fs.mkdirSync(ctxDir, { recursive: true });
  fs.writeFileSync(path.join(ctxDir, 'zig-dev.yml'), 'description: Zig development preset\n');
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  const cfg = defaultConfig(dir); cfg.audit = { enabled: false };
  fs.writeFileSync(path.join(dir, 'marina.config.json'), JSON.stringify(cfg, null, 2));
  const env = { ...process.env, MARINA_HOME: home };
  try {
    const list = spawnSync(process.execPath, [BIN, 'context', 'list'], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /zig-dev\s+\[stdio, custom\] — Zig development preset/);
    assert.match(list.stdout, /opencode-full/);
    const use = spawnSync(process.execPath, [BIN, 'context', 'use', 'zig-dev'], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(use.status, 0, use.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'marina.config.json'), 'utf8')).context, 'zig-dev');
  } finally {
    rmDir(home);
  }
});
