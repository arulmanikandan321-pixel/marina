'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { createLspService, RECIPES } = require('../src/lsp');
const { createLspOwnAdapter } = require('../src/own/lsp');
const { createWorkspaceAdapter } = require('../src/own/workspace');
const presets = require('../src/presets');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fake-lsp-server.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parseMcp(res) { assert.ok(res && res.content && res.content[0]); return { isError: !!res.isError, body: JSON.parse(res.content[0].text) }; }
function fakeServers() {
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE] };
  return servers;
}
function mkService(dir, opts = {}) {
  return createLspService({
    servers: opts.servers || fakeServers(), allowWrite: true, diagnosticsWaitMs: 800, requestTimeoutMs: 5000,
    startupTimeoutMs: 5000, cacheDir: path.join(dir, '.lsp-cache'), syncIntervalMs: 0,
  }, { projectDir: dir });
}

test('REPL hooks + broad facades + maxCalls + inspect', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p109a-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  fs.writeFileSync(path.join(dir, 'a.js'), 'export const a = 1;\n');
  const cfg = {
    version: 1, projectDir: dir, mode: 'editing',
    adapters: {
      workspace: { enabled: true }, filesystem: { enabled: true, roots: [dir] },
      memory: { enabled: true }, semantic: { enabled: true, roots: [dir] },
    },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  try {
    const run = async (args) => parseMcp(await marina.call('workspace_repl_run', args)).body;
    let r = await run({ session: 'h1', code: `return {
      hooks: hooks.list(),
      lsp: typeof lsp.diagnosticsSummary + ':' + typeof lsp.organizeImports + ':' + typeof lsp.fixAll + ':' + typeof lsp.workspaceEdit,
      git: typeof git.status + ':' + typeof git.commit,
      skills: typeof skills.search,
      memory: typeof memory.save,
      edit: typeof edit.writeFile + ':' + typeof edit.applyWorkspaceEdit,
      fs: typeof fs.writeFile + ':' + typeof fs.unifiedDiff,
    };` });
    assert.equal(r.ok, true, r.error);
    assert.deepEqual(r.result.hooks, { before: 0, after: 0 });
    assert.match(r.result.lsp, /^function:function:function:function$/);
    assert.match(r.result.git, /^function:function$/);
    assert.equal(r.result.skills, 'function');
    assert.equal(r.result.memory, 'function');
    assert.match(r.result.edit, /^function:function$/);
    assert.match(r.result.fs, /^function:function$/);

    r = await run({ session: 'h1', code: `
      hooks.before(function(tool, args) { if (tool === 'filesystem_read_file') return false; });
      hooks.after(function(info) { (vars.seen = vars.seen || []).push(info.tool + ':' + info.ok); });
      let blocked = false;
      try { await fs.read('a.js'); } catch (e) { blocked = /blocked by REPL before hook/.test(e.message); }
      hooks.clear('before');
      const txt = await fs.read('a.js');
      return { blocked, hasExport: txt.indexOf('export const a') >= 0, seen: vars.seen, hooks: hooks.list() };
    ` });
    assert.equal(r.ok, true, r.error);
    assert.equal(r.result.blocked, true);
    assert.equal(r.result.hasExport, true);
    assert.deepEqual(r.result.seen, ['filesystem_read_file:true']);
    assert.deepEqual(r.result.hooks, { before: 0, after: 1 });
    assert.ok(r.historyCount >= 2);
    assert.ok(r.toolCalls >= 2);

    const insp = parseMcp(await marina.call('workspace_repl_inspect', { session: 'h1' }));
    assert.equal(insp.isError, false);
    assert.equal(insp.body.exists, true);
    assert.deepEqual(insp.body.hooks, { before: 0, after: 1 });
    assert.equal(insp.body.hookErrors.length, 0);
    assert.ok(insp.body.history.length >= 2);
    assert.ok(insp.body.history.some((h) => h.ok === true));

    const limited = await run({ session: 'h1', maxCalls: 2, code: `for (let i = 0; i < 4; i++) { await call('workspace_get_current_config', {}); } return 'done';` });
    assert.equal(limited.ok, false);
    assert.match(limited.error, /call limit exceeded/i);
    assert.equal(limited.toolCalls, 2);

    const afterErr = await run({ session: 'h1', code: `hooks.after(function(info) { if (info.tool === 'memory_get') throw new Error('hook boom'); }); try { await memory.get('nope'); } catch (e) {} return true;` });
    assert.equal(afterErr.ok, true);
    const insp2 = parseMcp(await marina.call('workspace_repl_inspect', { session: 'h1' })).body;
    assert.ok(insp2.hookErrors.some((e) => /hook boom/.test(e.error)));

    const ws = createWorkspaceAdapter({}, { projectDir: dir });
    assert.ok(ws.tools.some((t) => t.name === 'repl_inspect'));
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('real-world diagnostics summary + allServers workspace diagnostics + relatedInformation relativePath', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p109b-'));
  fs.writeFileSync(path.join(dir, 'good.ts'), 'export const good = 1;\n');
  fs.writeFileSync(path.join(dir, 'bad.ts'), 'ERROR broken();\nDEPRECATED old();\n');
  const servers = fakeServers();
  servers.json = { enabled: true, command: process.execPath, args: [FIXTURE] };
  const service = mkService(dir, { servers });
  try {
    const summary = await service.diagnosticsSummary({ maxFiles: 10 });
    assert.equal(summary.ok, true);
    assert.equal(summary.scanned, 2);
    assert.equal(summary.filesWithDiagnostics, 1);
    assert.equal(summary.cleanFiles, 1);
    assert.equal(summary.counts.error, 1);
    assert.equal(summary.counts.warning, 1);
    assert.equal(summary.byServer.typescript.error, 1);
    assert.equal(summary.byServer.typescript.warning, 1);
    assert.ok(summary.byCode.some((x) => x.code === 'FAKE1' && x.count === 1));
    assert.ok(summary.byCode.some((x) => x.code === 'DEP1' && x.count === 1));
    assert.equal(summary.bySource['fake-lsp'], 2);
    assert.equal(summary.topFiles[0].relativePath, 'bad.ts');
    assert.equal(summary.topFiles[0].count, 2);

    const multi = await service.diagnosticsSummary({ maxFiles: 10, servers: ['typescript', 'json'] });
    assert.equal(multi.counts.error, 2);
    assert.equal(multi.counts.warning, 2);
    assert.equal(multi.byServer.typescript.total, 2);
    assert.equal(multi.byServer.json.total, 2);
    assert.equal(multi.totalDiagnostics, 4);

    const ws = await service.workspaceDiagnostics({ allServers: true, maxFiles: 10 });
    const bad = ws.files.find((f) => f.relativePath === 'bad.ts');
    assert.ok(bad);
    assert.ok(Array.isArray(bad.servers) && bad.servers.some((s) => s.server === 'typescript'));
    assert.equal(bad.count, 2);

    const da = await service.diagnosticsAll({ path: 'bad.ts' });
    const dep = da.diagnostics.find((d) => d.code === 'DEP1');
    assert.equal(dep.relatedInformation[0].relativePath, 'bad.ts');

    const adapter = createLspOwnAdapter({ servers: fakeServers(), allowWrite: false, diagnosticsWaitMs: 800, requestTimeoutMs: 5000, startupTimeoutMs: 5000, cacheDir: path.join(dir, '.adapter-cache'), syncIntervalMs: 0 }, { projectDir: dir });
    try {
      assert.ok(adapter.tools.some((t) => t.name === 'lsp_diagnostics_summary'));
      assert.ok(adapter.tools.some((t) => t.name === 'lsp_organize_imports'));
      assert.ok(adapter.tools.some((t) => t.name === 'lsp_fix_all'));
    } finally {
      await adapter.service.stopAll();
      adapter.dispose();
    }
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});

test('lsp_organize_imports and lsp_fix_all: preview/diff/apply merged fix-all edits + policy gates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p109c-'));
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'function demo() {\n  return 1;\n}\n');
  fs.writeFileSync(path.join(dir, 'fix.ts'), 'function fix() {\n  return 2;\n}\n');
  const service = mkService(dir);
  try {
    const orgPreview = await service.organizeImports({ path: 'demo.ts' });
    assert.equal(orgPreview.ok, true);
    assert.equal(orgPreview.previewOnly, true);
    assert.equal(orgPreview.editCount, 1);
    assert.ok(Array.isArray(orgPreview.diffs) && /\/\/ organized/.test(orgPreview.diffs[0].diff));
    assert.ok(!fs.readFileSync(path.join(dir, 'demo.ts'), 'utf8').startsWith('// organized'));
    const orgApply = await service.organizeImports({ path: 'demo.ts', apply: true });
    assert.equal(orgApply.applied, true);
    assert.match(fs.readFileSync(path.join(dir, 'demo.ts'), 'utf8'), /^\/\/ organized/);

    const fixPreview = await service.fixAll({ path: 'fix.ts' });
    assert.equal(fixPreview.ok, true);
    assert.equal(fixPreview.previewOnly, true);
    assert.equal(fixPreview.actionCount, 2);
    assert.equal(fixPreview.editActionCount, 2);
    assert.equal(fixPreview.actions.length, 2);
    assert.equal(fixPreview.editCount, 2);
    assert.ok(Array.isArray(fixPreview.diffs) && /fixA/.test(fixPreview.diffs[0].diff) && /fixB/.test(fixPreview.diffs[0].diff));
    assert.equal(fs.readFileSync(path.join(dir, 'fix.ts'), 'utf8'), 'function fix() {\n  return 2;\n}\n');
    const fixApply = await service.fixAll({ path: 'fix.ts', apply: true });
    assert.equal(fixApply.applied, true);
    const fixed = fs.readFileSync(path.join(dir, 'fix.ts'), 'utf8');
    assert.match(fixed, /\/\/ fixA/);
    assert.match(fixed, /\/\/ fixB/);
    for (const tool of ['organize_imports', 'fix_all']) {
      assert.equal(presets.isToolDisabledByMode('planning', 'lsp', tool), true);
      assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', tool), true);
    }
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});
