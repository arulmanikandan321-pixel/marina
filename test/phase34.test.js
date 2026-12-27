'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text); return JSON.parse(res.content[0].text); }

test('Marina master adapter: 53 independent own tools work (info, eval, inspections, debug, inline)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p34-'));
  const file = path.join(dir, 'sample.js');
  fs.writeFileSync(file, [
    'const VALUE = 2 + 3;',
    'function beta() {',
    "  return eval('1') + VALUE;",
    '}',
    'module.exports = { beta };',
    '',
  ].join('\n'));
  const cfg = defaultConfig(dir);
  cfg.audit = { enabled: false };
  cfg.adapters = {
    'code-tools': { enabled: true, roots: [dir], allowWrite: true },
    semantic: { enabled: true, roots: [dir], allowWrite: true },
    workspace: { enabled: true },
    marina: { enabled: true, roots: [dir], cwd: dir, allowWrite: true },
  };
  assert.equal(defaultConfig(dir).adapters.marina.enabled, true);
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  try {
    const st = marina.status().find((a) => a.id === 'marina');
    assert.equal(st.status, 'ready');
    assert.equal(st.tools, 53);
    assert.equal(marina.listTools().filter((t) => t.name.startsWith('marina_')).length, 53);
    assert.ok(!marina.listTools().some((t) => t.name.startsWith('serena_') || t.name.startsWith('jet_brains_')));

    const info = parse(await marina.call('workspace_marina_info', {}));
    assert.equal(info.ok, true);
    assert.equal(info.name, 'Marina');
    assert.match(info.backend, /own-first/);
    assert.match(info.note, /own-first Marina master tool suite/i);
    assert.match(info.note, /no external backend required/i);

    const ev = parse(await marina.call('workspace_marina_eval', { expression: 'sqrt(16) + 2 * 3' }));
    assert.equal(ev.result, 10);
    const badEv = await marina.call('workspace_marina_eval', { expression: 'process.exit(1)' });
    assert.equal(badEv.isError, true);

    const checks = parse(await marina.call('code_tools_list_inspections', {}));
    assert.ok(Array.isArray(checks.checks) && checks.checks.length >= 10);
    const run = parse(await marina.call('code_tools_run_inspections', { path: dir }));
    assert.ok(run.filesScanned >= 1);

    const dbg = parse(await marina.call('code_tools_debug_symbol', { name: 'beta', path: file }));
    assert.equal(dbg.ok, true);
    assert.equal(dbg.matches[0].name, 'beta');
    assert.ok(dbg.matches[0].diagnostics.length >= 1);

    const prev = parse(await marina.call('semantic_inline_symbol', { path: file, name: 'VALUE', __confirm: true }));
    assert.equal(prev.applied, false);
    assert.equal(prev.replacements, 1);
    const applied = parse(await marina.call('semantic_inline_symbol', { path: file, name: 'VALUE', dryRun: false, __confirm: true }));
    assert.equal(applied.applied, true);
    const after = fs.readFileSync(file, 'utf8');
    assert.ok(!after.includes('const VALUE'));
    assert.match(after, /return eval\('1'\) \+ \(2 \+ 3\);/);

    // Master namespace delegates work too
    const masterEval = parse(await marina.call('marina_eval', { expression: '2 ** 10' }));
    assert.equal(masterEval.result, 1024);
    const masterInfo = parse(await marina.call('marina_info', {}));
    assert.equal(masterInfo.ok, true);
    const masterDbg = parse(await marina.call('marina_debug_symbol', { name: 'beta', path: file }));
    assert.equal(masterDbg.ok, true);
    const masterChecks = parse(await marina.call('marina_list_inspections', {}));
    assert.ok(masterChecks.checks.length >= 10);
  } finally {
    marina.stop();
    rmDir(dir);
  }
});
