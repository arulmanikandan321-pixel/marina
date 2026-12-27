'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

async function setup(auditEnabled, home) {
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { workspace: { enabled: true } },
    policy: { default: 'allow', perTool: {} },
    audit: { enabled: auditEnabled },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  return { dir, marina, dash };
}

test('token stats endpoints: audit aggregation with CHAR_COUNT estimator, clear gating, advanced stats includes tokens', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p35a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let ctx = null;
  try {
    ctx = await setup(true, home);
    const post = async (p, body) => (await fetch(ctx.dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    await post('/api/call', { tool: 'workspace_get_current_config', args: {} });
    await post('/api/call', { tool: 'workspace_get_current_config', args: {} });
    let tok = await (await fetch(ctx.dash.url + '/api/stats/tokens')).json();
    assert.equal(tok.ok, true);
    assert.equal(tok.estimator, 'CHAR_COUNT');
    assert.equal(tok.charsPerToken, 4);
    assert.equal(tok.totalCalls, 2);
    assert.ok(tok.outputTokens > 0);
    assert.equal(tok.totalTokens, tok.inputTokens + tok.outputTokens);
    const row = tok.tools.find((t) => t.tool === 'workspace_get_current_config');
    assert.ok(row && row.calls === 2 && row.outputTokens > 0 && row.totalTokens === row.inputTokens + row.outputTokens);
    const adv = await (await fetch(ctx.dash.url + '/api/stats/advanced')).json();
    assert.equal(adv.tokens.totalCalls, 2);

    const cleared = await post('/api/stats/tokens/clear', {});
    assert.equal(cleared.ok, true);
    assert.equal(cleared.cleared, true);
    assert.equal(cleared.totalCalls, 0);
    assert.deepEqual(cleared.tools, []);
    tok = await (await fetch(ctx.dash.url + '/api/stats/tokens')).json();
    assert.equal(tok.totalCalls, 0, 'cleared stats hide earlier audit rows');
    assert.ok(tok.since, 'clear sets a since boundary');

    // Audit evidence is not deleted by Clear Stats.
    const audit = await (await fetch(ctx.dash.url + '/api/audit?limit=10')).json();
    assert.ok(audit.entries.length >= 2);

    await new Promise((r) => setTimeout(r, 5));
    await post('/api/call', { tool: 'workspace_get_current_config', args: {} });
    tok = await (await fetch(ctx.dash.url + '/api/stats/tokens')).json();
    assert.equal(tok.totalCalls, 1, 'calls after clear are counted');
  } finally {
    if (ctx) { await ctx.dash.close(); ctx.marina.stop(); }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('token stats live fallback works when audit is disabled; clear resets live counters', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p35b-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  let ctx = null;
  try {
    ctx = await setup(false, home);
    const post = async (p, body) => (await fetch(ctx.dash.url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
    await post('/api/call', { tool: 'workspace_get_current_config', args: {} });
    let tok = await (await fetch(ctx.dash.url + '/api/stats/tokens')).json();
    assert.equal(tok.source, 'live');
    assert.equal(tok.totalCalls, 1);
    assert.ok(tok.totalTokens > 0);
    const cleared = await post('/api/stats/tokens/clear', {});
    assert.equal(cleared.totalCalls, 0);
    tok = await (await fetch(ctx.dash.url + '/api/stats/tokens')).json();
    assert.equal(tok.totalCalls, 0);
    assert.deepEqual(tok.tools, []);
  } finally {
    if (ctx) { await ctx.dash.close(); ctx.marina.stop(); }
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('Advanced Stats UI: chart renderer, refresh/clear controls, estimator label and stats modal width', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-stats-charts.js' }));
  for (const needle of [
    'STATS_COLORS', 'function drawStatsPie(', 'function drawStatsBars(', 'function buildStatsHtml(',
    'function bindStatsView(', 'async function openAdvancedStats(',
    'Token count estimator: ', 'CHAR_COUNT', 'Refresh Stats', 'Clear Stats',
    "'+prefix+'advRefreshBtn\"", "'+prefix+'advClearBtn\"", "'+prefix+'advPieCalls\"", "'+prefix+'advPieInput\"", "'+prefix+'advPieOutput\"",
    "'+prefix+'advBarChart\"", 'Input vs Output Tokens', 'Tool Calls', 'Input Tokens', 'Output Tokens', 'Total Tokens',
    '/api/stats/tokens', '/api/stats/tokens/clear', '/api/stats/advanced', 'stats-modal',
    'Marina runtime details', 'copyAdvBtn',
  ]) assert.ok(html.includes(needle), 'advanced stats UI missing ' + needle);
  for (const cls of ['.stats-panel{', '.stats-actions{', '.stats-metric{', '.stats-pies{', '.stats-chart{', '.stats-canvas{', '.modalCard.stats-modal{']) {
    assert.ok(html.includes(cls), 'advanced stats CSS missing ' + cls);
  }
});
