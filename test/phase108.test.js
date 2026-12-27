'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createLspService, RECIPES } = require('../src/lsp');
const presets = require('../src/presets');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fake-lsp-server.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function fakeServers() {
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE] };
  return servers;
}
function mkService(dir) {
  return createLspService({
    servers: fakeServers(), allowWrite: true, diagnosticsWaitMs: 800, requestTimeoutMs: 5000,
    startupTimeoutMs: 5000, cacheDir: path.join(dir, '.lsp-cache'), syncIntervalMs: 0,
  }, { projectDir: dir });
}
const uri = (p) => pathToFileURL(p).toString();

test('workspaceEditApply: ordered documentChanges with create/text/rename/delete, annotations, diff preview, atomic apply and guard rails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p108a-'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p108out-'));
  const oldF = path.join(dir, 'old.ts');
  const newF = path.join(dir, 'new.ts');
  const delF = path.join(dir, 'del.ts');
  const editF = path.join(dir, 'edit.ts');
  const createdF = path.join(dir, 'created.ts');
  fs.writeFileSync(oldF, 'export const x = 1;\n');
  fs.writeFileSync(delF, 'bye\n');
  fs.writeFileSync(editF, 'const a = 1;\nconst b = 2;\n');
  const service = mkService(dir);
  try {
    const edit = {
      changeAnnotations: { 'ann-1': { label: 'Rename old to new', needsConfirmation: true, description: 'order matters' } },
      documentChanges: [
        { kind: 'create', uri: uri(createdF), annotationId: 'ann-create' },
        { kind: 'textDocument', textDocument: { uri: uri(createdF), version: null }, edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'export const created = 1;\n' }] },
        { kind: 'rename', oldUri: uri(oldF), newUri: uri(newF), annotationId: 'ann-1' },
        { kind: 'delete', uri: uri(delF) },
        { kind: 'textDocument', textDocument: { uri: uri(editF), version: null }, edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 12 } }, newText: 'const a = 9;' }] },
      ],
    };
    const preview = await service.workspaceEditApply({ edit });
    assert.equal(preview.ok, true);
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.applied, false);
    assert.equal(preview.resourceCount, 3);
    assert.equal(preview.resourceOperations.length, 3);
    assert.equal(preview.resourceOperations[0].kind, 'create');
    assert.equal(preview.resourceOperations[0].annotationId, 'ann-create');
    assert.equal(preview.resourceOperations[1].kind, 'rename');
    assert.equal(preview.resourceOperations[1].relativePath, 'old.ts');
    assert.equal(preview.resourceOperations[1].newRelativePath, 'new.ts');
    assert.equal(preview.changeAnnotations['ann-1'].needsConfirmation, true);
    assert.ok(Array.isArray(preview.diffs) && preview.diffs.some((d) => /const a = 9;/.test(d.diff)));
    assert.ok(fs.existsSync(oldF) && !fs.existsSync(newF) && !fs.existsSync(createdF) && fs.existsSync(delF));

    const applied = await service.workspaceEditApply({ edit, apply: true });
    assert.equal(applied.applied, true);
    assert.equal(applied.rolledBack, false);
    assert.equal(applied.appliedSummary.resourceCount, 3);
    assert.equal(fs.readFileSync(createdF, 'utf8'), 'export const created = 1;\n');
    assert.ok(!fs.existsSync(oldF));
    assert.equal(fs.readFileSync(newF, 'utf8'), 'export const x = 1;\n');
    assert.ok(!fs.existsSync(delF));
    assert.equal(fs.readFileSync(editF, 'utf8'), 'const a = 9;\nconst b = 2;\n');
    assert.ok(applied.appliedSummary.files.some((f) => f.relativePath === 'new.ts' && f.action === 'create'));
    assert.ok(applied.appliedSummary.files.some((f) => f.relativePath === 'old.ts' && f.action === 'delete'));

    // Pre-validation is atomic: a failing resource op prevents earlier text edits from being written.
    const atomicText = path.join(dir, 'atomic.ts');
    fs.writeFileSync(atomicText, 'const before = 1;\n');
    await assert.rejects(() => service.workspaceEditApply({
      edit: { documentChanges: [
        { kind: 'textDocument', textDocument: { uri: uri(atomicText), version: null }, edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 5 } }, newText: 'let' }] },
        { kind: 'create', uri: uri(editF) },
      ] },
      apply: true,
    }), /file already exists/);
    assert.equal(fs.readFileSync(atomicText, 'utf8'), 'const before = 1;\n');

    // Root containment: outside paths are refused before any write.
    const outside = path.join(outDir, 'outside.ts');
    await assert.rejects(() => service.workspaceEditApply({
      edit: { documentChanges: [{ kind: 'create', uri: uri(outside) }] }, apply: true,
    }), /outside allowed roots|refusing/);
    assert.ok(!fs.existsSync(outside));

    // Verify + rollback with a created file and an edited existing file.
    const rollF = path.join(dir, 'roll.ts');
    const extraF = path.join(dir, 'extra.ts');
    fs.writeFileSync(rollF, 'demo() {}\nsecond() {}\n');
    const rolled = await service.workspaceEditApply({
      edit: { documentChanges: [
        { kind: 'create', uri: uri(extraF) },
        { kind: 'textDocument', textDocument: { uri: uri(rollF), version: null }, edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, newText: 'ERROR' }] },
      ] },
      apply: true, rollbackOnNewErrors: true,
    });
    assert.equal(rolled.applied, false);
    assert.equal(rolled.rolledBack, true);
    assert.ok(rolled.verification.newErrors >= 1);
    assert.equal(fs.readFileSync(rollF, 'utf8'), 'demo() {}\nsecond() {}\n');
    assert.ok(!fs.existsSync(extraF), 'created file removed on rollback');
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
    rmDir(outDir);
  }
});

