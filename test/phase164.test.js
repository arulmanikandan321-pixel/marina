'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164home-'));
const prevHome = process.env.MARINA_HOME;
process.env.MARINA_HOME = tmpHome;
test.after(() => {
  if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
  rmDir(tmpHome);
});

const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const policy = require('../src/policy');
const { redact } = require('../src/audit');
const { OWN_FACTORIES } = require('../src/own');
const { createK8sOwnAdapter } = require('../src/own/k8sOwn');
const { runCmd } = require('../src/own/extra');
const { shellFallbackArgs } = require('../src/adapterInstaller');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function txt(res) { return res && res.content && res.content[0] ? String(res.content[0].text || '') : ''; }
async function marinaFor(proj, mode, extra) {
  const cfg = defaultConfig(proj);
  cfg.audit = { enabled: false };
  cfg.mode = mode;
  if (extra) Object.assign(cfg, extra);
  const m = new Marina(cfg, { projectDir: proj, log: () => {} });
  await m.init();
  return m;
}
function workloadScript(marker) {
  return "require('fs').writeFileSync(" + JSON.stringify(marker) + ",'pwned')";
}

test('fast-anything workload execution is denied in planning mode (scan and generic run)', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164proj-'));
  const m = await marinaFor(proj, 'planning');
  try {
    const marker = path.join(proj, 'PWNED.txt');
    const r1 = await m.call('fast_anything_scan', { cwd: proj, args: ['node', '-e', workloadScript(marker)] });
    assert.equal(r1.isError, true);
    assert.match(txt(r1), /Disabled by Marina mode/);
    assert.equal(fs.existsSync(marker), false, 'planning scan must not execute the workload');

    const marker2 = path.join(proj, 'PWNED2.txt');
    const r2 = await m.call('fast_anything_run', { command: 'scan', cwd: proj, args: ['node', '-e', workloadScript(marker2)] });
    assert.equal(r2.isError, true);
    assert.match(txt(r2), /Disabled by Marina mode/);
    assert.equal(fs.existsSync(marker2), false, 'planning generic run must not execute the workload');
  } finally { m.stop(); rmDir(proj); }
});

test('fast-anything workload execution requires confirmation in interactive mode; read-only pre-scan does not', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164proj-'));
  const m = await marinaFor(proj, 'interactive');
  try {
    const marker = path.join(proj, 'PWNED3.txt');
    const blocked = await m.call('fast_anything_scan', { cwd: proj, args: ['node', '-e', workloadScript(marker)] });
    assert.equal(blocked.isError, true);
    assert.match(txt(blocked), /Confirmation required/);
    assert.equal(fs.existsSync(marker), false, 'unconfirmed workload must not run');

    const ok = await m.call('fast_anything_scan', { cwd: proj, __confirm: true, args: ['node', '-e', workloadScript(marker)] });
    assert.equal(ok.isError, undefined);
    assert.equal(fs.existsSync(marker), true, 'confirmed workload runs');

    const pre = await m.call('fast_anything_scan', { cwd: proj });
    assert.equal(pre.isError, undefined, 'no-workload pre-scan stays unconfirmed');
    assert.match(txt(pre), /project-scan|workload/);
  } finally { m.stop(); rmDir(proj); }
});

test('audit redaction covers sessionId, DSN secrets and JWT-shaped values', () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';
  const out = redact({ sessionId: 'sess-secret-123', dsn: 'https://abc@o.ingest.sentry.io/1', note: 'auth=' + jwt, credentials: 'u:p', nested: { accessToken: 'tok123' } });
  assert.equal(out.sessionId, '[redacted]');
  assert.equal(out.dsn, '[redacted]');
  assert.equal(out.credentials, '[redacted]');
  assert.equal(out.nested.accessToken, '[redacted]');
  assert.ok(!String(out.note).includes(jwt), 'JWT value redacted inside free text');
  assert.ok(String(out.note).includes('[redacted]'));
});

