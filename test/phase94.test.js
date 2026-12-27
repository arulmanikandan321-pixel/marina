'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { OWN_FACTORIES } = require('../src/own');
const { parseRedisUrl, REDIS_SAFE_COMMANDS } = require('../src/own/databases');
const { createRegexMatcher } = require('../src/own/safeFs');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function tool(adapter, name) { const t = adapter.tools.find((x) => x.name === name); assert.ok(t, 'missing tool ' + name); return t; }
function json(res) { return JSON.parse(res.content[0].text); }

test('db-query: read-only SQL guard blocks INTO/nextval/pg_read_file/EXPLAIN ANALYZE; normal reads pass', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94db-'));
  try {
    const ad = OWN_FACTORIES['db-query']({ url: 'postgres://u:p@127.0.0.1:1/db', psql: path.join(dir, 'no-such-psql-xyz.exe') }, { projectDir: dir });
    const q = (sql) => tool(ad, 'db_query').handler({ sql });
    for (const sql of [
      'SELECT * INTO evil FROM users',
      "SELECT nextval('s')",
      "SELECT setval('s', 1)",
      "SELECT pg_read_file('/etc/passwd')",
      "SELECT pg_terminate_backend(123)",
      'EXPLAIN ANALYZE SELECT * FROM t',
      'WITH x AS (DELETE FROM t RETURNING *) SELECT * FROM x',
      "SELECT 'a'; DROP TABLE t",
      'SELECT lo_import(\'/etc/passwd\')',
    ]) {
      const r = await q(sql);
      assert.equal(r.isError, true, 'should reject: ' + sql);
      assert.match(r.content[0].text, /Only read-only SQL/, sql);
    }
    // Normal read queries pass the guard and fail only at connection time (fake local port).
    for (const sql of ["SELECT 'delete FROM x' AS note", 'SELECT 1', 'WITH a AS (SELECT 1) SELECT * FROM a']) {
      const r = await q(sql);
      assert.equal(r.isError, true, sql);
      assert.ok(!/Only read-only SQL/.test(r.content[0].text), 'should reach psql layer: ' + sql + ' -> ' + r.content[0].text.slice(0, 120));
    }
    const explain = await tool(ad, 'explain_query').handler({ sql: 'SELECT 1' });
    assert.equal(explain.isError, true); // no psql server; guard passed
    assert.ok(!/EXPLAIN ANALYZE is not allowed|Only read-only SQL/.test(explain.content[0].text));
    const explainAnalyse = await tool(ad, 'explain_query').handler({ sql: 'SELECT 1 ANALYSE' });
    assert.equal(explainAnalyse.isError, true);
  } finally { rmDir(dir); }
});

