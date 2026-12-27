'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const audit = require('../src/audit');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('token stats cache: unchanged audit files reuse result; appended entry invalidates', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p70-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p70home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: true };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      audit.record({ ts: new Date().toISOString(), adapter: 'filesystem', tool: 'read_file', status: 'ok', inputChars: 40, outputChars: 80 });
      const first = marina.getTokenStats();
      const second = marina.getTokenStats();
      assert.equal(second, first, 'unchanged audit fingerprint reuses cached aggregation');
      assert.equal(first.source, 'audit');
      assert.ok(first.totalCalls >= 1, 'recorded entry aggregated: ' + JSON.stringify(first).slice(0, 200));

      audit.record({ ts: new Date().toISOString(), adapter: 'filesystem', tool: 'read_file', status: 'ok', inputChars: 40, outputChars: 80 });
      const third = marina.getTokenStats();
      assert.notEqual(third, first, 'appended audit entry changes fingerprint and recomputes');
      const callsOf = (s) => (s.tools || []).reduce((n, t) => n + (Number(t.calls) || 0), 0);
      assert.ok(callsOf(third) > callsOf(first), 'recomputed stats include the new entry');
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
