'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { isReadOnlySql, wildcardToRegex } = require('../src/own/extra');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore Windows lock */ }
}

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p3-'));
  fs.writeFileSync(path.join(dir, 'app.js'), "import x from 'y';\nconst foo = (a) => {\n  return a + x;\n};\nfunction bar() { return 42; }\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'lib.dart'), "import 'package:flutter/material.dart';\nclass Widget {}\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'line1\nline2\nline3\n', 'utf8');
  return dir;
}

test('own adapters: context-stats, file-tools, code-tools work on a temp project', async () => {
  const dir = fixture();
  const marina = new Marina({
    projectDir: dir,
    adapters: {
      'context-stats': { enabled: true, roots: [dir] },
      'file-tools': { enabled: true, roots: [dir] },
      'code-tools': { enabled: true, roots: [dir] },
    },
    audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    for (const id of ['context-stats', 'file-tools', 'code-tools']) {
      assert.equal(marina.status().find((a) => a.id === id).status, 'ready', id);
    }
    const stats = await marina.call('context_stats_repo_stats', {});
    const s = JSON.parse(stats.content[0].text);
    assert.equal(s.files, 3);
    assert.ok(s.byExtension['.js'].files === 1);
    const imports = await marina.call('context_stats_extract_imports', {});
    assert.match(imports.content[0].text, /app\.js:1: import x from 'y'/);
    assert.match(imports.content[0].text, /lib\.dart:1: import 'package:flutter/);

    const hash = await marina.call('file_tools_hash', { path: path.join(dir, 'notes.txt'), algorithm: 'sha256' });
    const expected = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'notes.txt'))).digest('hex');
    assert.match(hash.content[0].text, new RegExp(expected));
    const tail = await marina.call('file_tools_tail_file', { path: path.join(dir, 'notes.txt'), lines: 2 });
    assert.equal(tail.content[0].text, 'line2\nline3');
    const found = await marina.call('file_tools_find_files', { pattern: '*.js' });
    assert.match(found.content[0].text, /app\.js/);
    const lc = await marina.call('file_tools_line_count', { path: path.join(dir, 'notes.txt') });
    assert.equal(lc.content[0].text, '3');

    const sym = await marina.call('code_tools_find_symbol', { name: 'foo' });
    assert.match(sym.content[0].text, /app\.js:/);
    const sym2 = await marina.call('code_tools_find_symbol', { name: 'bar' });
    assert.match(sym2.content[0].text, /function bar/);
    const outline = await marina.call('code_tools_file_outline', { path: path.join(dir, 'app.js') });
    assert.match(outline.content[0].text, /foo/);
    assert.match(outline.content[0].text, /bar/);
    const re = await marina.call('code_tools_search_regex', { pattern: 'return 42' });
    assert.match(re.content[0].text, /app\.js:5/);

    // Path escape still blocked for the extra adapters.
    const outside = path.resolve(dir, '..', 'nope.txt');
    const blocked = await marina.call('file_tools_line_count', { path: outside });
    assert.equal(blocked.isError, true);
  } finally {
    marina.stop();
    rmDir(dir);
  }
});

test('db-query guard: read-only statements only unless allowWrite', async () => {
  assert.equal(isReadOnlySql('SELECT * FROM "Order" WHERE id = 1'), true);
  assert.equal(isReadOnlySql('with x as (select 1) select * from x'), true);
  assert.equal(isReadOnlySql('EXPLAIN SELECT 1'), true);
  assert.equal(isReadOnlySql('INSERT INTO t VALUES (1)'), false);
  assert.equal(isReadOnlySql('SELECT 1; DROP TABLE t'), false);
  assert.equal(isReadOnlySql('UPDATE t SET a=1'), false);
  assert.equal(isReadOnlySql('-- comment\nSELECT 1'), true);
  assert.equal(isReadOnlySql('  '), false);
  const dir = fixture();
  const marina = new Marina({ projectDir: dir, adapters: { 'db-query': { enabled: true } }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    const res = await marina.call('db_query_sql', { sql: 'DELETE FROM x' });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /read-only SQL/);
  } finally { marina.stop(); rmDir(dir); }
});

test('wildcardToRegex basics', () => {
  assert.equal(wildcardToRegex('*.js').test('app.js'), true);
  assert.equal(wildcardToRegex('*.js').test('app.ts'), false);
  assert.equal(wildcardToRegex('test-?').test('test-1'), true);
});

test('dashboard: enable/disable adapter toggles runtime and persists to config file', async () => {
  const dir = fixture();
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const base = dash.url;
    const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });

    // Enable an own adapter that was not configured yet.
    const en = await (await post('/api/adapters/file-tools', { enabled: true })).json();
    assert.equal(en.ok, true);
    assert.equal(en.adapter.status, 'ready');
    const disk1 = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(disk1.adapters['file-tools'].enabled, true);

    const tools = await (await fetch(base + '/api/tools')).json();
    assert.ok(tools.tools.some((t) => t.name === 'file_tools_hash'));

    // Disable filesystem → tools disappear + persisted.
    const dis = await (await post('/api/adapters/filesystem', { enabled: false })).json();
    assert.equal(dis.adapter.status, 'disabled');
    const disk2 = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(disk2.adapters.filesystem.enabled, false);
    const tools2 = await (await fetch(base + '/api/tools')).json();
    assert.ok(!tools2.tools.some((t) => t.name.startsWith('filesystem_')));

    // Unknown adapter rejected.
    const bad = await post('/api/adapters/does-not-exist', { enabled: true });
    assert.equal(bad.status, 400);
    // Invalid body rejected.
    const bad2 = await post('/api/adapters/filesystem', { enabled: 'yes' });
    assert.equal(bad2.status, 400);
  } finally {
    await dash.close();
    marina.stop();
    rmDir(dir);
  }
});
