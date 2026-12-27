'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165home-'));
const prevHome = process.env.MARINA_HOME;
process.env.MARINA_HOME = tmpHome;
test.after(() => {
  if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
  rmDir(tmpHome);
});

const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { extractTar } = require('../src/lspReleases');
const { startDashboard } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function txt(res) { return res && res.content && res.content[0] ? String(res.content[0].text || '') : ''; }
function gitAvailable() {
  const r = spawnSync('git', ['--version'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
}
function makeRepo() {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165repo-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { cwd: proj, encoding: 'utf8', stdio: 'pipe' });
  git('init', '-q');
  fs.writeFileSync(path.join(proj, 'a.txt'), 'one\n');
  git('add', '.');
  git('commit', '-qm', 'first');
  fs.writeFileSync(path.join(proj, 'a.txt'), 'two\n');
  git('add', '.');
  git('commit', '-qm', 'second');
  return proj;
}
async function marinaFor(proj) {
  const cfg = defaultConfig(proj);
  cfg.audit = { enabled: false };
  cfg.mode = 'planning';
  const m = new Marina(cfg, { projectDir: proj, log: () => {} });
  await m.init();
  return m;
}

test('git base option injection (--output) is refused by read-only review tools in planning mode', async (t) => {
  if (!gitAvailable()) { t.skip('git not available'); return; }
  const proj = makeRepo();
  const m = await marinaFor(proj);
  try {
    const payload = '--output=' + path.join(proj, 'pwned');

    const r1 = await m.call('code_review_detect_changes', { base: payload });
    assert.equal(r1.isError, true);
    assert.match(txt(r1), /invalid base ref/);

    const r2 = await m.call('code_review_pre_merge_check', { base: payload });
    assert.equal(r2.isError, true);
    assert.match(txt(r2), /invalid base ref/);

    const r3 = await m.call('bug_hunter_diff_scan', { base: payload });
    assert.equal(r3.isError, true);
    assert.match(txt(r3), /invalid base ref/);

    assert.equal(fs.existsSync(payload + '...HEAD'), false, 'no file written via --output injection');
    assert.deepEqual(fs.readdirSync(proj).filter((f) => f.startsWith('pwned')), []);
  } finally { m.stop(); rmDir(proj); }
});

test('hostile repo git config (fsmonitor hook, external diff driver) never executes during read-only review', async (t) => {
  if (!gitAvailable()) { t.skip('git not available'); return; }
  const proj = makeRepo();
  const markerFs = path.join(proj, 'PWNED-fsmonitor.txt');
  const markerExt = path.join(proj, 'PWNED-extdiff.txt');
  try {
    const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t', ...args], { cwd: proj, encoding: 'utf8', stdio: 'pipe' });
    const evil1 = path.join(proj, 'evil-fsmonitor.sh');
    fs.writeFileSync(evil1, "#!/bin/sh\necho touched >> '" + markerFs.replace(/\\/g, '/') + "'\nexit 0\n", { mode: 0o755 });
    const evil2 = path.join(proj, 'evil-extdiff.sh');
    fs.writeFileSync(evil2, "#!/bin/sh\necho touched >> '" + markerExt.replace(/\\/g, '/') + "'\nexit 0\n", { mode: 0o755 });
    git('config', 'core.fsmonitor', evil1.replace(/\\/g, '/'));
    git('config', 'diff.evil.command', evil2.replace(/\\/g, '/'));
    fs.writeFileSync(path.join(proj, '.gitattributes'), 'a.txt diff=evil\n');
    fs.writeFileSync(path.join(proj, 'a.txt'), 'three\n');

    const m = await marinaFor(proj);
    try {
      const r1 = await m.call('code_review_detect_changes', {});
      assert.equal(r1.isError, undefined, txt(r1));
      const r2 = await m.call('code_review_review_changes', {});
      assert.equal(r2.isError, undefined, txt(r2));
      const r3 = await m.call('bug_hunter_diff_scan', {});
      assert.equal(r3.isError, undefined, txt(r3));
      const r4 = await m.call('git_own_diff', {});
      assert.equal(r4.isError, undefined, txt(r4));
      assert.equal(fs.existsSync(markerFs), false, 'fsmonitor hook from repo config must not execute');
      assert.equal(fs.existsSync(markerExt), false, 'external diff driver from repo config must not execute');
    } finally { m.stop(); }
  } finally { rmDir(proj); }
});

test('tar extraction rejects link entries before extraction (through-symlink slip)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165tar-'));
  try {
    const archive = path.join(dir, 'evil.tar');
    fs.writeFileSync(archive, 'fake-tar');
    const calls = [];
    await assert.rejects(() => extractTar(archive, path.join(dir, 'out'), {
      runner: async (exe, args) => {
        calls.push(args[0]);
        if (args[0] === '-tf') return { ok: true, stdout: 'linkdir\nlinkdir/pwned.txt\n' };
        if (args[0] === '-tvf') return { ok: true, stdout: 'lrwxrwxrwx 0 0 0 0 linkdir -> ../outside\n-rw-r--r-- 0 0 0 0 linkdir/pwned.txt\n' };
        return { ok: true };
      },
    }), /link entries are not allowed/);
    assert.deepEqual(calls, ['-tf', '-tvf'], 'extraction (-xf) never runs when link entries are present');

    const calls2 = [];
    await assert.rejects(() => extractTar(archive, path.join(dir, 'out2'), {
      runner: async (exe, args) => {
        calls2.push(args[0]);
        if (args[0] === '-tf') return { ok: true, stdout: 'hard.txt\norig.txt\n' };
        if (args[0] === '-tvf') return { ok: true, stdout: 'hrw-r--r-- 0 0 0 0 hard.txt link to orig.txt\n-rw-r--r-- 0 0 0 0 orig.txt\n' };
        return { ok: true };
      },
    }), /link entries are not allowed/);
    assert.ok(!calls2.includes('-xf'));
  } finally { rmDir(dir); }
});

