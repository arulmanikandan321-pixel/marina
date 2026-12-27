'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const { Marina, sanitizeToolDescription } = require('../src/router');
const presets = require('../src/presets');
const { createDbQueryAdapter, buildPsqlArgs } = require('../src/own/extra');
const { createDockerOwnAdapter } = require('../src/own/dockerOwn');
const { createFilesystemAdapter } = require('../src/own/filesystem');
const { createHttpAdapter } = require('../src/own/http');
const { createWebAdapter } = require('../src/own/web');
const { createSqliteOwnAdapter } = require('../src/own/databases');
const { checkInstalled } = require('../src/adapterInstaller');
const { redactUrlForLog } = require('../src/popup');
const { HttpMcpClient } = require('../src/httpMcp');
const { createMcpHandler } = require('../src/mcpServer');
const { validateConfig, defaultConfig } = require('../src/config');
const { PAGE } = require('../src/dashboard');
const audit = require('../src/audit');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function handlerOf(ad, name) { return ad.tools.find((t) => t.name === name).handler; }
function parseText(r) { return JSON.parse(r.content[0].text); }

test('planning/read-only modes deny all mutating aliases (own, external and Marina master)', () => {
  const toolNames = require('../src/toolNames');
  const denied = [
    ['filesystem', 'write_file'], ['filesystem', 'edit_file'], ['filesystem', 'move_file'], ['filesystem', 'create_directory'],
    ['filesystem', 'create_text_file'], ['filesystem', 'replace_content'], ['filesystem', 'replace_lines'], ['filesystem', 'insert_at_line'],
    ['filesystem', 'delete_lines'], ['filesystem', 'replace_in_files'],
    ['powershell', 'powershell_run'], ['powershell', 'run_powershell'], ['powershell', 'execute_shell_command'],
    ['memory', 'memory_save'], ['memory', 'memory_delete'], ['memory', 'write_memory'], ['memory', 'edit_memory'], ['memory', 'rename_memory'], ['memory', 'delete_memory'],
    ['semantic', 'edit_symbol'], ['semantic', 'replace_symbol_body'], ['semantic', 'insert_before_symbol'], ['semantic', 'insert_after_symbol'],
    ['semantic', 'safe_delete_symbol'], ['semantic', 'inline_symbol'],
    ['db-query', 'db_query'], ['db-query', 'query'], ['db-query', 'run_prisma_generate'], ['db-query', 'run_prisma_migrate'],
    ['db-query', 'run_prisma_migrate_deploy'], ['db-query', 'run_prisma_migrate_reset'], ['db-query', 'run_prisma_db_push'],
    ['db-query', 'run_prisma_format'], ['db-query', 'run_prisma_introspect'],
    ['git-own', 'git_commit'], ['git-own', 'git_add'], ['git-own', 'git_reset'], ['git-own', 'git_create_branch'], ['git-own', 'git_checkout'],
    ['docker-own', 'run_command'], ['docker', 'run_command'], ['playwright', 'browser_click'], ['playwright', 'browser_navigate'],
    ['browser-own', 'browser_launch'], ['browser-own', 'browser_goto'],
    ['github', 'create_issue'], ['github', 'merge_pull_request'], ['github', 'create_or_update_file'], ['github', 'push_files'],
    ['filesystem-upstream', 'write_file'], ['git', 'git_commit'], ['postgres', 'query'],
    ['opencode-code-tools', 'move_file'], ['opencode-code-tools', 'ast_rewrite'], ['opencode-code-tools', 'batch_edit'],
    ['sqlite-own', 'sqlite_exec'], ['redis-own', 'redis_set'], ['redis-own', 'redis_del'], ['workflow', 'plan_create'], ['workflow', 'plan_update_step'],
    ['marina', 'create_text_file'], ['marina', 'execute_shell_command'], ['marina', 'replace_symbol_body'],
    ['web', 'web_fetch'], ['web', 'web_extract_links'], ['http-client', 'http_request'],
  ];
  for (const [adapter, rawTool] of denied) {
    for (const modeId of ['planning', 'one-shot']) {
      assert.equal(presets.isToolDisabledByMode(modeId, adapter, rawTool), true, modeId + ' should deny legacy ' + adapter + '__' + rawTool);
      const canonAdapter = toolNames.canonicalAdapterId(adapter);
      const canonTool = toolNames.canonicalToolForLegacy(adapter, rawTool);
      assert.equal(presets.isToolDisabledByMode(modeId, canonAdapter, canonTool), true, modeId + ' should deny canonical ' + canonAdapter + '_' + canonTool);
    }
  }
  const allowed = [['filesystem', 'read_file'], ['filesystem', 'search'], ['memory', 'memory_list'], ['git-own', 'git_status'], ['code-memory', 'graph_search']];
  for (const [adapter, rawTool] of allowed) {
    assert.equal(presets.isToolDisabledByMode('planning', adapter, rawTool), false, 'planning should allow ' + adapter + '__' + rawTool);
    const canonTool = toolNames.canonicalToolForLegacy(adapter, rawTool);
    assert.equal(presets.isToolDisabledByMode('planning', toolNames.canonicalAdapterId(adapter), canonTool), false, 'planning should allow canonical ' + adapter + '_' + canonTool);
  }
});

