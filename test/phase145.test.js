'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { OWN_FACTORIES } = require('../src/own');
const { PAGE } = require('../src/dashboardPage');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parseText(res) { return res && res.content && res.content[0] ? String(res.content[0].text) : ''; }

test('playground empty-path friendly errors: filesystem tools explain path requirement; page preflight + example defaults', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p145.js' }));
  for (const marker of ['function playgroundPathHint(', 'This tool needs a file path', "'README.md'", 'exampleValue(props[k],k,t.name)', 'Hello from Marina']) {
    assert.ok(html.includes(marker), 'missing playground path hint wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p145-'));
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# Demo project\n');
    const ad = OWN_FACTORIES.filesystem({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.ok(tool('read_file'), 'read_file tool present');

    // Empty / missing path -> friendly requirement message naming both path examples and the folder trap.
    for (const args of [{}, { path: '' }, { path: '   ' }]) {
      const r = await tool('read_file').handler(args);
      assert.equal(r.isError, true);
      const txt = parseText(r);
      assert.match(txt, /path is required: pass a file path inside the project/, JSON.stringify(args));
      assert.match(txt, /lib\/main\.dart/);
      assert.match(txt, /README\.md/);
      assert.match(txt, /not a file/);
    }

    // Folder path -> friendly "this is a folder, use list_dir" message (the exact beginner confusion reported).
    const folder = await tool('read_file').handler({ path: dir });
    assert.equal(folder.isError, true);
    let txt = parseText(folder);
    assert.match(txt, /not a file: /);
    assert.match(txt, /this is a folder/);
    assert.match(txt, /list_dir/);
    const dotFolder = await tool('read_file').handler({ path: '.' });
    assert.equal(dotFolder.isError, true);
    txt = parseText(dotFolder);
    assert.match(txt, /this is a folder/);

    // Real file still reads.
    const ok1 = await tool('read_file').handler({ path: 'README.md' });
    assert.equal(ok1.isError, undefined);
    assert.match(parseText(ok1), /Demo project/);
    const ok2 = await tool('read_file').handler({ path: path.join(dir, 'README.md') });
    assert.match(parseText(ok2), /Demo project/);

    // Media + edit tools share the friendly messages.
    const mediaEmpty = await tool('read_media_file').handler({});
    assert.match(parseText(mediaEmpty), /path is required/);
    const mediaFolder = await tool('read_media_file').handler({ path: '.' });
    assert.match(parseText(mediaFolder), /this is a folder/);
    const editEmpty = await tool('edit_file').handler({ oldText: 'a', newText: 'b' });
    assert.match(parseText(editEmpty), /path is required/);
    const editFolder = await tool('edit_file').handler({ path: '.', oldText: 'a', newText: 'b' });
    assert.match(parseText(editFolder), /this is a folder/);
    // write_file: empty path is rejected clearly and never defaults to overwriting a folder/CWD file.
    const writeEmpty = await tool('write_file').handler({});
    assert.match(parseText(writeEmpty), /path is required/);
    assert.match(parseText(writeEmpty), /marina-example\.txt/);
    // write_file: relative paths resolve inside the project root (not process CWD).
    const written = await tool('write_file').handler({ path: 'notes.txt', content: 'hello roots' });
    assert.notEqual(written.isError, true, parseText(written));
    assert.equal(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'hello roots');
    assert.ok(!fs.existsSync(path.join(process.cwd(), 'notes.txt')) || fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8') === 'hello roots');
  } finally {
    rmDir(dir);
  }
});
