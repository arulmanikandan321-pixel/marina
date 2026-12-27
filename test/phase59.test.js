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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p59-'));
  fs.writeFileSync(path.join(dir, 'a.js'), [
    'function calculateInvoiceTotal(invoice) { return invoice.total; }',
    'function calculate() { return 1; }',
    'function calculateTax() { return 2; }',
    'const invoiceHelper = { calculateInvoiceTotal };',
    'class InvoiceStore {}',
    'module.exports = { calculateInvoiceTotal, calculate, InvoiceStore };',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'b.js'), [
    'const { calculateInvoiceTotal } = require("./a.js");',
    'const total = calculateInvoiceTotal({ total: 42 });',
    '// calculateInvoiceTotal ONLYCOMMENT should be skipped by find_references',
    'module.exports = { total };',
    '',
  ].join('\n'));
  return dir;
}

test('semantic ranking: exact beats prefix beats segment; fuzzy subsequence; exact-only mode', async () => {
  const dir = fixture();
  try {
    const sem = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const search = tool(sem, 'search_symbols');

    const exactQ = parse(await search.handler({ query: 'calculateInvoiceTotal' }));
    assert.equal(exactQ.symbols[0].name, 'calculateInvoiceTotal');
    assert.equal(exactQ.symbols[0].match, 'exact');

    const inv = parse(await search.handler({ query: 'invoice' }));
    const store = inv.symbols.find((s) => s.name === 'InvoiceStore');
    assert.ok(store, 'InvoiceStore found for invoice query');
    assert.equal(inv.symbols[0].score, store.score, 'InvoiceStore is in the top-scoring group (ties break by path/line)');
    const cit = inv.symbols.find((s) => s.name === 'calculateInvoiceTotal');
    assert.ok(cit, 'camelCase segment match present');
    assert.ok(['segment', 'substring', 'token'].includes(cit.match), 'unexpected match kind ' + cit.match);

    const fuzzy = parse(await search.handler({ query: 'calcinvoice' }));
    const fz = fuzzy.symbols.find((s) => s.name === 'calculateInvoiceTotal');
    assert.ok(fz, 'fuzzy subsequence finds calculateInvoiceTotal');
    assert.equal(fz.match, 'fuzzy');

    const exactOnly = parse(await search.handler({ query: 'calculate', exact: true }));
    assert.equal(exactOnly.symbols.length, 1);
    assert.equal(exactOnly.symbols[0].name, 'calculate');
  } finally { rmDir(dir); }
});

test('impact_analysis returns per-symbol counts and sample lines', async () => {
  const dir = fixture();
  try {
    const sem = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const impact = parse(await tool(sem, 'impact_analysis').handler({ path: 'a.js' }));
    const ref = impact.referencingFiles.find((f) => f.path === 'b.js');
    assert.ok(ref, 'b.js referencing a.js');
    assert.ok(ref.bySymbol.calculateInvoiceTotal >= 2, 'counted import + call: ' + JSON.stringify(ref.bySymbol));
    assert.ok(Array.isArray(ref.samples) && ref.samples.length >= 1);
    assert.equal(ref.samples[0].symbol, 'calculateInvoiceTotal');
    assert.equal(ref.samples[0].line, 1);
    assert.match(ref.samples[0].text, /calculateInvoiceTotal/);
  } finally { rmDir(dir); }
});

test('find_references classifies definition vs reference and skips comment lines', async () => {
  const dir = fixture();
  try {
    const code = OWN_FACTORIES['code-tools']({ roots: [dir] }, { projectDir: dir });
    const res = await tool(code, 'find_references').handler({ name: 'calculateInvoiceTotal', path: dir });
    const txt = (res.content || []).map((c) => c.text).join('\n');
    assert.match(txt, /a\.js:1: \[definition\]/);
    assert.match(txt, /b\.js:2: \[reference\]/);
    assert.ok(!txt.includes('ONLYCOMMENT'), 'comment-only line skipped');
  } finally { rmDir(dir); }
});

test('semantic index auto-rebuilds when files change or are added (no manual rebuild)', async () => {
  const dir = fixture();
  try {
    const sem = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const search = tool(sem, 'search_symbols');
    const before = parse(await search.handler({ query: 'zebraSymbol' }));
    assert.equal(before.symbols.length, 0);

    fs.writeFileSync(path.join(dir, 'c.js'), 'function zebraSymbol() { return 9; }\n');
    const afterAdd = parse(await search.handler({ query: 'zebraSymbol' }));
    assert.ok(afterAdd.symbols.some((s) => s.name === 'zebraSymbol' && s.path === 'c.js'), 'new file picked up without rebuild: ' + JSON.stringify(afterAdd.symbols));

    fs.writeFileSync(path.join(dir, 'a.js'), fs.readFileSync(path.join(dir, 'a.js'), 'utf8') + '\nfunction zebraEdited() { return 10; }\n');
    const afterEdit = parse(await search.handler({ query: 'zebraEdited' }));
    assert.ok(afterEdit.symbols.some((s) => s.name === 'zebraEdited'), 'edited file picked up without rebuild');

    const stats = parse(await tool(sem, 'index_project').handler({ rebuild: false }));
    assert.ok(stats.files >= 3);
  } finally { rmDir(dir); }
});
