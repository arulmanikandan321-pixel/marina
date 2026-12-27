'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground edit_file auto-fill: missing path uses complete scratch example edit; path without oldText keeps guidance', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p156.js' }));
  for (const marker of [
    'function playgroundIsEditFileTool(',
    'playgroundIsEditFileTool(toolNow)',
    "oldText:'Hello from Marina'",
    "newText:'Hello, I am learning Marina!'",
    'No file was given, so I used the example scratch file marina-example.txt',
    'this tool edits a file. Type {"path":"marina-example.txt","oldText":"text to find","newText":"replacement"} in Arguments (or click Example args, then edit the values).',
  ]) {
    assert.ok(html.includes(marker), 'missing edit auto-fill wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
  assert.ok(fs.existsSync('src/dashboardPage.js'));
});
