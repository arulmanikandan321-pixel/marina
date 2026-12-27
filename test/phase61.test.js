'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OWN_FACTORIES } = require('../src/own');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
function parse(res) {
  assert.ok(!res.isError, (res.content || []).map((c) => c.text).join('\n'));
  return JSON.parse(res.content[0].text);
}
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p61-'));
  fs.writeFileSync(path.join(dir, 'svc.js'), [
    'class UserService {',
    '  getUser(id) { return { id }; }',
    '}',
    'function computeTotal(x) { return x; }',
    'module.exports = { UserService, computeTotal };',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'user.js'), [
    'const { computeTotal } = require("./svc.js");',
    'const v = computeTotal(2);',
    'module.exports = { v };',
    '',
  ].join('\n'));
  return dir;
}
function fakeLsp(dir, calls) {
  return {
    documentSymbols: async ({ path: p }) => {
      calls.docSymbols++;
      return {
        ok: true, server: 'fake-ts', symbolsFlat: [
          { name: 'UserService', namePath: 'UserService', kindName: 'class', line: 1, endLine: 3, column: 1, endColumn: 2 },
          { name: 'getUser', namePath: 'UserService/getUser', kindName: 'method', line: 2, endLine: 42, column: 3, endColumn: 4 },
          { name: 'computeTotal', namePath: 'computeTotal', kindName: 'function', line: 4, endLine: 4, column: 10, endColumn: 22 },
        ],
      };
    },
    references: async (args) => {
      calls.references++;
      if (!args || args.line !== 4) return { ok: true, server: 'fake-ts', count: 0, locations: [] };
      return {
        ok: true, server: 'fake-ts', count: 2,
        locations: [
          { path: path.join(dir, 'user.js'), start: { line: 1, character: 10 }, end: { line: 1, character: 22 } },
          { path: path.join(dir, 'user.js'), start: { line: 2, character: 11 }, end: { line: 2, character: 23 } },
        ],
      };
    },
  };
}

test('search_symbols enriches ranges/containers from LSP documentSymbols (heuristic fallback without)', async () => {
  const dir = fixture();
  try {
    const calls = { docSymbols: 0, references: 0 };
    const sem = OWN_FACTORIES.semantic({ roots: [dir], _lspService: fakeLsp(dir, calls) }, { projectDir: dir });
    const search = tool(sem, 'search_symbols');

    const noLsp = parse(await search.handler({ query: 'getUser', lsp: false }));
    assert.equal(noLsp.engine, 'heuristic');
    assert.equal(calls.docSymbols, 0);
    const heur = noLsp.symbols.find((s) => s.name === 'getUser');
    assert.ok(heur);
    assert.notEqual(heur.source, 'lsp');

    const enriched = parse(await search.handler({ query: 'getUser' }));
    assert.equal(enriched.engine, 'lsp+heuristic');
    const gu = enriched.symbols.find((s) => s.name === 'getUser');
    assert.equal(gu.source, 'lsp');
    assert.equal(gu.endLine, 42, 'LSP true range replaces heuristic range');
    assert.equal(gu.qualifiedName, 'UserService.getUser');
    assert.equal(gu.container, 'UserService');
    assert.equal(gu.lsp.column, 3);
    assert.ok(calls.docSymbols >= 1);
  } finally { rmDir(dir); }
});

test('impact_analysis merges true LSP references; failures fall back to heuristic', async () => {
  const dir = fixture();
  try {
    const calls = { docSymbols: 0, references: 0 };
    const sem = OWN_FACTORIES.semantic({ roots: [dir], _lspService: fakeLsp(dir, calls) }, { projectDir: dir });
    const impact = parse(await tool(sem, 'impact_analysis').handler({ path: 'svc.js' }));
    assert.equal(impact.engine, 'lsp+heuristic');
    assert.ok(impact.lspReferences, 'lspReferences present');
    assert.equal(impact.lspReferences.server, 'fake-ts');
    const uref = impact.lspReferences.files.find((f) => f.path.endsWith('user.js'));
    assert.ok(uref, 'LSP referencing file: ' + JSON.stringify(impact.lspReferences.files));
    assert.equal(uref.occurrences, 2);
    assert.deepEqual(uref.lines, [1, 2]);
    // Heuristic view still present alongside.
    assert.ok(impact.referencingFiles.some((f) => f.path === 'user.js'));

    const broken = {
      documentSymbols: async () => { throw new Error('server missing'); },
      references: async () => { throw new Error('server missing'); },
    };
    const sem2 = OWN_FACTORIES.semantic({ roots: [dir], _lspService: broken }, { projectDir: dir });
    const fb = parse(await tool(sem2, 'search_symbols').handler({ query: 'computeTotal' }));
    assert.equal(fb.engine, 'heuristic');
    assert.ok(fb.symbols.some((s) => s.name === 'computeTotal'));
    const fbImpact = parse(await tool(sem2, 'impact_analysis').handler({ path: 'svc.js' }));
    assert.equal(fbImpact.engine, 'heuristic');
    assert.equal(fbImpact.lspReferences, undefined);
    assert.ok(fbImpact.referencingFiles.some((f) => f.path === 'user.js'));
  } finally { rmDir(dir); }
});
