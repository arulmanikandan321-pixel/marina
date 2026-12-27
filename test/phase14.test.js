'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { Marina } = require('../src/router');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('file-tools + context-stats complete parity tools', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p14a-'));
  fs.writeFileSync(path.join(dir, 'a.js'), 'const a = 1;\nconst b = 2;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'b.js'), 'x\ny\n', 'utf8');
  const marina = new Marina({ projectDir: dir, adapters: { 'file-tools': { enabled: true, roots: [dir] }, 'context-stats': { enabled: true, roots: [dir] } }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    const size = JSON.parse((await marina.call('file_tools_get_file_size', { path: path.join(dir, 'a.js') })).content[0].text);
    assert.equal(size.bytes, 26);
    assert.equal(size.lines, 2);
    const large = (await marina.call('file_tools_find_large_files', { limit: 1 })).content[0].text;
    assert.match(large, /a\.js/);
    const cf = (await marina.call('context_stats_count_files', {})).content[0].text;
    assert.match(cf, /total files: 2/);
    assert.match(cf, /\.js/);
    const cl = (await marina.call('context_stats_count_lines', {})).content[0].text;
    assert.match(cl, /total lines:/);
  } finally { marina.stop(); rmDir(dir); }
});

test('dev-tools adapter: all 16 tools + node_check, health, ports, npm test, node test, test-file discovery, runtime versions, package info, workspace packages, env keys, typecheck, package scripts, git status', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p14b-'));
  fs.writeFileSync(path.join(dir, 'good.js'), 'const x = 1;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'bad.js'), 'const = ;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p14', version: '1.0.0', engines: { node: '>=18' }, dependencies: { 'left-pad': '1.3.0' }, scripts: { test: 'node -e "console.log(\'NPMTEST-OK\')"' } }), 'utf8');
  fs.writeFileSync(path.join(dir, 'sample.test.js'), "const test = require('node:test');\nconst assert = require('node:assert');\ntest('sample passes', () => { assert.equal(1, 1); console.log('NODETEST-OK'); });\n", 'utf8');
  fs.mkdirSync(path.join(dir, 'packages', 'app'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'packages', 'app', 'package.json'), JSON.stringify({ name: '@acme/app', version: '0.1.0', scripts: { start: 'node index.js' } }), 'utf8');
  fs.writeFileSync(path.join(dir, '.env.example'), '# comment\nAPI_URL=https://example.invalid\nSECRET_KEY=super-secret-value-should-not-leak\nexport EMPTY_VAR=\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true } }), 'utf8');
  fs.mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc'), process.platform === 'win32' ? '@echo off\r\necho TSC-OK %*\r\n' : '#!/bin/sh\necho TSC-OK "$@"\n', 'utf8');
  if (process.platform !== 'win32') fs.chmodSync(path.join(dir, 'node_modules', '.bin', 'tsc'), 0o755);
  spawnSync('git', ['init', '-q'], { cwd: dir });
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"ok"}'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const marina = new Marina({
    projectDir: dir, mode: 'interactive',
    adapters: { 'dev-tools': { enabled: true, cwd: dir, healthUrl: 'http://127.0.0.1:' + port + '/api/health', ports: [port, 1] } },
    audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const names = marina.listTools().map((t) => t.name);
    for (const n of ['run_backend_health', 'check_ports', 'node_check', 'git_status_short', 'run_npm_test', 'run_node_test', 'list_test_files', 'runtime_versions', 'package_info', 'list_workspace_packages', 'list_env_keys', 'run_tsc', 'list_package_scripts', 'run_package_script', 'run_npm_audit', 'run_semgrep']) {
      assert.ok(names.includes('dev_tools_' + n), 'missing ' + n);
    }
    const health = JSON.parse((await marina.call('dev_tools_run_backend_health', {})).content[0].text);
    assert.equal(health.status, 200);
    assert.equal(health.ok, true);
    assert.match(health.body, /"status":"ok"/);

    const ports = JSON.parse((await marina.call('dev_tools_check_ports', { ports: [port, 1] })).content[0].text);
    assert.equal(ports.results[0].open, true);
    assert.equal(ports.results[1].open, false);

    const nc = JSON.parse((await marina.call('dev_tools_node_check', { files: ['good.js', 'bad.js', '../escape.js'] })).content[0].text);
    assert.equal(nc.ok, false);
    assert.equal(nc.results[0].ok, true);
    assert.equal(nc.results[1].ok, false);
    assert.match(nc.results[2].error, /outside allowed roots/);

    const npmBlocked = await marina.call('dev_tools_run_npm_test', {});
    assert.equal(npmBlocked.isError, true);
    assert.match(npmBlocked.content[0].text, /confirmation/i);
    const npmRes = await marina.call('dev_tools_run_npm_test', { __confirm: true });
    assert.equal(npmRes.isError, undefined);
    assert.match(npmRes.content[0].text, /NPMTEST-OK/);

    const ntBlocked = await marina.call('dev_tools_run_node_test', { files: ['sample.test.js'] });
    assert.equal(ntBlocked.isError, true);
    assert.match(ntBlocked.content[0].text, /confirmation/i);
    const ntRes = await marina.call('dev_tools_run_node_test', { files: ['sample.test.js'], __confirm: true });
    assert.equal(ntRes.isError, undefined);
    assert.match(ntRes.content[0].text, /NODETEST-OK|sample passes/);
    const ntOutside = await marina.call('dev_tools_run_node_test', { files: ['../escape.test.js'], __confirm: true });
    assert.equal(ntOutside.isError, true);
    assert.match(ntOutside.content[0].text, /outside allowed roots/);
    const ntNamed = await marina.call('dev_tools_run_node_test', { files: ['sample.test.js'], pattern: 'sample passes', __confirm: true });
    assert.equal(ntNamed.isError, undefined);
    assert.match(ntNamed.content[0].text, /sample passes/);
    const ntMissing = await marina.call('dev_tools_run_node_test', { files: ['missing.test.js'], __confirm: true });
    assert.equal(ntMissing.isError, true);
    assert.match(ntMissing.content[0].text, /test file not found/);

    const listedTests = JSON.parse((await marina.call('dev_tools_list_test_files', {})).content[0].text);
    assert.equal(listedTests.ok, true);
    assert.equal(listedTests.count, 1);
    assert.deepEqual(listedTests.files, ['sample.test.js']);
    const listedPattern = JSON.parse((await marina.call('dev_tools_list_test_files', { pattern: 'SAMPLE' })).content[0].text);
    assert.equal(listedPattern.count, 1);
    const listedNone = JSON.parse((await marina.call('dev_tools_list_test_files', { pattern: 'no-such-test' })).content[0].text);
    assert.equal(listedNone.count, 0);
    assert.deepEqual(listedNone.files, []);
    const versions = JSON.parse((await marina.call('dev_tools_runtime_versions', { tools: ['node', 'git'] })).content[0].text);
    assert.equal(versions.ok, true);
    assert.equal(versions.versions.node.ok, true);
    assert.equal(versions.versions.node.version, process.version);
    assert.equal(versions.versions.git.ok, true);
    assert.match(versions.versions.git.version, /git version/);
    const badVersionTool = await marina.call('dev_tools_runtime_versions', { tools: ['nope'] });
    assert.equal(badVersionTool.isError, true);
    assert.match(badVersionTool.content[0].text, /unknown tool/);
    const pkgInfo = JSON.parse((await marina.call('dev_tools_package_info', {})).content[0].text);
    assert.equal(pkgInfo.ok, true);
    assert.equal(pkgInfo.name, 'p14');
    assert.equal(pkgInfo.version, '1.0.0');
    assert.equal(pkgInfo.scriptsCount, 1);
    assert.equal(pkgInfo.dependencies['left-pad'], '1.3.0');
    assert.equal(pkgInfo.engines.node, '>=18');
    const pkgOutside = await marina.call('dev_tools_package_info', { path: '../escape.json' });
    assert.equal(pkgOutside.isError, true);
    assert.match(pkgOutside.content[0].text, /outside allowed roots/);
    const wsPkgs = JSON.parse((await marina.call('dev_tools_list_workspace_packages', {})).content[0].text);
    assert.equal(wsPkgs.ok, true);
    assert.equal(wsPkgs.total, 2);
    assert.equal(wsPkgs.count, 2);
    assert.equal(wsPkgs.packages[0].path, '.');
    assert.equal(wsPkgs.packages[0].name, 'p14');
    assert.equal(wsPkgs.packages[1].path, 'packages/app');
    assert.equal(wsPkgs.packages[1].name, '@acme/app');
    assert.equal(wsPkgs.packages[1].scriptsCount, 1);
    const envKeys = JSON.parse((await marina.call('dev_tools_list_env_keys', {})).content[0].text);
    assert.equal(envKeys.ok, true);
    assert.equal(envKeys.count, 3);
    assert.ok(envKeys.keys.some((k) => k.name === 'SECRET_KEY' && k.hasValue === true));
    assert.ok(envKeys.keys.some((k) => k.name === 'EMPTY_VAR' && k.hasValue === false));
    assert.doesNotMatch(JSON.stringify(envKeys), /super-secret-value-should-not-leak/);
    const tscBlocked = await marina.call('dev_tools_run_tsc', {});
    assert.equal(tscBlocked.isError, true);
    assert.match(tscBlocked.content[0].text, /Confirmation required/);
    const tscRes = await marina.call('dev_tools_run_tsc', { __confirm: true });
    assert.equal(tscRes.isError, undefined);
    assert.match(tscRes.content[0].text, /TSC-OK/);
    const tscMissing = await marina.call('dev_tools_run_tsc', { config: 'tsconfig.missing.json', __confirm: true });
    assert.equal(tscMissing.isError, true);
    assert.match(tscMissing.content[0].text, /tsconfig not found/);
    const gs = await marina.call('dev_tools_git_status_short', {});
    assert.equal(gs.isError, undefined);
    assert.match(gs.content[0].text, /good\.js/);
  } finally {
    marina.stop();
    await new Promise((r) => srv.close(r));
    rmDir(dir);
  }
});