test('sqlite-own: database/sidecar containment and symlink/hardlink refusal', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94sq-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94sqout-'));
  try {
    let DatabaseSync = null;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch (_) { DatabaseSync = null; }
    if (!DatabaseSync) { t.skip('node:sqlite needs Node >= 22.5'); return; }
    const goodDb = path.join(dir, 'app.db');
    const db = new DatabaseSync(goodDb);
    db.exec("CREATE TABLE t(x TEXT); INSERT INTO t VALUES ('inside');");
    db.close();
    const outDb = path.join(outside, 'secret.db');
    const odb = new DatabaseSync(outDb);
    odb.exec("CREATE TABLE s(x TEXT); INSERT INTO s VALUES ('outside-secret');");
    odb.close();

    // Outside / traversal database paths refused (read + write).
    const adRead = OWN_FACTORIES['sqlite-own']({ database: outDb }, { projectDir: dir });
    const r1 = await tool(adRead, 'sqlite_tables').handler({});
    assert.equal(r1.isError, true);
    assert.match(r1.content[0].text, /outside allowed roots/);
    const adRel = OWN_FACTORIES['sqlite-own']({ database: '../' + path.basename(outside) + '/secret.db' }, { projectDir: dir });
    const r2 = await tool(adRel, 'sqlite_query').handler({ sql: 'select * from s' });
    assert.equal(r2.isError, true);
    assert.match(r2.content[0].text, /outside allowed roots/);
    const adWrite = OWN_FACTORIES['sqlite-own']({ database: path.join(outside, 'evil.db'), allowWrite: true }, { projectDir: dir });
    const r3 = await tool(adWrite, 'sqlite_exec').handler({ sql: 'CREATE TABLE e(x)', confirm: true });
    assert.equal(r3.isError, true);
    assert.match(r3.content[0].text, /outside allowed roots/);
    assert.ok(!fs.existsSync(path.join(outside, 'evil.db')), 'no outside DB created');

    // symlink + hardlink database inside root refused.
    let linked = true;
    try { fs.symlinkSync(outDb, path.join(dir, 'link.db'), 'file'); } catch (_) { linked = false; }
    if (linked) {
      const adLink = OWN_FACTORIES['sqlite-own']({ database: 'link.db' }, { projectDir: dir });
      const rl = await tool(adLink, 'sqlite_query').handler({ sql: 'select * from s' });
      assert.equal(rl.isError, true);
      assert.match(rl.content[0].text, /symlink|outside|regular file/);
      assert.ok(!rl.content[0].text.includes('outside-secret'));
    }
    const hard = path.join(dir, 'hard.db');
    let hardLinked = true;
    try { fs.linkSync(outDb, hard); } catch (_) { hardLinked = false; }
    if (hardLinked) {
      const adHard = OWN_FACTORIES['sqlite-own']({ database: 'hard.db' }, { projectDir: dir });
      const rh = await tool(adHard, 'sqlite_query').handler({ sql: 'select * from s' });
      assert.equal(rh.isError, true);
      assert.match(rh.content[0].text, /hardlink|regular file|symlink/);
      assert.ok(!rh.content[0].text.includes('outside-secret'));
    }
    // sidecar symlink refused
    const victim = path.join(outside, 'victim-wal.txt');
    fs.writeFileSync(victim, 'do not touch', 'utf8');
    let sideLinked = true;
    try { fs.symlinkSync(victim, goodDb + '-wal', 'file'); } catch (_) { sideLinked = false; }
    if (sideLinked) {
      const adSide = OWN_FACTORIES['sqlite-own']({ database: goodDb }, { projectDir: dir });
      const rs = await tool(adSide, 'sqlite_tables').handler({});
      assert.equal(rs.isError, true);
      assert.match(rs.content[0].text, /sidecar/);
      assert.equal(fs.readFileSync(victim, 'utf8'), 'do not touch');
    }
    // exec on a non-existing DB path is refused (no file creation)
    const adNew = OWN_FACTORIES['sqlite-own']({ database: 'missing.db', allowWrite: true }, { projectDir: dir });
    const rn = await tool(adNew, 'sqlite_exec').handler({ sql: 'CREATE TABLE x(y)', confirm: true });
    assert.equal(rn.isError, true);
    assert.match(rn.content[0].text, /SQLite database not found/);
    assert.ok(!fs.existsSync(path.join(dir, 'missing.db')));
  } finally { rmDir(dir); rmDir(outside); }
});

