'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}

test('code-tools static analysis: todos, secrets, commented code, unused exports, cycles, sizes, routes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p8-'));
  fs.writeFileSync(path.join(dir, 'a.js'), [
    "import { beta } from './b.js';",
    'export const alpha = 1;',
    'export function used() { return beta + alpha; }',
    '// const old = 1;',
    '// TODO: clean up this module',
    "const password = 'hunter2secret';",
    "app.get('/api/users', (req, res) => res.json({}));",
    'export const gammaUnused = 3;',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'b.js'), [
    "import { alpha } from './a.js';",
    'export const beta = 2;',
    'console.log(alpha);',
  ].join('\n'), 'utf8');
  const marina = new Marina({
    projectDir: dir,
    adapters: { 'code-tools': { enabled: true, roots: [dir] } },
    audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const toolNames = marina.listTools().map((t) => t.name);
    for (const n of ['find_symbol', 'find_references', 'find_todos', 'find_hardcoded_secrets', 'find_commented_code', 'find_unused_exports', 'circular_imports', 'file_sizes', 'api_endpoints']) {
      assert.ok(toolNames.includes('code_tools_' + n), 'missing tool ' + n);
    }
    const refs = await marina.call('code_tools_find_references', { name: 'beta' });
    assert.match(refs.content[0].text, /a\.js:1:.*beta/);
    assert.match(refs.content[0].text, /b\.js:2:.*export const beta/);

    const todos = await marina.call('code_tools_find_todos', {});
    assert.match(todos.content[0].text, /a\.js:5:.*TODO/);

    const secrets = await marina.call('code_tools_find_hardcoded_secrets', {});
    assert.match(secrets.content[0].text, /a\.js:6: possible secret \(password=/);
    assert.ok(!secrets.content[0].text.includes('hunter2secret'), 'secret value must be masked');

    const commented = await marina.call('code_tools_find_commented_code', {});
    assert.match(commented.content[0].text, /a\.js:4:.*const old = 1/);

    const unused = await marina.call('code_tools_find_unused_exports', {});
    assert.match(unused.content[0].text, /a\.js:8: unused export gammaUnused/);
    assert.ok(!unused.content[0].text.includes('unused export alpha'));
    assert.ok(!unused.content[0].text.includes('unused export beta'));

    const cyc = await marina.call('code_tools_circular_imports', {});
    assert.match(cyc.content[0].text, /a\.js -> b\.js -> a\.js/);

    const sizes = await marina.call('code_tools_file_sizes', {});
    assert.match(sizes.content[0].text, /a\.js/);
    assert.match(sizes.content[0].text, /b\.js/);

    const routes = await marina.call('code_tools_api_endpoints', {});
    assert.match(routes.content[0].text, /GET\s+\/api\/users\s+—\s+a\.js:7/);

    // Path escape still blocked.
    const outside = await marina.call('code_tools_find_todos', { path: path.resolve(dir, '..') });
    assert.equal(outside.isError, true);
  } finally {
    marina.stop(); rmDir(dir);
  }
});
