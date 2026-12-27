'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLspService, languageForFile, findExecutable, RECIPES } = require('../src/lsp');
const { Marina } = require('../src/router');
const presets = require('../src/presets');
const { PAGE } = require('../src/dashboard');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fake-lsp-server.js');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function fakeServers() {
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE], installHint: 'fake fixture' };
  return servers;
}

test('LSP orchestration core: lazy start via fake LSP server; diagnostics (encoded URI normalization, grouping, generation), definition, references, implementation, hover, completion, signature help, code actions, rename/format preview, document/workspace symbols, incremental didChange, cache, watched files, stop/dispose', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p49a-'));
  const file = path.join(dir, 'demo.ts');
  fs.writeFileSync(file, 'export function demo() {\n  // ERROR here\n  return 1;\n}\n', 'utf8');
  const service = createLspService({
    servers: fakeServers(),
    diagnosticsWaitMs: 800,
    requestTimeoutMs: 5000,
    startupTimeoutMs: 5000,
    cacheDir: path.join(dir, '.cache'),
    syncIntervalMs: 0,
  }, { projectDir: dir });
  try {
    assert.equal(languageForFile(file).recipe, 'typescript');
    assert.equal(languageForFile('Dockerfile').recipe, 'dockerfile');
    assert.equal(languageForFile('unknown.xyz'), null);
    const before = service.status();
    assert.equal(before.ok, true);
    assert.ok(before.available.includes('typescript'));
    assert.deepEqual(before.running, [], 'servers are lazy: none running before first query');
    const baseline = await service.syncWatchedFiles({ force: true });
    assert.equal(baseline.baseline, true);

    const diag = await service.diagnostics({ path: 'demo.ts' });
    assert.equal(diag.ok, true);
    assert.equal(diag.server, 'typescript');
    assert.equal(diag.count, 1, 'one fake diagnostic (URI normalized from pyright-style encoded URI)');
    assert.equal(diag.diagnostics[0].severity, 'error');
    assert.equal(diag.diagnostics[0].line, 2);
    assert.match(diag.diagnostics[0].message, /Fake error on line 2/);
    assert.ok(diag.generation >= 1);
    assert.ok(Array.isArray(diag.bySymbol));
    assert.equal(diag.bySymbol[0].symbol, 'demo/helper');
    assert.equal(diag.bySymbol[0].errors, 1);

    const after = service.status();
    assert.equal(after.running.length, 1);
    const cached = await service.diagnostics({ path: 'demo.ts' });
    assert.equal(cached.source, 'cache');
    assert.equal(cached.count, 1);

    // Persistent symbol cache + unified symbol model
    const syms = await service.documentSymbols({ path: 'demo.ts' });
    assert.equal(syms.count, 1);
    assert.equal(syms.cached, false);
    assert.equal(syms.symbols[0].name, 'demo');
    assert.equal(syms.symbols[0].namePath, 'demo');
    assert.equal(syms.symbols[0].kindName, 'Function');
    assert.equal(syms.symbols[0].relativePath, 'demo.ts');
    assert.equal(syms.symbols[0].line, 1);
    assert.equal(syms.symbols[0].children[0].name, 'helper');
    assert.equal(syms.symbols[0].children[0].namePath, 'demo/helper');
    assert.equal(syms.symbolsFlat.length, 2);
    assert.deepEqual(syms.symbolsFlat.map((s) => s.namePath), ['demo', 'demo/helper']);
    const symsCached = await service.documentSymbols({ path: 'demo.ts' });
    assert.equal(symsCached.cached, true);
    assert.deepEqual(symsCached.symbols, syms.symbols);
    const symsNoCache = await service.documentSymbols({ path: 'demo.ts', noCache: true });
    assert.equal(symsNoCache.cached, false);

    const def = await service.definition({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(def.count, 1);
    assert.equal(def.locations[0].start.line, 1);
    assert.equal(def.locations[0].file, fs.realpathSync(file));

    const decl = await service.declaration({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(decl.ok, true);
    assert.equal(decl.server, 'typescript');
    assert.equal(decl.count, 1);
    assert.equal(decl.locations[0].start.line, 3);
    const tdef = await service.typeDefinition({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(tdef.ok, true);
    assert.equal(tdef.count, 1);
    assert.equal(tdef.locations[0].start.line, 4);
    const prep = await service.prepareRename({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(prep.ok, true);
    assert.equal(prep.renameable, true);
    assert.equal(prep.placeholder, 'demo');
    assert.equal(prep.range.start.line, 1);
    assert.equal(prep.range.end.character, 5);
    assert.equal(prep.defaultBehavior, false);
    const notRenameable = await service.prepareRename({ path: 'demo.ts', line: 100, character: 1 });
    assert.equal(notRenameable.renameable, false);
    assert.match(notRenameable.reason, /not renameable/);

    const refs = await service.references({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(refs.count, 2);
    assert.equal(refs.includeDeclaration, true);

    const impl = await service.implementation({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(impl.count, 1);
    assert.equal(impl.locations[0].start.line, 2);

    const hover = await service.hover({ path: 'demo.ts', line: 2, character: 1 });
    assert.match(hover.contents, /fake hover/);
    assert.match(hover.contents, /line 2/);

    const comp = await service.completion({ path: 'demo.ts', line: 1, character: 1, limit: 2 });
    assert.equal(comp.count, 2);
    assert.equal(comp.total, 3);
    assert.equal(comp.truncated, true);
    assert.equal(comp.items[0].label, 'demo');
    assert.equal(comp.items[0].documentation, 'Demo function');

    const sig = await service.signatureHelp({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(sig.activeSignature, 0);
    assert.match(sig.signatures[0].label, /demo\(x: number\)/);

    const acts = await service.codeActions({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(acts.previewOnly, true);
    assert.equal(acts.count, 1);
    assert.equal(acts.actions[0].title, 'Fix fake error');
    assert.equal(acts.actions[0].hasEdit, true);

    const rename = await service.renamePreview({ path: 'demo.ts', line: 1, character: 1, newName: 'renamed' });
    assert.equal(rename.previewOnly, true);
    assert.equal(rename.applied, false);
    assert.equal(rename.editCount, 2);
    assert.equal(rename.files[0].allowed, true);
    assert.equal(rename.files[0].edits[0].newText, 'renamed');
    assert.equal(fs.readFileSync(file, 'utf8').includes('renamed'), false, 'rename preview must never modify files');

    const fmt = await service.formatPreview({ path: 'demo.ts' });
    assert.equal(fmt.previewOnly, true);
    assert.equal(fmt.applied, false);
    assert.equal(fmt.editCount, 1);
    assert.equal(fmt.edits[0].file, fs.realpathSync(file));

    const ws = await service.workspaceSymbols({ query: 'help', server: 'typescript' });
    assert.equal(ws.count, 1);
    assert.equal(ws.symbols[0].name, 'helper');
    assert.equal(ws.symbols[0].namePath, 'a.ts/helper');
    assert.equal(ws.symbols[0].start.line, 2);
    const wsAll = await service.workspaceSymbols({ query: 'help', all: true });
    assert.equal(wsAll.count, 1);
    assert.equal(wsAll.servers[0].server, 'typescript');

    // Incremental didChange on content edit + cache invalidation + watched file event
    const beforeChange = Date.now();
    fs.writeFileSync(file, 'export function demo() {\n  // fixed\n  return 2;\n}\n', 'utf8');
    const watch = await service.syncWatchedFiles({ force: true });
    assert.equal(watch.baseline, undefined);
    assert.equal(watch.changes, 1);
    assert.equal(watch.events[0].type, 'changed');
    const cleared = await service.diagnostics({ path: 'demo.ts' });
    assert.equal(cleared.count, 0);
    assert.ok(cleared.generation > diag.generation || cleared.source === 'push');
    const symsChanged = await service.documentSymbols({ path: 'demo.ts' });
    assert.equal(symsChanged.cached, false, 'cache invalidated after file change');
    assert.ok(Date.now() - beforeChange >= 0);

    // Validation and error paths
    await assert.rejects(() => service.diagnostics({ path: '../outside.ts' }), /outside allowed|not found/);
    await assert.rejects(() => service.definition({ path: 'demo.ts', line: 0, character: 1 }), /1-based/);
    fs.writeFileSync(path.join(dir, 'file.unknown'), 'x', 'utf8');
    await assert.rejects(() => service.diagnostics({ path: 'file.unknown' }), /unsupported/);

    await service.stopAll();
    assert.deepEqual(service.status().running, []);
  } finally {
    service.dispose();
    rmDir(dir);
  }
});

test('LSP own refactor apply tools: rename/format/code action preview then apply inside roots + find_symbol cache; planning gates mutation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p49ref-'));
  const file = path.join(dir, 'demo.ts');
  fs.writeFileSync(file, 'demo()\nhelp()\n', 'utf8');
  const service = createLspService({ servers: fakeServers(), allowWrite: true, cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000, diagnosticsWaitMs: 800 }, { projectDir: dir });
  try {
    await service.documentSymbols({ path: 'demo.ts' });
    const found = await service.findSymbol({ query: 'demo' });
    assert.equal(found.ok, true);
    assert.ok(found.symbols.some((x) => x.namePath === 'demo'));

    const preview = await service.rename({ path: 'demo.ts', line: 1, character: 1, newName: 'renamed' });
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.applied, false);
    assert.match(fs.readFileSync(file, 'utf8'), /^demo\(\)/);
    const applied = await service.rename({ path: 'demo.ts', line: 1, character: 1, newName: 'renamed', apply: true });
    assert.equal(applied.ok, true);
    assert.equal(applied.applied, true);
    assert.equal(applied.previewOnly, false);
    const text1 = fs.readFileSync(file, 'utf8');
    assert.match(text1, /^renamed\(\)\nrenamed\(\)/);

    const fmtPreview = await service.formatDocument({ path: 'demo.ts' });
    assert.equal(fmtPreview.applied, false);
    assert.equal(fmtPreview.editCount, 1);
    const fmt = await service.formatDocument({ path: 'demo.ts', apply: true });
    assert.equal(fmt.applied, true);
    assert.equal(fmt.appliedSummary.editCount, 1);
    assert.ok(fs.readFileSync(file, 'utf8').startsWith('// formatted'));

    const caPreview = await service.codeActionApply({ path: 'demo.ts', line: 1, character: 1, title: 'Fix fake error' });
    assert.equal(caPreview.previewOnly, true);
    assert.equal(caPreview.applied, false);
    const ca = await service.codeActionApply({ path: 'demo.ts', line: 1, character: 1, title: 'Fix fake error', apply: true });
    assert.equal(ca.applied, true);
    assert.equal(ca.appliedSummary.editCount, 1);
    assert.ok(fs.readFileSync(file, 'utf8').startsWith('X/ formatted'));

    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'rename'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'format_document'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'code_action_apply'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'find_symbol'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', 'rename'), true);
  } finally {
    service.dispose();
    rmDir(dir);
  }
});

test('LSP availability hints + missing server errors; no server downloads', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p49b-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;\n');
    const servers = fakeServers();
    servers.typescript = { enabled: true, command: 'definitely-missing-lsp-server-xyz', args: [], installHint: 'npm install -g fake-lsp' };
    const service = createLspService({ servers }, { projectDir: dir });
    try {
      const st = service.status();
      assert.ok(st.missing.some((m) => m.id === 'typescript' && /definitely-missing/.test(m.command)));
      await assert.rejects(() => service.diagnostics({ path: 'a.ts' }), /unavailable.*definitely-missing-lsp-server-xyz.*fake-lsp/);
      assert.equal(findExecutable(process.execPath), process.execPath);
      assert.equal(findExecutable('definitely-missing-lsp-server-xyz'), null);
    } finally { service.dispose(); }
  } finally { rmDir(dir); }
});

test('LSP advanced code intelligence: call/type hierarchy, inlay hints, code lens, folding ranges, document links', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p49adv-'));
  const file = path.join(dir, 'demo.ts');
  fs.writeFileSync(file, 'const x = 1;\nfunction demo() {\n  return x;\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'bad.ts'), 'export const bad = ERROR;\n', 'utf8');
  const service = createLspService({ servers: fakeServers(), cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000, diagnosticsWaitMs: 700, syncIntervalMs: 0 }, { projectDir: dir });
  try {
    const call = await service.callHierarchy({ path: 'demo.ts', line: 1, character: 1, direction: 'both', depth: 2 });
    assert.equal(call.ok, true);
    assert.equal(call.server, 'typescript');
    assert.equal(call.direction, 'both');
    assert.equal(call.count, 1);
    assert.equal(call.items[0].name, 'demo');
    assert.equal(call.items[0].kindName, 'Function');
    assert.equal(call.items[0].selectionRange.start.line, 1);
    assert.equal(call.items[0].incoming[0].item.name, 'caller');
    assert.equal(call.items[0].incoming[0].fromRanges[0].start.line, 1);
    assert.equal(call.items[0].outgoing[0].item.name, 'callee');
    assert.equal(call.callCount, 2);
    const callIn = await service.callHierarchy({ path: 'demo.ts', line: 1, character: 1, direction: 'incoming' });
    assert.equal(callIn.items[0].outgoing, undefined);
    assert.ok(callIn.items[0].incoming.length >= 1);
    await assert.rejects(() => service.callHierarchy({ path: 'demo.ts', line: 1, character: 1, direction: 'sideways' }), /direction must/);

    const type = await service.typeHierarchy({ path: 'demo.ts', line: 1, character: 1, direction: 'both' });
    assert.equal(type.ok, true);
    assert.equal(type.count, 1);
    assert.equal(type.items[0].name, 'DemoType');
    assert.equal(type.items[0].kindName, 'Class');
    assert.equal(type.items[0].supertypes[0].item.name, 'Base');
    assert.equal(type.items[0].subtypes[0].item.name, 'Child');
    assert.equal(type.relationCount, 2);
    const superOnly = await service.typeHierarchy({ path: 'demo.ts', line: 1, character: 1, direction: 'super' });
    assert.equal(superOnly.direction, 'supertypes');
    assert.equal(superOnly.items[0].subtypes, undefined);

    const hints = await service.inlayHints({ path: 'demo.ts' });
    assert.equal(hints.ok, true);
    assert.equal(hints.count, 2);
    assert.equal(hints.hints[0].label, 'x: number');
    assert.equal(hints.hints[0].kind, 'type');
    assert.equal(hints.hints[0].position.line, 1);
    assert.equal(hints.hints[0].position.character, 6);
    assert.equal(hints.hints[1].kind, 'parameter');
    assert.match(hints.hints[0].tooltip, /inferred/);
    const ranged = await service.inlayHints({ path: 'demo.ts', range: { start: { line: 2, character: 1 }, end: { line: 2, character: 4 } } });
    assert.deepEqual(ranged.range, { start: { line: 2, character: 1 }, end: { line: 2, character: 4 } });

    const lenses = await service.codeLens({ path: 'demo.ts' });
    assert.equal(lenses.count, 2);
    assert.equal(lenses.codeLenses[0].command.title, '1 reference');
    assert.equal(lenses.codeLenses[0].command.command, 'fake.refs');
    assert.equal(lenses.codeLenses[0].command.argumentCount, 1);
    assert.equal(lenses.codeLenses[1].command, null);
    assert.equal(lenses.codeLenses[0].range.start.line, 1);

    const folds = await service.foldingRanges({ path: 'demo.ts' });
    assert.equal(folds.count, 3);
    assert.equal(folds.ranges[0].startLine, 1);
    assert.equal(folds.ranges[0].endLine, 3);
    assert.equal(folds.ranges[0].kind, 'region');

    const links = await service.documentLinks({ path: 'demo.ts' });
    assert.equal(links.count, 2);
    assert.equal(links.links[0].target, 'file:///C:/tmp/other.ts');
    assert.ok(links.links[0].targetFile);
    assert.match(links.links[0].targetRelativePath, /other\.ts$/);
    assert.equal(links.links[0].tooltip, 'Open other');
    assert.equal(links.links[1].target, 'https://example.com/docs');
    assert.equal(links.links[1].targetFile, null);

    const declAdv = await service.declaration({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(declAdv.count, 1);
    assert.equal(declAdv.locations[0].start.line, 3);
    const tdefAdv = await service.typeDefinition({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(tdefAdv.count, 1);
    assert.equal(tdefAdv.locations[0].start.line, 4);
    const prepAdv = await service.prepareRename({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(prepAdv.renameable, true);
    assert.equal(prepAdv.placeholder, 'demo');
    assert.equal((await service.prepareRename({ path: 'demo.ts', line: 100, character: 1 })).renameable, false);

    const rf = await service.rangeFormattingPreview({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 2, character: 4 } } });
    assert.equal(rf.ok, true);
    assert.equal(rf.previewOnly, true);
    assert.equal(rf.applied, false);
    assert.equal(rf.editCount, 1);
    assert.equal(rf.range.start.line, 1);
    assert.equal(rf.range.end.line, 2);
    assert.equal(rf.range.end.character, 4);
    assert.match(rf.edits[0].newText, /ranged/);
    assert.equal(rf.edits[0].start.line, 2);
    await assert.rejects(() => service.rangeFormattingPreview({ path: 'demo.ts', range: { start: { line: 3, character: 1 }, end: { line: 1, character: 1 } } }), /must not precede/);
    await assert.rejects(() => service.rangeFormattingPreview({ path: 'demo.ts', range: { start: { line: 0, character: 1 }, end: { line: 1, character: 1 } } }), /1-based/);

    const otf = await service.onTypeFormattingPreview({ path: 'demo.ts', line: 2, character: 4, ch: ';' });
    assert.equal(otf.ok, true);
    assert.equal(otf.previewOnly, true);
    assert.equal(otf.triggerCharacter, ';');
    assert.equal(otf.position.line, 2);
    assert.equal(otf.position.character, 4);
    assert.equal(otf.editCount, 1);
    assert.equal(otf.edits[0].newText, ' ');
    await assert.rejects(() => service.onTypeFormattingPreview({ path: 'demo.ts', line: 1, character: 1, ch: ';;' }), /single character/);

    const wsDiag = await service.workspaceDiagnostics({ maxFiles: 2 });
    assert.equal(wsDiag.ok, true);
    assert.equal(wsDiag.scanned, 2);
    assert.equal(wsDiag.candidateCount, 2);
    assert.equal(wsDiag.truncated, false);
    assert.equal(wsDiag.filesWithDiagnostics, 1);
    assert.equal(wsDiag.cleanFiles, 1);
    assert.equal(wsDiag.totalDiagnostics, 1);
    assert.equal(wsDiag.counts.error, 1);
    assert.deepEqual(wsDiag.errors, []);
    assert.equal(wsDiag.files.length, 2);
    const badFile = wsDiag.files.find((f) => f.relativePath.endsWith('bad.ts'));
    assert.ok(badFile);
    assert.equal(badFile.count, 1);
    assert.equal(badFile.diagnostics[0].severity, 'error');
    const wsPrefix = await service.workspaceDiagnostics({ path: 'bad.ts' });
    assert.equal(wsPrefix.candidateCount, 1);
    assert.equal(wsPrefix.scanned, 1);
    assert.equal(wsPrefix.totalDiagnostics, 1);
    const wsLimited = await service.workspaceDiagnostics({ maxFiles: 1 });
    assert.equal(wsLimited.scanned, 1);
    assert.equal(wsLimited.truncated, true);
    await assert.rejects(() => service.workspaceDiagnostics({ server: 'missing-server' }), /not found or disabled/);

    const docColors = await service.documentColors({ path: 'demo.ts' });
    assert.equal(docColors.ok, true);
    assert.equal(docColors.count, 2);
    assert.equal(docColors.total, 2);
    assert.equal(docColors.colors[0].hex, '#ff0000');
    assert.equal(docColors.colors[0].hex8, '#ff0000ff');
    assert.equal(docColors.colors[0].css, 'rgba(255, 0, 0, 1)');
    assert.equal(docColors.colors[0].range.start.line, 1);
    assert.equal(docColors.colors[1].hex, '#0080ff');
    assert.equal(docColors.colors[1].hex8, '#0080ff80');
    assert.equal(docColors.colors[1].color.green, 0.5);
    assert.equal(docColors.colors[1].color.alpha, 0.5);
    assert.equal(docColors.colors[1].css, 'rgba(0, 128, 255, 0.5)');
    const docColorsLimited = await service.documentColors({ path: 'demo.ts', limit: 1 });
    assert.equal(docColorsLimited.count, 1);
    assert.equal(docColorsLimited.total, 2);
    assert.equal(docColorsLimited.truncated, true);

    const cp = await service.colorPresentation({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 8 } }, color: { red: 1, green: 0, blue: 0, alpha: 1 } });
    assert.equal(cp.ok, true);
    assert.equal(cp.previewOnly, true);
    assert.equal(cp.applied, false);
    assert.equal(cp.hex, '#ff0000');
    assert.equal(cp.count, 2);
    assert.equal(cp.presentations[0].label, '#ff0000');
    assert.equal(cp.presentations[0].textEdit.newText, '#ff0000');
    assert.equal(cp.presentations[0].textEdit.range.start.line, 1);
    assert.equal(cp.presentations[1].label, 'rgb(255, 0, 0)');
    assert.equal(cp.presentations[1].textEdit, null);
    const cpHex = await service.colorPresentation({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 8 } }, hex: '#00ff00' });
    assert.equal(cpHex.hex, '#00ff00');
    assert.equal(cpHex.color.red, 0);
    assert.equal(cpHex.color.green, 1);
    assert.equal(cpHex.color.alpha, 1);
    const cpHexAlpha = await service.colorPresentation({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 8 } }, hex: '#00ff0080' });
    assert.ok(cpHexAlpha.color.alpha > 0.49 && cpHexAlpha.color.alpha < 0.51);
    await assert.rejects(() => service.colorPresentation({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 8 } }, color: { red: 2, green: 0, blue: 0 } }), /between 0 and 1/);
    await assert.rejects(() => service.colorPresentation({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 8 } }, hex: 'red' }), /#rrggbb/);

    const compResolved = await service.completionResolve({ path: 'demo.ts', item: { label: 'demo', kind: 3 } });
    assert.equal(compResolved.ok, true);
    assert.equal(compResolved.previewOnly, true);
    assert.equal(compResolved.applied, false);
    assert.equal(compResolved.item.label, 'demo');
    assert.equal(compResolved.item.detail, 'resolved detail');
    assert.match(compResolved.item.documentation, /Resolved docs/);
    assert.equal(compResolved.item.insertText, 'demo()');
    assert.equal(compResolved.item.kindName, 'Function');
    await assert.rejects(() => service.completionResolve({ path: 'demo.ts', item: { kind: 3 } }), /item \{label/);

    const caResolved = await service.codeActionResolve({ path: 'demo.ts', action: { title: 'Fix fake error', kind: 'quickfix' } });
    assert.equal(caResolved.ok, true);
    assert.equal(caResolved.previewOnly, true);
    assert.equal(caResolved.action.title, 'Fix fake error');
    assert.equal(caResolved.action.isPreferred, true);
    assert.equal(caResolved.action.command.command, 'fake.fix');
    assert.equal(caResolved.action.command.argumentCount, 1);
    assert.ok(caResolved.action.edit);
    assert.equal(caResolved.action.edit.editCount, 1);
    await assert.rejects(() => service.codeActionResolve({ path: 'demo.ts', action: { kind: 'quickfix' } }), /action \{title/);

    const lensResolved = await service.codeLensResolve({ path: 'demo.ts', lens: { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, data: { id: 1 } } });
    assert.equal(lensResolved.ok, true);
    assert.equal(lensResolved.lens.command.title, '1 reference (resolved)');
    assert.equal(lensResolved.lens.command.command, 'fake.refs');
    assert.equal(lensResolved.lens.command.argumentCount, 1);
    assert.equal(lensResolved.lens.dataPresent, true);
    assert.equal(lensResolved.lens.range.start.line, 1);
    await assert.rejects(() => service.codeLensResolve({ path: 'demo.ts', lens: {} }), /lens \{range/);

    const hintResolved = await service.inlayHintResolve({ path: 'demo.ts', hint: { position: { line: 0, character: 5 }, label: 'x' } });
    assert.equal(hintResolved.ok, true);
    assert.equal(hintResolved.hint.label, 'demo: number');
    assert.equal(hintResolved.hint.position.line, 1);
    assert.equal(hintResolved.hint.kind, 'type');
    assert.match(hintResolved.hint.tooltip, /resolved type/);
    assert.equal(hintResolved.hint.textEdits, 1);
    await assert.rejects(() => service.inlayHintResolve({ path: 'demo.ts', hint: { label: 'x' } }), /hint \{position/);

    const symResolved = await service.workspaceSymbolResolve({ path: 'demo.ts', item: { name: 'demo', kind: 12, location: { uri: 'file:///tmp/demo.ts', range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } } } } });
    assert.equal(symResolved.ok, true);
    assert.equal(symResolved.item.name, 'demo');
    assert.equal(symResolved.item.kindName, 'Function');
    assert.equal(symResolved.item.detail, 'function demo()');
    assert.equal(symResolved.item.range.end.line, 3);
    assert.equal(symResolved.item.selectionRange.end.character, 5);
    assert.equal(symResolved.item.children, 1);
    assert.equal(symResolved.item.location.start.line, 1);
    await assert.rejects(() => service.workspaceSymbolResolve({ path: 'demo.ts', item: { kind: 12 } }), /item \{name/);
    await assert.rejects(() => service.colorPresentation({ path: 'demo.ts', color: { red: 1, green: 0, blue: 0 } }), /is required/);

    const sem = await service.semanticTokens({ path: 'demo.ts' });
    assert.equal(sem.ok, true);
    assert.equal(sem.server, 'typescript');
    assert.equal(sem.count, 5);
    assert.equal(sem.total, 5);
    assert.equal(sem.resultId, 'fake-1');
    assert.equal(sem.tokens[0].line, 1);
    assert.equal(sem.tokens[0].character, 1);
    assert.equal(sem.tokens[0].length, 6);
    assert.equal(sem.tokens[0].type, 'keyword');
    assert.deepEqual(sem.tokens[0].modifiers, []);
    assert.equal(sem.tokens[1].line, 1);
    assert.equal(sem.tokens[1].character, 8);
    assert.equal(sem.tokens[1].type, 'function');
    assert.deepEqual(sem.tokens[1].modifiers, ['declaration', 'definition']);
    assert.equal(sem.tokens[2].line, 2);
    assert.equal(sem.tokens[2].character, 3);
    assert.equal(sem.tokens[2].type, 'variable');
    assert.deepEqual(sem.tokens[2].modifiers, ['readonly']);
    assert.equal(sem.tokens[3].line, 3);
    assert.equal(sem.tokens[3].character, 1);
    assert.equal(sem.tokens[3].type, 'type');
    assert.deepEqual(sem.tokens[3].modifiers, ['declaration']);
    assert.equal(sem.tokens[4].line, 3);
    assert.equal(sem.tokens[4].character, 5);
    assert.equal(sem.tokens[4].type, 'string');
    assert.equal(sem.tokens[4].range.end.character, 11);
    const semLimited = await service.semanticTokens({ path: 'demo.ts', limit: 2 });
    assert.equal(semLimited.count, 2);
    assert.equal(semLimited.total, 5);
    assert.equal(semLimited.truncated, true);

    const rangedTokens = await service.semanticTokensRange({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 3, character: 5 } } });
    assert.equal(rangedTokens.ok, true);
    assert.equal(rangedTokens.count, 5);
    assert.equal(rangedTokens.range.start.line, 1);
    assert.equal(rangedTokens.range.end.line, 3);
    assert.equal(rangedTokens.range.end.character, 5);
    assert.equal(rangedTokens.tokens[0].type, 'keyword');
    await assert.rejects(() => service.semanticTokensRange({ path: 'demo.ts' }), /is required/);
    await assert.rejects(() => service.semanticTokensRange({ path: 'demo.ts', range: { start: { line: 3, character: 1 }, end: { line: 1, character: 1 } } }), /must not precede/);

    const linked = await service.linkedEditingRanges({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(linked.ok, true);
    assert.equal(linked.count, 2);
    assert.equal(linked.wordRange.start.line, 1);
    assert.equal(linked.ranges[1].start.line, 2);
    const linkedLimited = await service.linkedEditingRanges({ path: 'demo.ts', line: 1, character: 1, limit: 1 });
    assert.equal(linkedLimited.count, 1);
    assert.equal(linkedLimited.total, 2);
    assert.equal(linkedLimited.truncated, true);

    const inlineVals = await service.inlineValues({ path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 3, character: 5 } } });
    assert.equal(inlineVals.ok, true);
    assert.equal(inlineVals.count, 2);
    assert.equal(inlineVals.values[0].variableName, 'x');
    assert.equal(inlineVals.values[0].text, '1');
    assert.equal(inlineVals.values[0].range.end.character, 6);
    assert.equal(inlineVals.values[1].innerText, 'y + 1');
    assert.equal(inlineVals.values[1].text, 'y + 1');
    assert.equal(inlineVals.range.end.line, 3);
    await assert.rejects(() => service.inlineValues({ path: 'demo.ts' }), /is required/);

    const mons = await service.monikers({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(mons.ok, true);
    assert.equal(mons.count, 2);
    assert.equal(mons.monikers[0].name, 'demo');
    assert.equal(mons.monikers[0].kind, 'tag');
    assert.ok(mons.monikers[0].file);
    assert.equal(mons.monikers[0].range.start.line, 1);
    assert.equal(mons.monikers[1].name, 'demo-type');
    assert.equal(mons.monikers[1].kind, 'type');
    assert.equal(mons.monikers[1].file, null);

    const pullDiag = await service.documentDiagnostic({ path: 'bad.ts' });
    assert.equal(pullDiag.ok, true);
    assert.equal(pullDiag.source, 'pull');
    assert.equal(pullDiag.kind, 'full');
    assert.equal(pullDiag.resultId, 'dr-1');
    assert.equal(pullDiag.count, 1);
    assert.equal(pullDiag.diagnostics[0].severity, 'error');
    assert.match(pullDiag.diagnostics[0].message, /Fake error on line 1/);
    const pullUnchanged = await service.documentDiagnostic({ path: 'bad.ts', previousResultId: 'dr-1' });
    assert.equal(pullUnchanged.kind, 'unchanged');
    assert.equal(pullUnchanged.unchanged, true);
    assert.equal(pullUnchanged.count, 1, 'unchanged result returns cached diagnostics');
    assert.equal(pullUnchanged.diagnostics[0].code, 'FAKE1');

    const wsPull = await service.workspaceDiagnostic({ server: 'typescript' });
    assert.equal(wsPull.ok, true);
    assert.equal(wsPull.scannedDocuments, 2);
    assert.equal(wsPull.filesWithDiagnostics, 1);
    assert.equal(wsPull.totalDiagnostics, 2);
    assert.equal(wsPull.counts.error, 1);
    assert.equal(wsPull.counts.warning, 1);
    assert.deepEqual(wsPull.errors, []);
    assert.equal(wsPull.servers[0].resultId, 'wdr-1');
    const wsClean = wsPull.documents.find((d) => d.count === 0);
    assert.ok(wsClean);
    assert.equal(wsClean.kind, 'full');
    await assert.rejects(() => service.workspaceDiagnostic({ server: 'missing-server' }), /not found or disabled/);

    const highlights = await service.documentHighlights({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(highlights.ok, true);
    assert.equal(highlights.position.line, 1);
    assert.equal(highlights.position.character, 1);
    assert.equal(highlights.count, 3);
    assert.equal(highlights.highlights[0].kind, 'write');
    assert.equal(highlights.highlights[1].kind, 'read');
    assert.equal(highlights.highlights[2].kind, null);
    assert.equal(highlights.highlights[1].range.start.line, 2);
    assert.equal(highlights.highlights[1].range.start.character, 3);
    const highlightsLimited = await service.documentHighlights({ path: 'demo.ts', line: 1, character: 1, limit: 1 });
    assert.equal(highlightsLimited.count, 1);
    assert.equal(highlightsLimited.total, 3);
    assert.equal(highlightsLimited.truncated, true);

    const selection = await service.selectionRanges({ path: 'demo.ts', line: 1, character: 1 });
    assert.equal(selection.ok, true);
    assert.equal(selection.server, 'typescript');
    assert.equal(selection.count, 3);
    assert.equal(selection.ranges[0].range.start.line, 1);
    assert.equal(selection.ranges[0].range.end.character, 6);
    assert.equal(selection.ranges[1].range.end.line, 2);
    assert.equal(selection.ranges[2].range.end.line, 5);

    const traceRes = await service.setTrace({ server: 'typescript', value: 'verbose' });
    assert.equal(traceRes.ok, true);
    assert.equal(traceRes.server, 'typescript');
    assert.equal(traceRes.value, 'verbose');
    await assert.rejects(() => service.setTrace({ server: 'typescript', value: 'loud' }), /value must be/);
    await assert.rejects(() => service.setTrace({ server: 'missing-xyz', value: 'off' }), /not found or disabled/);
    const stoppedSrv = await service.stopServer({ server: 'typescript' });
    assert.equal(stoppedSrv.stopped, true);
    assert.equal(stoppedSrv.wasRunning, true);
    const stoppedAgain = await service.stopServer({ server: 'typescript' });
    assert.equal(stoppedAgain.stopped, false);
    const restartedSrv = await service.restartServer({ server: 'typescript' });
    assert.equal(restartedSrv.ok, true);
    assert.equal(restartedSrv.state, 'ready');
    assert.ok(restartedSrv.capabilitiesCount > 5);
    assert.equal(restartedSrv.serverInfo.name, 'marina-fake-lsp');

    const willSave = await service.willSaveEdits({ path: 'demo.ts' });
    assert.equal(willSave.ok, true);
    assert.equal(willSave.previewOnly, true);
    assert.equal(willSave.applied, false);
    assert.equal(willSave.reason, 1);
    assert.equal(willSave.editCount, 1);
    assert.match(willSave.edits[0].newText, /will-save/);
    const willSave2 = await service.willSaveEdits({ path: 'demo.ts', reason: 2 });
    assert.equal(willSave2.reason, 2);
    const willSaveDefault = await service.willSaveEdits({ path: 'demo.ts', reason: 99 });
    assert.equal(willSaveDefault.reason, 1);

    const cfgRes = await service.sendConfiguration({ server: 'typescript' });
    assert.equal(cfgRes.ok, true);
    assert.equal(cfgRes.server, 'typescript');
    assert.ok(Array.isArray(cfgRes.sections));
    const cfgCustom = await service.sendConfiguration({ server: 'typescript', settings: { 'typescript.format': { enable: true } } });
    assert.deepEqual(cfgCustom.sections, ['typescript.format']);
    await assert.rejects(() => service.sendConfiguration({ server: 'typescript', settings: 'nope' }), /settings must be an object/);
    await assert.rejects(() => service.sendConfiguration({ server: 'missing-xyz' }), /not found or disabled/);
  } finally {
    service.dispose();
    rmDir(dir);
  }
});

test('LSP own adapter: 13 read-only/preview tools + resources; Marina router routes lsp_status/lsp_diagnostics/lsp_rename_preview and gates in modes', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p49c-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'demo.ts'), 'export function demo() { return 1; }\n', 'utf8');
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { lsp: { enabled: true, servers: fakeServers(), diagnosticsWaitMs: 800, requestTimeoutMs: 5000, cacheDir: path.join(home, 'lsp-cache-test') } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  try {
    const tools = marina.listTools();
    const names = tools.map((t) => t.name);
    const expected = ['lsp_status', 'lsp_diagnostics', 'lsp_diagnostics_all', 'lsp_diagnostics_summary', 'lsp_workspace_diagnostics', 'lsp_definition', 'lsp_definition_all', 'lsp_declaration', 'lsp_type_definition', 'lsp_references', 'lsp_references_all', 'lsp_hover', 'lsp_hover_all', 'lsp_document_symbols', 'lsp_workspace_symbols', 'lsp_implementation', 'lsp_completion', 'lsp_signature_help', 'lsp_code_actions', 'lsp_prepare_rename', 'lsp_rename_preview', 'lsp_format_preview', 'lsp_range_formatting_preview', 'lsp_on_type_formatting_preview', 'lsp_find_symbol', 'lsp_rename', 'lsp_rename_file', 'lsp_create_file', 'lsp_delete_file', 'lsp_workspace_edit_apply', 'lsp_organize_imports', 'lsp_fix_all', 'lsp_format_document', 'lsp_code_action_apply', 'lsp_safe_delete', 'lsp_move_symbol', 'lsp_inline_symbol', 'lsp_call_hierarchy', 'lsp_type_hierarchy', 'lsp_inlay_hints', 'lsp_code_lens', 'lsp_folding_ranges', 'lsp_document_links', 'lsp_document_link_resolve', 'lsp_semantic_tokens', 'lsp_semantic_tokens_delta', 'lsp_semantic_tokens_range', 'lsp_document_highlights', 'lsp_selection_ranges', 'lsp_document_colors', 'lsp_color_presentation', 'lsp_linked_editing_ranges', 'lsp_inline_values', 'lsp_monikers', 'lsp_completion_resolve', 'lsp_code_action_resolve', 'lsp_code_lens_resolve', 'lsp_inlay_hint_resolve', 'lsp_workspace_symbol_resolve', 'lsp_document_diagnostic', 'lsp_workspace_diagnostic', 'lsp_set_trace', 'lsp_restart_server', 'lsp_stop_server', 'lsp_save_document', 'lsp_will_save_edits', 'lsp_send_configuration', 'lsp_smoke'];
    for (const n of expected) assert.ok(names.includes(n), 'missing ' + n);
    assert.equal(names.filter((n) => n.startsWith('lsp_')).length, 69);
    const st = JSON.parse((await marina.call('lsp_status', {})).content[0].text);
    assert.equal(st.ok, true);
    assert.ok(st.available.includes('typescript'));
    const diag = await marina.call('lsp_diagnostics', { path: 'demo.ts' });
    assert.ok(!diag.isError, diag.content[0].text);
    const body = JSON.parse(diag.content[0].text);
    assert.equal(body.server, 'typescript');
    assert.equal(body.count, 0);
    const ren = await marina.call('lsp_rename_preview', { path: 'demo.ts', line: 1, character: 15, newName: 'renamed' });
    assert.ok(!ren.isError, ren.content[0].text);
    const renBody = JSON.parse(ren.content[0].text);
    assert.equal(renBody.previewOnly, true);
    assert.equal(renBody.applied, false);
    const fsym = await marina.call('lsp_find_symbol', { query: 'demo', path: 'demo.ts' });
    assert.ok(!fsym.isError, fsym.content[0].text);
    const fsymBody = JSON.parse(fsym.content[0].text);
    assert.ok(fsymBody.count >= 1);
    assert.ok(fsymBody.symbols.some((x) => x.namePath === 'demo'));
    const callH = await marina.call('lsp_call_hierarchy', { path: 'demo.ts', line: 1, character: 1, direction: 'both' });
    assert.ok(!callH.isError, callH.content[0].text);
    const callHBody = JSON.parse(callH.content[0].text);
    assert.equal(callHBody.count, 1);
    assert.equal(callHBody.items[0].incoming[0].item.name, 'caller');
    const declTool = await marina.call('lsp_declaration', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!declTool.isError, declTool.content[0].text);
    assert.equal(JSON.parse(declTool.content[0].text).count, 1);
    const tdefTool = await marina.call('lsp_type_definition', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!tdefTool.isError, tdefTool.content[0].text);
    assert.equal(JSON.parse(tdefTool.content[0].text).count, 1);
    const prepTool = await marina.call('lsp_prepare_rename', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!prepTool.isError, prepTool.content[0].text);
    assert.equal(JSON.parse(prepTool.content[0].text).renameable, true);
    assert.equal(JSON.parse(prepTool.content[0].text).placeholder, 'demo');
    const rfTool = await marina.call('lsp_range_formatting_preview', { path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 2, character: 4 } } });
    assert.ok(!rfTool.isError, rfTool.content[0].text);
    assert.equal(JSON.parse(rfTool.content[0].text).editCount, 1);
    const otfTool = await marina.call('lsp_on_type_formatting_preview', { path: 'demo.ts', line: 2, character: 4, ch: ';' });
    assert.ok(!otfTool.isError, otfTool.content[0].text);
    assert.equal(JSON.parse(otfTool.content[0].text).triggerCharacter, ';');
    const wsDiagTool = await marina.call('lsp_workspace_diagnostics', { path: 'demo.ts' });
    assert.ok(!wsDiagTool.isError, wsDiagTool.content[0].text);
    assert.equal(JSON.parse(wsDiagTool.content[0].text).scanned, 1);
    const colorsTool = await marina.call('lsp_document_colors', { path: 'demo.ts' });
    assert.ok(!colorsTool.isError, colorsTool.content[0].text);
    assert.equal(JSON.parse(colorsTool.content[0].text).count, 2);
    const cpTool = await marina.call('lsp_color_presentation', { path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 1, character: 8 } }, hex: '#ff0000' });
    assert.ok(!cpTool.isError, cpTool.content[0].text);
    assert.equal(JSON.parse(cpTool.content[0].text).count, 2);
    const semRangeTool = await marina.call('lsp_semantic_tokens_range', { path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 3, character: 5 } } });
    assert.ok(!semRangeTool.isError, semRangeTool.content[0].text);
    assert.equal(JSON.parse(semRangeTool.content[0].text).count, 5);
    const linkedTool = await marina.call('lsp_linked_editing_ranges', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!linkedTool.isError, linkedTool.content[0].text);
    assert.equal(JSON.parse(linkedTool.content[0].text).count, 2);
    const inlineTool = await marina.call('lsp_inline_values', { path: 'demo.ts', range: { start: { line: 1, character: 1 }, end: { line: 3, character: 5 } } });
    assert.ok(!inlineTool.isError, inlineTool.content[0].text);
    assert.equal(JSON.parse(inlineTool.content[0].text).count, 2);
    const monikerTool = await marina.call('lsp_monikers', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!monikerTool.isError, monikerTool.content[0].text);
    assert.equal(JSON.parse(monikerTool.content[0].text).count, 2);
    const compResTool = await marina.call('lsp_completion_resolve', { path: 'demo.ts', item: { label: 'demo', kind: 3 } });
    assert.ok(!compResTool.isError, compResTool.content[0].text);
    assert.equal(JSON.parse(compResTool.content[0].text).item.detail, 'resolved detail');
    const caResTool = await marina.call('lsp_code_action_resolve', { path: 'demo.ts', action: { title: 'Fix fake error', kind: 'quickfix' } });
    assert.ok(!caResTool.isError, caResTool.content[0].text);
    assert.equal(JSON.parse(caResTool.content[0].text).action.command.command, 'fake.fix');
    const lensResTool = await marina.call('lsp_code_lens_resolve', { path: 'demo.ts', lens: { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 4 } }, data: { id: 1 } } });
    assert.ok(!lensResTool.isError, lensResTool.content[0].text);
    assert.equal(JSON.parse(lensResTool.content[0].text).lens.command.title, '1 reference (resolved)');
    const hintResTool = await marina.call('lsp_inlay_hint_resolve', { path: 'demo.ts', hint: { position: { line: 0, character: 5 }, label: 'x' } });
    assert.ok(!hintResTool.isError, hintResTool.content[0].text);
    assert.equal(JSON.parse(hintResTool.content[0].text).hint.label, 'demo: number');
    const symResTool = await marina.call('lsp_workspace_symbol_resolve', { path: 'demo.ts', item: { name: 'demo', kind: 12 } });
    assert.ok(!symResTool.isError, symResTool.content[0].text);
    assert.equal(JSON.parse(symResTool.content[0].text).item.name, 'demo');
    const pullTool = await marina.call('lsp_document_diagnostic', { path: 'demo.ts' });
    assert.ok(!pullTool.isError, pullTool.content[0].text);
    assert.equal(JSON.parse(pullTool.content[0].text).count, 0);
    assert.equal(JSON.parse(pullTool.content[0].text).kind, 'full');
    const wsPullTool = await marina.call('lsp_workspace_diagnostic', { server: 'typescript' });
    assert.ok(!wsPullTool.isError, wsPullTool.content[0].text);
    assert.equal(JSON.parse(wsPullTool.content[0].text).totalDiagnostics, 2);
    const traceTool = await marina.call('lsp_set_trace', { server: 'typescript', value: 'messages', __confirm: true });
    assert.ok(!traceTool.isError, traceTool.content[0].text);
    assert.equal(JSON.parse(traceTool.content[0].text).value, 'messages');
    const restartTool = await marina.call('lsp_restart_server', { server: 'typescript', __confirm: true });
    assert.ok(!restartTool.isError, restartTool.content[0].text);
    assert.equal(JSON.parse(restartTool.content[0].text).state, 'ready');
    const stopTool = await marina.call('lsp_stop_server', { server: 'typescript', __confirm: true });
    assert.ok(!stopTool.isError, stopTool.content[0].text);
    assert.equal(JSON.parse(stopTool.content[0].text).stopped, true);
    const willSaveTool = await marina.call('lsp_will_save_edits', { path: 'demo.ts', reason: 3 });
    assert.ok(!willSaveTool.isError, willSaveTool.content[0].text);
    assert.equal(JSON.parse(willSaveTool.content[0].text).reason, 3);
    assert.equal(JSON.parse(willSaveTool.content[0].text).editCount, 1);
    const sendCfgTool = await marina.call('lsp_send_configuration', { server: 'typescript', settings: { 'typescript.format': { enable: true } }, __confirm: true });
    assert.ok(!sendCfgTool.isError, sendCfgTool.content[0].text);
    assert.equal(JSON.parse(sendCfgTool.content[0].text).server, 'typescript');
    assert.deepEqual(JSON.parse(sendCfgTool.content[0].text).sections, ['typescript.format']);
    const foldTool = await marina.call('lsp_folding_ranges', { path: 'demo.ts' });
    assert.ok(!foldTool.isError, foldTool.content[0].text);
    assert.equal(JSON.parse(foldTool.content[0].text).count, 3);
    const semTool = await marina.call('lsp_semantic_tokens', { path: 'demo.ts' });
    assert.ok(!semTool.isError, semTool.content[0].text);
    assert.equal(JSON.parse(semTool.content[0].text).count, 5);
    const hlTool = await marina.call('lsp_document_highlights', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!hlTool.isError, hlTool.content[0].text);
    assert.equal(JSON.parse(hlTool.content[0].text).count, 3);
    const selTool = await marina.call('lsp_selection_ranges', { path: 'demo.ts', line: 1, character: 1 });
    assert.ok(!selTool.isError, selTool.content[0].text);
    assert.equal(JSON.parse(selTool.content[0].text).count, 3);

    const res = marina.listResources({ scope: 'all' });
    assert.ok(res.some((r) => r.adapter === 'lsp' && decodeURIComponent(r.uri).includes('lsp://servers')));
    const read = await marina.readResource('marina://lsp/' + encodeURIComponent('lsp://servers'));
    assert.match(read.contents[0].text, /typescript/);
    const guide = await marina.readResource('marina://lsp/' + encodeURIComponent('lsp://guide'));
    assert.match(guide.contents[0].text, /Marina LSP orchestration/);
    assert.match(guide.contents[0].text, /rename_preview/);

    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'diagnostics'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'rename_preview'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'rename'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'rename'), true);
    assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', 'rename'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'safe_delete'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'move_symbol'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'inline_symbol'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'safe_delete'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'smoke'), true); // live smoke spawns servers: denied in query-only mode
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'semantic_tokens'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'document_highlights'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'selection_ranges'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'declaration'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'type_definition'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'prepare_rename'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'declaration'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'type_definition'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'prepare_rename'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'workspace_diagnostics'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'range_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'on_type_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'workspace_diagnostics'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'range_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'on_type_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'document_colors'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'color_presentation'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'document_colors'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'color_presentation'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'semantic_tokens_range'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'linked_editing_ranges'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'inline_values'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'monikers'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'semantic_tokens_range'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'linked_editing_ranges'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'inline_values'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'monikers'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'completion_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'code_action_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'code_lens_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'inlay_hint_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'workspace_symbol_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'completion_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'code_action_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'code_lens_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'inlay_hint_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'workspace_symbol_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'document_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'workspace_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'document_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'workspace_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'set_trace'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'restart_server'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'stop_server'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'set_trace'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'restart_server'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'stop_server'), true);
    assert.equal(presets.isToolDisabledByMode('editing', 'lsp', 'restart_server'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'will_save_edits'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'will_save_edits'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'send_configuration'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'send_configuration'), true);
    assert.equal(presets.isToolDisabledByMode('editing', 'lsp', 'send_configuration'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'lsp', 'safe_delete'), true);
    assert.equal(presets.isToolDisabledByMode('editing', 'lsp', 'rename'), false);
    const smokeRes = await marina.call('lsp_smoke', {});
    assert.ok(!smokeRes.isError, smokeRes.content[0].text);
    const smokeBody = JSON.parse(smokeRes.content[0].text);
    assert.equal(smokeBody.total, 79);
    assert.equal(smokeBody.mapped, 79);
    assert.equal(smokeBody.live, false);
    assert.equal(presets.isToolDisabledByMode('one-shot', 'lsp', 'hover'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'diagnostics'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'filesystem', 'write_file'), true);
    const lspSt = marina.lspStatus();
    assert.equal(lspSt.ok, true);
    assert.ok(lspSt.available.includes('typescript'));
    const html = String(PAGE);
    assert.ok(html.includes('id="lspSummary"'));
    assert.ok(html.includes('/api/lsp/status'));
  } finally {
    marina.stop(); rmDir(home);
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
  }
});
