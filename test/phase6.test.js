'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboard');
const { Marina } = require('../src/router');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('dashboard page inline script parses and has the core UI handlers', () => {
  const m = String(PAGE).match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline script present');
  // Compile-only (no DOM): catches unescaped newlines/quote breakage that API tests cannot see.
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline.js' }));
  for (const needle of ["/api/status", "/api/tools", "/api/call", "/api/policy", "/api/secrets", "/api/config", "/api/config/secrets", '/api/adapters/', 'data-act="adapter-cfg"']) {
    assert.ok(m[1].includes(needle), 'inline script missing ' + needle);
  }
});

test('dashboard token auth: blocks unauthenticated, accepts header and ?token=, page JS carries token', async () => {
  const { startDashboard } = require('../src/dashboard');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-tok-'));
  fs.writeFileSync(path.join(dir, 'f.txt'), 'token-ok', 'utf8');
  const marina = new Marina({
    projectDir: dir,
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0, token: 's3cret-token' });
  try {
    const base = dash.url;
    assert.equal(dash.token, 's3cret-token');
    // Unauthenticated → 401 (API + page)
    assert.equal((await fetch(base + '/api/status')).status, 401);
    assert.equal((await fetch(base + '/')).status, 401);
    // Wrong token → 401
    assert.equal((await fetch(base + '/api/status', { headers: { 'x-marina-token': 'wrong' } })).status, 401);
    // Correct header → 200
    const st = await fetch(base + '/api/status', { headers: { 'x-marina-token': 's3cret-token' } });
    assert.equal(st.status, 200);
    assert.equal((await st.json()).ok, true);
    // Page via ?token= → 200 and script includes token plumbing
    const pageRes = await fetch(base + '/?token=s3cret-token');
    assert.equal(pageRes.status, 200);
    const pageHtml = await pageRes.text();
    assert.ok(pageHtml.includes("new URLSearchParams(location.search).get('token')"));
    assert.ok(pageHtml.includes("'x-marina-token':TOKEN"));
    // POST call with header → 200
    const call = await fetch(base + '/api/call', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-marina-token': 's3cret-token' },
      body: JSON.stringify({ tool: 'filesystem_read_file', args: { path: path.join(dir, 'f.txt') } }),
    });
    assert.equal(call.status, 200);
    const cj = await call.json();
    assert.equal(cj.result.content[0].text, 'token-ok');
    // POST without token → 401
    const noTok = await fetch(base + '/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    assert.equal(noTok.status, 401);
  } finally {
    await dash.close(); marina.stop(); rmDir(dir);
  }
});

test('policy maxOutputChars truncates tool results with a marker', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-cap-'));
  fs.writeFileSync(path.join(dir, 'big.txt'), 'A'.repeat(5000), 'utf8');
  const marina = new Marina({
    projectDir: dir,
    adapters: { filesystem: { enabled: true, roots: [dir] } },
    policy: { default: 'allow', perTool: { 'filesystem_read_file': { maxOutputChars: 1000 } } },
    audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const res = await marina.call('filesystem_read_file', { path: path.join(dir, 'big.txt') });
    assert.ok(!res.isError);
    const text = res.content[0].text;
    assert.ok(text.includes('[truncated by marina]'), 'truncation marker missing');
    assert.ok(text.length < 1200, 'result not capped: ' + text.length);
  } finally {
    marina.stop(); rmDir(dir);
  }
});