test('redis-own: scheme validation, per-call url override ignored by default, timer cleanup', async () => {
  assert.equal(parseRedisUrl('http://127.0.0.1:6379'), null);
  assert.equal(parseRedisUrl('file:///etc/passwd'), null);
  assert.equal(parseRedisUrl('redis://127.0.0.1:6379/2').port, 6379);
  assert.equal(parseRedisUrl('rediss://secure.example:6380').tls, true);
  assert.ok(REDIS_SAFE_COMMANDS.has('GET'));
  let conns = 0;
  const openSocks = new Set();
  const srv = net.createServer((sock) => { conns += 1; openSocks.add(sock); sock.on('close', () => openSocks.delete(sock)); sock.end('+PONG\r\n'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const deadSrv = net.createServer();
  await new Promise((r) => deadSrv.listen(0, '127.0.0.1', r));
  const deadPort = deadSrv.address().port;
  await new Promise((r) => deadSrv.close(r));
  try {
    const attackUrl = 'redis://127.0.0.1:' + srv.address().port;
    const ad = OWN_FACTORIES['redis-own']({ url: 'redis://127.0.0.1:' + deadPort }, { projectDir: os.tmpdir() });
    const r = await tool(ad, 'redis_ping').handler({ url: attackUrl });
    assert.equal(r.isError, true);
    assert.equal(conns, 0, 'per-call url override must be ignored by default');
    const ad2 = OWN_FACTORIES['redis-own']({ url: 'redis://127.0.0.1:' + deadPort, allowUrlOverride: true }, { projectDir: os.tmpdir() });
    const r2 = await tool(ad2, 'redis_ping').handler({ url: attackUrl });
    assert.equal(r2.isError, undefined, r2.content[0].text);
    assert.equal(conns, 1, 'allowUrlOverride permits explicit override');
  } finally {
    for (const s of openSocks) { try { s.destroy(); } catch (_) { /* ignore */ } }
    await new Promise((r) => srv.close(r));
  }
});

test('docker-own: empty allowlist fails closed; .cmd shim rejected; allowed service still validated', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94dk-'));
  try {
    const closed = OWN_FACTORIES['docker-own']({}, { projectDir: dir });
    const r0 = await tool(closed, 'run_command').handler({ command: 'echo hi', service: 'app' });
    assert.equal(r0.isError, true);
    assert.match(r0.content[0].text, /no allowed containers configured/);

    const fakeCmd = path.join(dir, 'docker.cmd');
    fs.writeFileSync(fakeCmd, '@echo off\r\necho HI\r\n', 'utf8');
    const adCmd = OWN_FACTORIES['docker-own']({ allowedContainers: ['app'], docker: fakeCmd }, { projectDir: dir });
    const r1 = await tool(adCmd, 'run_command').handler({ command: 'echo hi', service: 'app' });
    assert.equal(r1.isError, true);
    assert.match(r1.content[0].text, /batch\/cmd docker shims/);

    const adAllowed = OWN_FACTORIES['docker-own']({ service: 'app', docker: path.join(dir, 'no-such-docker.exe') }, { projectDir: dir });
    const r2 = await tool(adAllowed, 'run_command').handler({ command: 'echo hi', service: 'other' });
    assert.equal(r2.isError, true);
    assert.match(r2.content[0].text, /service not allowed/);
  } finally { rmDir(dir); }
});

test('k8s-own: sensitive resources, namespace and selector validation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94k8s-'));
  try {
    const ad = OWN_FACTORIES['k8s-own']({ kubectl: path.join(dir, 'no-such-kubectl.exe') }, { projectDir: dir });
    const sec = await tool(ad, 'k8s_get').handler({ resource: 'secrets' });
    assert.equal(sec.isError, true);
    assert.match(sec.content[0].text, /not allowed by read-only k8s policy/);
    const sa = await tool(ad, 'k8s_get').handler({ resource: 'serviceaccounts' });
    assert.equal(sa.isError, true);
    const ns = await tool(ad, 'k8s_rollout_status').handler({ name: 'web', namespace: '--kubeconfig=/tmp/evil' });
    assert.equal(ns.isError, true);
    assert.match(ns.content[0].text, /invalid namespace/);
    const sel = await tool(ad, 'k8s_get').handler({ resource: 'pods', selector: 'app=x --kubeconfig=/tmp/e' });
    assert.equal(sel.isError, true);
    assert.match(sel.content[0].text, /invalid label selector/);
    const fsel = await tool(ad, 'k8s_events').handler({ fieldSelector: 'x=y --kubeconfig=/tmp/e' });
    assert.equal(fsel.isError, true);
    assert.match(fsel.content[0].text, /invalid fieldSelector/);
  } finally { rmDir(dir); }
});

