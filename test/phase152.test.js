'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground preflight: directory tools exempt from missing-path block, search/query/read tools auto-fill other required fields', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p152.js' }));
  for (const marker of [
    'if(isDir&&isPathLike)continue;',
    'playgroundIsReadTool(toolNow)||playgroundIsWriteCreateTool(toolNow)',
    'I also filled example values for:',
    'search|find|query|fetch|view|show|describe|status|count|check|lookup',
    'Almost there — this tool needs:',
  ]) {
    assert.ok(html.includes(marker), 'missing preflight wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
