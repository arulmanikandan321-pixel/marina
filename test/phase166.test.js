'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const audit = require('../src/audit');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function runCli(args, cwd, home) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd, env: { ...process.env, MARINA_HOME: home }, encoding: 'utf8', timeout: 120000,
  });
}

test('CLI search-tools: ranked AND keyword search over tool names/descriptions, adapter filter, empty query refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166st-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166sthome-'));
  try {
    const r = runCli(['search-tools', 'read', 'file', '--json', '--limit', '5'], dir, home);
    assert.equal(r.status, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.ok, true);
    assert.ok(out.total >= 1, 'at least one match');
    assert.ok(out.results.length >= 1 && out.results.length <= 5, 'limit respected');
    for (const hit of out.results) {
      const hay = (hit.name + ' ' + hit.description).toLowerCase();
      assert.ok(hay.includes('read') && hay.includes('file'), 'every hit matches all query words: ' + hit.name);
    }
    assert.ok(out.results.some((h) => h.name.includes('read_file')) || out.results[0].score >= 4, 'name hits rank first');

    const scoped = runCli(['search-tools', 'read', '--adapter', 'filesystem', '--json', '--limit', '50'], dir, home);
    assert.equal(scoped.status, 0, scoped.stderr);
    const scopedOut = JSON.parse(scoped.stdout);
    assert.ok(scopedOut.results.length >= 1, 'filesystem-scoped search finds tools');
    assert.ok(scopedOut.results.every((h) => h.name.startsWith('filesystem_')), 'adapter filter constrains names');

    const empty = runCli(['search-tools'], dir, home);
    assert.equal(empty.status, 2, 'missing query is a usage error');
  } finally { rmDir(dir); rmDir(home); }
});

test('CLI export: existing opencode/claude configs are backed up to <file>.bak before merge', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166ex-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166exhome-'));
  try {
    const oc = path.join(dir, 'opencode.json');
    const original = JSON.stringify({ keep: 1, mcp: { servers: { other: { type: 'local', command: ['x'] } } } }, null, 2) + '\n';
    fs.writeFileSync(oc, original, 'utf8');
    const r1 = runCli(['export', 'opencode'], dir, home);
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(fs.readFileSync(oc + '.bak', 'utf8'), original, 'opencode.json.bak holds the pre-export contents');
    const merged = JSON.parse(fs.readFileSync(oc, 'utf8'));
    assert.equal(merged.keep, 1);
    assert.ok(merged.mcp.servers.marina, 'marina entry merged after backup');

    const cl = path.join(dir, 'claude_desktop_config.json');
    fs.writeFileSync(cl, '{"keep":true}\n', 'utf8');
    const r2 = runCli(['export', 'claude'], dir, home);
    assert.equal(r2.status, 0, r2.stderr);
    assert.equal(fs.readFileSync(cl + '.bak', 'utf8'), '{"keep":true}\n', 'claude config backed up too');

    // Fresh target (no pre-existing file): no bogus backup, still writes cleanly.
    const fresh = path.join(dir, 'fresh.json');
    const r3 = runCli(['export', 'opencode', '--out', fresh], dir, home);
    assert.equal(r3.status, 0, r3.stderr);
    assert.equal(fs.existsSync(fresh + '.bak'), false, 'no backup invented for a brand-new file');
  } finally { rmDir(dir); rmDir(home); }
});