test('deps-audit: path containment for manifest/scripts/license and lockfile/sbom link guards', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94dep-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94depout-'));
  try {
    fs.writeFileSync(path.join(outside, 'package.json'), JSON.stringify({ name: 'outside', scripts: { postinstall: 'node evil.js' }, dependencies: { lodahs: '*' } }), 'utf8');
    fs.writeFileSync(path.join(outside, 'package-lock.json'), '{"lockfileVersion":3,"packages":{}}', 'utf8');
    const ad = OWN_FACTORIES['deps-audit']({ cwd: root }, { projectDir: root });
    for (const [toolName, args] of [
      ['audit_manifest', { path: '../' + path.basename(outside) }],
      ['audit_manifest', { path: path.join(outside, 'package.json') }],
      ['scan_install_scripts', { path: '../' + path.basename(outside) }],
      ['license_audit', { path: '../' + path.basename(outside) }],
    ]) {
      const r = await tool(ad, toolName).handler(args);
      assert.equal(r.isError, true, toolName + ' ' + JSON.stringify(args));
      assert.match(r.content[0].text, /outside project root/);
    }
    // hardlink lockfile bypass refused
    let linked = true;
    try { fs.linkSync(path.join(outside, 'package-lock.json'), path.join(root, 'package-lock.json')); } catch (_) { linked = false; }
    if (linked) {
      for (const toolName of ['audit_lockfile', 'sbom']) {
        const r = await tool(ad, toolName).handler({});
        assert.equal(r.isError, true, toolName);
        assert.match(r.content[0].text, /hardlinked/);
      }
    }
  } finally { rmDir(root); rmDir(outside); }
});

test('unified_diff hunk header is never -null for pure insertion/deletion', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94df-'));
  try {
    fs.writeFileSync(path.join(dir, 'empty.txt'), '', 'utf8');
    fs.writeFileSync(path.join(dir, 'one.txt'), 'x\n', 'utf8');
    const ad = OWN_FACTORIES.filesystem({ roots: [dir] }, { projectDir: dir });
    const ins = json(await tool(ad, 'unified_diff').handler({ left: path.join(dir, 'empty.txt'), right: path.join(dir, 'one.txt'), context: 0 }));
    assert.ok(ins.diff.includes('@@ -0,0 +1,1 @@'), ins.diff);
    assert.ok(!ins.diff.includes('null'));
    const del = json(await tool(ad, 'unified_diff').handler({ left: path.join(dir, 'one.txt'), right: path.join(dir, 'empty.txt'), context: 0 }));
    assert.ok(del.diff.includes('@@ -1,1 +0,0 @@'), del.diff);
  } finally { rmDir(dir); }
});

test('web: IPv6 unspecified / IPv4-mapped loopback targets are blocked when allowLocal=false', async () => {
  let hits = 0;
  const srv = http.createServer((req, res) => { hits += 1; res.writeHead(200); res.end('LOCAL-SECRET'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const wh = OWN_FACTORIES.web({ allowedDomains: [] }, { projectDir: os.tmpdir() });
    const fetchTool = wh.tools.find((t) => t.name === 'fetch' || t.name === 'web_fetch');
    assert.ok(fetchTool, 'web fetch tool exists: ' + wh.tools.map((t) => t.name).join(','));
    for (const host of ['[::]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[0:0:0:0:0:0:0:1]']) {
      const r = await fetchTool.handler({ url: 'http://' + host + ':' + port + '/' });
      assert.equal(r.isError, true, host + ' should be blocked: ' + r.content[0].text.slice(0, 120));
      assert.match(r.content[0].text, /local\/private address blocked/, host + ': ' + r.content[0].text.slice(0, 160));
    }
    assert.equal(hits, 0, 'no local server request should be made');
  } finally { await new Promise((r) => srv.close(r)); }
});

test('workflow: field validation (status enum, branchId/tags caps) and regex matcher cap', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94wf-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p94wfhome-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const wf = OWN_FACTORIES.workflow({}, { projectDir: dir });
    const plan = json(await tool(wf, 'plan_create').handler({ title: 'p', steps: ['a'], tags: ['x'.repeat(300)] }));
    assert.equal(plan.plan.tags[0].length, 100);
    const badStatus = await tool(wf, 'plan_update_step').handler({ id: plan.plan.id, stepNumber: 1, status: 'evil' });
    assert.equal(badStatus.isError, true);
    assert.match(badStatus.content[0].text, /invalid status/);
    const step = json(await tool(wf, 'think_step').handler({ thought: 't', branchId: 'b'.repeat(500) }));
    assert.equal(step.step.branchId.length, 200);
    assert.throws(() => createRegexMatcher('a'.repeat(2001), '', 100), /too long/);
    assert.throws(() => createRegexMatcher('abc', 'g', 100), /g\/y|stateful/);
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
