'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const projects = require('../src/projects');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function withHome(dir) {
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = dir;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}

test('mode presets gate tools/resources/prompts; setMode persists', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p15a-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'hello', 'utf8');
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir,
    adapters: { filesystem: { enabled: true, roots: [dir] }, memory: { enabled: true }, 'code-tools': { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    mode: 'interactive', context: 'opencode-full', tools: { disabled: [] }, secrets: { files: [] },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  try {
    // interactive requires confirm for writes
    const need = await marina.call('filesystem_write_file', { path: path.join(dir, 'w.txt'), content: 'x' });
    assert.equal(need.isError, true);
    assert.match(need.content[0].text, /Confirmation required/);
    const ok = await marina.call('filesystem_write_file', { path: path.join(dir, 'w.txt'), content: 'x', __confirm: true });
    assert.equal(ok.isError, undefined);

    // seed a memory note (before planning mode)
    await marina.call('memory_save', { title: 't', content: 'c' });

    // planning is read-only
    const m1 = marina.setMode('planning');
    assert.equal(m1.active, 'planning');
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).mode, 'planning');
    const names = marina.listTools().map((t) => t.name);
    assert.ok(names.includes('filesystem_read_file'));
    assert.ok(!names.includes('filesystem_write_file'));
    assert.ok(!names.includes('code_tools_move_file') || !names.includes('code_tools_rename_symbol'));
    const blocked = await marina.call('filesystem_write_file', { path: path.join(dir, 'w2.txt'), content: 'y' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /Disabled by Marina mode "planning"/);
    // memory retrieval still allowed in planning (and memory writes denied)
    assert.equal(marina.listResources().length, 1);
    const memDenied = await marina.call('memory_save', { content: 'x' });
    assert.equal(memDenied.isError, true);

    // editing allows writes without confirm
    marina.setMode('editing');
    const ed = await marina.call('filesystem_write_file', { path: path.join(dir, 'w3.txt'), content: 'z' });
    assert.equal(ed.isError, undefined);
    assert.equal(fs.readFileSync(path.join(dir, 'w3.txt'), 'utf8'), 'z');

    // no-memories hides memory tools/resources/prompts
    marina.setMode('no-memories');
    assert.ok(!marina.listTools().some((t) => t.name.startsWith('memory_')));
    assert.equal(marina.listResources().length, 0);
    assert.equal(marina.listPrompts().length, 2); // filesystem_inspect_folder + code_tools_static_checks remain
    assert.ok(!marina.listPrompts().some((p) => p.adapter === 'memory'), 'memory prompts hidden in no-memories mode');
    assert.equal(await marina.readResource('marina://memory/memory%3A%2F%2Fnone'), null);
    assert.ok(marina.listTools().some((t) => t.name === 'filesystem_read_file'));

    // query-projects allowlist
    marina.setMode('query-projects');
    const qn = marina.listTools().map((t) => t.name);
    assert.ok(qn.includes('filesystem_read_file') && qn.includes('filesystem_list_dir') && qn.includes('code_tools_find_symbol'));
    assert.ok(qn.includes('memory_list'));
    assert.ok(!qn.includes('memory_save'));
    assert.ok(!qn.includes('http_client_request'));
    const denied = await marina.call('memory_save', { content: 'nope' });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /Disabled by Marina mode/);

    // one-shot + benchmark exist and are read-only
    for (const id of ['one-shot', 'benchmark']) {
      marina.setMode(id);
      assert.ok(!marina.listTools().some((t) => t.name === 'filesystem_write_file'), id);
    }
    // all expected modes present
    assert.deepEqual(marina.getModeInfo().modes.map((m) => m.id).sort(), ['benchmark', 'editing', 'interactive', 'no-memories', 'no-onboarding', 'onboarding', 'one-shot', 'planning', 'query-projects']);
    assert.throws(() => marina.setMode('nope'), /unknown mode/);
  } finally { marina.stop(); restore(); rmDir(home); }
});

