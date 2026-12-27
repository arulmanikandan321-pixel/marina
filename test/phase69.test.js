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

// [adapterId, local prompt name, canonical name, content marker]
const CASES = [
  ['filesystem', 'inspect_folder', 'filesystem_inspect_folder', /filesystem_list_directory/],
  ['http-client', 'call_api', 'http_client_call_api', /http_probe/],
  ['powershell', 'system_info', 'powershell_system_info', /powershell_info/],
  ['flutter', 'doctor', 'flutter_doctor', /flutter_doctor/],
  ['db-query', 'explore_database', 'db_query_explore_database', /db_query_list_tables/],
  ['context-stats', 'estimate_context', 'context_stats_estimate_context', /context_stats_repo_stats/],
  ['file-tools', 'compare_files', 'file_tools_compare_files', /file_tools_compare_files/],
  ['code-tools', 'static_checks', 'code_tools_static_checks', /code_tools_run_inspections/],
  ['dev-tools', 'run_checks', 'dev_tools_run_checks', /dev_tools_node_check/],
  ['sqlite-own', 'explore_sqlite', 'sqlite_own_explore_sqlite', /sqlite_tables/],
  ['redis-own', 'inspect_redis', 'redis_own_inspect_redis', /redis_ping/],
  ['docker-own', 'docker_status', 'docker_own_docker_status', /docker ps/],
  ['marina', 'solve_task', 'marina_solve_task', /initial_instructions|memory/i],
  ['web', 'research_web', 'web_research_web', /web_search/],
  ['stripe-own', 'stripe_summary', 'stripe_own_stripe_summary', /stripe_balance/],
  ['sentry-own', 'sentry_triage', 'sentry_own_sentry_triage', /sentry_issues/],
  ['posthog-own', 'posthog_insights', 'posthog_own_posthog_insights', /posthog_/],
  ['figma-own', 'inspect_figma', 'figma_own_inspect_figma', /figma_own/],
  ['k8s-own', 'cluster_status', 'k8s_own_cluster_status', /k8s_own_context/],
  ['github', 'overview', 'github_overview', /github_get_repository/],
];

test('every own adapter now exposes at least one OpenCode prompt command', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p69a-'));
  try {
    for (const [adapterId, local, , marker] of CASES) {
      const factory = OWN_FACTORIES[adapterId];
      assert.ok(factory, 'factory for ' + adapterId);
      const adapter = factory({}, { projectDir: dir });
      assert.equal(typeof adapter.prompts, 'function', adapterId + ' exposes prompts()');
      assert.equal(typeof adapter.getPrompt, 'function', adapterId + ' exposes getPrompt()');
      const found = adapter.prompts().find((p) => p.name === local);
      assert.ok(found, adapterId + ' lists prompt ' + local);
      const got = await adapter.getPrompt(local, { task: 'demo', path: 'src', url: 'https://example.com', query: 'demo', file: 'abc', repo: 'o/r', left: 'a.txt', right: 'b.txt' });
      assert.ok(got && got.messages && got.messages[0], adapterId + '/' + local + ' returns a message');
      assert.match(got.messages[0].content.text, marker);
      assert.equal(await adapter.getPrompt('no_such_prompt_xyz', {}), null);
      if (adapter.dispose) { try { adapter.dispose(); } catch (_) { /* ignore */ } }
    }
  } finally { rmDir(dir); }
});

test('router: per-adapter prompts are active by default (important set) with flat names', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p69b-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p69home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    const cfg = defaultConfig(dir);
    cfg.audit = { enabled: false };
    delete cfg.prompts;
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const visible = marina.listPrompts().map((p) => p.name);
      for (const [, , canon] of CASES) {
        assert.ok(visible.includes(canon), 'active by default: ' + canon);
      }
      assert.ok(!visible.some((n) => n.includes('__')), 'prompt names flat snake_case');
      const got = await marina.getPrompt('filesystem_inspect_folder', { path: 'src' });
      assert.match(got.messages[0].content.text, /src/);
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
