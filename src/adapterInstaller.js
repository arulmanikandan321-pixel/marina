'use strict';
/**
 * Adapter dependency installer.
 *
 * Installs Marina's external MCP server packages from their public registries into
 * $MARINA_HOME/adapters (never into Marina's source/package or Docker image):
 *   - npm adapters  -> $MARINA_HOME/adapters/node/node_modules (launched directly by node)
 *   - PyPI adapters -> $MARINA_HOME/adapters/uv-tools + uv-bin (isolated uv tool env)
 * Own adapters are built in; remote hosted adapters need no package.
 * GPL adapters (serena) are skipped by default and only installed when the user explicitly
 * passes --include-gpl (the package is fetched from its upstream registry, never bundled).
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { getHome, loadManifests } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const {
  adapterDirs, installedNodeBin, installedUvBin, manifestUvBinName,
} = require('./adapterPaths');

function parseList(value) {
  if (value == null || value === true || value === '') return new Set();
  const arr = Array.isArray(value) ? value : String(value).split(',');
  return new Set(arr.map((s) => String(s).trim().toLowerCase()).filter(Boolean));
}

function classifyAdapters(manifests, opts = {}) {
  const includeGpl = !!opts.includeGpl;
  const values = manifests instanceof Map ? [...manifests.values()] : Object.values(manifests || {});
  const out = [];
  for (const m of values) {
    if (!m || !m.id) continue;
    const source = m.source || {};
    const entry = {
      id: m.id,
      name: m.name || m.id,
      type: m.type || 'unknown',
      pkg: source.pkg || null,
      version: source.version || null,
      license: source.license || null,
      distribution: m.distribution || null,
      action: 'skip',
      reason: '',
      binName: null,
      manifest: m,
    };
    if (m.type === 'own') {
      entry.action = 'builtin';
      entry.reason = 'own adapter (built into Marina)';
    } else if (m.type === 'remote-http') {
      entry.action = 'remote';
      entry.reason = 'remote endpoint (no local package to install)';
    } else if (/GPL/i.test(String(entry.license || '')) || m.distribution === 'upstream-gpl-DO-NOT-BUNDLE') {
      if (includeGpl) {
        entry.action = m.type === 'external-pypi' ? 'pypi' : 'npm';
        entry.reason = 'explicit --include-gpl opt-in (installed from upstream; never bundled)';
      } else {
        entry.action = 'skipped-gpl';
        entry.reason = 'GPL-3.0-or-later — skipped by default; install separately (e.g. uv tool install serena-agent) or pass --include-gpl explicitly';
      }
    } else if (m.type === 'external-npm') {
      entry.action = 'npm';
      entry.reason = 'install from npm registry into $MARINA_HOME/adapters/node';
    } else if (m.type === 'external-pypi') {
      entry.action = 'pypi';
      entry.reason = 'install from PyPI into isolated $MARINA_HOME/adapters/uv-tools';
      entry.binName = manifestUvBinName(m);
    } else {
      entry.action = 'unknown';
      entry.reason = 'unsupported adapter type: ' + m.type;
    }
    if (entry.action === 'pypi' && !entry.binName) entry.binName = manifestUvBinName(m);
    out.push(entry);
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

function checkInstalled(entry, home) {
  if (entry.action === 'npm') {
    if (!entry.pkg) return { installed: false };
    const hit = installedNodeBin(home, entry.pkg);
    if (!hit) return { installed: false };
    if (entry.version && entry.version !== 'latest' && hit.version && hit.version !== entry.version) return { installed: false, reason: 'version mismatch (' + hit.version + ' != ' + entry.version + ')' };
    return { installed: true, path: hit.binPath, version: hit.version || entry.version };
  }
  if (entry.action === 'pypi') {
    const exe = installedUvBin(home, entry.binName || entry.pkg);
    if (!exe) return { installed: false };
    return { installed: true, path: exe, version: entry.version };
  }
  return { installed: false };
}

function buildSteps(entry, home, opts = {}) {
  const dirs = adapterDirs(home);
  const versionedPkg = entry.pkg + (entry.version ? '@' + entry.version : '');
  if (entry.action === 'npm') {
    return [{
      tool: 'npm',
      command: process.platform === 'win32' ? 'npm.cmd' : 'npm',
      args: [
        'install', '--prefix', dirs.nodePrefix, '--no-audit', '--no-fund', '--loglevel=error',
        ...(opts.force ? ['--force'] : []), versionedPkg,
      ],
      env: null,
    }];
  }
  if (entry.action === 'pypi') {
    const spec = entry.pkg + (entry.version ? '==' + entry.version : '');
    const env = { ...process.env, UV_TOOL_DIR: dirs.uvToolDir, UV_TOOL_BIN_DIR: dirs.uvBinDir };
    return [{
      tool: 'uv',
      command: 'uv',
      args: ['tool', 'install', ...(opts.force ? ['--force'] : []), '--from', spec, entry.pkg],
      env,
    }];
  }
  return [];
}

function formatStep(step) {
  const envBits = [];
  if (step.env && step.env.UV_TOOL_DIR) envBits.push('UV_TOOL_DIR=' + step.env.UV_TOOL_DIR);
  if (step.env && step.env.UV_TOOL_BIN_DIR) envBits.push('UV_TOOL_BIN_DIR=' + step.env.UV_TOOL_BIN_DIR);
  return (envBits.length ? envBits.join(' ') + ' ' : '') + [step.command, ...(step.args || [])].join(' ');
}

function findNpmCli() {
  const candidates = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const c of candidates) { try { if (fs.existsSync(c)) return c; } catch (_) { /* ignore */ } }
  return null;
}

