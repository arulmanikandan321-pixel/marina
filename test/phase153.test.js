'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground confirm flow: scratch write auto-confirms once, other tools get guided Confirm & retry, tool-aware path hints', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p153.js' }));
  for (const marker of [
    'Permission confirmed automatically for this example scratch file.',
    "endsWith('marina-example.txt')",
    'This needs your permission (Marina safety check). Click “Confirm & retry” below to allow it.',
    'This tool edits a file. Type {"path":"marina-example.txt","oldText":"text to find","newText":"replacement"}',
    'This tool deletes a file. Type {"path":"marina-example.txt"}',
    'const stillNeedsConfirm=',
  ]) {
    assert.ok(html.includes(marker), 'missing playground confirm wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
