'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
}
function fixture() {
  return {
    'src/auth.js': [
      '// Authentication and token session rotation utilities.',
      'function authenticateUser(token) {',
      '  if (!token) return false;',
      '  const session = verifyToken(token);',
      '  return Boolean(session && session.userId);',
      '}',
      'function verifyToken(token) {',
      "  return token && token.startsWith('tok_') ? { userId: 'u1' } : null;",
      '}',
      'class SessionStore {',
      '  constructor() { this.sessions = new Map(); }',
      '  rotate(sessionId) { return sessionId + ":rotated"; }',
      '}',
      'module.exports = { authenticateUser, verifyToken, SessionStore };',
      '',
    ].join('\n'),
    'src/billing.js': [
      '// Invoice calculation: apply tax to the subtotal and return the total.',
      'const TAX_RATE = 0.18;',
      'function parseInvoiceItems(items) {',
      '  return Array.isArray(items) ? items : [];',
      '}',
      'function calculateInvoice(items) {',
      '  const rows = parseInvoiceItems(items);',
      '  const subtotal = rows.reduce((sum, item) => sum + item.price * item.quantity, 0);',
      '  const tax = subtotal * TAX_RATE;',
      '  return { subtotal, tax, total: subtotal + tax };',
      '}',
      'module.exports = { calculateInvoice, parseInvoiceItems, TAX_RATE };',
      '',
    ].join('\n'),
    'src/router.js': [
      "const { authenticateUser } = require('./auth');",
      "const { calculateInvoice } = require('./billing');",
      'function handleRequest(req) {',
      '  if (req.path === "/login") return authenticateUser(req.token);',
      '  if (req.path === "/invoice") return calculateInvoice(req.items);',
      '  return null;',
      '}',
      'module.exports = { handleRequest };',
      '',
    ].join('\n'),
    'src/legacy.py': [
      'def rotate_api_key(api_key):',
      '    """Rotate an API key."""',
      '    return api_key[::-1]',
      '',
      'def legacy_helper():',
      '    return 42',
      '',
    ].join('\n'),
    'src/sharedA.js': 'function duplicateSymbol() { return 1; }\nmodule.exports = duplicateSymbol;\n',
    'src/sharedB.js': 'function duplicateSymbol() { return 2; }\nmodule.exports = duplicateSymbol;\n',
    'docs/architecture.md': [
      '# Architecture',
      '',
      'Authentication uses token session rotation before a request reaches billing.',
      'The invoice pipeline applies tax to the subtotal and computes the total.',
      'Callers import authenticateUser and calculateInvoice from their modules.',
      '',
    ].join('\n'),
  };
}
function parse(res) {
  assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text);
  return JSON.parse(res.content[0].text);
}

