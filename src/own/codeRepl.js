'use strict';
/**
 * Marina own compact code-execution REPL (MIT, zero deps).
 * Persistent per-session JS sandbox with curated facades over Marina tools:
 * call, lsp, semantic, edit, fs, mem, debug, workspace. No host fs/process/require
 * globals are exposed; nested tool calls still pass through Marina policy/audit.
 */
const vm = require('node:vm');
const path = require('node:path');
const { AsyncLocalStorage } = require('node:async_hooks');
const sessionContext = new AsyncLocalStorage();

const MAX_CODE_CHARS = 64 * 1024;
const MAX_OUTPUT_CHARS = 200 * 1024;
const MAX_SESSIONS = 20;
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_CONSOLE_LINES = 200;

function clamp(n, min, max) { return Math.min(Math.max(Number(n) || 0, min), max); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(Number(ms) || 0, 30000)))); }
function safeSessionId(v) {
  const s = String(v == null || v === '' ? 'default' : v).trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(s)) throw new Error('session must match [A-Za-z0-9._-]{1,64}');
  return s;
}
function formatArg(v) {
  if (typeof v === 'string') return v;
  try {
    const s = JSON.stringify(v);
    return s === undefined ? String(v) : s;
  } catch (_) { return String(v); }
}
function normalizeValue(value, maxDepth = 6, seen = new WeakSet(), depth = 0) {
  if (value === undefined) return null;
  if (value === null) return null;
  const t = typeof value;
  if (t === 'string') return value.length > 12000 ? value.slice(0, 12000) + '…' : value;
  if (t === 'number') return Number.isFinite(value) ? value : String(value);
  if (t === 'boolean') return value;
  if (t === 'bigint') return value.toString() + 'n';
  if (t === 'function') return '[Function ' + (value.name || 'anonymous') + ']';
  if (t === 'symbol') return String(value);
  if (depth >= maxDepth) return '[MaxDepth]';
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    const out = value.slice(0, 200).map((v) => normalizeValue(v, maxDepth, seen, depth + 1));
    if (value.length > 200) out.push('… ' + (value.length - 200) + ' more items');
    return out;
  }
  if (value instanceof Error) return { name: value.name, message: value.message };
  const out = {};
  let count = 0;
  for (const k of Object.keys(value)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (count++ >= 100) { out['…'] = 'more keys omitted'; break; }
    out[k] = normalizeValue(value[k], maxDepth, seen, depth + 1);
  }
  return out;
}
function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  for (const v of Object.values(obj)) if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v);
  try { Object.freeze(obj); } catch (_) { /* ignore */ }
  return obj;
}

