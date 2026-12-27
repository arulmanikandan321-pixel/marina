'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const toolNames = require('./toolNames');

/**
 * Mode & client-context presets (Serena-style modes/contexts, implemented for Marina).
 * Modes gate tools/policies; contexts describe client integration presets.
 */
const READ_ONLY_DENY = [
  // Own filesystem + aliases
  'filesystem__write_file', 'filesystem__edit_file', 'filesystem__move_file', 'filesystem__create_directory',
  'filesystem__create_text_file', 'filesystem__replace_content', 'filesystem__replace_lines', 'filesystem__insert_at_line',
  'filesystem__delete_lines', 'filesystem__replace_in_files',
  'filesystem__apply_patch', 'filesystem__copy_file',
  // Shell / PowerShell (all write aliases)
  'powershell__powershell_run', 'powershell__run_powershell', 'powershell__execute_shell_command',
  // Code tools & semantic edits
  'code-tools__rename_symbol', 'code-tools__move_file', 'semantic__index_project', 'semantic__restart_language_server', 'marina__restart_language_server',
  // Bug-hunter report can write a report file when save:true
  'bug-hunter__bug_hunter_report',
  // LSP live smoke spawns language servers
  'lsp_smoke',
  'semantic__edit_symbol', 'semantic__replace_symbol_body', 'semantic__insert_before_symbol', 'semantic__insert_after_symbol',
  'semantic__safe_delete_symbol', 'semantic__inline_symbol',
  // Memory writes + aliases
  'memory__memory_save', 'memory__memory_delete', 'memory__write_memory', 'memory__edit_memory', 'memory__rename_memory', 'memory__delete_memory',
  'memory__project_write', 'memory__project_delete',
  // Git own writes
  'git-own__git_commit', 'git-own__git_add', 'git-own__git_reset', 'git-own__git_create_branch', 'git-own__git_checkout',
  'git-own__git_fetch', 'git-own__git_stash_save', 'git-own__git_branch_delete', 'git-own__git_tag_create',
  // Persistent graph cache writes
  'code-memory__index_repo',
  // Database writes / migrations
  'db-query__db_query', 'db-query__query', 'db-query__run_prisma_generate', 'db-query__run_prisma_migrate',
  'db-query__run_prisma_migrate_deploy', 'db-query__run_prisma_migrate_reset', 'db-query__run_prisma_db_push',
  'db-query__run_prisma_format', 'db-query__run_prisma_introspect',
  'sqlite-own__sqlite_exec', 'redis-own__redis_set', 'redis-own__redis_del',
  // Flutter / Dart mutating commands
  'flutter__dart_format', 'flutter__dart_fix', 'flutter__flutter_clean', 'flutter__flutter_pub_get', 'flutter__flutter_test',
  // Dev scripts / tools that mutate or execute arbitrary tests/analyzers
  'dev-tools__run_npm_test', 'dev-tools__run_node_test', 'dev-tools__run_tsc', 'dev-tools__run_package_script', 'dev-tools__run_npm_audit', 'dev-tools__run_semgrep', 'dev-tools__npm_outdated',
  // Fast-Anything workload execution (scan/resources/run spawn the supplied workload command)
  'fast-anything__fast_anything_scan', 'fast-anything__fast_anything_resources', 'fast-anything__fast_anything_run',
  // http-client sends caller-chosen methods/bodies to arbitrary hosts; read-only modes must not mutate outbound HTTP
  'http-client__*',
  // Web fetch/scrape/search also reach the network (fetch can POST via tool args on some paths); deny in read-only modes
  'web__web_fetch', 'web_fetch', 'web__web_scrape', 'web_scrape', 'web__web_search', 'web_search',
  'web__web_rss_feed', 'web_rss_feed', 'web__web_extract_links', 'web_extract_links',
  'web__web_sitemap', 'web_sitemap', 'web__web_robots', 'web_robots',
  // Workflow persistence (thinking sessions + reset write workflows.json)
  'workflow__plan_create', 'workflow__plan_update_step', 'workflow__think_step', 'workflow__think_reset', 'workflow__checkpoint_save', 'workflow__checkpoint_restore',
  // Browser automation / interactive browser state
  'browser-own__*', 'playwright__browser_*',
  // Docker execution
  'docker-own__run_command', 'docker__run_command',
  // Workspace activation/removal + dashboard opener (spawns browser, returns token URL)
  'workspace__activate_project', 'workspace__remove_project', 'workspace__open_dashboard', 'marina__open_dashboard',
  // Marina master write aliases
  'marina__create_text_file', 'marina__delete_lines', 'marina__insert_at_line', 'marina__replace_content', 'marina__replace_in_files', 'marina__replace_lines',
  'marina__write_memory', 'marina__delete_memory', 'marina__edit_memory', 'marina__rename_memory',
  'marina__rename_symbol', 'marina__ide_rename', 'marina__ide_move', 'marina__ide_safe_delete', 'marina__safe_delete_symbol', 'marina__inline_symbol',
  'marina__replace_symbol_body', 'marina__insert_before_symbol', 'marina__insert_after_symbol',
  'marina__execute_shell_command', 'marina__activate_project', 'marina__remove_project',
  // External replicas / adapters with write side effects
  'filesystem-upstream__write_file', 'filesystem-upstream__edit_file', 'filesystem-upstream__create_directory', 'filesystem-upstream__move_file',
  'git__git_commit', 'git__git_add', 'git__git_reset', 'git__git_create_branch', 'git__git_checkout',
  'git__git_fetch', 'git__git_stash_save', 'git__git_branch_delete', 'git__git_tag_create',
  'github__create_or_update_file', 'github__push_files', 'github__create_issue', 'github__create_pull_request', 'github__fork_repository',
  'github__create_branch', 'github__update_issue', 'github__add_issue_comment', 'github__create_pull_request_review', 'github__merge_pull_request', 'github__update_pull_request_branch',
  'github__create_release', 'github__trigger_workflow', 'github__delete_file', 'github__create_gist', 'github__update_pull_request', 'github__delete_branch', 'github__create_repository',
  'lsp_rename', 'lsp_rename_file', 'lsp_create_file', 'lsp_delete_file', 'lsp_workspace_edit_apply', 'lsp_organize_imports', 'lsp_fix_all', 'lsp_format_document', 'lsp_code_action_apply', 'lsp_safe_delete', 'lsp_move_symbol', 'lsp_inline_symbol', 'lsp_set_trace', 'lsp_restart_server', 'lsp_stop_server', 'lsp_send_configuration', 'lsp_save_document',
  'opencode-code-tools__move_file', 'opencode-code-tools__move_symbol', 'opencode-code-tools__ast_rewrite', 'opencode-code-tools__batch_edit',
  'opencode-code-tools__debug_start', 'opencode-code-tools__node_debug_start',
  'postgres__query',
  'workspace__repl_run',
  'spec_kit_init', 'spec_kit_constitution', 'spec_kit_specify', 'spec_kit_clarify', 'spec_kit_plan', 'spec_kit_tasks', 'spec_kit_checklist', 'spec_kit_task_update', 'spec_kit_implement', 'spec_kit_bugfix', 'spec_kit_assess',
];
const CONFIRM_WRITES = [
  'memory__project_write', 'memory__project_delete',
  'filesystem__write_file', 'filesystem__edit_file', 'filesystem__move_file', 'filesystem__create_directory', 'filesystem__create_text_file', 'filesystem__replace_content', 'filesystem__replace_lines', 'filesystem__insert_at_line', 'filesystem__delete_lines', 'filesystem__replace_in_files', 'filesystem__apply_patch', 'filesystem__copy_file',
  'powershell__powershell_run', 'powershell__run_powershell', 'powershell__execute_shell_command',
  'code-tools__rename_symbol', 'code-tools__move_file', 'semantic__edit_symbol', 'semantic__replace_symbol_body', 'semantic__insert_before_symbol', 'semantic__insert_after_symbol', 'semantic__safe_delete_symbol', 'semantic__inline_symbol',
  'git-own__git_commit', 'git-own__git_add', 'git-own__git_reset', 'git-own__git_create_branch', 'git-own__git_checkout', 'git-own__git_fetch', 'git-own__git_stash_save', 'git-own__git_branch_delete', 'git-own__git_tag_create',
  'git__git_commit', 'git__git_add', 'git__git_reset', 'git__git_create_branch', 'git__git_checkout', 'git__git_fetch', 'git__git_stash_save', 'git__git_branch_delete', 'git__git_tag_create',
  'flutter__dart_format', 'flutter__dart_fix', 'flutter__flutter_clean', 'flutter__flutter_pub_get', 'flutter__flutter_test',
  'workflow__checkpoint_save', 'workflow__checkpoint_restore', 'docker-own__run_command', 'docker__run_command',
  'workspace__activate_project', 'workspace__remove_project',
  'marina__create_text_file', 'marina__delete_lines', 'marina__insert_at_line', 'marina__replace_content', 'marina__replace_in_files', 'marina__replace_lines',
  'marina__write_memory', 'marina__delete_memory', 'marina__edit_memory', 'marina__rename_memory',
  'marina__rename_symbol', 'marina__ide_rename', 'marina__ide_move', 'marina__ide_safe_delete', 'marina__safe_delete_symbol', 'marina__inline_symbol',
  'marina__replace_symbol_body', 'marina__insert_before_symbol', 'marina__insert_after_symbol',
  'marina__execute_shell_command', 'marina__activate_project', 'marina__remove_project',
  'dev-tools__run_npm_test', 'dev-tools__run_node_test', 'dev-tools__run_tsc', 'dev-tools__run_package_script', 'dev-tools__run_npm_audit', 'dev-tools__run_semgrep',
  'sqlite-own__sqlite_exec', 'redis-own__redis_set', 'redis-own__redis_del',
  'lsp_rename', 'lsp_rename_file', 'lsp_create_file', 'lsp_delete_file', 'lsp_workspace_edit_apply', 'lsp_organize_imports', 'lsp_fix_all', 'lsp_format_document', 'lsp_code_action_apply', 'lsp_safe_delete', 'lsp_move_symbol', 'lsp_inline_symbol',
  'lsp_restart_server', 'lsp_stop_server', 'lsp_send_configuration', 'lsp_save_document', 'lsp_set_trace',
  'github__create_or_update_file', 'github__delete_file', 'github__push_files', 'github__create_issue', 'github__create_pull_request', 'github__merge_pull_request', 'github__create_release', 'github__trigger_workflow', 'github__create_branch', 'github__delete_branch', 'github__create_repository', 'github__create_gist',
  'github__fork_repository', 'github__update_issue', 'github__add_issue_comment', 'github__create_pull_request_review', 'github__update_pull_request_branch', 'github__update_pull_request',
  'filesystem-upstream__write_file', 'filesystem-upstream__edit_file', 'filesystem-upstream__create_directory', 'filesystem-upstream__move_file',
  'opencode-code-tools__move_file', 'opencode-code-tools__move_symbol', 'opencode-code-tools__ast_rewrite', 'opencode-code-tools__batch_edit', 'opencode-code-tools__debug_start', 'opencode-code-tools__node_debug_start',
  'workspace__open_dashboard', 'marina__open_dashboard',
  'db-query__run_prisma_generate', 'db-query__run_prisma_migrate', 'db-query__run_prisma_migrate_deploy', 'db-query__run_prisma_migrate_reset', 'db-query__run_prisma_db_push', 'db-query__run_prisma_format', 'db-query__run_prisma_introspect',
  'workspace__repl_run',
  'spec_kit_init', 'spec_kit_constitution', 'spec_kit_specify', 'spec_kit_clarify', 'spec_kit_plan', 'spec_kit_tasks', 'spec_kit_checklist', 'spec_kit_task_update', 'spec_kit_implement', 'spec_kit_bugfix', 'spec_kit_assess',
];
// Curated "risky action" confirmations for interactive mode. Read-only modes use
// READ_ONLY_DENY (which blocks every mutation); routine local tools (memory
// notes, workflow plans, project indexing, read-mostly browser inspection) stay
// unconfirmed so agents can work smoothly in the default interactive mode.

