'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const presets = require('../src/presets');
const { Marina } = require('../src/router');
const { defaultConfig, validateConfig } = require('../src/config');
const { startDashboard } = require('../src/dashboard');
const { loadManifests } = require('../src/config');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

async function withMarina(promptsCfg, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p71-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p71home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    if (promptsCfg === undefined) delete cfg.prompts; else cfg.prompts = promptsCfg;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try { return await fn(marina, dir); }
    finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
}

test('no hard-coded 0.0.1 version literals remain in src (127.0.0.1 excepted)', () => {
  const srcDir = path.join(__dirname, '..', 'src');
  const offenders = [];
  (function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile() && ent.name.endsWith('.js')) {
        const text = fs.readFileSync(full, 'utf8').split('127.0.0.1').join('');
        if (text.includes('0.0.1') || text.includes("'0.1.0'") || text.includes('"0.1.0"')) offenders.push(path.relative(srcDir, full));
      }
    }
  })(srcDir);
  assert.deepEqual(offenders, [], 'hard-coded version literals in: ' + offenders.join(', '));
});

test('manifest defaultEnabled coherence: own=true, every external/remote=false', () => {
  const manifests = loadManifests(path.join(__dirname, '..', 'adapters'));
  assert.ok(manifests.size >= 50, 'manifests loaded: ' + manifests.size);
  for (const m of manifests.values()) {
    if (m.type === 'own') assert.equal(m.defaultEnabled, true, m.id + ' own manifest must default-enable');
    else assert.equal(m.defaultEnabled, false, m.id + ' (' + m.type + ') manifest must stay opt-in');
  }
});

test('query-projects mode denies mutating tools even under adapter wildcards', () => {
  const denied = [
    ['marina', 'execute_shell_command'], ['marina', 'create_text_file'], ['marina', 'write_memory'],
    ['marina', 'marina_eval'], ['code-tools', 'rename_symbol'], ['code-tools', 'move_file'],
    ['filesystem', 'write_file'], ['semantic', 'edit_symbol'], ['memory', 'memory_save'],
  ];
  for (const [adapter, toolName] of denied) {
    assert.equal(presets.isToolDisabledByMode('query-projects', adapter, toolName), true, adapter + '/' + toolName + ' denied in query-projects');
  }
  const allowed = [
    ['code-tools', 'find_symbol'], ['code-tools', 'find_references'], ['marina', 'read_file'],
    ['marina', 'find_symbol'], ['semantic', 'search_symbols'], ['semantic', 'impact_analysis'],
    ['memory', 'memory_list'], ['lsp', 'document_symbols'],
  ];
  for (const [adapter, toolName] of allowed) {
    assert.equal(presets.isToolDisabledByMode('query-projects', adapter, toolName), false, adapter + '/' + toolName + ' allowed in query-projects');
  }
});

test('prompt gate: explicit-disabled command cannot be fetched via legacy adapter__tool name', async () => {
  await withMarina({ disabled: ['docker_own_docker_status'] }, async (marina) => {
    const visible = marina.listPrompts().map((p) => p.name);
    assert.ok(!visible.includes('docker_own_docker_status'), 'flat name hidden');
    assert.equal(await marina.getPrompt('docker_own_docker_status', {}), null, 'flat get blocked');
    assert.equal(await marina.getPrompt('docker-own__docker_status', {}), null, 'legacy get blocked (no canonicalization bypass)');
  });
  await withMarina(undefined, async (marina) => {
    const got = await marina.getPrompt('docker-own__docker_status', {});
    assert.ok(got && got.messages && got.messages[0], 'legacy get resolves when enabled by default');
  });
});

function injectFakeAdapter(marina) {
  marina.state.set('fake-new', {
    id: 'fake-new',
    status: 'ready',
    kind: 'own',
    manifest: { type: 'own' },
    own: {
      prompts: () => [{ name: 'foo', description: 'fake late prompt' }],
      getPrompt: async () => ({ description: 'fake', messages: [{ role: 'user', content: { type: 'text', text: 'hi' } }] }),
    },
  });
}

test('prompt visibility: prompts discovered after materialization stay available-to-add', async () => {
  // Legacy prompts.disabled-only snapshot (as written by older toggles).
  await withMarina({ disabled: [] }, async (marina) => {
    const before = marina.listPrompts().map((p) => p.name);
    assert.ok(before.includes('memory_recall'), 'snapshot baseline captured');
    injectFakeAdapter(marina);
    const after = marina.listPrompts().map((p) => p.name);
    assert.ok(!after.includes('fake_new_foo'), 'late-discovered prompt is not silently enabled');
    const entry = marina.listPrompts({ includeDisabled: true }).find((p) => p.name === 'fake_new_foo');
    assert.ok(entry && entry.disabled === true, 'late prompt listed as available-to-add');
  });
  // Explicit enabled list: non-important prompts are active only when enabled.
  await withMarina({ disabled: [], enabled: ['memory_recall'] }, async (marina) => {
    injectFakeAdapter(marina);
    const names = marina.listPrompts().map((p) => p.name);
    assert.ok(names.includes('memory_recall'), 'explicitly enabled prompt active');
    assert.ok(!names.includes('fake_new_foo'), 'unlisted prompt stays available-to-add');
  });
  assert.equal(validateConfig({ prompts: { disabled: [], enabled: ['memory_recall'] } }).ok, true);
  assert.equal(validateConfig({ prompts: { enabled: 'memory_recall' } }).ok, false);
});

test('dashboard toggle: unknown prompt name is 404 and does not materialize config', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p71b-'));
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  delete cfg.prompts;
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const res = await post('/api/app-commands/toggle', { name: 'no_such_prompt_xyz', enabled: true });
    assert.equal(res.status, 404);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.prompts, undefined, 'unknown toggle must not materialize a prompts snapshot');
    assert.equal(marina.config.prompts && marina.config.prompts.disabled, undefined);
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});
