'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkspaceAdapter } = require('../src/own/workspace');
const { createLspOwnAdapter } = require('../src/own/lsp');
const { createCodeToolsAdapter } = require('../src/own/extra');

function parse(res) { assert.ok(res && res.content && res.content[0]); return JSON.parse(res.content[0].text); }
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) {} }

test('workspace_route_task recommends workflow, tools, skills and prompts for coding intents', async () => {
  const ad = createWorkspaceAdapter({}, { projectDir: process.cwd() });
  const tool = ad.tools.find((t) => t.name === 'route_task');
  assert.ok(tool, 'route_task tool registered');
  const dbg = parse(await tool.handler({ task: 'debug failing payment test with a stack trace' }));
  assert.equal(dbg.ok, true);
  assert.ok(['debug', 'test'].includes(dbg.intent) || dbg.matches.some((m) => m.intent === 'debug'));
  assert.ok(dbg.tools.includes('lsp_code_intelligence'));
  assert.ok(dbg.tools.includes('bug_hunter_scan'));
  assert.ok(dbg.tools.length <= 12);
  assert.ok(dbg.skills.includes('marina-debugging-playbook'));
  assert.ok(dbg.prompts.includes('marina_guide_debug_issue'));
  const ref = parse(await tool.handler({ task: 'rename symbol across files carefully' }));
  assert.equal(ref.intent, 'refactor');
  assert.ok(ref.tools.includes('lsp_rename_preview') && ref.tools.includes('lsp_rename'));
  assert.ok(ref.safety.toLowerCase().includes('preview'));
  const gen = parse(await tool.handler({ task: 'do something with xyzzy' }));
  assert.equal(gen.intent, 'general');
  assert.ok(gen.tools.includes('workspace_initial_instructions'));
  const err = await tool.handler({ task: '' });
  assert.equal(err.isError, true);
});

test('lsp_code_intelligence is registered and degrades per-section with errors instead of throwing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p102lsp-'));
  try {
    fs.writeFileSync(path.join(dir, 'main.unknownlang'), 'hello\n');
    const ad = createLspOwnAdapter({ enabled: true, servers: {} }, { projectDir: dir });
    const names = ad.tools.map((t) => t.name);
    assert.ok(names.includes('lsp_code_intelligence'));
    assert.equal(names.length, 69);
    const tool = ad.tools.find((t) => t.name === 'lsp_code_intelligence');
    const r = await tool.handler({ path: 'main.unknownlang', include: ['diagnostics', 'symbols'] });
    const j = parse(r);
    assert.equal(j.path, 'main.unknownlang');
    assert.equal(typeof j.ok, 'boolean');
    assert.ok(Array.isArray(j.errors));
  } finally { rmDir(dir); }
});

test('code_tools rename: comment/string-aware precision, include options, and dry-run apply', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p102rename-'));
  try {
    const file = path.join(dir, 'app.js');
    fs.writeFileSync(file, 'const Base = 1;\n// Base in comment\nconst label = "Base in string";\nconsole.log(Base, label);\n');
    const ad = createCodeToolsAdapter({ enabled: true, roots: [dir], allowWrite: true }, { projectDir: dir });
    const preview = ad.tools.find((t) => t.name === 'rename_symbol_preview');
    const apply = ad.tools.find((t) => t.name === 'rename_symbol');
    const p1 = parse(await preview.handler({ oldName: 'Base', newName: 'Parent', path: dir }));
    assert.equal(p1.total, 2, 'comments and strings skipped by default');
    const p2 = parse(await preview.handler({ oldName: 'Base', newName: 'Parent', path: dir, includeComments: true, includeStrings: true }));
    assert.equal(p2.total, 4, 'include options cover comments/strings');
    const dry = parse(await apply.handler({ oldName: 'Base', newName: 'Parent', path: dir }));
    assert.equal(dry.dryRun, true);
    assert.equal(fs.readFileSync(file, 'utf8').includes('const Base'), true);
    const applied = parse(await apply.handler({ oldName: 'Base', newName: 'Parent', path: dir, dryRun: false }));
    assert.equal(applied.dryRun, false);
    assert.equal(applied.replacements, 2);
    const after = fs.readFileSync(file, 'utf8');
    assert.match(after, /const Parent = 1;/);
    assert.match(after, /\/\/ Base in comment/);
    assert.match(after, /"Base in string"/);
    assert.match(after, /console\.log\(Parent, label\)/);
  } finally { rmDir(dir); }
});
