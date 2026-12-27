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

test('move/copy empty args: server requires source/destination with example hint; playground auto-fills example move', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p158.js' }));
  for (const marker of [
    'function playgroundIsMoveCopyTool(',
    'playgroundIsMoveCopyTool(toolNow)',
    'No source/destination was given, so I used example values: marina-example.txt -> marina-renamed.txt',
    "filledMC.source='marina-example.txt'",
    "filledMC.destination='marina-renamed.txt'",
  ]) {
    assert.ok(html.includes(marker), 'missing move/copy auto-fill wiring: ' + marker);
  }
  assert.equal((html.match(/`/g) || []).length, 0);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p158-'));
  try {
    fs.writeFileSync(path.join(dir, 'marina-example.txt'), 'Hello from Marina\n');
    const ad = OWN_FACTORIES.filesystem({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);

    // Empty args must NOT resolve to the project folder / same-path error.
    const moveEmpty = await tool('move_file').handler({});
    assert.equal(moveEmpty.isError, true);
    assert.match(txt(moveEmpty), /source and destination are required: pass e\.g\. \{"source":"marina-example\.txt","destination":"marina-renamed\.txt"\}/);
    assert.doesNotMatch(txt(moveEmpty), /same path/);
    const copyEmpty = await tool('copy_file').handler({});
    assert.equal(copyEmpty.isError, true);
    assert.match(txt(copyEmpty), /from and to are required: pass e\.g\. \{"from":"marina-example\.txt","to":"marina-renamed\.txt"\}/);

    // One-sided args also get the required-fields message (not same-path).
    const moveOneSide = await tool('move_file').handler({ source: 'marina-example.txt' });
    assert.match(txt(moveOneSide), /source and destination are required/);
    const copyOneSide = await tool('copy_file').handler({ from: 'marina-example.txt' });
    assert.match(txt(copyOneSide), /from and to are required/);

    // Happy paths still work with the example names.
    const moved = await tool('move_file').handler({ source: 'marina-example.txt', destination: 'marina-renamed.txt' });
    assert.notEqual(moved.isError, true, txt(moved));
    assert.equal(fs.existsSync(path.join(dir, 'marina-renamed.txt')), true);
    const copied = await tool('copy_file').handler({ from: 'marina-renamed.txt', to: 'marina-example.txt' });
    assert.notEqual(copied.isError, true, txt(copied));
    assert.equal(fs.readFileSync(path.join(dir, 'marina-example.txt'), 'utf8'), 'Hello from Marina\n');
  } finally {
    rmDir(dir);
  }
});