const MODES = [
  {
    id: 'interactive',
    name: 'Interactive',
    description: 'Default. All tools enabled; risky actions ask for confirmation (__confirm:true).',
    requireConfirmTools: CONFIRM_WRITES,
  },
  {
    id: 'editing',
    name: 'Editing',
    description: 'All tools enabled; file/shell writes allowed without confirmation prompts.',
    requireConfirmTools: [],
  },
  {
    id: 'planning',
    name: 'Planning',
    description: 'Read-only planning: analysis, search, git and memory retrieval; known mutating tools disabled (deny-list based).',
    denyTools: READ_ONLY_DENY,
  },
  {
    id: 'one-shot',
    name: 'One-shot',
    description: 'Single-task safe mode (deny-list based): known mutating tools disabled — no writes, shell, test runners or generic DB queries (read-only DB inspection tools and flutter analyze stay available).',
    denyTools: [...READ_ONLY_DENY, 'memory__memory_save', 'memory__memory_delete'],
  },
  {
    id: 'benchmark',
    name: 'Benchmark',
    description: 'Read-only exploration with call timing in the audit log; known mutating tools disabled (deny-list based).',
    denyTools: READ_ONLY_DENY,
  },
  {
    id: 'query-projects',
    name: 'Query projects',
    description: 'Read-only exploration (allowlist): project discovery, file reading, git reads, code search, memory/skills reads, semantic + code-review + bug-hunter reads, deps lockfile/SBOM audit, workspace/meta reads and the LSP read/preview surface.',
    denyTools: READ_ONLY_DENY,
    allowTools: ['filesystem__read_file', 'filesystem__read_text_file', 'filesystem__list_dir', 'filesystem__list_directory', 'filesystem__stat', 'filesystem__search', 'filesystem__search_files', 'filesystem__get_file_info', 'filesystem__list_allowed_directories', 'filesystem__wait_for_file', 'filesystem__wait_for_change', 'filesystem__dir_diff', 'filesystem__unified_diff', 'git-own__git_status', 'git-own__git_diff', 'git-own__git_diff_unstaged', 'git-own__git_diff_staged', 'git-own__git_log', 'git-own__git_branch', 'git-own__git_show', 'git-own__git_blame', 'git-own__git_ls_files', 'git-own__git_tags', 'git-own__git_stash_list', 'git-own__git_merge_base', 'git-own__git_diff_refs', 'git-own__git_remotes', 'git-own__git_worktrees', 'git-own__git_show_file', 'git-own__git_branch_info', 'git-own__git_diff_name_status', 'git-own__git_file_history', 'git-own__git_search_commits', 'git-own__git_describe', 'git-own__git_reflog', 'git-own__git_commit_files', 'git-own__git_branch_list', 'git-own__git_stash_show', 'git-own__git_ls_tree', 'git-own__git_log_range', 'git-own__git_status_files', 'git-own__git_show_commit', 'git-own__git_tag_info', 'git-own__git_branch_contains', 'git-own__git_rev_count', 'git-own__git_diff_stats', 'git-own__git_file_at_rev', 'git-own__git_changed_files', 'dev-tools__list_package_scripts', 'dev-tools__list_test_files', 'dev-tools__runtime_versions', 'dev-tools__package_info', 'dev-tools__list_workspace_packages', 'dev-tools__list_env_keys', 'dev-tools__find_test_file', 'dev-tools__list_lockfiles', 'dev-tools__lockfile_diff', 'dev-tools__npm_ls', 'context-stats__estimate_tokens', 'file-tools__compare_files', 'code-tools__find_symbol', 'code-tools__search_regex', 'code-tools__file_outline', 'code-tools__find_references', 'code-tools__find_todos', 'code-tools__find_hardcoded_secrets', 'code-tools__find_commented_code', 'code-tools__find_unused_exports', 'code-tools__circular_imports', 'code-tools__file_sizes', 'code-tools__api_endpoints', 'code-tools__find_unused_imports', 'code-tools__check_magic_numbers', 'code-tools__check_naming_conventions', 'code-tools__check_hardcoded_paths', 'code-tools__find_duplicate_strings', 'code-tools__find_duplicate_blocks', 'code-tools__find_similar_files', 'code-tools__check_function_length', 'code-tools__code_metrics', 'code-tools__find_implementations', 'code-tools__find_unused_files', 'code-tools__find_importers', 'code-tools__find_empty_files', 'code-tools__find_dead_code', 'code-tools__quality_checks', 'code-tools__inspect_file', 'code-tools__deps_graph', 'code-tools__type_hierarchy', 'code-tools__git_history', 'code-tools__rename_symbol_preview', 'code-tools__get_symbols_overview', 'code-tools__find_declaration', 'code-tools__find_referencing_symbols', 'code-tools__list_inspections', 'code-tools__run_inspections', 'code-tools__debug_symbol', 'semantic__semantic_search', 'semantic__semantic_context', 'semantic__search_symbols', 'semantic__related_files', 'semantic__impact_analysis', 'deps-audit__audit_lockfile', 'deps-audit__sbom', 'workflow__checkpoint_list', 'bug-hunter__bug_hunter_scan', 'bug-hunter__bug_hunter_recon', 'bug-hunter__bug_hunter_verify', 'bug-hunter__bug_hunter_diff_scan', 'code-review__status', 'code-review__detect_changes', 'code-review__architecture_map', 'code-review__affected_flows', 'code-review__test_gaps', 'code-review__review_changes', 'code-review__pre_merge_check', 'code-review__debug_context', 'skills__skills_list', 'skills__skills_search', 'skills__skills_get', 'skills__skills_context', 'skills__skills_stats', 'memory__memory_list', 'memory__memory_get', 'memory__memory_stats', 'memory__memory_export', 'memory__project_list', 'memory__project_read', 'workspace__get_current_config', 'workspace__list_queryable_projects', 'workspace__query_project', 'workspace__initial_instructions', 'workspace__onboarding', 'workspace__get_diagnostics_for_file', 'workspace__get_diagnostics_for_symbol', 'marina__read_file', 'marina__search_for_pattern', 'marina__find_file', 'marina__list_dir', 'marina__list_memories', 'marina__read_memory', 'marina__find_declaration', 'marina__find_implementations', 'marina__find_referencing_symbols', 'marina__find_symbol', 'marina__get_symbols_overview', 'marina__debug_symbol', 'marina__ide_find_declaration', 'marina__ide_find_implementations', 'marina__ide_find_referencing_symbols', 'marina__ide_find_symbol', 'marina__ide_get_symbols_overview', 'marina__list_inspections', 'marina__ide_type_hierarchy', 'marina__get_current_config', 'marina__get_diagnostics_for_file', 'marina__get_diagnostics_for_symbol', 'marina__initial_instructions', 'marina__list_queryable_projects', 'marina__query_project', 'marina__marina_info', 'lsp_status', 'lsp_diagnostics', 'lsp_workspace_diagnostics', 'lsp_document_diagnostic', 'lsp_workspace_diagnostic', 'lsp_will_save_edits', 'lsp_definition', 'lsp_declaration', 'lsp_type_definition', 'lsp_references', 'lsp_implementation', 'lsp_hover', 'lsp_document_symbols', 'lsp_workspace_symbols', 'lsp_completion', 'lsp_signature_help', 'lsp_code_actions', 'lsp_prepare_rename', 'lsp_rename_preview', 'lsp_format_preview', 'lsp_range_formatting_preview', 'lsp_on_type_formatting_preview', 'lsp_find_symbol', 'lsp_call_hierarchy', 'lsp_type_hierarchy', 'lsp_inlay_hints', 'lsp_code_lens', 'lsp_folding_ranges', 'lsp_document_links', 'lsp_semantic_tokens', 'lsp_document_highlights', 'lsp_selection_ranges', 'lsp_document_colors', 'lsp_color_presentation', 'lsp_semantic_tokens_range', 'lsp_linked_editing_ranges', 'lsp_inline_values', 'lsp_monikers', 'lsp_completion_resolve', 'lsp_code_action_resolve', 'lsp_code_lens_resolve', 'lsp_inlay_hint_resolve', 'lsp_workspace_symbol_resolve'],
  },
  {
    id: 'onboarding',
    name: 'Onboarding',
    description: 'Interactive defaults for first-run onboarding; all tools enabled with action confirmations.',
    requireConfirmTools: CONFIRM_WRITES,
  },
  {
    id: 'no-onboarding',
    name: 'No onboarding',
    description: 'Interactive defaults without onboarding prompts; all tools enabled with action confirmations.',
    requireConfirmTools: CONFIRM_WRITES,
  },
  {
    id: 'no-memories',
    name: 'No memories',
    description: 'Interactive defaults with the memory adapter disabled (no memory tools, resources or prompts).',
    denyAdapters: ['memory'],
    requireConfirmTools: CONFIRM_WRITES,
  },
];
const DEFAULT_MODE = 'interactive';