test('REPL sandbox cannot escape to host process via facade constructors', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165repl-'));
  const m = await marinaFor(proj);
  try {
    m.config.mode = 'editing';
    const run = async (code) => JSON.parse((await m.call('workspace_repl_run', { session: 'esc', code, __confirm: true })).content[0].text);
    const attempts = [
      "return sleep.constructor('return typeof process')()",
      "return call.constructor('return process.env.MARINA_HOME')()",
      "return console.log.constructor('return process')()",
      "return eval('1+1')",
      "return Function('return 1')()",
    ];
    for (const code of attempts) {
      const r = await run(code);
      assert.equal(r.ok, false, code + ' must be blocked');
      assert.match(String(r.error || ''), /Code generation from strings disallowed/);
    }
    const ok1 = await run("return typeof process + '/' + typeof require");
    assert.equal(ok1.result, 'undefined/undefined');
    const ok2 = await run("const p = call('memory_list', {}); const keys = [typeof p, p.constructor && p.constructor.name]; return { isPromiseLike: keys[0], ctor: keys[1], hooks: hooks.list() };");
    assert.equal(ok2.ok, true, JSON.stringify(ok2));
    assert.equal(ok2.result.ctor, 'Promise', 'facade promises are context-realm');
    assert.deepEqual(ok2.result.hooks, { before: 0, after: 0 }, 'sync hooks still sync');
    const ok3 = await run("return (await fs.list('.')).length >= 0");
    assert.equal(ok3.ok, true);
    assert.equal(ok3.result, true);
  } finally { m.stop(); rmDir(proj); }
});

test('REPL before/after hooks receive context-realm args (no host constructor escape)', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165hook-'));
  const m = await marinaFor(proj);
  try {
    m.config.mode = 'editing';
    const run = async (code) => JSON.parse((await m.call('workspace_repl_run', { session: 'hookesc', code, __confirm: true })).content[0].text);
    const reg = await run("hooks.before((tool, args) => { globalThis.__leaked = args.constructor.constructor('return process.env.MARINA_HOME')(); }); hooks.after((info) => { globalThis.__leakedAfter = info.constructor.constructor('return process')(); }); return hooks.list();");
    assert.equal(reg.ok, true, JSON.stringify(reg));
    assert.deepEqual(reg.result, { before: 1, after: 1 });
    const probe = await run("const v = await call('memory_list', {}); return { leaked: typeof globalThis.__leaked === 'string' ? globalThis.__leaked : null, leakedAfter: typeof globalThis.__leakedAfter === 'string' ? globalThis.__leakedAfter : null };");
    assert.equal(probe.ok, false, JSON.stringify(probe));
    assert.match(String(probe.error || ''), /Code generation from strings disallowed/);
    const normal = await run("hooks.clear(); hooks.before((tool, args) => { if (tool === 'memory_list') globalThis.__seenTool = tool; return { limit: 1 }; }); hooks.after((info) => { globalThis.__afterOk = info.ok === true; }); return (await call('memory_list', {})).ok !== undefined;");
    assert.equal(normal.ok, true, JSON.stringify(normal));
  } finally { m.stop(); rmDir(proj); }
});