test('semantic adapter: index, ranked search, filters, context bundles, symbol search, related files', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p20a-'));
  writeTree(dir, fixture());
  const marina = new Marina({
    projectDir: dir,
    adapters: { semantic: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const st = marina.status().find((a) => a.id === 'semantic');
    assert.equal(st.status, 'ready');
    assert.equal(st.tools, 18);
    const names = marina.listTools().filter((t) => t.name.startsWith('semantic_')).map((t) => t.name).sort();
    assert.deepEqual(names, ['semantic_call_graph', 'semantic_context', 'semantic_debug_failure', 'semantic_diagnostics', 'semantic_edit_symbol', 'semantic_impact_analysis', 'semantic_index_project', 'semantic_inline_symbol', 'semantic_insert_after_symbol', 'semantic_insert_before_symbol', 'semantic_related_files', 'semantic_replace_symbol_body', 'semantic_restart_language_server', 'semantic_safe_delete_symbol', 'semantic_search', 'semantic_search_symbols', 'semantic_symbol_context', 'semantic_type_hierarchy']);

    const idx = parse(await marina.call('semantic_index_project', {}));
    assert.equal(idx.ok, true);
    assert.equal(idx.files, 7);
    assert.ok(idx.chunks >= 7);
    assert.ok(idx.symbols >= 8);
    assert.ok(idx.terms > 20);
    assert.ok(idx.totalTokens > 0);
    assert.equal(typeof idx.builtAt, 'string');

    // Semantic search: auth query -> auth docs/code; invoice query -> billing top.
    const authSearch = parse(await marina.call('semantic_search', { query: 'authentication token session rotation' }));
    assert.ok(authSearch.results.length > 0);
    const authPaths = authSearch.results.map((r) => r.path);
    assert.ok(authPaths.some((p) => p === 'src/auth.js' || p === 'docs/architecture.md'), 'auth docs/code should rank');
    assert.ok(authSearch.results.some((r) => r.matchedTerms.includes('token') || r.matchedTerms.includes('session')));
    assert.ok(authSearch.results.every((r) => typeof r.snippet === 'string' && r.score > 0));

    const invSearch = parse(await marina.call('semantic_search', { query: 'invoice tax subtotal total' }));
    assert.equal(invSearch.results[0].path, 'src/billing.js');
    assert.match(invSearch.results[0].snippet, /calculateInvoice/);

    // camelCase / snake_case tokenization: parseInvoiceItems matched by spaced words.
    const camel = parse(await marina.call('semantic_search', { query: 'parse invoice items' }));
    assert.equal(camel.results[0].path, 'src/billing.js');
    assert.ok(camel.results[0].matchedTerms.includes('parse'));
    assert.ok(camel.results[0].matchedTerms.includes('invoice'));
    assert.ok(camel.results[0].matchedTerms.includes('items'));

    // Path + extension filters
    const docsOnly = parse(await marina.call('semantic_search', { query: 'authentication token', extensions: ['.md'] }));
    assert.ok(docsOnly.results.length > 0);
    assert.ok(docsOnly.results.every((r) => r.path.endsWith('.md')));
    const filteredPath = parse(await marina.call('semantic_search', { query: 'invoice tax', path: 'src/auth.js' }));
    assert.equal(filteredPath.results.length, 0);
    const limit1 = parse(await marina.call('semantic_search', { query: 'authentication token session invoice', limit: 1 }));
    assert.equal(limit1.results.length, 1);
    const emptyQ = await marina.call('semantic_search', { query: '   ' });
    assert.equal(emptyQ.isError, true);

    // Context bundle respects budget + includes relevant code/symbols.
    const ctx = parse(await marina.call('semantic_context', { query: 'authenticate user token', maxChars: 1400, maxResults: 3 }));
    assert.equal(ctx.ok, true);
    assert.ok(ctx.usedChars <= 1400);
    assert.ok(ctx.context.length <= 1400);
    assert.match(ctx.context, /^# Semantic context:/);
    assert.ok(ctx.symbols.some((s) => s.name === 'authenticateUser'));
    assert.ok(ctx.context.includes('src/auth.js') || ctx.context.includes('authenticateUser'));

    // Symbol search
    const syms = parse(await marina.call('semantic_search_symbols', { query: 'invoice' }));
    assert.ok(syms.symbols.some((s) => s.name === 'calculateInvoice' && s.path === 'src/billing.js'));
    const pySym = parse(await marina.call('semantic_search_symbols', { query: 'rotate api' }));
    assert.ok(pySym.symbols.some((s) => s.name === 'rotate_api_key' && s.path === 'src/legacy.py'));
    const cls = parse(await marina.call('semantic_search_symbols', { query: 'session', kind: 'class' }));
    assert.ok(cls.symbols.some((s) => s.name === 'SessionStore'));
    assert.ok(cls.symbols.every((s) => s.kind === 'class'));

    // Related files
    const rel = parse(await marina.call('semantic_related_files', { path: 'src/auth.js' }));
    assert.ok(rel.results.length > 0);
    assert.ok(rel.results.every((r) => r.path !== 'src/auth.js'));
    assert.ok(rel.results.some((r) => r.path === 'src/router.js' || r.path === 'docs/architecture.md'));
    assert.ok(rel.results[0].score > 0 && rel.results[0].sharedTerms.length > 0);
    const relBilling = parse(await marina.call('semantic_related_files', { path: path.join(dir, 'src/billing.js') }));
    assert.ok(relBilling.results.some((r) => r.path === 'docs/architecture.md' || r.path === 'src/router.js'));
    const relOutside = await marina.call('semantic_related_files', { path: path.join(os.tmpdir(), 'outside.js') });
    assert.equal(relOutside.isError, true);

    // Modes: planning/query-projects allow read-only semantic retrieval, not edits.
    marina.setMode('planning');
    const planTools = marina.listTools().map((t) => t.name);
    assert.ok(planTools.includes('semantic_search'));
    assert.ok(!planTools.includes('semantic_edit_symbol'));
    marina.setMode('query-projects');
    const qTools = marina.listTools().map((t) => t.name);
    assert.ok(qTools.includes('semantic_context') && qTools.includes('semantic_search_symbols'));
    assert.ok(!qTools.includes('semantic_edit_symbol'));
  } finally { marina.stop(); rmDir(dir); }
});

test('semantic edit_symbol: preview/dryRun, write guard, replace, insert, python replace, delete, ambiguity', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p20b-'));
  writeTree(dir, fixture());
  let marina = new Marina({
    projectDir: dir, mode: 'editing',
    adapters: { semantic: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const billingPath = path.join(dir, 'src/billing.js');
    const beforeBilling = fs.readFileSync(billingPath, 'utf8');

    // Preview (default dryRun true) does not write.
    const preview = parse(await marina.call('semantic_edit_symbol', {
      name: 'calculateInvoice',
      text: 'function calculateInvoice(items) {\n  return { subtotal: 0, tax: 0, total: 0 };\n}',
    }));
    assert.equal(preview.applied, false);
    assert.equal(preview.dryRun, true);
    assert.equal(preview.action, 'replace');
    assert.equal(preview.symbol.path, 'src/billing.js');
    assert.equal(preview.symbol.name, 'calculateInvoice');
    assert.ok(preview.preview.before.includes('parseInvoiceItems'));
    assert.ok(preview.preview.after.includes('subtotal: 0'));
    assert.equal(fs.readFileSync(billingPath, 'utf8'), beforeBilling, 'dryRun must not write');

    // Guessing a dryRun:false write without allowWrite is rejected and leaves the file unchanged.
    const blocked = await marina.call('semantic_edit_symbol', {
      name: 'calculateInvoice', dryRun: false,
      text: 'function calculateInvoice() { return null; }',
    });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /allowWrite=true/);
    assert.equal(fs.readFileSync(billingPath, 'utf8'), beforeBilling);

    // Enable writes on a fresh adapter instance.
    marina.stop();
    marina = new Marina({
      projectDir: dir, mode: 'editing',
      adapters: { semantic: { enabled: true, roots: [dir], allowWrite: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    await marina.init();

    // Replace JS function.
    const replaced = parse(await marina.call('semantic_edit_symbol', {
      name: 'calculateInvoice', dryRun: false,
      text: 'function calculateInvoice(items) {\n  const rows = parseInvoiceItems(items);\n  return { subtotal: rows.length, tax: 0, total: rows.length };\n}',
    }));
    assert.equal(replaced.applied, true);
    assert.equal(replaced.dryRun, false);
    assert.equal(replaced.action, 'replace');
    let billingNow = fs.readFileSync(billingPath, 'utf8');
    assert.match(billingNow, /subtotal: rows\.length/);
    assert.ok(!billingNow.includes('subtotal + tax'));
    assert.match(billingNow, /function parseInvoiceItems/);
    assert.match(billingNow, /const TAX_RATE = 0\.18;/);

    // Insert before a const symbol, then insert after a function symbol.
    const insBefore = parse(await marina.call('semantic_edit_symbol', {
      name: 'TAX_RATE', action: 'insert_before', dryRun: false,
      text: '// tax configuration\nconst TAX_LABEL = "GST";',
    }));
    assert.equal(insBefore.applied, true);
    billingNow = fs.readFileSync(billingPath, 'utf8');
    assert.match(billingNow, /\/\/ tax configuration\nconst TAX_LABEL = "GST";\nconst TAX_RATE = 0\.18;/);

    const insAfter = parse(await marina.call('semantic_edit_symbol', {
      name: 'parseInvoiceItems', action: 'insert_after', dryRun: false,
      text: 'function normalizeItems(items) { return parseInvoiceItems(items); }',
    }));
    assert.equal(insAfter.applied, true);
    billingNow = fs.readFileSync(billingPath, 'utf8');
    assert.match(billingNow, /function normalizeItems\(items\)/);
    assert.match(billingNow, /function calculateInvoice/);

    // Python indentation-based replace keeps the following function intact.
    const pyPath = path.join(dir, 'src/legacy.py');
    const pyRep = parse(await marina.call('semantic_edit_symbol', {
      name: 'rotate_api_key', dryRun: false,
      text: 'def rotate_api_key(api_key):\n    return "rotated:" + api_key',
    }));
    assert.equal(pyRep.applied, true);
    let pyNow = fs.readFileSync(pyPath, 'utf8');
    assert.match(pyNow, /return "rotated:" \+ api_key/);
    assert.ok(!pyNow.includes('api_key[::-1]'));
    assert.match(pyNow, /def legacy_helper\(\):\n    return 42/);

    // Delete Python symbol.
    const pyDel = parse(await marina.call('semantic_edit_symbol', { name: 'legacy_helper', action: 'delete', dryRun: false }));
    assert.equal(pyDel.applied, true);
    pyNow = fs.readFileSync(pyPath, 'utf8');
    assert.ok(!pyNow.includes('legacy_helper'));
    assert.match(pyNow, /def rotate_api_key/);

    // Ambiguous symbol requires path/line; path disambiguates.
    const amb = await marina.call('semantic_edit_symbol', {
      name: 'duplicateSymbol', dryRun: false, text: 'function duplicateSymbol() { return 9; }',
    });
    assert.equal(amb.isError, true);
    assert.match(amb.content[0].text, /ambiguous symbol/);
    assert.match(amb.content[0].text, /src\/sharedA\.js:1/);
    assert.match(amb.content[0].text, /src\/sharedB\.js:1/);
    const dis = parse(await marina.call('semantic_edit_symbol', {
      name: 'duplicateSymbol', path: 'src/sharedB.js', dryRun: false,
      text: 'function duplicateSymbol() { return 9; }',
    }));
    assert.equal(dis.applied, true);
    assert.match(fs.readFileSync(path.join(dir, 'src/sharedB.js'), 'utf8'), /return 9/);
    assert.match(fs.readFileSync(path.join(dir, 'src/sharedA.js'), 'utf8'), /return 1/);

    // After edits, index invalidates and search sees new content.
    const afterSearch = parse(await marina.call('semantic_search', { query: 'normalizeItems' }));
    assert.ok(afterSearch.results.some((r) => r.path === 'src/billing.js'));
  } finally { marina.stop(); rmDir(dir); }
});
