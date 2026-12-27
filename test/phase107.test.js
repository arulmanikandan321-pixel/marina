'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLspService, RECIPES } = require('../src/lsp');
const { createLspOwnAdapter } = require('../src/own/lsp');
const presets = require('../src/presets');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fake-lsp-server.js');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function fakeServers(extraArgs = []) {
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE, ...extraArgs] };
  return servers;
}
function mkService(dir, opts = {}) {
  return createLspService({
    servers: opts.servers || fakeServers(),
    allowWrite: opts.allowWrite !== false,
    diagnosticsWaitMs: 800,
    requestTimeoutMs: 5000,
    startupTimeoutMs: 5000,
    cacheDir: path.join(dir, '.lsp-cache'),
    syncIntervalMs: 0,
  }, { projectDir: dir });
}
function parseToolRes(res) { assert.ok(res && res.content && res.content[0]); return { isError: !!res.isError, body: JSON.parse(res.content[0].text) }; }

test('real LSP diagnostics: multi-server aggregate, tags/relatedInformation/codeDescription and dynamic capability registration', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p107a-'));
  fs.writeFileSync(path.join(dir, 'dep.ts'), 'DEPRECATED old();\nERROR broken();\n');
  const servers = fakeServers(['--register-capability']);
  servers.json = { enabled: true, command: process.execPath, args: [FIXTURE] };
  const service = mkService(dir, { servers });
  try {
    await service.documentSymbols({ path: 'dep.ts' });
    await new Promise((r) => setTimeout(r, 150));
    const st = service.status();
    const ts = st.servers.find((x) => x.id === 'typescript');
    assert.ok(Array.isArray(ts.dynamicRegistrations));
    assert.ok(ts.dynamicRegistrations.some((r) => r.id === 'reg-will-rename' && r.method === 'workspace/willRenameFiles'));

    const one = await service.diagnosticsAll({ path: 'dep.ts' });
    assert.equal(one.ok, true);
    assert.equal(one.serverCount, 1);
    assert.equal(one.counts.error, 1);
    assert.equal(one.counts.warning, 1);
    const dep = one.diagnostics.find((d) => d.code === 'DEP1');
    assert.ok(dep, 'DEP1 diagnostic present');
    assert.deepEqual(dep.tags, ['deprecated']);
    assert.equal(dep.codeDescription, 'https://example.test/deprecated');
    assert.ok(Array.isArray(dep.relatedInformation) && dep.relatedInformation.length >= 1);
    assert.match(dep.relatedInformation[0].message, /related deprecated usage/);
    assert.ok(dep.relatedInformation[0].file.endsWith('dep.ts'));

    const many = await service.diagnosticsAll({ path: 'dep.ts', servers: ['typescript', 'json'] });
    assert.equal(many.ok, true);
    assert.equal(many.serverCount, 2);
    assert.equal(many.servers.length, 2);
    assert.ok(many.servers.every((s) => s.ok));
    assert.equal(many.counts.error, 2);
    assert.equal(many.counts.warning, 2);
    assert.ok(many.diagnostics.some((d) => d.server === 'json'));
    assert.ok(many.diagnostics.some((d) => d.server === 'typescript'));
    const onlyErr = await service.diagnosticsAll({ path: 'dep.ts', severity: 'error' });
    assert.equal(onlyErr.counts.error >= 1, true);
    assert.ok(onlyErr.diagnostics.every((d) => d.severity === 'error'));
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});

test('lsp_code_intelligence extended sections (diagnosticsAll + signatureHelp/codeActions/semanticTokens/inlayHints/hierarchies/completion)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p107b-'));
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'function demo(x: number) {\n  return x;\n}\n');
  const adapter = createLspOwnAdapter({
    servers: fakeServers(), allowWrite: false, diagnosticsWaitMs: 800, requestTimeoutMs: 5000,
    startupTimeoutMs: 5000, cacheDir: path.join(dir, '.lsp-cache'), syncIntervalMs: 0,
  }, { projectDir: dir });
  try {
    const tool = adapter.tools.find((t) => t.name === 'lsp_code_intelligence' || t.name === 'code_intelligence');
    assert.ok(tool, 'lsp_code_intelligence tool exists');
    const res = parseToolRes(await tool.handler({
      path: 'demo.ts', line: 1, character: 10,
      include: ['diagnosticsAll', 'symbols', 'signatureHelp', 'codeActions', 'documentHighlights', 'semanticTokens', 'inlayHints', 'callHierarchy', 'typeHierarchy', 'selectionRanges', 'documentDiagnostic', 'completion'],
    }));
    assert.equal(res.isError, false);
    assert.equal(res.body.ok, true);
    for (const key of ['diagnosticsAll', 'symbols', 'signatureHelp', 'codeActions', 'documentHighlights', 'semanticTokens', 'inlayHints', 'callHierarchy', 'typeHierarchy', 'selectionRanges', 'documentDiagnostic', 'completion']) {
      assert.ok(res.body.sections[key], 'missing section ' + key + ' errors=' + JSON.stringify(res.body.errors));
    }
    assert.equal(res.body.sections.diagnosticsAll.serverCount >= 1, true);
  } finally {
    await adapter.service.stopAll();
    adapter.dispose();
    rmDir(dir);
  }
});

