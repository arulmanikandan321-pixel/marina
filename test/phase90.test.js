'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { writeFileAtomicSync } = require('../src/atomicWrite');
const rel = require('../src/lspReleases');
const { loadConfig, configPath } = require('../src/config');
const presets = require('../src/presets');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) { prev[k] = process.env[k]; if (vars[k] == null) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (prev[k] == null) delete process.env[k]; else process.env[k] = prev[k]; }
  }
}
function runCli(args, cwd, home) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd, env: { ...process.env, MARINA_HOME: home }, encoding: 'utf8', timeout: 30000,
  });
}

function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.data == null ? '' : entry.data);
    const deflate = !!entry.deflate;
    const body = deflate ? zlib.deflateRawSync(raw) : raw;
    const crc = rel.crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    localParts.push(local, nameBuf, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

test('atomic writer: symlinked temp dir is refused without touching the real directory contents', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90a-'));
  const real = path.join(dir, 'real');
  fs.mkdirSync(real);
  fs.writeFileSync(path.join(real, 'out'), 'SENTINEL', 'utf8');
  const link = path.join(dir, 'attacker-link');
  let linked = true;
  try { fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir'); } catch (_) { linked = false; }
  const orig = fs.mkdtempSync;
  try {
    if (!linked) return;
    fs.mkdtempSync = () => link;
    assert.throws(() => writeFileAtomicSync(path.join(dir, 'state.json'), 'NEW'), /unsafe temp directory/);
    assert.equal(fs.readFileSync(path.join(real, 'out'), 'utf8'), 'SENTINEL', 'real dir contents untouched');
    assert.ok(!fs.existsSync(path.join(dir, 'state.json')));
  } finally {
    fs.mkdtempSync = orig;
    rmDir(dir);
  }
});

test('downloadHttp: timeout cleans up the temp dir and partial file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90b-'));
  const sockets = new Set();
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.write('PARTIAL-DATA');
    // never end: forces the timeout path
  });
  server.on('connection', (s) => sockets.add(s));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const dest = path.join(dir, 'slow.bin');
    await assert.rejects(
      rel.downloadHttp('http://127.0.0.1:' + server.address().port + '/slow', dest, { allowHttp: true, timeoutMs: 1000 }),
      /download timed out/,
    );
    await new Promise((r) => setTimeout(r, 150));
    const leftovers = fs.readdirSync(dir).filter((f) => f.startsWith('.marina-part-'));
    assert.deepEqual(leftovers, [], 'no temp dir leftovers after timeout');
    assert.ok(!fs.existsSync(dest), 'destination not created on timeout');
  } finally {
    for (const s of sockets) { try { s.destroy(); } catch (_) { /* ignore */ } }
    await new Promise((r) => server.close(r));
    rmDir(dir);
  }
});

test('extractZip: inflated entry size is capped (zip-bomb guard) while normal deflated entries extract', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90c-'));
  try {
    const zipPath = path.join(dir, 'bomb.zip');
    const payload = 'A'.repeat(5000);
    fs.writeFileSync(zipPath, makeZip([{ name: 'pkg/data.txt', data: payload, deflate: true }]));
    const outA = path.join(dir, 'outA');
    assert.throws(() => rel.extractZip(zipPath, outA, { maxEntryBytes: 100 }), /exceeds maximum size/);
    const outB = path.join(dir, 'outB');
    const files = rel.extractZip(zipPath, outB);
    assert.equal(files.length, 1);
    assert.equal(fs.readFileSync(path.join(outB, 'pkg', 'data.txt'), 'utf8'), payload);
  } finally { rmDir(dir); }
});

test('installReleasePackage / writeWrapper: unsafe names and missing root rejected', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90d-'));
  const root = path.join(tmp, 'home');
  try {
    for (const id of ['con', 'NUL', 'foo.', 'a..b', '../x', 'a/b']) {
      await assert.rejects(
        rel.installReleasePackage({ id, url: 'https://example.invalid/x.zip', root }),
        /invalid release id|invalid release commandName/,
        'id rejected: ' + id,
      );
    }
    await assert.rejects(
      rel.installReleasePackage({ id: 'good', commandName: 'nul.cmd', url: 'https://example.invalid/x.zip', root }),
      /invalid release commandName/,
    );
    await assert.rejects(
      rel.installReleasePackage({ id: 'good', url: 'https://example.invalid/x.zip' }),
      /requires id, url and root/,
    );
    for (const bad of ['con', 'nul.cmd', 'foo.', 'a/b']) {
      assert.throws(() => rel.writeWrapper(root, bad, '/bin/true', 'linux'), /invalid wrapper command name/);
    }
    const ok = rel.writeWrapper(root, 'c-language', '/bin/true', 'linux');
    assert.ok(fs.existsSync(ok));
  } finally { rmDir(tmp); }
});

