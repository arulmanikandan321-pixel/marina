'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboard');

test('enterprise dashboard shell: sidebar, topbar, KPIs, health, palette, toasts and script parses', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline script present');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-enterprise.js' }));
  for (const needle of [
    'id="sidebar"', 'class="topbar"', 'id="menuBtn"', 'id="themeBtn"', 'id="paletteBtn"',
    'id="palette"', 'id="paletteInput"', 'id="paletteResults"', 'id="toastWrap"',
    'class="kpi-grid"', 'id="kpiTools"', 'id="kpiAdapters"', 'id="kpiExternal"', 'id="kpiMemory"',
    'id="kpiCalls"', 'id="kpiUptime"', 'id="healthCard"', 'id="healthAdapters"', 'id="healthBackend"',
    'id="healthPolicy"', 'id="sec-overview"', 'id="sec-tools"', 'id="sec-adapters"', 'id="sec-audit"',
    'class="skip-link"', 'class="nav-link active"',
  ]) assert.ok(html.includes(needle), 'enterprise shell missing ' + needle);
  for (const fn of ['function applyTheme(', 'function toast(', 'function openPalette(', 'function closePalette(',
    'function renderPalette(', 'function selectTool(', 'function goSection(', 'function setActiveNav(',
    'function copyText(', 'function fmtUptime(', 'function renderAdapters(']) {
    assert.ok(m[1].includes(fn), 'script missing ' + fn);
  }
});

test('enterprise design system: dark/light tokens, responsive breakpoints, reduced motion, local-only assets', () => {
  const html = String(PAGE);
  for (const needle of [
    '--bg:#0a1018', '--accent:#5b93ff', '--radius:16px', 'html[data-theme="light"]',
    '--bg:#f3f6fb', '@media (max-width:1020px)', '@media (max-width:720px)',
    '@media (prefers-reduced-motion:reduce)', '.kpi-grid{display:grid',
    '.table-wrap{overflow:auto', '.table-wrap.kv-wrap{max-height:none}', '.tool-toggle-row{',
    '.palette-item{', '.toast{', 'scroll-margin-top:80px',
  ]) assert.ok(html.includes(needle), 'design system missing ' + needle);
  assert.ok(!/<link[^>]+href="https?:/i.test(html), 'no external stylesheets');
  assert.ok(!/<script[^>]+src="https?:/i.test(html), 'no external scripts');
  assert.ok(!html.includes('src="http://') && !html.includes('src="https://'), 'no remote assets');
  assert.ok(html.includes('Local-only') && html.includes('no telemetry'), 'local-only labelling present');
});

test('legacy dashboard controls/IDs and actions remain present in the enterprise page', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  const ids = [
    'ver', 'stats', 'refresh', 'currentConfigCard', 'advStatsBtn', 'guideBtn', 'editGlobalBtn',
    'changeProjBtn', 'deleteProjBtn', 'shutdownBtn', 'cfgMsg', 'cfgVersion', 'cfgProject', 'cfgInterface',
    'cfgBackend', 'cfgExternal', 'cfgExtNote', 'cfgLangs', 'langAdd', 'cfgContext', 'cfgModes', 'cfgEncoding',
    'cfgFile', 'cfgGlobalFile', 'memoryCard', 'addMemBtn', 'memSel', 'delMemBtn', 'memMsg', 'memForm',
    'memTitle', 'memTags', 'memContent', 'memSaveBtn', 'memCancelBtn', 'memTable', 'toolUsageCard',
    'toolUsage', 'execQueueCard', 'execQueue', 'lastExecCard', 'lastExec', 'adapters', 'projPath', 'projAdd',
    'projMsg', 'projTable', 'modeSel', 'modeUse', 'modeDesc', 'ctxSel', 'ctxUse', 'ctxDesc', 'toolFilter',
    'toolSel', 'callBtn', 'exampleBtn', 'confirmBtn', 'toolHint', 'argsBox', 'callOut', 'tglFilter',
    'tglCount', 'tglList', 'resCount', 'resTable', 'resOut', 'prCount', 'prTable', 'prOut', 'policyBox',
    'savePolicy', 'policyMsg', 'envTable', 'secretFilesBox', 'saveSecrets', 'dlConfig', 'secretsMsg',
    'configView', 'auditFilter', 'auditStatus', 'auditExport', 'audit', 'modal', 'modalTitle', 'modalClose',
    'modalBody',
  ];
  for (const id of ids) assert.ok(html.includes('id="' + id + '"'), 'missing legacy id ' + id);
  for (const act of ['adapter', 'adapter-cfg', 'ext-toggle', 'lang-remove', 'res-read', 'pr-get', 'proj-switch', 'proj-remove', 'tool-tgl']) {
    assert.ok(m[1].includes(act), 'script missing data-act ' + act);
  }
  for (const endpoint of ['/api/status', '/api/tools', '/api/call', '/api/policy', '/api/secrets', '/api/config',
    '/api/config/secrets', '/api/adapters/', '/api/stats/advanced', '/api/config/guide', '/api/config/global',
    '/api/memory', '/api/memory/add', '/api/memory/delete', '/api/language/add', '/api/language/remove',
    '/api/shutdown', '/api/tool-usage', '/api/executions']) {
    assert.ok(m[1].includes(endpoint), 'script missing endpoint ' + endpoint);
  }
  for (const text of ['Current Configuration', 'Advanced Stats', 'View Configuration Guide', 'Edit Global Config',
    'Change Project', 'Delete Project', 'Shutdown Server', '+ Add Memory', 'Delete Memory', 'External MCPs',
    'MCP (own)', 'Tool Usage', 'Executions Queue', 'Last Execution', 'No tool calls yet.',
    'No executions queued.', 'No executions yet.', 'Available tools (enable / disable)',
    'MCP (own)']) {
    assert.ok(html.includes(text), 'page missing text ' + text);
  }
});

test('pathBasename handles Windows and POSIX paths (topbar project label)', () => {
  const html = String(PAGE);
  const m = html.match(/function pathBasename\(p\)\{[^\n]*\}/);
  assert.ok(m, 'pathBasename present');
  const ctx = {};
  vm.runInNewContext(m[0] + '; result = [pathBasename("C:\\\\Users\\\\arulm\\\\Downloads\\\\delivery_app"), pathBasename("/home/user/proj"), pathBasename("plain")].join("|")', ctx);
  assert.equal(ctx.result, 'delivery_app|proj|plain');
});
