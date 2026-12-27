'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboard');

test('tool usage KPIs persist across dashboard restarts and auto-refresh from audit', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-usage-persist.js' }));
  for (const needle of [
    'let LAST_USAGE=null', 'function updateUsageKpis(', 'function refreshUsage(',
    'LAST_USAGE={total:total,errors:errors,source:d.source||\'audit\'}',
    "source==='audit'?' · persisted':' · live'", 'USAGE_TIMER=setInterval(refreshUsage,5000)',
    "window.addEventListener('focus',function(){if(SERVER_STOPPED)return;refreshUsage();loadProjects();loadStatus();loadConfigView();loadAppSettings();loadAppCommands();});",
    "document.addEventListener('visibilitychange',function(){if(!document.hidden&&!SERVER_STOPPED){refreshUsage();loadProjects();loadStatus();loadConfigView();loadAppSettings();loadAppCommands();}});",
    'updateUsageKpis();',
  ]) assert.ok(html.includes(needle), 'usage persistence missing ' + needle);
});
