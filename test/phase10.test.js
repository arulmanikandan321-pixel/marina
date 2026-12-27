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

test('code-tools import graph: find_unused_files and find_importers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p10-'));
  fs.writeFileSync(path.join(dir, 'index.js'), "import { a } from './a.js';\nconsole.log(a);\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'a.js'), "import { b } from './b.js';\nexport const a = b + 1;\n", 'utf8');
  fs.writeFileSync(path.join(dir, 'b.js'), 'export const b = 2;\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'orphan.js'), 'export const lonely = true;\n', 'utf8');

  const marina = new Marina({
    projectDir: dir,
    adapters: { 'code-tools': { enabled: true, roots: [dir] } },
    audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();
    const unused = await marina.call('code_tools_find_unused_files', {});
    const text = unused.content[0].text;
    assert.match(text, /orphan\.js/);
    assert.ok(!text.includes('b.js'), 'b.js is imported by a.js');
    assert.ok(!text.includes('index.js'), 'index.js is entry-like');

    const imp = await marina.call('code_tools_find_importers', { file: 'b.js' });
    assert.match(imp.content[0].text, /a\.js imports '\.\/b\.js'/);
    assert.ok(!imp.content[0].text.includes('index.js'));

    const impA = await marina.call('code_tools_find_importers', { file: path.join(dir, 'a.js') });
    assert.match(impA.content[0].text, /index\.js imports '\.\/a\.js'/);

    const none = await marina.call('code_tools_find_importers', { file: 'orphan.js' });
    assert.equal(none.content[0].text, 'no importers found');

    const escape = await marina.call('code_tools_find_importers', { file: path.resolve(dir, '..', 'x.js') });
    assert.equal(escape.isError, true);
  } finally {
    marina.stop(); rmDir(dir);
  }
});