test('per-tool enable/disable toggle persists and blocks calls; contexts list all 18', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p15b-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.txt'), 'A', 'utf8');
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir, adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, mode: 'editing', context: 'opencode-full', tools: { disabled: [] }, secrets: { files: [] },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  try {
    assert.ok(marina.listTools().some((t) => t.name === 'filesystem_read_file'));
    const r = marina.setToolEnabled('filesystem_read_file', false);
    assert.equal(r.enabled, false);
    assert.deepEqual(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).tools.disabled, ['filesystem_read_file']);
    assert.ok(!marina.listTools().some((t) => t.name === 'filesystem_read_file'));
    const blocked = await marina.call('filesystem_read_file', { path: path.join(dir, 'a.txt') });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /Tool disabled in Marina configuration/);
    const all = marina.listAllTools();
    assert.equal(all.find((t) => t.name === 'filesystem_read_file').enabled, false);
    assert.throws(() => marina.setToolEnabled('bad name', false), /invalid tool name/);
    marina.setToolEnabled('filesystem_read_file', true);
    const ok = await marina.call('filesystem_read_file', { path: path.join(dir, 'a.txt') });
    assert.equal(ok.content[0].text, 'A');

    const BUILTIN_CONTEXTS = ['agent', 'antigravity', 'chatgpt', 'claude-code', 'codebuddy', 'codex', 'context.template', 'copilot-cli', 'desktop-app', 'grok', 'ide', 'jb-ai-assistant', 'jb-copilot-plugin', 'junie', 'oaicompat-agent', 'opencode-full', 'vscode', 'zcode'];
    const ctx = marina.getContextInfo();
    assert.ok(ctx.contexts.length >= 18);
    for (const id of BUILTIN_CONTEXTS) assert.ok(ctx.contexts.some((c) => c.id === id), 'missing built-in context ' + id);
    assert.equal(ctx.active, 'opencode-full');
    const c2 = marina.setContext('claude-code');
    assert.equal(c2.active, 'claude-code');
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).context, 'claude-code');
    assert.throws(() => marina.setContext('nope'), /unknown context/);
  } finally { marina.stop(); restore(); rmDir(home); }
});

