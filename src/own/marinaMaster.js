'use strict';
/**
 * Marina Master Tools (own, MIT, clean-room).
 *
 * One independent master adapter exposing all 53 capabilities that an external
 * Serena/JetBrains MCP server would otherwise provide — implemented by Marina's
 * own adapters and Marina-native tool names (no external LSP, no JetBrains, no
 * Serena code copied or required).
 */
const fs = require('node:fs');
const path = require('node:path');
const { getHome } = require('../config');
const { createFilesystemAdapter } = require('./filesystem');
const { createMemoryAdapter } = require('./memory');
const { createCodeToolsAdapter, createPowershellAdapter } = require('./extra');
const { createSemanticAdapter } = require('./semantic');
const { createWorkspaceAdapter } = require('./workspace');

const PROMPTS_DIR = path.resolve(__dirname, '..', '..', 'resources', 'prompts');
const MAX_PROMPT_FILES = 200;
const MAX_PROMPT_BYTES = 128 * 1024;
const MAX_PROMPT_ARG_CHARS = 12000;
let bundledPromptCache = null;
let bundledPromptCacheKey = '';

function parseBundledPromptFile(file) {
  let raw;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_PROMPT_BYTES) return null;
    raw = fs.readFileSync(file, 'utf8');
  } catch (_) { return null; }
  let body = raw.replace(/\r\n/g, '\n');
  let meta = {};
  if (body.startsWith('---\n')) {
    const end = body.indexOf('\n---', 3);
    if (end < 0) return null;
    const fm = body.slice(4, end);
    body = body.slice(end + 4).replace(/^\n/, '');
    for (const line of fm.split('\n')) {
      const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      if (!m) continue;
      const key = m[1].toLowerCase();
      let val = m[2].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      if (key === 'argument') {
        if (!Array.isArray(meta.arguments)) meta.arguments = [];
        const idx = val.indexOf('|');
        const argName = (idx >= 0 ? val.slice(0, idx) : val).trim();
        const argDesc = (idx >= 0 ? val.slice(idx + 1) : '').trim();
        if (/^[A-Za-z0-9_-]{1,60}$/.test(argName)) meta.arguments.push({ name: argName, description: argDesc || ('Value for ' + argName), required: false });
      } else meta[key] = val;
    }
  }
  const name = String(meta.name || '').trim();
  if (!/^[a-z0-9_]{1,60}$/.test(name)) return null;
  body = body.trim();
  if (!body) return null;
  return {
    name,
    description: String(meta.description || ('Marina bundled prompt: ' + name)).slice(0, 300),
    arguments: Array.isArray(meta.arguments) ? meta.arguments.slice(0, 8) : [],
    template: body.slice(0, MAX_PROMPT_BYTES),
  };
}

function packPromptDirs() {
  const out = [];
  const packsDir = path.join(getHome(), 'packs');
  try {
    for (const ent of fs.readdirSync(packsDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const dir = path.join(packsDir, ent.name, 'prompts');
      if (fs.existsSync(dir)) out.push(dir);
    }
  } catch (_) { /* no packs installed */ }
  return out.sort();
}

function promptDirs() { return [PROMPTS_DIR, ...packPromptDirs()]; }

function promptCacheKey(dirs) {
  return dirs.map((dir) => {
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.md')).sort().slice(0, MAX_PROMPT_FILES).map((f) => {
        try { const st = fs.statSync(path.join(dir, f)); return f + ':' + Math.floor(st.mtimeMs || 0) + ':' + (st.size || 0); } catch (_) { return f; }
      });
    } catch (_) { files = []; }
    return dir + '|' + files.join(',');
  }).join('||');
}

function loadBundledPrompts() {
  const dirs = promptDirs();
  const key = promptCacheKey(dirs);
  if (bundledPromptCache && bundledPromptCacheKey === key) return bundledPromptCache;
  const list = [];
  const seen = new Set();
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.md')).sort(); } catch (_) { files = []; }
    for (const file of files.slice(0, MAX_PROMPT_FILES)) {
      const p = parseBundledPromptFile(path.join(dir, file));
      if (!p || seen.has(p.name)) continue;
      seen.add(p.name);
      list.push(p);
    }
  }
  bundledPromptCache = list;
  bundledPromptCacheKey = key;
  return list;
}

function renderBundledPrompt(prompt, args) {
  let text = prompt.template;
  for (const arg of prompt.arguments) {
    const raw = args && args[arg.name] != null ? String(args[arg.name]).trim() : '';
    const val = raw ? raw.slice(0, MAX_PROMPT_ARG_CHARS) : '(not provided)';
    text = text.split('{{' + arg.name + '}}').join(val);
  }
  return text.slice(0, MAX_PROMPT_BYTES);
}