function getMode(id) {
  return MODES.find((m) => m.id === String(id || '')) || MODES.find((m) => m.id === DEFAULT_MODE);
}

function globMatch(pattern, value) {
  const p = String(pattern || '');
  if (p.endsWith('*')) return value.startsWith(p.slice(0, -1));
  return value === p;
}

function toolNameCandidates(adapterId, toolName) {
  const a = String(adapterId || '');
  const t = String(toolName || '');
  const cands = new Set();
  if (a && t) {
    cands.add(a + '__' + t);
    cands.add(toolNames.canonicalLegacyFullName(a, t));
    cands.add(toolNames.canonicalAdapterId(a) + '_' + toolNames.toSnake(t));
  }
  if (t) {
    cands.add(t);
    cands.add(toolNames.toSnake(t));
  }
  return [...cands].filter(Boolean);
}

/** Match patterns (legacy adapter__tool, canonical flat adapter_tool, wildcards) against all tool candidates. */
function matchesToolPatterns(patterns, adapterId, toolName) {
  if (!Array.isArray(patterns) || !patterns.length) return false;
  const cands = toolNameCandidates(adapterId, toolName);
  if (!cands.length) return false;
  const expanded = new Set();
  for (const p of patterns) {
    const raw = String(p || '');
    if (!raw) continue;
    expanded.add(raw);
    expanded.add(toolNames.canonicalPattern(raw));
  }
  for (const p of expanded) {
    for (const c of cands) if (globMatch(p, c)) return true;
  }
  return false;
}

