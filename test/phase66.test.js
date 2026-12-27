'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

const EXPECTED = [
  ['workflow', 'plan_task', /plan_create/],
  ['bug-hunter', 'security_audit', /bug_hunter_recon/],
  ['semantic', 'explain_code', /semantic_context/],
  ['git-own', 'review_changes', /git_diff/],
  ['git-own', 'commit_message', /git_diff_staged/],
  ['browser-own', 'smoke_test_page', /browser_goto/],
  ['lsp', 'check_diagnostics', /lsp_diagnostics/],
  ['code-memory', 'architecture_map', /code_memory_graph_stats/],
  ['workspace', 'start_here', /Marina workspace instructions/],
  ['deps-audit', 'audit_dependencies', /audit_manifest/],
];

test('curated workflow prompts exist on own adapters and return guided messages', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p66a-'));
  try {
    for (const [adapterId, promptName, marker] of EXPECTED) {
      const factory = OWN_FACTORIES[adapterId];
      assert.ok(factory, 'factory for ' + adapterId);
      const adapter = factory({}, { projectDir: dir });
      assert.equal(typeof adapter.prompts, 'function', adapterId + ' exposes prompts()');
      assert.equal(typeof adapter.getPrompt, 'function', adapterId + ' exposes getPrompt()');
      const list = adapter.prompts();
      const found = list.find((p) => p.name === promptName);
      assert.ok(found, adapterId + ' lists prompt ' + promptName + ': ' + list.map((p) => p.name).join(','));
      const args = { task: 'Demo task', query: 'demo symbol', url: 'http://127.0.0.1:9/', target: 'src', path: 'src/index.js' };
      const got = await adapter.getPrompt(promptName, args);
      assert.ok(got && got.messages && got.messages[0], adapterId + '/' + promptName + ' returns a message');
      assert.match(got.messages[0].content.text, marker);
      assert.equal(await adapter.getPrompt('no_such_prompt_xyz', args), null);
      if (adapter.dispose) { try { adapter.dispose(); } catch (_) { /* ignore */ } }
    }
  } finally { rmDir(dir); }
});

test('router: curated prompts appear in listPrompts with flat names and resolve via getPrompt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p66b-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p66home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const prompts = marina.listPrompts();
      const names = prompts.map((p) => p.name);
      for (const expected of [
        'workflow_plan_task',
        'bug_hunter_security_audit',
        'semantic_explain_code',
        'git_own_review_changes',
        'git_own_commit_message',
        'browser_own_smoke_test_page',
        'lsp_check_diagnostics',
        'code_memory_architecture_map',
        'workspace_start_here',
        'deps_audit_audit_dependencies',
        'memory_recall',
      ]) {
        assert.ok(names.includes(expected), 'missing prompt ' + expected + ' in: ' + names.slice(0, 20).join(','));
      }
      assert.ok(!names.some((n) => n.includes('__')), 'all prompt names flat snake_case');
      const got = await marina.getPrompt('workflow_plan_task', { task: 'Ship the release' });
      assert.match(got.messages[0].content.text, /Ship the release/);
      const startHere = await marina.getPrompt('workspace_start_here', {});
      assert.match(startHere.messages[0].content.text, /Marina workspace instructions/);
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
