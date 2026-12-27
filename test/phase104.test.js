'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const audit = require('../src/audit');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) {} }
function post(base, p, body) { return fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); }

test('App Settings: reset tool usage keeps audit evidence; clear audit removes audit files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p104-'));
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
    // Seed audit entries directly (test data).
    const now = new Date().toISOString();
    audit.record({ ts: now, adapter: 'memory', tool: 'list', status: 'ok', durationMs: 5 });
    audit.record({ ts: new Date(Date.now() + 1).toISOString(), adapter: 'memory', tool: 'save', status: 'ok', durationMs: 7 });
    let usage = await (await fetch(dash.url + '/api/tool-usage')).json();
    assert.ok(usage.total >= 2, 'tool usage aggregated from audit before reset');
    // Reset tool usage: usage becomes 0 but audit entries remain.
    const resetRes = await post(dash.url, '/api/tool-usage/reset', {});
    assert.equal(resetRes.status, 200);
    const resetBody = await resetRes.json();
    assert.equal(resetBody.ok, true);
    assert.equal(resetBody.cleared, true);
    assert.equal(resetBody.usage.total, 0);
    usage = await (await fetch(dash.url + '/api/tool-usage')).json();
    assert.equal(usage.total, 0, 'usage reset cutoff hides old entries');
    const auditBefore = await (await fetch(dash.url + '/api/audit')).json();
    assert.ok(auditBefore.entries.length >= 2, 'audit entries still present after usage reset');
    // New entry after reset is counted.
    await new Promise((r) => setTimeout(r, 5));
    audit.record({ ts: new Date().toISOString(), adapter: 'filesystem', tool: 'list_dir', status: 'ok', durationMs: 3 });
    usage = await (await fetch(dash.url + '/api/tool-usage')).json();
    assert.equal(usage.total, 1, 'new calls count after usage reset');
    // Clear audit files (confirm:true required; unconfirmed calls must not delete evidence).
    const unconfirmed = await post(dash.url, '/api/audit/clear', {});
    assert.equal(unconfirmed.status, 400, 'audit clear without confirm must be refused');
    const stillThere = await (await fetch(dash.url + '/api/audit')).json();
    assert.ok(stillThere.entries.length >= 1, 'audit entries survive unconfirmed clear');
    const clearRes = await post(dash.url, '/api/audit/clear', { confirm: true });
    assert.equal(clearRes.status, 200);
    const clearBody = await clearRes.json();
    assert.equal(clearBody.ok, true);
    assert.ok(clearBody.files >= 1);
    const auditAfter = await (await fetch(dash.url + '/api/audit')).json();
    assert.deepEqual(auditAfter.entries, []);
    const remaining = fs.readdirSync(path.join(home, 'audit')).filter((f) => f.endsWith('.jsonl'));
    assert.equal(remaining.length, 0, 'audit JSONL files removed');
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});

test('App Settings UI exposes reset tool usage and clear audit data buttons wired to endpoints', () => {
  const html = String(PAGE);
  for (const needle of ['id="appResetUsage"', 'Reset tool usage', 'id="appClearAudit"', 'Clear recent audit data', '/api/tool-usage/reset', '/api/audit/clear']) {
    assert.ok(html.includes(needle), 'missing App Settings control: ' + needle);
  }
});