test('config: non-object and malformed config JSON produce clean errors', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90e-'));
  try {
    for (const [i, body] of ['null', '[]', '"hello"'].entries()) {
      const f = path.join(dir, 'cfg' + i + '.json');
      fs.writeFileSync(f, body, 'utf8');
      assert.throws(() => loadConfig({ config: f }), /top-level JSON must be an object/);
    }
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '{', 'utf8');
    assert.throws(() => loadConfig({ config: bad }), /Invalid JSON in .*bad\.json:/);
    assert.throws(() => loadConfig({ config: true }), /--config requires a file path/);
    assert.throws(() => configPath({ config: true }), /--config requires a file path/);
  } finally { rmDir(dir); }
});

test('CLI: export opencode merges atomically and refuses non-object JSON; flags require values', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90f-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90fhome-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90fout-'));
  try {
    // Merge into existing opencode.json, preserving other keys/servers.
    const oc = path.join(dir, 'opencode.json');
    fs.writeFileSync(oc, JSON.stringify({ keep: 1, mcp: { servers: { other: { type: 'local', command: ['x'] } } } }, null, 2), 'utf8');
    const r1 = runCli(['export', 'opencode'], dir, home);
    assert.equal(r1.status, 0, r1.stderr);
    const merged = JSON.parse(fs.readFileSync(oc, 'utf8'));
    assert.equal(merged.keep, 1);
    assert.deepEqual(merged.mcp.servers.other, { type: 'local', command: ['x'] });
    assert.equal(merged.mcp.servers.marina.enabled, true);
    assert.ok(Array.isArray(merged.mcp.servers.marina.command));
    assert.ok(merged.mcp.servers.marina.command.some((a) => String(a).endsWith('marina.js')));

    // Symlinked --out target is replaced, outside victim untouched.
    const victim = path.join(outside, 'victim.json');
    fs.writeFileSync(victim, JSON.stringify({ victim: true }), 'utf8');
    const link = path.join(dir, 'link.json');
    let linked = true;
    try { fs.symlinkSync(victim, link, 'file'); } catch (_) { linked = false; }
    if (linked) {
      const r2 = runCli(['export', 'opencode', '--out', link], dir, home);
      assert.equal(r2.status, 0, r2.stderr);
      assert.equal(fs.readFileSync(victim, 'utf8'), JSON.stringify({ victim: true }));
      assert.ok(!fs.lstatSync(link).isSymbolicLink());
      const linkedOut = JSON.parse(fs.readFileSync(link, 'utf8'));
      assert.equal(linkedOut.victim, true);
      assert.ok(linkedOut.mcp.servers.marina);
    }

    // Non-object existing JSON is refused without touching the file.
    for (const [cmd, body] of [['opencode', 'null'], ['claude', '[]']]) {
      const target = path.join(dir, cmd + '-bad.json');
      fs.writeFileSync(target, body, 'utf8');
      const res = runCli(['export', cmd, '--out', target], dir, home);
      assert.equal(res.status, 1, cmd + ' should fail on non-object JSON');
      assert.match(res.stderr, /not a JSON object/);
      assert.equal(fs.readFileSync(target, 'utf8'), body, 'invalid target untouched');
    }

    // Flag without value / bad port / clean error output (no stack trace by default).
    const noOut = runCli(['export', 'opencode', '--out'], dir, home);
    assert.equal(noOut.status, 2);
    assert.match(noOut.stderr, /--out requires a file path/);
    const badPort = runCli(['start', '--port', 'abc'], dir, home);
    assert.equal(badPort.status, 1);
    assert.match(badPort.stderr, /--port must be an integer/);
    assert.ok(!/\n\s+at /.test(badPort.stderr), 'no stack trace for expected user error');
    const noCfg = runCli(['mode', 'use', 'planning', '--config'], dir, home);
    assert.equal(noCfg.status, 1);
    assert.match(noCfg.stderr, /--config requires a (file path|value)/);

    // Invalid JSON config for `mode use` gives a clean error and leaves the file untouched.
    const badCfg = path.join(dir, 'marina.config.json');
    fs.writeFileSync(badCfg, '{', 'utf8');
    const badMode = runCli(['mode', 'use', 'planning'], dir, home);
    assert.equal(badMode.status, 1);
    assert.match(badMode.stderr, /Invalid JSON in .*marina\.config\.json:/);
    assert.equal(fs.readFileSync(badCfg, 'utf8'), '{');
    fs.writeFileSync(badCfg, 'null', 'utf8');
    const nullMode = runCli(['mode', 'use', 'planning'], dir, home);
    assert.equal(nullMode.status, 1);
    assert.match(nullMode.stderr, /top-level JSON must be an object/);
    assert.equal(fs.readFileSync(badCfg, 'utf8'), 'null');
  } finally {
    rmDir(dir); rmDir(home); rmDir(outside);
  }
});