/** Tool name (legacy adapter__tool or canonical adapter_tool): is it disabled by explicit list or active mode? */
function isToolDisabledByMode(modeId, adapterId, toolName) {
  const mode = getMode(modeId);
  if (matchesToolPatterns(mode.denyTools, adapterId, toolName)) return true;
  if (Array.isArray(mode.allowTools) && mode.allowTools.length && !matchesToolPatterns(mode.allowTools, adapterId, toolName)) return true;
  return false;
}
function matchesAny(patterns, value) {
  if (!Array.isArray(patterns)) return false;
  const v = String(value == null ? '' : value);
  return patterns.some((p) => globMatch(p, v));
}
function isAdapterDeniedByMode(modeId, adapterId) {
  const mode = getMode(modeId);
  if (!Array.isArray(mode.denyAdapters)) return false;
  const want = toolNames.canonicalAdapterId(adapterId);
  return mode.denyAdapters.some((d) => d === adapterId || toolNames.canonicalAdapterId(d) === want);
}
function modeRequiresConfirm(modeId, adapterId, toolName) {
  const mode = getMode(modeId);
  return matchesToolPatterns(mode.requireConfirmTools, adapterId, toolName);
}

// Client contexts (equivalent of Serena contexts): integration presets exposed in the dashboard.
const CONTEXTS = [
  { id: 'agent', name: 'Agent', description: 'Generic agent runtime; stdio or HTTP MCP endpoint.', transport: 'stdio' },
  { id: 'antigravity', name: 'Antigravity', description: 'Antigravity agent environment; stdio MCP entry.', transport: 'stdio' },
  { id: 'chatgpt', name: 'ChatGPT', description: 'ChatGPT desktop/connectors; Streamable HTTP endpoint with token.', transport: 'http' },
  { id: 'claude-code', name: 'Claude Code', description: 'Claude Code CLI; stdio `marina mcp` entry (claude mcp add).', transport: 'stdio' },
  { id: 'codebuddy', name: 'CodeBuddy', description: 'CodeBuddy IDE/CLI; stdio MCP entry.', transport: 'stdio' },
  { id: 'codex', name: 'Codex', description: 'OpenAI Codex CLI; stdio MCP entry.', transport: 'stdio' },
  { id: 'context.template', name: 'Context template', description: 'Template preset for custom clients.', transport: 'stdio' },
  { id: 'copilot-cli', name: 'Copilot CLI', description: 'GitHub Copilot CLI; stdio MCP entry.', transport: 'stdio' },
  { id: 'desktop-app', name: 'Desktop app', description: 'Desktop MCP client config (Claude Desktop style JSON).', transport: 'stdio' },
  { id: 'grok', name: 'Grok', description: 'Grok client; stdio MCP entry.', transport: 'stdio' },
  { id: 'ide', name: 'IDE', description: 'Generic IDE integration; stdio MCP entry.', transport: 'stdio' },
  { id: 'jb-ai-assistant', name: 'JetBrains AI Assistant', description: 'JetBrains AI Assistant MCP config; stdio.', transport: 'stdio' },
  { id: 'jb-copilot-plugin', name: 'JetBrains Copilot plugin', description: 'JetBrains Copilot plugin MCP config; stdio.', transport: 'stdio' },
  { id: 'junie', name: 'Junie', description: 'JetBrains Junie; stdio MCP entry.', transport: 'stdio' },
  { id: 'oaicompat-agent', name: 'OpenAI-compatible agent', description: 'Custom OpenAI-compatible agent; stdio or HTTP.', transport: 'stdio' },
  { id: 'opencode-full', name: 'OpenCode (full)', description: 'OpenCode full context; stdio `marina mcp` (export opencode).', transport: 'stdio' },
  { id: 'vscode', name: 'VS Code', description: 'VS Code MCP config; stdio MCP entry.', transport: 'stdio' },
  { id: 'zcode', name: 'ZCode', description: 'ZCode client; stdio MCP entry.', transport: 'stdio' },
];
const DEFAULT_CONTEXT = 'opencode-full';

