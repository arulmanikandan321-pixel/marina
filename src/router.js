'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { loadManifests, deepExpand, getHome, loadConfig, defaultConfig, globalConfigPath, DEFAULT_LANGUAGE_SERVERS, DEFAULT_FILE_ENCODING, findUnsafeConfigKeys } = require('./config');
const pkg = require('../package.json');
const { resolveInstalledLaunch } = require('./adapterPaths');
const { StdioMcpClient } = require('./mcpStdio');
const { HttpMcpClient } = require('./httpMcp');
const { loadSecrets, envRequirements } = require('./secrets');
const { recordCrash, healthyState } = require('./supervisorUtils');
const { createOwnAdapter } = require('./own');
const { createLspService } = require('./lsp');
const policy = require('./policy');
const audit = require('./audit');
const presets = require('./presets');
const { createExecutionTracker } = require('./executions');
const { buildExternalInfo } = require('./backendInfo');
const languages = require('./languages');
const toolNames = require('./toolNames');
const { recipeForContext } = require('./contextExport');
const { writeFileAtomicSync } = require('./atomicWrite');
const { loadUserCatalogManifests } = require('./ecosystem');
function loadAllManifests(adaptersDir, marinaHome) {
  const out = loadManifests(adaptersDir);
  try { for (const [id, m] of loadUserCatalogManifests(marinaHome)) if (!out.has(id)) out.set(id, m); } catch (_) { /* user catalog optional */ }
  return out;
}

function hasOwn(obj, key) { return !!obj && Object.prototype.hasOwnProperty.call(obj, key); }

const SEP = '__';
const IMPORTANT_PROMPTS = new Set([
  'memory_recall', 'workflow_plan_task', 'bug_hunter_security_audit', 'semantic_explain_code',
  'git_own_review_changes', 'git_own_commit_message', 'browser_own_smoke_test_page',
  'lsp_check_diagnostics', 'code_memory_architecture_map', 'workspace_start_here',
  'deps_audit_audit_dependencies',
  'code_review_debug_issue', 'code_review_review_changes', 'code_review_pre_merge_check',
  'code_review_architecture_map', 'code_review_onboard_developer',
  'filesystem_inspect_folder', 'http_client_call_api', 'code_tools_static_checks',
  'context_stats_estimate_context', 'file_tools_compare_files', 'dev_tools_run_checks',
  'powershell_system_info', 'flutter_doctor', 'db_query_explore_database',
  'docker_own_docker_status', 'marina_solve_task', 'web_research_web',
  'sqlite_own_explore_sqlite', 'redis_own_inspect_redis', 'figma_own_inspect_figma',
  'stripe_own_stripe_summary', 'sentry_own_sentry_triage', 'posthog_own_posthog_insights',
  'k8s_own_cluster_status', 'github_overview',
  'spec_kit_specify_feature', 'spec_kit_fix_bug', 'spec_kit_assess_idea',
]);
function isImportantPromptName(name) {
  const n = String(name || '');
  return IMPORTANT_PROMPTS.has(n) || n.startsWith('marina_guide_');
}
const RESOURCE_DESC_MAX = 180;
const TOOL_DESC_MAX = 600;
function sanitizeResourceText(value, max) {
  const s = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (max && s.length > max) return s.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
  return s;
}
/** Keep tool descriptions clean of third-party MCP/IDE brand names and bounded for context efficiency. */
function sanitizeToolDescription(value) {
  let s = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  // Drop compatibility marketing tails that mention other tools/products.
  s = s.replace(/\.?\s*Free replacement for jet_brains_[A-Za-z0-9_]+(?:\s*\([^)]*\))?\.?/gi, '');
  s = s.replace(/\.?\s*Free replacement for IDE structural search\.?/gi, '');
  s = s.replace(/\.?\s*\(independent of external Serena\/JetBrains\)\.?/gi, '');
  // Genericize any remaining references.
  s = s.replace(/\bjet_brains_[A-Za-z0-9_]+\b/gi, 'IDE tool');
  s = s.replace(/\bserena\b/gi, 'external MCP');
  s = s.replace(/\bjet[\s_-]?brains\b/gi, 'IDE');
  s = s.replace(/\boraios\b/gi, 'upstream');
  s = s.replace(/\s+/g, ' ').replace(/^[\s.,;:]+/, '').trim();
  if (!s) s = 'Tool provided by this adapter.';
  if (!/[.!?)]$/.test(s)) s += '.';
  return s.length > TOOL_DESC_MAX ? s.slice(0, TOOL_DESC_MAX - 1).trimEnd() + '…' : s;
}

// JSON-safe truncation: raw slicing corrupts JSON text results (consumers parse
// them), so prune structure instead — drop trailing array items (largest array
// first), then shrink long strings — and mark objects with `truncated: true`.
function truncateJsonText(text, budget) {
  let data;
  try { data = JSON.parse(text); } catch (_) { return null; }
  if (!data || typeof data !== 'object') return null;
  if (data && !Array.isArray(data) && typeof data === 'object') data.truncated = true;
  const collectArrays = (v, out, depth) => {
    if (depth > 8 || v == null || typeof v !== 'object') return;
    if (Array.isArray(v)) { out.push(v); for (const x of v) collectArrays(x, out, depth + 1); return; }
    for (const x of Object.values(v)) collectArrays(x, out, depth + 1);
  };
  const shrinkLongestString = (v, depth) => {
    if (depth > 8 || v == null || typeof v !== 'object') return false;
    let best = null;
    const walk = (node, parent, key, d) => {
      if (d > 8 || node == null || typeof node !== 'object') return;
      if (Array.isArray(node)) node.forEach((x, i) => { if (typeof x === 'string' && (!best || x.length > best.len)) best = { parent: node, key: i, len: x.length }; walk(x, node, i, d + 1); });
      else Object.entries(node).forEach(([k, x]) => { if (typeof x === 'string' && (!best || x.length > best.len)) best = { parent: node, key: k, len: x.length }; walk(x, node, k, d + 1); });
    };
    walk(v, null, null, 0);
    if (!best || best.len <= 20) return false;
    best.parent[best.key] = best.parent[best.key].slice(0, Math.max(20, Math.floor(best.len / 2)));
    return true;
  };
  let guard = 0;
  while (JSON.stringify(data).length > budget && guard++ < 20000) {
    const arrays = [];
    collectArrays(data, arrays, 0);
    arrays.sort((a, b) => b.length - a.length);
    const target = arrays.find((a) => a.length > 0);
    if (target) { target.pop(); continue; }
    if (!shrinkLongestString(data, 0)) break;
  }
  const serialized = JSON.stringify(data);
  return serialized.length <= budget ? serialized : null;
}

function truncateResult(result, maxChars) {
  if (!result || typeof result !== 'object') return result;
  let budget = maxChars;
  const content = Array.isArray(result.content) ? result.content.map((c) => {
    if (!c || c.type !== 'text' || typeof c.text !== 'string') return c;
    if (budget <= 0) return { ...c, text: '[truncated by marina]' };
    if (c.text.length <= budget) { budget -= c.text.length; return c; }
    const jsonFit = truncateJsonText(c.text, budget);
    const t = c.text.slice(0, Math.max(0, budget));
    budget = 0;
    if (jsonFit != null) return { ...c, text: jsonFit };
    return { ...c, text: t + '\n...[truncated by marina]' };
  }) : result.content;
  return { ...result, content };
}

function estimateResultChars(result) {
  if (result == null) return 0;
  if (result && Array.isArray(result.content)) {
    return result.content.map((c) => (c && c.text != null ? String(c.text) : JSON.stringify(c))).join('\n').length;
  }
  try { return JSON.stringify(result).length; } catch (_) { return String(result).length; }
}

/** Aggregate token statistics (CHAR_COUNT estimator: ceil(chars / 4)) from audit entries. */
function aggregateTokenEntries(entries, opts = {}) {
  const map = new Map();
  let calls = 0; let inputTokens = 0; let outputTokens = 0;
  for (const e of entries || []) {
    if (!e || !e.tool || !e.adapter || audit.isMetaEntry(e)) continue;
    const inChars = Number.isFinite(Number(e.inputChars)) ? Number(e.inputChars) : JSON.stringify(e.args || {}).length;
    const outChars = Number.isFinite(Number(e.outputChars)) ? Number(e.outputChars) : (Number(e.resultBytes) || 0);
    const inTok = Math.ceil(Math.max(0, inChars) / 4);
    const outTok = Math.ceil(Math.max(0, outChars) / 4);
    const key = toolNames.canonicalLegacyFullName(e.adapter, e.tool);
    const canonAdapter = toolNames.canonicalAdapterId(e.adapter);
    const canonTool = toolNames.canonicalToolForLegacy(e.adapter, e.tool);
    let row = map.get(key);
    if (!row) {
      row = { tool: key, adapter: canonAdapter, name: canonTool, calls: 0, inputTokens: 0, outputTokens: 0 };
      map.set(key, row);
    }
    row.calls += 1; row.inputTokens += inTok; row.outputTokens += outTok;
    calls += 1; inputTokens += inTok; outputTokens += outTok;
  }
  const tools = [...map.values()]
    .map((r) => ({ ...r, totalTokens: r.inputTokens + r.outputTokens }))
    .sort((a, b) => String(a.tool).localeCompare(String(b.tool)));
  return {
    estimator: 'CHAR_COUNT', charsPerToken: 4,
    totalCalls: calls, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    tools, source: opts.source || 'audit', since: opts.since || null,
  };
}

function aggregateTokenMap(map, opts = {}) {
  const tools = [...map.values()]
    .map((r) => ({ ...r, totalTokens: r.inputTokens + r.outputTokens }))
    .sort((a, b) => String(a.tool).localeCompare(String(b.tool)));
  let calls = 0; let inputTokens = 0; let outputTokens = 0;
  for (const r of tools) { calls += r.calls; inputTokens += r.inputTokens; outputTokens += r.outputTokens; }
  return {
    estimator: 'CHAR_COUNT', charsPerToken: 4,
    totalCalls: calls, inputTokens, outputTokens, totalTokens: inputTokens + outputTokens,
    tools, source: opts.source || 'live', since: opts.since || null,
  };
}

class Marina {
  constructor(config, options = {}) {
    this.config = config || {};
    this.projectDir = options.projectDir || this.config.projectDir || process.cwd();
    this.adaptersDir = options.adaptersDir || path.join(__dirname, '..', 'adapters');
    this.configPath = options.configPath || null;
    this.marinaHome = options.marinaHome || getHome();
    this.manifests = loadAllManifests(this.adaptersDir, this.marinaHome);
    this._registerConfiguredManifests();
    this.secrets = loadSecrets(this.config);
    this.state = new Map(); // id -> adapter runtime
    this.log = options.log || ((s) => process.stderr.write(s + '\n'));
    this.auditEnabled = !(this.config.audit && this.config.audit.enabled === false);
    this._stopping = false;
    this._executions = options.executions || createExecutionTracker();
    this._tokenStats = new Map();
    this._tokenStatsCache = null;
    this._legacyPromptEnabledSnapshot = null;
    this._legacySnapshotAdapters = null;
    this._tokenStatsClearedAt = null;
    this._tokenStatsStartedAt = new Date().toISOString();
    this._lastDetectedLanguages = [];
    this._lastDetectedLanguageCounts = {};
    this._initPromise = null;
    if (!this.config.tools || typeof this.config.tools !== 'object') this.config.tools = { disabled: [] };
    if (!Array.isArray(this.config.tools.disabled)) this.config.tools.disabled = [];
  }

