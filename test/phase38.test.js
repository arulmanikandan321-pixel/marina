'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { OWN_FACTORIES } = require('../src/own');
const { defaultConfig, loadManifests } = require('../src/config');
const { Marina, sanitizeResourceText, RESOURCE_DESC_MAX } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');
const { htmlToMarkdown, stripTags } = require('../src/own/web');
const { parseRedisUrl } = require('../src/own/databases');
const { createWorkflowAdapter } = require('../src/own/workflow');
const { licenseClass } = require('../src/own/depsAudit');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function callJson(ad, name, args) {
  return ad.tools.find((t) => t.name === name).handler(args || {}).then((r) => ({ isError: !!r.isError, body: r.content[0].text }));
}
async function callParsed(ad, name, args) {
  const r = await callJson(ad, name, args);
  assert.ok(!r.isError, name + ' failed: ' + r.body);
  return JSON.parse(r.body);
}

test('essential MCP coverage: 34 own adapters (incl. GitHub REST, LSP orchestration, Fast Anything) and external manifests for remaining categories', () => {
  const ownIds = Object.keys(OWN_FACTORIES);
  assert.equal(ownIds.length, 34);
  assert.ok(ownIds.includes('github'), 'github own adapter present');
  assert.ok(ownIds.includes('lsp'), 'lsp own adapter present');
  assert.ok(ownIds.includes('fast-anything'), 'fast-anything own adapter present');
  assert.ok(ownIds.includes('spec-kit'), 'spec-kit own adapter present');
  for (const id of ['code-memory', 'web', 'deps-audit', 'browser-own', 'sqlite-own', 'redis-own', 'workflow', 'figma-own', 'stripe-own', 'sentry-own', 'posthog-own', 'k8s-own', 'github', 'lsp', 'code-review', 'fast-anything', 'spec-kit']) {
    assert.ok(ownIds.includes(id), 'missing own adapter ' + id);
    assert.equal(typeof OWN_FACTORIES[id], 'function');
  }
  const cfg = defaultConfig(process.cwd());
  for (const id of ownIds) assert.equal(cfg.adapters[id] && cfg.adapters[id].enabled, true, id + ' enabled in defaultConfig');
  const manifests = loadManifests(path.join(__dirname, '..', 'adapters'));
  assert.ok(manifests.size >= 58, 'expected >= 58 manifests');
  const ownManifests = [...manifests.values()].filter((m) => m.type === 'own');
  assert.equal(ownManifests.length, 34);
  for (const id of ['gitlab', 'chrome-devtools', 'next-devtools', 'supabase', 'mongodb', 'aws', 'cloudflare', 'vercel', 'railway', 'firecrawl', 'brave-search', 'exa', 'tavily', 'linear', 'jira', 'notion', 'slack']) {
    const m = manifests.get(id);
    assert.ok(m, 'missing external manifest ' + id);
    assert.notEqual(m.type, 'own');
    assert.equal(m.defaultEnabled, false, id + ' external manifest must be opt-in');
  }
  const tools = {};
  for (const [id, f] of Object.entries(OWN_FACTORIES)) tools[id] = f({}, { projectDir: process.cwd() }).tools.map((t) => t.name);
  for (const n of ['index_repo', 'graph_search', 'graph_impact', 'graph_cycles']) assert.ok(tools['code-memory'].includes(n));
  for (const n of ['web_fetch', 'web_scrape', 'web_search', 'web_sitemap', 'web_robots']) assert.ok(tools.web.includes(n));
  for (const n of ['audit_manifest', 'query_osv', 'audit_package', 'scan_install_scripts', 'license_audit']) assert.ok(tools['deps-audit'].includes(n));
  for (const n of ['browser_launch', 'browser_goto', 'browser_snapshot', 'browser_screenshot', 'browser_console', 'browser_network']) assert.ok(tools['browser-own'].includes(n));
  for (const n of ['sqlite_tables', 'sqlite_schema', 'sqlite_query', 'sqlite_exec']) assert.ok(tools['sqlite-own'].includes(n));
  for (const n of ['redis_ping', 'redis_get', 'redis_scan', 'redis_command', 'redis_set']) assert.ok(tools['redis-own'].includes(n));
  for (const n of ['think_step', 'think_history', 'plan_create', 'plan_update_step']) assert.ok(tools.workflow.includes(n));
  for (const n of ['figma_get_file', 'figma_get_nodes', 'figma_export_tokens']) assert.ok(tools['figma-own'].includes(n));
  for (const n of ['stripe_balance', 'stripe_list', 'stripe_get', 'stripe_search']) assert.ok(tools['stripe-own'].includes(n));
  for (const n of ['sentry_projects', 'sentry_issues', 'sentry_issue', 'sentry_events']) assert.ok(tools['sentry-own'].includes(n));
  for (const n of ['posthog_projects', 'posthog_query', 'posthog_feature_flags']) assert.ok(tools['posthog-own'].includes(n));
  for (const n of ['k8s_context', 'k8s_get', 'k8s_describe', 'k8s_logs', 'k8s_events']) assert.ok(tools['k8s-own'].includes(n));
  for (const n of ['search_repositories', 'get_file_contents', 'list_issues', 'create_pull_request', 'list_workflows', 'get_rate_limit']) assert.ok(tools.github.includes(n));
  assert.equal(tools.github.length, new Set(tools.github).size, 'no duplicate github tools');
  for (const n of ['lsp_status', 'lsp_diagnostics', 'lsp_diagnostics_all', 'lsp_diagnostics_summary', 'lsp_workspace_diagnostics', 'lsp_document_diagnostic', 'lsp_workspace_diagnostic', 'lsp_save_document', 'lsp_will_save_edits', 'lsp_set_trace', 'lsp_restart_server', 'lsp_stop_server', 'lsp_definition', 'lsp_definition_all', 'lsp_declaration', 'lsp_type_definition', 'lsp_references', 'lsp_references_all', 'lsp_implementation', 'lsp_hover', 'lsp_hover_all', 'lsp_document_symbols', 'lsp_workspace_symbols', 'lsp_completion', 'lsp_signature_help', 'lsp_code_actions', 'lsp_prepare_rename', 'lsp_rename_preview', 'lsp_format_preview', 'lsp_range_formatting_preview', 'lsp_on_type_formatting_preview', 'lsp_find_symbol', 'lsp_rename', 'lsp_rename_file', 'lsp_create_file', 'lsp_delete_file', 'lsp_workspace_edit_apply', 'lsp_organize_imports', 'lsp_fix_all', 'lsp_format_document', 'lsp_code_action_apply', 'lsp_safe_delete', 'lsp_move_symbol', 'lsp_inline_symbol', 'lsp_call_hierarchy', 'lsp_type_hierarchy', 'lsp_inlay_hints', 'lsp_code_lens', 'lsp_folding_ranges', 'lsp_document_links', 'lsp_document_link_resolve', 'lsp_semantic_tokens', 'lsp_semantic_tokens_delta', 'lsp_semantic_tokens_range', 'lsp_document_highlights', 'lsp_selection_ranges', 'lsp_document_colors', 'lsp_color_presentation', 'lsp_linked_editing_ranges', 'lsp_inline_values', 'lsp_monikers', 'lsp_completion_resolve', 'lsp_code_action_resolve', 'lsp_code_lens_resolve', 'lsp_inlay_hint_resolve', 'lsp_workspace_symbol_resolve', 'lsp_send_configuration', 'lsp_smoke']) assert.ok(tools.lsp.includes(n));
  assert.equal(tools.lsp.length, 69);
  for (const n of ['status', 'init', 'constitution', 'specify', 'clarify', 'plan', 'tasks', 'analyze', 'checklist', 'task_update', 'implement', 'bugfix', 'assess', 'workflows', 'templates']) assert.ok(tools['spec-kit'].includes(n));
  assert.equal(tools['spec-kit'].length, 15);
});