test('flutter adapter: 10 tools incl. dart_analyze/format/fix/format-check/clean/doctor/devices (stub executables)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p14c-'));
  const isWin = process.platform === 'win32';
  const fakeFlutter = path.join(dir, isWin ? 'fake-flutter.cmd' : 'fake-flutter');
  const fakeDart = path.join(dir, isWin ? 'fake-dart.cmd' : 'fake-dart');
  if (isWin) {
    fs.writeFileSync(fakeFlutter, '@echo off\r\necho FAKE-FLUTTER %*\r\n', 'utf8');
    fs.writeFileSync(fakeDart, '@echo off\r\necho FAKE-DART %*\r\n', 'utf8');
  } else {
    fs.writeFileSync(fakeFlutter, '#!/bin/sh\necho FAKE-FLUTTER "$@"\n', { mode: 0o755 });
    fs.writeFileSync(fakeDart, '#!/bin/sh\necho FAKE-DART "$@"\n', { mode: 0o755 });
  }
  const marina = new Marina({ projectDir: dir, mode: 'editing', adapters: { flutter: { enabled: true, exe: fakeFlutter, dartExe: fakeDart, cwd: dir, allowWrite: true } }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    const names = marina.listTools().map((t) => t.name);
    for (const n of ['analyze', 'test', 'pub_get', 'clean', 'doctor', 'devices', 'dart_analyze', 'dart_format', 'dart_format_check', 'dart_fix']) {
      assert.ok(names.includes('flutter_' + n), 'missing ' + n);
    }
    const clean = await marina.call('flutter_clean', {});
    assert.match(clean.content[0].text, /FAKE-FLUTTER clean/);
    const fmt = await marina.call('flutter_dart_format', { path: 'lib' });
    assert.match(fmt.content[0].text, /FAKE-DART format lib/);
    const fix = await marina.call('flutter_dart_fix', {});
    assert.match(fix.content[0].text, /FAKE-DART fix --apply/);
    const devices = await marina.call('flutter_devices', {});
    assert.match(devices.content[0].text, /FAKE-FLUTTER devices/);
    const fmtCheck = await marina.call('flutter_dart_format_check', { path: 'lib' });
    assert.match(fmtCheck.content[0].text, /FAKE-DART format --output=none --set-exit-if-changed lib/);
  } finally { marina.stop(); rmDir(dir); }
});

