'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { OWN_FACTORIES } = require('../src/own');
const { createRegexMatcher } = require('../src/own/safeFs');
const { Marina } = require('../src/router');
const { startMcpHttp } = require('../src/mcpServer');
const projects = require('../src/projects');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
function parseText(res) { return JSON.parse(res.content[0].text); }
function makeFilesystem(dir, cfg = {}) {
  return OWN_FACTORIES.filesystem({ enabled: true, roots: [dir], ...cfg }, { projectDir: dir });
}

test('filesystem: dangling symlink target refused for write/create/patch/copy/edit', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92a-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92aout-'));
  const victim = path.join(outside, 'dangling-target.txt');
  const link = path.join(dir, 'dangling.txt');
  try {
    fs.writeFileSync(path.join(dir, 'inside.txt'), 'inside-content\n', 'utf8');
    let linked = true;
    try { fs.symlinkSync(victim, link, 'file'); } catch (_) { linked = false; }
    if (!linked) return;
    const fsAdapter = makeFilesystem(dir);
    const w = await tool(fsAdapter, 'write_file').handler({ path: link, content: 'PWN' });
    assert.equal(w.isError, true);
    const c = await tool(fsAdapter, 'create_text_file').handler({ path: link, content: 'PWN2' });
    assert.equal(c.isError, true);
    const p = await tool(fsAdapter, 'apply_patch').handler({ patch: '--- /dev/null\n+++ b/dangling.txt\n@@ -0,0 +1 @@\n+PWN_PATCH\n', dryRun: false });
    assert.equal(p.isError, true);
    const cp = await tool(fsAdapter, 'copy_file').handler({ from: 'inside.txt', to: 'dangling.txt', overwrite: true });
    assert.equal(cp.isError, true);
    const ed = await tool(fsAdapter, 'edit_file').handler({ path: link, oldText: 'x', newText: 'y' });
    assert.equal(ed.isError, true);
    const rd = await tool(fsAdapter, 'read_file').handler({ path: link });
    assert.equal(rd.isError, true);
    assert.ok(!fs.existsSync(victim), 'outside dangling target must not be created');
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, 'dangling symlink untouched');
  } finally { rmDir(dir); rmDir(outside); }
});