test('lsp_create_file / lsp_delete_file: willCreate/willDelete preview+apply, overwrite/delete guards, policy gates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p108b-'));
  const service = mkService(dir);
  try {
    const created = await service.createFile({ path: 'created.ts', content: 'export const c = 1;\n' });
    assert.equal(created.ok, true);
    assert.equal(created.previewOnly, true);
    assert.equal(created.applied, false);
    assert.ok(created.servers.some((s) => s.server === 'typescript' && s.ok));
    assert.ok(!fs.existsSync(path.join(dir, 'created.ts')));
    const createdApply = await service.createFile({ path: 'created.ts', content: 'export const c = 1;\n', apply: true });
    assert.equal(createdApply.applied, true);
    assert.equal(fs.readFileSync(path.join(dir, 'created.ts'), 'utf8'), 'export const c = 1;\n');
    await assert.rejects(() => service.createFile({ path: 'created.ts', content: 'x', apply: true }), /target already exists/);
    const overwritten = await service.createFile({ path: 'created.ts', content: 'export const c = 2;\n', overwrite: true, apply: true });
    assert.equal(overwritten.applied, true);
    assert.equal(overwritten.overwritten, true);
    assert.equal(fs.readFileSync(path.join(dir, 'created.ts'), 'utf8'), 'export const c = 2;\n');

    const delPreview = await service.deleteFile({ path: 'created.ts' });
    assert.equal(delPreview.ok, true);
    assert.equal(delPreview.previewOnly, true);
    assert.ok(delPreview.servers.some((s) => s.server === 'typescript' && s.ok));
    assert.ok(fs.existsSync(path.join(dir, 'created.ts')));
    const deleted = await service.deleteFile({ path: 'created.ts', apply: true });
    assert.equal(deleted.applied, true);
    assert.ok(!fs.existsSync(path.join(dir, 'created.ts')));
    fs.mkdirSync(path.join(dir, 'subdir'));
    await assert.rejects(() => service.deleteFile({ path: 'subdir' }), /regular file|not a file/i);

    for (const tool of ['create_file', 'delete_file', 'workspace_edit_apply', 'rename_file']) {
      assert.equal(presets.isToolDisabledByMode('planning', 'lsp', tool), true, tool + ' denied in planning');
      assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', tool), true, tool + ' confirm-gated in interactive');
    }
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});