function createReplEngine(marina, ctx = {}) {
  const sessions = new Map();
  const projectDir = ctx.projectDir || process.cwd();

  // Hooks are context-realm functions invoked from the host. Passing host-realm
  // objects directly would expose host Object/Function constructors to sandbox
  // code (args.constructor.constructor('return process')()). Convert arguments
  // into context-realm JSON copies before invoking, and convert hook results back
  // to host-realm JSON copies before merging them into tool args.
  function toContextJson(session, hostValue) {
    const json = JSON.stringify(hostValue === undefined ? null : hostValue);
    if (json === undefined) return undefined;
    const context = session && session.context;
    if (!context) return undefined;
    context.__marinaHookJson = json;
    try {
      return vm.runInContext('(() => { const v = JSON.parse(globalThis.__marinaHookJson); delete globalThis.__marinaHookJson; return v; })()', context, { timeout: 1000 });
    } finally {
      try { vm.runInContext('delete globalThis.__marinaHookJson', context, { timeout: 1000 }); } catch (_) { /* ignore */ }
    }
  }
  function fromContextJson(value) {
    if (value === undefined) return undefined;
    const json = JSON.stringify(value);
    return json === undefined ? undefined : JSON.parse(json);
  }
  async function callTool(tool, args) {
    const name = String(tool || '').trim();
    if (!name) throw new Error('tool name is required');
    if (/repl_(?:run|reset|inspect)$/i.test(name)) throw new Error('nested REPL calls are not allowed');
    if (!marina || typeof marina.call !== 'function') throw new Error('Marina router is not available for REPL tool calls');
    const next = { ...(args && typeof args === 'object' && !Array.isArray(args) ? args : {}) };
    const normKey = (val) => {
      if (typeof val !== 'string' || !val.trim() || path.isAbsolute(val)) return val;
      return path.resolve(projectDir, val);
    };
    if (/^(?:filesystem_|file_tools_|lsp_|semantic_|code_tools_)/.test(name)) {
      for (const k of ['path', 'file', 'source', 'destination']) {
        if (typeof next[k] === 'string') next[k] = normKey(next[k]);
      }
      for (const k of ['paths', 'files']) {
        if (Array.isArray(next[k])) next[k] = next[k].map((v) => (typeof v === 'string' ? normKey(v) : v));
      }
    }
    if (/^filesystem_/.test(name)) {
      for (const k of ['from', 'to', 'targetPath']) if (typeof next[k] === 'string') next[k] = normKey(next[k]);
    }
    // The outer workspace_repl_run call is itself gated by mode/policy confirmation;
    // propagate confirmation to nested tool calls so confirmed scripts can mutate.
    if (next.__confirm === undefined) next.__confirm = true;
    const session = sessionContext.getStore();
    if (session && !session.inHook) {
      const nextCallCount = (session.callsThisRun || 0) + 1;
      if (nextCallCount > (session.maxCallsThisRun || 50)) {
        throw new Error('REPL tool call limit exceeded (' + (session.maxCallsThisRun || 50) + ' calls per run; pass maxCalls to raise up to 500)');
      }
      session.callsThisRun = nextCallCount;
      for (const fn of session.hooks.before) {
        session.inHook = true;
        try {
          const hookResult = await fn(name, toContextJson(session, next));
          if (hookResult === false) throw new Error('blocked by REPL before hook: ' + name);
          if (hookResult && typeof hookResult === 'object' && !Array.isArray(hookResult)) Object.assign(next, fromContextJson(hookResult));
        } finally { session.inHook = false; }
      }
    }
    const startedAt = Date.now();
    let res = null, text = '', parsed = null, failure = null;
    try {
      res = await marina.call(name, next);
      text = res && Array.isArray(res.content) && res.content[0] && res.content[0].text != null
        ? String(res.content[0].text) : '';
      if (res && res.isError) {
        const err = new Error(text || ('tool failed: ' + name));
        err.tool = name;
        err.isError = true;
        throw err;
      }
      try { parsed = JSON.parse(text); } catch (_) { parsed = text; }
    } catch (e) {
      failure = e;
    }
    if (session && !session.inHook) {
      const info = {
        tool: name, args: next, ok: !failure,
        ...(failure ? { error: failure.message } : { result: parsed }),
        durationMs: Date.now() - startedAt,
      };
      for (const fn of session.hooks.after) {
        session.inHook = true;
        try { await fn(toContextJson(session, info)); }
        catch (e) {
          if (session.hookErrors.length < 50) session.hookErrors.push({ tool: name, phase: 'after', error: e && e.message ? e.message : String(e), at: Date.now() });
        } finally { session.inHook = false; }
      }
    }
    if (failure) throw failure;
    return parsed;
  }

  const callFacade = async (tool, args) => callTool(tool, args || {});
  const asArgs = (v, extra) => (v && typeof v === 'object' && !Array.isArray(v) ? { ...v, ...(extra || {}) } : { ...(extra || {}) });

  const lsp = deepFreeze({
    call: async (tool, args) => {
      const n = String(tool || '');
      if (!/^lsp_[a-z0-9_]+$/.test(n)) throw new Error('lsp.call only allows lsp_* tools');
      return callTool(n, args || {});
    },
    status: () => callTool('lsp_status', {}),
    diagnosticsAll: (path, opts) => callTool('lsp_diagnostics_all', { path, ...asArgs(opts) }),
    renameFile: (path, targetPath, opts) => callTool('lsp_rename_file', { path, targetPath, ...asArgs(opts) }),
    createFile: (path, content, opts) => callTool('lsp_create_file', { path, content, ...asArgs(opts) }),
    deleteFile: (path, opts) => callTool('lsp_delete_file', { path, ...asArgs(opts) }),
    workspaceEdit: (edit, opts) => callTool('lsp_workspace_edit_apply', { edit, ...asArgs(opts) }),
    intel: (path, opts) => callTool('lsp_code_intelligence', { path, ...asArgs(opts) }),
    diagnostics: (path, opts) => callTool('lsp_diagnostics', { path, ...asArgs(opts) }),
    workspaceDiagnostics: (opts) => callTool('lsp_workspace_diagnostics', asArgs(opts)),
    symbols: (path, opts) => callTool('lsp_document_symbols', { path, ...asArgs(opts) }),
    definition: (path, line, character) => callTool('lsp_definition', { path, line, character }),
    declaration: (path, line, character) => callTool('lsp_declaration', { path, line, character }),
    typeDefinition: (path, line, character) => callTool('lsp_type_definition', { path, line, character }),
    references: (path, line, character, opts) => callTool('lsp_references', { path, line, character, ...asArgs(opts) }),
    hover: (path, line, character) => callTool('lsp_hover', { path, line, character }),
    implementation: (path, line, character) => callTool('lsp_implementation', { path, line, character }),
    completion: (path, line, character, opts) => callTool('lsp_completion', { path, line, character, ...asArgs(opts) }),
    codeActions: (path, line, character, opts) => callTool('lsp_code_actions', { path, line, character, ...asArgs(opts) }),
    renamePreview: (path, line, character, newName) => callTool('lsp_rename_preview', { path, line, character, newName }),
    rename: (path, line, character, newName, opts) => callTool('lsp_rename', { path, line, character, newName, ...asArgs(opts) }),
    formatPreview: (path, opts) => callTool('lsp_format_preview', { path, ...asArgs(opts) }),
    format: (path, opts) => callTool('lsp_format_document', { path, ...asArgs(opts) }),
    safeDelete: (path, line, character, opts) => callTool('lsp_safe_delete', { path, line, character, ...asArgs(opts) }),
    moveSymbol: (path, line, character, toPath, opts) => callTool('lsp_move_symbol', { path, line, character, toPath, ...asArgs(opts) }),
    inline: (path, line, character, opts) => callTool('lsp_inline_symbol', { path, line, character, ...asArgs(opts) }),
    callHierarchy: (path, line, character, opts) => callTool('lsp_call_hierarchy', { path, line, character, ...asArgs(opts) }),
    typeHierarchy: (path, line, character, opts) => callTool('lsp_type_hierarchy', { path, line, character, ...asArgs(opts) }),
    definitionAll: (path, line, character, opts) => callTool('lsp_definition_all', { path, line, character, ...asArgs(opts) }),
    referencesAll: (path, line, character, opts) => callTool('lsp_references_all', { path, line, character, ...asArgs(opts) }),
    hoverAll: (path, line, character, opts) => callTool('lsp_hover_all', { path, line, character, ...asArgs(opts) }),
    documentLinkResolve: (path, opts) => callTool('lsp_document_link_resolve', { path, ...asArgs(opts) }),
    semanticTokensDelta: (path, opts) => callTool('lsp_semantic_tokens_delta', { path, ...asArgs(opts) }),
    saveDocument: (path, opts) => callTool('lsp_save_document', { path, ...asArgs(opts) }),
    diagnosticsSummary: (opts) => callTool('lsp_diagnostics_summary', asArgs(opts)),
    workspaceDiagnostic: (opts) => callTool('lsp_workspace_diagnostic', asArgs(opts)),
    documentDiagnostic: (path, opts) => callTool('lsp_document_diagnostic', { path, ...asArgs(opts) }),
    codeActionApply: (path, opts) => callTool('lsp_code_action_apply', { path, ...asArgs(opts) }),
    codeActionResolve: (path, opts) => callTool('lsp_code_action_resolve', { path, ...asArgs(opts) }),
    organizeImports: (path, opts) => callTool('lsp_organize_imports', { path, ...asArgs(opts) }),
    fixAll: (path, opts) => callTool('lsp_fix_all', { path, ...asArgs(opts) }),
    signatureHelp: (path, line, character) => callTool('lsp_signature_help', { path, line, character }),
    documentSymbols: (path, opts) => callTool('lsp_document_symbols', { path, ...asArgs(opts) }),
    workspaceSymbols: (query, opts) => callTool('lsp_workspace_symbols', { query, ...asArgs(opts) }),
    findSymbol: (query, opts) => callTool('lsp_find_symbol', { query, ...asArgs(opts) }),
    prepareRename: (path, line, character) => callTool('lsp_prepare_rename', { path, line, character }),
    formatDocument: (path, opts) => callTool('lsp_format_document', { path, ...asArgs(opts) }),
    rangeFormattingPreview: (path, range, opts) => callTool('lsp_range_formatting_preview', { path, range, ...asArgs(opts) }),
    onTypeFormattingPreview: (path, line, character, ch, opts) => callTool('lsp_on_type_formatting_preview', { path, line, character, ch, ...asArgs(opts) }),
    semanticTokens: (path, opts) => callTool('lsp_semantic_tokens', { path, ...asArgs(opts) }),
    semanticTokensRange: (path, range, opts) => callTool('lsp_semantic_tokens_range', { path, range, ...asArgs(opts) }),
    inlayHints: (path, opts) => callTool('lsp_inlay_hints', { path, ...asArgs(opts) }),
    codeLens: (path, opts) => callTool('lsp_code_lens', { path, ...asArgs(opts) }),
    foldingRanges: (path, opts) => callTool('lsp_folding_ranges', { path, ...asArgs(opts) }),
    documentLinks: (path, opts) => callTool('lsp_document_links', { path, ...asArgs(opts) }),
    documentHighlights: (path, line, character, opts) => callTool('lsp_document_highlights', { path, line, character, ...asArgs(opts) }),
    selectionRanges: (path, positions, opts) => callTool('lsp_selection_ranges', { path, positions, ...asArgs(opts) }),
    documentColors: (path, opts) => callTool('lsp_document_colors', { path, ...asArgs(opts) }),
    colorPresentation: (path, color, range, opts) => callTool('lsp_color_presentation', { path, color, range, ...asArgs(opts) }),
    linkedEditingRanges: (path, line, character) => callTool('lsp_linked_editing_ranges', { path, line, character }),
    inlineValues: (path, range, opts) => callTool('lsp_inline_values', { path, range, ...asArgs(opts) }),
    monikers: (path, line, character, opts) => callTool('lsp_monikers', { path, line, character, ...asArgs(opts) }),
    completionResolve: (path, item, opts) => callTool('lsp_completion_resolve', { path, item, ...asArgs(opts) }),
    codeLensResolve: (path, lens, opts) => callTool('lsp_code_lens_resolve', { path, lens, ...asArgs(opts) }),
    inlayHintResolve: (path, hint, opts) => callTool('lsp_inlay_hint_resolve', { path, hint, ...asArgs(opts) }),
    workspaceSymbolResolve: (path, symbol, opts) => callTool('lsp_workspace_symbol_resolve', { path, symbol, ...asArgs(opts) }),
    willSaveEdits: (path, opts) => callTool('lsp_will_save_edits', { path, ...asArgs(opts) }),
    sendConfiguration: (opts) => callTool('lsp_send_configuration', asArgs(opts)),
    setTrace: (opts) => callTool('lsp_set_trace', asArgs(opts)),
    restartServer: (server) => callTool('lsp_restart_server', { server }),
    stopServer: (server) => callTool('lsp_stop_server', { server }),
    smoke: (opts) => callTool('lsp_smoke', asArgs(opts)),
  });

  const semantic = deepFreeze({
    index: (opts) => callTool('semantic_index_project', asArgs(opts)),
    search: (query, opts) => callTool('semantic_search', { query, ...asArgs(opts) }),
    context: (query, opts) => callTool('semantic_context', { query, ...asArgs(opts) }),
    symbols: (query, opts) => callTool('semantic_search_symbols', { query, ...asArgs(opts) }),
    symbol: (name, opts) => callTool('semantic_symbol_context', { name, ...asArgs(opts) }),
    callGraph: (name, opts) => callTool('semantic_call_graph', { name, ...asArgs(opts) }),
    typeHierarchy: (name, opts) => callTool('semantic_type_hierarchy', { name, ...asArgs(opts) }),
    impact: (filePath, opts) => callTool('semantic_impact_analysis', { path: filePath, ...asArgs(opts) }),
    related: (filePath, opts) => callTool('semantic_related_files', { path: filePath, ...asArgs(opts) }),
    diagnostics: (filePath, opts) => callTool('semantic_diagnostics', { path: filePath, ...asArgs(opts) }),
    debugFailure: (error, opts) => callTool('semantic_debug_failure', { error, ...asArgs(opts) }),
    edit: (name, action, text, opts) => callTool('semantic_edit_symbol', { name, action, text, ...asArgs(opts) }),
    replaceSymbolBody: (name, body, opts) => callTool('semantic_edit_symbol', { name, action: 'replace', text: body, ...asArgs(opts) }),
    insertBeforeSymbol: (name, text, opts) => callTool('semantic_edit_symbol', { name, action: 'insert_before', text, ...asArgs(opts) }),
    insertAfterSymbol: (name, text, opts) => callTool('semantic_edit_symbol', { name, action: 'insert_after', text, ...asArgs(opts) }),
    safeDeleteSymbol: (name, opts) => callTool('semantic_edit_symbol', { name, action: 'delete', ...asArgs(opts) }),
    inlineSymbol: (filePath, name, opts) => callTool('semantic_inline_symbol', { path: filePath, name, ...asArgs(opts) }),
    restart: () => callTool('semantic_restart_language_server', {}),
  });

  const fsFacade = deepFreeze({
    read: (filePath, opts) => callTool('filesystem_read_file', { path: filePath, ...asArgs(opts) }),
    list: (dirPath) => callTool('filesystem_list_dir', { path: dirPath || '.' }),
    stat: (filePath) => callTool('filesystem_stat', { path: filePath }),
    search: (pattern, opts) => callTool('filesystem_search', { pattern, ...asArgs(opts) }),
    tree: (dirPath) => callTool('filesystem_directory_tree', { path: dirPath || '.' }),
    writeFile: (filePath, content, opts) => callTool('filesystem_write_file', { path: filePath, content, ...asArgs(opts) }),
    editFile: (filePath, edits, opts) => callTool('filesystem_edit_file', { path: filePath, edits, ...asArgs(opts) }),
    createDirectory: (dirPath) => callTool('filesystem_create_directory', { path: dirPath }),
    moveFile: (source, destination, opts) => callTool('filesystem_move_file', { source, destination, ...asArgs(opts) }),
    copyFile: (source, destination, opts) => callTool('filesystem_copy_file', { source, destination, ...asArgs(opts) }),
    readMultiple: (paths) => callTool('filesystem_read_multiple_files', { paths }),
    searchFiles: (pattern, opts) => callTool('filesystem_search_files', { path: opts && opts.path, pattern, ...asArgs(opts) }),
    findFile: (name, opts) => callTool('filesystem_find_file', { path: opts && opts.path, name, ...asArgs(opts) }),
    replaceContent: (filePath, content, opts) => callTool('filesystem_replace_content', { path: filePath, content, ...asArgs(opts) }),
    replaceLines: (filePath, startLine, endLine, content, opts) => callTool('filesystem_replace_lines', { path: filePath, startLine, endLine, content, ...asArgs(opts) }),
    insertAtLine: (filePath, line, content, opts) => callTool('filesystem_insert_at_line', { path: filePath, line, content, ...asArgs(opts) }),
    deleteLines: (filePath, startLine, endLine, opts) => callTool('filesystem_delete_lines', { path: filePath, startLine, endLine, ...asArgs(opts) }),
    replaceInFiles: (pattern, replacement, opts) => callTool('filesystem_replace_in_files', { pattern, replacement, ...asArgs(opts) }),
    waitForFile: (filePath, opts) => callTool('filesystem_wait_for_file', { path: filePath, ...asArgs(opts) }),
    waitForChange: (filePath, opts) => callTool('filesystem_wait_for_change', { path: filePath, ...asArgs(opts) }),
    unifiedDiff: (left, right, opts) => callTool('filesystem_unified_diff', { left, right, ...asArgs(opts) }),
  });

  const edit = deepFreeze({
    renamePreview: (oldName, newName, opts) => callTool('code_tools_rename_symbol_preview', { oldName, newName, ...asArgs(opts) }),
    rename: (oldName, newName, opts) => callTool('code_tools_rename_symbol', { oldName, newName, ...asArgs(opts) }),
    applyPatch: (patch, opts) => callTool('filesystem_apply_patch', { patch, ...asArgs(opts) }),
    symbol: semantic.edit,
    replaceSymbolBody: semantic.replaceSymbolBody,
    insertBeforeSymbol: semantic.insertBeforeSymbol,
    insertAfterSymbol: semantic.insertAfterSymbol,
    safeDeleteSymbol: semantic.safeDeleteSymbol,
    inlineSymbol: semantic.inlineSymbol,
    writeFile: fsFacade.writeFile,
    editFile: fsFacade.editFile,
    createFile: lsp.createFile,
    deleteFile: lsp.deleteFile,
    renameFile: lsp.renameFile,
    applyWorkspaceEdit: lsp.workspaceEdit,
    organizeImports: lsp.organizeImports,
    fixAll: lsp.fixAll,
  });

  const mem = deepFreeze({
    list: (opts) => callTool('memory_list', asArgs(opts)),
    get: (name, opts) => callTool('memory_get', { name, ...asArgs(opts) }),
    save: (note) => callTool('memory_save', asArgs(note)),
    delete: (id) => callTool('memory_delete', { id }),
    projectList: () => callTool('memory_project_list', {}),
    projectRead: (name) => callTool('memory_project_read', { name }),
    projectWrite: (name, content) => callTool('memory_project_write', { name, content }),
    projectDelete: (name) => callTool('memory_project_delete', { name }),
    stats: () => callTool('memory_stats', {}),
    export: () => callTool('memory_export', {}),
  });

  const git = deepFreeze({
    call: async (tool, args) => {
      const n = String(tool || '');
      if (!/^git_own_[a-z0-9_]+$/.test(n)) throw new Error('git.call only allows git_own_* tools');
      return callTool(n, args || {});
    },
    status: (opts) => callTool('git_own_status', asArgs(opts)),
    diff: (opts) => callTool('git_own_diff', asArgs(opts)),
    diffUnstaged: (opts) => callTool('git_own_diff_unstaged', asArgs(opts)),
    diffStaged: (opts) => callTool('git_own_diff_staged', asArgs(opts)),
    log: (opts) => callTool('git_own_log', asArgs(opts)),
    show: (opts) => callTool('git_own_show', asArgs(opts)),
    blame: (opts) => callTool('git_own_blame', asArgs(opts)),
    branch: (opts) => callTool('git_own_branch', asArgs(opts)),
    branchList: (opts) => callTool('git_own_branch_list', asArgs(opts)),
    lsFiles: (opts) => callTool('git_own_ls_files', asArgs(opts)),
    lsTree: (opts) => callTool('git_own_ls_tree', asArgs(opts)),
    diffStats: (opts) => callTool('git_own_diff_stats', asArgs(opts)),
    diffNameStatus: (opts) => callTool('git_own_diff_name_status', asArgs(opts)),
    changedFiles: (opts) => callTool('git_own_changed_files', asArgs(opts)),
    stashList: (opts) => callTool('git_own_stash_list', asArgs(opts)),
    stashShow: (opts) => callTool('git_own_stash_show', asArgs(opts)),
    add: (opts) => callTool('git_own_add', asArgs(opts)),
    commit: (opts) => callTool('git_own_commit', asArgs(opts)),
    reset: (opts) => callTool('git_own_reset', asArgs(opts)),
    checkout: (opts) => callTool('git_own_checkout', asArgs(opts)),
    createBranch: (opts) => callTool('git_own_create_branch', asArgs(opts)),
    stashSave: (opts) => callTool('git_own_stash_save', asArgs(opts)),
  });

  const skills = deepFreeze({
    list: (opts) => callTool('skills_list', asArgs(opts)),
    search: (query, opts) => callTool('skills_search', { query, ...asArgs(opts) }),
    get: (name, opts) => callTool('skills_get', { name, ...asArgs(opts) }),
    context: (opts) => callTool('skills_context', asArgs(opts)),
    stats: () => callTool('skills_stats', {}),
  });

  const debug = deepFreeze({
    diagnostics: (filePath) => callTool('workspace_get_diagnostics_for_file', { path: filePath }),
    symbolDiagnostics: (name, opts) => callTool('workspace_get_diagnostics_for_symbol', { name, ...asArgs(opts) }),
    bugScan: (opts) => callTool('bug_hunter_scan', asArgs(opts)),
    fileDiagnostics: (filePath, opts) => callTool('semantic_diagnostics', { path: filePath, ...asArgs(opts) }),
    failure: (error, opts) => callTool('semantic_debug_failure', { error, ...asArgs(opts) }),
    async context(name, opts) {
      const o = asArgs(opts);
      const out = { symbol: null, graph: null, types: null, errors: [] };
      for (const [key, tool] of [['symbol', 'semantic_symbol_context'], ['graph', 'semantic_call_graph'], ['types', 'semantic_type_hierarchy']]) {
        try { out[key] = await callTool(tool, { name, ...o }); }
        catch (e) { out.errors.push({ section: key, error: e.message }); }
      }
      return out;
    },
  });

  const workspace = deepFreeze({
    config: () => callTool('workspace_get_current_config', {}),
    route: (task, opts) => callTool('workspace_route_task', { task, ...asArgs(opts) }),
    instructions: () => callTool('workspace_initial_instructions', {}),
    info: () => callTool('workspace_marina_info', {}),
  });

  function buildSandbox(session, output) {
    const push = (prefix) => (...args) => {
      if (output.lines.length < MAX_CONSOLE_LINES) output.lines.push(prefix + args.map(formatArg).join(' '));
    };
    const consoleObj = deepFreeze({
      log: push(''), info: push(''), debug: push(''), warn: push('[warn] '), error: push('[error] '),
    });
    const hooks = deepFreeze({
      before(fn) {
        if (typeof fn !== 'function') throw new TypeError('hooks.before requires a function(tool, args)');
        session.hooks.before.push(fn);
        return session.hooks.before.length;
      },
      after(fn) {
        if (typeof fn !== 'function') throw new TypeError('hooks.after requires a function(info)');
        session.hooks.after.push(fn);
        return session.hooks.after.length;
      },
      clear(kind) {
        const k = kind == null ? 'all' : String(kind);
        if (k === 'before' || k === 'all') session.hooks.before.length = 0;
        if (k === 'after' || k === 'all') session.hooks.after.length = 0;
        return { before: session.hooks.before.length, after: session.hooks.after.length };
      },
      list() {
        return { before: session.hooks.before.length, after: session.hooks.after.length };
      },
    });
    const hostFacades = {
      console: consoleObj,
      print: consoleObj.log,
      sleep,
      call: callFacade,
      hooks,
      lsp,
      semantic,
      edit,
      fs: fsFacade,
      mem,
      memory: mem,
      git,
      skills,
      debug,
      workspace,
      __projectDir: projectDir,
      __sessionId: session.id,
    };
    // Realm isolation: host functions/objects must never cross into the sandbox.
    // A host-realm function's `.constructor` is the host Function constructor, which
    // lets sandbox code reach host process/require (vm escape). So the facades are
    // mirrored by context-realm wrappers created INSIDE the context: their
    // .constructor is the context Function (code generation disabled), host
    // delegates stay reachable only through wrapper closures, return values are
    // JSON-round-tripped into context-realm copies, and thrown errors are converted
    // to plain context-realm {name,message} objects.
    const sandbox = { __marinaHostFacades: hostFacades };
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false }, name: 'marina-repl-' + session.id });
    vm.runInContext(`(() => {
      const host = globalThis.__marinaHostFacades;
      const cache = new WeakMap();
      const clone = (v) => {
        if (v === undefined) return v;
        try { return JSON.parse(JSON.stringify(v)); } catch (_) { return v; }
      };
      const toPlain = (e) => JSON.parse(JSON.stringify({ name: (e && e.name) || 'Error', message: String(e && e.message ? e.message : e), tool: e && e.tool ? String(e.tool) : undefined }));
      const wrapFn = (fn) => {
        if (cache.has(fn)) return cache.get(fn);
        const w = (...args) => {
          let v;
          try { v = fn(...args); } catch (e) { throw toPlain(e); }
          // Promise-returning facades go through a context-realm async trampoline so
          // the sandbox only ever holds context-realm promises (a host Promise's
          // .constructor would be the host Function escape hatch). Synchronous
          // facades (hooks/console) keep their synchronous return values.
          if (v && typeof v.then === 'function') return (async () => { try { return clone(await v); } catch (e) { throw toPlain(e); } })();
          return clone(v);
        };
        cache.set(fn, w);
        return w;
      };
      const objCache = new WeakMap();
      const mirror = (v) => {
        if (typeof v === 'function') return wrapFn(v);
        if (v && typeof v === 'object') {
          if (objCache.has(v)) return objCache.get(v);
          const o = {};
          objCache.set(v, o);
          for (const k of Object.keys(v)) o[k] = mirror(v[k]);
          return Object.freeze(o);
        }
        return v;
      };
      const mirrored = mirror(host);
      for (const k of Object.keys(mirrored)) globalThis[k] = mirrored[k];
      delete globalThis.__marinaHostFacades;
    })();`, context, { timeout: 1000 });
    vm.runInContext('globalThis.vars = Object.create(null);', context, { timeout: 1000 });
    return context;
  }

  function pruneSessions() {
    const now = Date.now();
    for (const [id, s] of [...sessions]) {
      if (now - s.updatedAt > SESSION_TTL_MS) sessions.delete(id);
    }
    while (sessions.size > MAX_SESSIONS) {
      const oldest = [...sessions.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)[0];
      if (!oldest) break;
      sessions.delete(oldest[0]);
    }
  }

  function getSession(id) {
    pruneSessions();
    let s = sessions.get(id);
    if (!s) {
      const output = { lines: [] };
      const session = {
        id, createdAt: Date.now(), updatedAt: Date.now(), output,
        hooks: { before: [], after: [] }, hookErrors: [], history: [],
        callsThisRun: 0, maxCallsThisRun: 50, inHook: false,
      };
      session.context = buildSandbox(session, output);
      s = session;
      sessions.set(id, s);
    }
    return s;
  }

  function varsSnapshot(session) {
    try {
      const json = vm.runInContext('JSON.stringify(globalThis.vars)', session.context, { timeout: 1000 });
      return JSON.parse(json || '{}');
    } catch (_) { return { note: 'vars could not be serialized (non-JSON value stored)' }; }
  }

  function sessionMeta(session) {
    return {
      hooks: { before: session.hooks.before.length, after: session.hooks.after.length },
      historyCount: session.history.length,
    };
  }

  async function run(args = {}) {
    const code = String(args.code == null ? '' : args.code);
    if (!code.trim()) return { ok: false, error: 'code is required' };
    if (code.length > MAX_CODE_CHARS) return { ok: false, error: 'code too long (max ' + MAX_CODE_CHARS + ' chars)' };
    let session;
    try { session = getSession(safeSessionId(args.session)); }
    catch (e) { return { ok: false, error: e.message }; }
    const timeoutMs = clamp(args.timeoutMs == null ? 10000 : args.timeoutMs, 100, 30000);
    const maxOutputChars = clamp(args.maxOutputChars == null ? 30000 : args.maxOutputChars, 500, MAX_OUTPUT_CHARS);
    session.maxCallsThisRun = clamp(args.maxCalls == null ? 50 : args.maxCalls, 1, 500);
    session.callsThisRun = 0;
    session.updatedAt = Date.now();
    session.output.lines = [];
    const started = Date.now();
    const filename = 'marina-repl-' + session.id + '.js';
    let script;
    const trimmed = code.trim();
    try {
      script = new vm.Script('(async () => (' + trimmed + '\n))()', { filename });
    } catch (_) {
      try { script = new vm.Script('(async () => {\n' + code + '\n})()', { filename }); }
      catch (e) {
        return { ok: false, session: session.id, error: 'SyntaxError: ' + (e && e.message ? e.message : String(e)), stdout: '', stderr: '', durationMs: Date.now() - started };
      }
    }
    let value;
    try {
      await sessionContext.run(session, async () => {
        const syncValue = script.runInContext(session.context, { timeout: timeoutMs, breakOnSigint: false });
        let timer;
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('REPL code timed out after ' + timeoutMs + 'ms'), { code: 'REPL_TIMEOUT' })), timeoutMs);
        });
        try { value = await Promise.race([Promise.resolve(syncValue), timeoutPromise]); }
        finally { clearTimeout(timer); }
      });
    } catch (e) {
      const stdout = session.output.lines.join('\n');
      const errMsg = (e && e.name ? e.name + ': ' : '') + (e && e.message ? e.message : String(e));
      session.history.push({ at: new Date().toISOString(), codePreview: trimmed.slice(0, 160), ok: false, error: errMsg.slice(0, 300), durationMs: Date.now() - started, toolCalls: session.callsThisRun });
      if (session.history.length > 50) session.history.shift();
      session.updatedAt = Date.now();
      return {
        ok: false, session: session.id, error: errMsg,
        stdout, stderr: e && e.code === 'REPL_TIMEOUT' ? stdout : '',
        durationMs: Date.now() - started,
        vars: varsSnapshot(session), toolCalls: session.callsThisRun, ...sessionMeta(session),
      };
    }
    session.updatedAt = Date.now();
    session.history.push({ at: new Date().toISOString(), codePreview: trimmed.slice(0, 160), ok: true, durationMs: Date.now() - started, toolCalls: session.callsThisRun });
    if (session.history.length > 50) session.history.shift();
    const stdout = session.output.lines.join('\n');
    const normalized = normalizeValue(value);
    const output = {
      ok: true, session: session.id, result: normalized, stdout,
      durationMs: Date.now() - started,
      vars: varsSnapshot(session),
      toolCalls: session.callsThisRun, ...sessionMeta(session),
      sessionsCount: sessions.size,
    };
    let jsonText = JSON.stringify(output, null, 2);
    if (jsonText.length > maxOutputChars) {
      output.truncated = true;
      if (typeof output.result === 'string' && output.result.length > 4000) output.result = output.result.slice(0, 4000) + '…[truncated]';
      if (typeof output.stdout === 'string' && output.stdout.length > 4000) output.stdout = output.stdout.slice(0, 4000) + '…[truncated]';
      jsonText = JSON.stringify(output, null, 2);
      if (jsonText.length > maxOutputChars) jsonText = jsonText.slice(0, Math.max(0, maxOutputChars - 30)) + '\n...[truncated]';
    }
    return JSON.parse(jsonText);
  }

  function reset(args = {}) {
    if (args.all === true) {
      const cleared = sessions.size;
      sessions.clear();
      return { ok: true, reset: 'all', cleared };
    }
    let id;
    try { id = safeSessionId(args.session); } catch (e) { return { ok: false, error: e.message }; }
    const had = sessions.delete(id);
    return { ok: true, reset: id, cleared: had ? 1 : 0, sessions: sessions.size };
  }

  function inspect(args = {}) {
    pruneSessions();
    let id;
    try { id = safeSessionId(args.session); } catch (e) { return { ok: false, error: e.message }; }
    const s = sessions.get(id);
    if (!s) return { ok: true, exists: false, session: id };
    return {
      ok: true, exists: true, session: id,
      createdAt: new Date(s.createdAt).toISOString(), updatedAt: new Date(s.updatedAt).toISOString(),
      vars: varsSnapshot(s), hooks: { before: s.hooks.before.length, after: s.hooks.after.length },
      hookErrors: s.hookErrors.slice(-10), history: s.history.slice(-20),
    };
  }

  function listSessions() {
    pruneSessions();
    return [...sessions.values()].map((s) => ({ id: s.id, createdAt: new Date(s.createdAt).toISOString(), updatedAt: new Date(s.updatedAt).toISOString(), hooks: { before: s.hooks.before.length, after: s.hooks.after.length }, historyCount: s.history.length }));
  }

  return { run, reset, inspect, listSessions, callTool };
}

module.exports = { createReplEngine, normalizeValue };
