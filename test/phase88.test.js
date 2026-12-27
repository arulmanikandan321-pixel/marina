'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('downloadHttp rejects (never uncaught) when the download target parent is blocked by a file', async () => {
  const rel = require('../src/lspReleases');
  const downloader = rel.downloadHttp || rel._downloadHttp;
  assert.equal(typeof downloader, 'function', 'downloadHttp exported for testing');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p88-'));
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end('hello'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    // Block the destination parent path with a regular file so mkdirSync throws ENOTDIR.
    const blocker = path.join(dir, 'blocked');
    fs.writeFileSync(blocker, 'not a directory', 'utf8');
    const dest = path.join(blocker, 'child', 'file.bin');
    let uncaught = null;
    const onUncaught = (e) => { uncaught = e; };
    process.on('uncaughtException', onUncaught);
    try {
      await assert.rejects(
        downloader('http://127.0.0.1:' + port + '/file', dest, { allowHttp: true, timeoutMs: 5000 }),
        /cannot prepare download target/,
        'promise rejects with a clear error instead of throwing uncaught'
      );
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(uncaught, null, 'no uncaughtException escaped');
    } finally {
      process.removeListener('uncaughtException', onUncaught);
    }
  } finally {
    await new Promise((r) => server.close(r));
    rmDir(dir);
  }
});

test('workflow store writes are atomic (no temp leftovers, content round-trips)', async () => {
  const { OWN_FACTORIES } = require('../src/own');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p88wf-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const wf = OWN_FACTORIES.workflow({}, { projectDir: home });
    const planTool = wf.tools.find((t) => t.name === 'plan_create');
    const res = await planTool.handler({ title: 'Atomic plan', steps: ['one'] });
    assert.ok(!res.isError, JSON.stringify(res.content));
    const files = fs.readdirSync(home);
    assert.ok(files.includes('workflows.json'), 'workflows store written: ' + files.join(','));
    assert.ok(!files.some((f) => f.startsWith('.marina-tmp-')), 'no temp dir leftovers');
    JSON.parse(fs.readFileSync(path.join(home, 'workflows.json'), 'utf8'));
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
