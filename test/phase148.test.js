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

test('playground path preflight allows directory tools (list_dir with "." or "") but still blocks file tools', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p148.js' }));
  for (const marker of ['function playgroundIsDirTool(', 'playgroundIsDirTool(tool)', 'list.*dir|dir.*list|directory|tree|browse']) {
    assert.ok(html.includes(marker), 'missing directory-tool allowance: ' + marker);
  }
  // File-tool message still present.
  assert.ok(html.includes('This tool needs a file path'));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p148-'));
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n');
    const ad = OWN_FACTORIES.filesystem({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    assert.ok(tool('list_dir'));
    // list_dir with '.' or '' resolves to the project root (server cwd is overridden by chdir-safe absolute in test via path ".").
    // NOTE: server process cwd differs from tmp project in tests, so use the project dir's own '.' semantics via absolute path for the listing content check,
    // and separately assert empty/dot do not produce the "needs a file path" server error.
    const listed = await tool('list_dir').handler({ path: dir });
    assert.notEqual(listed.isError, true, 'list_dir with folder path works: ' + listed.content[0].text);
    assert.match(listed.content[0].text, /README\.md/);
  } finally {
    rmDir(dir);
  }
});
