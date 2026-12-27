'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');

const html = String(PAGE);
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
const helperStart = script.indexOf('function playgroundIsMutatingTool(');
const helperEnd = script.indexOf('async function loadAudit()', helperStart);
assert.ok(helperStart > 0 && helperEnd > helperStart, 'playground helper block exists');
const helperFactory = new Function(
  'CURRENT_PROJECT_NAME',
  'ECO_STATE',
  script.slice(helperStart, helperEnd) + '\nreturn {exampleValue,playgroundIsMutatingTool,playgroundIsDirTool,playgroundMissingRequired,playgroundMissingPathKey,playgroundIsReadTool,playgroundIsWriteCreateTool,playgroundIsMoveCopyTool,playgroundIsEditFileTool,playgroundExtraExampleArgs,playgroundMissingCustom,playgroundPreflightGuidance,playgroundFriendlyError,playgroundSamePathPair};'
);
const H = helperFactory('delivery_app', { specKit: { state: { activeFeature: '001-add-invoice-reminder-emails' } } });

function exampleArgs(tool) {
  const schema = tool.inputSchema || {};
  const props = schema.properties || {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  let args = {};
  for (const key of required) if (props[key]) args[key] = H.exampleValue(props[key], key, tool.name);
  return H.playgroundExtraExampleArgs(tool, args);
}

test('phase160 playground: CSP-safe script and new guidance helpers are wired', () => {
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-inline-p160.js' }));
  for (const marker of [
    'function playgroundExtraExampleArgs(',
    'function playgroundMissingCustom(',
    'function playgroundPreflightGuidance(',
    'function playgroundFriendlyError(',
    'function resetPlaygroundForTool(',
    'resetPlaygroundForTool();goSection',
    "$('#toolSel').onchange=resetPlaygroundForTool;",
    "if($('#argsBox'))$('#argsBox').value='{}';",
    "const sk=await j('/api/spec-kit/status');if(sk&&sk.ok)ECO_STATE.specKit=sk;",
    'const qAuto=/(search|find|query)/.test(qName)',
    "/(list|stats|export|empty_files|large_files|similar_files|dead_code|not_matching)/",
    "if($('#confirmBtn'))$('#confirmBtn').classList.add('hidden');",
    'const stillNeedsConfirm=',
    'playgroundFriendlyError(toolNow,text,args)',
    'playgroundExtraExampleArgs(toolNow,args||{})',
    'playgroundMissingCustom(toolNow,args)',
    'playgroundPreflightGuidance(toolNow,args)',
    'Setup needed for Figma',
    'Redis is not running at 127.0.0.1:6379',
    'no external CLI is needed',
    'SQLite tools need a database file ending',
    'No Kubernetes cluster is connected',
    'button[data-act="sk-view-file"]',
    "$('#skViewConstitution').onclick=function(){openSpecKitFile('.specify/memory/constitution.md'",
    "$('#skViewBugfix').onclick=function()",
    "$('#skViewAssessment').onclick=function()",
    "openSpecKitFile('.specify/bugfixes/'+id+'/fix.md'",
    "openSpecKitFile('.specify/assessments/'+id+'/assessment.md'",
  ]) assert.ok(html.includes(marker), 'missing phase160 wiring: ' + marker);
  assert.equal((html.match(/`/g) || []).length, 0, 'no template literals in dashboard page');
  assert.ok(!html.includes('onclick="'), 'no inline handlers in dashboard page');
});

test('phase160 example args: required-only defaults, safe mutating examples, and no placeholder junk', () => {
  const tool = (name, properties, required) => ({ name, inputSchema: { type: 'object', properties: properties || {}, required: required || [] } });
  const p = (type) => ({ type: type || 'string' });

  // Schemas without `required` must not auto-fill every optional property.
  assert.deepEqual(exampleArgs(tool('playwright_browser_snapshot', { target: p(), filename: p(), depth: { type: 'number' } })), {});
  assert.deepEqual(exampleArgs(tool('git_own_rev_count', { from: p(), to: p() })), {});
  assert.deepEqual(exampleArgs(tool('playwright_browser_emulate_media', { colorScheme: { anyOf: [{ type: 'string', enum: ['light', 'dark'] }, { type: 'null' }] }, contrast: { anyOf: [{ type: 'string', enum: ['more', 'no-preference'] }, { type: 'null' }] } })), { colorScheme: 'light' });
  assert.deepEqual(exampleArgs(tool('browser_own_wait_for', { selector: p(), text: p() })), { selector: 'body' });
  assert.deepEqual(exampleArgs(tool('playwright_browser_wait_for', { time: { type: 'number' }, text: p() })), { time: 1 });
  assert.match(exampleArgs(tool('playwright_browser_run_code_unsafe', { code: p(), filename: p() })).code, /page\.title/);
  assert.deepEqual(exampleArgs(tool('playwright_browser_find', { text: p(), regex: p() })), { text: 'Example' });

  // Edit/content/patch/rename helpers include real non-empty values.
  const edit = exampleArgs(tool('filesystem_edit_file', { path: p(), oldText: p(), newText: p(), edits: { type: 'array' } }, ['path']));
  assert.equal(edit.path, 'marina-example.txt');
  assert.equal(edit.oldText, 'Hello from Marina');
  assert.match(edit.newText, /learning Marina/);
  const replaceAll = exampleArgs(tool('filesystem_replace_in_files', { oldText: p(), newText: p(), path: p(), pattern: p(), dryRun: { type: 'boolean' } }, ['oldText', 'newText']));
  assert.equal(replaceAll.dryRun, true);
  assert.equal(replaceAll.path, 'marina-example.txt');
  const patch = exampleArgs(tool('filesystem_apply_patch', { patch: p(), dryRun: { type: 'boolean' } }, ['patch']));
  assert.match(patch.patch, /marina-patch-example\.txt/);
  const mergeBase = exampleArgs(tool('git_own_merge_base', { a: p(), b: p() }, ['a', 'b']));
  assert.deepEqual(mergeBase, { a: 'HEAD~1', b: 'HEAD' });
  const rename = exampleArgs(tool('lsp_rename_preview', { path: p(), line: { type: 'number' }, character: { type: 'number' }, newName: p() }, ['path', 'line', 'character', 'newName']));
  assert.equal(rename.path, 'lib/main.dart');
  assert.equal(rename.newName, 'MyAppRenamed');
  const onType = exampleArgs(tool('lsp_on_type_formatting_preview', { path: p(), line: { type: 'number' }, character: { type: 'number' }, ch: p() }, ['path', 'line', 'character', 'ch']));
  assert.equal(onType.ch, ';');
  const replaceLines = exampleArgs(tool('filesystem_replace_lines', { path: p(), startLine: { type: 'number' }, endLine: { type: 'number' }, content: p() }, ['path', 'startLine', 'endLine', 'content']));
  assert.equal(replaceLines.startLine, 1);
  assert.equal(replaceLines.endLine, 1);

  // Read-only previews keep real project paths; mutations target scratch names.
  assert.equal(exampleArgs(tool('lsp_implementation', { path: p(), line: { type: 'number' }, character: { type: 'number' } }, ['path', 'line', 'character'])).path, 'lib/main.dart');
  assert.equal(exampleArgs(tool('github_create_or_update_file', { owner: p(), repo: p(), path: p(), message: p(), content: p() }, ['owner', 'repo', 'path', 'message', 'content'])).path, 'marina-example.txt');
  const gist = exampleArgs(tool('github_create_gist', { files: { type: 'object' } }, ['files']));
  assert.ok(gist.files['marina-example.txt']);
  const push = exampleArgs(tool('github_push_files', { owner: p(), repo: p(), branch: p(), message: p(), files: { type: 'array' } }, ['owner', 'repo', 'branch', 'message', 'files']));
  assert.equal(push.files[0].path, 'marina-example.txt');
  const add = exampleArgs(tool('git_own_add', { files: { type: 'array' } }, ['files']));
  assert.deepEqual(add.files, ['marina-example.txt']);

  // Comparison and dir tools get distinct/folder-safe example paths.
  const compare = exampleArgs(tool('file_tools_compare_files', { pathA: p(), pathB: p() }, ['pathA', 'pathB']));
  assert.notEqual(compare.pathA, compare.pathB);
  const dirDiff = tool('filesystem_dir_diff', { left: p(), right: p() }, ['left', 'right']);
  assert.equal(H.playgroundMissingPathKey(dirDiff, { left: '.', right: '.' }), '');
  const graphPath = exampleArgs(tool('code_memory_graph_path', { from: p(), to: p() }, ['from', 'to']));
  assert.notEqual(graphPath.from, graphPath.to);
  const projectQuery = exampleArgs(tool('workspace_query_project', { project: p() }, ['project']));
  assert.equal(projectQuery.project, 'delivery_app');

  // Preview-safe defaults for Spec Kit writes and semantic edits.
  const spec = tool('spec_kit_specify', { feature: p(), dryRun: { type: 'boolean' } }, ['feature']);
  const specArgs = exampleArgs(spec);
  assert.equal(specArgs.feature, 'Example feature');
  assert.equal(specArgs.dryRun, true);
  assert.equal(exampleArgs(tool('spec_kit_plan', { feature: p(), dryRun: { type: 'boolean' } })).feature, '001-add-invoice-reminder-emails');
  const sem = tool('semantic_edit_symbol', { name: p(), action: p(), text: p(), dryRun: { type: 'boolean' } }, ['name']);
  const semArgs = exampleArgs(sem);
  assert.equal(semArgs.dryRun, true);
  assert.equal(semArgs.action, 'replace');
  assert.equal(semArgs.name, 'MyApp');
  assert.equal(semArgs.path, 'lib/main.dart');
  assert.ok(semArgs.text);
  const lspRenameArgs = exampleArgs(tool('lsp_rename_preview', { path: p(), line: { type: 'number' }, character: { type: 'number' }, newName: p() }, ['path', 'line', 'character', 'newName']));
  assert.equal(lspRenameArgs.line, 48);
  assert.equal(lspRenameArgs.character, 7);

  // Optional-but-needed fields are shown directly in Arguments (JSON), not only silently added on Call.
  assert.equal(exampleArgs(tool('db_query_query', { sql: p(), query: p() })).query, 'SELECT 1 AS ok');
  assert.equal(exampleArgs(tool('marina_find_file', { pattern: p(), path: p() })).pattern, '*.md');
  assert.equal(exampleArgs(tool('generic_pattern_tool', { pattern: p() }, ['pattern'])).pattern, 'example', 'generic pattern default is a usable example, not a placeholder');
  assert.deepEqual(exampleArgs(tool('memory_list', { query: p(), limit: { type: 'number' } })), {});
  assert.deepEqual(exampleArgs(tool('skills_list', { query: p(), limit: { type: 'number' } })), {});
  assert.deepEqual(exampleArgs(tool('dev_tools_list_test_files', { pattern: p(), limit: { type: 'number' } })), {});
  assert.equal(exampleArgs(tool('sentry_own_issues', { org: p(), query: p() })).org, 'my-org');
  assert.deepEqual(exampleArgs(tool('playwright_browser_file_upload', { paths: { type: 'array' } })).paths, ['marina-example.txt']);
  assert.deepEqual(exampleArgs(tool('playwright_browser_drop', { target: p(), paths: { type: 'array' } })).paths, ['marina-example.txt']);
  assert.equal(exampleArgs(tool('git_own_stash_save', { message: p() })).message, 'Example stash from Marina');
  assert.equal(exampleArgs(tool('git_own_fetch', { remote: p() })).remote, 'origin');
  const cpSave = exampleArgs(tool('workflow_checkpoint_save', { label: p(), note: p() }));
  assert.equal(cpSave.label, 'Example checkpoint');
  assert.ok(cpSave.note);
  assert.equal(exampleArgs(tool('lsp_safe_delete', { path: p(), symbol: p() }, ['path'])).path, 'lib/main.dart');
  const setTrace = exampleArgs(tool('lsp_set_trace', { path: p(), server: p(), value: p() }, ['value']));
  assert.equal(setTrace.path, 'lib/main.dart');
  assert.equal(setTrace.value, 'messages');
  assert.equal(exampleArgs(tool('lsp_send_configuration', { path: p(), server: p(), settings: { type: 'object' } })).path, 'lib/main.dart');
  const replaceSym = exampleArgs(tool('semantic_replace_symbol_body', { name: p(), text: p(), dryRun: { type: 'boolean' } }, ['name']));
  assert.equal(replaceSym.dryRun, true);
  assert.ok(replaceSym.text);
  assert.equal(exampleArgs(tool('spec_kit_task_update', { status: p(), taskId: p(), feature: p() }, ['status'])).taskId, 'T001');
  assert.equal(exampleArgs(tool('sqlite_own_exec', { sql: p(), confirm: { type: 'boolean' } }, ['sql', 'confirm'])).confirm, true);
});

test('phase160 playground: mutating classification covers writes but not read-only lookalikes', () => {
  const mutating = ['spec_kit_specify', 'spec_kit_plan', 'spec_kit_task_update', 'filesystem_write_file', 'filesystem_move_file', 'git_own_commit', 'redis_own_set', 'redis_own_del', 'lsp_safe_delete', 'memory_save', 'github_create_issue'];
  const reading = ['skills_list', 'skills_get', 'skills_context', 'github_get_commit', 'github_list_commits', 'github_search_commits', 'posthog_own_projects', 'git_own_merge_base', 'spec_kit_status', 'spec_kit_analyze', 'filesystem_read_file', 'lsp_definition'];
  for (const name of mutating) assert.equal(H.playgroundIsMutatingTool({ name }), true, name + ' should be mutating');
  for (const name of reading) assert.equal(H.playgroundIsMutatingTool({ name }), false, name + ' should be read-only');
});

test('phase160 playground: friendly errors turn setup and unsupported-service failures into clear guidance', () => {
  assert.match(H.playgroundFriendlyError({ name: 'figma_own_get_file' }, 'FIGMA_ACCESS_TOKEN is not configured (set adapter env or secret file)', {}), /Setup needed for Figma/);
  assert.match(H.playgroundFriendlyError({ name: 'redis_own_ping' }, 'redis connection failed: connect ECONNREFUSED 127.0.0.1:6379', {}), /Redis is not running/);
  assert.match(H.playgroundFriendlyError({ name: 'sqlite_own_query' }, 'no SQLite database specified (pass database or configure database)', {}), /SQLite tools need a database file ending/);
  assert.match(H.playgroundFriendlyError({ name: 'k8s_own_get' }, 'error: current-context is not set', {}), /No Kubernetes cluster is connected/);
  assert.match(H.playgroundFriendlyError({ name: 'fast_anything_run' }, 'unsupported fast-anything command: rm-rf', {}), /no external CLI is needed/);
  assert.ok(!html.includes('npm install -g @el4cteo/fast-anything'), 'dashboard must not tell users to install an external fast-anything CLI');
  assert.match(H.playgroundFriendlyError({ name: 'lsp_declaration' }, 'LSP server dart does not support declaration', {}), /does not offer this feature/);
  assert.match(H.playgroundFriendlyError({ name: 'github_list_notifications' }, 'GitHub API HTTP 403: Resource not accessible by personal access token', {}), /GITHUB_PERSONAL_ACCESS_TOKEN/);
  assert.match(H.playgroundFriendlyError({ name: 'posthog_own_projects' }, 'POSTHOG_API_KEY is not configured', {}), /Setup needed: set POSTHOG_API_KEY/);
  assert.match(H.playgroundFriendlyError({ name: 'git_own_tag_info' }, 'tag not found: v1.0.0 (available tags: a, b)', {}), /Run git_own_tags/);
  assert.match(H.playgroundFriendlyError({ name: 'memory_get' }, 'memory not found: 1 (no memories saved yet; use memory_save to add one)', {}), /memory_list/);
  assert.equal(H.playgroundFriendlyError({ name: 'custom_tool' }, 'some unexpected error', {}), '');
});

test('phase160 playground: preflight and custom guidance block unsafe placeholder examples with plain instructions', () => {
  const login = H.playgroundPreflightGuidance({ name: 'http_client_login' }, { url: 'https://example.com' });
  assert.match(login, /signs in to your API/);
  const typeGuide = H.playgroundPreflightGuidance({ name: 'playwright_browser_type' }, { target: 'body', text: 'Hello from Marina' });
  assert.match(typeGuide, /page body, not a text input/);
  const fillGuide = H.playgroundPreflightGuidance({ name: 'playwright_browser_fill_form' }, { fields: [{ target: 'body', name: 'Example field', type: 'textbox', value: 'x' }] });
  assert.match(fillGuide, /real form fields/);
  assert.match(H.playgroundPreflightGuidance({ name: 'git_own_commit' }, { message: 'Example commit from Marina' }), /Replace the example commit message/);
  assert.match(H.playgroundPreflightGuidance({ name: 'workspace_remove_project' }, { project: 'delivery_app' }), /active project/);
  assert.match(H.playgroundMissingCustom({ name: 'lsp_completion_resolve' }, { path: 'lib/main.dart', item: {} }), /lsp_completion/);
  assert.match(H.playgroundMissingCustom({ name: 'playwright_browser_drop' }, { target: 'body' }), /Drag-and-drop needs files/);
  assert.match(H.playgroundMissingCustom({ name: 'browser_own_select_option' }, { selector: 'body' }), /value, label or index/);
  assert.match(H.playgroundMissingCustom({ name: 'github_get_workflow_run' }, { owner: 'octocat', repo: 'hello-world', run_id: 1 }), /github_list_workflow_runs/);
  assert.match(H.playgroundMissingCustom({ name: 'spec_kit_task_update' }, { status: 'todo' }), /taskId/);
  assert.match(H.playgroundMissingCustom({ name: 'spec_kit_clarify' }, {}), /questions/);
  assert.match(H.playgroundMissingCustom({ name: 'workflow_checkpoint_restore' }, {}), /workflow_checkpoint_list/);
  assert.match(H.playgroundMissingCustom({ name: 'memory_rename_memory' }, {}), /old_title/);
  assert.match(H.playgroundMissingCustom({ name: 'lsp_workspace_edit_apply' }, { edit: {} }), /WorkspaceEdit/);
  assert.match(H.playgroundPreflightGuidance({ name: 'db_query_run_prisma_migrate_reset' }, { confirm: false }), /destructive/);
  assert.match(H.playgroundPreflightGuidance({ name: 'git_own_branch_delete' }, { name: 'marina-example-branch' }), /git_own_branch_list/);
  assert.match(H.playgroundFriendlyError({ name: 'dev_tools_run_backend_health' }, 'health check failed: fetch failed', {}), /Backend health check failed/);
  assert.match(H.playgroundFriendlyError({ name: 'playwright_browser_drop' }, 'Drop target did not accept the drop', {}), /drag-and-drop area/);
});

test('phase160 server fixes: git search avoids textconv, dead-code scan is single-pass, and flutter format check handles exit 1', () => {
  const root = path.join(__dirname, '..');
  const gitSrc = fs.readFileSync(path.join(root, 'src/own/git.js'), 'utf8');
  assert.ok(gitSrc.includes("'--no-textconv'"), 'git search commits disables textconv for binary doc files');
  assert.ok(gitSrc.includes('maxBuffer: 16 * 1024 * 1024'), 'git adapter tolerates larger diffs without false errors');
  const extraSrc = fs.readFileSync(path.join(root, 'src/own/extra.js'), 'utf8');
  assert.ok(extraSrc.includes('candidateNames'), 'dead-code scan counts candidate identifiers in one pass');
  assert.ok(extraSrc.includes('needsFormatting: true'), 'dart_format_check treats exit 1 as a valid needs-formatting result');
  assert.ok(extraSrc.includes("if (!detail && name) return text('[]');"), 'powershell list_processes treats no-match empty output as an empty list');
  assert.ok(extraSrc.includes('acceptNonZero'), 'prisma migrate status treats pending migrations as a valid status report');
  assert.ok(extraSrc.includes("path.join(prismaCwd, 'schema.prisma')"), 'prisma connectivity check passes --schema to db execute');
});