test('db-query psql passes the configured connection with -d and Prisma commands receive DATABASE_URL', async () => {
  const args = buildPsqlArgs('postgres://u:p@127.0.0.1:5433/db');
  assert.ok(args.includes('-d'));
  assert.equal(args[args.indexOf('-d') + 1], 'postgres://u@127.0.0.1:5433/db', 'password stripped from psql argv (supplied via PGPASSWORD)');
  assert.ok(!args.join(' ').includes(':p@'), 'password never appears in argv');
  assert.ok(!args.includes('-c'), 'SQL is supplied on stdin, not argv');
  assert.equal(args[args.indexOf('-f') + 1], '-');
  assert.ok(!args.join(' ').includes('select 1'));
  assert.ok(!args.includes('PGURL'));
  const strippedQuery = buildPsqlArgs('postgres://u@127.0.0.1:5433/db?password=secretpw&sslmode=require');
  assert.ok(!strippedQuery.join(' ').includes('secretpw'), 'query-param password stripped from argv');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41prisma-'));
  try {
    const fake = path.join(dir, 'prisma');
    fs.writeFileSync(fake, "const fs=require('node:fs'); process.stdout.write('ARG:' + process.argv.slice(2).join(',') + '\\n'); fs.writeFileSync(process.env.SEEN_FILE || '', process.env.DATABASE_URL || '');\n");
    const url = 'postgres://user:pass@127.0.0.1:5433/appdb';
    const seen = path.join(dir, 'seen-url.txt');
    const ad = createDbQueryAdapter({ url, prisma: process.execPath, cwd: dir }, { projectDir: dir, env: { DATABASE_URL: url, EXTRA_FLAG: 'yes', SEEN_FILE: seen } });
    const r = await handlerOf(ad, 'run_prisma_generate')({});
    assert.ok(!r.isError, r.content[0].text);
    const out = r.content[0].text;
    assert.match(out, /ARG:generate/);
    assert.equal(fs.readFileSync(seen, 'utf8'), url, 'prisma child must receive DATABASE_URL');
    assert.ok(!out.includes(url) && !out.includes('pass@127'), 'database url/password redacted from tool output: ' + out);

    // Mutating Prisma commands require allowWrite; read-only query output is redacted too.
    const gated = await handlerOf(ad, 'run_prisma_format')({});
    assert.equal(gated.isError, true);
    assert.match(gated.content[0].text, /Prisma write commands are disabled/);

    // db_query read-only guard remains and psql path uses configured command.
    const noUrl = createDbQueryAdapter({}, { projectDir: dir });
    const err = await handlerOf(noUrl, 'list-schemas')({});
    assert.equal(err.isError, true);
    assert.match(err.content[0].text, /No database URL configured/);
    const denied = await handlerOf(ad, 'db_query')({ sql: 'DELETE FROM users' });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /Only read-only SQL is allowed/);
  } finally { rmDir(dir); }
});

