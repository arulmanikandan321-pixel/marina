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
function fakeServers(opts = {}) {
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE] };
  if (opts.multi) servers.json = { enabled: true, command: process.execPath, args: [FIXTURE] };
  return servers;
}
function mkService(dir, opts = {}) {
  return createLspService({
    servers: fakeServers(opts), allowWrite: true, diagnosticsWaitMs: 800, requestTimeoutMs: 5000,
    startupTimeoutMs: 5000, cacheDir: path.join(dir, '.lsp-cache'), syncIntervalMs: 0,
  }, { projectDir: dir });
}

test('real LSP semantics: multi-server definition/references/hover aggregation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p111a-'));
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'function demo() {\n  return helper();\n}\n');
  const service = mkService(dir, { multi: true });
  try {
    const def = await service.definitionAll({ path: 'demo.ts', line: 2, character: 10, servers: ['typescript', 'json'] });
    assert.equal(def.ok, true);
    assert.equal(def.serverCount, 2);
    assert.equal(def.servers.length, 2);
    assert.ok(def.servers.every((s) => s.ok));
    assert.equal(def.count, 1, 'identical definition locations dedupe across servers');
    assert.deepEqual(def.locations[0].servers.slice().sort(), ['json', 'typescript']);

    const refs = await service.referencesAll({ path: 'demo.ts', line: 2, character: 10, servers: ['typescript', 'json'], includeDeclaration: true });
    assert.equal(refs.ok, true);
    assert.equal(refs.serverCount, 2);
    assert.equal(refs.count, 2);
    assert.deepEqual(refs.locations[0].servers.slice().sort(), ['json', 'typescript']);
    assert.equal(refs.locations[1].start.line, 2);

    const hov = await service.hoverAll({ path: 'demo.ts', line: 2, character: 10, servers: ['typescript', 'json'] });
    assert.equal(hov.ok, true);
    assert.equal(hov.serverCount, 2);
    assert.equal(hov.servers.length, 2);
    assert.ok(hov.servers.every((s) => s.ok && /fake hover/.test(s.contents)));
    assert.match(hov.contents, /### typescript/);
    assert.match(hov.contents, /### json/);
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});

test('real LSP semantics: semantic token delta cache/application, documentLink resolve, didSave, signature context, pull diagnostic resultId cache', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p111b-'));
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'function demo() {\n  return helper();\n}\n');
  fs.writeFileSync(path.join(dir, 'dep.ts'), 'ERROR broken();\nWARN noisy();\n');
  const service = mkService(dir);
  try {
    // Semantic tokens delta: first call bootstraps full result, second applies cached delta.
    const boot = await service.semanticTokensDelta({ path: 'demo.ts' });
    assert.equal(boot.ok, true);
    assert.equal(boot.kind, 'full');
    assert.equal(boot.bootstrap, true);
    assert.equal(boot.resultId, 'fake-1');
    assert.equal(boot.tokens.length, 5);
    assert.equal(boot.tokens[1].type, 'function');
    const delta = await service.semanticTokensDelta({ path: 'demo.ts' });
    assert.equal(delta.ok, true);
    assert.equal(delta.kind, 'delta');
    assert.equal(delta.previousResultId, 'fake-1');
    assert.equal(delta.resultId, 'fake-2');
    assert.equal(delta.edits, 1);
    assert.equal(delta.tokens.length, 5);
    assert.equal(delta.tokens[1].type, 'variable');
    assert.equal(delta.tokens[1].line, 2);
    assert.equal(delta.tokens[1].character, 3);
    assert.deepEqual(delta.tokens[1].modifiers, ['readonly']);
    const full = await service.semanticTokens({ path: 'demo.ts' });
    assert.equal(full.resultId, 'fake-1');

    // document link resolve by index and by 1-based range.
    const links = await service.documentLinks({ path: 'demo.ts' });
    assert.equal(links.resolveProvider, true);
    const lr = await service.documentLinkResolve({ path: 'demo.ts', index: 0 });
    assert.equal(lr.ok, true);
    assert.equal(lr.resolved, true);
    assert.equal(lr.index, 0);
    assert.equal(lr.link.target, 'file:///C:/tmp/resolved.ts');
    assert.equal(lr.link.tooltip, 'Resolved link');
    assert.match(lr.link.targetRelativePath, /resolved\.ts$/);
    const lrRange = await service.documentLinkResolve({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 5 } } });
    assert.equal(lrRange.index, 0);
    assert.equal(lrRange.link.target, 'file:///C:/tmp/resolved.ts');

    // didSave notification with/without text changes subsequent server hover output.
    const saved = await service.saveDocument({ path: 'demo.ts' });
    assert.equal(saved.saved, true);
    assert.equal(saved.includeText, false);
    let hov = await service.hover({ path: 'demo.ts', line: 1, character: 1 });
    assert.match(hov.contents, /\(saved\)/);
    const savedText = await service.saveDocument({ path: 'demo.ts', includeText: true });
    assert.equal(savedText.includeText, true);
    assert.ok(savedText.bytes > 0);
    hov = await service.hover({ path: 'demo.ts', line: 1, character: 1 });
    assert.match(hov.contents, /\(saved\+text\)/);
    assert.ok(hov.rangeExact && hov.rangeExact.start.line === 1);

    // SignatureHelp context propagation.
    const sig = await service.signatureHelp({ path: 'demo.ts', line: 1, character: 15, triggerKind: 2, triggerCharacter: '(', isRetrigger: false });
    assert.equal(sig.ok, true);
    assert.deepEqual({ triggerKind: sig.context.triggerKind, triggerCharacter: sig.context.triggerCharacter, isRetrigger: sig.context.isRetrigger }, { triggerKind: 2, triggerCharacter: '(', isRetrigger: false });
    assert.match(sig.signatures[0].documentation, /\[trigger:\(\]/);
    await assert.rejects(() => service.signatureHelp({ path: 'demo.ts', line: 1, character: 15, triggerCharacter: 'abc' }), /single character/);

    // Pull diagnostics resultId cache: full -> unchanged shortcut -> forced full.
    const d1 = await service.documentDiagnostic({ path: 'dep.ts' });
    assert.equal(d1.kind, 'full');
    assert.equal(d1.unchanged, false);
    assert.equal(d1.resultId, 'dr-1');
    assert.equal(d1.count, 2);
    const d2 = await service.documentDiagnostic({ path: 'dep.ts' });
    assert.equal(d2.kind, 'unchanged');
    assert.equal(d2.unchanged, true);
    assert.equal(d2.resultId, 'dr-1');
    assert.equal(d2.previousResultId, 'dr-1');
    assert.equal(d2.count, 2, 'unchanged diagnostics served from cached previous result');
    const d3 = await service.documentDiagnostic({ path: 'dep.ts', previousResultId: false });
    assert.equal(d3.kind, 'full');
    assert.equal(d3.unchanged, false);
    const d4 = await service.diagnostics({ path: 'dep.ts', groupBySymbol: false });
    assert.ok(['pull', 'cache'].includes(d4.source), 'diagnostics() returns pull or cached push diagnostics, got ' + d4.source);
    assert.equal(d4.count, 2);
  } finally {
    await service.stopAll();
    service.dispose();
    rmDir(dir);
  }
});

test('real LSP tool registration/policy for new semantic tools', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p111c-'));
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'function demo() {\n  return 1;\n}\n');
  const adapter = createLspOwnAdapter({ servers: fakeServers(), allowWrite: false, diagnosticsWaitMs: 800, requestTimeoutMs: 5000, startupTimeoutMs: 5000, cacheDir: path.join(dir, '.cache'), syncIntervalMs: 0 }, { projectDir: dir });
  try {
    const names = adapter.tools.map((t) => t.name);
    for (const n of ['lsp_definition_all', 'lsp_references_all', 'lsp_hover_all', 'lsp_document_link_resolve', 'lsp_semantic_tokens_delta', 'lsp_save_document']) assert.ok(names.includes(n), 'missing ' + n);
    assert.equal(names.length, 69);
  } finally {
    await adapter.service.stopAll();
    adapter.dispose();
  }
  assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'save_document'), true);
  assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', 'save_document'), true);
  for (const n of ['definition_all', 'references_all', 'hover_all', 'document_link_resolve', 'semantic_tokens_delta']) {
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', n), false, n + ' read-only allowed in planning');
    assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', n), false, n + ' read-only no confirm');
  }
  rmDir(dir);
});