test('dashboard APIs: modes, contexts, tool toggles, registered projects + runtime switch', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p15c-'));
  const restore = withHome(home);
  const dirA = path.join(home, 'projA'), dirB = path.join(home, 'projB');
  fs.mkdirSync(dirA); fs.mkdirSync(dirB);
  fs.writeFileSync(path.join(dirA, 'a.txt'), 'fromA', 'utf8');
  fs.writeFileSync(path.join(dirB, 'b.txt'), 'fromB', 'utf8');
  const cfgA = { version: 1, projectDir: dirA, adapters: { filesystem: { enabled: true, roots: [dirA] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, mode: 'interactive', context: 'opencode-full', tools: { disabled: [] }, secrets: { files: [] } };
  const cfgB = { version: 1, projectDir: dirB, adapters: { filesystem: { enabled: true, roots: [dirB] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, mode: 'editing', context: 'codex', tools: { disabled: [] }, secrets: { files: [] } };
  const pathA = path.join(dirA, 'marina.config.json'), pathB = path.join(dirB, 'marina.config.json');
  fs.writeFileSync(pathA, JSON.stringify(cfgA, null, 2)); fs.writeFileSync(pathB, JSON.stringify(cfgB, null, 2));
  const marina = new Marina(cfgA, { projectDir: dirA, configPath: pathA, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const base = dash.url;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

    const modes = await (await fetch(base + '/api/modes')).json();
    assert.equal(modes.active, 'interactive');
    assert.equal(modes.modes.length, 9);
    assert.equal((await post('/api/mode', { name: 'planning' })).status, 200);
    assert.equal((await post('/api/mode', { name: 'nope' })).status, 400);
    const st = await (await fetch(base + '/api/status')).json();
    assert.equal(st.mode, 'planning');
    const toolsP = await (await fetch(base + '/api/tools')).json();
    assert.ok(!toolsP.tools.some((t) => t.name === 'filesystem_write_file'));
    const allP = await (await fetch(base + '/api/tools/all')).json();
    assert.equal(allP.tools.find((t) => t.name === 'filesystem_write_file').disabledByMode, true);

    // tool toggle
    const tgl = await (await post('/api/tools/toggle', { tool: 'filesystem_read_file', enabled: false })).json();
    assert.equal(tgl.ok, true);
    assert.equal(tgl.tools.find((t) => t.name === 'filesystem_read_file').toggleDisabled, true);
    const callDis = await (await post('/api/call', { tool: 'filesystem_read_file', args: { path: path.join(dirA, 'a.txt') } })).json();
    assert.equal(callDis.result.isError, true);
    assert.equal((await post('/api/tools/toggle', { tool: 'filesystem_read_file', enabled: true })).status, 200);
    assert.equal((await post('/api/tools/toggle', { tool: 'x' })).status, 400);

    // contexts (18 built-ins + any local custom contexts)
    const ctxResp = await (await fetch(base + '/api/contexts')).json();
    assert.ok(ctxResp.contexts.length >= 18);
    for (const id of ['agent', 'opencode-full', 'zcode']) assert.ok(ctxResp.contexts.some((c) => c.id === id));
    assert.equal((await post('/api/context', { name: 'vscode' })).status, 200);
    assert.equal((await post('/api/context', { name: 'nope' })).status, 400);

    // projects: add + list + switch
    assert.equal((await post('/api/projects/add', { path: path.join(home, 'missing') })).status, 400);
    assert.equal((await (await post('/api/projects/add', { path: dirA })).json()).ok, true);
    const added = await (await post('/api/projects/add', { path: dirB, name: 'Beta' })).json();
    assert.equal(added.ok, true);
    const list1 = await (await fetch(base + '/api/projects')).json();
    assert.ok(list1.projects.some((p) => p.path === dirB && p.name === 'Beta'));
    assert.equal(list1.projects.find((p) => p.path === dirA).active, true);

    const sw = await (await post('/api/projects/switch', { name: 'Beta' })).json();
    assert.equal(sw.ok, true, 'switch failed: ' + JSON.stringify(sw));
    assert.equal(sw.active, dirB);
    assert.equal(sw.mode, 'editing');
    const cfgNow = await (await fetch(base + '/api/config')).json();
    assert.equal(cfgNow.config.projectDir, dirB);
    const callB = await (await post('/api/call', { tool: 'filesystem_read_file', args: { path: path.join(dirB, 'b.txt') } })).json();
    assert.equal(callB.result.content[0].text, 'fromB');
    const stAfter = await (await fetch(base + '/api/status')).json();
    assert.equal(stAfter.projectDir, dirB);
    assert.equal(stAfter.mode, 'editing');
    assert.equal((await post('/api/projects/switch', { name: 'nope' })).status, 404);
    const removed = await (await post('/api/projects/remove', { path: dirA })).json();
    assert.equal(removed.ok, true);
    assert.equal((await post('/api/projects/remove', { path: dirA })).status, 404);
  } finally {
    await dash.close(); marina.stop(); restore(); rmDir(home);
  }
});

test('CLI: project add/list/remove, --project status, mode/context list+use', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p15d-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dirB = path.join(home, 'cliProj'); fs.mkdirSync(dirB);
  fs.writeFileSync(path.join(dirB, 'x.txt'), 'X', 'utf8');
  const cfgB = { version: 1, projectDir: dirB, adapters: { filesystem: { enabled: true, roots: [dirB] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false }, mode: 'interactive', context: 'opencode-full', tools: { disabled: [] }, secrets: { files: [] } };
  fs.writeFileSync(path.join(dirB, 'marina.config.json'), JSON.stringify(cfgB, null, 2));
  const env = { ...process.env, MARINA_HOME: home };
  const run = (args, cwd = dirB) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: 'utf8' });
  try {
    let r = run(['project', 'add', dirB, '--name', 'CLIProj'], home);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /added CLIProj/);
    r = run(['project', 'list'], home);
    assert.match(r.stdout, /CLIProj/);
    // --project status from a different cwd resolves the project config
    r = run(['status', '--project', 'CLIProj'], home);
    assert.equal(r.status, 0, r.stderr);
    const st = JSON.parse(r.stdout);
    assert.equal(st.projectDir, dirB);
    assert.equal(st.adapters.find((a) => a.id === 'filesystem').status, 'ready');
    // mode/context list + use persist to config
    assert.match(run(['mode', 'list'], home).stdout, /planning/);
    assert.equal(run(['mode', 'use', 'planning'], dirB).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirB, 'marina.config.json'), 'utf8')).mode, 'planning');
    assert.equal(run(['mode', 'use', 'nope'], dirB).status, 1);
    assert.match(run(['context', 'list'], home).stdout, /opencode-full/);
    assert.equal(run(['context', 'use', 'claude-code'], dirB).status, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dirB, 'marina.config.json'), 'utf8')).context, 'claude-code');
    // registry helpers directly
    assert.ok(projects.find('CLIProj'));
    assert.equal(projects.remove('CLIProj'), true);
    assert.equal(projects.find('CLIProj'), null);
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