test('presets: interactive confirmations cover git/flutter/test-runner/external write tools', () => {
  for (const [adapter, tool] of [
    ['git-own', 'git_add'], ['git-own', 'git_create_branch'], ['git-own', 'git_checkout'],
    ['git', 'git_commit'], ['git', 'git_checkout'],
    ['flutter', 'dart_format'], ['flutter', 'flutter_clean'], ['flutter', 'flutter_test'],
    ['dev-tools', 'run_npm_test'], ['dev-tools', 'run_semgrep'], ['dev-tools', 'run_npm_audit'],
    ['github', 'fork_repository'], ['github', 'update_issue'],
    ['filesystem-upstream', 'write_file'], ['opencode-code-tools', 'ast_rewrite'],
  ]) {
    assert.equal(presets.modeRequiresConfirm('interactive', adapter, tool), true, adapter + '__' + tool + ' should ask for confirmation');
  }
  assert.equal(presets.modeRequiresConfirm('interactive', 'filesystem', 'read_file'), false);
  assert.equal(presets.modeRequiresConfirm('interactive', 'memory', 'memory_list'), false);
});

test('projects registry: entries with missing names are normalized safely', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90h-'));
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90hp-'));
  try {
    withEnv({ MARINA_HOME: home }, () => {
      const projects = require('../src/projects');
      fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify([
        { path: proj }, { path: path.join(proj, 'missing'), name: 123 }, { nope: true },
      ]), 'utf8');
      const listed = projects.list();
      assert.equal(listed.length, 2);
      const hit = listed.find((p) => p.path === proj);
      assert.ok(hit && typeof hit.name === 'string' && hit.name.length > 0);
      assert.equal(projects.find(hit.name).path, proj);
    });
  } finally { rmDir(home); rmDir(proj); }
});

test('secrets: quoted values with inline comments parse correctly', () => {
  const { parseEnvText } = require('../src/secrets');
  const parsed = parseEnvText([
    'A="quoted value" # tail',
    "B='single # hash' # tail",
    'C="line\\nvalue" # c',
    'D=plain # c',
    'E="" # empty',
  ].join('\n'));
  assert.deepEqual(parsed, { A: 'quoted value', B: 'single # hash', C: 'line\nvalue', D: 'plain', E: '' });
});

test('workflow: symlinked/hardlinked state files are not read (no outside disclosure)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90i-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p90iout-'));
  const { OWN_FACTORIES } = require('../src/own');
  const secretStore = JSON.stringify({
    sessions: { leak: { id: 'leak', steps: [{ thought: 'SECRET_MARKER' }] } },
    plans: { p1: { id: 'p1', title: 'OUTSIDE_PLAN', steps: [] } },
  });
  const secretCps = JSON.stringify({ cp1: { id: 'cp1', label: 'OUTSIDE_CP', note: 'SECRET_CP' } });
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const outsideWf = path.join(outside, 'workflows.json');
    const outsideCp = path.join(outside, 'checkpoints.json');
    fs.writeFileSync(outsideWf, secretStore, 'utf8');
    fs.writeFileSync(outsideCp, secretCps, 'utf8');
    let made = true;
    try { fs.symlinkSync(outsideWf, path.join(home, 'workflows.json'), 'file'); } catch (_) { made = false; }
    if (!made) { fs.linkSync(outsideWf, path.join(home, 'workflows.json')); }
    try { fs.symlinkSync(outsideCp, path.join(home, 'checkpoints.json'), 'file'); } catch (_) { fs.linkSync(outsideCp, path.join(home, 'checkpoints.json')); }
    const wf = OWN_FACTORIES.workflow({}, { projectDir: home });
    const byName = (n) => wf.tools.find((t) => t.name === n);
    const plans = JSON.stringify(await byName('plan_list').handler({}));
    assert.ok(!plans.includes('OUTSIDE_PLAN'), 'plan_list must not read through a link');
    const hist = JSON.stringify(await byName('think_history').handler({}));
    assert.ok(!hist.includes('SECRET_MARKER'), 'think_history must not read through a link');
    const cps = JSON.stringify(await byName('checkpoint_list').handler({}));
    assert.ok(!cps.includes('OUTSIDE_CP') && !cps.includes('SECRET_CP'), 'checkpoint_list must not read through a link');
  } finally {
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(home); rmDir(outside);
  }
});