test('filesystem/semantic/code-tools: hardlinked files refused for read/write/edit/move (victim untouched)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92b-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92bout-'));
  const victim = path.join(outside, 'victim.txt');
  const hard = path.join(dir, 'hard.txt');
  const jsVictim = path.join(outside, 'victim.js');
  const jsHard = path.join(dir, 'hard.js');
  try {
    fs.writeFileSync(victim, 'ORIGINAL-OUTSIDE\nline2\nline3\n', 'utf8');
    fs.writeFileSync(jsVictim, "function victimFn() {\n  return 'ORIGINAL-JS';\n}\n", 'utf8');
    let linked = true;
    try { fs.linkSync(victim, hard); fs.linkSync(jsVictim, jsHard); } catch (_) { linked = false; }
    if (!linked) return;
    assert.ok(fs.lstatSync(hard).nlink >= 2);
    fs.writeFileSync(path.join(dir, 'inside.txt'), 'inside\n', 'utf8');
    const fsAdapter = makeFilesystem(dir);
    const r = await tool(fsAdapter, 'read_file').handler({ path: hard });
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /hardlinked/);
    assert.ok(!r.content[0].text.includes('ORIGINAL-OUTSIDE'));
    for (const [name, args] of [
      ['write_file', { path: hard, content: 'PWN' }],
      ['edit_file', { path: hard, oldText: 'ORIGINAL', newText: 'PWN' }],
      ['replace_content', { path: hard, oldText: 'ORIGINAL', newText: 'PWN' }],
      ['replace_lines', { path: hard, startLine: 1, endLine: 1, content: 'PWN' }],
      ['delete_lines', { path: hard, startLine: 1, endLine: 1 }],
      ['copy_file', { from: 'inside.txt', to: 'hard.txt', overwrite: true }],
    ]) {
      const res = await tool(fsAdapter, name).handler(args);
      assert.equal(res.isError, true, name + ' should refuse hardlink');
      assert.match(res.content[0].text, /hardlinked/, name + ': ' + res.content[0].text);
    }
    const patchRes = await tool(fsAdapter, 'apply_patch').handler({ patch: '--- a/hard.txt\n+++ b/hard.txt\n@@ -1,3 +1,3 @@\n-ORIGINAL-OUTSIDE\n+REPLACED\n line2\n line3\n', dryRun: false });
    assert.equal(patchRes.isError, true);
    const rif = parseText(await tool(fsAdapter, 'replace_in_files').handler({ oldText: 'ORIGINAL', newText: 'PWN', path: dir }));
    assert.equal(rif.totalReplacements, 0);
    const mv = await tool(fsAdapter, 'move_file').handler({ source: hard, destination: path.join(dir, 'moved.txt') });
    assert.equal(mv.isError, true);
    assert.equal(fs.readFileSync(victim, 'utf8'), 'ORIGINAL-OUTSIDE\nline2\nline3\n');

    // code-tools rename_symbol skips hardlinked source files
    const ct = OWN_FACTORIES['code-tools']({ enabled: true, roots: [dir], allowWrite: true }, { projectDir: dir });
    const ren = parseText(await tool(ct, 'rename_symbol').handler({ oldName: 'victimFn', newName: 'renamedFn', dryRun: false, path: dir }));
    assert.equal(ren.replacements, 0);
    assert.equal(fs.readFileSync(jsVictim, 'utf8').includes('function victimFn'), true);

    // semantic adapter skips hardlinked files in index and writes
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92bhome-'));
    const prevHome = process.env.MARINA_HOME;
    process.env.MARINA_HOME = home;
    const m = new Marina({
      projectDir: dir, mode: 'editing',
      adapters: { semantic: { enabled: true, roots: [dir], allowWrite: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    try {
      await m.init();
      await m.call('semantic_index_project', {});
      const search = await m.call('semantic_search', { query: 'ORIGINAL-JS' });
      assert.equal(search.isError, undefined);
      const results = JSON.parse(search.content[0].text);
      assert.ok(!JSON.stringify(results.results || []).includes('hard.js'), 'hardlinked file not indexed');
      assert.ok(!JSON.stringify(results.results || []).includes('ORIGINAL-JS'), 'hardlinked content not indexed');
      const ed = await m.call('semantic_edit_symbol', { name: 'victimFn', dryRun: false, text: 'function victimFn() { return 0; }' });
      assert.equal(ed.isError, true);
      assert.equal(fs.readFileSync(jsVictim, 'utf8').includes('ORIGINAL-JS'), true);
    } finally {
      m.stop();
      if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
      rmDir(home);
    }
  } finally { rmDir(dir); rmDir(outside); }
});

test('regex search: catastrophic patterns time out via VM; ordinary groups/alternations work', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92c-'));
  try {
    fs.writeFileSync(path.join(dir, 'sample.js'), 'function alpha() {\n  return x + 1;\n}\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'big.js'), "'" + 'a'.repeat(5000) + "!';\n", 'utf8');
    const bad = createRegexMatcher('(a+)+$', '', 200);
    assert.throws(() => bad(['a'.repeat(5000) + '!']), /timed out/);
    assert.deepEqual(createRegexMatcher('(foo|bar)+', '')(['xx foobar yy']), [0]);
    assert.deepEqual(createRegexMatcher('(\\d+\\.)+', '')(['v1.2.3.4 ok']), [0]);
    assert.deepEqual(createRegexMatcher('x(y|z)?', 'i')(['Xy', 'xz', 'x', 'nope']), [0, 1, 2]);

    const fsAdapter = makeFilesystem(dir);
    const t0 = Date.now();
    const res = await tool(fsAdapter, 'search_for_pattern').handler({ pattern: '(a+)+$', path: dir });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /timed out/);
    assert.ok(Date.now() - t0 < 3000, 'catastrophic regex interrupted quickly');
    const ok = await tool(fsAdapter, 'search_for_pattern').handler({ pattern: 'return\\s+x', path: dir });
    assert.equal(ok.isError, undefined);
    assert.match(ok.content[0].text, /sample\.js:2/);
    const ct = OWN_FACTORIES['code-tools']({ enabled: true, roots: [dir] }, { projectDir: dir });
    const t1 = Date.now();
    const ctBad = await tool(ct, 'search_regex').handler({ pattern: '(a+)+$', path: dir });
    assert.equal(ctBad.isError, true);
    assert.match(ctBad.content[0].text, /timed out/);
    assert.ok(Date.now() - t1 < 3000, 'code-tools regex interrupted quickly');
    const ctOk = await tool(ct, 'search_regex').handler({ pattern: 'return\\s+x', path: dir });
    assert.equal(ctOk.isError, undefined);
    assert.match(ctOk.content[0].text, /sample\.js:2/);
  } finally { rmDir(dir); }
});