function contextHome() {
  return process.env.MARINA_HOME ? path.resolve(process.env.MARINA_HOME) : path.join(os.homedir(), '.marina');
}

function parseSimpleContext(filePath, text) {
  const ext = path.extname(filePath).toLowerCase();
  const obj = {};
  if (ext === '.json') {
    let parsed;
    try { parsed = JSON.parse(text); } catch (_) { return null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    for (const k of ['name', 'description', 'transport']) {
      if (parsed[k] != null) obj[k] = String(parsed[k]).trim();
    }
    return obj;
  }
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1];
    if (!['name', 'description', 'transport'].includes(key)) continue;
    let val = String(m[2] || '').trim();
    if (val === '|' || val === '>') continue;
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (val) obj[key] = val;
  }
  return obj;
}

function loadCustomContexts() {
  const dir = path.join(contextHome(), 'contexts');
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return []; }
  const seen = new Set(CONTEXTS.map((c) => c.id));
  const out = [];
  for (const ent of entries) {
    if (!ent || !ent.isFile()) continue;
    const ext = path.extname(ent.name).toLowerCase();
    if (!['.yml', '.yaml', '.json'].includes(ext)) continue;
    const base = ent.name.slice(0, -ext.length);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(base)) continue;
    if (seen.has(base)) continue;
    let obj;
    try { obj = parseSimpleContext(ent.name, fs.readFileSync(path.join(dir, ent.name), 'utf8')); } catch (_) { continue; }
    if (!obj) continue;
    const transport = String(obj.transport || 'stdio').toLowerCase() === 'http' ? 'http' : 'stdio';
    seen.add(base);
    out.push({
      id: base,
      name: obj.name || base,
      description: obj.description || ('Custom context from ' + path.join(dir, ent.name)),
      transport,
      source: 'custom',
      custom: true,
    });
  }
  return out;
}

function getContexts() {
  const builtins = CONTEXTS.map((c) => ({ ...c, source: 'built-in', custom: false }));
  return [...builtins, ...loadCustomContexts()];
}

module.exports = {
  MODES, CONTEXTS, DEFAULT_MODE, DEFAULT_CONTEXT, READ_ONLY_DENY, CONFIRM_WRITES,
  getMode, getContexts, matchesAny, globMatch, matchesToolPatterns, toolNameCandidates,
  isToolDisabledByMode, isAdapterDeniedByMode, modeRequiresConfirm,
  loadCustomContexts, parseSimpleContext,
};