  _registerConfiguredManifests() {
    // Config-defined local MCP servers (no shipped manifest): adapters.<id>.command + optional args/cwd/envVars.
    for (const [id, cfg] of Object.entries(this.config.adapters || {})) {
      if (this.manifests.has(id)) continue;
      if (!cfg || typeof cfg.command !== 'string' || !cfg.command.trim()) continue;
      this.manifests.set(id, {
        id, name: cfg.name || id, type: cfg.type || 'local-custom',
        source: { license: 'user-supplied local MCP server', repo: cfg.cwd || 'local' },
        launch: { command: cfg.command, args: Array.isArray(cfg.args) ? cfg.args : [] },
        env: Array.isArray(cfg.envNames) ? cfg.envNames : [],
        risk: cfg.risk || 'medium', distribution: 'local-custom', defaultEnabled: false,
        notes: 'Config-defined local MCP server (no adapter manifest).',
      });
    }
  }

  _canonicalInfo(rt) {
    const tools = rt && Array.isArray(rt.tools) ? rt.tools : [];
    if (!rt._canonicalInfo || rt._canonicalToolsRef !== rt.tools || rt._canonicalToolsLen !== tools.length) {
      rt._canonicalInfo = toolNames.buildToolMap(rt.id, tools.map((t) => t.name));
      rt._canonicalToolsRef = rt.tools;
      rt._canonicalToolsLen = tools.length;
    }
    return rt._canonicalInfo;
  }
  _canonicalExposedName(rt, rawToolName) {
    const cm = this._canonicalInfo(rt);
    const canonicalTool = hasOwn(cm.rawToCanonical, rawToolName) ? cm.rawToCanonical[rawToolName] : toolNames.toSnake(rawToolName);
    return { adapter: cm.adapter, tool: canonicalTool, full: cm.adapter + '_' + canonicalTool };
  }
  /** Deterministic, collision-free exposed flat names across all ready adapters (later collisions get _2, _3, …). */
  _buildExposedMap() {
    const byRt = new WeakMap();
    const reverse = new Map();
    const taken = new Set();
    for (const rt of this.state.values()) {
      if (!rt || rt.status !== 'ready') continue;
      const cm = this._canonicalInfo(rt);
      const local = new Map();
      for (const t of (rt.tools || [])) {
        const canonTool = hasOwn(cm.rawToCanonical, t.name) ? cm.rawToCanonical[t.name] : toolNames.toSnake(t.name);
        let full = cm.adapter + '_' + canonTool;
        if (taken.has(full)) {
          let n = 2;
          while (taken.has(full + '_' + n)) n += 1;
          full = full + '_' + n;
        }
        taken.add(full);
        local.set(t.name, full);
        reverse.set(full, { rt, rawTool: t.name });
      }
      byRt.set(rt, local);
    }
    return { byRt, reverse };
  }
  _exposedFullFor(exposed, rt, rawTool) {
    const local = exposed && exposed.byRt.get(rt);
    if (local && local.has(rawTool)) return local.get(rawTool);
    const cm = this._canonicalInfo(rt);
    const canonicalTool = hasOwn(cm.rawToCanonical, rawTool) ? cm.rawToCanonical[rawTool] : toolNames.toSnake(rawTool);
    return cm.adapter + '_' + canonicalTool;
  }
  _canonicalExposedFull(adapterId, rawToolName) {
    return toolNames.canonicalLegacyFullName(adapterId, rawToolName);
  }