test('move_file refuses directory/root overwrite and moving a path into itself', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92d-'));
  try {
    fs.writeFileSync(path.join(dir, 'file.txt'), 'x', 'utf8');
    fs.mkdirSync(path.join(dir, 'subdest'));
    const fsAdapter = makeFilesystem(dir);
    const r1 = await tool(fsAdapter, 'move_file').handler({ source: path.join(dir, 'file.txt'), destination: path.join(dir, 'subdest'), overwrite: true });
    assert.equal(r1.isError, true);
    assert.match(r1.content[0].text, /directory/);
    assert.equal(fs.statSync(path.join(dir, 'subdest')).isDirectory(), true);
    assert.equal(fs.existsSync(path.join(dir, 'file.txt')), true);
    const r2 = await tool(fsAdapter, 'move_file').handler({ source: path.join(dir, 'file.txt'), destination: dir, overwrite: true });
    assert.equal(r2.isError, true);
    assert.match(r2.content[0].text, /root|directory/);
    assert.ok(fs.existsSync(path.join(dir, 'file.txt')));
  } finally { rmDir(dir); }
});

test('router: missing mode defaults to interactive gating; re-init stops old runtimes; disable during start stays disabled', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92e-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92ehome-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const m = new Marina({ projectDir: dir, adapters: { filesystem: { enabled: true, roots: [dir] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
    try {
      await m.init();
      assert.deepEqual(m.getActiveModes(), ['interactive']);
      const target = path.join(dir, 'gate.txt');
      const blocked = await m.call('filesystem_write_file', { path: target, content: 'x' });
      assert.equal(blocked.isError, true);
      assert.match(blocked.content[0].text, /Confirmation required/);
      assert.ok(!fs.existsSync(target));
      const ok = await m.call('filesystem_write_file', { path: target, content: 'x', __confirm: true });
      assert.equal(ok.isError, undefined);
      assert.equal(fs.readFileSync(target, 'utf8'), 'x');

      // Sequential re-init stops the previous runtime instead of leaking it.
      const oldRt = m.state.get('filesystem');
      let disposed = 0;
      if (oldRt && oldRt.own) oldRt.own.dispose = () => { disposed += 1; };
      await m.init();
      assert.ok(disposed >= 1, 'old runtime disposed on re-init');
      assert.notStrictEqual(m.state.get('filesystem'), oldRt);
    } finally { m.stop(); }

    const m2 = new Marina({ projectDir: dir, mode: 'editing', adapters: { filesystem: { enabled: true, roots: [dir] } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
    let release = null;
    m2._startAdapter = async (rt) => {
      rt.client = { stop() { /* stopped */ } };
      await new Promise((resolve) => { release = resolve; });
      if (m2._startAborted(rt)) { m2._stopRuntime(rt); throw new Error('adapter start aborted'); }
      rt.tools = [];
      rt.status = 'ready';
    };
    const p = m2.init();
    await new Promise((r) => setTimeout(r, 10));
    await m2.setAdapterEnabled('filesystem', false);
    if (release) release();
    await p;
    const st = m2.status().find((a) => a.id === 'filesystem');
    assert.equal(st.status, 'disabled');
    assert.equal(st.error, null);
    m2.stop();
  } finally {
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir); rmDir(home);
  }
});

test('activateProject waits for in-flight init and starts the new project cleanly', async () => {
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92f-a-'));
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92f-b-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92fhome-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    projects.add(dirB, 'ProjB');
    const m = new Marina({
      projectDir: dirA, mode: 'editing',
      adapters: { filesystem: { enabled: true, roots: [dirA] } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    let started = 0;
    m._startAdapter = async (rt) => {
      started += 1;
      await new Promise((r) => setTimeout(r, 15));
      rt.tools = [];
      rt.status = 'ready';
    };
    try {
      const p = m.init();
      const res = await m.activateProject('ProjB');
      await p;
      assert.equal(res.ok, true);
      assert.equal(path.resolve(res.active), path.resolve(dirB));
      assert.ok(started >= 2, 'old + new project adapters started');
      assert.ok(m.status().some((a) => a.status === 'ready'), 'new project adapters ready');
    } finally { m.stop(); }
  } finally {
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dirA); rmDir(dirB); rmDir(home);
  }
});

test('workspace open_dashboard never returns the dashboard token; interactive confirm still gates it', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92g-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92ghome-'));
  const prevHome = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfgBase = { projectDir: dir, dashboard: { token: 'SECRET-DASH-TOKEN', port: 4310 }, adapters: { workspace: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } };
    const me = new Marina({ ...cfgBase, mode: 'editing' }, { log: () => {} });
    try {
      await me.init();
      const r = parseText(await me.call('workspace_open_dashboard', { open: false }));
      assert.equal(r.url, 'http://127.0.0.1:4310');
      assert.equal(r.tokenRequired, true);
      assert.ok(!JSON.stringify(r).includes('SECRET-DASH-TOKEN'), 'token must not appear in tool result');
    } finally { me.stop(); }
    const mi = new Marina({ ...cfgBase, mode: 'interactive' }, { log: () => {} });
    try {
      await mi.init();
      const blocked = await mi.call('workspace_open_dashboard', { open: false });
      assert.equal(blocked.isError, true);
      assert.match(blocked.content[0].text, /Confirmation required/);
      const okRes = parseText(await mi.call('workspace_open_dashboard', { open: false, __confirm: true }));
      assert.equal(okRes.url, 'http://127.0.0.1:4310');
      assert.ok(!JSON.stringify(okRes).includes('SECRET-DASH-TOKEN'));
    } finally { mi.stop(); }
  } finally {
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir); rmDir(home);
  }
});

test('tool toggle collision: adapter__adapter_foo disables only the matching raw tool, not its colliding neighbor', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p92h-'));
  const m = new Marina({ projectDir: dir, mode: 'editing', adapters: {}, tools: { disabled: ['adapter__adapter_foo'] }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
  try {
    m.state.set('adapter', {
      id: 'adapter', status: 'ready', kind: 'own', manifest: { type: 'own' }, config: {},
      tools: [{ name: 'adapter_foo', description: 'kept raw name' }, { name: 'foo', description: 'plain' }],
    });
    const names = m.listTools().map((t) => t.name);
    assert.deepEqual(names, ['adapter_foo'], 'only the raw foo tool remains exposed as adapter_foo');
    const rt = m.state.get('adapter');
    assert.equal(m._isToolToggleDisabled('adapter_foo', 'adapter__foo', rt), false);
  } finally { rmDir(dir); }
});

test('stdio serve: oversized line continuation bytes are discarded until the next newline', async () => {
  const script = `const {serveStdio}=require(${JSON.stringify(path.join(__dirname, '..', 'src', 'mcpServer'))}); serveStdio({listTools:()=>[],listResources:()=>[],listPrompts:()=>[],readResource:async()=>null,getPrompt:async()=>null,call:async()=>({content:[]})});`;
  const child = spawn(process.execPath, ['-e', script], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('stdio child timeout: ' + JSON.stringify(lines))); }, 10000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => {
      buf += c;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) lines.push(JSON.parse(line));
      }
      if (lines.length >= 2) { clearTimeout(timer); resolve(); }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.stdin.write('y'.repeat(4 * 1024 * 1024 + 100));
    setTimeout(() => {
      child.stdin.write('discard-tail\n' + JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping' }) + '\n');
    }, 80);
  }).finally(() => { try { child.kill(); } catch (_) { /* ignore */ } });
  assert.equal(lines.length, 2, 'continuation bytes must not produce extra errors: ' + JSON.stringify(lines.map((l) => l.error ? l.error.message : l.id)));
  assert.match(lines[0].error.message, /too large/i);
  assert.equal(lines[1].id, 7);
  assert.deepEqual(lines[1].result, {});
});

test('MCP HTTP IPv6 loopback URL is bracketed', async (t) => {
  const stub = { listTools: () => [], listResources: () => [], listPrompts: () => [], readResource: async () => null, getPrompt: async () => null, call: async () => ({ content: [] }) };
  let srv;
  try { srv = await startMcpHttp(stub, { host: '::1', port: 0 }); }
  catch (e) { t.skip('IPv6 loopback unavailable: ' + (e && e.code)); return; }
  try {
    assert.match(srv.url, /^http:\/\/\[::1\]:\d+\/mcp$/);
  } finally { await srv.close(); }
});