test('codeActionApply supports selection ranges, codeAction/resolve enrichment and unified diff previews', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p107c-'));
  const file = path.join(dir, 'demo.ts');
  fs.writeFileSync(file, 'function demo() {\n  const x = 1;\n  return x;\n}\n');
  const service = mkService(dir);
  try {
    const preview = await service.codeActionApply({
      path: 'demo.ts', range: { start: { line: 2, character: 1 }, end: { line: 3, character: 10 } }, title: 'Extract',
    });
    assert.equal(preview.ok, true);
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.resolved, true);
    assert.equal(preview.editCount, 1);
    assert.ok(Array.isArray(preview.diffs) && preview.diffs.length === 1);
    assert.match(preview.diffs[0].diff, /\/\*extracted\*\//);
    assert.equal(fs.readFileSync(file, 'utf8'), 'function demo() {\n  const x = 1;\n  return x;\n}\n');
    const applied = await service.codeActionApply({
      path: 'demo.ts', range: { start: { line: 2, character: 1 }, end: { line: 3, character: 10 } }, title: 'Extract', apply: true,
    });
    assert.equal(applied.applied, true);
    assert.equal(applied.rolledBack, false);
    assert.match(fs.readFileSync(file, 'utf8'), /\/\*extracted\*\//);
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});

test('lsp_rename_file: willRenameFiles preview/diff, atomic apply with import update, overwrite guard and policy gates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p107d-'));
  fs.writeFileSync(path.join(dir, 'b.ts'), 'export const b = 1;\n');
  fs.writeFileSync(path.join(dir, 'a.ts'), "import { b } from './b';\nexport const a = b;\n");
  const service = mkService(dir);
  try {
    await service.documentSymbols({ path: 'a.ts' }); // open caller so the fake server tracks it
    const preview = await service.renameFile({ path: 'b.ts', targetPath: 'c.ts' });
    assert.equal(preview.ok, true);
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.applied, false);
    assert.equal(preview.editCount, 1);
    assert.equal(preview.fileCount, 1);
    assert.equal(preview.files[0].relativePath, 'a.ts');
    assert.ok(Array.isArray(preview.diffs) && preview.diffs.length === 1);
    assert.match(preview.diffs[0].diff, /\.\/c/);
    assert.ok(fs.existsSync(path.join(dir, 'b.ts')) && !fs.existsSync(path.join(dir, 'c.ts')));
    const applied = await service.renameFile({ path: 'b.ts', targetPath: 'c.ts', apply: true });
    assert.equal(applied.ok, true);
    assert.equal(applied.applied, true);
    assert.equal(applied.moved.from, 'b.ts');
    assert.equal(applied.moved.to, 'c.ts');
    assert.ok(!fs.existsSync(path.join(dir, 'b.ts')) && fs.existsSync(path.join(dir, 'c.ts')));
    assert.match(fs.readFileSync(path.join(dir, 'a.ts'), 'utf8'), /from '\.\/c'/);
    fs.writeFileSync(path.join(dir, 'existing.ts'), 'export const existing = 1;\n');
    await assert.rejects(() => service.renameFile({ path: 'c.ts', targetPath: 'existing.ts' }), /target already exists/);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'rename_file'), true);
    assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', 'rename_file'), true);
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});

test('LSP-backed rename verification: detect new errors, rollbackOnNewErrors restores files, preview contains diffs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p107e-'));
  const content = 'demo() {}\nsecond() {}\n';
  fs.writeFileSync(path.join(dir, 'roll.ts'), content);
  fs.writeFileSync(path.join(dir, 'roll2.ts'), content);
  const service = mkService(dir);
  try {
    const preview = await service.rename({ path: 'roll.ts', line: 1, character: 1, newName: 'renamed' });
    assert.equal(preview.previewOnly, true);
    assert.ok(Array.isArray(preview.diffs) && preview.diffs.length === 1);
    assert.match(preview.diffs[0].diff, /renamed/);

    const rolled = await service.rename({ path: 'roll.ts', line: 1, character: 1, newName: 'ERROR', apply: true, rollbackOnNewErrors: true });
    assert.equal(rolled.applied, false);
    assert.equal(rolled.rolledBack, true);
    assert.ok(rolled.verification && rolled.verification.newErrors >= 1);
    assert.equal(fs.readFileSync(path.join(dir, 'roll.ts'), 'utf8'), content);

    const warned = await service.rename({ path: 'roll2.ts', line: 1, character: 1, newName: 'ERROR', apply: true, verify: true });
    assert.equal(warned.applied, true);
    assert.equal(warned.rolledBack || false, false);
    assert.ok(warned.verification && warned.verification.newErrors >= 1);
    assert.match(fs.readFileSync(path.join(dir, 'roll2.ts'), 'utf8'), /ERROR/);
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});
