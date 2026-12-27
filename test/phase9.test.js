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

test('code-tools static analysis round 2: unused imports, magic numbers, naming, paths, duplicates, long functions, metrics, implementations', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p9-'));
  fs.writeFileSync(path.join(dir, 'a.js'), [
    "import { beta, unusedHelper } from './b.js';",
    "import './side-effect.js';",
    "const u1 = 'https://api.example.com/v1/resource-endpoint';",
    "const u2 = 'https://api.example.com/v1/resource-endpoint';",
    "const u3 = 'https://api.example.com/v1/resource-endpoint';",
    'class childClass extends Base {}',
    'function do_thing() {',
    '  const delay = 4321;',
    '  return beta + delay;',
    '}',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'b.js'), [
    'export const beta = 2;',
    'export class Child extends Base {}',
    '// TODO: remove legacy path',
    'const p = "C:\\\\Users\\\\alice\\\\secret.txt";',
    'export const pathValue = p;',
  ].join('\n'), 'utf8');
  fs.writeFileSync(path.join(dir, 'py.py'), [
    'def Bad_Func():',
    '    pass',
    'class badPy:',
    '    pass',
  ].join('\n'), 'utf8');
  const longLines = ['function longOne() {'];
  for (let i = 0; i < 70; i++) longLines.push('  x += ' + i + ';');
  longLines.push('}');
  fs.writeFileSync(path.join(dir, 'long.js'), longLines.join('\n'), 'utf8');

  const marina = new Marina({
    projectDir: dir,
    adapters: { 'code-tools': { enabled: true, roots: [dir] } },
    audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const names = marina.listTools().map((t) => t.name);
    for (const n of ['find_unused_imports', 'check_magic_numbers', 'check_naming_conventions', 'check_hardcoded_paths', 'find_duplicate_strings', 'check_function_length', 'metrics', 'find_implementations']) {
      assert.ok(names.includes('code_tools_' + n), 'missing ' + n);
    }
    const unused = await marina.call('code_tools_find_unused_imports', {});
    assert.match(unused.content[0].text, /a\.js:1: unused import unusedHelper/);
    assert.ok(!unused.content[0].text.includes('unused import beta'));

    const magic = await marina.call('code_tools_check_magic_numbers', {});
    assert.match(magic.content[0].text, /a\.js:8: magic number 4321/);
    assert.ok(!magic.content[0].text.includes('https://api.example.com'), 'urls not treated as magic numbers');

    const naming = await marina.call('code_tools_check_naming_conventions', {});
    assert.match(naming.content[0].text, /a\.js:6: class should be PascalCase: childClass/);
    assert.match(naming.content[0].text, /a\.js:7: function should be camelCase: do_thing/);
    assert.match(naming.content[0].text, /py\.py:1: python function should be snake_case: Bad_Func/);
    assert.match(naming.content[0].text, /py\.py:3: class should be PascalCase: badPy/);

    const paths = await marina.call('code_tools_check_hardcoded_paths', {});
    assert.match(paths.content[0].text, /b\.js:4: hardcoded path C:\\/);

    const dup = await marina.call('code_tools_find_duplicate_strings', {});
    assert.match(dup.content[0].text, /3x "https:\/\/api\.example\.com\/v1\/resource-endpoint"/);

    const long = await marina.call('code_tools_check_function_length', { maxLines: 60 });
    assert.match(long.content[0].text, /long\.js:1: longOne — 72 lines/);

    const metrics = JSON.parse((await marina.call('code_tools_metrics', {})).content[0].text);
    assert.ok(metrics.files >= 4);
    assert.ok(metrics.lines > 80);
    assert.ok(metrics.classes >= 3);
    assert.ok(metrics.functions >= 3);
    assert.equal(metrics.todos, 1);
    assert.ok(metrics.byExtension['.js'].files >= 3);
    assert.ok(metrics.byExtension['.py'].files === 1);

    const impls = await marina.call('code_tools_find_implementations', { name: 'Base' });
    assert.match(impls.content[0].text, /a\.js:6:.*extends Base/);
    assert.match(impls.content[0].text, /b\.js:2:.*extends Base/);
  } finally {
    marina.stop(); rmDir(dir);
  }
});
