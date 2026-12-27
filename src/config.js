'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { MODES, DEFAULT_MODE, DEFAULT_CONTEXT, getContexts } = require('./presets');

// Resolved at call time so MARINA_HOME can redirect audit/state (tests, portable installs).
function getHome() {
  return process.env.MARINA_HOME ? path.resolve(process.env.MARINA_HOME) : path.join(os.homedir(), '.marina');
}
const HOME = getHome();
const DEFAULT_LANGUAGE_SERVERS = ['dart', 'typescript', 'json', 'yaml', 'markdown', 'html', 'bash', 'python'];
const DEFAULT_FILE_ENCODING = 'utf-8';

function defaultConfig(projectDir) {
  return {
    version: 1,
    projectDir: projectDir || process.cwd(),
    dashboard: { host: '127.0.0.1', port: 4310 },
    adapters: {
      filesystem: { enabled: true, roots: [projectDir || process.cwd()] },
      'http-client': { enabled: true, allowedDomains: [] },
      'git-own': { enabled: true },
      memory: { enabled: true },
      semantic: { enabled: true, roots: [projectDir || process.cwd()] },
      'bug-hunter': { enabled: true, roots: [projectDir || process.cwd()] },
      'code-review': { enabled: true },
      skills: { enabled: true },
      'code-tools': { enabled: true, roots: [projectDir || process.cwd()] },
      'context-stats': { enabled: true, roots: [projectDir || process.cwd()] },
      'file-tools': { enabled: true, roots: [projectDir || process.cwd()] },
      'dev-tools': { enabled: true },
      powershell: { enabled: true },
      flutter: { enabled: true },
      'db-query': { enabled: true },
      'docker-own': { enabled: true },
      'fast-anything': { enabled: true, cwd: projectDir || process.cwd() },
      workspace: { enabled: true },
      marina: { enabled: true, roots: [projectDir || process.cwd()], cwd: projectDir || process.cwd() },
      'code-memory': { enabled: true, roots: [projectDir || process.cwd()] },
      web: { enabled: true, allowedDomains: [] },
      'deps-audit': { enabled: true, cwd: projectDir || process.cwd() },
      'browser-own': { enabled: true },
      'sqlite-own': { enabled: true },
      'redis-own': { enabled: true },
      workflow: { enabled: true },
      'spec-kit': { enabled: true, dir: '.specify' },
      'figma-own': { enabled: true },
      'stripe-own': { enabled: true },
      'sentry-own': { enabled: true },
      'posthog-own': { enabled: true },
      'k8s-own': { enabled: true, cwd: projectDir || process.cwd() },
      github: { enabled: true },
      lsp: { enabled: true },
    },
    policy: { default: 'allow', perTool: {} },
    audit: { enabled: true, maxPreviewChars: 300 },
    tools: { disabled: [] },
    mode: DEFAULT_MODE,
    context: DEFAULT_CONTEXT,
    languageServers: [...DEFAULT_LANGUAGE_SERVERS],
    languageServersAuto: true,
    languageServersExcluded: [],
    fileEncoding: DEFAULT_FILE_ENCODING,
    catalog: { remoteUrl: '', allowRemote: false, remoteCacheTtlMs: 600000, remoteSha256: '', requireRemoteSignature: false, sources: [], packRemoteUrl: '', packRemoteSha256: '', packRequireRemoteSignature: false },
  };
}

const UNSAFE_CONFIG_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
function findUnsafeConfigKeys(value, prefix = '', out = [], seen = new Set(), depth = 0) {
  if (!value || typeof value !== 'object' || depth > 40 || seen.has(value)) return out;
  seen.add(value);
  for (const k of Object.keys(value)) {
    const p = prefix ? prefix + '.' + k : k;
    if (UNSAFE_CONFIG_KEYS.has(k)) { if (out.length < 20) out.push(p); continue; }
    if (value[k] && typeof value[k] === 'object') findUnsafeConfigKeys(value[k], p, out, seen, depth + 1);
  }
  return out;
}

