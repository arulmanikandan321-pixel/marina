'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground write-file auto-fill: write/create tools fill safe example path+content, edit tools keep guidance', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p151.js' }));
  for (const marker of [
    'function playgroundIsWriteCreateTool(',
    'playgroundIsWriteCreateTool(toolNow)',
    'No path/content was given, so I used example values',
    'write_file$|create_text_file$',
    'marina-example.txt',
  ]) {
    assert.ok(html.includes(marker), 'missing write auto-fill wiring: ' + marker);
  }
  // Remote write tools must never be auto-filled.
  assert.ok(html.includes("if(/github|http|api|remote/.test(n))return false;"), 'remote write tools excluded from auto-fill');
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
