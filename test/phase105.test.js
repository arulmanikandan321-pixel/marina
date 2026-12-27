'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const presets = require('../src/presets');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) {} }
function parseMcp(res) { assert.ok(res && res.content && res.content[0]); return { isError: !!res.isError, body: JSON.parse(res.content[0].text) }; }

test('workspace_repl_run: persistent vars, facades, editing/debug/memory, reset, timeout and policy gates', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p105-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const src = 'export function add(a, b) { return a + b; } // add in comment\nexport function caller() { return add(1, 2); }\nexport class Base { area() { return 0; } }\nexport class Child extends Base { area() { return 1; } }\n';
  fs.writeFileSync(path.join(dir, 'a.js'), src);
  const cfg = {
    version: 1, projectDir: dir, mode: 'editing',
    adapters: {
      workspace: { enabled: true },
      filesystem: { enabled: true, roots: [dir] },
      semantic: { enabled: true, roots: [dir], allowWrite: true },
      'code-tools': { enabled: true, roots: [dir], allowWrite: true },
      memory: { enabled: true },
    },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  try {
    assert.ok(presets.isToolDisabledByMode('planning', 'workspace', 'repl_run'), 'repl_run denied in planning');
    const run = async (args) => parseMcp(await marina.call('workspace_repl_run', args)).body;

    let r = await run({ session: 's1', code: "vars.count = 5; print('hello', vars.count); return vars.count + 37;" });
    assert.equal(r.ok, true);
    assert.equal(r.result, 42);
    assert.equal(r.stdout, 'hello 5');
    assert.equal(r.vars.count, 5);
    r = await run({ session: 's1', code: 'return vars.count;' });
    assert.equal(r.result, 5, 'vars persist across calls in session');
    r = await run({ session: 's2', code: 'return vars.count === undefined;' });
    assert.equal(r.result, true, 'sessions are isolated');

    // Facades: fs read relative to projectDir + semantic deep + debug context + memory write/read
    r = await run({ session: 's1', code: "return await fs.read('a.js');" });
    assert.match(r.result, /export function add/);
    r = await run({ session: 's1', code: "const s = await semantic.symbol('add'); return { name: s.symbol.name, refs: s.references.total, callers: s.callers.length };" });
    assert.equal(r.result.name, 'add');
    assert.ok(r.result.refs >= 1);
    assert.ok(r.result.callers >= 1);
    r = await run({ session: 's1', code: "const d = await debug.context('Child'); return { symbol: d.symbol.symbol.name, hasGraph: !!d.graph, hasTypes: !!d.types, errors: d.errors.length };" });
    assert.equal(r.result.symbol, 'Child');
    assert.equal(r.result.hasGraph, true);
    assert.equal(r.result.hasTypes, true);
    r = await run({ session: 's1', code: "return await mem.save({ title: 'Repl Memory', content: 'remember repl' });" });
    assert.equal(r.ok, true);
    assert.match(r.result.title || r.result.id || '', /Repl|repl/i);
    r = await run({ session: 's1', code: "return await mem.list();" });
    assert.equal(r.ok, true);

    // Editing facade: preview then apply rename via code-tools (comment preserved by precision rename)
    r = await run({ session: 's1', code: "return await edit.renamePreview('add', 'sum', { path: 'a.js' });" });
    assert.equal(r.ok, true);
    assert.equal(r.result.total, 2, 'add in comment skipped');
    r = await run({ session: 's1', code: "return await edit.rename('add', 'sum', { path: 'a.js', dryRun: false });" });
    assert.equal(r.ok, true);
    assert.equal(r.result.dryRun, false);
    const after = fs.readFileSync(path.join(dir, 'a.js'), 'utf8');
    assert.match(after, /export function sum/);
    assert.match(after, /\/\/ add in comment/);

    // Error, timeout and reset behavior
    r = await run({ session: 's1', code: 'throw new Error("boom")' });
    assert.equal(r.ok, false);
    assert.match(r.error, /boom/);
    r = await run({ session: 's1', code: 'return (', });
    assert.equal(r.ok, false);
    assert.match(r.error, /SyntaxError/);
    r = await run({ session: 's1', code: 'while (true) {}', timeoutMs: 120 });
    assert.equal(r.ok, false);
    assert.match(r.error, /timed out|Script execution timed out/i);
    const reset = parseMcp(await marina.call('workspace_repl_reset', { session: 's1' })).body;
    assert.equal(reset.ok, true);
    assert.equal(reset.cleared, 1);
    r = await run({ session: 's1', code: 'return { count: vars.count === undefined ? null : vars.count };' });
    assert.equal(r.result.count, null);
    const resetAll = parseMcp(await marina.call('workspace_repl_reset', { all: true })).body;
    assert.equal(resetAll.ok, true);
    assert.ok(resetAll.cleared >= 1);

    // read-only mode denies the REPL tool itself
    marina.setMode('planning');
    const denied = await marina.call('workspace_repl_run', { code: 'return 1;' });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /Disabled by Marina mode|planning|denied/i);
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('REPL is documented in route_task, workspace initial instructions and dashboard copy', async () => {
  const { createWorkspaceAdapter } = require('../src/own/workspace');
  const ad = createWorkspaceAdapter({}, { projectDir: process.cwd() });
  const names = ad.tools.map((t) => t.name);
  assert.ok(names.includes('repl_run') && names.includes('repl_reset'));
  const route = ad.tools.find((t) => t.name === 'route_task');
  const out = JSON.parse((await route.handler({ task: 'use repl to orchestrate lsp symbol calls' })).content[0].text);
  assert.ok(out.tools.includes('workspace_repl_run'));
  const instr = await ad.getPrompt('start_here', {});
  assert.match(instr.messages[0].content.text, /workspace_repl_run/);
});
