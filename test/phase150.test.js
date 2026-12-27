'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

test('playground audits all tools: safe example defaults per category + missing-required preflight guidance', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p150.js' }));
  for (const marker of [
    'function playgroundIsMutatingTool(',
    'function playgroundMissingRequired(',
    'marina-example.txt',
    "'octocat'",
    "'hello-world'",
    'https://example.com',
    'SELECT 1 AS ok',
    'echo marina-example',
    'exampleValue(props[k],k,t.name)',
    'Almost there — this tool needs:',
    'Click “Example args” to fill safe examples',
    "playgroundIsMutatingTool(toolLike))return (k==='destination'||k==='to'||k==='targetpath'||k==='newpath'||k==='pathb')?'marina-renamed.txt':'marina-example.txt'",
  ]) {
    assert.ok(html.includes(marker), 'missing playground audit wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);
  assert.ok(!html.includes('onclick="'), 'no inline handlers');
});