test('dashboard audit API: status/adapter/tool/q filters narrow entries, total counts matches', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166au-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = { version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} }, audit: { enabled: true } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const now = Date.now();
    audit.record({ ts: new Date(now).toISOString(), adapter: 'memory', tool: 'list', status: 'ok', durationMs: 5 });
    audit.record({ ts: new Date(now + 1).toISOString(), adapter: 'filesystem', tool: 'list_dir', status: 'error', durationMs: 9, args: { note: 'needle-xyz' } });
    audit.record({ ts: new Date(now + 2).toISOString(), adapter: 'filesystem', tool: 'read_file', status: 'ok', durationMs: 3 });

    const all = await (await fetch(dash.url + '/api/audit?limit=100')).json();
    assert.ok(all.entries.length >= 3, 'unfiltered audit still returns entries');
    assert.equal(all.total, all.entries.length, 'unfiltered total matches returned count under limit');

    const byStatus = await (await fetch(dash.url + '/api/audit?status=error')).json();
    assert.ok(byStatus.entries.length >= 1 && byStatus.entries.every((e) => e.status === 'error'), 'status filter keeps only errors');
    assert.equal(byStatus.total, byStatus.entries.length, 'filtered total counts matches');

    const byAdapterTool = await (await fetch(dash.url + '/api/audit?adapter=filesystem&tool=list_dir')).json();
    assert.ok(byAdapterTool.entries.length >= 1, 'adapter+tool filter finds the entry');
    assert.ok(byAdapterTool.entries.every((e) => e.adapter === 'filesystem' && e.tool === 'list_dir'));

    const byQuery = await (await fetch(dash.url + '/api/audit?q=needle-xyz')).json();
    assert.ok(byQuery.entries.some((e) => e.tool === 'list_dir'), 'free-text q searches entry JSON');

    const none = await (await fetch(dash.url + '/api/audit?status=no-such-status')).json();
    assert.equal(none.entries.length, 0);
    assert.equal(none.total, 0);
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('truncateResult: JSON text results stay valid JSON under the output cap', () => {
  const { truncateResult } = require('../src/router');
  const big = { ok: true, total: 289, skills: Array.from({ length: 200 }, (_, i) => ({ id: 'skill-' + i, description: 'd'.repeat(300), path: '/x/' + i })) };
  const text = JSON.stringify(big);
  assert.ok(text.length > 60000, 'fixture exceeds the default cap');
  const out = truncateResult({ content: [{ type: 'text', text }] }, 60000);
  const fitted = out.content[0].text;
  assert.ok(fitted.length <= 60000, 'fitted output within cap: ' + fitted.length);
  const parsed = JSON.parse(fitted); // must not throw (raw slicing corrupted JSON)
  assert.equal(parsed.ok, true);
  assert.equal(parsed.truncated, true);
  assert.ok(parsed.skills.length < 200, 'array pruned to fit');
  assert.equal(parsed.total, 289, 'declared total preserved');
  // Plain (non-JSON) text keeps the legacy slice+marker behavior.
  const plain = truncateResult({ content: [{ type: 'text', text: 'x'.repeat(100) }] }, 50);
  assert.match(plain.content[0].text, /\.\.\.\[truncated by marina\]$/);
});

test('policy argsDeny: whitespace variants of a denied pattern are blocked', () => {
  const policy = require('../src/policy');
  const rule = { default: 'allow', perTool: { 'a__t': { argsDeny: ['rm -rf'] } } };
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm -rf /' }).allowed, false);
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm  -rf /' }).allowed, false, 'double space must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm\t-rf /' }).allowed, false, 'tab must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { nested: { cmd: 'echo rm\n-rf /' } }).allowed, false, 'newline inside nested string must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm -r /' }).allowed, true, 'non-matching command stays allowed');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm -r -f /tmp/x' }).allowed, false, 'split short flags must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm --recursive --force /tmp/x' }).allowed, false, 'long-flag equivalents must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'rm${IFS}-rf /tmp/x' }).allowed, false, '${IFS} separator must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'echo hi && rm -fr /tmp/x' }).allowed, false, 'compound command segment must not bypass');
  assert.equal(policy.evaluate(rule, 'a', 't', { c: 'RM -RF /tmp/x' }).allowed, false, 'case variant must not bypass');
});

test('policy argsDeny: path-prefixed commands (/bin/rm${IFS}-rf) are blocked', () => {
  const policy = require('../src/policy');
  const rule = { default: 'allow', perTool: { 'a__t': { argsDeny: ['rm -rf'] } } };
  assert.equal(policy.evaluate(rule, 'a', 't', { c: '/bin/rm${IFS}-rf /tmp/x' }).allowed, false);
  assert.equal(policy.evaluate(rule, 'a', 't', { c: '/usr/bin/rm -rf /tmp/x' }).allowed, false);
});

test('redactConfigForView: credentialed URLs under innocuous keys (url/database) are redacted', () => {
  const { redactConfigForView } = require('../src/dashboard');
  const view = redactConfigForView({
    adapters: {
      x: {
        url: 'https://user:hunter2secret@example.com/api?x=1',
        database: 'postgres://admin:hunter2secret@db.internal:5432/app',
        list: ['https://user:hunter2secret@example.com/api'],
        name: 'plain-name',
        url2: 'https://example.com/no-creds',
      },
    },
  });
  const x = view.adapters.x;
  assert.equal(x.url, '[redacted]', 'scalar credentialed URL fully redacted (restorable on save)');
  assert.equal(x.database, '[redacted]');
  assert.ok(!String(x.list[0]).includes('hunter2secret'), 'array credential scrubbed: ' + x.list[0]);
  assert.match(String(x.list[0]), /\[redacted\]@/);
  assert.equal(x.name, 'plain-name');
  assert.equal(x.url2, 'https://example.com/no-creds', 'non-credentialed URL preserved');
});