test('docker-own honors ALLOWED_CONTAINERS from adapter env context', async () => {
  const ad = createDockerOwnAdapter({}, { projectDir: process.cwd(), env: { ALLOWED_CONTAINERS: 'backend,redis' } });
  const r = await handlerOf(ad, 'run_command')({ command: 'echo hi', service: 'other' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /service not allowed: other/);
  assert.match(r.content[0].text, /allowed: backend, redis/);
});

test('http-client blocks redirects outside allowedDomains and bounds response bytes', async () => {
  const hits = { secret: 0 };
  const server = http.createServer((req, res) => {
    if (req.url === '/redir') { res.writeHead(302, { location: 'http://localhost:' + server.address().port + '/secret' }); return res.end(); }
    if (req.url === '/redir-ok') { res.writeHead(302, { location: 'http://127.0.0.1:' + server.address().port + '/ok' }); return res.end(); }
    if (req.url === '/ok') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('final-ok'); }
    if (req.url === '/secret') { hits.secret += 1; res.writeHead(200); return res.end('SECRET-DATA'); }
    if (req.url === '/big') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('A'.repeat(5000)); }
    res.writeHead(404); res.end('nope');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const ad = createHttpAdapter({ allowedDomains: ['127.0.0.1'], allowLocal: true });
    const blocked = await handlerOf(ad, 'http_request')({ url: 'http://127.0.0.1:' + port + '/redir' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /redirect host not in allowedDomains: localhost/);
    assert.equal(hits.secret, 0, 'blocked redirect target must not be fetched');
    const allowed = parseText(await handlerOf(ad, 'http_request')({ url: 'http://127.0.0.1:' + port + '/redir-ok' }));
    assert.match(allowed.body, /final-ok/);
    const big = parseText(await handlerOf(ad, 'http_request')({ url: 'http://127.0.0.1:' + port + '/big', maxBytes: 1000 }));
    assert.equal(big.truncated, true);
    assert.ok(big.bytes <= 1000);
  } finally { await new Promise((r) => server.close(r)); }
});

test('web adapter blocks cross-host redirects and bounds fetched bytes', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/redir') { res.writeHead(302, { location: 'http://localhost:' + server.address().port + '/secret' }); return res.end(); }
    if (req.url === '/secret') { res.writeHead(200); return res.end('SECRET'); }
    if (req.url === '/big') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<html><body>' + 'B'.repeat(5000) + '</body></html>'); }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html><head><title>OK</title></head><body><h1>Hi</h1></body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const ad = createWebAdapter({ allowedDomains: ['127.0.0.1'], allowLocal: true }, {});
    const blocked = await handlerOf(ad, 'web_fetch')({ url: 'http://127.0.0.1:' + port + '/redir' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /redirect host not in allowedDomains: localhost/);
    const ok = parseText(await handlerOf(ad, 'web_fetch')({ url: 'http://127.0.0.1:' + port + '/ok' }));
    assert.match(ok.content, /Hi/);
    const big = parseText(await handlerOf(ad, 'web_fetch')({ url: 'http://127.0.0.1:' + port + '/big', maxBytes: 1000, maxChars: 2000 }));
    assert.equal(big.truncated, true);
    assert.ok(big.bytes <= 1000);
  } finally { await new Promise((r) => server.close(r)); }
});

