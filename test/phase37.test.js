'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const audit = require('../src/audit');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('executions audit fallback fills recent history + counts when queue is idle', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p37-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const base = Date.now();
  audit.record({ ts: new Date(base).toISOString(), adapter: 'workspace', tool: 'get_current_config', status: 'ok', durationMs: 3 });
  audit.record({ ts: new Date(base + 1000).toISOString(), adapter: 'marina', tool: 'policy_update', status: 'ok' });
  audit.record({ ts: new Date(base + 2000).toISOString(), adapter: 'filesystem', tool: 'read_file', status: 'error', durationMs: 1 });
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { memory: { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: true },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const ex = await (await fetch(dash.url + '/api/executions')).json();
    assert.deepEqual(ex.queue, []);
    assert.deepEqual(ex.running, []);
    assert.equal(ex.last.fromAudit, true);
    assert.equal(ex.last.tool, 'filesystem_read_file');
    assert.equal(ex.last.status, 'failed');
    assert.equal(ex.recent.length, 2, 'meta event excluded; both real executions listed');
    assert.equal(ex.recent[0].fromAudit, true);
    assert.equal(ex.recent.some((r) => r.tool === 'marina_policy_update'), false);
    assert.equal(ex.counts.recorded, 2);
    assert.equal(ex.counts.fromAudit, 2);
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('Executions Queue UI shows recent executions when idle and keeps last-execution badges', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-executions-recent.js' }));
  for (const needle of ['function execStatusBadge(', 'Queue idle &middot; showing recent executions', 'recent.length', 'd.recent', 'No executions queued.', 'taskLabel']) {
    assert.ok(html.includes(needle) || m[1].includes(needle), 'executions UI missing ' + needle);
  }
});
