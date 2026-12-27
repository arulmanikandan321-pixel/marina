'use strict';
const os = require('node:os');
const path = require('node:path');
const pkg = require('../package.json');
const audit = require('./audit');
const memory = require('./own/memory');
const projects = require('./projects');

function safe(fn, fallback) {
  try { return fn(); } catch (_) { return fallback; }
}

/** Detailed diagnostics for the dashboard "Advanced Stats" view. */
function buildAdvancedStats(marina, opts = {}) {
  const adapters = safe(() => marina.status(), []);
  const allTools = safe(() => (typeof marina.listAllTools === 'function' ? marina.listAllTools() : marina.listTools()), []);
  const enabledTools = allTools.filter((t) => t.enabled !== false);
  const disabledByConfig = allTools.filter((t) => t.toggleDisabled);
  const disabledByMode = allTools.filter((t) => t.disabledByMode);
  const byAdapter = {};
  for (const t of allTools) {
    const id = t.adapter || String(t.name || '').split('__')[0];
    if (!byAdapter[id]) byAdapter[id] = { total: 0, enabled: 0, disabled: 0 };
    byAdapter[id].total += 1;
    if (t.enabled === false) byAdapter[id].disabled += 1; else byAdapter[id].enabled += 1;
  }
  const byStatus = {};
  for (const a of adapters) byStatus[a.status] = (byStatus[a.status] || 0) + 1;
  const notes = safe(() => memory.listNoteSummaries(), []);
  const recentEntries = safe(() => audit.tail(1000).length, 0);
  const modeInfo = safe(() => marina.getModeInfo(), { active: null, modes: [] });
  const mem = process.memoryUsage();
  const startedAt = opts.startedAt || null;
  const uptimeSec = startedAt ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000)) : 0;
  const calls = Number(opts.calls) || 0;
  const errors = Number(opts.errors) || 0;
  const projectDir = path.resolve(marina.projectDir || '');
  const policy = marina.config.policy || {};
  const secretFiles = (marina.config.secrets && Array.isArray(marina.config.secrets.files)) ? marina.config.secrets.files : [];

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    version: pkg.version,
    server: {
      host: opts.host || null,
      port: opts.port != null ? opts.port : null,
      startedAt: startedAt ? new Date(startedAt).toISOString() : null,
      uptimeSec,
      calls,
      errors,
      successRate: calls > 0 ? Math.round(((calls - errors) / calls) * 1000) / 10 : 100,
    },
    process: {
      node: process.version,
      pid: process.pid,
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      uptimeSec: Math.floor(process.uptime()),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external,
    },
    project: {
      active: path.basename(projectDir) || projectDir,
      path: projectDir,
      configPath: marina.configPath || null,
      globalConfigPath: opts.globalConfigPath || null,
      registeredProjects: safe(() => projects.list().length, 0),
    },
    adapters: {
      total: adapters.length,
      ready: byStatus.ready || 0,
      disabled: byStatus.disabled || 0,
      error: byStatus.error || 0,
      starting: byStatus.starting || 0,
      quarantined: byStatus.quarantined || 0,
      restarting: byStatus.restarting || 0,
      byStatus,
      list: adapters,
    },
    tools: {
      total: allTools.length,
      enabled: enabledTools.length,
      disabledByConfig: disabledByConfig.length,
      disabledByMode: disabledByMode.length,
      byAdapter,
    },
    modes: {
      active: marina.getMode ? marina.getMode() : (modeInfo.active || null),
      activeModes: (marina.getActiveModes ? marina.getActiveModes() : (modeInfo.activeModes || (modeInfo.active ? [modeInfo.active] : []))),
      available: Array.isArray(modeInfo.modes) ? modeInfo.modes.length : 0,
    },
    context: marina.getContext ? marina.getContext() : null,
    languageServers: marina.getLanguageServers ? marina.getLanguageServers() : [],
    languageServersAuto: !marina.config || marina.config.languageServersAuto !== false,
    languageServersDetected: (marina._lastDetectedLanguages || []),
    fileEncoding: marina.getFileEncoding ? marina.getFileEncoding() : 'utf-8',
    memory: { notes: notes.length, storePath: memory.storePath() },
    resources: safe(() => marina.listResources().length, 0),
    prompts: safe(() => marina.listPrompts().length, 0),
    audit: { recentEntries },
    policy: { default: policy.default || 'allow', perToolRules: Object.keys(policy.perTool || {}).length },
    secrets: { files: secretFiles.length },
  };
}

module.exports = { buildAdvancedStats };