/** Args safe to hand to a Windows shell:true fallback, or null when any arg carries shell-special characters. Space-containing args (e.g. a --prefix under "C:\Users\John Smith") are quoted. */
function shellFallbackArgs(args) {
  const list = args || [];
  if (list.some((x) => /[&|<>^%!()"'\r\n\0;,\t]/.test(String(x)))) return null;
  return list.map((x) => (/[ \t]/.test(String(x)) ? '"' + String(x) + '"' : String(x)));
}

function defaultRunner(step, opts = {}) {
  const env = step.env || process.env;
  const timeout = Number(opts.timeoutMs) || 600000;
  // The Windows shell fallbacks below (npm.cmd / uv via shell:true) join argv into a
  // command line, so refuse shell-special characters in arguments there — the same
  // guard used by the own shell runner (src/own/extra.js). The primary paths (node
  // running npm-cli.js directly, or uv.exe) never use a shell.
  const shellArgs = shellFallbackArgs(step.args);
  const shellUnsafe = shellArgs === null;
  let res;
  try {
    if (step.tool === 'npm' && process.platform === 'win32') {
      const npmCli = findNpmCli();
      if (npmCli) res = spawnSync(process.execPath, [npmCli, ...step.args], { encoding: 'utf8', env, timeout, windowsHide: true });
      else if (shellUnsafe) return { ok: false, status: null, signal: null, error: 'refusing to run npm.cmd via shell with shell-special argument characters', stdout: '', stderr: '' };
      else res = spawnSync('npm.cmd', shellArgs, { encoding: 'utf8', env, timeout, windowsHide: true, shell: true });
    } else if (step.tool === 'uv' && process.platform === 'win32') {
      res = spawnSync('uv.exe', step.args, { encoding: 'utf8', env, timeout, windowsHide: true });
      if (res.error && res.error.code === 'ENOENT') {
        if (shellUnsafe) return { ok: false, status: null, signal: null, error: 'refusing to run uv via shell with shell-special argument characters', stdout: '', stderr: '' };
        res = spawnSync('uv', shellArgs, { encoding: 'utf8', env, timeout, windowsHide: true, shell: true });
      }
    } else {
      res = spawnSync(step.command, step.args, { encoding: 'utf8', env, timeout, windowsHide: true });
    }
  } catch (e) {
    return { ok: false, status: null, signal: null, error: e.message, stdout: '', stderr: '' };
  }
  return {
    ok: !res.error && res.status === 0,
    status: res.status,
    signal: res.signal || null,
    error: res.error ? res.error.message : null,
    stdout: String(res.stdout || '').slice(-4000),
    stderr: String(res.stderr || '').slice(-4000),
  };
}

function readState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (_) { return {}; }
}
function writeState(file, obj) {
  writeFileAtomicSync(file, JSON.stringify(obj, null, 2) + '\n', { encoding: 'utf8' });
}

function installAdapters(opts = {}) {
  const home = opts.home || getHome();
  const manifests = opts.manifests || loadManifests(opts.manifestsDir || path.join(__dirname, '..', 'adapters'));
  const dirs = adapterDirs(home);
  const runner = opts.runner || defaultRunner;
  const dryRun = !!opts.dryRun;
  const force = !!opts.force;
  const includeGpl = !!opts.includeGpl;
  const only = parseList(opts.only);
  const skip = parseList(opts.skip);
  let plan = classifyAdapters(manifests, { includeGpl });
  if (only.size) {
    const known = new Set(plan.map((p) => p.id.toLowerCase()));
    const unknown = [...only].filter((id) => !known.has(id));
    if (unknown.length) throw new Error('unknown adapter id(s): ' + unknown.join(', ') + ' (available: ' + [...known].sort().join(', ') + ')');
    plan = plan.filter((p) => only.has(p.id.toLowerCase()));
  }
  if (skip.size) plan = plan.filter((p) => !skip.has(p.id.toLowerCase()));

  const state = readState(dirs.stateFile);
  const results = [];
  for (const entry of plan) {
    const result = {
      id: entry.id, name: entry.name, action: entry.action, pkg: entry.pkg, version: entry.version,
      license: entry.license, distribution: entry.distribution, status: '', detail: '', steps: [],
    };
    if (entry.action === 'builtin' || entry.action === 'remote' || entry.action === 'skipped-gpl' || entry.action === 'unknown') {
      result.status = entry.action === 'skipped-gpl' ? 'skipped-gpl' : (entry.action === 'unknown' ? 'unknown' : entry.action);
      result.detail = entry.reason;
      results.push(result);
      continue;
    }
    const pre = checkInstalled(entry, home);
    if (pre.installed && !force) {
      result.status = 'already-installed';
      result.detail = pre.path + (pre.version ? ' (v' + pre.version + ')' : '');
      results.push(result);
      continue;
    }
    const steps = buildSteps(entry, home, { force });
    result.steps = steps.map((s) => ({ command: s.command, args: s.args }));
    if (dryRun) {
      result.status = 'planned';
      result.detail = steps.map(formatStep).join(' && ');
      results.push(result);
      continue;
    }
    try {
      fs.mkdirSync(dirs.nodePrefix, { recursive: true });
      fs.mkdirSync(dirs.uvToolDir, { recursive: true });
      fs.mkdirSync(dirs.uvBinDir, { recursive: true });
    } catch (e) {
      result.status = 'failed';
      result.detail = 'could not create adapter directories: ' + e.message;
      results.push(result);
      continue;
    }
    let failed = null;
    for (const step of steps) {
      const run = runner(step, { home, entry, paths: dirs, timeoutMs: opts.timeoutMs });
      if (!run || !run.ok) {
        failed = run || { error: 'runner returned no result' };
        break;
      }
    }
    if (failed) {
      result.status = 'failed';
      const errText = failed.error || failed.stderr || failed.stdout || ('exit ' + failed.status);
      result.detail = String(errText).trim().slice(-1000);
      state[entry.id] = {
        version: entry.version, method: entry.action, ok: false,
        error: result.detail, attemptedAt: new Date().toISOString(),
      };
      results.push(result);
      continue;
    }
    const post = checkInstalled(entry, home);
    result.status = post.installed ? 'installed' : 'installed-unverified';
    result.detail = post.path || 'package manager reported success; executable not found at expected path';
    state[entry.id] = {
      version: entry.version, method: entry.action, ok: true,
      path: post.path || null, installedAt: new Date().toISOString(),
    };
    results.push(result);
  }
  if (!dryRun) {
    try { writeState(dirs.stateFile, state); } catch (_) { /* state file is best-effort */ }
  }
  const summary = {};
  for (const r of results) summary[r.status] = (summary[r.status] || 0) + 1;
  const failed = results.filter((r) => r.status === 'failed' || r.status === 'unknown');
  return {
    ok: failed.length === 0,
    dryRun, home, includeGpl,
    paths: dirs,
    results,
    summary,
  };
}

module.exports = {
  classifyAdapters, checkInstalled, buildSteps, formatStep, defaultRunner, shellFallbackArgs,
  installAdapters, parseList,
};