test('filesystem root guard blocks symlink/junction escapes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41fs-'));
  try {
    const root = path.join(dir, 'root'); const outside = path.join(dir, 'outside');
    fs.mkdirSync(root); fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP-SECRET');
    const link = path.join(root, 'link');
    try { fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir'); }
    catch (e) { t.skip('symlink/junction unavailable: ' + e.message); return; }
    const ad = createFilesystemAdapter({ roots: [root] }, { projectDir: root });
    const read = await handlerOf(ad, 'read_file')({ path: path.join(link, 'secret.txt') });
    assert.equal(read.isError, true);
    assert.match(read.content[0].text, /path outside allowed roots/);
    assert.ok(!read.content[0].text.includes('TOP-SECRET'));
    const wr = await handlerOf(ad, 'write_file')({ path: path.join(link, 'new.txt'), content: 'x' });
    assert.equal(wr.isError, true);
    assert.ok(!fs.existsSync(path.join(outside, 'new.txt')));
    const normal = await handlerOf(ad, 'read_file')({ path: path.join(root, 'link') });
    assert.ok(normal && typeof normal === 'object');
  } finally { rmDir(dir); }
});

test('audit redaction covers long strings and common token formats', () => {
  const long = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789 ' + 'x'.repeat(450) + ' Bearer supersecrettoken123';
  const r = audit.redact({ path: long, body: 'glpat-abcdefghijklmnopqrstuvwxyz sk_live_abcdefghijklmnop xoxb-1234567890-abcdefghij' });
  assert.ok(!r.path.includes('ghp_abcdefgh'), 'long string token must be redacted before truncation');
  assert.ok(!r.body.includes('glpat-abcdefgh'));
  assert.ok(!r.body.includes('sk_live_abcdefgh'));
  assert.ok(!r.body.includes('xoxb-1234567890'));
  assert.ok(r.path.includes('[redacted]'));
});

test('popup log URL redaction, installer latest version, httpMcp CRLF SSE, MCP capabilities', async () => {
  const red = redactUrlForLog('http://127.0.0.1:4310/?token=supersecret&x=1');
  assert.ok(!red.includes('supersecret'));
  assert.ok(red.includes('redacted') || red.includes('%5Bredacted%5D'));
  assert.ok(redactUrlForLog('http://127.0.0.1:4310/?x=1') === 'http://127.0.0.1:4310/?x=1');

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41inst-'));
  try {
    const pkgDir = path.join(home, 'adapters', 'node', 'node_modules', 'fake-pkg');
    fs.mkdirSync(path.join(pkgDir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'fake-pkg', version: '1.2.3', bin: { 'fake-pkg': 'bin/run.js' } }));
    fs.writeFileSync(path.join(pkgDir, 'bin', 'run.js'), '#!/usr/bin/env node\n');
    assert.equal(checkInstalled({ action: 'npm', pkg: 'fake-pkg', version: 'latest' }, home).installed, true);
    assert.equal(checkInstalled({ action: 'npm', pkg: 'fake-pkg', version: '9.9.9' }, home).installed, false);
    assert.equal(checkInstalled({ action: 'npm', pkg: 'fake-pkg', version: '1.2.3' }, home).installed, true);
  } finally { rmDir(home); }

  // CPG SSE with CRLF framing
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => {
      const msg = JSON.parse(body);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('event: message\r\ndata: ' + JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 't1', description: 'x', inputSchema: { type: 'object' } }] } }) + '\r\n\r\n');
      res.end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const c = new HttpMcpClient('crlf', 'http://127.0.0.1:' + srv.address().port + '/mcp');
    const tools = await c.listTools(3000);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, 't1');
  } finally { await new Promise((r) => srv.close(r)); }

  // Capabilities advertised even when empty
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41mcp-'));
  try {
    const marina = new Marina({ projectDir: dir, adapters: { memory: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { projectDir: dir, log: () => {} });
    await marina.init();
    const h = createMcpHandler(marina);
    const init = await h.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    assert.ok(init.result.capabilities.resources);
    assert.ok(init.result.capabilities.prompts);
    assert.ok(init.result.capabilities.tools);
    marina.stop();
  } finally { rmDir(dir); }
});

