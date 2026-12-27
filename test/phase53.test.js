'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { PAGE } = require('../src/dashboardPage');

const html = String(PAGE);
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

test('Beginner UX: Start here section, plain-language workflows, glossary, agent connection help and auto "New to this?" guides in every section', () => {
  assert.doesNotThrow(() => new (require('node:vm').Script)(script), 'dashboard script parses');
  assert.ok(!script.includes('`'), 'dashboard inline script avoids template literals in CSP-safe page source');

  // Sidebar nav + topbar help entry, Start here section and its UI surface
  for (const needle of [
    'href="#sec-start"', 'data-nav="sec-start"', 'Need Help!', '<div class="nav-group">Help</div>', 'id="helpBtn"',
    'id="sec-start"', 'Coding with agents, made simple', 'id="startStatusCard"',
    'id="startProject"', 'id="startTools"', 'id="startLsp"', 'id="startModes"',
    'id="startContext"', 'id="startWorkflows"', 'id="glossaryList"', 'id="glossarySearch"',
    'id="startRefresh"', 'data-start-action="connect"', 'data-start-tool="workspace_get_current_config"',
    'data-goto="sec-workspace"', 'data-goto="sec-lsp"', 'data-goto="sec-tools"',
  ]) assert.ok(html.includes(needle), 'missing Start here UI: ' + needle);

  // CSS for newbie UI
  for (const cls of ['.newbie-help', '.start-status-grid', '.start-steps', '.workflow-grid', '.workflow-card', '.workflow-prompt', '.glossary-grid', '.glossary-item']) {
    assert.ok(html.includes(cls), 'missing CSS ' + cls);
  }

  // Main content order matches the sidebar: Overview first, Need Help!/Start here last
  const sectionIds = [...html.matchAll(/<section class="section" id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(sectionIds[0], 'sec-overview', 'Overview is the first main section');
  assert.equal(sectionIds[sectionIds.length - 1], 'sec-start', 'Need Help!/Start here section is last');
  // Sidebar Need Help! link sits at the bottom (Help group, after Audit log) and palette registers it
  assert.ok(html.indexOf('href="#sec-audit"') >= 0 && html.indexOf('href="#sec-start"') > html.indexOf('href="#sec-audit"'), 'Need Help! must be in the bottom Help group after Audit log');
  assert.match(script, /id:'sec-start',label:'Need Help! \(Start here\)'/);

  // Auto-injected plain-language help for every management section
  const guideIds = ['sec-overview', 'sec-memory', 'sec-workspace', 'sec-adapters', 'sec-lsp', 'sec-tools', 'sec-resources', 'sec-ecosystem', 'sec-spec-kit', 'sec-usage', 'sec-policy', 'sec-secrets', 'sec-audit'];
  for (const id of guideIds) assert.ok(script.includes('"' + id + '":{title:'), 'missing beginner guide for ' + id);
  for (const needle of ['const NEWBIE_SECTION_GUIDES=', 'function injectSectionHelp()', 'New to this? ', 'newbie-help-body', 'data-glossary="', 'function openGlossaryTerm(term)']) {
    assert.ok(script.includes(needle), 'missing beginner help implementation: ' + needle);
  }
  assert.equal((script.match(/"sec-[a-z-]+":\{title:/g) || []).length, guideIds.length, 'all 13 sections have beginner guide entries');

  // Coding workflows for agents: plain-language tasks, prompts and tool shortcuts
  for (const w of ['Understand a project', 'Find a bug or risky code', 'Rename or move code safely', 'Understand errors in a file', 'Run tests and quality checks', 'Review changes before committing', 'Plan a bigger task']) {
    assert.ok(script.includes('title:"' + w + '"'), 'missing workflow ' + w);
  }
  for (const t of ['semantic_index_project', 'bug_hunter_scan', 'lsp_find_symbol', 'lsp_diagnostics', 'dev_tools_run_npm_test', 'git_own_status', 'workflow_plan_create']) {
    assert.ok(script.includes('"' + t + '"'), 'missing workflow tool ' + t);
  }
  for (const needle of ['function renderStartWorkflows()', 'function renderGlossary()', 'function loadStartInfo()', 'function openStartTool(name)', 'function openAgentConnectModal()', 'data-copy-text="', 'Copy prompt', 'Tools to try:', 'MODE_PLAIN', 'Interactive', 'asks before risky actions']) {
    if (needle === 'Interactive' || needle === 'asks before risky actions') {
      assert.ok(script.includes(needle.replace('Interactive', 'interactive')), 'missing plain mode text: ' + needle);
    } else {
      assert.ok(script.includes(needle), 'missing workflow helper: ' + needle);
    }
  }

  // Glossary terms and plain-language explanations
  for (const term of ['Agent', 'MCP (Model Context Protocol)', 'Tool', 'Adapter', 'LSP / Language Server', 'Diagnostics', 'Refactor', 'Preview / Apply', 'Mode', 'Policy', 'Confirmation', 'Project / Workspace', 'Memory', 'Prompt', 'Resource', 'Audit log', 'Playground', 'Managed install', 'Release asset', 'Environment variable / Secret']) {
    assert.ok(script.includes('term:"' + term + '"'), 'missing glossary term ' + term);
  }
  assert.match(script, /GLOSSARY\.filter\(function\(g\)/);

  // Agent connection help content
  for (const needle of ['Connect an agent to Marina', 'OpenCode', 'marina export claude', 'marina export generic', 'marina mcp --http', 'semantic_index_project', 'Nothing happens silently']) {
    assert.ok(script.includes(needle), 'missing agent connection help: ' + needle);
  }

  // Start info refreshes with the dashboard and after mode changes
  assert.ok(script.includes('loadStartInfo();\nrenderStartSection')
    || (script.includes('renderStartSection();') && script.includes('injectSectionHelp();') && script.includes('loadStartInfo();')),
    'start section initialises on load');
  assert.ok(script.includes('loadResourcesPrompts(),loadLspPage(),loadStartInfo()'), 'Refresh reloads Start here summary');
  assert.ok(script.includes('loadResourcesPrompts();loadConfigView();loadAppSettings();loadStartInfo();'), 'mode changes refresh Start here summary');
});

test('CLI help speaks plain language for beginners', () => {
  const bin = path.join(__dirname, '..', 'bin', 'marina.js');
  const out = execFileSync(process.execPath, [bin, 'help'], { encoding: 'utf8', timeout: 15000 });
  for (const needle of [
    'New to Marina? Start with these 3 steps:',
    'marina start',
    'Click "Start here" in the dashboard for plain-language help and a glossary.',
    'marina export opencode',
    'marina export claude',
    'Use Marina tools to explain this project. Do not edit files yet.',
    'interactive mode asks before risky actions; planning mode is read-only (deny-list based); editing allows changes.',
    'No admin rights are needed for built-in tools',
  ]) assert.ok(out.includes(needle), 'CLI help missing: ' + needle);
});

test('Interactive mode confirmation covers filesystem helper aliases and semantic mutators consistently', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const { Marina } = require('../src/router');
  const presets = require('../src/presets');
  for (const [adapter, tool] of [
    ['filesystem', 'create_text_file'], ['filesystem', 'replace_content'], ['filesystem', 'replace_lines'],
    ['filesystem', 'insert_at_line'], ['filesystem', 'delete_lines'], ['filesystem', 'replace_in_files'],
    ['filesystem', 'create_directory'], ['semantic', 'replace_symbol_body'], ['semantic', 'insert_before_symbol'],
    ['semantic', 'insert_after_symbol'], ['semantic', 'safe_delete_symbol'], ['semantic', 'inline_symbol'],
  ]) {
    assert.equal(presets.modeRequiresConfirm('interactive', adapter, tool), true, adapter + '_' + tool + ' must ask before writing');
    assert.equal(presets.isToolDisabledByMode('planning', adapter, tool), true, adapter + '_' + tool + ' must be denied in planning');
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p53-confirm-'));
  const marina = new Marina({
    projectDir: dir, mode: 'interactive',
    adapters: { filesystem: { enabled: true, roots: [dir] }, semantic: { enabled: true, roots: [dir], allowWrite: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { projectDir: dir, log: () => {} });
  try {
    await marina.init();
    const target = path.join(dir, 'hello.txt');
    const blocked = await marina.call('filesystem_create_text_file', { path: target, content: 'hello' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /Confirmation required/);
    assert.equal(fs.existsSync(target), false, 'unconfirmed write must not touch disk');
    const ok = await marina.call('filesystem_create_text_file', { path: target, content: 'hello', __confirm: true });
    assert.ok(!ok.isError, ok.content && ok.content[0] && ok.content[0].text);
    assert.equal(fs.readFileSync(target, 'utf8'), 'hello');
    const jsFile = path.join(dir, 'sample.js');
    fs.writeFileSync(jsFile, 'function alpha() {\n  return 1;\n}\n', 'utf8');
    const semBlocked = await marina.call('semantic_replace_symbol_body', { name: 'alpha', body: 'function alpha() {\n  return 2;\n}' });
    assert.equal(semBlocked.isError, true);
    assert.match(semBlocked.content[0].text, /Confirmation required/);
    assert.match(fs.readFileSync(jsFile, 'utf8'), /return 1;/);
    const semOk = await marina.call('semantic_replace_symbol_body', { name: 'alpha', body: 'function alpha() {\n  return 2;\n}', dryRun: false, __confirm: true });
    assert.ok(!semOk.isError, semOk.content && semOk.content[0] && semOk.content[0].text);
    assert.match(fs.readFileSync(jsFile, 'utf8'), /return 2;/);
  } finally {
    marina.stop();
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); } catch (_) { /* ignore */ }
  }
});

test('Powerful coding tools: git_blame ranges + package.json script discovery/validation + mode gating', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { spawnSync } = require('node:child_process');
  const { OWN_FACTORIES } = require('../src/own');
  const presets = require('../src/presets');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p53-giant-'));
  try {
    fs.writeFileSync(path.join(dir, 'app.js'), 'function demo() {\n  return 42;\n}\nmodule.exports = { demo };\n', 'utf8');
    const git = (args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true });
    git(['init', '-q']);
    git(['config', 'user.email', 'e2e@example.com']);
    git(['config', 'user.name', 'Marina E2E']);
    git(['add', 'app.js']);
    const commit = git(['-c', 'user.email=e2e@example.com', '-c', 'user.name=Marina E2E', 'commit', '-q', '-m', 'initial commit']);
    assert.equal(commit.status, 0, commit.stderr);
    const tag = git(['tag', 'v1.0']);
    assert.equal(tag.status, 0, tag.stderr);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'second\n', 'utf8');
    git(['add', 'notes.txt']);
    const commit2 = git(['-c', 'user.email=e2e@example.com', '-c', 'user.name=Marina E2E', 'commit', '-q', '-m', 'second commit']);
    assert.equal(commit2.status, 0, commit2.stderr);
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'giant-fixture', version: '1.0.0', scripts: { test: "node -e \"console.log('PKG-SCRIPT-OK')\"", 'hello:world': 'node -e "console.log(42)"' } }, null, 2), 'utf8');
    const gitAdapter = OWN_FACTORIES['git-own']({ cwd: dir }, { projectDir: dir });
    const blameTool = gitAdapter.tools.find((t) => t.name === 'git_blame');
    assert.ok(blameTool, 'git_blame tool exists');
    const blame = await blameTool.handler({ path: 'app.js', startLine: 1, endLine: 1 });
    assert.ok(!blame.isError, blame.content && blame.content[0] && blame.content[0].text);
    assert.match(blame.content[0].text, /function demo\(\)/);
    assert.match(blame.content[0].text, /Marina E2E|initial commit|\^/);
    const blameRange = await blameTool.handler({ path: 'app.js', line: 2 });
    assert.ok(!blameRange.isError);
    assert.match(blameRange.content[0].text, /return 42/);
    const badRange = await blameTool.handler({ path: 'app.js', startLine: 3, endLine: 1 });
    assert.equal(badRange.isError, true);
    assert.match(badRange.content[0].text, /line range must be positive integers/);
    const gitTool = (name) => gitAdapter.tools.find((t) => t.name === name);
    for (const n of ['git_ls_files', 'git_tags', 'git_stash_list', 'git_merge_base', 'git_diff_refs']) assert.ok(gitTool(n), n + ' exists');
    const ls = await gitTool('git_ls_files').handler({});
    assert.match(ls.content[0].text, /# 2 tracked files/);
    assert.match(ls.content[0].text, /app\.js/);
    assert.match(ls.content[0].text, /notes\.txt/);
    const lsPath = await gitTool('git_ls_files').handler({ path: 'notes.txt' });
    assert.match(lsPath.content[0].text, /# 1 tracked file/);
    assert.match(lsPath.content[0].text, /notes\.txt/);
    assert.doesNotMatch(lsPath.content[0].text, /app\.js/);
    const lsPat = await gitTool('git_ls_files').handler({ pattern: 'APP' });
    assert.match(lsPat.content[0].text, /app\.js/);
    const tagsOut = await gitTool('git_tags').handler({});
    assert.match(tagsOut.content[0].text, /v1\.0/);
    const stashOut = await gitTool('git_stash_list').handler({});
    assert.match(stashOut.content[0].text, /\(no stashes\)/);
    const mb = await gitTool('git_merge_base').handler({ a: 'HEAD~1', b: 'HEAD' });
    assert.match(mb.content[0].text, /^[0-9a-f]{7,40}$/);
    const mbBad = await gitTool('git_merge_base').handler({ a: '--bad', b: 'HEAD' });
    assert.equal(mbBad.isError, true);
    const diffRefs = await gitTool('git_diff_refs').handler({ base: 'HEAD~1', head: 'HEAD', stat: true });
    assert.match(diffRefs.content[0].text, /notes\.txt/);
    const diffBad = await gitTool('git_diff_refs').handler({ base: '--bad' });
    assert.equal(diffBad.isError, true);
    for (const n of ['git_remotes', 'git_worktrees', 'git_show_file', 'git_branch_info', 'git_diff_name_status']) assert.ok(gitTool(n), n + ' exists');
    const wts = JSON.parse((await gitTool('git_worktrees').handler({})).content[0].text);
    assert.equal(wts.count, 1);
    assert.ok(wts.worktrees[0].head);
    const remotesOut = await gitTool('git_remotes').handler({});
    assert.match(remotesOut.content[0].text, /\(no remotes\)/);
    const sf = await gitTool('git_show_file').handler({ path: 'app.js', line: 1 });
    assert.match(sf.content[0].text, /function demo/);
    const sfOld = await gitTool('git_show_file').handler({ ref: 'HEAD~1', path: 'app.js' });
    assert.match(sfOld.content[0].text, /function demo/);
    const sfBad = await gitTool('git_show_file').handler({ path: 'app.js', startLine: 4, endLine: 2 });
    assert.equal(sfBad.isError, true);
    const bi = JSON.parse((await gitTool('git_branch_info').handler({})).content[0].text);
    assert.equal(bi.ok, true);
    assert.ok(bi.commit);
    const ns = await gitTool('git_diff_name_status').handler({ base: 'HEAD~1', head: 'HEAD' });
    assert.match(ns.content[0].text, /notes\.txt/);
    for (const n of ['git_file_history', 'git_search_commits', 'git_describe', 'git_reflog']) assert.ok(gitTool(n), n + ' exists');
    const fh = await gitTool('git_file_history').handler({ path: 'app.js' });
    assert.match(fh.content[0].text, /initial commit/);
    const fhNotes = await gitTool('git_file_history').handler({ path: 'notes.txt' });
    assert.match(fhNotes.content[0].text, /second commit/);
    const sc = await gitTool('git_search_commits').handler({ text: 'return 42' });
    assert.match(sc.content[0].text, /initial commit/);
    const scBad = await gitTool('git_search_commits').handler({ text: '--evil' });
    assert.equal(scBad.isError, true);
    const desc = await gitTool('git_describe').handler({});
    assert.match(desc.content[0].text.trim(), /v1\.0-1-g[0-9a-f]+/);
    const rl = await gitTool('git_reflog').handler({ limit: 3 });
    assert.match(rl.content[0].text, /HEAD@/);
    const cf = await gitTool('git_commit_files').handler({ ref: 'HEAD' });
    assert.match(cf.content[0].text, /notes\.txt/);
    const bl = JSON.parse((await gitTool('git_branch_list').handler({})).content[0].text);
    assert.equal(bl.ok, true);
    assert.ok(bl.current);
    assert.ok(bl.branches.some((b) => b.branch === bl.current && b.current === true));
    assert.equal((await gitTool('git_stash_show').handler({})).isError, true);
    assert.equal((await gitTool('git_stash_show').handler({ index: -1 })).isError, true);
    const lt = await gitTool('git_ls_tree').handler({ ref: 'HEAD', recursive: true });
    assert.match(lt.content[0].text, /notes\.txt/);
    const lr = await gitTool('git_log_range').handler({ from: 'HEAD~1', to: 'HEAD' });
    assert.match(lr.content[0].text, /second commit/);
    fs.writeFileSync(path.join(dir, 'app.js'), 'staged change\n', 'utf8');
    git(['add', 'app.js']);
    fs.writeFileSync(path.join(dir, 'app.js'), 'unstaged change\n', 'utf8');
    const sf2 = JSON.parse((await gitTool('git_status_files').handler({})).content[0].text);
    assert.equal(sf2.ok, true);
    assert.ok(sf2.branch);
    assert.ok(sf2.staged.some((e) => e.path === 'app.js'));
    assert.ok(sf2.unstaged.some((e) => e.path === 'app.js'));
    assert.ok(sf2.untracked.includes('package.json'));
    const dupBlock = 'function normalizeTotal(items) {\n  let total = 0;\n  for (const item of items) {\n    total += item.amount;\n  }\n  return total;\n}\n';
    fs.writeFileSync(path.join(dir, 'dup-one.js'), dupBlock + '\nconst oneOnly = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'dup-two.js'), 'const twoOnly = 2;\n' + dupBlock, 'utf8');
    const codeToolsAdapter = OWN_FACTORIES['code-tools']({ roots: [dir] }, { projectDir: dir });
    const dupTool = codeToolsAdapter.tools.find((t) => t.name === 'find_duplicate_blocks');
    assert.ok(dupTool, 'find_duplicate_blocks tool exists');
    const dupOut = (await dupTool.handler({ path: dir, minLines: 6 })).content[0].text;
    assert.match(dupOut, /2x block/);
    assert.match(dupOut, /dup-one\.js/);
    assert.match(dupOut, /dup-two\.js/);
    const dupClean = (await dupTool.handler({ path: path.join(dir, 'notes.txt'), minLines: 6 })).content[0].text;
    assert.match(dupClean, /no duplicate blocks found/);
    const workflowAdapter = OWN_FACTORIES.workflow({}, { projectDir: dir });
    const planTool = workflowAdapter.tools.find((t) => t.name === 'plan_create');
    const progressTool = workflowAdapter.tools.find((t) => t.name === 'plan_progress');
    const planUpdateTool = workflowAdapter.tools.find((t) => t.name === 'plan_update_step');
    assert.ok(planTool && progressTool && planUpdateTool, 'workflow plan tools exist');
    const createdPlan = JSON.parse((await planTool.handler({ title: 'Pass10 plan', steps: ['step one', 'step two', 'step three'] })).content[0].text).plan;
    await planUpdateTool.handler({ id: createdPlan.id, stepNumber: 1, status: 'done' });
    const progress = JSON.parse((await progressTool.handler({ id: createdPlan.id })).content[0].text);
    assert.equal(progress.ok, true);
    assert.equal(progress.total, 3);
    assert.equal(progress.done, 1);
    assert.equal(progress.percent, 33);
    assert.equal(progress.status, 'in_progress');
    assert.equal(progress.nextStep.number, 2);
    assert.equal((await progressTool.handler({ id: 'plan_missing' })).isError, true);
    const simBase = 'function alpha() {\n  const x = 1;\n  const y = 2;\n  return x + y;\n}\nfunction beta() {\n  return alpha();\n}\n';
    fs.writeFileSync(path.join(dir, 'sim-a.js'), simBase + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'sim-b.js'), simBase.replace('x + y', 'x + y + 0') + '\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'sim-other.js'), 'print("totally different")\nfor i in range(3):\n    print(i)\n', 'utf8');
    const simTool = codeToolsAdapter.tools.find((t) => t.name === 'find_similar_files');
    assert.ok(simTool, 'find_similar_files tool exists');
    const simOut = (await simTool.handler({ path: dir, threshold: 0.5 })).content[0].text;
    assert.match(simOut, /sim-a\.js <-> sim-b\.js/);
    assert.doesNotMatch(simOut, /sim-other\.js/);
    const fileToolsAdapter = OWN_FACTORIES['file-tools']({ roots: [dir] }, { projectDir: dir });
    const compareTool = fileToolsAdapter.tools.find((t) => t.name === 'compare_files');
    assert.ok(compareTool, 'compare_files tool exists');
    fs.writeFileSync(path.join(dir, 'cmp-v1.txt'), 'line one\nline two\nline three\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'cmp-v2.txt'), 'line one\nline TWO changed\nline three\nline four\n', 'utf8');
    const cmpOut = (await compareTool.handler({ pathA: path.join(dir, 'cmp-v1.txt'), pathB: path.join(dir, 'cmp-v2.txt') })).content[0].text;
    assert.match(cmpOut, /# compare: \+2 -1 =2/);
    assert.match(cmpOut, /- A:2: line two/);
    assert.match(cmpOut, /\+ B:4: line four/);
    const cmpSame = (await compareTool.handler({ pathA: path.join(dir, 'cmp-v1.txt'), pathB: path.join(dir, 'cmp-v1.txt') })).content[0].text;
    assert.match(cmpSame, /files identical/);
    assert.equal((await compareTool.handler({ pathA: path.join(dir, 'cmp-v1.txt'), pathB: path.join(os.tmpdir(), 'outside-cmp.txt') })).isError, true);
    fs.writeFileSync(path.join(dir, '.env.example'), '# comment\nAPI_URL=https://example.invalid\nSECRET_KEY=super-secret-value-should-not-leak\nexport EMPTY_VAR=\n', 'utf8');
    const devAdapterPass11 = OWN_FACTORIES['dev-tools']({ cwd: dir }, { projectDir: dir });
    const envKeysTool = devAdapterPass11.tools.find((t) => t.name === 'list_env_keys');
    assert.ok(envKeysTool, 'list_env_keys tool exists');
    const envKeys = JSON.parse((await envKeysTool.handler({})).content[0].text);
    assert.equal(envKeys.count, 3);
    assert.ok(envKeys.keys.some((k) => k.name === 'API_URL' && k.hasValue === true));
    assert.ok(envKeys.keys.some((k) => k.name === 'EMPTY_VAR' && k.hasValue === false));
    assert.doesNotMatch(JSON.stringify(envKeys), /super-secret-value-should-not-leak/);
    const dbAdapterPass11 = OWN_FACTORIES['db-query']({ url: 'postgres://u:p@127.0.0.1:1/db' }, { projectDir: dir, env: {} });
    const indexesTool = dbAdapterPass11.tools.find((t) => t.name === 'indexes');
    assert.ok(indexesTool, 'db indexes tool exists');
    assert.match((await indexesTool.handler({ schema: 'bad-name!' })).content[0].text, /invalid schema name/);
    const showCommit = JSON.parse((await gitTool('git_show_commit').handler({ ref: 'HEAD' })).content[0].text);
    assert.equal(showCommit.ok, true);
    assert.equal(showCommit.subject, 'second commit');
    assert.ok(showCommit.files.some((f) => f.path === 'notes.txt'));
    assert.ok(showCommit.commit);
    const memAdapter = OWN_FACTORIES.memory({}, { projectDir: dir });
    const memSaveTool = memAdapter.tools.find((t) => t.name === 'memory_save');
    const memStatsTool = memAdapter.tools.find((t) => t.name === 'memory_stats');
    const memDeleteTool = memAdapter.tools.find((t) => t.name === 'memory_delete');
    assert.ok(memSaveTool && memStatsTool && memDeleteTool, 'memory tools exist');
    const savedNote = JSON.parse((await memSaveTool.handler({ title: 'Pass11 note', content: 'pass11 memory content', tags: ['pass11'] })).content[0].text);
    const memStats = JSON.parse((await memStatsTool.handler({})).content[0].text);
    assert.equal(memStats.ok, true);
    assert.ok(memStats.count >= 1);
    assert.ok(memStats.tags.pass11 >= 1);
    assert.ok(memStats.totalChars > 0);
    await memDeleteTool.handler({ id: savedNote.id });
    git(['tag', '-a', 'v1.1', '-m', 'Release one-one']);
    const tagInfoTool = gitAdapter.tools.find((t) => t.name === 'git_tag_info');
    assert.ok(tagInfoTool, 'git_tag_info tool exists');
    const tagInfo = JSON.parse((await tagInfoTool.handler({ tag: 'v1.1' })).content[0].text);
    assert.equal(tagInfo.ok, true);
    assert.equal(tagInfo.type, 'tag');
    assert.equal(tagInfo.annotated, true);
    assert.equal(tagInfo.subject, 'Release one-one');
    assert.ok(tagInfo.target);
    const lightweightTag = JSON.parse((await tagInfoTool.handler({ tag: 'v1.0' })).content[0].text);
    assert.equal(lightweightTag.type, 'commit');
    assert.equal(lightweightTag.annotated, false);
    assert.equal((await tagInfoTool.handler({ tag: 'no-such-tag' })).isError, true);
    assert.match((await tagInfoTool.handler({ tag: 'no-such-tag' })).content[0].text, /tag not found/);
    fs.writeFileSync(path.join(dir, 'impact-lib.js'), 'function demo() {\n  return 42;\n}\nmodule.exports = { demo };\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'impact-user.js'), 'const { demo } = require("./impact-lib.js");\nconst v = demo();\n', 'utf8');
    const semAdapter = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const impactTool = semAdapter.tools.find((t) => t.name === 'impact_analysis');
    assert.ok(impactTool, 'impact_analysis tool exists');
    const impact = JSON.parse((await impactTool.handler({ path: 'impact-lib.js' })).content[0].text);
    assert.equal(impact.ok, true);
    assert.ok(impact.symbols.some((x) => x.name === 'demo'));
    assert.ok(impact.referencingFiles.some((f) => f.path === 'impact-user.js' && f.occurrences >= 2));
    assert.equal((await impactTool.handler({ path: 'nope.js' })).isError, true);
    const csAdapter = OWN_FACTORIES['context-stats']({ roots: [dir] }, { projectDir: dir });
    const estTool = csAdapter.tools.find((t) => t.name === 'estimate_tokens');
    assert.ok(estTool, 'estimate_tokens tool exists');
    const est = JSON.parse((await estTool.handler({ path: dir })).content[0].text);
    assert.equal(est.ok, true);
    assert.ok(est.files >= 1);
    assert.ok(est.tokens > 0);
    assert.ok(est.topFiles.length > 0);
    assert.ok(est.byExtension['.js'] && est.byExtension['.js'].tokens > 0);
    const litePath = path.join(dir, 'pass12.db');
    let DatabaseSync = null;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch (_) { DatabaseSync = null; }
    if (DatabaseSync) {
      const lite = new DatabaseSync(litePath);
      lite.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT); CREATE UNIQUE INDEX idx_users_email ON users(email);');
      lite.close();
      const liteAdapter = OWN_FACTORIES['sqlite-own']({ database: litePath }, { projectDir: dir });
      const liteIndexesTool = liteAdapter.tools.find((t) => t.name === 'sqlite_indexes');
      assert.ok(liteIndexesTool, 'sqlite_indexes tool exists');
      const liteIndexes = JSON.parse((await liteIndexesTool.handler({ database: litePath })).content[0].text);
      assert.equal(liteIndexes.ok, true);
      assert.ok(liteIndexes.indexes.some((i) => i.name === 'idx_users_email' && i.unique === true && i.columns.includes('email')));
    }
    const http = require('node:http');
    const rssSrv = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/rss+xml' });
      res.end('<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><item><title>Item One</title><link>https://example.com/one</link><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate><description>First &amp; item</description></item><item><title>Item Two</title><link>https://example.com/two</link><pubDate>Tue, 02 Jan 2024 00:00:00 GMT</pubDate><description>Second</description></item></channel></rss>');
    });
    await new Promise((r) => rssSrv.listen(0, '127.0.0.1', r));
    try {
      const webAdapter = OWN_FACTORIES.web({ allowLocal: true, allowedDomains: ['127.0.0.1'] }, { projectDir: dir });
      const rssTool = webAdapter.tools.find((t) => t.name === 'web_rss_feed');
      assert.ok(rssTool, 'web_rss_feed tool exists');
      const rss = JSON.parse((await rssTool.handler({ url: 'http://127.0.0.1:' + rssSrv.address().port + '/feed.xml' })).content[0].text);
      assert.equal(rss.ok, true);
      assert.equal(rss.total, 2);
      assert.equal(rss.items[0].title, 'Item One');
      assert.equal(rss.items[1].link, 'https://example.com/two');
    } finally {
      await new Promise((r) => rssSrv.close(r));
    }
    const browserAdapter = OWN_FACTORIES['browser-own']({ allowDataUrls: true }, { projectDir: dir });
    const bFind = (n) => browserAdapter.tools.find((t) => t.name === n);
    const bStatus = JSON.parse((await bFind('browser_status').handler({})).content[0].text);
    if (bStatus.available && typeof WebSocket === 'undefined') {
      await assert.rejects(() => bFind('browser_launch').handler({}), /global WebSocket/, 'Node <22 without --experimental-websocket must fail with a clear error, not a ReferenceError');
    }
    if (bStatus.available && typeof WebSocket !== 'undefined') {
      await bFind('browser_launch').handler({});
      try {
        await bFind('browser_goto').handler({ url: 'data:text/html,' + encodeURIComponent('<title>Pass12</title><p id="msg">hello-marina-wait</p>') });
        const waited = JSON.parse((await bFind('browser_wait_for').handler({ text: 'hello-marina-wait', timeoutMs: 8000 })).content[0].text);
        assert.equal(waited.found, true);
        const waitedSel = JSON.parse((await bFind('browser_wait_for').handler({ selector: '#msg', text: 'hello-marina', timeoutMs: 8000 })).content[0].text);
        assert.equal(waitedSel.found, true);
        const waitedMissing = JSON.parse((await bFind('browser_wait_for').handler({ selector: '#missing-xyz', timeoutMs: 600 })).content[0].text);
        assert.equal(waitedMissing.found, false);
        assert.equal((await bFind('browser_wait_for').handler({})).isError, true);
        const viewport = JSON.parse((await bFind('browser_set_viewport').handler({ width: 800, height: 600 })).content[0].text);
        assert.equal(viewport.ok, true);
        assert.equal(viewport.innerWidth, 800);
        assert.equal(viewport.innerHeight, 600);
      } finally {
        await bFind('browser_close').handler({});
      }
    }
    const fsAdapter13 = OWN_FACTORIES.filesystem({ roots: [dir] }, { projectDir: dir });
    const waitFileTool = fsAdapter13.tools.find((t) => t.name === 'wait_for_file');
    assert.ok(waitFileTool, 'wait_for_file tool exists');
    const waitedExists = JSON.parse((await waitFileTool.handler({ path: path.join(dir, 'app.js'), timeoutMs: 1000 })).content[0].text);
    assert.equal(waitedExists.exists, true);
    const waitedMissing = JSON.parse((await waitFileTool.handler({ path: path.join(dir, 'never-created.txt'), timeoutMs: 600, intervalMs: 100 })).content[0].text);
    assert.equal(waitedMissing.exists, false);
    assert.ok(waitedMissing.waitedMs >= 600);
    const branchContainsTool = gitAdapter.tools.find((t) => t.name === 'git_branch_contains');
    assert.ok(branchContainsTool, 'git_branch_contains tool exists');
    const bcOut = JSON.parse((await branchContainsTool.handler({ ref: 'HEAD' })).content[0].text);
    assert.equal(bcOut.ok, true);
    assert.ok(bcOut.branches.length >= 1);
    assert.ok(bcOut.branches.some((b) => b.current === true));
    fs.writeFileSync(path.join(dir, 'srcmod.js'), 'module.exports = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'srcmod.test.js'), 'test\n', 'utf8');
    const findTestTool = devAdapterPass11.tools.find((t) => t.name === 'find_test_file');
    assert.ok(findTestTool, 'find_test_file tool exists');
    const foundTests = JSON.parse((await findTestTool.handler({ path: path.join(dir, 'srcmod.js') })).content[0].text);
    assert.ok(foundTests.found.some((p) => p.endsWith('srcmod.test.js')));
    const ghostTests = JSON.parse((await findTestTool.handler({ path: path.join(dir, 'ghost.js') })).content[0].text);
    assert.deepEqual(ghostTests.found, []);
    fs.writeFileSync(path.join(dir, 'package-lock.json'), JSON.stringify({ name: 'p13', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'p13' }, 'node_modules/left-pad': { version: '1.3.0', integrity: 'sha512-x', hasInstallScript: true }, 'node_modules/foo': { version: '2.0.0' } } }), 'utf8');
    const depsAdapter13 = OWN_FACTORIES['deps-audit']({ cwd: dir }, { projectDir: dir });
    const lockTool = depsAdapter13.tools.find((t) => t.name === 'audit_lockfile');
    assert.ok(lockTool, 'audit_lockfile tool exists');
    const lockRes = JSON.parse((await lockTool.handler({})).content[0].text);
    assert.equal(lockRes.ok, true);
    assert.equal(lockRes.total, 2);
    assert.equal(lockRes.withIntegrity, 1);
    assert.equal(lockRes.integrityPct, 50);
    assert.deepEqual(lockRes.withInstallScripts, ['left-pad']);
    assert.equal((await lockTool.handler({ path: '../outside.json' })).isError, true);
    const redisAdapter13 = OWN_FACTORIES['redis-own']({}, { projectDir: dir });
    const memUsageTool = redisAdapter13.tools.find((t) => t.name === 'memory_usage');
    assert.ok(memUsageTool, 'redis memory_usage tool exists');
    const memUsageRes = await memUsageTool.handler({ key: 'verify-key' });
    const memUsageText = memUsageRes.content[0].text;
    assert.ok(memUsageRes.isError ? /redis/i.test(memUsageText) : /result/.test(memUsageText));
    const fakeFlutter13 = path.join(dir, process.platform === 'win32' ? 'fake-flutter13.cmd' : 'fake-flutter13');
    if (process.platform === 'win32') fs.writeFileSync(fakeFlutter13, '@echo off\r\necho FAKE-FLUTTER %*\r\n', 'utf8');
    else fs.writeFileSync(fakeFlutter13, '#!/bin/sh\necho FAKE-FLUTTER "$@"\n', { mode: 0o755 });
    const flutterAdapter13 = OWN_FACTORIES.flutter({ exe: fakeFlutter13, cwd: dir }, { projectDir: dir });
    const devicesTool = flutterAdapter13.tools.find((t) => t.name === 'flutter_devices');
    assert.ok(devicesTool, 'flutter_devices tool exists');
    const devicesRes = await devicesTool.handler({});
    assert.match(devicesRes.content[0].text, /FAKE-FLUTTER devices/);
    const waitChangeTool = fsAdapter13.tools.find((t) => t.name === 'wait_for_change');
    assert.ok(waitChangeTool, 'wait_for_change tool exists');
    const changedOld = JSON.parse((await waitChangeTool.handler({ path: path.join(dir, 'app.js'), baselineMtime: 1000, timeoutMs: 1000 })).content[0].text);
    assert.equal(changedOld.changed, true);
    const unchangedNow = JSON.parse((await waitChangeTool.handler({ path: path.join(dir, 'app.js'), timeoutMs: 600, intervalMs: 100 })).content[0].text);
    assert.equal(unchangedNow.changed, false);
    assert.ok(unchangedNow.waitedMs >= 600);
    const revCountTool = gitAdapter.tools.find((t) => t.name === 'git_rev_count');
    assert.ok(revCountTool, 'git_rev_count tool exists');
    const revHead = JSON.parse((await revCountTool.handler({})).content[0].text);
    assert.equal(revHead.ok, true);
    assert.ok(revHead.count >= 2);
    const revZero2 = JSON.parse((await revCountTool.handler({ from: 'HEAD', to: 'HEAD' })).content[0].text);
    assert.equal(revZero2.count, 0);
    fs.writeFileSync(path.join(dir, 'yarn.lock'), '# yarn lockfile\n', 'utf8');
    fs.mkdirSync(path.join(dir, 'sub14'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'sub14', 'Cargo.lock'), 'lock\n', 'utf8');
    const lockfilesTool = devAdapterPass11.tools.find((t) => t.name === 'list_lockfiles');
    assert.ok(lockfilesTool, 'list_lockfiles tool exists');
    const lockfiles = JSON.parse((await lockfilesTool.handler({})).content[0].text);
    assert.equal(lockfiles.ok, true);
    assert.ok(lockfiles.lockfiles.some((f) => f.path === 'yarn.lock' && f.kind === 'yarn'));
    assert.ok(lockfiles.lockfiles.some((f) => f.path === 'sub14/Cargo.lock' && f.kind === 'cargo'));
    const listTablesTool = dbAdapterPass11.tools.find((t) => t.name === 'list_tables');
    assert.ok(listTablesTool, 'list_tables tool exists');
    assert.match((await listTablesTool.handler({ schema: 'bad-name!' })).content[0].text, /invalid schema name/);
    assert.equal((await listTablesTool.handler({ schema: 'public' })).isError, true);
    const fakeDart14 = path.join(dir, process.platform === 'win32' ? 'fake-dart14.cmd' : 'fake-dart14');
    if (process.platform === 'win32') fs.writeFileSync(fakeDart14, '@echo off\r\necho FAKE-DART %*\r\n', 'utf8');
    else fs.writeFileSync(fakeDart14, '#!/bin/sh\necho FAKE-DART "$@"\n', { mode: 0o755 });
    const flutterAdapter14 = OWN_FACTORIES.flutter({ exe: fakeFlutter13, dartExe: fakeDart14, cwd: dir }, { projectDir: dir });
    const fmtCheckTool = flutterAdapter14.tools.find((t) => t.name === 'dart_format_check');
    assert.ok(fmtCheckTool, 'dart_format_check tool exists');
    const fmtCheckRes = await fmtCheckTool.handler({ path: 'lib' });
    assert.match(fmtCheckRes.content[0].text, /FAKE-DART format --output=none --set-exit-if-changed lib/);
    const linksSrv = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body><a href="/one">One</a><a href="https://example.com/two">Two</a><a href="mailto:x@y.z">Mail</a><a href="/one">Dup</a></body></html>');
    });
    await new Promise((r) => linksSrv.listen(0, '127.0.0.1', r));
    try {
      const webAdapter14 = OWN_FACTORIES.web({ allowLocal: true, allowedDomains: ['127.0.0.1'] }, { projectDir: dir });
      const extractLinksTool = webAdapter14.tools.find((t) => t.name === 'web_extract_links');
      assert.ok(extractLinksTool, 'web_extract_links tool exists');
      const linksRes = JSON.parse((await extractLinksTool.handler({ url: 'http://127.0.0.1:' + linksSrv.address().port + '/page' })).content[0].text);
      assert.equal(linksRes.ok, true);
      assert.equal(linksRes.total, 2);
      assert.ok(linksRes.links.some((l) => l.href.endsWith('/one') && l.text === 'One'));
    } finally {
      await new Promise((r) => linksSrv.close(r));
    }
    const figmaAdapter14 = OWN_FACTORIES['figma-own']({}, { projectDir: dir });
    const figmaCommentsTool = figmaAdapter14.tools.find((t) => t.name.includes('comment'));
    assert.ok(figmaCommentsTool, 'figma comments tool exists');
    const figmaRes = await figmaCommentsTool.handler({ fileKey: 'testkey' });
    assert.equal(figmaRes.isError, true);
    assert.match(figmaRes.content[0].text, /FIGMA_ACCESS_TOKEN|Figma API/);
    const dbAdapter = OWN_FACTORIES['db-query']({ url: 'postgres://u:p@127.0.0.1:1/db' }, { projectDir: dir, env: {} });
    const explainTool = dbAdapter.tools.find((t) => t.name === 'explain_query');
    assert.ok(explainTool, 'explain_query tool exists');
    const explainAnalyze = await explainTool.handler({ sql: 'EXPLAIN ANALYZE SELECT 1' });
    assert.equal(explainAnalyze.isError, true);
    assert.match(explainAnalyze.content[0].text, /ANALYZE is not allowed/);
    const explainWrite = await explainTool.handler({ sql: 'DELETE FROM users' });
    assert.equal(explainWrite.isError, true);
    assert.match(explainWrite.content[0].text, /Only read-only SQL can be explained/);
    const explainValid = await explainTool.handler({ sql: 'SELECT 1' });
    assert.equal(explainValid.isError, true);
    assert.doesNotMatch(explainValid.content[0].text, /Only read-only SQL can be explained|EXPLAIN ANALYZE is not allowed/);

    const devAdapter = OWN_FACTORIES['dev-tools']({ cwd: dir }, { projectDir: dir });
    const listTool = devAdapter.tools.find((t) => t.name === 'list_package_scripts');
    const runTool = devAdapter.tools.find((t) => t.name === 'run_package_script');
    assert.ok(listTool && runTool, 'package script tools exist');
    const listed = JSON.parse((await listTool.handler({})).content[0].text);
    assert.equal(listed.ok, true);
    assert.equal(listed.count, 2);
    assert.ok(listed.scripts.some((s) => s.name === 'test' && /PKG-SCRIPT-OK/.test(s.command)));
    assert.ok(listed.scripts.some((s) => s.name === 'hello:world'));
    const ran = await runTool.handler({ script: 'test' });
    assert.ok(!ran.isError, ran.content && ran.content[0] && ran.content[0].text);
    assert.match(ran.content[0].text, /PKG-SCRIPT-OK/);
    const missing = await runTool.handler({ script: 'missing-script' });
    assert.equal(missing.isError, true);
    assert.match(missing.content[0].text, /script not found in package\.json/);
    const invalid = await runTool.handler({ script: 'test;rm -rf .' });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /invalid script name/);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'run_package_script'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'list_package_scripts'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'dev-tools', 'run_package_script'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'git-own', 'git_blame'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'call_hierarchy'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'type_hierarchy'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'inlay_hints'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'code_lens'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'folding_ranges'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'document_links'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'declaration'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'type_definition'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'prepare_rename'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'declaration'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'type_definition'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'prepare_rename'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'workspace_diagnostics'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'range_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'on_type_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'workspace_diagnostics'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'range_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'on_type_formatting_preview'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'document_colors'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'color_presentation'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'document_colors'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'color_presentation'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'semantic_tokens_range'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'linked_editing_ranges'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'inline_values'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'monikers'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'semantic_tokens_range'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'linked_editing_ranges'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'inline_values'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'monikers'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'completion_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'code_action_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'code_lens_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'inlay_hint_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'workspace_symbol_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'completion_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'code_action_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'code_lens_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'inlay_hint_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'workspace_symbol_resolve'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_file_history'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_search_commits'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_describe'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_reflog'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'list_test_files'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'list_test_files'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'document_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'workspace_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'document_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'workspace_diagnostic'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_commit_files'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_branch_list'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_stash_show'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'runtime_versions'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'runtime_versions'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'code-tools', 'find_similar_files'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'code-tools', 'find_similar_files'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_show_commit'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'list_env_keys'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'list_env_keys'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'db-query', 'indexes'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'db-query', 'indexes'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'memory', 'memory_stats'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'memory', 'memory_stats'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'file-tools', 'compare_files'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'file-tools', 'compare_files'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'filesystem', 'wait_for_file'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'filesystem', 'wait_for_file'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_branch_contains'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'find_test_file'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'find_test_file'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'deps-audit', 'audit_lockfile'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'redis-own', 'memory_usage'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'redis-own', 'memory_usage'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'browser-own', 'browser_set_viewport'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'flutter', 'flutter_devices'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'filesystem', 'wait_for_change'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'filesystem', 'wait_for_change'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_rev_count'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'list_lockfiles'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'list_lockfiles'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'db-query', 'list_tables'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'db-query', 'list_tables'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'flutter', 'dart_format_check'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'web', 'web_extract_links'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'figma-own', 'figma_comments'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'send_configuration'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'send_configuration'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'run_tsc'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'run_tsc'), true);
    assert.equal(presets.modeRequiresConfirm('interactive', 'dev-tools', 'run_tsc'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'semantic', 'impact_analysis'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'semantic', 'impact_analysis'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'context-stats', 'estimate_tokens'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_tag_info'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'sqlite-own', 'sqlite_indexes'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'web', 'web_rss_feed'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'browser-own', 'browser_wait_for'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'will_save_edits'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'will_save_edits'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_status_files'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'list_workspace_packages'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'list_workspace_packages'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'db-query', 'table_sizes'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'db-query', 'table_sizes'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'workflow', 'plan_progress'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'workflow', 'plan_progress'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'code-tools', 'find_duplicate_blocks'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'code-tools', 'find_duplicate_blocks'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'set_trace'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'restart_server'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'lsp', 'stop_server'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'set_trace'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'restart_server'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'lsp', 'stop_server'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_ls_tree'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_log_range'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'package_info'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'package_info'), false);
    assert.equal(presets.isToolDisabledByMode('planning', 'db-query', 'explain_query'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'db-query', 'explain_query'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_remotes'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_worktrees'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_show_file'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_branch_info'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_diff_name_status'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'dev-tools', 'run_node_test'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'dev-tools', 'run_node_test'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'run_node_test'), true);
    assert.equal(presets.isToolDisabledByMode('editing', 'dev-tools', 'run_node_test'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_ls_files'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_blame'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_tags'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_stash_list'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_merge_base'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_diff_refs'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'git-own', 'git_commit'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'list_package_scripts'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'dev-tools', 'run_package_script'), true);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }); } catch (_) { /* ignore */ }
  }
});