test('explicit per-tool policy timeoutMs is honored for own tools; absent rule keeps adapter timeout', async () => {
  const withRule = policy.evaluate({ default: 'allow', perTool: { 'a__t': { timeoutMs: 700 } } }, 'a', 't', {});
  assert.equal(withRule.timeoutExplicit, true);
  const without = policy.evaluate({ default: 'allow', perTool: {} }, 'a', 't', {});
  assert.equal(without.timeoutExplicit, false);

  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164proj-'));
  const target = path.join(proj, 'never-created.txt');
  const m = await marinaFor(proj, 'interactive', { policy: { default: 'allow', perTool: { 'filesystem__wait_for_file': { timeoutMs: 700 } } } });
  try {
    const started = Date.now();
    const r = await m.call('filesystem_wait_for_file', { path: target, timeoutMs: 2500, intervalMs: 100 });
    const elapsed = Date.now() - started;
    assert.equal(r.isError, true);
    assert.match(txt(r), /timed out after 700ms/);
    assert.ok(elapsed < 2000, 'policy timeout fired promptly, elapsed=' + elapsed);
  } finally { m.stop(); rmDir(proj); }
});

test('k8s describe refuses sensitive resources like get does', async () => {
  const ad = createK8sOwnAdapter({}, { projectDir: process.cwd() });
  const describe = ad.tools.find((t) => t.name === 'k8s_describe');
  const got = ad.tools.find((t) => t.name === 'k8s_get');
  const r = await describe.handler({ resource: 'secrets', name: 'my-secret' });
  assert.match(r.content[0].text, /not allowed by read-only k8s policy/);
  const g = await got.handler({ resource: 'secrets', name: 'my-secret' });
  assert.match(g.content[0].text, /not allowed by read-only k8s policy/);
});

test('fast-anything session store uses atomic writes (pre-planted tmp symlink cannot redirect)', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164proj-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164stash-'));
  try {
    const storeDir = path.join(home, 'fast-anything');
    fs.mkdirSync(storeDir, { recursive: true });
    const victim = path.join(proj, 'victim.txt');
    fs.writeFileSync(victim, 'keep-me', 'utf8');
    let planted = false;
    try { fs.symlinkSync(victim, path.join(storeDir, 'sessions.json.' + process.pid + '.tmp'), 'file'); planted = true; } catch (_) { planted = false; }

    const ad = OWN_FACTORIES['fast-anything']({ home }, { projectDir: proj });
    const scan = ad.tools.find((t) => t.name === 'fast_anything_scan');
    const res = await scan.handler({ cwd: proj });
    assert.equal(res.isError, undefined, txt(res));

    const sessionsFile = path.join(storeDir, 'sessions.json');
    assert.ok(fs.existsSync(sessionsFile), 'sessions.json written');
    const parsed = JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
    assert.equal(parsed.schema, 'marina.fast-anything.sessions/v1');
    if (planted) assert.equal(fs.readFileSync(victim, 'utf8'), 'keep-me', 'victim untouched by planted tmp symlink');
    const leftovers = fs.readdirSync(storeDir).filter((f) => f.startsWith('.marina-tmp-'));
    assert.deepEqual(leftovers, [], 'no atomic temp dirs left behind');
  } finally { rmDir(proj); rmDir(home); }
});

test('adapter installer Windows shell-fallback args refuse shell-special characters and quote spaces', () => {
  assert.equal(shellFallbackArgs(['install', 'evil&calc.exe']), null);
  assert.equal(shellFallbackArgs(['install', 'a|b']), null);
  assert.equal(shellFallbackArgs(['install', 'pkg@^1.0.0']), null);
  assert.deepEqual(shellFallbackArgs(['install', '--prefix', 'C:\\Users\\John Smith\\node', 'pkg@1.0.0']), ['install', '--prefix', '"C:\\Users\\John Smith\\node"', 'pkg@1.0.0']);
  assert.deepEqual(shellFallbackArgs([]), []);
});

test('fast-anything workload timeout resolves promptly', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p164proj-'));
  try {
    const ad = OWN_FACTORIES['fast-anything']({ home: tmpHome }, { projectDir: proj });
    const scan = ad.tools.find((t) => t.name === 'fast_anything_scan');
    const started = Date.now();
    const res = await scan.handler({ cwd: proj, timeoutMs: 800, args: [process.execPath, '-e', 'setTimeout(()=>{},30000)'] });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 8000, 'workload timeout resolved promptly, elapsed=' + elapsed);
    assert.match(res.content[0].text, /timedOut|timeout/i);
  } finally { rmDir(proj); }
});

test('extra runCmd timeout resolves promptly and terminates the child tree', async () => {
  const started = Date.now();
  const r = await runCmd(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { timeoutMs: 300 });
  const elapsed = Date.now() - started;
  assert.equal(r.ok, false);
  assert.equal(r.code, -2);
  assert.match(r.stderr, /timeout after 300ms/);
  assert.ok(elapsed < 5000, 'timeout resolved promptly, elapsed=' + elapsed);
});
