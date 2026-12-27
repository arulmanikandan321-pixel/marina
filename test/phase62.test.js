'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startDashboard, PAGE } = require('../src/dashboard');
const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { OWN_FACTORIES } = require('../src/own');
const { buildConfigGuide } = require('../src/guide');
const { HttpMcpClient } = require('../src/httpMcp');
const PKG = require('../package.json');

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

test('production: dashboard refuses non-loopback bind without token, allows loopback and tokened binds', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p62a-'));
  const prevToken = process.env.MARINA_DASHBOARD_TOKEN;
  const prevInsecure = process.env.MARINA_ALLOW_INSECURE_DASHBOARD;
  delete process.env.MARINA_DASHBOARD_TOKEN;
  delete process.env.MARINA_ALLOW_INSECURE_DASHBOARD;
  try {
    assert.throws(
      () => startDashboard({ config: { dashboard: { host: '0.0.0.0', port: 0 } } }, {}),
      /non-loopback host.*without a token/,
    );

    const marina = new Marina(defaultConfig(dir), { projectDir: dir, log: () => {} });
    await marina.init();
    let dash = null; let dash2 = null;
    try {
      dash = await startDashboard(marina, { port: 0 });
      assert.ok(dash.url.startsWith('http://127.0.0.1'));
      await dash.close();
      dash = null;

      dash2 = await startDashboard(marina, { host: '0.0.0.0', port: 0, token: 'test-token-123' });
      assert.ok(dash2.url.startsWith('http://'), 'tokened non-loopback bind starts: ' + dash2.url);
    } finally {
      try { if (dash) await dash.close(); } catch (_) { /* ignore */ }
      try { if (dash2) await dash2.close(); } catch (_) { /* ignore */ }
      marina.stop();
    }
  } finally {
    if (prevToken != null) process.env.MARINA_DASHBOARD_TOKEN = prevToken;
    if (prevInsecure != null) process.env.MARINA_ALLOW_INSECURE_DASHBOARD = prevInsecure;
    rmDir(dir);
  }
});

test('production: version string is single-sourced from package.json (1.0.0)', () => {
  assert.equal(PKG.version, '1.0.0');
  assert.notEqual(PKG.private, true);
  assert.ok(buildConfigGuide({}).includes(PKG.version), 'guide defaults to package version');
  assert.equal(new HttpMcpClient('x', 'http://127.0.0.1:9/mcp').clientInfo.version, PKG.version);
  // Recent-audit statuses are human-labelled (unknown_tool / confirm_required are not raw codes).
  assert.ok(PAGE.includes('Unknown tool'), 'audit human label: Unknown tool');
  assert.ok(PAGE.includes('Confirmation needed'), 'audit human label: Confirmation needed');
  assert.ok(PAGE.includes('AUDIT_LABELS'), 'audit label map present');
  // Tab regaining focus refreshes projects/status (no stale "active" project).
  assert.ok(PAGE.includes("addEventListener('focus'"), 'focus refresh present');
  assert.ok(PAGE.includes('loadProjects();loadStatus();'), 'focus refresh reloads projects+status');
  // Edit buttons exist for both global and project memories.
  assert.ok(PAGE.includes('memEditBtn'), 'global Edit Memory button present');
  assert.ok(PAGE.includes('pmEditBtn'), 'project Edit button present');
  assert.ok(PAGE.includes('/api/memory/get'), 'edit loads full note via /api/memory/get');
});

test('memory edit API: /api/memory/get returns full note and add-with-id updates it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p62c-'));
  const marina = new Marina(defaultConfig(dir), { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (p, b) => fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const added = await (await post('/api/memory/add', { title: 'Edit Me', content: 'version one', tags: ['t1'] })).json();
    assert.equal(added.ok, true);
    const id = added.note.id;
    const got = await (await fetch(dash.url + '/api/memory/get?id=' + encodeURIComponent(id))).json();
    assert.equal(got.note.content, 'version one');
    const updated = await (await post('/api/memory/add', { id, title: 'Edited', content: 'version two', tags: ['t2'] })).json();
    assert.equal(updated.note.title, 'Edited');
    const got2 = await (await fetch(dash.url + '/api/memory/get?id=' + encodeURIComponent(id))).json();
    assert.equal(got2.note.content, 'version two');
    assert.deepEqual(got2.note.tags, ['t2']);
    const missing = await fetch(dash.url + '/api/memory/get?id=mem_missing');
    assert.equal(missing.status, 404);
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('semantic containers come from real definitions, not method-regex false positives', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p62b-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.js'), [
      'function outer() {',
      '  items.forEach((item) => {',
      '    function innerTarget() { return 2; }',
      '    return innerTarget();',
      '  });',
      '}',
      '',
    ].join('\n'));
    const sem = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const res = parse(await tool(sem, 'search_symbols').handler({ query: 'innerTarget', lsp: false }));
    const sym = res.symbols.find((s) => s.name === 'innerTarget');
    assert.ok(sym, 'innerTarget found');
    assert.equal(sym.container, 'outer', 'container is the enclosing function definition, not the forEach call');
    assert.equal(sym.qualifiedName, 'outer.innerTarget');

    // Regex literals containing // must not swallow the rest of the file as a "comment":
    // a one-line function with regexes gets a one-line range and cannot become a false container.
    fs.writeFileSync(path.join(dir, 'regex.js'), [
      "function normRel(p) { return String(p || '').replace(/\\\\/g, '/').replace(/^\\.\\//, ''); }",
      'function outerFn() {',
      '  function innerFn() { return 1; }',
      '  return innerFn();',
      '}',
      '',
    ].join('\n'));
    const sem2 = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const res2 = parse(await tool(sem2, 'search_symbols').handler({ query: 'innerFn', lsp: false }));
    const inner = res2.symbols.find((s) => s.name === 'innerFn');
    assert.ok(inner, 'innerFn found');
    assert.equal(inner.container, 'outerFn', 'regex line does not become a false container');
    const top = parse(await tool(sem2, 'search_symbols').handler({ query: 'outerFn', lsp: false }));
    const outerSym = top.symbols.find((s) => s.name === 'outerFn');
    assert.equal(outerSym.container, null, 'top-level function has no container');
  } finally { rmDir(dir); }
});