test('sqlite-own exec reports changes and query rejects multi-statement SQL', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41sq-'));
  try {
    const dbPath = path.join(dir, 'data.db');
    let DatabaseSync = null;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch (_) { DatabaseSync = null; }
    if (!DatabaseSync) { t.skip('node:sqlite needs Node >= 22.5'); return; }
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items(name) VALUES ('a');");
    db.close();
    const ad = createSqliteOwnAdapter({ database: dbPath, allowWrite: true }, { projectDir: dir });
    const ins = await handlerOf(ad, 'sqlite_exec')({ sql: "INSERT INTO items(name) VALUES ('b'),('c')", confirm: true });
    assert.ok(!ins.isError, ins.content[0].text);
    const parsed = parseText(ins);
    assert.equal(parsed.changes, 2);
    const q = parseText(await handlerOf(ad, 'sqlite_query')({ sql: 'SELECT COUNT(*) AS n FROM items' }));
    assert.equal(q.data[0].n, 3);
    const multi = await handlerOf(ad, 'sqlite_query')({ sql: 'SELECT 1; SELECT 2' });
    assert.equal(multi.isError, true);
    assert.match(multi.content[0].text, /single statement required/);
    const noConfirm = await handlerOf(ad, 'sqlite_exec')({ sql: "DELETE FROM items" });
    assert.equal(noConfirm.isError, true);
  } finally { rmDir(dir); }
});

test('config validation rejects bad adapter fields; doctor skips disabled adapters; mode/context descriptions wired', () => {
  const base = defaultConfig(process.cwd());
  base.adapters = { memory: { enabled: true } };
  assert.equal(validateConfig(base).ok, true);
  for (const bad of [
    { envVars: { A: 1 } }, { envNames: 'A' }, { allowWrite: 'yes' }, { headers: ['x'] }, { url: 42 }, { cwd: [] }, { database: 7 },
  ]) {
    const cfg = JSON.parse(JSON.stringify(base));
    cfg.adapters.memory = { enabled: true, ...bad };
    assert.equal(validateConfig(cfg).ok, false, 'should reject ' + JSON.stringify(bad));
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41doc-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p41home-'));
  try {
    const cfgPath = path.join(dir, 'marina.config.json');
    const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 4310 }, adapters: { memory: { enabled: true }, serena: { enabled: false } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    const BIN = path.join(__dirname, '..', 'bin', 'marina.js');
    const r = spawnSync(process.execPath, [BIN, 'doctor', '--config', cfgPath], { cwd: dir, encoding: 'utf8', env: { ...process.env, MARINA_HOME: home } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /\[skip\] adapter serena — disabled \(skipped\)|\[skip\] adapter serena - disabled \(skipped\)/);
    assert.match(r.stdout, /\[ok\]\s+adapter memory/);

    // Failing enabled adapter makes doctor exit nonzero.
    const badCfgPath = path.join(dir, 'bad.config.json');
    const badCfg = JSON.parse(JSON.stringify(cfg));
    badCfg.adapters.broken = { enabled: true, command: 'definitely-not-a-real-mcp-command-xyz' };
    fs.writeFileSync(badCfgPath, JSON.stringify(badCfg, null, 2));
    const rb = spawnSync(process.execPath, [BIN, 'doctor', '--config', badCfgPath], { cwd: dir, encoding: 'utf8', env: { ...process.env, MARINA_HOME: home } });
    assert.equal(rb.status, 1, rb.stdout + rb.stderr);
    assert.match(rb.stdout, /\[fail\] adapter broken/);
  } finally { rmDir(dir); rmDir(home); }

  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  for (const needle of ['function modeDescription(', 'function contextDescription(', 'function contextInfoText(', 'modeDescription($(\'#modeSel\').value)', 'contextInfoText($(\'#ctxSel\').value']) {
    assert.ok(script.includes(needle), 'dashboard mode/context description wiring missing ' + needle);
  }
  assert.ok(!script.includes("if(cur)$('#modeDesc').textContent=''"));
  // sanity: tool sanitizer still active
  assert.ok(!/serena|jetbrains/i.test(sanitizeToolDescription('Uses Serena and JetBrains tools.')));
});
