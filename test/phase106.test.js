'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) {} }
function parseMcp(res) { assert.ok(res && res.content && res.content[0]); return { isError: !!res.isError, body: JSON.parse(res.content[0].text) }; }

test('own static diagnostics and debug_failure dossiers work through semantic tools and REPL facades', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p106-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  fs.mkdirSync(path.join(dir, 'test'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'broken.js'), "import { x } from './missing.js';\nfunction f() {\n  // TODO fix me\n  if (true) {\n    return 1;\n  }\n// unclosed brace\n");
  fs.writeFileSync(path.join(dir, 'good.js'), "import { f } from './broken.js';\nexport function boom() { return f(); }\n");
  fs.writeFileSync(path.join(dir, 'regex.js'), "export const re = /^\\/shops\\/(\\d+)\\/(logos|banners)\\//i;\nexport function ok() { return re.test('/shops/1/logos/x'); }\n");
  fs.writeFileSync(path.join(dir, 'test', 'test_broken.js'), "const { boom } = require('../good.js');\nboom();\n");
  const cfg = {
    version: 1, projectDir: dir, mode: 'editing',
    adapters: {
      semantic: { enabled: true, roots: [dir], allowWrite: false },
      workspace: { enabled: true },
      filesystem: { enabled: true, roots: [dir] },
    },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  try {
    let r = parseMcp(await marina.call('semantic_diagnostics', { path: 'broken.js' }));
    assert.equal(r.isError, false);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.summary.errors, 1);
    assert.equal(r.body.summary.warnings, 1);
    assert.equal(r.body.summary.infos, 1);
    const codes = r.body.diagnostics.map((d) => d.code);
    assert.ok(codes.includes('UNCLOSED_BRACKET'));
    assert.ok(codes.includes('UNRESOLVED_IMPORT'));
    assert.ok(codes.includes('TODO_FIXME'));
    assert.equal(r.body.imports.unresolved, 1);

    const regexDiag = parseMcp(await marina.call('semantic_diagnostics', { path: 'regex.js' }));
    assert.equal(regexDiag.body.ok, true);
    assert.equal(regexDiag.body.summary.errors, 0, 'regex literals do not cause false bracket errors');
    assert.equal(regexDiag.body.summary.warnings, 0);

    const missing = await marina.call('semantic_diagnostics', { path: 'missing-file.js' });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /cannot read|not indexed|not found/i);

    const goodPath = path.join(dir, 'good.js');
    const testPath = path.join(dir, 'test', 'test_broken.js');
    const stack = 'TypeError: boom failed\n    at boom (' + goodPath + ':2:15)\n    at ' + testPath + ':2:5';
    r = parseMcp(await marina.call('semantic_debug_failure', { error: stack }));
    assert.equal(r.isError, false);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.frames.length, 2);
    assert.equal(r.body.frames[0].projectPath, 'good.js');
    assert.equal(r.body.frames[0].line, 2);
    assert.equal(r.body.frames[0].column, 15);
    assert.equal(r.body.frames[0].function, 'boom');
    assert.equal(r.body.frames[0].enclosingSymbol.name, 'boom');
    assert.equal(r.body.frames[1].projectPath, 'test/test_broken.js');
    assert.ok(r.body.primary);
    assert.equal(r.body.primary.path, 'good.js');
    assert.ok(r.body.tests.includes('test/test_broken.js'));
    assert.ok(Array.isArray(r.body.suggestions) && r.body.suggestions.length > 0);

    // Python traceback shape
    fs.writeFileSync(path.join(dir, 'calc.py'), 'def add(a, b):\n    return a + b\n\nadd(1, "x")\n');
    r = parseMcp(await marina.call('semantic_debug_failure', { error: 'Traceback (most recent call last):\n  File "' + path.join(dir, 'calc.py').replace(/\\/g, '/') + '", line 4, in <module>\n    add(1, "x")' }));
    assert.equal(r.body.ok, true);
    assert.equal(r.body.frames[0].projectPath, 'calc.py');
    assert.equal(r.body.frames[0].line, 4);

    // Through the REPL facades
    const run = async (code) => parseMcp(await marina.call('workspace_repl_run', { session: 'depth', code })).body;
    let out = await run("const d = await semantic.diagnostics('broken.js'); return { errors: d.summary.errors, codes: d.diagnostics.map(x => x.code) }; ");
    assert.equal(out.ok, true);
    assert.equal(out.result.errors, 1);
    assert.ok(out.result.codes.includes('UNCLOSED_BRACKET'));
    out = await run("const d = await debug.failure(" + JSON.stringify(stack) + "); return { primary: d.primary.path, sym: d.primary.enclosingSymbol && d.primary.enclosingSymbol.name, tests: d.tests }; ");
    assert.equal(out.ok, true);
    assert.equal(out.result.primary, 'good.js');
    assert.equal(out.result.sym, 'boom');
    assert.ok(out.result.tests.includes('test/test_broken.js'));
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});
