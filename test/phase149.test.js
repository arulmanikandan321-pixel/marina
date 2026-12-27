'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground read tools auto-fill example path instead of erroring; write tools keep guidance', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p149.js' }));
  for (const marker of [
    'function playgroundMissingPathKey(',
    'function playgroundIsReadTool(',
    'playgroundIsReadTool(toolNow)',
    'No file path was given, so I used the example',
    'Almost there — ',
    'This tool needs a file path',
    "exampleValue({type:'string'},missingKey,toolNow)",
  ]) {
    assert.ok(html.includes(marker), 'missing playground auto-fill wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
