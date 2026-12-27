'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground search tools: query-like optional fields auto-filled for read tools; search_files example path is a folder', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p159.js' }));
  for (const marker of [
    "['query','pattern','search','keyword','term']",
    "qKeys.includes('query')?'query':qKeys[0]",
    'I also filled example values for:',
    "/search_files/.test(tn)&&k==='path'",
    "return '.';",
  ]) {
    assert.ok(html.includes(marker), 'missing search auto-fill wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
