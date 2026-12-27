'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const audit = require('../src/audit');

test('audit toolUsage counts only status=error as errors (policy confirmations/denials/unknown are not failures)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p36-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const base = Date.now();
    const rec = (i, status, tool) => audit.record({ ts: new Date(base + i * 1000).toISOString(), adapter: 'filesystem', tool: tool || 'write_file', status, durationMs: 1, args: {} });
    rec(0, 'ok');
    rec(1, 'confirm_required');
    rec(2, 'denied_by_policy');
    rec(3, 'unknown_tool');
    rec(4, 'error');
    rec(5, 'error');
    const u = audit.toolUsage();
    assert.equal(u.total, 6);
    assert.equal(u.tools.length, 1);
    assert.equal(u.tools[0].count, 6);
    assert.equal(u.tools[0].errors, 2, 'only the two status=error rows count as errors');
    // Own master adapter (adapter id "marina") real calls must be counted; internal meta events remain excluded.
    audit.record({ ts: new Date(base + 7000).toISOString(), adapter: 'marina', tool: 'policy_update', status: 'ok' });
    audit.record({ ts: new Date(base + 8000).toISOString(), adapter: 'marina', tool: 'marina_eval', status: 'ok', durationMs: 1 });
    const u2 = audit.toolUsage();
    assert.equal(u2.total, 7);
    assert.ok(u2.tools.some((t) => t.tool === 'marina_eval' && t.count === 1));
    assert.ok(!u2.tools.some((t) => t.tool === 'marina_policy_update'));
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    try { fs.rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
  }
});