test('new own adapters work offline: code-memory graph, deps-audit manifest, web html, workflow, sqlite, figma/stripe errors', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p38a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    // code-memory graph
    const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.js'), "import { b } from './b.js';\nfunction main(){ return b(); }\nmodule.exports = { main };\n");
    fs.writeFileSync(path.join(dir, 'b.js'), "import { a } from './a.js';\nexport function b(){ return 1; }\n");
    fs.writeFileSync(path.join(dir, 'a.test.js'), "const { main } = require('./a.js');\nmain();\n");
    const cm = OWN_FACTORIES['code-memory']({ roots: [dir] }, { projectDir: dir });
    const idx = await callParsed(cm, 'index_repo', {});
    assert.ok(idx.stats.files >= 3 && idx.stats.imports >= 2 && idx.ok);
    assert.ok((await callParsed(cm, 'graph_search', { query: 'main' })).nodes.some((n) => n.name === 'main'));
    const cyc = await callParsed(cm, 'graph_cycles', {});
    assert.ok(cyc.total >= 1 && cyc.cycles.some((c) => c.includes('a.js') && c.includes('b.js')));
    const imp = await callParsed(cm, 'graph_impact', { node: 'a.js' });
    assert.ok(imp.files.includes('a.test.js'));
    const pathRes = await callParsed(cm, 'graph_path', { from: 'b.js', to: 'a.js' });
    assert.equal(pathRes.found, true);
    const rel = await callParsed(cm, 'graph_related', { node: 'a.js' });
    assert.ok(rel.related.length >= 1);
    const st = await callParsed(cm, 'graph_stats', {});
    assert.ok(st.stats.files >= 3);

    // deps-audit manifest
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo', version: '1.0.0', scripts: { postinstall: 'node evil.js' }, dependencies: { lodahs: '^1.0.0', 'gitdep': 'git+https://example.com/x.git', 'floating': '*' } }));
    fs.writeFileSync(path.join(dir, 'requirements.txt'), 'requests==2.31.0\nunpinned-pkg\n');
    const da = OWN_FACTORIES['deps-audit']({ cwd: dir }, { projectDir: dir });
    const aud = await callParsed(da, 'audit_manifest', {});
    assert.ok(aud.dependencies >= 5);
    assert.ok(aud.issues.some((i) => i.rule === 'install-script'));
    assert.ok(aud.issues.some((i) => i.rule === 'typosquat' && i.dependency === 'lodahs'));
    assert.ok(aud.issues.some((i) => i.rule === 'remote-source'));
    assert.ok(aud.issues.some((i) => i.rule === 'unpinned' && i.dependency === 'unpinned-pkg'));
    assert.equal(licenseClass('MIT'), 'permissive');
    assert.equal(licenseClass('GPL-3.0'), 'strong-copyleft');

    // web html conversion
    const md = htmlToMarkdown('<html><head><title>Doc</title></head><body><h1>Title</h1><p>Hello <a href="https://x.test">link</a></p><script>evil()</script></body></html>');
    assert.match(md, /# Title/);
    assert.match(md, /\[link\]\(https:\/\/x\.test\)/);
    assert.ok(!md.includes('evil'));
    assert.equal(stripTags('<b>Bold</b> &amp; text'), 'Bold & text');
    const web = OWN_FACTORIES.web({ allowedDomains: [] }, { projectDir: dir });
    const blocked = await callJson(web, 'web_fetch', { url: 'http://127.0.0.1:4310/' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.body, /local\/private address blocked/);

    // workflow thinking + plan
    const wf = createWorkflowAdapter();
    const step = await callParsed(wf, 'think_step', { thought: 'First hypothesis', totalThoughts: 2 });
    assert.equal(step.step.number, 1);
    assert.match(step.guidance, /thought 2 of 2/);
    const step2 = await callParsed(wf, 'think_step', { thought: 'Verified hypothesis', thoughtNumber: 2, totalThoughts: 2, nextThoughtNeeded: false, sessionId: step.sessionId });
    assert.match(step2.guidance, /complete/);
    const hist = await callParsed(wf, 'think_history', { sessionId: step.sessionId });
    assert.equal(hist.session.steps.length, 2);
    const plan = await callParsed(wf, 'plan_create', { title: 'Upgrade MCP coverage', steps: ['Own tools', 'External manifests', 'Verify'] });
    assert.equal(plan.plan.steps.length, 3);
    const upd = await callParsed(wf, 'plan_update_step', { id: plan.plan.id, stepNumber: 1, status: 'done', note: 'done' });
    assert.equal(upd.progress.done, 1);
    assert.equal((await callParsed(wf, 'plan_list', {})).total, 1);

    // sqlite own (node:sqlite needs Node >= 22.5; skip only this block on Node 20)
    let DatabaseSync = null;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch (_) { DatabaseSync = null; }
    if (DatabaseSync) {
      const dbPath = path.join(dir, 'app.db');
      const db = new DatabaseSync(dbPath); db.exec("CREATE TABLE items(id INTEGER PRIMARY KEY, name TEXT); INSERT INTO items(name) VALUES ('x'),('y');"); db.close();
      const sq = OWN_FACTORIES['sqlite-own']({ database: dbPath }, { projectDir: dir });
      const tables = await callParsed(sq, 'sqlite_tables', { counts: true });
      assert.equal(tables.tables[0].name, 'items');
      assert.equal(tables.tables[0].rows, 2);
      const q = await callParsed(sq, 'sqlite_query', { sql: 'select * from items order by id' });
      assert.equal(q.rows, 2);
      const denied = await callJson(sq, 'sqlite_exec', { sql: "update items set name='z'", confirm: true });
      assert.equal(denied.isError, true);
      assert.match(denied.body, /writes are disabled/);
    }

    assert.deepEqual(parseRedisUrl('redis://:secret@127.0.0.1:6380/2'), { host: '127.0.0.1', port: 6380, username: '', password: 'secret', db: 2 });

    // token-required adapters fail clearly when unconfigured
    for (const [id, tool, args, re] of [
      ['figma-own', 'figma_get_file', { fileKey: 'abc' }, /FIGMA_ACCESS_TOKEN/],
      ['stripe-own', 'stripe_balance', {}, /STRIPE_SECRET_KEY/],
      ['sentry-own', 'sentry_projects', { org: 'o' }, /SENTRY_AUTH_TOKEN/],
      ['posthog-own', 'posthog_projects', {}, /POSTHOG_API_KEY/],
    ]) {
      const ad = OWN_FACTORIES[id]({}, { projectDir: dir, env: {} });
      const r = await callJson(ad, tool, args);
      assert.equal(r.isError, true, id + ' should error without token');
      assert.match(r.body, re);
    }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('Environment requirements ordering: no env required first, then set, then not set', () => {
  const html = String(PAGE);
  const m = html.match(/function envRequirementRows\(env\)\{[\s\S]*?\n\}/);
  assert.ok(m, 'envRequirementRows present');
  const fnSrc = m[0] + '; result = envRequirementRows(env);';
  const ctx2 = { env: [
    { id: 'zeta', status: 'ready', requires: [{ name: 'Z_TOKEN', set: false }] },
    { id: 'alpha', status: 'ready', requires: [] },
    { id: 'beta', status: 'ready', requires: [{ name: 'B_TOKEN', set: true }, { name: 'B_KEY', set: false }] },
    { id: 'gamma', status: 'disabled', requires: [] },
  ] };
  vm.runInNewContext(fnSrc, ctx2);
  const seq = ctx2.result.map((r) => r.adapter + (r.envName ? ':' + r.envName : ''));
  assert.deepEqual(seq, ['alpha', 'gamma', 'beta:B_TOKEN', 'beta:B_KEY', 'zeta:Z_TOKEN']);
  assert.deepEqual(ctx2.result.map((r) => r.group), [0, 0, 1, 2, 2]);
  for (const needle of ['id="envSummary"', 'no env · ', 'data-env-group="none"', 'envRequirementRows']) assert.ok(html.includes(needle) || m[0].includes(needle), 'env UI missing ' + needle);
});

test('Resources & prompts: own-first catalog metadata, sanitized capped descriptions, scope filtering, pagination and UI', async () => {
  assert.equal(sanitizeResourceText('  a\n\tb   c  ', 10), 'a b c');
  assert.equal(sanitizeResourceText('x'.repeat(50), 20).length, 20);
  assert.ok(sanitizeResourceText('x'.repeat(500), RESOURCE_DESC_MAX).endsWith('…'));

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p38r-'));
  const prev = process.env.MARINA_HOME; const prevUP = process.env.USERPROFILE; const prevH = process.env.HOME;
  process.env.MARINA_HOME = home; process.env.USERPROFILE = home; process.env.HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  // Two skills with canonical duplicate ids (underscore vs hyphen) -> one own resource.
  for (const id of ['dup_skill', 'dup-skill']) {
    fs.mkdirSync(path.join(dir, '.claude', 'skills', id), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'skills', id, 'SKILL.md'), '---\nname: ' + id + '\ndescription: ' + 'Long description '.repeat(30) + '\n---\nbody\n');
  }
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { skills: { enabled: true }, memory: { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const all = await (await fetch(dash.url + '/api/resources')).json();
    const skillRes = all.resources.filter((r) => r.adapter === 'skills');
    const dupRes = skillRes.filter((r) => r.uri.includes('dup'));
    assert.equal(dupRes.length, 2, 'distinct skill ids are listed separately');
    assert.ok(all.total >= 2 && all.total === all.resources.length);
    assert.ok(all.resources.every((r) => r.own === true && r.adapter === 'skills'));
    assert.ok(all.resources.every((r) => r.description.length <= RESOURCE_DESC_MAX));
    assert.equal(all.allTotal, all.total);
    assert.equal(all.hidden, 0);
    const own = await (await fetch(dash.url + '/api/resources?scope=own&limit=1&offset=0')).json();
    assert.equal(own.scope, 'own');
    assert.equal(own.resources.length, 1);
    assert.ok(Array.isArray(own.adapters) && own.adapters.some((a) => a.adapter === 'skills' && a.own === true));
    const old = await (await fetch(dash.url + '/api/resources?scope=external')).json();
    assert.equal(old.total, 0);
    const prompts = await (await fetch(dash.url + '/api/prompts?scope=own')).json();
    assert.ok(prompts.prompts.every((p) => p.own === true));

    const html = String(PAGE);
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-resources-p38.js' }));
    for (const needle of ['id="resSearch"', 'id="resAdapterFilter"', 'id="resShowExternal"', 'id="resPager"', 'function renderResources(', 'RES_STATE', '/api/resources?scope=', '/api/prompts?scope=', 'external hidden']) {
      assert.ok(html.includes(needle) || script.includes(needle), 'resources UI missing ' + needle);
    }
    assert.ok(script.includes('resShowExternal'));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    if (prevUP == null) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUP;
    if (prevH == null) delete process.env.HOME; else process.env.HOME = prevH;
    rmDir(home);
  }
});
