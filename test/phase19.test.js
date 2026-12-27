'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function withHome(dir) {
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  return () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
}
function makeCfg(dir, auditEnabled) {
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: auditEnabled };
  cfg.adapters = { filesystem: { enabled: true, roots: [dir] }, memory: { enabled: true } };
  return cfg;
}

test('tool usage + executions: audit-backed counts, queue state and last execution after success/failure', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p19a-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'alpha', 'utf8');
  const cfgPath = path.join(dir, 'marina.config.json');
  const cfg = makeCfg(dir, true);
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  const marina = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const base = dash.url;
  const call = async (tool, args = {}) => {
    const r = await fetch(base + '/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool, args }) });
    assert.equal(r.status, 200);
    return (await r.json()).result;
  };
  try {
    const u0 = await (await fetch(base + '/api/tool-usage')).json();
    assert.equal(u0.ok, true);
    assert.equal(u0.source, 'audit');
    assert.equal(u0.total, 0);
    assert.deepEqual(u0.tools, []);
    const e0 = await (await fetch(base + '/api/executions')).json();
    assert.equal(e0.ok, true);
    assert.equal(e0.last, null);
    assert.deepEqual(e0.queue, []);
    assert.deepEqual(e0.running, []);

    const saved = await call('memory_save', { title: 'T', content: 'remember me' });
    assert.ok(!saved.isError);
    const id = JSON.parse(saved.content[0].text).id;
    await call('memory_list', { query: 'remember' });
    await call('memory_list', {});
    await call('memory_get', { id });
    const readOk = await call('filesystem_read_file', { path: path.join(dir, 'a.txt') });
    assert.equal(readOk.content[0].text, 'alpha');
    const readErr = await call('filesystem_read_file', { path: path.join(dir, 'missing.txt') });
    assert.equal(readErr.isError, true);

    const usage = await (await fetch(base + '/api/tool-usage')).json();
    assert.equal(usage.source, 'audit');
    assert.equal(usage.total, 6);
    const by = Object.fromEntries(usage.tools.map((t) => [t.tool, t]));
    assert.equal(by['memory_list'].count, 2);
    assert.equal(by['memory_list'].errors, 0);
    assert.equal(by['memory_save'].count, 1);
    assert.equal(by['memory_get'].count, 1);
    assert.equal(by['filesystem_read_file'].count, 2);
    assert.equal(by['filesystem_read_file'].errors, 1);
    assert.match(by['filesystem_read_file'].lastError || '', /not found|ENOENT/i);
    assert.equal(typeof by['filesystem_read_file'].lastErrorAt, 'string');
    assert.equal(by['memory_list'].lastError, null);
    assert.equal(usage.tools[0].count, 2);
    assert.ok(['filesystem_read_file', 'memory_list'].includes(usage.tools[0].tool), 'sorted by count desc');
    assert.equal(usage.tools[1].count, 2);
    // dashboard meta events must not appear as tool usage
    assert.ok(!usage.tools.some((t) => t.adapter === 'marina' || t.tool.startsWith('marina_')));
    // persisted audit evidence exists under MARINA_HOME
    assert.ok(fs.existsSync(path.join(home, 'audit')));

    const e1 = await (await fetch(base + '/api/executions')).json();
    assert.deepEqual(e1.queue, []);
    assert.deepEqual(e1.running, []);
    assert.equal(e1.counts.queued, 0);
    assert.equal(e1.counts.running, 0);
    assert.equal(e1.counts.recorded, 6);
    assert.equal(e1.recent.length, 6);
    assert.ok(e1.last);
    assert.match(e1.last.id, /^#\d+$/);
    assert.equal(e1.last.tool, 'filesystem_read_file');
    assert.equal(e1.last.status, 'failed');
    assert.match(e1.last.taskLabel, /^Task-\d+: read_file$/);
    assert.equal(typeof e1.last.durationMs, 'number');
    assert.ok(e1.last.durationMs >= 0);
    assert.ok(e1.last.error);

    // Successful call updates Last Execution
    const got = await call('memory_get', { id });
    assert.ok(!got.isError);
    const e2 = await (await fetch(base + '/api/executions')).json();
    assert.equal(e2.last.status, 'succeeded');
    assert.equal(e2.last.tool, 'memory_get');
    assert.equal(e2.last.error, null);
    assert.equal(e2.last.adapter, 'memory');
    assert.equal(e2.counts.recorded, 7);
    assert.deepEqual(e2.queue, []);
  } finally {
    await dash.close(); marina.stop();
  }

  // New instance: tool usage persists through audit; last execution falls back to audit.
  const marina2 = new Marina(cfg, { projectDir: dir, configPath: cfgPath, log: () => {} });
  await marina2.init();
  const dash2 = await startDashboard(marina2, { port: 0 });
  try {
    const u = await (await fetch(dash2.url + '/api/tool-usage')).json();
    assert.equal(u.source, 'audit');
    assert.equal(u.total, 7);
    assert.equal(u.tools.find((t) => t.tool === 'memory_list').count, 2);
    const ex = await (await fetch(dash2.url + '/api/executions')).json();
    assert.deepEqual(ex.queue, []);
    assert.ok(ex.last, 'audit fallback supplies last execution after restart');
    assert.equal(ex.last.fromAudit, true);
    assert.equal(ex.last.tool, 'memory_get');
    assert.equal(ex.last.status, 'succeeded');
    assert.match(ex.last.id, /^#\d+$/);
  } finally {
    await dash2.close(); marina2.stop(); restore(); rmDir(home);
  }
});

test('tool usage + executions: live tracker fallback when audit is disabled', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p19b-'));
  const restore = withHome(home);
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir);
  const cfg = makeCfg(dir, false);
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const base = dash.url;
  try {
    const r = await (await fetch(base + '/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tool: 'memory_list', args: {} }) })).json();
    assert.ok(r && r.result && !r.result.isError);
    const usage = await (await fetch(base + '/api/tool-usage')).json();
    assert.equal(usage.source, 'live');
    assert.equal(usage.total, 1);
    assert.equal(usage.tools[0].tool, 'memory_list');
    assert.equal(usage.tools[0].count, 1);
    const ex = await (await fetch(base + '/api/executions')).json();
    assert.deepEqual(ex.queue, []);
    assert.equal(ex.last.status, 'succeeded');
    assert.equal(ex.last.tool, 'memory_list');
    assert.equal(ex.counts.recorded, 1);
    assert.ok(!fs.existsSync(path.join(home, 'audit')), 'audit disabled -> no audit files written');
  } finally {
    await dash.close(); marina.stop(); restore(); rmDir(home);
  }
});

test('dashboard page exposes Tool Usage / Executions Queue / Last Execution sections + loaders', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline script present');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p19.js' }));
  for (const needle of ['Tool Usage', 'Executions Queue', 'Last Execution', 'No tool calls yet.', 'No executions queued.', 'No executions yet.', 'id="toolUsage"', 'id="execQueue"', 'id="lastExec"']) {
    assert.ok(html.includes(needle), 'page missing ' + needle);
  }
  for (const needle of ['loadToolUsage', 'loadExecutions', "'/api/tool-usage'", "'/api/executions'"]) {
    assert.ok(m[1].includes(needle), 'page script missing ' + needle);
  }
});