test('planning mode denies http-client outbound mutation tools', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166plan-'));
  const marina = new Marina({
    projectDir: dir, mode: 'planning',
    adapters: { 'http-client': { enabled: true, allowedDomains: ['example.com'] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const r = await marina.call('http_client_http_request', { url: 'https://example.com/', method: 'POST', body: 'x' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /Disabled by Marina mode/);
  } finally { marina.stop(); rmDir(dir); }
});

test('planning mode denies web egress tools (web_fetch) even with allowLocal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166web-'));
  const marina = new Marina({
    projectDir: dir, mode: 'planning',
    adapters: { web: { enabled: true, allowLocal: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const r = await marina.call('web_web_fetch', { url: 'http://127.0.0.1:9/' });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /Disabled by Marina mode/);
  } finally { marina.stop(); rmDir(dir); }
});

test('bundled skills: attribution index lists every skill folder; no Windows absolute paths in bundled text', () => {
  const skillsRoot = path.join(__dirname, '..', 'resources', 'skills');
  const index = fs.readFileSync(path.join(skillsRoot, 'NOTICE.md'), 'utf8');
  const dirs = fs.readdirSync(skillsRoot, { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(path.join(skillsRoot, d.name, 'SKILL.md')));
  assert.ok(dirs.length > 200, 'bundled skills present');
  for (const d of dirs) assert.ok(index.includes('`' + d.name + '`'), 'attribution index missing skill: ' + d.name);
  const winAbs = /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/g;
  const textExt = new Set(['.md', '.js', '.cjs', '.py', '.sh', '.txt', '.json', '.yaml', '.yml']);
  const stack = [skillsRoot];
  let leaks = [];
  while (stack.length) {
    const cur = stack.pop();
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (ent.isFile() && textExt.has(path.extname(ent.name).toLowerCase())) {
        const txt = fs.readFileSync(full, 'utf8');
        if (winAbs.test(txt)) leaks.push(path.relative(skillsRoot, full));
        winAbs.lastIndex = 0;
      }
    }
  }
  assert.deepEqual(leaks, [], 'Windows absolute user paths must not ship in bundled skills: ' + leaks.join(', '));
});

test('atomic write: new files are 0600 on POSIX (existing files keep their mode)', async (t) => {
  if (process.platform === 'win32') { t.skip('POSIX file modes only'); return; }
  const { writeFileAtomicSync } = require('../src/atomicWrite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p166mode-'));
  try {
    const fresh = path.join(dir, 'state.json');
    writeFileAtomicSync(fresh, '{}');
    assert.equal(fs.statSync(fresh).mode & 0o777, 0o600, 'new file must be owner-only');
    fs.chmodSync(fresh, 0o644);
    writeFileAtomicSync(fresh, '{"a":1}');
    assert.equal(fs.statSync(fresh).mode & 0o777, 0o644, 'existing file mode preserved on rewrite');
  } finally { rmDir(dir); }
});

test('distribution stays MIT-clean and generic: no active project config, no GPL skills, no project-specific skills', () => {
  const { execFileSync } = require('node:child_process');
  const root = path.join(__dirname, '..');
  const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
  assert.match(read('LICENSE'), /^MIT License/);
  assert.equal(JSON.parse(read('package.json')).license, 'MIT');
  assert.match(read('.gitignore'), /^marina\.config\.json$/m);
  assert.match(read('.gitignore'), /^\.marina\/$/m);
  let tracked = '';
  try { tracked = execFileSync('git', ['ls-files', 'marina.config.json', '.marina'], { cwd: root, encoding: 'utf8' }).trim(); } catch (_) { /* git absent */ }
  assert.equal(tracked, '', 'active project config/state must never be committed');
  const skillsRoot = path.join(root, 'resources', 'skills');
  const notice = read('resources/skills/NOTICE.md');
  assert.ok(!/GPL|AGPL|SSPL|EUPL|CPAL/i.test(notice), 'no copyleft skills in the bundled library');
  for (const d of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    if (d.isDirectory()) assert.ok(!/^delivery[-_]/i.test(d.name), 'no project-specific skill shipped: ' + d.name);
  }
});

test('provenance docs stay honest: bundled skills documented, no-vendoring claim scoped to MCP servers', () => {
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const notice = read('NOTICE.md');
  assert.ok(notice.includes('Bundled skill content'), 'NOTICE documents resources/skills');
  assert.ok(notice.includes('resources/skills/'), 'NOTICE names the bundled skills path');
  const permissions = read('PERMISSIONS.md');
  assert.ok(!permissions.includes('nothing copied into Marina'), 'PERMISSIONS no longer denies bundled skills exist');
  assert.ok(permissions.includes('resources/skills/'), 'PERMISSIONS skills row describes the bundled library');
  const readme = read('README.md');
  assert.ok(!readme.includes('No third-party code is vendored here'), 'README over-claim removed');
  assert.ok(readme.includes('No third-party MCP server code is vendored'), 'README scopes the claim to MCP servers');
  const pkg = JSON.parse(read('package.json'));
  assert.ok(pkg.files.includes('resources/'), 'npm package includes the bundled skills library');
});