function validateConfig(cfg) {
  const errors = [];
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return { ok: false, errors: ['config must be a JSON object'] };
  for (const p of findUnsafeConfigKeys(cfg)) errors.push('config must not contain unsafe key "' + p + '" (__proto__/constructor/prototype are not allowed)');
  if (cfg.version != null && cfg.version !== 1) errors.push('version must be 1');
  if (cfg.projectDir != null && typeof cfg.projectDir !== 'string') errors.push('projectDir must be a string');
  const dash = cfg.dashboard;
  if (dash != null) {
    if (typeof dash !== 'object' || Array.isArray(dash)) errors.push('dashboard must be an object');
    else {
      if (dash.port != null && (!Number.isInteger(dash.port) || dash.port < 0 || dash.port > 65535)) errors.push('dashboard.port must be an integer 0..65535');
      if (dash.host != null && typeof dash.host !== 'string') errors.push('dashboard.host must be a string');
      if (dash.token != null && typeof dash.token !== 'string') errors.push('dashboard.token must be a string');
    }
  }
  if (cfg.adapters != null) {
    if (typeof cfg.adapters !== 'object' || Array.isArray(cfg.adapters)) errors.push('adapters must be an object');
    else {
      for (const [id, a] of Object.entries(cfg.adapters)) {
        if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) errors.push('adapter id "' + id + '" must be lowercase letters/digits/dashes');
        if (!a || typeof a !== 'object' || Array.isArray(a)) { errors.push('adapters.' + id + ' must be an object'); continue; }
        if (a.enabled != null && typeof a.enabled !== 'boolean') errors.push('adapters.' + id + '.enabled must be boolean');
        if (a.roots != null && (!Array.isArray(a.roots) || a.roots.some((r) => typeof r !== 'string'))) errors.push('adapters.' + id + '.roots must be an array of strings');
        if (a.allowedDomains != null && (!Array.isArray(a.allowedDomains) || a.allowedDomains.some((d) => typeof d !== 'string'))) errors.push('adapters.' + id + '.allowedDomains must be an array of strings');
        if (a.args != null && (!Array.isArray(a.args) || a.args.some((x) => typeof x !== 'string'))) errors.push('adapters.' + id + '.args must be an array of strings');
        if (a.url != null && typeof a.url !== 'string') errors.push('adapters.' + id + '.url must be a string');
        if (a.command != null && typeof a.command !== 'string') errors.push('adapters.' + id + '.command must be a string');
        if (a.cwd != null && typeof a.cwd !== 'string') errors.push('adapters.' + id + '.cwd must be a string');
        if (a.allowWrite != null && typeof a.allowWrite !== 'boolean') errors.push('adapters.' + id + '.allowWrite must be boolean');
        if (a.database != null && typeof a.database !== 'string') errors.push('adapters.' + id + '.database must be a string');
        if (a.headers != null && (typeof a.headers !== 'object' || Array.isArray(a.headers) || Object.values(a.headers).some((v) => typeof v !== 'string'))) errors.push('adapters.' + id + '.headers must be an object of strings');
        if (a.envNames != null && (!Array.isArray(a.envNames) || a.envNames.some((n) => typeof n !== 'string'))) errors.push('adapters.' + id + '.envNames must be an array of strings');
        if (a.envVars != null && (typeof a.envVars !== 'object' || Array.isArray(a.envVars) || Object.values(a.envVars).some((v) => typeof v !== 'string'))) errors.push('adapters.' + id + '.envVars must be an object of string values');
      }
    }
  }
  if (cfg.policy != null) {
    if (typeof cfg.policy !== 'object' || Array.isArray(cfg.policy)) errors.push('policy must be an object');
    else {
      if (cfg.policy.default != null && !['allow', 'deny'].includes(String(cfg.policy.default))) errors.push('policy.default must be "allow" or "deny"');
      if (cfg.policy.perTool != null) {
        if (typeof cfg.policy.perTool !== 'object' || Array.isArray(cfg.policy.perTool)) errors.push('policy.perTool must be an object');
        else {
          for (const [k, rule] of Object.entries(cfg.policy.perTool)) {
            if (!rule || typeof rule !== 'object' || Array.isArray(rule)) { errors.push('policy.perTool.' + k + ' must be an object'); continue; }
            for (const rk of ['allow', 'requireConfirm']) if (rule[rk] != null && typeof rule[rk] !== 'boolean') errors.push('policy.perTool.' + k + '.' + rk + ' must be boolean');
            for (const rk of ['deny', 'argsDeny']) if (rule[rk] != null && (!Array.isArray(rule[rk]) || rule[rk].some((x) => typeof x !== 'string'))) errors.push('policy.perTool.' + k + '.' + rk + ' must be an array of strings');
            if (rule.timeoutMs != null && (!Number.isFinite(Number(rule.timeoutMs)) || Number(rule.timeoutMs) < 100)) errors.push('policy.perTool.' + k + '.timeoutMs must be a number >= 100');
            if (rule.maxOutputChars != null && (!Number.isFinite(Number(rule.maxOutputChars)) || Number(rule.maxOutputChars) < 100)) errors.push('policy.perTool.' + k + '.maxOutputChars must be a number >= 100');
          }
        }
      }
    }
  }
  if (cfg.audit != null) {
    if (typeof cfg.audit !== 'object' || Array.isArray(cfg.audit)) errors.push('audit must be an object');
    else if (cfg.audit.enabled != null && typeof cfg.audit.enabled !== 'boolean') errors.push('audit.enabled must be boolean');
  }
  if (cfg.tools != null) {
    if (typeof cfg.tools !== 'object' || Array.isArray(cfg.tools)) errors.push('tools must be an object');
    else if (cfg.tools.disabled != null && (!Array.isArray(cfg.tools.disabled) || cfg.tools.disabled.some((t) => typeof t !== 'string'))) errors.push('tools.disabled must be an array of tool names');
  }
  if (cfg.prompts != null) {
    if (typeof cfg.prompts !== 'object' || Array.isArray(cfg.prompts)) errors.push('prompts must be an object');
    else if (cfg.prompts.disabled != null && (!Array.isArray(cfg.prompts.disabled) || cfg.prompts.disabled.some((t) => typeof t !== 'string'))) errors.push('prompts.disabled must be an array of command names');
    else if (cfg.prompts.enabled != null && (!Array.isArray(cfg.prompts.enabled) || cfg.prompts.enabled.some((t) => typeof t !== 'string'))) errors.push('prompts.enabled must be an array of command names');
  }
  if (cfg.mode !== undefined && (typeof cfg.mode !== 'string' || !MODES.some((m) => m.id === cfg.mode))) errors.push('mode must be one of: ' + MODES.map((m) => m.id).join(', '));
  if (cfg.modes !== undefined) {
    if (!Array.isArray(cfg.modes) || cfg.modes.some((m) => typeof m !== 'string' || !MODES.some((x) => x.id === m))) errors.push('modes must be an array of: ' + MODES.map((m) => m.id).join(', '));
  }
  if (cfg.context != null) {
    const knownContexts = getContexts();
    if (typeof cfg.context !== 'string' || !knownContexts.some((c) => c.id === cfg.context)) errors.push('context must be one of: ' + knownContexts.map((c) => c.id).join(', '));
  }
  if (cfg.languageServers != null) {
    if (!Array.isArray(cfg.languageServers) || cfg.languageServers.some((l) => typeof l !== 'string' || !l.trim())) errors.push('languageServers must be an array of non-empty strings');
  }
  if (cfg.languageServersAuto != null && typeof cfg.languageServersAuto !== 'boolean') errors.push('languageServersAuto must be boolean');
  if (cfg.languageServersExcluded != null && (!Array.isArray(cfg.languageServersExcluded) || cfg.languageServersExcluded.some((l) => typeof l !== 'string' || !l.trim()))) errors.push('languageServersExcluded must be an array of non-empty strings');
  if (cfg.fileEncoding != null && (typeof cfg.fileEncoding !== 'string' || !cfg.fileEncoding.trim())) errors.push('fileEncoding must be a non-empty string');
  if (cfg.catalog != null) {
    if (typeof cfg.catalog !== 'object' || Array.isArray(cfg.catalog)) errors.push('catalog must be an object');
    else {
      if (cfg.catalog.remoteUrl != null && typeof cfg.catalog.remoteUrl !== 'string') errors.push('catalog.remoteUrl must be a string');
      if (cfg.catalog.allowRemote != null && typeof cfg.catalog.allowRemote !== 'boolean') errors.push('catalog.allowRemote must be boolean');
      if (cfg.catalog.remoteCacheTtlMs != null && (!Number.isFinite(Number(cfg.catalog.remoteCacheTtlMs)) || Number(cfg.catalog.remoteCacheTtlMs) < 1000)) errors.push('catalog.remoteCacheTtlMs must be a number >= 1000');
      if (cfg.catalog.remoteSha256 != null && String(cfg.catalog.remoteSha256).trim() !== '' && !/^[a-fA-F0-9]{64}$/.test(String(cfg.catalog.remoteSha256).trim())) errors.push('catalog.remoteSha256 must be 64 hex characters');
      if (cfg.catalog.requireRemoteSignature != null && typeof cfg.catalog.requireRemoteSignature !== 'boolean') errors.push('catalog.requireRemoteSignature must be boolean');
      if (cfg.catalog.packRemoteUrl != null && typeof cfg.catalog.packRemoteUrl !== 'string') errors.push('catalog.packRemoteUrl must be a string');
      if (cfg.catalog.packRemoteSha256 != null && String(cfg.catalog.packRemoteSha256).trim() !== '' && !/^[a-fA-F0-9]{64}$/.test(String(cfg.catalog.packRemoteSha256).trim())) errors.push('catalog.packRemoteSha256 must be 64 hex characters');
      if (cfg.catalog.packRequireRemoteSignature != null && typeof cfg.catalog.packRequireRemoteSignature !== 'boolean') errors.push('catalog.packRequireRemoteSignature must be boolean');
      if (cfg.catalog.sources != null) {
        if (!Array.isArray(cfg.catalog.sources)) errors.push('catalog.sources must be an array');
        else {
          for (const [i, src] of cfg.catalog.sources.entries()) {
            if (typeof src === 'string') {
              if (!src.trim()) errors.push('catalog.sources[' + i + '] must be a non-empty URL string');
              continue;
            }
            if (!src || typeof src !== 'object' || Array.isArray(src)) { errors.push('catalog.sources[' + i + '] must be a URL string or object'); continue; }
            if (typeof src.url !== 'string' || !src.url.trim()) errors.push('catalog.sources[' + i + '].url must be a non-empty string');
            if (src.name != null && typeof src.name !== 'string') errors.push('catalog.sources[' + i + '].name must be a string');
            if (src.sha256 != null && String(src.sha256).trim() !== '' && !/^[a-fA-F0-9]{64}$/.test(String(src.sha256).trim())) errors.push('catalog.sources[' + i + '].sha256 must be 64 hex characters');
            if (src.requireSignature != null && typeof src.requireSignature !== 'boolean') errors.push('catalog.sources[' + i + '].requireSignature must be boolean');
          }
        }
      }
    }
  }
  if (cfg.secrets != null) {
    if (typeof cfg.secrets !== 'object' || Array.isArray(cfg.secrets)) errors.push('secrets must be an object');
    else if (cfg.secrets.files != null && (!Array.isArray(cfg.secrets.files) || cfg.secrets.files.some((f) => typeof f !== 'string'))) errors.push('secrets.files must be an array of strings');
  }
  return { ok: errors.length === 0, errors };
}

