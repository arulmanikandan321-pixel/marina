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
function txt(res) { return res && res.content && res.content[0] ? String(res.content[0].text) : ''; }

test('playground move/copy: distinct example destination names, same-path preflight, clearer server errors', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p157.js' }));
  for (const marker of [
    'function playgroundSamePathPair(',
    'marina-renamed.txt',
    'source and destination are the same path (',
    "k==='destination'||k==='to'||k==='targetpath'||k==='newpath'||k==='pathb'",
  ]) {
    assert.ok(html.includes(marker), 'missing move/copy wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p157-'));
  try {
    fs.writeFileSync(path.join(dir, 'marina-example.txt'), 'Hello from Marina\n');
    const ad = OWN_FACTORIES.filesystem({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.ok(tool('move_file'));
    assert.ok(tool('copy_file'));

    // Same source/destination -> clear error naming a different destination example.
    const sameMove = await tool('move_file').handler({ source: 'marina-example.txt', destination: 'marina-example.txt' });
    assert.equal(sameMove.isError, true);
    assert.match(txt(sameMove), /source and destination are the same path: .*marina-example\.txt \(choose a different destination, e\.g\. marina-renamed\.txt\)/);
    const sameCopy = await tool('copy_file').handler({ from: 'marina-example.txt', to: 'marina-example.txt' });
    assert.equal(sameCopy.isError, true);
    assert.match(txt(sameCopy), /source and destination are the same file: .*marina-example\.txt \(choose a different destination/);
    // Source untouched by failed attempts.
    assert.equal(fs.readFileSync(path.join(dir, 'marina-example.txt'), 'utf8'), 'Hello from Marina\n');

    // Happy path with distinct destination works.
    const moved = await tool('move_file').handler({ source: path.join(dir, 'marina-example.txt'), destination: path.join(dir, 'marina-renamed.txt') });
    assert.notEqual(moved.isError, true, txt(moved));
    assert.equal(fs.existsSync(path.join(dir, 'marina-renamed.txt')), true);
    assert.equal(fs.existsSync(path.join(dir, 'marina-example.txt')), false);
    const copied = await tool('copy_file').handler({ from: path.join(dir, 'marina-renamed.txt'), to: path.join(dir, 'marina-example.txt') });
    assert.notEqual(copied.isError, true, txt(copied));
    assert.equal(fs.readFileSync(path.join(dir, 'marina-example.txt'), 'utf8'), 'Hello from Marina\n');
  } finally {
    rmDir(dir);
  }
});
