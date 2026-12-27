'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground read detection covers wait/exists/watch/hash/info tools (e.g. filesystem_wait_for_file auto-fills path)', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p154.js' }));
  assert.ok(
    html.includes('wait|exists|watch|hash|info'),
    'read-tool detection must include wait/exists/watch/hash/info segments'
  );
  assert.equal((html.match(/`/g) || []).length, 0);
});