function expandEnv(str, env = process.env) {
  if (typeof str !== 'string') return str;
  return str.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name) => env[name] != null ? env[name] : '');
}

function deepExpand(value, projectDir, env) {
  if (typeof value === 'string') {
    return expandEnv(value, env)
      .replace(/\$\{PROJECT_DIR\}/g, projectDir || '')
      .replace(/\$\{HOME\}/g, os.homedir());
  }
  if (Array.isArray(value)) return value.map((v) => deepExpand(v, projectDir, env));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) {
      if (UNSAFE_CONFIG_KEYS.has(k)) continue;
      out[k] = deepExpand(value[k], projectDir, env);
    }
    return out;
  }
  return value;
}

function globalConfigPath() {
  return path.join(getHome(), 'marina.config.json');
}

function configPath(opts = {}) {
  if (opts.config != null) {
    if (typeof opts.config !== 'string' || !opts.config.trim()) throw new Error('--config requires a file path');
    return path.resolve(opts.config);
  }
  const cwd = path.join(process.cwd(), 'marina.config.json');
  if (fs.existsSync(cwd)) return cwd;
  const home = globalConfigPath();
  if (fs.existsSync(home)) return home;
  return null;
}

function loadConfig(opts = {}) {
  const p = configPath(opts);
  if (!p) {
    const cfg = defaultConfig(opts.projectDir || process.cwd());
    return { config: cfg, path: null };
  }
  let raw;
  try { raw = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { throw new Error('Invalid JSON in ' + p + ': ' + (e && e.message ? e.message : String(e))); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Invalid marina config ' + p + ': top-level JSON must be an object');
  }
  const unsafeKeys = findUnsafeConfigKeys(raw);
  if (unsafeKeys.length) {
    throw new Error('Invalid marina config ' + p + ': unsafe key "' + unsafeKeys[0] + '" (__proto__/constructor/prototype are not allowed)');
  }
  const cfg = { ...defaultConfig(raw.projectDir || path.dirname(p)), ...raw };
  const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  // Only merge plain objects; keep invalid scalar/array values so validateConfig reports them.
  cfg.dashboard = raw.dashboard == null ? { ...defaultConfig().dashboard }
    : isPlain(raw.dashboard) ? { ...defaultConfig().dashboard, ...raw.dashboard } : raw.dashboard;
  cfg.policy = raw.policy == null ? { ...defaultConfig().policy }
    : isPlain(raw.policy) ? { ...defaultConfig().policy, ...raw.policy } : raw.policy;
  cfg.adapters = { ...(raw.adapters || {}) };
  // Placeholders are expanded against projectDir (not the config folder) for portability.
  const cfgDir = cfg.projectDir || path.dirname(p);
  const expanded = deepExpand(cfg, cfgDir, process.env);
  const v = validateConfig(expanded);
  if (!v.ok) throw new Error('Invalid marina config ' + p + ':\n - ' + v.errors.join('\n - '));
  return { config: expanded, path: p };
}

function loadManifests(adaptersDir) {
  const out = new Map();
  if (!fs.existsSync(adaptersDir)) return out;
  for (const f of fs.readdirSync(adaptersDir)) {
    if (!f.endsWith('.json')) continue;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(adaptersDir, f), 'utf8'));
      if (m && m.id) out.set(m.id, m);
    } catch (_) { /* skip malformed manifest */ }
  }
  return out;
}

module.exports = {
  HOME, getHome, defaultConfig, loadConfig, loadManifests, deepExpand, configPath,
  globalConfigPath, validateConfig, findUnsafeConfigKeys, DEFAULT_LANGUAGE_SERVERS, DEFAULT_FILE_ENCODING,
};