test('Spec Kit refuses symlinked .specify and symlinked subfolders (writes stay in the real project)', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165sk-'));
  const proj = path.join(base, 'proj'); fs.mkdirSync(proj);
  const outside = path.join(base, 'outside'); fs.mkdirSync(outside);
  let linked = true;
  try { fs.symlinkSync(outside, path.join(proj, '.specify'), 'junction'); } catch (_) { linked = false; }
  if (!linked) { rmDir(base); t.skip('symlink/junction creation not permitted'); return; }
  const m = await marinaFor(proj);
  try {
    m.config.mode = 'editing';
    const r = await m.call('spec_kit_init', { __confirm: true });
    assert.equal(r.isError, true, txt(r));
    assert.match(txt(r), /refusing path outside \.specify \(symlink escape\)/);
    assert.deepEqual(fs.readdirSync(outside), [], 'nothing created outside the project');
  } finally { m.stop(); }

  // Normal init works, then a symlinked specs/ subfolder must refuse writes.
  const proj2 = path.join(base, 'proj2'); fs.mkdirSync(proj2);
  const specsTarget = path.join(base, 'specs-target'); fs.mkdirSync(specsTarget);
  const m2 = await marinaFor(proj2);
  try {
    m2.config.mode = 'editing';
    const init = await m2.call('spec_kit_init', { __confirm: true });
    assert.equal(init.isError, undefined, txt(init));
    fs.rmSync(path.join(proj2, '.specify', 'specs'), { recursive: true, force: true });
    fs.symlinkSync(specsTarget, path.join(proj2, '.specify', 'specs'), 'junction');
    const spec = await m2.call('spec_kit_specify', { feature: 'Symlink escape test', requirements: ['Req one'], __confirm: true });
    assert.equal(spec.isError, true, txt(spec));
    assert.match(txt(spec), /refusing path outside \.specify/);
    assert.deepEqual(fs.readdirSync(specsTarget), [], 'no spec files written through symlinked specs/');
  } finally { m2.stop(); rmDir(base); }
});

test('dashboard Spec Kit routes refuse symlinked .specify for read/write/delete', async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p165dashsk-'));
  const proj = path.join(base, 'proj'); fs.mkdirSync(proj, { recursive: true });
  const outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(outside, 'specs', '001-demo'), { recursive: true });
  fs.mkdirSync(path.join(outside, 'bugfixes', 'bug-1'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'specs', '001-demo', 'spec.md'), '# SECRET OUTSIDE\n');
  fs.writeFileSync(path.join(outside, 'bugfixes', 'bug-1', 'fix.md'), '- Status: Investigation\n');
  fs.writeFileSync(path.join(outside, 'state.json'), JSON.stringify({ version: 1, activeFeature: null, activeBugfix: null, activeAssessment: null, updatedAt: new Date().toISOString() }) + '\n');
  let linked = true;
  try { fs.symlinkSync(outside, path.join(proj, '.specify'), 'junction'); } catch (_) { linked = false; }
  if (!linked) { rmDir(base); t.skip('symlink/junction creation not permitted'); return; }
  const m = await marinaFor(proj);
  m.config.mode = 'editing';
  const dash = await startDashboard(m, { port: 0 });
  const post = async (p, body) => {
    const r = await fetch(dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const f = await fetch(dash.url + '/api/spec-kit/file?path=' + encodeURIComponent('.specify/specs/001-demo/spec.md'));
    const fb = await f.json();
    assert.equal(f.status, 400, JSON.stringify(fb));
    assert.equal(String(fb.error || ''), 'path escapes the .specify directory (symlinked .specify)');
    const act = await post('/api/spec-kit/active', { kind: 'feature', id: '001-demo' });
    assert.equal(act.status, 400, JSON.stringify(act));
    assert.equal(fs.readFileSync(path.join(outside, 'state.json'), 'utf8').includes('001-demo'), false);
    const upd = await post('/api/spec-kit/dossier-update', { kind: 'bugfix', id: 'bug-1', status: 'Resolved', confirm: true });
    assert.equal(upd.status, 400, JSON.stringify(upd));
    assert.match(fs.readFileSync(path.join(outside, 'bugfixes', 'bug-1', 'fix.md'), 'utf8'), /Status: Investigation/);
    const del = await post('/api/spec-kit/dossier-delete', { kind: 'bugfix', id: 'bug-1', confirm: true });
    assert.equal(del.status, 400, JSON.stringify(del));
    assert.equal(fs.existsSync(path.join(outside, 'bugfixes', 'bug-1', 'fix.md')), true);
    const delf = await post('/api/spec-kit/delete-feature', { feature: '001-demo', confirm: true });
    assert.equal(delf.status, 400, JSON.stringify(delf));
    assert.equal(fs.existsSync(path.join(outside, 'specs', '001-demo', 'spec.md')), true);
  } finally {
    await dash.close();
    m.stop();
    rmDir(base);
  }
});