  _activeModeIds() {
    const valid = (id) => presets.MODES.some((m) => m.id === id);
    if (Array.isArray(this.config.modes) && this.config.modes.length) {
      const list = [...new Set(this.config.modes.map((x) => String(x || '').trim()).filter(valid))];
      if (list.length) return list;
    }
    const id = this.config.mode;
    // Missing (undefined) or explicit null mode defaults to interactive — gating
    // must never be silently disabled while getActiveModes() shows 'interactive'.
    return [valid(id) ? id : 'interactive'];
  }
  /** Active mode ids (display always has at least one; no gating if config explicitly empty/invalid). */
  getActiveModes() {
    const ids = this._activeModeIds();
    return ids.length ? ids : ['interactive'];
  }
  /** Primary active mode (backward-compatible single-mode accessor; use getActiveModes() for all). */
  getMode() { return this.getActiveModes()[0] || 'interactive'; }
  getModeInfo() {
    const activeModes = this.getActiveModes();
    return {
      active: activeModes[0] || 'interactive',
      activeModes,
      modes: presets.MODES.map((m) => ({ id: m.id, name: m.name, description: m.description, active: activeModes.includes(m.id) })),
    };
  }
  _validateModeName(name) {
    const id = String(name || '').trim();
    if (!presets.MODES.some((m) => m.id === id)) throw new Error('unknown mode: ' + name + ' (available: ' + presets.MODES.map((m) => m.id).join(', ') + ')');
    return id;
  }
  _persistModes(list, clearModes, opts) {
    if (!list.length) throw new Error('at least one mode is required');
    const unique = [...new Set(list)];
    const prevMode = this.config.mode;
    const prevModes = this.config.modes;
    this.config.mode = unique[0];
    if (clearModes) delete this.config.modes; else this.config.modes = unique;
    if (this.configPath && (!opts || opts.persist !== false)) {
      const ok = this._persistConfig((raw) => {
        raw.mode = unique[0];
        if (clearModes) delete raw.modes; else raw.modes = unique;
      });
      if (!ok) {
        if (prevMode === undefined) delete this.config.mode; else this.config.mode = prevMode;
        if (prevModes === undefined) delete this.config.modes; else this.config.modes = prevModes;
        throw new Error('failed to persist modes to config file');
      }
      if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'mode_update', status: 'ok' });
    }
    this._extendLegacyPromptSnapshot();
    return this.getModeInfo();
  }
  /** Legacy/single-mode replace: sets one active mode and removes any multi-mode list. */
  setMode(name, opts) {
    const id = this._validateModeName(name);
    return this._persistModes([id], true, opts);
  }
  /** Set all active modes (multi-mode; restrictions combine safely: any deny/confirm wins). */
  setModes(names, opts) {
    if (!Array.isArray(names) || !names.length) throw new Error('modes must be a non-empty array of mode ids');
    const list = names.map((n) => this._validateModeName(n));
    return this._persistModes(list, false, opts);
  }
  addMode(name, opts) {
    const id = this._validateModeName(name);
    const current = this.getActiveModes();
    if (current.includes(id)) {
      if (!Array.isArray(this.config.modes) || !this.config.modes.length) return this._persistModes(current, false, opts);
      this._extendLegacyPromptSnapshot();
      return this.getModeInfo();
    }
    return this._persistModes([...current, id], false, opts);
  }
  removeMode(name, opts) {
    const id = this._validateModeName(name);
    const current = this.getActiveModes();
    if (!current.includes(id)) throw new Error('mode is not active: ' + name);
    const next = current.filter((x) => x !== id);
    return this._persistModes(next.length ? next : ['interactive'], false, opts);
  }
  _modeDeniesAdapter(adapterId) {
    return this._activeModeIds().some((id) => presets.isAdapterDeniedByMode(id, adapterId));
  }
  _modeDeniesTool(adapterId, toolName) {
    return this._activeModeIds().some((id) => presets.isToolDisabledByMode(id, adapterId, toolName));
  }
  _modeRequiresConfirm(adapterId, toolName) {
    return this._activeModeIds().some((id) => presets.modeRequiresConfirm(id, adapterId, toolName));
  }
  /** Conditional interactive confirmations for tools that only sometimes mutate (e.g. report save, writable DB queries). */
  _requiresConditionalConfirm(adapterId, toolName, args) {
    const active = this._activeModeIds();
    if (!active.length) return false;
    const interactiveFamily = active.some((id) => presets.modeRequiresConfirm(id, 'filesystem', 'write_file'));
    if (!interactiveFamily) return false;
    const a = String(adapterId || '');
    const t = String(toolName || '');
    if (a === 'bug-hunter' && t === 'bug_hunter_report' && args && args.save === true) return true;
    if (a === 'browser-own' && t === 'browser_screenshot') return true;
    if (a === 'db-query' && (t === 'db_query' || t === 'query')) {
      const acfg = this.config.adapters && this.config.adapters[a];
      if (acfg && acfg.allowWrite === true) return true;
    }
    // Fast-Anything scan/resources/run execute an agent-supplied workload (args argv or a
    // package script/file) only when one is actually present; the read-only pre-scan and
    // snapshot paths (no workload) stay unconfirmed. The generic run tool only executes
    // for its workload subcommands (scan/demo/resources/leaks).
    if (a === 'fast-anything' && (t === 'fast_anything_scan' || t === 'fast_anything_resources' || t === 'fast_anything_run')) {
      const hasWorkload = !!args && ((Array.isArray(args.args) && args.args.length > 0) || (typeof args.script === 'string' && args.script.trim() !== ''));
      if (hasWorkload) {
        if (t === 'fast_anything_run') {
          const sub = String((args && args.command) || '').trim().toLowerCase();
          if (['scan', 'demo', 'resources', 'leaks'].includes(sub)) return true;
        } else {
          return true;
        }
      }
    }
    return false;
  }
  getContext() {
    const all = presets.getContexts();
    return (this.config.context && all.some((c) => c.id === this.config.context)) ? this.config.context : presets.DEFAULT_CONTEXT;
  }
  getContextInfo() {
    const active = this.getContext();
    return {
      active,
      contexts: presets.getContexts().map((c) => {
        const recipe = recipeForContext(c);
        return {
          id: c.id, name: c.name, description: c.description, transport: c.transport,
          source: c.source || 'built-in', custom: c.source === 'custom', active: c.id === active,
          configKind: recipe.configKind, configPath: recipe.defaultPath, format: recipe.format, notes: recipe.notes,
        };
      }),
    };
  }
  setContext(name, opts) {
    const all = presets.getContexts();
    if (!all.some((c) => c.id === name)) throw new Error('unknown context: ' + name + ' (available: ' + all.map((c) => c.id).join(', ') + ')');
    if (this.configPath && (!opts || opts.persist !== false)) {
      const ok = this._persistConfig((raw) => { raw.context = name; });
      if (!ok) throw new Error('failed to persist context to config file');
    }
    this.config.context = name;
    return this.getContextInfo();
  }
  lspStatus() {
    const rt = this.state.get('lsp');
    if (!rt || !rt.own || !rt.own.service || typeof rt.own.service.status !== 'function') {
      try {
        const svc = createLspService({}, { projectDir: this.projectDir });
        const st = svc.status();
        svc.dispose();
        return { ...st, enabled: false };
      } catch (_) {
        return { ok: false, enabled: false, available: [], missing: [], running: [], servers: [] };
      }
    }
    return rt.own.service.status();
  }
  getLanguageServers() {
    const list = Array.isArray(this.config.languageServers) ? this.config.languageServers : DEFAULT_LANGUAGE_SERVERS;
    const seen = new Set();
    const out = [];
    for (const raw of list) {
      if (typeof raw !== 'string') continue;
      const value = raw.trim();
      if (!value) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(value);
    }
    return out;
  }
  addLanguageServer(name) {
    const clean = String(name == null ? '' : name).trim();
    if (!clean) throw new Error('language server name is required');
    if (clean.length > 60) throw new Error('language server name too long (max 60 chars)');
    if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(clean)) throw new Error('invalid language server name: ' + clean);
    const prevList = this.getLanguageServers();
    const prevExcluded = Array.isArray(this.config.languageServersExcluded) ? this.config.languageServersExcluded.slice() : [];
    const list = prevList.slice();
    if (!list.some((x) => x.toLowerCase() === clean.toLowerCase())) list.push(clean);
    let excluded = prevExcluded.slice();
    const nextExcluded = excluded.filter((x) => String(x).toLowerCase() !== clean.toLowerCase());
    const excludedChanged = nextExcluded.length !== excluded.length;
    if (excludedChanged) excluded = nextExcluded;
    if (this.configPath) {
      const ok = this._persistConfig((raw) => { raw.languageServers = list; if (excludedChanged) raw.languageServersExcluded = excluded; });
      if (!ok) throw new Error('failed to persist languageServers to config file');
    }
    this.config.languageServers = list;
    if (excludedChanged) this.config.languageServersExcluded = excluded;
    if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'language_add', status: 'ok' });
    return this.getLanguageServers();
  }
  removeLanguageServer(name) {
    const clean = String(name == null ? '' : name).trim().toLowerCase();
    if (!clean) throw new Error('language server name is required');
    const before = this.getLanguageServers();
    const removed = before.find((x) => x.toLowerCase() === clean);
    const list = before.filter((x) => x.toLowerCase() !== clean);
    if (list.length === before.length) throw new Error('language server not found: ' + name);
    const prevExcluded = Array.isArray(this.config.languageServersExcluded) ? this.config.languageServersExcluded.slice() : [];
    const excludedSet = new Set(prevExcluded.map((x) => String(x)));
    excludedSet.add(removed || clean);
    const excluded = [...excludedSet];
    if (this.configPath) {
      const ok = this._persistConfig((raw) => { raw.languageServers = list; raw.languageServersExcluded = excluded; });
      if (!ok) throw new Error('failed to persist languageServers to config file');
    }
    this.config.languageServers = list;
    this.config.languageServersExcluded = excluded;
    if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'language_remove', status: 'ok' });
    return this.getLanguageServers();
  }
  /** Re-sync language server references from project file types (no downloads/LSP start). */
  syncLanguageServers(opts = {}) {
    if (this.config.languageServersAuto === false && opts.force !== true) {
      return { ok: true, auto: false, added: [], detected: [], counts: {}, filesScanned: 0, languageServers: this.getLanguageServers() };
    }
    let detected;
    try { detected = languages.detectProjectLanguages(this.projectDir, { maxFiles: opts.maxFiles, maxDepth: opts.maxDepth }); }
    catch (e) { return { ok: false, auto: this.config.languageServersAuto !== false, added: [], detected: [], counts: {}, filesScanned: 0, languageServers: this.getLanguageServers(), error: e.message }; }
    this._lastDetectedLanguages = detected.languages.slice();
    this._lastDetectedLanguageCounts = detected.counts;
    const prev = this.getLanguageServers();
    const current = prev.slice();
    const existing = new Set(current.map((x) => String(x).toLowerCase()));
    const excluded = new Set((Array.isArray(this.config.languageServersExcluded) ? this.config.languageServersExcluded : []).map((x) => String(x).toLowerCase()));
    const added = [];
    for (const lang of detected.languages) {
      const key = lang.toLowerCase();
      if (!existing.has(key) && !excluded.has(key)) { current.push(lang); existing.add(key); added.push(lang); }
    }
    if (added.length) {
      if (this.configPath) {
        const ok = this._persistConfig((raw) => { raw.languageServers = current; });
        if (!ok) {
          this.config.languageServers = prev;
          return { ok: false, auto: this.config.languageServersAuto !== false, detected: detected.languages, counts: detected.counts, filesScanned: detected.filesScanned, added: [], languageServers: this.getLanguageServers(), error: 'failed to persist languageServers to config file' };
        }
      }
      this.config.languageServers = current;
      if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'language_sync', status: 'ok' });
    }
    return { ok: true, auto: this.config.languageServersAuto !== false, detected: detected.languages, counts: detected.counts, filesScanned: detected.filesScanned, added, languageServers: this.getLanguageServers() };
  }
  getFileEncoding() { return this.config.fileEncoding || DEFAULT_FILE_ENCODING; }
  currentConfigInfo(version) {
    const ext = buildExternalInfo(this);
    return {
      version: version || null,
      activeProject: { name: path.basename(this.projectDir || '') || this.projectDir || '', path: path.resolve(this.projectDir || '') },
      projectDir: this.projectDir,
      interface: 'tools',
      backend: 'mcp',
      backendMode: ext.backendMode,
      backendLabel: ext.backendLabel,
      ownAdapters: ext.ownAdapters,
      ownReady: ext.ownReady,
      externalAdapters: ext.externalAdapters,
      externalEnabled: ext.externalEnabled,
      externalDisabled: ext.externalDisabled,
      replicatedExternal: ext.replicatedExternal,
      languageServers: this.getLanguageServers(),
      languageServersDetected: this._lastDetectedLanguages || [],
      languageServersDetectedCounts: this._lastDetectedLanguageCounts || {},
      languageServersAuto: this.config.languageServersAuto !== false,
      languageServersExcluded: Array.isArray(this.config.languageServersExcluded) ? this.config.languageServersExcluded : [],
      mode: this.getMode(),
      activeModes: this.getActiveModes(),
      context: this.getContext(),
      fileEncoding: this.getFileEncoding(),
      configPath: this.configPath || null,
    };
  }
  _canonicalPatternFor(pat, rt) {
    const s = String(pat || '').trim();
    if (!s) return s;
    const i = s.indexOf('__');
    if (i <= 0) return s;
    if (!rt) return toolNames.canonicalPattern(s);
    const wildcard = s.endsWith('*');
    const base = wildcard ? s.slice(0, -1) : s;
    const adapterRaw = base.slice(0, i);
    const toolRaw = base.slice(i + 2);
    if (!toolRaw || toolRaw.endsWith('_') || toolRaw === '*') return toolNames.canonicalPattern(s);
    const adapterMatches = rt.id === adapterRaw || toolNames.canonicalAdapterId(rt.id) === toolNames.canonicalAdapterId(adapterRaw);
    if (!adapterMatches) return toolNames.canonicalPattern(s);
    const cm = this._canonicalInfo(rt);
    let lookup = null;
    if (hasOwn(cm.rawToCanonical, toolRaw)) lookup = toolRaw;
    else {
      const snake = toolNames.toSnake(toolRaw);
      const hit = (rt.tools || []).find((t) => toolNames.toSnake(t.name) === snake);
      if (hit) lookup = hit.name;
    }
    if (!lookup) return null; // adapter matches but tool unknown: avoid collision-blind canonicalization
    const tool = hasOwn(cm.rawToCanonical, lookup) ? cm.rawToCanonical[lookup] : toolNames.toSnake(lookup);
    const full = cm.adapter + '_' + tool;
    return wildcard ? full + '*' : full;
  }
  _isToolToggleDisabled(full, altFull, rt) {
    const patterns = this.config.tools.disabled || [];
    const candidates = [];
    for (const value of [full, altFull]) {
      if (!value) continue;
      candidates.push(value);
      const sp = toolNames.splitExposedName(value);
      if (sp) candidates.push(toolNames.canonicalLegacyFullName(sp.adapterRaw, sp.toolRaw));
    }
    for (const pat of patterns) {
      const cp = this._canonicalPatternFor(pat, rt);
      for (const cand of candidates) {
        if (presets.matchesAny([pat], cand)) return true;
        if (cp && presets.matchesAny([cp], cand)) return true;
      }
    }
    return false;
  }
  setToolEnabled(tool, enabled) {
    const rawName = String(tool || '');
    const legacyForm = /^[a-z0-9-]+__[A-Za-z0-9_.:-]+$/.test(rawName);
    const flatForm = /^[a-z0-9]+(?:_[a-z0-9]+)+$/.test(rawName);
    if (!legacyForm && !flatForm) throw new Error('invalid tool name (expected adapter_tool or adapter__tool): ' + rawName);
    const name = toolNames.canonicalPattern(rawName);
    const list = new Set((this.config.tools.disabled || []).map((x) => toolNames.canonicalPattern(String(x))));
    if (enabled) list.delete(name); else list.add(name);
    this.config.tools.disabled = [...list];
    if (this.configPath) this._persistConfig((raw) => { raw.tools = { ...(raw.tools || {}), disabled: this.config.tools.disabled }; });
    if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: enabled ? 'tool_enabled' : 'tool_disabled', status: 'ok' });
    return { tool: name, enabled: !!enabled, disabled: this.config.tools.disabled };
  }

  _envForExternal(manifest, cfg) {
    const env = {};
    const names = new Set();
    for (const e of ((manifest && manifest.env) || [])) names.add(String(e).replace(/\?$/, ''));
    if (cfg && cfg.envNames) for (const e of cfg.envNames) names.add(String(e));
    for (const n of names) if (this.secrets[n] != null) env[n] = this.secrets[n];
    // Adapter-level envVars override global secrets and process env for this adapter.
    if (cfg && cfg.envVars && typeof cfg.envVars === 'object' && !Array.isArray(cfg.envVars)) Object.assign(env, cfg.envVars);
    return env;
  }

  async _startAdapter(rt) {
    const { id, manifest, config: cfg } = rt;
      if (rt.kind === 'own') {
        const own = createOwnAdapter(id, cfg, { projectDir: this.projectDir, env: { ...this.secrets, ...(cfg.envVars && typeof cfg.envVars === 'object' ? cfg.envVars : {}) }, marina: this, config: this.config, version: pkg.version });
        if (!own) throw new Error('own adapter not implemented in this build: ' + id);
        rt.own = own;
        rt.tools = (own.tools || []).map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} } }));
        try { rt._promptCache = ((own.prompts ? own.prompts() : []) || []).map((p) => p && p.name).filter(Boolean); } catch (_) { rt._promptCache = []; }
        rt.status = 'ready';
      } else if (manifest.type === 'remote-http') {
        const expanded = deepExpand({ launch: manifest.launch, source: manifest.source }, this.projectDir, this.secrets).source || {};
        const url = cfg.url || expanded.url || (manifest.launch && manifest.launch.args && manifest.launch.args[0]);
        if (!url) throw new Error('remote-http adapter has no url');
        const headerEnv = { ...process.env, ...(this.secrets || {}), ...(cfg.envVars && typeof cfg.envVars === 'object' && !Array.isArray(cfg.envVars) ? cfg.envVars : {}) };
        const headers = deepExpand((cfg.headers && typeof cfg.headers === 'object' && !Array.isArray(cfg.headers)) ? cfg.headers : {}, this.projectDir, headerEnv);
        const client = new HttpMcpClient(id, url, { headers, timeoutMs: cfg.timeoutMs });
        rt.client = client;
        rt.kind = 'http';
        await client.initialize();
        if (this._startAborted(rt)) { this._stopRuntime(rt); throw new Error('adapter start aborted (stopped or disabled)'); }
        rt.tools = (await client.listTools()).map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} } }));
        const [resList, promptList] = await Promise.all([client.listResources(3000).catch(() => []), client.listPrompts(3000).catch(() => [])]);
        if (this._startAborted(rt)) { this._stopRuntime(rt); throw new Error('adapter start aborted (stopped or disabled)'); }
        rt.resources = resList; rt.prompts = promptList;
        rt._promptCache = (promptList || []).map((p) => p && p.name).filter(Boolean);
        rt.status = 'ready';
      } else {
        const expanded = deepExpand({ launch: manifest.launch }, this.projectDir, this.secrets).launch || {};
        if (!expanded.command || expanded.command === 'remote') throw new Error('adapter manifest has no launch command');
        let launchCmd = cfg.command ? String(cfg.command) : expanded.command;
        let launchArgs = Array.isArray(cfg.args) ? deepExpand(cfg.args, this.projectDir, this.secrets) : (expanded.args || []);
        if (!cfg.command) {
          const installed = resolveInstalledLaunch(manifest, { command: launchCmd, args: launchArgs }, this.marinaHome);
          if (installed) { launchCmd = installed.command; launchArgs = installed.args; }
        }
        const client = new StdioMcpClient(id, launchCmd, launchArgs, {
          cwd: (cfg.cwd ? String(cfg.cwd) : this.projectDir),
          env: this._envForExternal(manifest, cfg),
          log: (s) => this.log(s),
        });
        rt.client = client;
        rt.kind = 'stdio';
        rt.crash = rt.crash || healthyState();
        client.on('exit', () => {
          if (this.state.get(rt.id) !== rt) return; // replaced runtime: never resurrect as an orphan
          if (this._stopping || rt.status === 'disabled') return;
          if (rt.status === 'starting') return;
          rt.tools = []; rt.resources = []; rt.prompts = []; rt._promptCache = [];
          const next = recordCrash(rt.crash);
          rt.crash = next;
          if (next.quarantined) {
            rt.status = 'quarantined';
            rt.error = 'crashed ' + next.attempts + ' times within 60s — quarantined';
            this.log('[marina] adapter ' + id + ' quarantined after repeated crashes');
            return;
          }
          rt.status = 'restarting';
          rt.error = 'exited; restarting in ' + next.delayMs + 'ms';
          const t = setTimeout(async () => {
            if (this.state.get(rt.id) !== rt) return;
            if (this._stopping || rt.status !== 'restarting') return;
            try { await this._startAdapter(rt); rt.error = null; }
            catch (e) { rt.status = 'error'; rt.error = e && e.message ? e.message : String(e); }
          }, next.delayMs);
          if (t.unref) t.unref();
        });
        rt.status = 'starting';
        await client.initialize({ name: 'marina', version: pkg.version });
        if (this._startAborted(rt)) { this._stopRuntime(rt); throw new Error('adapter start aborted (stopped or disabled)'); }
        rt.tools = (await client.listTools()).map((t) => ({ name: t.name, description: t.description || '', inputSchema: t.inputSchema || { type: 'object', properties: {} } }));
        const [resList, promptList] = await Promise.all([client.listResources(3000).catch(() => []), client.listPrompts(3000).catch(() => [])]);
        if (this._startAborted(rt)) { this._stopRuntime(rt); throw new Error('adapter start aborted (stopped or disabled)'); }
        rt.resources = resList; rt.prompts = promptList;
        rt._promptCache = (promptList || []).map((p) => p && p.name).filter(Boolean);
        rt.status = 'ready';
        rt.error = null;
      }
    if (rt.status === 'ready') this._extendLegacyPromptSnapshot();
  }

  init() {
    if (this._initPromise) return this._initPromise;
    this._stopping = false;
    // Stop any runtimes from a previous init before rebuilding state.
    for (const rt of this.state.values()) this._stopRuntime(rt);
    this.state = new Map();
    this._initPromise = this._initOnce().finally(() => { this._initPromise = null; });
    return this._initPromise;
  }

  _startAborted(rt) {
    return this._stopping || rt._stoppedRuntime || rt.status !== 'starting';
  }

  async _initOnce() {
    try { this.syncLanguageServers(); } catch (_) { /* auto-detection is best-effort */ }
    const cfgAdapters = this.config.adapters || {};
    const jobs = [];
    for (const [id, cfg] of Object.entries(cfgAdapters)) {
      if (!cfg || cfg.enabled === false) {
        const manifest = this.manifests.get(id) || null;
        this.state.set(id, { id, manifest, config: cfg || {}, status: 'disabled', tools: [], error: null });
        continue;
      }
      const manifest = this.manifests.get(id);
      if (!manifest) {
        this.state.set(id, { id, status: 'error', tools: [], error: 'no adapter manifest for id ' + id });
        continue;
      }
      if (manifest.distribution === 'upstream-gpl-DO-NOT-BUNDLE') {
        this.log('[marina] note: ' + id + ' is GPL-3.0-or-later and is never bundled by Marina; it must be installed separately by the user.');
      }
      const rt = {
        id, manifest, config: cfg, status: 'starting', tools: [], error: null,
        kind: manifest.type === 'own' ? 'own' : (manifest.type === 'remote-http' ? 'http' : 'stdio'),
        crash: healthyState(),
      };
      this.state.set(id, rt);
      jobs.push((async () => {
        try {
          await this._startAdapter(rt);
        } catch (e) {
          if (rt.status === 'disabled') { rt.tools = []; rt.error = null; return; }
          rt.status = 'error';
          rt.error = e && e.message ? e.message : String(e);
          rt.tools = [];
          this.log('[marina] adapter ' + id + ' failed: ' + rt.error);
        }
      })());
    }
    await Promise.all(jobs);
    if (this._stopping) {
      for (const rt of this.state.values()) this._stopRuntime(rt);
    }
    return this;
  }

  _stopRuntime(rt) {
    if (!rt || rt._stoppedRuntime) return;
    rt._stoppedRuntime = true;
    try { if (rt.client) rt.client.stop(); } catch (_) { /* ignore */ }
    try { if (rt.own && typeof rt.own.dispose === 'function') rt.own.dispose(); } catch (_) { /* ignore */ }
  }

  status() {
    return [...this.state.values()].map((rt) => ({
      id: rt.id,
      status: rt.status,
      kind: rt.kind || null,
      error: rt.error || null,
      tools: rt.tools ? rt.tools.length : 0,
      distribution: rt.manifest ? rt.manifest.distribution : null,
      license: rt.manifest && rt.manifest.source ? rt.manifest.source.license : null,
      risk: rt.manifest ? rt.manifest.risk : null,
    }));
  }

  envStatus() {
    return [...this.state.values()].map((rt) => {
      const own = !!(rt.manifest && rt.manifest.type === 'own');
      const ready = rt.status === 'ready';
      const requires = rt.manifest
        ? envRequirements(rt.manifest, rt.config, this.secrets).map((req) => ({
          ...req,
          // External adapters that are already running/connected (or optional defaults on a ready adapter)
          // satisfy connection without a stored env value; Set value remains available to override.
          connected: !!(ready && !req.set && (!own || req.optional)),
        }))
        : [];
      return { id: rt.id, status: rt.status, own, connected: ready, requires };
    });
  }

  listTools() {
    const out = [];
    const exposed = this._buildExposedMap();
    for (const rt of this.state.values()) {
      if (rt.status !== 'ready') continue;
      if (this._modeDeniesAdapter(rt.id)) continue;
      const cm = this._canonicalInfo(rt);
      for (const t of rt.tools) {
        const legacyFull = rt.id + SEP + t.name;
        const canonicalFull = this._exposedFullFor(exposed, rt, t.name);
        if (this._isToolToggleDisabled(canonicalFull, legacyFull, rt)) continue;
        if (this._modeDeniesTool(rt.id, t.name)) continue;
        out.push({
          name: canonicalFull,
          legacyName: legacyFull,
          description: sanitizeToolDescription('[' + cm.adapter + '] ' + (t.description || '')),
          inputSchema: t.inputSchema || { type: 'object', properties: {} },
        });
      }
    }
    return out;
  }

  /** All tools from ready adapters (incl. disabled ones) with their enabled state for the dashboard toggle UI. */
  listAllTools() {
    const out = [];
    const exposed = this._buildExposedMap();
    for (const rt of this.state.values()) {
      if (rt.status !== 'ready') continue;
      const adapterDenied = this._modeDeniesAdapter(rt.id);
      const own = !!(rt.manifest && rt.manifest.type === 'own');
      const cm = this._canonicalInfo(rt);
      for (const t of rt.tools) {
        const legacyFull = rt.id + SEP + t.name;
        const canonicalFull = this._exposedFullFor(exposed, rt, t.name);
        const toggleDisabled = this._isToolToggleDisabled(canonicalFull, legacyFull, rt);
        const modeDisabled = adapterDenied || this._modeDeniesTool(rt.id, t.name);
        out.push({
          name: canonicalFull,
          legacyName: legacyFull,
          rawName: t.name,
          adapter: rt.id,
          adapterName: cm.adapter,
          own,
          description: sanitizeToolDescription('[' + cm.adapter + '] ' + (t.description || '')),
          inputSchema: t.inputSchema || { type: 'object', properties: {} },
          toggleDisabled,
          disabledByMode: modeDisabled,
          enabled: !toggleDisabled && !modeDisabled,
        });
      }
    }
    return out;
  }

  /** Catalog quality audit across all ready adapters: brand leaks, duplicates, empty/long descriptions, schema coverage. */
  catalogAudit() {
    const tools = this.listAllTools();
    const byAdapter = {};
    const byBase = new Map();
    let own = 0; let external = 0; let missingSchema = 0; let missingDescription = 0; let longDescriptions = 0; let brandMatches = 0;
    const brandRegex = /serena|jet[s_-]?brains|oraios/i;
    for (const t of tools) {
      if (t.own) own += 1; else external += 1;
      const adapterCanon = t.adapterName || toolNames.canonicalAdapterId(t.adapter);
      const prefix = adapterCanon + '_';
      const base = t.name.startsWith(prefix) ? t.name.slice(prefix.length) : t.name;
      if (!byBase.has(base)) byBase.set(base, []);
      byBase.get(base).push({ name: t.name, adapter: t.adapterName || t.adapter });
      if (!byAdapter[t.adapter]) byAdapter[t.adapter] = { adapter: t.adapter, adapterName: t.adapterName, own: t.own, tools: 0, enabled: 0 };
      byAdapter[t.adapter].tools += 1;
      if (t.enabled) byAdapter[t.adapter].enabled += 1;
      const desc = String(t.description || '');
      if (!desc || desc.replace(/^\[[^\]]+\]\s*/, '').length < 3) missingDescription += 1;
      if (desc.length > TOOL_DESC_MAX) longDescriptions += 1;
      if (brandRegex.test(t.name + ' ' + desc)) brandMatches += 1;
      const schema = t.inputSchema;
      if (!schema || typeof schema !== 'object' || schema.type !== 'object') missingSchema += 1;
    }
    const replicaGroups = [...byBase.entries()].filter(([, items]) => items.length > 1).map(([base, items]) => ({ tool: base, count: items.length, adapters: items.map((x) => x.adapter) })).sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));
    return {
      ok: true, total: tools.length, own, external,
      enabled: tools.filter((t) => t.enabled).length,
      disabled: tools.filter((t) => !t.enabled).length,
      adapters: Object.values(byAdapter).sort((a, b) => (Number(b.own) - Number(a.own)) || String(a.adapter).localeCompare(String(b.adapter))),
      descriptionMaxChars: TOOL_DESC_MAX,
      issues: {
        brandMatches, missingDescription, longDescriptions, missingSchema,
        duplicateBasenameGroups: replicaGroups.length,
        duplicateBasenameTools: replicaGroups.reduce((n, g) => n + g.count, 0),
      },
      replicaGroups: replicaGroups.slice(0, 60),
      sanitized: true,
    };
  }

  _matchToolForPart(rt, cm, part) {
    const tools = rt.tools || [];
    if (tools.some((t) => t.name === part)) return part;
    if (hasOwn(cm.canonicalToRaw, part)) return cm.canonicalToRaw[part];
    const snake = toolNames.toSnake(part);
    if (hasOwn(cm.canonicalToRaw, snake)) return cm.canonicalToRaw[snake];
    const hit = tools.find((t) => toolNames.toSnake(t.name) === snake);
    if (hit) return hit.name;
    const legacyFlat = toolNames.canonicalLegacyFullName(rt.id, part);
    const toolPart = legacyFlat.startsWith(toolNames.canonicalAdapterId(rt.id) + '_') ? legacyFlat.slice(toolNames.canonicalAdapterId(rt.id).length + 1) : legacyFlat;
    if (hasOwn(cm.canonicalToRaw, toolPart)) return cm.canonicalToRaw[toolPart];
    return null;
  }

  findTool(namespaced) {
    const rawInput = String(namespaced || '').trim();
    if (!rawInput) return null;
    const ready = [];
    for (const rt of this.state.values()) if (rt && rt.status === 'ready') ready.push(rt);
    const exposed = this._buildExposedMap();
    const pack = (rt, rawTool) => {
      const cm = this._canonicalInfo(rt);
      const canonicalTool = hasOwn(cm.rawToCanonical, rawTool) ? cm.rawToCanonical[rawTool] : toolNames.toSnake(rawTool);
      return {
        rt, adapterId: rt.id, toolName: rawTool,
        canonicalAdapter: cm.adapter, canonicalTool,
        canonicalName: this._exposedFullFor(exposed, rt, rawTool),
        legacyName: rt.id + SEP + rawTool,
      };
    };
    // Exact canonical exposed name (including collision-suffixed names).
    const directHit = exposed.reverse.get(rawInput);
    if (directHit) return pack(directHit.rt, directHit.rawTool);
    // Legacy/namespaced form adapter__tool (old double-underscore names remain accepted).
    const i = rawInput.indexOf(SEP);
    if (i > 0) {
      const adapterPart = rawInput.slice(0, i);
      const toolPart = rawInput.slice(i + SEP.length);
      if (!toolPart) return null;
      const adapterSnake = toolNames.canonicalAdapterId(adapterPart);
      for (const rt of ready) {
        if (rt.id === adapterPart || toolNames.canonicalAdapterId(rt.id) === adapterSnake) {
          const rawTool = this._matchToolForPart(rt, this._canonicalInfo(rt), toolPart);
          if (rawTool) return pack(rt, rawTool);
        }
      }
    }
    // Canonical flat form: adapter_tool (longest matching adapter prefix first).
    const entries = ready.map((rt) => ({ rt, cm: this._canonicalInfo(rt), prefix: toolNames.canonicalAdapterId(rt.id) + '_' }))
      .sort((a, b) => b.prefix.length - a.prefix.length);
    for (const { rt, cm, prefix } of entries) {
      if (!rawInput.startsWith(prefix)) continue;
      const rest = rawInput.slice(prefix.length);
      if (!rest) continue;
      const rawTool = this._matchToolForPart(rt, cm, rest);
      if (rawTool) return pack(rt, rawTool);
    }
    return null;
  }

  listResources(opts = {}) {
    const out = [];
    const seen = new Set();
    const limit = Number.isFinite(Number(opts.limit)) && Number(opts.limit) > 0 ? Math.floor(Number(opts.limit)) : null;
    const offset = Number.isFinite(Number(opts.offset)) && Number(opts.offset) > 0 ? Math.floor(Number(opts.offset)) : 0;
    const scope = opts.scope || 'all';
    const q = String(opts.q || '').trim().toLowerCase();
    const adapterFilter = opts.adapter ? String(opts.adapter) : '';
    for (const rt of this.state.values()) {
      if (rt.status !== 'ready') continue;
      if (this._modeDeniesAdapter(rt.id)) continue;
      const own = !!(rt.manifest && rt.manifest.type === 'own');
      if (scope === 'own' && !own) continue;
      if (scope === 'external' && own) continue;
      if (adapterFilter && rt.id !== adapterFilter) continue;
      let list = [];
      try {
        list = rt.kind === 'own'
          ? (rt.own && typeof rt.own.resources === 'function' ? rt.own.resources() : [])
          : (rt.resources || []);
      } catch (_) { list = []; }
      for (const r of (list || [])) {
        if (!r || !r.uri) continue;
        const uri = 'marina://' + rt.id + '/' + encodeURIComponent(r.uri);
        if (seen.has(uri)) continue;
        seen.add(uri);
        const item = {
          uri,
          name: sanitizeResourceText(r.name || r.uri, 160),
          description: sanitizeResourceText(r.description || '', RESOURCE_DESC_MAX),
          mimeType: sanitizeResourceText(r.mimeType || 'text/plain', 80),
          adapter: rt.id,
          own,
        };
        if (q && !(item.uri.toLowerCase().includes(q) || item.name.toLowerCase().includes(q) || item.description.toLowerCase().includes(q) || item.adapter.toLowerCase().includes(q))) continue;
        out.push(item);
      }
    }
    const total = out.length;
    const sliced = limit != null ? out.slice(offset, offset + limit) : (offset ? out.slice(offset) : out);
    return sliced;
  }

  _parseNsResource(uri) {
    const m = String(uri || '').match(/^marina:\/\/([^/]+)\/(.+)$/);
    if (!m) return null;
    let orig;
    try { orig = decodeURIComponent(m[2]); } catch (_) { return null; }
    return { adapterId: m[1], origUri: orig };
  }

  async readResource(nsUri) {
    const p = this._parseNsResource(nsUri);
    if (!p) return null;
    const rt = this.state.get(p.adapterId);
    if (!rt || rt.status !== 'ready') return null;
    if (this._modeDeniesAdapter(rt.id)) return null;
    let res;
    try {
      if (rt.kind === 'own') {
        if (typeof rt.own.readResource !== 'function') return null;
        res = await rt.own.readResource(p.origUri);
      } else {
        res = await rt.client.readResource(p.origUri);
      }
    } catch (_) { return null; }
    if (!res || !Array.isArray(res.contents)) return null;
    return { ...res, contents: res.contents.map((c) => ({ ...(c || {}), uri: nsUri })) };
  }

  _disabledPromptNames() {
    const raw = this.config.prompts && this.config.prompts.disabled;
    if (!Array.isArray(raw)) return null; // no explicit set -> default important-only mode
    const set = new Set();
    for (const entry of raw) {
      // Flat entries only: 'adapter__raw' legacy forms are resolved to prompt
      // identities by _resolvePromptIdentities (SEP-parse first) — snake-adding
      // them here would collide with a different adapter's listed name.
      const s = String(entry || '');
      if (s.includes(SEP)) continue;
      set.add(toolNames.toSnake(s));
    }
    return set;
  }
  // Prompt identity is (adapter, rawName) — listed names are suffix-disambiguated
  // by collection order, so gating by listed name alone can hand one prompt's
  // state to another when adapters appear/disappear. Snapshot and resolved
  // config entries are keyed by identity; SEP-form entries resolve by adapter
  // parse only (no fallthrough to listed-name matching on a miss).
  _promptIdentity(e) {
    return String(e.adapter) + '\x00' + String(e.rawName);
  }
  _resolvePromptIdentities(rawList, entries) {
    const ids = new Set();
    const byName = new Map(entries.map((e) => [e.name, e]));
    for (const rawEntry of rawList || []) {
      const s = String(rawEntry || '');
      if (!s) continue;
      // SEP forms parse by adapter FIRST: snake/listed matching would collide
      // with a different adapter's listed name (x__foo_bar vs x-foo's x_foo_bar).
      const sepIdx = s.indexOf(SEP);
      if (sepIdx > 0) {
        const adapterPart = s.slice(0, sepIdx);
        const toolPart = s.slice(sepIdx + SEP.length);
        const adapterSnake = toolNames.canonicalAdapterId(adapterPart);
        const cands = entries.filter((e) => e.adapter === adapterPart || toolNames.canonicalAdapterId(e.adapter) === adapterSnake);
        const stripped = toolNames.canonicalToolForLegacy(adapterPart, toolPart);
        const tryMatch = (list) => list.find((e) => e.rawName === toolPart)
          || list.find((e) => toolNames.toSnake(e.rawName) === toolNames.toSnake(toolPart))
          || (stripped ? list.find((e) => toolNames.toSnake(e.rawName) === stripped) : null);
        // Exact adapter id wins over canonical twins (x-foo vs x_foo).
        const hit = tryMatch(cands.filter((e) => e.adapter === adapterPart)) || tryMatch(cands);
        if (hit) ids.add(this._promptIdentity(hit));
        // SEP miss: do NOT fall through to listed/snake matching — toSnake(s)
        // would collide with a different adapter's listed name. Resolution
        // re-runs every collection, so a later-appearing adapter resolves then.
        continue;
      }
      const byListed = byName.get(toolNames.toSnake(s));
      if (byListed) { ids.add(this._promptIdentity(byListed)); continue; }
      const byLegacySnake = entries.find((e) => toolNames.toSnake(e.legacyName) === toolNames.toSnake(s));
      if (byLegacySnake) ids.add(this._promptIdentity(byLegacySnake));
    }
    return ids;
  }
  // Effective disabled set (listed names) for the given collected entries.
  // - No explicit lists: important-only default.
  // - prompts.enabled present: active = important OR explicitly enabled, minus explicit disabled.
  // - Legacy prompts.disabled-only (materialized snapshot): capture the enabled
  //   prompt identities once per process so prompts discovered later do not
  //   silently become enabled; important ones still pass.
  _promptDisabledSet(entries, captureSnapshot) {
    const cfg = (this.config.prompts && typeof this.config.prompts === 'object' && !Array.isArray(this.config.prompts)) ? this.config.prompts : {};
    const hasDisabled = Array.isArray(cfg.disabled);
    const hasEnabled = Array.isArray(cfg.enabled);
    if (!hasDisabled && !hasEnabled) return new Set(entries.filter((e) => !isImportantPromptName(e.name)).map((e) => e.name));
    const explicitNames = this._disabledPromptNames() || new Set();
    const explicitIds = this._resolvePromptIdentities(cfg.disabled || [], entries);
    const isExplicit = (e) => explicitNames.has(e.name) || explicitIds.has(this._promptIdentity(e));
    if (hasEnabled) {
      const enabledIds = this._resolvePromptIdentities(cfg.enabled || [], entries);
      const enabledNames = new Set((cfg.enabled || []).filter((x) => !String(x || '').includes(SEP)).map((x) => toolNames.toSnake(String(x || ''))));
      return new Set(entries.filter((e) => isExplicit(e) || (!isImportantPromptName(e.name) && !enabledIds.has(this._promptIdentity(e)) && !enabledNames.has(e.name))).map((e) => e.name));
    }
    if (captureSnapshot && !this._legacyPromptEnabledSnapshot) {
      this._legacyPromptEnabledSnapshot = new Set(entries.filter((e) => !isExplicit(e)).map((e) => this._promptIdentity(e)));
      this._legacySnapshotAdapters = new Set(entries.map((e) => e.adapter));
    }
    if (this._legacyPromptEnabledSnapshot) {
      const snap = this._legacyPromptEnabledSnapshot;
      return new Set(entries.filter((e) => isExplicit(e) || (!isImportantPromptName(e.name) && !snap.has(this._promptIdentity(e)))).map((e) => e.name));
    }
    return new Set(entries.filter(isExplicit).map((e) => e.name));
  }
  // Collected prompt entries from per-adapter caches (populated at adapter
  // start) without invoking every adapter's prompts() — used to grow the
  // legacy snapshot cheaply on adapter starts and mode changes.
  _cachedPromptEntries() {
    const out = [];
    const seen = new Set();
    for (const rt of this.state.values()) {
      if (!rt || rt.status !== 'ready') continue;
      if (this._modeDeniesAdapter(rt.id)) continue;
      let rawNames;
      if (rt.kind === 'own') {
        // Refresh own adapters from live prompts() (extension triggers are infrequent:
        // adapter start / mode change) so dynamic prompt sets (e.g. skills discovered
        // after start) are not frozen by a stale cache. External lists are static.
        try {
          const live = (rt.own && typeof rt.own.prompts === 'function' ? rt.own.prompts() : []) || [];
          rawNames = live.map((p) => p && p.name).filter(Boolean);
          rt._promptCache = rawNames;
        } catch (_) { rawNames = rt._promptCache || []; }
      } else {
        rawNames = rt._promptCache;
        if (!rawNames) {
          let list = [];
          try { list = rt.prompts || []; } catch (_) { list = []; }
          rawNames = (list || []).map((p) => p && p.name).filter(Boolean);
          rt._promptCache = rawNames;
        }
      }
      for (const rawName of rawNames) {
        const baseName = toolNames.canonicalAdapterId(rt.id) + '_' + toolNames.toSnake(rawName);
        let fullName = baseName;
        if (seen.has(fullName)) {
          let k = 2;
          while (seen.has(baseName + '_' + k)) k++;
          fullName = baseName + '_' + k;
        }
        seen.add(fullName);
        out.push({ name: fullName, legacyName: rt.id + SEP + rawName, adapter: rt.id, rawName });
      }
    }
    return out;
  }
  // Grow the legacy snapshot with currently-collected, not-explicitly-disabled
  // prompt identities. Called when an adapter finishes starting and after mode
  // changes, so prompts that become visible later (crash restart, adapter
  // enable, mode un-deny) follow the legacy baseline instead of staying
  // disabled until Reset-to-Default. Global (no per-adapter filter): suffix
  // assignment is collection-wide, so a filtered extension can miss renames.
  _extendLegacyPromptSnapshot() {
    if (!this._legacyPromptEnabledSnapshot) return;
    try {
      const cfg = (this.config.prompts && typeof this.config.prompts === 'object' && !Array.isArray(this.config.prompts)) ? this.config.prompts : {};
      if (Array.isArray(cfg.enabled)) {
        // Enabled-present mode ignores the snapshot entirely; drop the stale set.
        this._legacyPromptEnabledSnapshot = null;
        this._legacySnapshotAdapters = null;
        return;
      }
      const entries = this._cachedPromptEntries();
      const explicitNames = this._disabledPromptNames() || new Set();
      const explicitIds = this._resolvePromptIdentities(cfg.disabled || [], entries);
      for (const e of entries) {
        // Only adapters that contributed nothing at capture time (disabled,
        // mode-denied, or prompt-less then) may adopt new prompts. Adapters
        // present at capture keep their baseline: genuinely new prompts they
        // discover later (e.g. a new skill) must not be laundered into enabled
        // by a restart or mode change.
        if (this._legacySnapshotAdapters && this._legacySnapshotAdapters.has(e.adapter)) continue;
        if (!explicitNames.has(e.name) && !explicitIds.has(this._promptIdentity(e))) this._legacyPromptEnabledSnapshot.add(this._promptIdentity(e));
      }
    } catch (_) { /* ignore */ }
  }
  listPrompts(opts = {}) {
    const scope = opts.scope || 'all';
    const collected = [];
    const seenPromptNames = new Set();
    for (const rt of this.state.values()) {
      if (rt.status !== 'ready') continue;
      if (this._modeDeniesAdapter(rt.id)) continue;
      const own = !!(rt.manifest && rt.manifest.type === 'own');
      if (scope === 'own' && !own) continue;
      if (scope === 'external' && own) continue;
      let list = [];
      try {
        list = rt.kind === 'own'
          ? (rt.own && typeof rt.own.prompts === 'function' ? rt.own.prompts() : [])
          : (rt.prompts || []);
      } catch (_) { list = []; }
      for (const p of (list || [])) {
        if (!p || !p.name) continue;
        const canonTool = toolNames.toSnake(p.name);
        const baseName = toolNames.canonicalAdapterId(rt.id) + '_' + canonTool;
        // Suffix-disambiguate snake-normalization collisions (like buildToolMap for tools)
        // instead of silently dropping the later raw prompt.
        let fullName = baseName;
        if (seenPromptNames.has(fullName)) {
          let k = 2;
          while (seenPromptNames.has(baseName + '_' + k)) k++;
          fullName = baseName + '_' + k;
        }
        seenPromptNames.add(fullName);
        collected.push({
          name: fullName,
          legacyName: rt.id + SEP + p.name,
          description: sanitizeResourceText(p.description || '', 300),
          adapter: rt.id,
          adapterName: toolNames.canonicalAdapterId(rt.id),
          rawName: p.name,
          own,
          ...(Array.isArray(p.arguments) ? { arguments: p.arguments } : {}),
        });
      }
    }
    // Default (no explicit prompts.disabled in config): only the most important
    // commands are active; everything else is available-to-add (disabled).
    // Never capture the legacy enabled snapshot from a partial collection:
    // while any adapter is starting/restarting, a later capture is safer
    // than freezing an incomplete set for the rest of the process.
    const anyTransient = [...this.state.values()].some((rt) => rt && ['starting', 'restarting'].includes(rt.status));
    const captureSnapshot = scope === 'all' && collected.length > 0 && !anyTransient;
    const disabledNames = this._promptDisabledSet(collected, captureSnapshot);
    const out = [];
    for (const entry of collected) {
      const isDisabled = disabledNames.has(entry.name);
      if (isDisabled && !opts.includeDisabled) continue;
      out.push({ ...entry, disabled: isDisabled });
    }
    return out;
  }

  _matchPromptForPart(rt, part) {
    let keep = [];
    try { keep = rt.kind === 'own' ? (rt.own && typeof rt.own.prompts === 'function' ? rt.own.prompts() : []) : (rt.prompts || []); } catch (_) { keep = []; }
    const list = Array.isArray(keep) ? keep : [];
    const exact = list.find((p) => p && p.name === part);
    if (exact) return exact.name;
    const snake = toolNames.toSnake(part);
    const hit = list.find((p) => p && toolNames.toSnake(p.name) === snake);
    if (hit) return hit.name;
    const stripped = toolNames.canonicalToolForLegacy(rt.id, part);
    if (stripped) {
      const hit2 = list.find((p) => p && toolNames.toSnake(p.name) === stripped);
      if (hit2) return hit2.name;
    }
    return null;
  }

  async getPrompt(nsName, args) {
    const input = String(nsName || '').trim();
    if (!input) return null;
    // Resolve through the actual listPrompts() entries first (exact flat name,
    // then exact legacy adapter__raw name) so suffix-disambiguated collision
    // names (x_foo_bar_2) reach their own prompt and the gate checks that entry.
    const entries = this.listPrompts({ includeDisabled: true });
    const lowerInput = input.toLowerCase();
    let entry = entries.find((e) => e.name === input || e.name === lowerInput) || null;
    if (!entry) {
      const legacyMatches = entries.filter((e) => e.legacyName === input);
      if (legacyMatches.length === 1) entry = legacyMatches[0];
      else if (legacyMatches.length > 1) {
        // Identical legacy names across canonical-colliding adapters: prefer the
        // entry the (adapterPart, promptPart) fallback parse would resolve.
        const i0 = input.indexOf(SEP);
        const promptPart = i0 > 0 ? input.slice(i0 + SEP.length) : '';
        entry = legacyMatches.find((e) => {
          const rt0 = this.state.get(e.adapter);
          return rt0 && this._matchPromptForPart(rt0, promptPart) === e.rawName;
        }) || legacyMatches[0];
      }
    }
    let rt = null;
    let pname = null;
    if (entry) {
      if (entry.disabled) return null;
      rt = this.state.get(entry.adapter) || null;
      pname = entry.rawName;
    } else {
      // Fallback matching for non-exact forms (e.g. stuttered legacy raw names).
      const ready = [];
      for (const r of this.state.values()) if (r && r.status === 'ready') ready.push(r);
      const i = input.indexOf(SEP);
      if (i > 0) {
        const adapterPart = input.slice(0, i);
        const promptPart = input.slice(i + SEP.length);
        if (!promptPart) return null;
        const adapterSnake = toolNames.canonicalAdapterId(adapterPart);
        const cands = ready.filter((r) => r.id === adapterPart || toolNames.canonicalAdapterId(r.id) === adapterSnake);
        const ordered = [...cands.filter((r) => r.id === adapterPart), ...cands.filter((r) => r.id !== adapterPart)];
        for (const r of ordered) {
          const found = this._matchPromptForPart(r, promptPart);
          if (found) { rt = r; pname = found; break; }
        }
      } else {
        const byPrefix = ready.map((r) => ({ r, prefix: toolNames.canonicalAdapterId(r.id) + '_' })).sort((a, b) => b.prefix.length - a.prefix.length);
        for (const { r, prefix } of byPrefix) {
          if (!lowerInput.startsWith(prefix)) continue;
          const rest = lowerInput.slice(prefix.length);
          if (!rest) continue;
          const found = this._matchPromptForPart(r, rest);
          if (found) { rt = r; pname = found; break; }
        }
      }
      if (!rt || !pname) return null;
      entry = entries.find((e) => e.adapter === rt.id && e.rawName === pname) || null;
      if (!entry || entry.disabled) return null;
    }
    if (!rt || !pname) return null;
    if (this._modeDeniesAdapter(rt.id)) return null;
    try {
      if (rt.kind === 'own') {
        if (typeof rt.own.getPrompt !== 'function') return null;
        return await rt.own.getPrompt(pname, args || {});
      }
      return await rt.client.getPrompt(pname, args || {});
    } catch (_) { return null; }
  }

  getPolicy() { return this.config.policy || { default: 'allow', perTool: {} }; }

  _persistConfig(mutator) {
    if (!this.configPath) return false;
    try {
      const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
      mutator(raw);
      writeFileAtomicSync(this.configPath, JSON.stringify(raw, null, 2) + '\n', { encoding: 'utf8' });
      return true;
    } catch (e) {
      this.log('[marina] could not persist ' + this.configPath + ': ' + e.message);
      return false;
    }
  }

  /** Update per-adapter settings (roots, allowedDomains, url, command/args overrides, …) and restart if active. */
  async updateAdapterConfig(id, patch) {
    const manifest = this.manifests.get(id);
    if (!manifest) throw new Error('no adapter manifest for id ' + id);
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('config patch must be an object');
    const allowed = ['roots', 'allowedDomains', 'url', 'cwd', 'command', 'args', 'envNames', 'envVars', 'maxReadBytes', 'maxResponseBytes', 'driver', 'allowWrite', 'exe', 'timeoutMs', 'database', 'psql', 'kubectl', 'host', 'projectId', 'org', 'allowLocal', 'executable', 'apiKey', 'token', 'headers'];
    for (const k of Object.keys(patch)) if (!allowed.includes(k)) throw new Error('unsupported adapter config key: ' + k);
    const unsafePatch = findUnsafeConfigKeys(patch);
    if (unsafePatch.length) throw new Error('adapter config must not contain unsafe key "' + unsafePatch[0] + '"');
    if (patch.roots != null && (!Array.isArray(patch.roots) || patch.roots.some((r) => typeof r !== 'string'))) throw new Error('roots must be an array of strings');
    if (patch.allowedDomains != null && (!Array.isArray(patch.allowedDomains) || patch.allowedDomains.some((d) => typeof d !== 'string'))) throw new Error('allowedDomains must be an array of strings');
    if (patch.args != null && (!Array.isArray(patch.args) || patch.args.some((a) => typeof a !== 'string'))) throw new Error('args must be an array of strings');
    if (patch.url != null && typeof patch.url !== 'string') throw new Error('url must be a string');
    if (patch.envNames != null && (!Array.isArray(patch.envNames) || patch.envNames.some((n) => typeof n !== 'string'))) throw new Error('envNames must be an array of strings');
    for (const strKey of ['cwd', 'command', 'driver', 'exe', 'database', 'psql', 'kubectl', 'host', 'projectId', 'org', 'executable', 'apiKey', 'token']) {
      if (patch[strKey] != null && typeof patch[strKey] !== 'string') throw new Error(strKey + ' must be a string');
    }
    for (const numKey of ['maxReadBytes', 'maxResponseBytes', 'timeoutMs']) {
      if (patch[numKey] != null) {
        const n = patch[numKey];
        if (typeof n !== 'number' || !Number.isFinite(n) || n < 1) throw new Error(numKey + ' must be a positive finite number');
      }
    }
    if (patch.envVars != null && (typeof patch.envVars !== 'object' || Array.isArray(patch.envVars))) throw new Error('envVars must be an object');
    if (patch.envVars && typeof patch.envVars === 'object') for (const [k, v] of Object.entries(patch.envVars)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error('envVars key must be a valid environment variable name: ' + k);
      if (v !== null && typeof v !== 'string' && v !== '[redacted]') throw new Error('envVars.' + k + ' must be a string');
    }
    if (patch.headers != null) {
      if (typeof patch.headers !== 'object' || Array.isArray(patch.headers)) throw new Error('headers must be an object');
      for (const [k, v] of Object.entries(patch.headers)) {
        if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/.test(k)) throw new Error('invalid header name: ' + k);
        if (typeof v !== 'string' || /[\r\n\0]/.test(v)) throw new Error('header ' + k + ' must be a single-line string');
      }
    }
    if (patch.allowWrite != null && typeof patch.allowWrite !== 'boolean') throw new Error('allowWrite must be boolean');
    if (patch.allowLocal != null && typeof patch.allowLocal !== 'boolean') throw new Error('allowLocal must be boolean');
    const cfgAdapters = this.config.adapters || (this.config.adapters = {});
    const existingCfg = cfgAdapters[id] || {};
    const effective = { ...patch };
    for (const secretKey of ['token', 'apiKey']) {
      if (patch[secretKey] === '[redacted]') {
        if (existingCfg[secretKey] !== undefined) effective[secretKey] = existingCfg[secretKey];
        else delete effective[secretKey];
      }
    }
    if (patch.headers && typeof patch.headers === 'object') {
      const prevHeaders = existingCfg.headers && typeof existingCfg.headers === 'object' && !Array.isArray(existingCfg.headers) ? existingCfg.headers : {};
      const mergedHeaders = {};
      for (const [k, v] of Object.entries(patch.headers)) {
        if (v === '[redacted]') { if (prevHeaders[k] !== undefined) mergedHeaders[k] = prevHeaders[k]; }
        else mergedHeaders[k] = v;
      }
      effective.headers = mergedHeaders;
    }
    if (patch.envVars && typeof patch.envVars === 'object') {
      // Preserve secrets when the dashboard round-trips redacted values.
      const prevEnv = (existingCfg.envVars && typeof existingCfg.envVars === 'object') ? existingCfg.envVars : {};
      const mergedEnv = {};
      for (const [k, v] of Object.entries(patch.envVars)) {
        if (v === '[redacted]') { if (Object.prototype.hasOwnProperty.call(prevEnv, k)) mergedEnv[k] = prevEnv[k]; }
        else mergedEnv[k] = v;
      }
      effective.envVars = mergedEnv;
    }
    const applyPatch = (base) => {
      const out = { ...(base && typeof base === 'object' ? base : {}) };
      for (const [k, v] of Object.entries(effective)) {
        if (v === null) delete out[k]; else out[k] = v;
      }
      return out;
    };
    const merged = applyPatch(existingCfg);
    if (this.configPath) {
      const ok = this._persistConfig((raw) => { raw.adapters = raw.adapters || {}; raw.adapters[id] = applyPatch(raw.adapters[id]); });
      if (!ok) throw new Error('failed to persist adapter config to config file');
    }
    cfgAdapters[id] = merged;
    const rt = this.state.get(id);
    if (rt && rt.status !== 'disabled') {
      try { if (rt.client) rt.client.stop(); } catch (_) { /* ignore */ }
      try { if (rt.own && typeof rt.own.dispose === 'function') rt.own.dispose(); } catch (_) { /* ignore */ }
      const nrt = {
        id, manifest, config: merged, status: 'starting', tools: [], error: null,
        kind: manifest.type === 'own' ? 'own' : (manifest.type === 'remote-http' ? 'http' : 'stdio'),
        crash: healthyState(),
      };
      this.state.set(id, nrt);
      try { await this._startAdapter(nrt); }
      catch (e) { nrt.status = 'error'; nrt.error = e && e.message ? e.message : String(e); nrt.tools = []; }
      return this.status().find((a) => a.id === id);
    }
    if (rt && rt.status === 'disabled') rt.config = merged;
    return this.status().find((a) => a.id === id) || { id, status: 'disabled' };
  }

  /** Enable/disable an adapter at runtime and persist the flag to the config file. */
  async setAdapterEnabled(id, enabled) {
    const manifest = this.manifests.get(id);
    if (enabled && !manifest) throw new Error('no adapter manifest for id ' + id);
    const cfgAdapters = this.config.adapters || (this.config.adapters = {});
    const existing = this.state.get(id);
    if (enabled) {
      if (existing && existing.status === 'ready') {
        if (this.configPath) {
          const ok = this._persistConfig((raw) => { raw.adapters = raw.adapters || {}; raw.adapters[id] = { ...(raw.adapters[id] || {}), enabled: true }; });
          if (!ok) throw new Error('failed to persist adapter config to config file');
        }
        cfgAdapters[id] = { ...(cfgAdapters[id] || {}), enabled: true };
        return this.status().find((a) => a.id === id);
      }
      const prevCfg = cfgAdapters[id] ? { ...cfgAdapters[id] } : undefined;
      const prevState = existing ? { ...existing, tools: Array.isArray(existing.tools) ? existing.tools.slice() : [] } : undefined;
      try { this._stopRuntime(existing); } catch (_) { /* ignore */ }
      const cfg = { ...(cfgAdapters[id] || {}), enabled: true };
      cfgAdapters[id] = cfg;
      const rt = {
        id, manifest, config: cfg, status: 'starting', tools: [], error: null,
        kind: manifest.type === 'own' ? 'own' : (manifest.type === 'remote-http' ? 'http' : 'stdio'),
        crash: healthyState(),
      };
      this.state.set(id, rt);
      try { await this._startAdapter(rt); }
      catch (e) {
        if (rt.status !== 'disabled') { rt.status = 'error'; rt.error = e && e.message ? e.message : String(e); rt.tools = []; }
      }
      // _startAdapter already extended the legacy prompt snapshot for this adapter.
      if (this.configPath) {
        const ok = this._persistConfig((raw) => { raw.adapters = raw.adapters || {}; raw.adapters[id] = { ...(raw.adapters[id] || {}), enabled: true }; });
        if (!ok) {
          try { this._stopRuntime(rt); } catch (_) { /* ignore */ }
          if (prevCfg === undefined) delete cfgAdapters[id]; else cfgAdapters[id] = prevCfg;
          if (prevState) this.state.set(id, prevState); else this.state.delete(id);
          throw new Error('failed to persist adapter config to config file');
        }
      }
      return this.status().find((a) => a.id === id);
    }
    if (existing) {
      if (this.configPath) {
        const ok = this._persistConfig((raw) => { raw.adapters = raw.adapters || {}; raw.adapters[id] = { ...(raw.adapters[id] || {}), enabled: false }; });
        if (!ok) throw new Error('failed to persist adapter config to config file');
      }
      this._stopRuntime(existing);
      existing.status = 'disabled'; existing.tools = []; existing.error = null;
      cfgAdapters[id] = { ...(cfgAdapters[id] || {}), enabled: false };
    } else {
      if (this.configPath) {
        const ok = this._persistConfig((raw) => { raw.adapters = raw.adapters || {}; raw.adapters[id] = { ...(raw.adapters[id] || {}), enabled: false }; });
        if (!ok) throw new Error('failed to persist adapter config to config file');
      }
      this.state.set(id, { id, status: 'disabled', tools: [], error: null });
      cfgAdapters[id] = { ...(cfgAdapters[id] || {}), enabled: false };
    }
    return this.status().find((a) => a.id === id);
  }

  /** Read the current effective value of one declared env var for pre-filling the Update dialog. */
  getAdapterEnv(adapterId, name) {
    const manifest = this.manifests.get(adapterId);
    if (!manifest) throw new Error('no adapter manifest for id ' + adapterId);
    const key = String(name || '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error('invalid env variable name');
    const cfg = (this.config.adapters && this.config.adapters[adapterId]) || {};
    const declared = new Set();
    for (const e of ((manifest && manifest.env) || [])) declared.add(String(e).replace(/\?$/, ''));
    if (cfg.envNames && Array.isArray(cfg.envNames)) for (const e of cfg.envNames) declared.add(String(e));
    const cfgVars = cfg.envVars && typeof cfg.envVars === 'object' && !Array.isArray(cfg.envVars) ? cfg.envVars : {};
    for (const k of Object.keys(cfgVars)) declared.add(k);
    if (!declared.has(key)) throw new Error('env variable not declared for adapter: ' + key);
    if (cfgVars[key] != null) return { set: true, value: String(cfgVars[key]), source: 'adapter' };
    if (this.secrets && this.secrets[key] != null) return { set: true, value: String(this.secrets[key]), source: 'secret-file' };
    if (process.env[key] != null) return { set: true, value: String(process.env[key]), source: 'process' };
    return { set: false, value: null, source: null };
  }

  /** Set or clear one env var in adapters.<id>.envVars, persist and restart the adapter if active. */
  async setAdapterEnv(adapterId, name, value) {
    const manifest = this.manifests.get(adapterId);
    if (!manifest) throw new Error('no adapter manifest for id ' + adapterId);
    const key = String(name || '').trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error('invalid env variable name');
    if (value != null && typeof value !== 'string') throw new Error('value must be a string');
    const cfgAdapters = this.config.adapters || (this.config.adapters = {});
    const existing = cfgAdapters[adapterId] || {};
    const declared = new Set();
    for (const e of ((manifest && manifest.env) || [])) declared.add(String(e).replace(/\?$/, ''));
    if (existing.envNames && Array.isArray(existing.envNames)) for (const e of existing.envNames) declared.add(String(e));
    if (existing.envVars && typeof existing.envVars === 'object') for (const k of Object.keys(existing.envVars)) declared.add(k);
    if (!declared.has(key)) throw new Error('env variable not declared for adapter: ' + key);
    const prevEnv = (existing.envVars && typeof existing.envVars === 'object' && !Array.isArray(existing.envVars)) ? existing.envVars : {};
    const nextEnv = { ...prevEnv };
    if (value == null || value === '') delete nextEnv[key];
    else nextEnv[key] = value;
    const adapter = await this.updateAdapterConfig(adapterId, { envVars: nextEnv });
    return { adapter, env: this.envStatus() };
  }

  /** Update the env-file list (paths only) and reload secrets from disk. */
  setSecretsFiles(files) {
    if (!Array.isArray(files) || files.some((f) => typeof f !== 'string' || !f.trim())) {
      throw new Error('secrets.files must be an array of non-empty strings');
    }
    const clean = files.map((f) => f.trim());
    const prevSecretsCfg = this.config.secrets;
    const prevSecrets = this.secrets;
    this.config.secrets = { ...(this.config.secrets || {}), files: clean };
    this.secrets = loadSecrets(this.config);
    if (this.configPath) {
      const ok = this._persistConfig((raw) => { raw.secrets = { ...(raw.secrets || {}), files: clean }; });
      if (!ok) { this.config.secrets = prevSecretsCfg; this.secrets = prevSecrets; throw new Error('failed to persist secrets files to config file'); }
    }
    return { files: clean, env: this.envStatus() };
  }

  /** Update policy in-memory and persist to the config file when one is known. */
  setPolicy(next) {
    if (!next || typeof next !== 'object' || Array.isArray(next)) throw new Error('policy must be an object');
    const unsafePolicy = findUnsafeConfigKeys(next);
    if (unsafePolicy.length) throw new Error('policy must not contain unsafe key "' + unsafePolicy[0] + '"');
    const def = next.default == null ? 'allow' : String(next.default);
    if (def !== 'allow' && def !== 'deny') throw new Error('policy.default must be "allow" or "deny"');
    const perToolIn = next.perTool == null ? {} : next.perTool;
    if (typeof perToolIn !== 'object' || Array.isArray(perToolIn)) throw new Error('policy.perTool must be an object');
    const perTool = {};
    for (const [k, rule] of Object.entries(perToolIn)) {
      if (!k || k.length > 300) throw new Error('policy.perTool key must be a non-empty tool name');
      if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new Error('policy.perTool.' + k + ' must be an object');
      const cleanRule = {};
      for (const rk of ['allow', 'requireConfirm']) {
        if (rule[rk] != null) {
          if (typeof rule[rk] !== 'boolean') throw new Error('policy.perTool.' + k + '.' + rk + ' must be boolean');
          cleanRule[rk] = rule[rk];
        }
      }
      for (const rk of ['deny', 'argsDeny']) {
        if (rule[rk] != null) {
          if (!Array.isArray(rule[rk]) || rule[rk].some((x) => typeof x !== 'string')) throw new Error('policy.perTool.' + k + '.' + rk + ' must be an array of strings');
          cleanRule[rk] = rule[rk].slice();
        }
      }
      for (const rk of ['timeoutMs', 'maxOutputChars']) {
        if (rule[rk] != null) {
          const n = Number(rule[rk]);
          if (!Number.isFinite(n) || n < 100) throw new Error('policy.perTool.' + k + '.' + rk + ' must be a number >= 100');
          cleanRule[rk] = n;
        }
      }
      perTool[k] = cleanRule;
    }
    const clean = { default: def, perTool };
    const prevPolicy = this.config.policy;
    this.config.policy = clean;
    if (this.configPath) {
      const ok = this._persistConfig((raw) => { raw.policy = clean; });
      if (!ok) { this.config.policy = prevPolicy; throw new Error('failed to persist policy to config file'); }
      if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'policy_update', status: 'ok' });
    }
    return clean;
  }

  async call(tool, args = {}) {
    if (this._stopping) return { isError: true, content: [{ type: 'text', text: 'Marina is stopped' }] };
    const started = Date.now();
    const found = this.findTool(tool);
    const adapterId = found ? found.adapterId : String(tool || '').split(SEP)[0];
    const toolName = found ? found.toolName : String(tool || '').split(SEP).slice(1).join(SEP);
    const canonicalAdapter = found ? found.canonicalAdapter : toolNames.canonicalAdapterId(adapterId);
    const canonicalTool = found ? found.canonicalTool : toolNames.canonicalToolForLegacy(adapterId, toolName);
    const canonicalName = found ? found.canonicalName : (canonicalAdapter + '_' + canonicalTool);
    const executions = this._executions || null;
    const exec = executions
      ? executions.begin(canonicalName, canonicalAdapter, canonicalTool)
      : null;
    const done = (res) => {
      if (exec) {
        try { executions.finish(exec.id, res); } catch (_) { /* tracking must never break a call */ }
      }
      return res;
    };
    try {
      if (!found) {
        const res = { isError: true, content: [{ type: 'text', text: 'Unknown tool: ' + tool }] };
        if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: canonicalAdapter, tool: canonicalTool, status: 'unknown_tool', durationMs: Date.now() - started });
        return done(res);
      }
      const activeModes = this._activeModeIds();
      const fullName = adapterId + SEP + toolName;
      if (this._modeDeniesAdapter(adapterId) || this._modeDeniesTool(adapterId, toolName)) {
        if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: canonicalAdapter, tool: canonicalTool, status: 'disabled_by_mode', durationMs: Date.now() - started });
        return done({ isError: true, content: [{ type: 'text', text: 'Disabled by Marina mode "' + activeModes.join(', ') + '": ' + fullName }] });
      }
      if (this._isToolToggleDisabled(canonicalName, fullName, found.rt)) {
        if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: canonicalAdapter, tool: canonicalTool, status: 'disabled_by_config', durationMs: Date.now() - started });
        return done({ isError: true, content: [{ type: 'text', text: 'Tool disabled in Marina configuration: ' + fullName }] });
      }
      let pol = policy.evaluate(this.config.policy, adapterId, toolName, args);
      if (!pol.matchedRule && (canonicalAdapter !== adapterId || canonicalTool !== toolName)) {
        const polCanonical = policy.evaluate(this.config.policy, canonicalAdapter, canonicalTool, args);
        if (polCanonical.matchedRule) pol = polCanonical;
      }
      if (this._modeRequiresConfirm(adapterId, toolName)) pol.requireConfirm = true;
      if (!pol.requireConfirm && this._requiresConditionalConfirm(adapterId, toolName, args)) pol.requireConfirm = true;
      if (!pol.allowed) {
        if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: canonicalAdapter, tool: canonicalTool, status: 'denied_by_policy', durationMs: Date.now() - started, args: audit.redact(args) });
        return done({ isError: true, content: [{ type: 'text', text: 'Denied by Marina policy: ' + adapterId + SEP + toolName }] });
      }
      const cleanArgs = { ...(args || {}) };
      if (pol.requireConfirm) {
        if (cleanArgs.__confirm !== true) {
          if (this.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: canonicalAdapter, tool: canonicalTool, status: 'confirm_required', durationMs: Date.now() - started, args: audit.redact(args) });
          return done({ isError: true, content: [{ type: 'text', text: 'Confirmation required by Marina policy for ' + adapterId + SEP + toolName + '. Re-send with "__confirm": true.' }] });
        }
      }
      delete cleanArgs.__confirm;
      let result;
      try {
        if (found.rt.kind === 'own') {
          const def = found.rt.own.tools.find((t) => t.name === toolName);
          if (pol.timeoutExplicit) {
            // Honor an explicit per-tool policy timeout for own tools too (external tools
            // always receive pol.timeoutMs). Without an explicit rule the adapter's own
            // internal timeouts govern, so long-running own operations are not capped at
            // the generic 60s default. The handler keeps running in the background after
            // a timeout; its late rejection is swallowed to avoid an unhandled rejection.
            const handlerPromise = (async () => def.handler(cleanArgs))();
            handlerPromise.catch(() => { /* late failure after policy timeout */ });
            let timer = null;
            try {
              result = await Promise.race([
                handlerPromise,
                new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Tool timed out after ' + pol.timeoutMs + 'ms (Marina policy timeoutMs): ' + fullName)), pol.timeoutMs); }),
              ]);
            } finally { if (timer) clearTimeout(timer); }
          } else {
            result = await def.handler(cleanArgs);
          }
        } else {
          result = await found.rt.client.callTool(toolName, cleanArgs, pol.timeoutMs);
        }
        result = truncateResult(result, pol.maxOutputChars);
      } catch (e) {
        result = { isError: true, content: [{ type: 'text', text: 'Tool error: ' + (e && e.message ? e.message : String(e)) }] };
      }
      const _inChars = JSON.stringify(args || {}).length;
      const _outChars = estimateResultChars(result);
      this._recordTokenCall(canonicalAdapter, canonicalTool, _inChars, _outChars);
      if (this.auditEnabled) {
        const size = JSON.stringify(result || {}).length;
        const errText = result && result.isError && Array.isArray(result.content) && result.content[0] ? String(result.content[0].text || '') : '';
        audit.record({
          ts: new Date().toISOString(), adapter: canonicalAdapter, tool: canonicalTool,
          status: result && result.isError ? 'error' : 'ok',
          durationMs: Date.now() - started, resultBytes: size,
          inputChars: _inChars, outputChars: _outChars,
          args: audit.redact(args),
          ...(errText ? { error: audit.redact(errText) } : {}),
        });
      }
      return done(result);
    } catch (e) {
      if (exec) {
        try { executions.finish(exec.id, { isError: true, content: [{ type: 'text', text: e && e.message ? e.message : String(e) }] }); } catch (_) { /* ignore */ }
      }
      throw e;
    }
  }

  getExecutionInfo() { return this._executions.snapshot(); }
  getLiveToolUsage() { return this._executions.usage(); }

  _recordTokenCall(adapterId, toolName, inChars, outChars) {
    const key = String(adapterId || '') + '_' + String(toolName || '');
    const inTok = Math.ceil(Math.max(0, Number(inChars) || 0) / 4);
    const outTok = Math.ceil(Math.max(0, Number(outChars) || 0) / 4);
    const cur = this._tokenStats.get(key) || { tool: key, adapter: String(adapterId || ''), name: String(toolName || ''), calls: 0, inputTokens: 0, outputTokens: 0 };
    cur.calls += 1; cur.inputTokens += inTok; cur.outputTokens += outTok;
    this._tokenStats.set(key, cur);
  }

  _auditFingerprint() {
    try {
      const dir = audit.auditDir();
      const files = fs.readdirSync(dir).filter((f) => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
      const parts = [];
      for (const f of files) {
        try { const st = fs.statSync(path.join(dir, f)); parts.push(f + ':' + st.size + ':' + Math.round(st.mtimeMs)); }
        catch (_) { parts.push(f + ':missing'); }
      }
      return parts.join('|');
    } catch (_) { return null; }
  }

  /** Token/tool statistics for the dashboard Advanced Stats view (CHAR_COUNT ≈ chars / 4). */
  getTokenStats() {
    if (this.auditEnabled) {
      const since = this._tokenStatsClearedAt;
      const fingerprint = this._auditFingerprint();
      const now = Date.now();
      if (fingerprint && this._tokenStatsCache
        && this._tokenStatsCache.fingerprint === fingerprint
        && this._tokenStatsCache.since === since
        && now - this._tokenStatsCache.at < 30000) {
        return this._tokenStatsCache.result;
      }
      let entries = [];
      try { entries = audit.allEntries(); } catch (_) { entries = []; }
      if (since) entries = entries.filter((e) => String(e.ts || '') > since);
      const result = { ...aggregateTokenEntries(entries, { source: 'audit', since }), startedAt: this._tokenStatsStartedAt };
      if (fingerprint) this._tokenStatsCache = { fingerprint, since, at: now, result };
      return result;
    }
    return { ...aggregateTokenMap(this._tokenStats, { source: 'live', since: this._tokenStatsClearedAt }), startedAt: this._tokenStatsStartedAt };
  }

  /** Clear session token statistics (audit evidence is kept; cleared timestamp gates aggregation). */
  clearTokenStats() {
    this._tokenStatsCache = null;
    this._tokenStats.clear();
    this._tokenStatsClearedAt = new Date().toISOString();
    this._tokenStatsStartedAt = this._tokenStatsClearedAt;
    return this.getTokenStats();
  }

  /** Reset displayed tool-usage counters/recent executions (audit files are kept; a cutoff gates persisted usage). */
  resetToolUsage() {
    const resetAt = audit.resetToolUsage();
    try { if (this._executions && typeof this._executions.resetUsage === 'function') this._executions.resetUsage(); } catch (_) { /* ignore */ }
    this._tokenStatsCache = null;
    return { resetAt, usage: this.auditEnabled ? audit.toolUsage() : this.getLiveToolUsage() };
  }

  /** In-process project switch used by the workspace activate_project tool. */
  async activateProject(target) {
    const projects = require('./projects');
    const hit = projects.find(String(target || '').trim());
    if (!hit) throw new Error('unknown project: ' + target + ' (register it with "marina project add <path>")');
    const newDir = path.resolve(hit.path);
    const cfgFile = path.join(newDir, 'marina.config.json');
    let cfg; let cfgPath = null;
    if (fs.existsSync(cfgFile)) { cfg = loadConfig({ config: cfgFile, projectDir: newDir }).config; cfgPath = cfgFile; }
    else {
      const gp = globalConfigPath();
      if (fs.existsSync(gp)) { cfg = loadConfig({ config: gp, projectDir: newDir }).config; cfgPath = gp; }
      else cfg = defaultConfig(newDir);
    }
    cfg.projectDir = newDir;
    if (this._initPromise) { try { await this._initPromise; } catch (_) { /* ignore */ } }
    try { this.stop(); } catch (_) { /* ignore */ }
    this._initPromise = null;
    this.config = cfg;
    this.projectDir = newDir;
    this.configPath = cfgPath;
    this.secrets = loadSecrets(cfg);
    this.auditEnabled = !(cfg.audit && cfg.audit.enabled === false);
    this._legacyPromptEnabledSnapshot = null;
    this._legacySnapshotAdapters = null;
    this._tokenStatsCache = null;
    this._tokenStats = new Map();
    this._tokenStatsStartedAt = new Date().toISOString();
    this._tokenStatsClearedAt = this._tokenStatsStartedAt;
    this._executions = createExecutionTracker();
    this._lastDetectedLanguages = [];
    this._lastDetectedLanguageCounts = {};
    this.state = new Map();
    this.manifests = loadAllManifests(this.adaptersDir, this.marinaHome);
    this._registerConfiguredManifests();
    this._stopping = false;
    await this.init();
    try { projects.add(newDir); } catch (_) { /* best effort */ }
    return {
      ok: true, active: newDir, project: hit, mode: this.getMode(), activeModes: this.getActiveModes(), context: this.getContext(),
      adapters: this.status(), tools: this.listTools().length, currentConfig: this.currentConfigInfo(pkg.version),
    };
  }

  stop() {
    this._stopping = true;
    for (const rt of this.state.values()) this._stopRuntime(rt);
  }
}

module.exports = { Marina, SEP, truncateResult, aggregateTokenEntries, aggregateTokenMap, sanitizeResourceText, sanitizeToolDescription, RESOURCE_DESC_MAX, TOOL_DESC_MAX };