test('powershell adapter: 4 tools incl. execution policy + process list', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p14d-'));
  const marina = new Marina({ projectDir: dir, adapters: { powershell: { enabled: true } }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    const names = marina.listTools().map((t) => t.name);
    for (const n of ['run', 'info', 'get_execution_policy', 'list_processes']) assert.ok(names.includes('powershell_' + n), 'missing ' + n);
    const ep = await marina.call('powershell_get_execution_policy', {});
    assert.equal(typeof ep.content[0].text, 'string');
    const ps = await marina.call('powershell_list_processes', { limit: 3 });
    assert.equal(typeof ps.content[0].text, 'string');
    const bad = await marina.call('powershell_list_processes', { name: "x';calc" });
    assert.equal(bad.isError, true);
  } finally { marina.stop(); rmDir(dir); }
});

test('http-client complete suite: batch, assert, login, probe, wait_for, graphql', async () => {
  let flakyCount = 0;
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/assert') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ a: { b: 42 }, ok: true })); }
      if (req.url === '/login' && req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: { accessToken: 'tok-abc-123' } })); }
      if (req.url === '/gql' && req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ data: { hello: 'world', echo: JSON.parse(body || '{}').query } })); }
      if (req.url === '/probe1') { res.writeHead(200); return res.end('p1'); }
      if (req.url === '/flaky') { flakyCount += 1; res.writeHead(flakyCount < 2 ? 503 : 200, { 'content-type': 'text/plain' }); return res.end(flakyCount < 2 ? 'wait' : 'ready-now'); }
      res.writeHead(404, { 'content-type': 'text/plain' }); res.end('nope');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p14e-'));
  const marina = new Marina({ projectDir: dir, adapters: { 'http-client': { enabled: true, allowedDomains: [], allowLocal: true } }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    const names = marina.listTools().map((t) => t.name);
    for (const n of ['request', 'batch', 'assert', 'login', 'probe', 'wait_for', 'graphql']) assert.ok(names.includes('http_client_' + n), 'missing ' + n);

    const batch = JSON.parse((await marina.call('http_client_batch', { requests: [{ url: base + '/assert' }, { url: base + '/probe1' }, { url: base + '/missing' }] })).content[0].text);
    assert.deepEqual(batch.map((r) => r.status), [200, 200, 404]);

    const asrt = JSON.parse((await marina.call('http_client_assert', { url: base + '/assert', expectedStatus: 200, contains: '"ok":true', jsonPath: 'a.b', equals: 42, maxTimeMs: 2000 })).content[0].text);
    assert.equal(asrt.ok, true);
    assert.equal(asrt.checks.length, 4);
    const asrtFail = JSON.parse((await marina.call('http_client_assert', { url: base + '/assert', expectedStatus: 500, jsonPath: 'a.b', equals: 7 })).content[0].text);
    assert.equal(asrtFail.ok, false);

    const login = JSON.parse((await marina.call('http_client_login', { url: base + '/login', body: '{"user":"x"}' })).content[0].text);
    assert.equal(login.ok, true);
    assert.equal(login.token, 'tok-abc-123');
    assert.equal(login.header.Authorization, 'Bearer tok-abc-123');
    assert.equal(login.tokenField, 'data.accessToken');

    const probe = JSON.parse((await marina.call('http_client_probe', { baseUrl: base, paths: ['/probe1', '/missing'] })).content[0].text);
    assert.equal(probe.total, 2);
    assert.equal(probe.reachable, 1);
    assert.deepEqual(probe.results.map((r) => r.status), [200, 404]);

    const wait = JSON.parse((await marina.call('http_client_wait_for', { url: base + '/flaky', expectStatus: 200, contains: 'ready-now', intervalMs: 100, timeoutMs: 5000 })).content[0].text);
    assert.equal(wait.ok, true);
    assert.ok(wait.attempts >= 2);

    const gql = JSON.parse((await marina.call('http_client_graphql', { endpoint: base + '/gql', query: 'query { hello }' })).content[0].text);
    assert.equal(gql.ok, true);
    assert.equal(gql.data.hello, 'world');

    const blocked = await marina.call('http_client_request', { url: 'file:///etc/passwd' });
    assert.equal(blocked.isError, true);
  } finally {
    marina.stop();
    await new Promise((r) => srv.close(r));
    rmDir(dir);
  }
});

