'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground audit fixes: dir_diff folder examples, reducedMotion enum, trigger/fork/comment classified mutating', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p155.js' }));
  for (const marker of [
    "/dir_diff/.test(tn)&&(k==='left'||k==='right')",
    "if(k==='reducedmotion')return 'no-preference';",
    'trigger|fork|comment',
    "if(k==='forcedcolors')return 'none';",
    '(^|_)add(_|$)',
    'package-lock.json',
    'lib/main.dart',
    'marina is:issue',
    'HEAD~1',
    'example-file-key',
  ]) {
    assert.ok(html.includes(marker), 'missing audit fix wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
