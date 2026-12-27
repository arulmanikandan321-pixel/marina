'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('Environment requirements hides disabled adapters (e.g. Docker) so they have no Set value action until re-enabled', () => {
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-env-disabled-p48.js' }));
  const loadEnvMatch = script.match(/async function loadEnv\(\)\{[\s\S]*?\n\}/);
  assert.ok(loadEnvMatch, 'loadEnv present');
  const src = loadEnvMatch[0];
  assert.ok(src.includes("if(a.status==='disabled')continue;"), 'loadEnv must skip disabled adapters');
  assert.ok(html.includes('Variables required by <b>enabled</b> adapters') || html.includes('Variables required by <b>enabled</b> adapters (disabled adapters are hidden until re-enabled)'), 'subtitle explains hidden disabled adapters');
  assert.ok(html.includes('disabled adapters are hidden until re-enabled'));
  // Disabled rows can no longer render the Set value button because they never enter the render loop.
  assert.ok(!src.includes("a.status==='disabled'?' <span class=\"badge\">disabled</span>'"), 'old disabled env row markup removed');
  assert.ok(src.includes('Set value') && src.includes('env-edit'), 'enabled adapters keep Set value');
});