test('code-tools completeness: empty files, dead code, quality, inspect, deps graph, hierarchy, git history, rename/move', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p14f-'));
  fs.writeFileSync(path.join(dir, 'empty.js'), '   \n', 'utf8');
  fs.writeFileSync(path.join(dir, 'dead.js'), 'function deadHelper() {\n  return 1;\n}\nconst x = 1;\nconsole.log(x);\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'types.js'), 'class Base {\n}\nclass Child extends Base {\n}\nmodule.exports = { Base, Child };\n// TODO cleanup\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'index.js'), "import { Base } from './types.js';\nconsole.log(Base);\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'moveMe.js'), 'const z = 1;\n', 'utf8');
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['add', '.'], { cwd: dir });
  spawnSync('git', ['-c', 'user.email=a@b.c', '-c', 'user.name=t', 'commit', '-q', '-m', 'fixture commit'], { cwd: dir });

  const marina = new Marina({ projectDir: dir, mode: 'editing', adapters: { 'code-tools': { enabled: true, roots: [dir] } }, audit: { enabled: false } }, { log: () => {} });
  try {
    await marina.init();
    const names = marina.listTools().map((t) => t.name);
    for (const n of ['find_empty_files', 'find_dead_code', 'quality_checks', 'inspect_file', 'deps_graph', 'type_hierarchy', 'git_history', 'rename_symbol_preview', 'rename_symbol', 'move_file']) assert.ok(names.includes('code_tools_' + n), 'missing ' + n);

    const empty = (await marina.call('code_tools_find_empty_files', {})).content[0].text;
    assert.match(empty, /empty\.js/);

    const dead = (await marina.call('code_tools_find_dead_code', {})).content[0].text;
    assert.match(dead, /dead\.js:1: dead code candidate deadHelper/);

    const q = JSON.parse((await marina.call('code_tools_quality_checks', {})).content[0].text);
    assert.equal(q.emptyFiles, 1);
    assert.ok(q.todos >= 1);
    assert.ok(q.filesScanned >= 5);

    const insp = JSON.parse((await marina.call('code_tools_inspect_file', { path: path.join(dir, 'types.js') })).content[0].text);
    assert.deepEqual(insp.classes.map((c) => c.name), ['Base', 'Child']);
    assert.ok(insp.todos.length === 1);
    assert.equal(insp.lines, 6);
    const inspIdx = JSON.parse((await marina.call('code_tools_inspect_file', { path: path.join(dir, 'index.js') })).content[0].text);
    assert.ok(inspIdx.imports.some((i) => i.spec === './types.js'));

    const graph = JSON.parse((await marina.call('code_tools_deps_graph', {})).content[0].text);
    assert.ok(graph.nodes.includes('index.js'));
    assert.deepEqual(graph.edges['index.js'], ['types.js']);

    const hier = JSON.parse((await marina.call('code_tools_type_hierarchy', { name: 'Base' })).content[0].text);
    assert.equal(hier.extendedBy[0].child, 'Child');
    const hier2 = JSON.parse((await marina.call('code_tools_type_hierarchy', { name: 'Child' })).content[0].text);
    assert.equal(hier2.extends[0].base, 'Base');

    const gh = await marina.call('code_tools_git_history', { limit: 3 });
    assert.match(gh.content[0].text, /fixture commit/);

    const prev = JSON.parse((await marina.call('code_tools_rename_symbol_preview', { oldName: 'Base', newName: 'Parent' })).content[0].text);
    assert.ok(prev.total >= 3);
    assert.ok(prev.occurrences.some((o) => o.startsWith('types.js:')));
    assert.equal(fs.readFileSync(path.join(dir, 'types.js'), 'utf8').includes('class Base'), true, 'preview must not write');

    // Writes denied without allowWrite
    const denyRename = await marina.call('code_tools_rename_symbol', { oldName: 'Base', newName: 'Parent', dryRun: false });
    assert.equal(denyRename.isError, true);
    assert.match(denyRename.content[0].text, /allowWrite/);
    const denyMove = await marina.call('code_tools_move_file', { from: 'moveMe.js', to: 'moved/new.js' });
    assert.equal(denyMove.isError, true);

    // Allowed with allowWrite:true (separate Marina instance)
    const marinaW = new Marina({ projectDir: dir, mode: 'editing', adapters: { 'code-tools': { enabled: true, roots: [dir], allowWrite: true } }, audit: { enabled: false } }, { log: () => {} });
    try {
      await marinaW.init();
      const dry = JSON.parse((await marinaW.call('code_tools_rename_symbol', { oldName: 'Base', newName: 'Parent' })).content[0].text);
      assert.equal(dry.dryRun, true);
      assert.equal(fs.readFileSync(path.join(dir, 'types.js'), 'utf8').includes('class Base'), true);
      const ren = JSON.parse((await marinaW.call('code_tools_rename_symbol', { oldName: 'Base', newName: 'Parent', dryRun: false })).content[0].text);
      assert.equal(ren.dryRun, false);
      assert.ok(ren.replacements >= 3);
      assert.match(fs.readFileSync(path.join(dir, 'types.js'), 'utf8'), /class Parent/);
      const mv = await marinaW.call('code_tools_move_file', { from: 'moveMe.js', to: 'moved/new.js' });
      assert.match(mv.content[0].text, /moved moveMe\.js -> moved\/new\.js/);
      assert.ok(fs.existsSync(path.join(dir, 'moved', 'new.js')));
      assert.ok(!fs.existsSync(path.join(dir, 'moveMe.js')));
    } finally { marinaW.stop(); }
  } finally { marina.stop(); rmDir(dir); }
});