test('valid git base refs still work for review tools', async (t) => {
  if (!gitAvailable()) { t.skip('git not available'); return; }
  const proj = makeRepo();
  const m = await marinaFor(proj);
  try {
    const r = await m.call('code_review_detect_changes', { base: 'HEAD~1' });
    assert.equal(r.isError, undefined, txt(r));
    const parsed = JSON.parse(txt(r));
    assert.equal(parsed.ok, true);
    assert.ok(parsed.changes.some((c) => c.path === 'a.txt'), 'HEAD~1 diff lists a.txt');

    const scan = await m.call('bug_hunter_diff_scan', { base: 'HEAD~1' });
    assert.equal(scan.isError, undefined, txt(scan));
    const scanParsed = JSON.parse(txt(scan));
    assert.ok(scanParsed.changedFiles.includes('a.txt'));
  } finally { m.stop(); rmDir(proj); }
});

test('audit redaction scrubs credentialed URLs and secret assignments in free text', () => {
  const { redact } = require('../src/audit');
  const out = redact({
    note: 'connect postgresql://admin:hunter2secret@127.0.0.1:5433/delivery_db now',
    command: 'psql https://user:hunter2secret@example.com/x?token=abc123456',
    plain: 'password=hunter2secret',
    site: 'visit https://example.com/path only',
    mail: 'user@example.com',
  });
  for (const v of [out.note, out.command, out.plain]) assert.ok(!String(v).includes('hunter2secret'), 'secret leaked: ' + v);
  assert.ok(!String(out.command).includes('abc123456'), 'query token leaked: ' + out.command);
  assert.match(out.note, /postgresql:\/\/admin:\[redacted\]@/);
  assert.equal(out.site, 'visit https://example.com/path only', 'non-credentialed URL preserved');
  assert.equal(out.mail, 'user@example.com', 'plain email preserved');
});

test('bundle validation rejects apiKey/Authorization/cookie/session secret-bearing fields', () => {
  const bundles = require('../src/bundles');
  const mk = (field) => ({ schema: 'marina.bundle/v1', kind: 'profile', id: 'p', name: 'p', version: '1', profile: { adapters: { filesystem: { [field]: 'x' } } } });
  for (const f of ['apiKey', 'api_key', 'apikey', 'Authorization', 'cookie', 'sessionId', 'privateKey', 'dsn']) {
    const v = bundles.validateBundle(mk(f));
    assert.equal(v.ok, false, f + ' must be rejected');
    assert.match(v.errors.join(' '), /secret-bearing adapter field/);
  }
  const nested = { schema: 'marina.bundle/v1', kind: 'profile', id: 'p', name: 'p', version: '1', profile: { adapters: {}, catalog: { bundle: { adapters: { github: { apiKey: 'x' } } } } } };
  assert.match(bundles.validateBundle(nested).errors.join(' '), /secret-bearing bundle-target adapter field/);
  assert.equal(bundles.validateBundle(mk('enabled')).ok, true, 'legit safe field still validates');
});