const MASTER_SPECS = [
  // Filesystem + line/file editing (10)
  ['create_text_file', 'filesystem', 'create_text_file'],
  ['delete_lines', 'filesystem', 'delete_lines'],
  ['insert_at_line', 'filesystem', 'insert_at_line'],
  ['read_file', 'filesystem', 'read_file'],
  ['replace_content', 'filesystem', 'replace_content'],
  ['replace_in_files', 'filesystem', 'replace_in_files'],
  ['replace_lines', 'filesystem', 'replace_lines'],
  ['search_for_pattern', 'filesystem', 'search_for_pattern'],
  ['find_file', 'filesystem', 'find_file'],
  ['list_dir', 'filesystem', 'list_dir'],
  // Memory (6)
  ['delete_memory', 'memory', 'delete_memory'],
  ['edit_memory', 'memory', 'edit_memory'],
  ['list_memories', 'memory', 'list_memories'],
  ['read_memory', 'memory', 'read_memory'],
  ['rename_memory', 'memory', 'rename_memory'],
  ['write_memory', 'memory', 'write_memory'],
  // Symbols, navigation, refactors, inspections, debug (17)
  ['find_declaration', 'code-tools', 'find_declaration'],
  ['find_implementations', 'code-tools', 'find_implementations'],
  ['find_referencing_symbols', 'code-tools', 'find_referencing_symbols'],
  ['find_symbol', 'code-tools', 'find_symbol'],
  ['get_symbols_overview', 'code-tools', 'get_symbols_overview'],
  ['rename_symbol', 'code-tools', 'rename_symbol'],
  ['debug_symbol', 'code-tools', 'debug_symbol'],
  ['ide_find_declaration', 'code-tools', 'find_declaration'],
  ['ide_find_implementations', 'code-tools', 'find_implementations'],
  ['ide_find_referencing_symbols', 'code-tools', 'find_referencing_symbols'],
  ['ide_find_symbol', 'code-tools', 'find_symbol'],
  ['ide_get_symbols_overview', 'code-tools', 'get_symbols_overview'],
  ['list_inspections', 'code-tools', 'list_inspections'],
  ['ide_move', 'code-tools', 'move_file'],
  ['ide_rename', 'code-tools', 'rename_symbol'],
  ['run_inspections', 'code-tools', 'run_inspections'],
  ['ide_type_hierarchy', 'code-tools', 'type_hierarchy'],
  // Symbol editing (7)
  ['insert_after_symbol', 'semantic', 'insert_after_symbol'],
  ['insert_before_symbol', 'semantic', 'insert_before_symbol'],
  ['replace_symbol_body', 'semantic', 'replace_symbol_body'],
  ['restart_language_server', 'semantic', 'restart_language_server'],
  ['safe_delete_symbol', 'semantic', 'safe_delete_symbol'],
  ['inline_symbol', 'semantic', 'inline_symbol'],
  ['ide_safe_delete', 'semantic', 'safe_delete_symbol'],
  // Shell (1)
  ['execute_shell_command', 'powershell', 'execute_shell_command'],
  // Workspace / projects / meta / evaluator (12)
  ['activate_project', 'workspace', 'activate_project'],
  ['get_current_config', 'workspace', 'get_current_config'],
  ['get_diagnostics_for_file', 'workspace', 'get_diagnostics_for_file'],
  ['get_diagnostics_for_symbol', 'workspace', 'get_diagnostics_for_symbol'],
  ['initial_instructions', 'workspace', 'initial_instructions'],
  ['list_queryable_projects', 'workspace', 'list_queryable_projects'],
  ['onboarding', 'workspace', 'onboarding'],
  ['open_dashboard', 'workspace', 'open_dashboard'],
  ['query_project', 'workspace', 'query_project'],
  ['remove_project', 'workspace', 'remove_project'],
  ['marina_info', 'workspace', 'marina_info'],
  ['marina_eval', 'workspace', 'marina_eval'],
];

function createMarinaMasterAdapter(cfg, ctx) {
  cfg = cfg || {};
  ctx = ctx || {};
  const sub = {
    filesystem: createFilesystemAdapter(cfg, ctx),
    memory: createMemoryAdapter(cfg, ctx),
    'code-tools': createCodeToolsAdapter(cfg, ctx),
    semantic: createSemanticAdapter(cfg, ctx),
    workspace: createWorkspaceAdapter(cfg, ctx),
    powershell: createPowershellAdapter(cfg, ctx),
  };
  const maps = {};
  for (const [id, adapter] of Object.entries(sub)) {
    maps[id] = new Map((adapter.tools || []).map((t) => [t.name, t]));
  }
  const tools = [];
  for (const [name, adapterId, sourceName] of MASTER_SPECS) {
    const src = maps[adapterId] && maps[adapterId].get(sourceName);
    if (!src) continue;
    tools.push({
      name,
      description: 'Marina master: ' + (src.description || sourceName),
      inputSchema: src.inputSchema || { type: 'object', properties: {} },
      handler: src.handler,
    });
  }
    function prompts() {
    const out = [{ name: "solve_task", description: "Solve a task end-to-end: instructions, memory, search, plan, execute, verify", arguments: [{ name: "task", description: "Task or goal to solve", required: true }] }];
    for (const p of loadBundledPrompts()) out.push({ name: p.name, description: p.description, arguments: p.arguments });
    return out;
  }
  async function getPrompt(name, args) {
    if (name === "solve_task") {
      const a0 = args && args.task ? String(args.task).trim() : '';
      const text = "Solve this task end-to-end with Marina tools" + (a0 ? " " + a0 : " (ask the user what to solve)") + ":\n\n1. Start with workspace_initial_instructions + memory recall/project memories for context.\n2. Find the right tools (semantic search, code-tools, filesystem) and plan with workflow tools if the task is multi-step.\n3. Execute in small verified steps; confirm before risky writes when the mode requires it.\n4. Verify with tests/checks and summarize exactly what changed.";
      return { description: "Solve a task end-to-end: instructions, memory, search, plan, execute, verify", messages: [{ role: 'user', content: { type: 'text', text } }] };
    }
    const bundled = loadBundledPrompts().find((p) => p.name === name);
    if (bundled) {
      return { description: bundled.description, messages: [{ role: 'user', content: { type: 'text', text: renderBundledPrompt(bundled, args || {}) } }] };
    }
    return null;
  }
return { id: 'marina', tools, prompts, getPrompt };
}

module.exports = { createMarinaMasterAdapter, MASTER_SPECS };
