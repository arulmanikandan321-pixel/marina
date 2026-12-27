#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { loadConfig, defaultConfig, globalConfigPath, getHome } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard, redactConfigForView } = require('../src/dashboard');
const auditLog = require('../src/audit');
const { serveStdio, startMcpHttp } = require('../src/mcpServer');
const { adapterDirs } = require('../src/adapterPaths');
const { openBrowserPopup, logPopup } = require('../src/popup');
const { buildContextExport, applyContextExport } = require('../src/contextExport');
const { writeFileAtomicSync } = require('../src/atomicWrite');
const ecosystem = require('../src/ecosystem');
const { runEcosystemDoctor } = require('../src/ecosystemDoctor');
const catalogRemote = require('../src/catalogRemote');
const bundles = require('../src/bundles');
const packs = require('../src/packs');
const packRemote = require('../src/packRemote');
const { validateManifest, scaffoldAdapterProject } = require('../src/pluginSdk');
const { removeProjectSpecKit } = require('../src/specKitCleanup');

const VERSION = require('../package.json').version;

function usage() {
  console.log(`Marina ${VERSION} — MCP host / aggregator + dashboard (MIT)

Usage:
  marina init [--force] [--enable a,b,c]  Create marina.config.json in the current folder
  marina start [--port N] [--host H]   Start adapters + local dashboard
  marina mcp [--http [--host H] [--port 4312] [--token S]] [--dashboard]   Serve one aggregated MCP endpoint (stdio; or Streamable HTTP POST /mcp — non-loopback --host requires --token/MARINA_MCP_TOKEN unless MARINA_ALLOW_INSECURE_MCP=1; --dashboard / MARINA_AUTO_DASHBOARD=1 opens the dashboard popup for stdio sessions)
  marina list-tools                Print aggregated tool names
  marina search-tools <query> [--adapter A] [--limit N] [--json]   Ranked keyword search over tool names/descriptions (zero-dep)
  marina call <tool> [jsonArgs]    Call one tool once (e.g. marina call filesystem_list_dir '{"path":"."}')
  marina export opencode [--out F] Merge a marina entry into opencode.json (opt-in)
  marina export claude [--out F]   Write a Claude Desktop mcpServers.marina entry (opt-in)
  marina export generic            Print a generic MCP client config snippet
  marina status                    Print adapter status as JSON
  marina doctor                    Check runtime prerequisites + adapter readiness
  marina validate [--config F]     Validate marina.config.json (clear error list, exit 1 if invalid)
  marina config show [--json]      Print the effective config (secrets redacted, same view as the dashboard)
  marina audit tail|export [--limit N] [--status S] [--adapter A] [--tool T] [--q TEXT] [--json]   Read the local audit log (tail = text lines, export = JSONL); audit clear --confirm clears it
  marina lsp status|install [server...]|smoke [--all] [--dry-run] [--live] [--json]   List/install/smoke-check LSP servers in $MARINA_HOME/lsp-servers (opt-in; no global installs)
  marina install-adapters [--dry-run] [--force] [--only a,b] [--skip a,b] [--include-gpl] [--json] [--best-effort] [--quiet]   Install external adapter packages into $MARINA_HOME/adapters
  marina catalog list|search [query] [--type T] [--tier own|verified|community|local] [--json]   Browse built-in + local adapter catalog
  marina catalog sync|remote [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--force] [--allow-remote] [--json]   Sync/list opt-in remote catalog(s) (https only; never auto-loads manifests)
  marina catalog sources [--url URL] [--sources URL,URL]   List configured remote catalog sources (no fetch)
  marina catalog install-remote <id> [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force]   Explicitly install a validated remote manifest into the local catalog
  marina catalog outdated [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--refresh] [--json]   Compare local manifests with the remote catalog cache
  marina catalog upgrade <id> [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--refresh] [--force] [--dry-run] [--json]   Upgrade a local manifest from the remote catalog (newer only unless --force)
  marina catalog sign <manifest.json> --key <private.pem> [--out FILE] [--force] | verify <manifest.json> [--json]   Sign/verify manifest publisher signatures
  marina catalog show <id> | validate [file...] | add <manifest.json> [--force] [--tier community|verified] | remove <id>   Inspect/validate/manage local adapter manifests in $MARINA_HOME/catalog/manifests
  marina ecosystem [summary] [--json]   Summarize ecosystem/catalog health and configured adapter coverage
  marina ecosystem doctor [--config F] [--json]   Run read-only ecosystem health checks (config, catalog, installed packs, trust, remote sync)
  marina ecosystem keygen [--out PREFIX] [--name N] [--force]   Generate Ed25519 publisher key pair (private key stays local)
  marina ecosystem trust <public-key.pem> [--name N] | keys [--json] | untrust <keyId>   Manage trusted publisher keys
  marina catalog sign <manifest.json> --key <private.pem> [--out FILE] [--force] | verify <manifest.json> [--json]   Sign/verify manifest publisher signatures
  marina adapter validate <manifest.json...> | new <id> [--type external-npm|external-pypi|remote-http|own] [--pkg P] [--license MIT] [--out DIR] [--force]   Validate or scaffold a community adapter package
  marina bundle export <file> [--name N] [--sign-key KEY] [--force] | inspect <file> [--json] | sign <file> --key KEY [--out FILE] | verify <file> [--require-signature] [--json] | import <file> [--apply] [--require-signature] [--config F]   Export/inspect/sign/verify/import secret-free portable Marina profile bundles
  marina pack validate <pack.json> | install <pack.json> [--force] [--dry-run] | list [--json] | remove <id>   Validate/install/list/remove skill+prompt resource packs (installed under $MARINA_HOME/packs)
  marina pack build <out.json> --from-dir DIR --id I --name N [--sign-key KEY] [--force] | sign <pack.json> --key KEY [--out FILE]   Build/sign marina.pack/v1 packs
  marina pack sync|remote [--url URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force] [--json]   Sync/list an opt-in remote pack catalog index (never auto-installs)
  marina pack install-remote <id> [--url URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force] [--dry-run]   Fetch, validate and explicitly install a remote pack
  marina pack inspect <id> [--json] | export <id> <out.json> [--force]   Verify an installed pack for drift and export its stored pack.json
  marina pack outdated [--allow-remote] [--refresh] [--json] | upgrade <id> [--allow-remote] [--refresh] [--force] [--dry-run] [--json]   Compare installed packs with the remote catalog and upgrade
  marina project list|add <path> [--name N]|remove <name|path>   Registered projects
  marina mode list|use|add|remove|set   Modes (multi-mode supported): interactive, editing, planning, one-shot, benchmark, query-projects, onboarding, no-onboarding, no-memories
  marina context list|use <name> [--export]   Client contexts (opencode-full, claude-code, codex, vscode, chatgpt, …)
  marina context export <name> [--write|--dry-run] [--out F] [--http] [--port N] [--token T] [--auto-dashboard]   Generate/merge the client's MCP config entry
  (--project <name|path> works on start, mcp, call, list-tools, status, doctor)

New to Marina? Start with these 3 steps:
  1. Open a project folder in a terminal and run: marina start
     Then open the dashboard link it prints (usually http://127.0.0.1:4310/).
     Click "Start here" in the dashboard for plain-language help and a glossary.
  2. Connect your AI assistant (agent):
       OpenCode: marina export opencode
       Claude Desktop: marina export claude
       Other apps: marina export generic
  3. Ask your agent to try a task, for example:
       "Use Marina tools to explain this project. Do not edit files yet."

Safety basics:
  interactive mode asks before risky actions; planning mode is read-only (deny-list based); editing allows changes.
  No admin rights are needed for built-in tools; optional adapters are opt-in.
  Nothing is stored in the cloud: state lives under $MARINA_HOME (default ~/.marina).`);
}

function parseFlags(argv) {
  const flags = {}; const rest = [];
  const boolFlags = new Set(['json','dry-run','force','http','dashboard','open-browser','auto-dashboard','skip-adapters','link','help','stdio','best-effort','allow-insecure-dashboard','apply','valid-only','include-text','allow-remote','no-cache','require-signature','refresh']);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { rest.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const k = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      if (eq >= 0) { flags[k] = a.slice(eq + 1); continue; }
      if (boolFlags.has(k)) { flags[k] = true; continue; }
      if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) { flags[k] = argv[++i]; } else { flags[k] = true; }
    } else rest.push(a);
  }
  return { flags, rest };
}

function parsePortFlag(flags) {
  if (flags.port == null) return undefined;
  if (flags.port === true || typeof flags.port !== 'string' || !/^\d+$/.test(flags.port.trim())) {
    throw new Error('--port must be an integer between 0 and 65535 (0 picks a free port)');
  }
  const n = Number(flags.port);
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new Error('--port must be an integer between 0 and 65535 (0 picks a free port)');
  return n;
}

function requireFlagValue(flags, names) {
  for (const name of names) {
    if (flags[name] === true) throw new Error('--' + name + ' requires a value');
  }
}

function readJsonObjectForMerge(file) {
  if (!fs.existsSync(file)) return { cfg: {} };
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return { error: 'Existing ' + file + ' is not valid JSON: ' + e.message }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: 'Existing ' + file + ' is not a JSON object (refusing to overwrite)' };
  }
  return { cfg: parsed };
}

function cmdValidate(argv) {
  const { flags } = parseFlags(argv);
  try {
    const { path: p } = loadConfig({ config: flags.config, projectDir: process.cwd() });
    console.log('valid' + (p ? ' — ' + p : ' (no config file; defaults apply)'));
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

function stderrLog(s) { process.stderr.write(s + '\n'); }

function openInBrowser(url) {
  try { openBrowserPopup(String(url)); } catch (e) { logPopup('openInBrowser failed: ' + (e && e.message ? e.message : e)); }
}

async function buildMarina(opts) {
  if (opts.config != null && typeof opts.config !== 'string') throw new Error('--config requires a file path');
  if (opts.project === true || (opts.project != null && typeof opts.project !== 'string')) throw new Error('--project requires a value');
  const projects = require('../src/projects');
  let config, cfgPath;
  if (opts.project) {
    const hit = projects.find(opts.project);
    if (!hit) throw new Error('unknown project: ' + opts.project + ' (register it with: marina project add <path>)');
    const dir = path.resolve(hit.path);
    const cf = opts.config ? path.resolve(opts.config) : path.join(dir, 'marina.config.json');
    const gp = globalConfigPath();
    if (fs.existsSync(cf)) { config = loadConfig({ config: cf, projectDir: dir }).config; cfgPath = cf; }
    else if (fs.existsSync(gp)) { config = loadConfig({ config: gp, projectDir: dir }).config; cfgPath = gp; }
    else { config = defaultConfig(dir); cfgPath = null; }
    config.projectDir = dir;
  } else {
    const l = loadConfig(opts); config = l.config; cfgPath = l.path;
  }
  if (opts.requireConfig && !cfgPath) {
    throw new Error('No marina.config.json found. Run "marina init" first (or pass --config <file>).');
  }
  const projectDir = opts.projectDir && !opts.project ? opts.projectDir : (config.projectDir || process.cwd());
  if (!cfgPath) stderrLog('[marina] no config file found — using in-memory defaults for ' + projectDir);
  try { projects.touch(projectDir); } catch (_) { /* registry best-effort */ }
  const marina = new Marina(config, { projectDir, log: stderrLog, configPath: cfgPath });
  await marina.init();
  return { marina, config, cfgPath };
}

function which(cmd) {
  const { spawnSync } = require('node:child_process');
  const probe = process.platform === 'win32' ? 'where' : 'which';
  const r = spawnSync(probe, [cmd], { encoding: 'utf8', windowsHide: true });
  return r.status === 0;
}

function cmdInstallAdapters(argv) {
  const { flags } = parseFlags(argv);
  const { installAdapters } = require('../src/adapterInstaller');
  let res;
  try {
    res = installAdapters({
      dryRun: flags['dry-run'] === true,
      force: flags.force === true,
      includeGpl: flags['include-gpl'] === true,
      only: flags.only,
      skip: flags.skip,
    });
  } catch (e) {
    console.error('[marina] ' + (e && e.message ? e.message : e));
    return 1;
  }
  if (flags.json === true) {
    console.log(JSON.stringify(res, null, 2));
  } else if (flags.quiet !== true) {
    console.log('Marina adapter dependencies → ' + res.paths.base + (res.dryRun ? ' (dry run)' : ''));
    for (const r of res.results) {
      const detail = r.detail ? String(r.detail).split('\n')[0].slice(0, 170) : '';
      console.log('  ' + String(r.status).padEnd(20) + ' ' + String(r.id).padEnd(22) + (detail ? '— ' + detail : ''));
    }
    console.log('Summary: ' + Object.entries(res.summary).map(([k, v]) => k + '=' + v).join(', '));
    if (res.summary['skipped-gpl']) {
      console.log('Note: GPL adapters are never bundled or auto-installed by default; pass --include-gpl to fetch from upstream explicitly, or install separately.');
    }
  }
  return (res.ok || flags['best-effort'] === true) ? 0 : 1;
}

async function cmdDoctor(argv) {
  const { flags } = parseFlags(argv);
  const checks = [];
  const push = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: detail || '' });
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  const nodeMinor = Number(process.versions.node.split('.')[1]);
  push('node >= 20', nodeMajor >= 20, process.versions.node);
  let hasNodeSqlite = false;
  try { require('node:sqlite'); hasNodeSqlite = true; } catch (_) { hasNodeSqlite = false; }
  if (nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 5) || hasNodeSqlite) push('node:sqlite (sqlite-own)', true, 'available');
  else checks.push({ name: 'node:sqlite (sqlite-own)', ok: true, skipped: true, detail: 'needs Node >= 22.5; sqlite-own unavailable on ' + process.versions.node });
  push('git on PATH', which('git'), which('git') ? 'found' : 'missing (git-own adapter needs it)');
  push('npx on PATH', which('npx'), which('npx') ? 'found' : 'missing (external-npm adapters need it)');
  // uvx is only required by enabled external-pypi adapters (opt-in, disabled by
  // default); those adapters already fail readiness below when uvx is missing,
  // so an own-only/minimal setup without uvx must not fail doctor.
  const adirs = adapterDirs(getHome());
  if (fs.existsSync(adirs.base)) push('adapter dependencies', true, adirs.base);
  else checks.push({ name: 'adapter dependencies', ok: true, skipped: true, detail: 'not installed yet (optional; run: marina install-adapters for external packages)' });
  const { marina, cfgPath } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  push('marina.config.json', !!cfgPath, cfgPath || 'not found (run: marina init)');
  for (const a of marina.status()) {
    if (a.status === 'disabled') { checks.push({ name: 'adapter ' + a.id, ok: true, skipped: true, detail: 'disabled (skipped)' }); continue; }
    push('adapter ' + a.id, a.status === 'ready', a.status + (a.error ? ' - ' + a.error : ''));
  }
  {
    const needsUvx = [...(marina.state ? marina.state.values() : [])].some((rt) => rt.status !== 'disabled' && rt.manifest && rt.manifest.type === 'external-pypi');
    if (which('uvx')) push('uvx on PATH', true, 'found');
    else if (needsUvx) push('uvx on PATH', false, 'missing (external-pypi adapters need it; or pipx)');
    else checks.push({ name: 'uvx on PATH', ok: true, skipped: true, detail: 'missing (not needed: no enabled external-pypi adapters)' });
  }
  try {
    const lspRt = marina.state && typeof marina.state.get === 'function' ? marina.state.get('lsp') : null;
    const svc = lspRt && lspRt.own && lspRt.own.service;
    if (svc && typeof svc.status === 'function') {
      const ls = svc.status();
      const enabledLsp = (ls.servers || []).filter((x) => x.enabled).length;
      push('LSP servers', true, (ls.available || []).length + '/' + enabledLsp + ' available (install more with: marina lsp status / marina lsp install --all-missing)');
    }
  } catch (_) { /* non-fatal */ }
  for (const c of checks) console.log((c.skipped ? '[skip] ' : (c.ok ? '[ok]   ' : '[fail] ')) + c.name + (c.detail ? ' - ' + c.detail : ''));
  const failed = checks.filter((c) => !c.ok && !c.skipped);
  marina.stop();
  return failed.length ? 1 : 0;
}

async function cmdInit(argv) {
  const { flags } = parseFlags(argv);
  if (flags.enable === true) { console.error('--enable requires a comma-separated list of adapter ids'); return 2; }
  const target = path.join(process.cwd(), 'marina.config.json');
  if (fs.existsSync(target) && !flags.force) {
    console.log('marina.config.json already exists (use --force to overwrite)');
    return 0;
  }
  const cfg = defaultConfig(process.cwd());
  if (flags.enable) {
    const { loadManifests } = require('../src/config');
    const manifests = loadManifests(path.join(__dirname, '..', 'adapters'));
    const ids = String(flags.enable).split(',').map((s) => s.trim()).filter(Boolean);
    for (const id of ids) {
      if (!manifests.has(id)) {
        console.error('[marina] unknown adapter id in --enable: ' + id + ' (available: ' + [...manifests.keys()].join(', ') + ')');
        return 1;
      }
      if (manifests.get(id).distribution === 'upstream-gpl-DO-NOT-BUNDLE') {
        console.error('[marina] note: ' + id + ' is GPL-3.0-or-later and is NOT bundled by Marina — install it separately (its manifest only launches your local install).');
      }
      cfg.adapters[id] = Object.assign({ enabled: true }, cfg.adapters[id] || {}, id === 'filesystem' ? { roots: [process.cwd()] } : {});
    }
  }
  writeFileAtomicSync(target, JSON.stringify(cfg, null, 2) + '\n', { encoding: 'utf8' });
  console.log('Created ' + target);
  console.log('Enabled adapters: ' + Object.entries(cfg.adapters).filter(([, a]) => a && a.enabled !== false).map(([k]) => k).join(', '));
  console.log('Next: marina start   (dashboard)   or   marina mcp   (use from OpenCode)');
  return 0;
}

async function cmdStart(argv) {
  const { flags } = parseFlags(argv);
  requireFlagValue(flags, ['host', 'token']);
  const port = parsePortFlag(flags);
  const { marina, config } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  let dash;
  let stopResolve;
  const stopped = new Promise((resolve) => { stopResolve = resolve; });
  let stopping = false;
  let onSig;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try { if (dash) await dash.close(); } catch (_) { /* ignore */ }
    try { marina.stop(); } catch (_) { /* ignore */ }
    if (onSig) { try { process.removeListener('SIGINT', onSig); } catch (_) {} try { process.removeListener('SIGTERM', onSig); } catch (_) {} }
    stopResolve();
  };
  onSig = () => { stop(); };
  try {
    dash = await startDashboard(marina, {
      host: flags.host || undefined,
      port,
      token: flags.token || undefined,
      onShutdown: () => { stop(); },
    });
  } catch (e) {
    if (e && e.code === 'EADDRINUSE') {
      const p = port != null ? port : ((config.dashboard && config.dashboard.port) || 4310);
      console.error('[marina] dashboard port ' + p + ' is already in use — pick another with --port <n> or stop the other process.');
      marina.stop();
      return 1;
    }
    marina.stop();
    throw e;
  }
  const shownUrl = dash.token ? (dash.url + '?token=' + encodeURIComponent(dash.token)) : dash.url;
  const logUrl = dash.token ? (dash.url + '?token=[redacted]') : dash.url;
  console.log('Marina dashboard: ' + logUrl);
  if (dash.token) console.log('Token auth enabled (dashboard.token / --token / MARINA_DASHBOARD_TOKEN). Open the dashboard with the configured token; the token is not printed to logs.');
  console.log('Adapters: ' + marina.status().map((a) => a.id + '=' + a.status).join(', '));
  if (flags['open-browser'] === true) openInBrowser(shownUrl);
  process.once('SIGINT', onSig);
  process.once('SIGTERM', onSig);
  await stopped;
  return 0;
}

async function cmdMcp(argv) {
  const { flags } = parseFlags(argv);
  requireFlagValue(flags, ['host', 'token']);
  const { marina, config } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  if (flags.http === true) {
    const httpPort = parsePortFlag(flags);
    let srv;
    try {
      srv = await startMcpHttp(marina, {
        host: flags.host || undefined,
        port: httpPort,
        token: flags.token || undefined,
        version: VERSION,
      });
    } catch (e) {
      if (e && e.code === 'EADDRINUSE') { console.error('[marina] MCP HTTP port ' + (httpPort != null ? httpPort : 4312) + ' is already in use — pick another with --port <n>.'); marina.stop(); return 1; }
      marina.stop(); throw e;
    }
    console.log('Marina MCP HTTP endpoint: ' + srv.url + (srv.token ? ' (token required: x-marina-token / Authorization: Bearer / ?token=)' : ''));
    console.log('Adapters: ' + marina.status().map((a) => a.id + '=' + a.status).join(', '));
    await new Promise((resolve) => { process.once('SIGINT', resolve); process.once('SIGTERM', resolve); });
    await srv.close(); marina.stop(); return 0;
  }
  // Session popup dashboard: start the dashboard in this MCP process (or reuse an existing one)
  // when MARINA_AUTO_DASHBOARD=1 / --dashboard / config.dashboard.autoOpen, and open the browser popup.
  let dash = null;
  const dcfg = config.dashboard || {};
  const autoDash = flags.dashboard === true || process.env.MARINA_AUTO_DASHBOARD === '1' || dcfg.autoOpen === true;
  if (autoDash) {
    const dashHost = dcfg.host || '127.0.0.1';
    const dashPort = Number(dcfg.port != null ? dcfg.port : 4310);
    const dashToken = (typeof flags.token === 'string' && flags.token) || dcfg.token || process.env.MARINA_DASHBOARD_TOKEN || undefined;
    const popup = process.env.MARINA_DASHBOARD_POPUP !== '0' && dcfg.popup !== false;
    try {
      dash = await startDashboard(marina, { host: dashHost, port: dashPort, token: dashToken, log: stderrLog });
      const shownUrl = dash.token ? (dash.url + '?token=' + encodeURIComponent(dash.token)) : dash.url;
      if (popup) openInBrowser(shownUrl);
      const logUrl = dash.token ? (dash.url + '?token=[redacted]') : dash.url;
      stderrLog('[marina] dashboard: ' + logUrl);
    } catch (e) {
      if (e && e.code === 'EADDRINUSE') {
        const baseUrl = 'http://' + (dashHost === '0.0.0.0' ? 'localhost' : dashHost) + ':' + dashPort;
        const url = dashToken ? baseUrl + '?token=' + encodeURIComponent(dashToken) : baseUrl;
        if (popup) openInBrowser(url);
        stderrLog('[marina] dashboard already running at ' + baseUrl);
      } else {
        stderrLog('[marina] dashboard auto-start failed: ' + (e && e.message ? e.message : e));
      }
    }
  }
  serveStdio(marina, { version: VERSION });
  await new Promise((resolve) => {
    process.stdin.on('end', resolve);
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  if (dash) { try { await dash.close(); } catch (_) { /* ignore */ } }
  marina.stop();
  return 0;
}

async function cmdListTools(argv) {
  const { flags } = parseFlags(argv);
  const { marina } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  for (const t of marina.listTools()) console.log(t.name + ' — ' + t.description);
  marina.stop();
  return 0;
}

// Ranked keyword search over aggregated tools (lightweight smart routing:
// every query word must hit the name or description; name hits score higher).
function scoreToolForQuery(tool, words) {
  const name = String(tool.name || '').toLowerCase();
  const desc = String(tool.description || '').toLowerCase();
  let score = 0;
  for (const w of words) {
    const inName = name.includes(w);
    const inDesc = desc.includes(w);
    if (!inName && !inDesc) return -1;
    if (inName) score += 3;
    if (inDesc) score += 1;
    if (name === w) score += 5;
  }
  return score;
}

async function cmdSearchTools(argv) {
  const { flags, rest } = parseFlags(argv);
  const query = rest.join(' ').trim();
  if (!query) { console.error('usage: marina search-tools <query> [--adapter A] [--limit N] [--json]'); return 2; }
  const limitRaw = Number(flags.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 500) : 20;
  const adapterFilter = typeof flags.adapter === 'string' ? flags.adapter.trim().toLowerCase() : '';
  const { marina } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  try {
    const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (!words.length) { console.error('usage: marina search-tools <query> (letters/numbers required)'); return 2; }
    const scored = [];
    for (const t of marina.listTools()) {
      if (adapterFilter && !String(t.name || '').toLowerCase().startsWith(adapterFilter + '_')) continue;
      const score = scoreToolForQuery(t, words);
      if (score >= 0) scored.push({ name: t.name, description: t.description || '', score });
    }
    scored.sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name));
    const results = scored.slice(0, limit);
    if (flags.json === true) {
      console.log(JSON.stringify({ ok: true, query, total: scored.length, results }, null, 2));
    } else if (!results.length) {
      console.log('No tools match: ' + query);
    } else {
      for (const r of results) console.log(r.name + ' — ' + r.description);
    }
    return 0;
  } finally {
    marina.stop();
  }
}

async function cmdConfig(argv) {
  const { flags, rest } = parseFlags(argv);
  const sub = rest[0] || 'show';
  if (sub !== 'show') { console.error('usage: marina config show [--json] [--config F] [--project <name|path>]'); return 2; }
  const { marina, cfgPath } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  try {
    const view = {
      configPath: cfgPath || null,
      projectDir: marina.projectDir,
      mode: typeof marina.getMode === 'function' ? marina.getMode() : undefined,
      config: redactConfigForView(marina.config),
    };
    console.log(JSON.stringify(view, null, 2));
    return 0;
  } finally { marina.stop(); }
}

function cmdAudit(argv) {
  const { flags, rest } = parseFlags(argv);
  const sub = rest[0] || 'tail';
  if (sub === 'clear') {
    if (flags.confirm !== true) { console.error('refusing to clear the audit log without --confirm'); return 2; }
    const cleared = auditLog.clearAuditFiles();
    console.log(JSON.stringify({ ok: true, cleared: true, files: cleared.files, bytes: cleared.bytes }));
    return 0;
  }
  if (sub !== 'tail' && sub !== 'export') {
    console.error('usage: marina audit tail|export [--limit N] [--status S] [--adapter A] [--tool T] [--q TEXT] [--json] | marina audit clear --confirm');
    return 2;
  }
  const limitRaw = Number(flags.limit);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 1000) : 100;
  const fStatus = typeof flags.status === 'string' ? flags.status.trim().toLowerCase() : '';
  const fAdapter = typeof flags.adapter === 'string' ? flags.adapter.trim().toLowerCase() : '';
  const fTool = typeof flags.tool === 'string' ? flags.tool.trim().toLowerCase() : '';
  const fQuery = typeof flags.q === 'string' ? flags.q.trim().toLowerCase() : '';
  let entries = auditLog.tail(1000);
  if (fStatus || fAdapter || fTool || fQuery) {
    entries = entries.filter((e) => {
      if (fStatus && String(e.status || '').toLowerCase() !== fStatus) return false;
      if (fAdapter && String(e.adapter || '').toLowerCase() !== fAdapter) return false;
      if (fTool && String(e.tool || '').toLowerCase() !== fTool) return false;
      if (fQuery && !JSON.stringify(e).toLowerCase().includes(fQuery)) return false;
      return true;
    });
  }
  entries = entries.slice(0, limit);
  if (sub === 'export' || flags.json === true) {
    if (entries.length) console.log(entries.map((e) => JSON.stringify(e)).join('\n'));
  } else {
    for (const e of entries) console.log(String(e.ts || '') + ' ' + String(e.status || '') + ' ' + String(e.adapter || '') + '__' + String(e.tool || '') + (e.durationMs != null ? ' ' + e.durationMs + 'ms' : ''));
  }
  return 0;
}

async function cmdCall(argv) {
  const { flags, rest } = parseFlags(argv);
  if (!rest[0]) { console.error('usage: marina call <tool> [jsonArgs]'); return 2; }
  let args = {};
  if (rest[1]) {
    try { args = JSON.parse(rest.slice(1).join(' ')); }
    catch (e) { console.error('Invalid JSON args: ' + e.message); return 2; }
  }
  const { marina } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  const result = await marina.call(rest[0], args);
  console.log(JSON.stringify(result, null, 2));
  marina.stop();
  return result && result.isError ? 1 : 0;
}

async function cmdStatus(argv) {
  const { flags } = parseFlags(argv);
  const { marina } = await buildMarina({ config: flags.config, projectDir: process.cwd(), project: flags.project });
  console.log(JSON.stringify({ projectDir: marina.projectDir, adapters: marina.status() }, null, 2));
  marina.stop();
  return 0;
}

function _updateRawConfigFile(argv, mutator) {
  const { flags } = parseFlags(argv);
  if (flags.config === true) throw new Error('--config requires a file path');
  const cf = typeof flags.config === 'string' && flags.config ? path.resolve(flags.config) : path.join(process.cwd(), 'marina.config.json');
  if (!fs.existsSync(cf)) throw new Error('no marina.config.json found at ' + cf + ' — run marina init first (or pass --config)');
  let raw;
  try { raw = JSON.parse(fs.readFileSync(cf, 'utf8')); }
  catch (e) { throw new Error('Invalid JSON in ' + cf + ': ' + e.message); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid marina config ' + cf + ': top-level JSON must be an object');
  mutator(raw);
  writeFileAtomicSync(cf, JSON.stringify(raw, null, 2) + '\n', { encoding: 'utf8' });
  return cf;
}

function cmdMode(argv) {
  const { flags, rest } = parseFlags(argv);
  requireFlagValue(flags, ['config']);
  const presets = require('../src/presets');
  const action = rest[0] || 'list';
  const valid = (id) => presets.MODES.some((m) => m.id === id);
  const activeFromRaw = (raw) => {
    if (raw && Array.isArray(raw.modes) && raw.modes.length) {
      const list = [...new Set(raw.modes.filter(valid))];
      if (list.length) return list;
    }
    return raw && valid(raw.mode) ? [raw.mode] : ['interactive'];
  };
  if (action === 'list') {
    const rawCfg = (() => {
      try {
        const cf = typeof flags.config === 'string' && flags.config ? path.resolve(flags.config) : path.join(process.cwd(), 'marina.config.json');
        return fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : {};
      } catch (_) { return {}; }
    })();
    const active = activeFromRaw(rawCfg);
    for (const m of presets.MODES) console.log((active.includes(m.id) ? '* ' : '  ') + m.id.padEnd(14) + ' - ' + m.description);
    console.log('Active modes: ' + active.join(', '));
    return 0;
  }
  if (action === 'use') {
    const name = rest[1];
    if (!valid(name)) { console.error('unknown mode: ' + name + ' (available: ' + presets.MODES.map((m) => m.id).join(', ') + ')'); return 1; }
    const cf = _updateRawConfigFile(argv, (raw) => { raw.mode = name; delete raw.modes; });
    console.log('mode set to ' + name + ' in ' + cf);
    return 0;
  }
  if (action === 'add') {
    const name = rest[1];
    if (!valid(name)) { console.error('unknown mode: ' + name + ' (available: ' + presets.MODES.map((m) => m.id).join(', ') + ')'); return 1; }
    let active;
    const cf = _updateRawConfigFile(argv, (raw) => { active = [...new Set([...activeFromRaw(raw), name])]; raw.mode = active[0]; raw.modes = active; });
    console.log('active modes: ' + active.join(', ') + ' in ' + cf);
    return 0;
  }
  if (action === 'remove') {
    const name = rest[1];
    if (!valid(name)) { console.error('unknown mode: ' + name + ' (available: ' + presets.MODES.map((m) => m.id).join(', ') + ')'); return 1; }
    let active;
    const cf = _updateRawConfigFile(argv, (raw) => {
      const cur = activeFromRaw(raw);
      active = cur.filter((x) => x !== name);
      if (!active.length) active = ['interactive'];
      raw.mode = active[0]; raw.modes = active;
    });
    console.log('active modes: ' + active.join(', ') + ' in ' + cf);
    return 0;
  }
  if (action === 'set') {
    const names = String(rest[1] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!names.length || names.some((n) => !valid(n))) { console.error('usage: marina mode set <mode1,mode2,...> (available: ' + presets.MODES.map((m) => m.id).join(', ') + ')'); return 1; }
    const active = [...new Set(names)];
    const cf = _updateRawConfigFile(argv, (raw) => { raw.mode = active[0]; raw.modes = active; });
    console.log('active modes: ' + active.join(', ') + ' in ' + cf);
    return 0;
  }
  console.error('usage: marina mode list | use <name> | add <name> | remove <name> | set <a,b,...> [--config F]');
  return 2;
}

function cmdContext(argv) {
  const { flags, rest } = parseFlags(argv);
  requireFlagValue(flags, ['out', 'token', 'project']);
  if (flags.out === true) { console.error('--out requires a file path'); return 2; }
  const ctxPort = parsePortFlag(flags);
  const presets = require('../src/presets');
  const action = rest[0] || 'list';
  if (action === 'list') { for (const c of presets.getContexts()) console.log(c.id.padEnd(18) + ' [' + c.transport + (c.source === 'custom' ? ', custom' : '') + '] — ' + c.description); return 0; }
  const exportOpts = {
    cwd: process.cwd(),
    out: typeof flags.out === 'string' ? flags.out : undefined,
    http: flags.http === true ? true : (flags.stdio === true ? false : undefined),
    port: ctxPort,
    token: typeof flags.token === 'string' ? flags.token : undefined,
    autoDashboard: flags['auto-dashboard'] === true,
    project: typeof flags.project === 'string' ? flags.project : undefined,
    dryRun: flags['dry-run'] === true,
  };
  if (action === 'use') {
    const name = rest[1];
    const all = presets.getContexts();
    if (!all.some((c) => c.id === name)) { console.error('unknown context: ' + name + ' (available: ' + all.map((c) => c.id).join(', ') + ')'); return 1; }
    const cf = _updateRawConfigFile(argv, (raw) => { raw.context = name; });
    console.log('context set to ' + name + ' in ' + cf);
    if (flags.export || flags.write || typeof flags.out === 'string') {
      const res = applyContextExport(name, { ...exportOpts, dryRun: exportOpts.dryRun || !(flags.export === true || flags.write === true || typeof flags.out === 'string') });
      console.log(res.written ? 'Client config: ' + res.configPath + ' (' + res.transport + ', ' + res.configKind + ')' : 'Client config preview: ' + res.configPath + '\n' + res.text.trimEnd());
      if (!res.written) console.log(res.notes);
    }
    return 0;
  }
  if (action === 'export') {
    const name = rest[1];
    if (!name) { console.error('usage: marina context export <name> [--write|--dry-run] [--out F] [--http|--stdio] [--port N] [--token T] [--auto-dashboard] [--json]'); return 2; }
    const all = presets.getContexts();
    if (!all.some((c) => c.id === name)) { console.error('unknown context: ' + name + ' (available: ' + all.map((c) => c.id).join(', ') + ')'); return 1; }
    const shouldWrite = (flags.write === true || typeof flags.out === 'string') && flags['dry-run'] !== true;
    const res = shouldWrite ? applyContextExport(name, exportOpts) : buildContextExport(name, exportOpts);
    if (flags.json === true) console.log(JSON.stringify(res, null, 2));
    else if (!shouldWrite) {
      console.log(res.text.trimEnd());
      console.error('Target: ' + res.configPath + ' (' + res.transport + ', ' + res.configKind + ')');
      console.error('CLI: ' + res.cli);
      console.error(res.notes);
    } else {
      console.log('Wrote ' + res.configPath + ' (' + res.transport + ', ' + res.configKind + ')');
      console.error('CLI: ' + res.cli);
      console.error(res.notes);
    }
    return 0;
  }
  console.error('usage: marina context list | marina context use <name> [--export] | marina context export <name> [--write|--dry-run] [--out F] [--config F]');
  return 2;
}

function cmdProject(argv) {
  const { flags, rest } = parseFlags(argv);
  requireFlagValue(flags, ['name']);
  const projects = require('../src/projects');
  const action = rest[0] || 'list';
  if (action === 'list') {
    const list = projects.list();
    if (!list.length) { console.log('(no registered projects)'); return 0; }
    for (const p of list) console.log(p.name.padEnd(20) + ' ' + p.path + '  last used ' + (p.lastUsedAt || '-'));
    return 0;
  }
  if (action === 'add') {
    if (!rest[1]) { console.error('usage: marina project add <path> [--name N]'); return 2; }
    const e = projects.add(rest[1], flags.name);
    console.log('added ' + e.name + ' — ' + e.path);
    return 0;
  }
  if (action === 'remove') {
    if (!rest[1]) { console.error('usage: marina project remove <name|path>'); return 2; }
    const hit = projects.find(rest[1]);
    if (!hit) { console.error('project not found: ' + rest[1]); return 1; }
    const ok = projects.remove(rest[1]);
    if (!ok) { console.error('project not found: ' + rest[1]); return 1; }
    const sk = removeProjectSpecKit(hit.path);
    console.log('removed ' + rest[1]);
    if (sk.removed) console.log('deleted Spec Kit planning folder: ' + sk.path);
    else if (sk.reason && !/^no \.specify/.test(sk.reason)) console.log('Spec Kit planning folder kept: ' + sk.reason);
    return 0;
  }
  console.error('usage: marina project list | add <path> [--name N] | remove <name|path>');
  return 2;
}

function cmdExportGeneric() {
  const bin = path.join(__dirname, 'marina.js');
  console.log(JSON.stringify({ mcpServers: { marina: { command: process.execPath || 'node', args: [bin, 'mcp'] } } }, null, 2));
  return 0;
}

// Before merging into an existing client config, keep a one-step backup
// (<file>.bak) so an export gone wrong is a copy away from undo.
function backupBeforeWrite(out) {
  try {
    if (fs.existsSync(out)) { fs.copyFileSync(out, out + '.bak'); return true; }
  } catch (_) { /* backup is best-effort; the atomic write below still protects the target */ }
  return false;
}

function cmdExportClaude(argv) {
  const { flags } = parseFlags(argv);
  if (flags.out === true) { console.error('--out requires a file path'); return 2; }
  const out = typeof flags.out === 'string' && flags.out ? path.resolve(flags.out) : path.join(process.cwd(), 'claude_desktop_config.json');
  const read = readJsonObjectForMerge(out);
  if (read.error) { console.error(read.error); return 1; }
  const cfg = read.cfg;
  if (!cfg.mcpServers || typeof cfg.mcpServers !== 'object' || Array.isArray(cfg.mcpServers)) cfg.mcpServers = {};
  const bin = path.join(__dirname, 'marina.js');
  cfg.mcpServers.marina = { command: process.execPath || 'node', args: [bin, 'mcp'] };
  const backedUp = backupBeforeWrite(out);
  writeFileAtomicSync(out, JSON.stringify(cfg, null, 2) + '\n', { encoding: 'utf8' });
  console.log('Added mcpServers.marina to ' + out);
  if (backedUp) console.log('Previous config backed up to ' + out + '.bak');
  console.log('On Windows Claude Desktop reads %APPDATA%\\Claude\\claude_desktop_config.json (merge manually if this file is elsewhere).');
  return 0;
}

function cmdExport(argv) {
  const { flags } = parseFlags(argv);
  if (flags.out === true) { console.error('--out requires a file path'); return 2; }
  const out = typeof flags.out === 'string' && flags.out ? path.resolve(flags.out) : path.join(process.cwd(), 'opencode.json');
  const read = readJsonObjectForMerge(out);
  if (read.error) { console.error(read.error); return 1; }
  const cfg = read.cfg;
  if (!cfg.mcp || typeof cfg.mcp !== 'object' || Array.isArray(cfg.mcp)) cfg.mcp = {};
  if (!cfg.mcp.servers || typeof cfg.mcp.servers !== 'object' || Array.isArray(cfg.mcp.servers)) cfg.mcp.servers = {};
  const bin = path.join(__dirname, 'marina.js');
  cfg.mcp.servers.marina = {
    type: 'local',
    command: [process.execPath || 'node', bin, 'mcp'],
    enabled: true,
  };
  const backedUp = backupBeforeWrite(out);
  writeFileAtomicSync(out, JSON.stringify(cfg, null, 2) + '\n', { encoding: 'utf8' });
  console.log('Added mcp.servers.marina to ' + out);
  if (backedUp) console.log('Previous config backed up to ' + out + '.bak');
  console.log('Restart OpenCode to pick it up. All Marina tools appear as flat <adapter>_<tool> names (legacy <adapter>__<tool> aliases still accepted).');
  return 0;
}

async function cmdLsp(argv) {
  const { flags, rest } = parseFlags(argv);
  requireFlagValue(flags, ['server']);
  const sub = rest[0] || 'status';
  if (flags.help === true || sub === 'help' || sub === '--help') {
    console.log(`usage:
  marina lsp status [--json]
  marina lsp install <server...> [--dry-run] [--json] [--force] [--server <id>]
  marina lsp install --all-missing [--dry-run] [--json]
  marina lsp smoke <server> [--server <id>] [--json]`);
    return sub === 'help' || sub === '--help' ? 0 : 0;
  }
  if (sub === 'status') {
    const { createLspService } = require('../src/lsp');
    const svc = createLspService({}, { projectDir: process.cwd() });
    const st = svc.status();
    svc.dispose();
    if (flags.json === true) { console.log(JSON.stringify(st, null, 2)); return 0; }
    console.log('Marina LSP servers — root: ' + st.managedRoot);
    for (const s of st.servers) {
      const state = s.available ? (s.state || 'stopped') : 'missing';
      const inst = s.installer && s.installer.supported ? ('install: ' + s.installer.kind) : 'manual';
      console.log('  ' + String(s.id).padEnd(12) + ' ' + state.padEnd(10) + ' ' + (s.available ? s.binary : (s.installHint || inst)));
    }
    console.log('Available: ' + (st.available.join(', ') || 'none'));
    return 0;
  }
  if (sub === 'install') {
    const { runLspInstall } = require('../src/lspInstall');
    const servers = rest.slice(1);
    const allMissing = flags.all === true || flags['all-missing'] === true;
    if (!servers.length && !allMissing) {
      console.error('usage: marina lsp install <server...> | --all [--dry-run] [--json]');
      return 2;
    }
    const res = await runLspInstall({ servers, allMissing, force: flags.force === true, dryRun: flags['dry-run'] === true });
    if (flags.json === true) console.log(JSON.stringify(res, null, 2));
    else {
      console.log('Marina LSP install → ' + res.root + (res.dryRun ? ' (dry run)' : ''));
      if (res.error) console.error(res.error);
      for (const r of (res.results || [])) {
        console.log('  ' + String(r.server).padEnd(12) + ' ' + String(r.status).padEnd(19) + (r.error ? '- ' + String(r.error).slice(0, 180) : (r.binary ? '- ' + r.binary : (r.hint ? '- ' + r.hint : ''))));
      }
      if (res.installed && res.installed.length) console.log('Installed: ' + res.installed.map((x) => x.server).join(', '));
      if (res.failed && res.failed.length) console.log('Failed: ' + res.failed.map((x) => x.server).join(', '));
      if (res.manual && res.manual.length) console.log('Manual/system servers: ' + res.manual.map((x) => x.server + ' (' + x.hint + ')').join('; '));
    }
    return res.ok || res.dryRun ? 0 : 1;
  }
  if (sub === 'smoke') {
    const { createLspService } = require('../src/lsp');
    const svc = createLspService({}, { projectDir: process.cwd() });
    try {
      const server = typeof flags.server === 'string' ? flags.server : undefined;
      const res = await svc.smoke({ live: flags.live === true, server });
      if (flags.json === true) console.log(JSON.stringify(res, null, 2));
      else {
        console.log('Marina LSP smoke matrix - ' + res.mapped + '/' + res.total + ' mapped, ' + res.available + ' available' + (res.live ? ', live ' + res.livePassed + '/' + res.liveRan + ' passed' : ''));
        console.log('  providers: ' + Object.keys(res.installerCounts).map((k) => k + '=' + res.installerCounts[k]).join(', '));
        for (const row of res.rows) {
          const liveTxt = row.live ? (row.live.ok ? ' live:ok(' + row.live.ms + 'ms)' : ' live:FAILED(' + row.live.error + ')') : '';
          console.log('  ' + String(row.id).padEnd(14) + ' ' + String(row.installer).padEnd(9) + ' ' + (row.mapped ? 'map-ok' : 'MAP-FAIL') + ' ' + String(row.available ? 'available' : 'missing').padEnd(9) + ' ' + (row.hasSettings && row.hasInitOptions ? 'cfg' : 'CFG-MISSING') + ' ' + (row.hasGuide ? 'guide' : 'NO-GUIDE') + liveTxt);
        }
      }
      return res.ok ? 0 : 1;
    } finally { svc.dispose(); }
  }
  console.error('usage: marina lsp status|install|smoke ...');
  return 2;
}

async function cmdCatalog(argv) {
  const { flags, rest } = parseFlags(argv);
  const action = rest[0] || 'list';
  if (action === 'sign') {
    const file = rest[1];
    if (!file || typeof flags.key !== 'string') { console.error('usage: marina catalog sign <manifest.json> --key <private.pem> [--out FILE] [--force]'); return 2; }
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); } catch (e) { console.error('cannot read manifest: ' + e.message); return 1; }
    const v = validateManifest(manifest);
    if (!v.ok) { console.error('invalid manifest: ' + v.errors.join('; ')); return 1; }
    let privatePem;
    try { privatePem = fs.readFileSync(path.resolve(flags.key), 'utf8'); } catch (e) { console.error('cannot read private key: ' + e.message); return 1; }
    let signed;
    try { signed = ecosystem.signing.signManifest(manifest, privatePem, { publisher: typeof flags.publisher === 'string' ? flags.publisher : undefined }); }
    catch (e) { console.error('signing failed: ' + e.message); return 1; }
    const outFile = path.resolve(typeof flags.out === 'string' ? flags.out : path.join(path.dirname(path.resolve(file)), path.basename(file, path.extname(file)) + '.signed.json'));
    if (fs.existsSync(outFile) && flags.force !== true) { console.error('output exists: ' + outFile + ' (pass --force to overwrite)'); return 1; }
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    writeFileAtomicSync(outFile, JSON.stringify(signed, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
    console.log('signed ' + manifest.id + ' with ' + signed.signatures[signed.signatures.length - 1].keyId + ' -> ' + outFile);
    return 0;
  }
  if (action === 'verify') {
    if (!rest[1]) { console.error('usage: marina catalog verify <manifest.json> [--json]'); return 2; }
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.resolve(rest[1]), 'utf8')); } catch (e) { console.error('cannot read manifest: ' + e.message); return 1; }
    const v = validateManifest(manifest);
    const sig = ecosystem.signing.verifyManifestSignatures(manifest, {});
    const out = { ok: v.ok && sig.status !== 'invalid', manifest: { id: manifest.id, valid: v.ok, errors: v.errors, warnings: v.warnings }, signature: sig };
    if (flags.json) { console.log(JSON.stringify(out, null, 2)); return out.ok ? 0 : 1; }
    console.log(manifest.id + ': manifest ' + (v.ok ? 'valid' : 'INVALID') + ' | signature ' + sig.status + (sig.signed ? ' (' + sig.signatures.map((x) => x.keyId + ':' + (x.valid ? 'valid' : 'invalid') + (x.trusted ? '/trusted' : '/untrusted')).join(', ') + ')' : ''));
    for (const e of v.errors) console.error('  error: ' + e);
    return out.ok ? 0 : 1;
  }
  if (action === 'sources') {
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    let sources;
    try { sources = catalogRemote.resolveRemoteUrls(config, { url: typeof flags.url === 'string' ? flags.url : undefined, sources: typeof flags.sources === 'string' ? flags.sources.split(',').map((x) => x.trim()).filter(Boolean) : undefined }); }
    catch (e) { console.error(e.message); return 1; }
    const out = sources.map((src) => ({ name: src.name || null, url: catalogRemote.redactUrl(src.url), sha256: src.sha256 ? src.sha256.slice(0, 12) + '…' : null, requireSignature: src.requireSignature === true || flags['require-signature'] === true || !!(config.catalog && config.catalog.requireRemoteSignature) }));
    if (flags.json) { console.log(JSON.stringify({ ok: true, sources: out }, null, 2)); return 0; }
    for (const src of out) console.log(src.name.padEnd(16) + ' ' + src.url + (src.sha256 ? ' sha256=' + src.sha256 : '') + (src.requireSignature ? ' requireSignature' : ''));
    return 0;
  }
  if (action === 'sync' || action === 'remote') {
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    let res;
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sources: typeof flags.sources === 'string' ? flags.sources.split(',').map((x) => x.trim()).filter(Boolean) : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, home: getHome() };
    try {
      if (action === 'remote' && flags['no-cache'] !== true) {
        res = catalogRemote.listRemoteCatalog(remoteOpts);
        if (!res.ok && (res.cached !== true || flags.force === true)) res = await catalogRemote.syncRemoteCatalog(remoteOpts);
      } else res = await catalogRemote.syncRemoteCatalog(remoteOpts);
    } catch (e) { console.error(e.message); return 1; }
    if (flags.json) { console.log(JSON.stringify({ ...res, entries: res.entries.map((e) => e.summary || { id: e.id, valid: e.valid, errors: e.errors }) }, null, 2)); return res.ok ? 0 : 1; }
    console.log('remote catalog ' + res.url + (res.cached ? ' (cache)' : ' (fetched)') + ' — ' + res.entries.filter((e) => e.valid).length + ' valid, ' + res.entries.filter((e) => !e.valid).length + ' invalid' + (res.sources && res.sources.length > 1 ? ' | sources: ' + res.sources.map((x) => x.name + '(' + x.url + ', ' + x.envelopeSignature + ')').join(', ') : res.envelopeSignature ? ' | envelope: ' + res.envelopeSignature.status : ''));
    for (const e of res.entries) console.log((e.valid ? 'valid  ' : 'INVALID') + ' ' + String(e.id).padEnd(24) + ' ' + String((e.summary && e.summary.type) || e.type || '').padEnd(15) + ' ' + String((e.summary && e.summary.license) || e.license || '').padEnd(16) + (e.valid ? '' : ' :: ' + e.errors.join('; ')));
    for (const e of res.errors || []) console.error('catalog error: ' + e);
    console.log('remote manifests are not auto-enabled; install one explicitly with: marina catalog install-remote <id>');
    return res.ok ? 0 : 1;
  }
  if (action === 'outdated') {
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sources: typeof flags.sources === 'string' ? flags.sources.split(',').map((x) => x.trim()).filter(Boolean) : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, home: getHome() };
    let res;
    try {
      if (flags.refresh === true) await catalogRemote.syncRemoteCatalog({ ...remoteOpts, force: true });
      res = catalogRemote.outdatedManifests(remoteOpts);
      if (!res.ok && res.cached !== true && /cache/i.test(String(res.error || ''))) {
        await catalogRemote.syncRemoteCatalog(remoteOpts);
        res = catalogRemote.outdatedManifests(remoteOpts);
      }
    } catch (e) { console.error(e.message); return 1; }
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return res.ok ? 0 : 1; }
    if (!res.ok) { console.error(res.error || 'remote catalog unavailable'); return 1; }
    if (!res.manifests.length) { console.log('(no local catalog manifests)'); return 0; }
    for (const m of res.manifests) console.log(String(m.id).padEnd(24) + ' installed ' + String(m.installed || '?').padEnd(12) + ' latest ' + String(m.latest || '-').padEnd(12) + ' ' + m.status + (m.contentChanged === true ? ' (content changed)' : ''));
    return 0;
  }
  if (action === 'upgrade') {
    const id = rest[1];
    if (!id) { console.error('usage: marina catalog upgrade <id> [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--refresh] [--force] [--dry-run] [--json]'); return 2; }
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sources: typeof flags.sources === 'string' ? flags.sources.split(',').map((x) => x.trim()).filter(Boolean) : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, dryRun: flags['dry-run'] === true, refresh: flags.refresh === true, home: getHome() };
    try {
      const res = await catalogRemote.upgradeRemoteManifest(id, remoteOpts);
      if (flags.json) { console.log(JSON.stringify(res, null, 2)); return 0; }
      if (res.updated) console.log('upgraded manifest ' + res.id + ' ' + (res.previousVersion || '(no version)') + ' -> ' + res.latest + ' (' + res.tier + '): ' + res.path);
      else if (res.wouldUpdate) console.log('would upgrade manifest ' + res.id + ' from ' + (res.previousVersion || '(no version)') + ' to ' + res.latest);
      else console.log('manifest ' + res.id + ' is ' + String(res.reason || 'up-to-date') + ' (installed ' + (res.version || '-') + ', latest ' + (res.latest || '-') + ')');
      return 0;
    } catch (e) { console.error('catalog upgrade failed: ' + e.message); return 1; }
  }
  if (action === 'install-remote') {
    const id = rest[1];
    if (!id) { console.error('usage: marina catalog install-remote <id> [--url URL] [--allow-remote] [--force]'); return 2; }
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sources: typeof flags.sources === 'string' ? flags.sources.split(',').map((x) => x.trim()).filter(Boolean) : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, home: getHome() };
    let listing;
    try { listing = catalogRemote.listRemoteCatalog(remoteOpts); }
    catch (e) { console.error(e.message); return 1; }
    if (!listing.ok || !listing.entries || !listing.entries.some((e) => e.id === id && e.valid)) {
      try { listing = await catalogRemote.syncRemoteCatalog({ ...remoteOpts, force: true }); }
      catch (e) { console.error(e.message); return 1; }
    }
    try {
      const res = catalogRemote.installRemoteManifest(id, { ...remoteOpts, force: flags.force === true });
      console.log('installed remote manifest ' + res.id + ' to local catalog (' + res.tier + '): ' + res.path);
      console.log('source: ' + res.installedFrom + ' | fetched: ' + res.remoteFetchedAt);
      console.log('next: enable adapter "' + res.id + '" in marina.config.json, then install/launch its MCP server');
      return 0;
    } catch (e) { console.error(e.message); return 1; }
  }
  if (action === 'list' || action === 'search') {
    const q = rest.slice(1).join(' ') || (typeof flags.q === 'string' ? flags.q : '');
    const res = ecosystem.listCatalog({ query: q, type: typeof flags.type === 'string' ? flags.type : undefined, tier: typeof flags.tier === 'string' ? flags.tier : undefined, license: typeof flags.license === 'string' ? flags.license : undefined, risk: typeof flags.risk === 'string' ? flags.risk : undefined, tag: typeof flags.tag === 'string' ? flags.tag : undefined, validOnly: flags['valid-only'] === true, signedOnly: flags['signed-only'] === true, trustedOnly: flags['trusted-only'] === true });
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return 0; }
    console.log(res.total + ' of ' + res.catalogTotal + ' catalog adapters' + (q ? ' matching "' + q + '"' : ''));
    for (const e of res.entries) console.log(e.id.padEnd(24) + ' ' + String(e.type || '').padEnd(15) + ' ' + String(e.tier || '').padEnd(10) + ' ' + String(e.license || '').padEnd(16) + ' ' + (e.valid ? 'valid' : 'INVALID') + '  ' + String(e.signatureStatus || 'unsigned').padEnd(10) + ' ' + (e.installed ? e.installedState : 'not-installed'));
    if (res.issues.length) for (const i of res.issues) console.error('issue: ' + i.file + ': ' + i.error);
    return 0;
  }
  if (action === 'show' || action === 'inspect') {
    if (!rest[1]) { console.error('usage: marina catalog show <id>'); return 2; }
    const entry = ecosystem.inspectCatalogEntry(rest[1]);
    if (flags.json) { console.log(JSON.stringify(entry, null, 2)); return 0; }
    console.log(entry.id + ' — ' + entry.name + ' [' + entry.type + ' / ' + entry.tier + ']');
    console.log('license: ' + entry.license + ' | risk: ' + entry.risk + ' | valid: ' + entry.valid + ' | installed: ' + entry.installedState);
    console.log('signature: ' + entry.signatureStatus + ' | signed: ' + entry.signed + ' | trusted: ' + entry.trusted);
    if (entry.pkg) console.log('package: ' + entry.pkg + (entry.version ? '@' + entry.version : ''));
    console.log('install: ' + entry.installHint);
    if (entry.notes) console.log('notes: ' + entry.notes);
    if (entry.errors && entry.errors.length) console.log('errors: ' + entry.errors.join('; '));
    if (entry.warnings && entry.warnings.length) console.log('warnings: ' + entry.warnings.join('; '));
    return 0;
  }
  if (action === 'validate') {
    if (rest.length > 1) {
      let failed = 0;
      for (const file of rest.slice(1)) {
        let data;
        try { data = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); } catch (e) { console.error(file + ': cannot read JSON: ' + e.message); failed++; continue; }
        const v = validateManifest(data);
        console.log(file + ': ' + (v.ok ? 'valid' : 'INVALID') + (v.warnings.length ? ' (' + v.warnings.length + ' warnings)' : ''));
        for (const e of v.errors) console.error('  error: ' + e);
        for (const w of v.warnings) console.log('  warning: ' + w);
        if (!v.ok) failed++;
      }
      return failed ? 1 : 0;
    }
    const res = ecosystem.validateCatalog();
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return res.ok ? 0 : 1; }
    console.log('catalog validation: ' + (res.ok ? 'ok' : 'failed') + ' — ' + res.checked + ' manifests checked, ' + res.invalid.length + ' invalid, ' + res.warnings.length + ' with warnings');
    for (const x of res.invalid) console.error('  invalid ' + x.id + ': ' + x.errors.join('; '));
    for (const x of res.warnings) console.log('  warnings ' + x.id + ': ' + x.warnings.join('; '));
    for (const x of res.issues) console.error('  issue: ' + x.file + ': ' + x.error);
    return res.ok ? 0 : 1;
  }
  if (action === 'add') {
    if (!rest[1]) { console.error('usage: marina catalog add <manifest.json> [--force] [--tier community|verified]'); return 2; }
    const res = ecosystem.addLocalManifest(path.resolve(rest[1]), { force: flags.force === true, tier: typeof flags.tier === 'string' ? flags.tier : undefined, publisher: typeof flags.publisher === 'string' ? flags.publisher : undefined });
    console.log('added ' + res.id + ' to local catalog (' + res.tier + '): ' + res.path);
    return 0;
  }
  if (action === 'remove') {
    if (!rest[1]) { console.error('usage: marina catalog remove <id>'); return 2; }
    const res = ecosystem.removeLocalManifest(rest[1]);
    console.log('removed local manifest: ' + res.removed);
    return 0;
  }
  console.error('usage: marina catalog list|search [query] | show <id> | validate [file...] | add <manifest.json> [--force] | remove <id>');
  return 2;
}

function cmdEcosystem(argv) {
  const { flags, rest } = parseFlags(argv);
  const action = rest[0] || 'summary';
  if (action === 'summary' || action === 'status') {
    const { config } = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() });
    const stats = ecosystem.catalogStats({ config });
    if (flags.json) { console.log(JSON.stringify(stats, null, 2)); return 0; }
    console.log('Marina ecosystem — catalog ' + stats.catalogDir);
    console.log('  manifests: ' + stats.total + ' total (' + stats.builtin + ' built-in, ' + stats.local + ' local) | valid ' + stats.valid + ' | invalid ' + stats.invalid + ' | warnings ' + stats.warnings);
    console.log('  signatures: checked ' + stats.total + ' | signed ' + stats.signed + ' | trusted ' + stats.trusted + ' | ' + Object.entries(stats.bySignature).map(([k, v]) => k + '=' + v).join(', '));
    console.log('  tiers: ' + Object.entries(stats.byTier).map(([k, v]) => k + '=' + v).join(', '));
    console.log('  types: ' + Object.entries(stats.byType).map(([k, v]) => k + '=' + v).join(', '));
    console.log('  licenses: ' + Object.entries(stats.byLicense).map(([k, v]) => k + '=' + v).join(', '));
    if (stats.config) console.log('  configured adapters: ' + stats.config.enabled + ' enabled | ' + stats.config.enabledKnownInCatalog + ' in catalog | ' + stats.config.enabledMissingManifest.length + ' missing manifests');
    return stats.ok ? 0 : 1;
  }
  if (action === 'doctor' || action === 'check') {
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const res = runEcosystemDoctor({ config, home: getHome() });
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return res.ok ? 0 : 1; }
    console.log('Marina ecosystem doctor: ' + String(res.summary.status).toUpperCase() + ' — ' + res.summary.checks + ' checks, ' + res.summary.errors + ' error' + (res.summary.errors === 1 ? '' : 's') + ', ' + res.summary.warnings + ' warning' + (res.summary.warnings === 1 ? '' : 's'));
    for (const c of res.checks) {
      console.log((c.status === 'ok' ? 'OK   ' : (c.status === 'warn' ? 'WARN ' : 'ERROR')) + ' ' + c.title + ' — ' + c.summary);
      for (const e of c.errors) console.error('    error: ' + e);
      for (const w of c.warnings) console.log('    warning: ' + w);
    }
    return res.ok ? 0 : 1;
  }
  if (action === 'keygen') {
    let pair;
    try { pair = ecosystem.signing.generateKeyPair({ name: typeof flags.name === 'string' ? flags.name : '' }); }
    catch (e) { console.error('key generation failed: ' + e.message); return 1; }
    const prefix = path.resolve(typeof flags.out === 'string' ? flags.out : path.join(process.cwd(), 'marina-publisher'));
    const pubFile = prefix + '.public.pem';
    const privFile = prefix + '.private.pem';
    if ((fs.existsSync(pubFile) || fs.existsSync(privFile)) && flags.force !== true) { console.error('key files exist for prefix ' + prefix + ' (pass --force to overwrite)'); return 1; }
    fs.mkdirSync(path.dirname(prefix), { recursive: true });
    writeFileAtomicSync(pubFile, pair.publicKeyPem, { encoding: 'utf8', mode: 0o644 });
    writeFileAtomicSync(privFile, pair.privateKeyPem, { encoding: 'utf8', mode: 0o600 });
    console.log('generated Ed25519 publisher key ' + pair.keyId);
    console.log('public:  ' + pubFile);
    console.log('private: ' + privFile + ' (keep secret; never commit)');
    return 0;
  }
  if (action === 'trust') {
    if (!rest[1]) { console.error('usage: marina ecosystem trust <public-key.pem> [--name N]'); return 2; }
    let pem;
    try { pem = fs.readFileSync(path.resolve(rest[1]), 'utf8'); } catch (e) { console.error('cannot read public key: ' + e.message); return 1; }
    try {
      const res = ecosystem.signing.trustKey(getHome(), pem, { name: typeof flags.name === 'string' ? flags.name : '' });
      console.log((res.existed ? 'updated' : 'trusted') + ' key ' + res.keyId + (res.name ? ' (' + res.name + ')' : ''));
      return 0;
    } catch (e) { console.error('cannot trust key: ' + e.message); return 1; }
  }
  if (action === 'keys') {
    const keys = ecosystem.signing.listTrustedKeys(getHome());
    if (flags.json) { console.log(JSON.stringify({ ok: true, keys }, null, 2)); return 0; }
    if (!keys.length) { console.log('(no trusted publisher keys)'); return 0; }
    for (const k of keys) console.log(k.keyId + '  ' + (k.name || '-') + (k.builtin ? ' [built-in]' : '') + '  added ' + (k.addedAt || 'built-in'));
    return 0;
  }
  if (action === 'untrust') {
    if (!rest[1]) { console.error('usage: marina ecosystem untrust <keyId>'); return 2; }
    try { const res = ecosystem.signing.untrustKey(getHome(), rest[1]); console.log('untrusted key ' + res.removed); return 0; }
    catch (e) { console.error(e.message); return 1; }
  }
  console.error('usage: marina ecosystem [summary] [--json] | doctor [--json] | keygen [--out PREFIX] [--name N] [--force] | trust <public-key.pem> [--name N] | keys [--json] | untrust <keyId>');
  return 2;
}

async function cmdAdapter(argv) {
  const { flags, rest } = parseFlags(argv);
  const action = rest[0] || 'help';
  if (action === 'list') return cmdCatalog(['list', ...rest.slice(1)]);
  if (action === 'validate') {
    if (rest.length < 2) { console.error('usage: marina adapter validate <manifest.json...>'); return 2; }
    let failed = 0;
    for (const file of rest.slice(1)) {
      let data;
      try { data = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8')); } catch (e) { console.error(file + ': cannot read JSON: ' + e.message); failed++; continue; }
      const v = validateManifest(data);
      console.log(file + ': ' + (v.ok ? 'valid' : 'INVALID') + (v.warnings.length ? ' (' + v.warnings.length + ' warnings)' : ''));
      for (const e of v.errors) console.error('  error: ' + e);
      for (const w of v.warnings) console.log('  warning: ' + w);
      if (!v.ok) failed++;
    }
    return failed ? 1 : 0;
  }
  if (action === 'new' || action === 'create' || action === 'scaffold') {
    const id = rest[1] || (typeof flags.id === 'string' ? flags.id : '');
    if (!id) { console.error('usage: marina adapter new <id> [--type external-npm|external-pypi|remote-http|own] [--pkg P] [--out DIR] [--force]'); return 2; }
    const env = typeof flags.env === 'string' ? flags.env.split(',').map((x) => x.trim()).filter(Boolean) : [];
    const tags = typeof flags.tags === 'string' ? flags.tags.split(',').map((x) => x.trim()).filter(Boolean) : undefined;
    const scaffolded = scaffoldAdapterProject({
      id, name: typeof flags.name === 'string' ? flags.name : undefined,
      type: typeof flags.type === 'string' ? flags.type : 'external-npm',
      pkg: typeof flags.pkg === 'string' ? flags.pkg : undefined,
      version: typeof flags.version === 'string' ? flags.version : undefined,
      license: typeof flags.license === 'string' ? flags.license : undefined,
      bin: typeof flags.bin === 'string' ? flags.bin : undefined,
      url: typeof flags.url === 'string' ? flags.url : undefined,
      repo: typeof flags.repo === 'string' ? flags.repo : undefined,
      homepage: typeof flags.homepage === 'string' ? flags.homepage : undefined,
      author: typeof flags.author === 'string' ? flags.author : undefined,
      risk: typeof flags.risk === 'string' ? flags.risk : undefined,
      env, tags, notes: typeof flags.notes === 'string' ? flags.notes : undefined,
    });
    const outDir = path.resolve(typeof flags.out === 'string' ? flags.out : path.join(process.cwd(), scaffolded.manifest.id + '-adapter'));
    if (fs.existsSync(outDir) && flags.force !== true && fs.readdirSync(outDir).length) { console.error('output directory is not empty: ' + outDir + ' (pass --force to overwrite files)'); return 1; }
    for (const [rel, content] of Object.entries(scaffolded.files)) {
      const target = path.join(outDir, rel);
      if (!path.resolve(target).startsWith(outDir + path.sep) && path.resolve(target) !== outDir) throw new Error('refusing scaffold path outside output directory');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      writeFileAtomicSync(target, content, { encoding: 'utf8', mode: 0o644 });
    }
    console.log('scaffolded adapter manifest ' + scaffolded.manifest.id + ' in ' + outDir);
    console.log('files: ' + Object.keys(scaffolded.files).join(', '));
    console.log('next: marina adapter validate ' + path.join(outDir, 'manifest.json') + ' && marina catalog add ' + path.join(outDir, 'manifest.json'));
    return 0;
  }
  console.error('usage: marina adapter validate <manifest.json...> | new <id> [--type T] [--pkg P] [--out DIR] [--force]');
  return 2;
}

function cmdBundle(argv) {
  const { flags, rest } = parseFlags(argv);
  const action = rest[0] || 'help';
  if (action === 'export') {
    if (!rest[1]) { console.error('usage: marina bundle export <file> [--name N] [--force]'); return 2; }
    const { config } = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() });
    const res = bundles.exportBundle(config, rest[1], {
      name: typeof flags.name === 'string' ? flags.name : undefined,
      description: typeof flags.description === 'string' ? flags.description : undefined,
      author: typeof flags.author === 'string' ? flags.author : undefined,
      version: typeof flags.version === 'string' ? flags.version : undefined,
      force: flags.force === true,
      signKeyPem: typeof flags['sign-key'] === 'string' ? fs.readFileSync(path.resolve(flags['sign-key']), 'utf8') : undefined,
      publisher: typeof flags.publisher === 'string' ? flags.publisher : 'Marina Team',
    });
    console.log('exported bundle ' + res.bundle.id + ' (' + res.bundle.adapters + ' adapters, ' + res.bytes + ' bytes' + (res.bundle.signed ? ', signature ' + res.bundle.signatureStatus : '') + ') -> ' + res.path);
    return 0;
  }
  if (action === 'inspect') {
    if (!rest[1]) { console.error('usage: marina bundle inspect <file>'); return 2; }
    const res = bundles.inspectBundle(rest[1], { home: getHome(), requireSignature: flags['require-signature'] === true });
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return res.ok ? 0 : 1; }
    console.log(res.bundle.name + ' (' + res.bundle.id + ' v' + res.bundle.version + ') — ' + (res.ok ? 'valid' : 'INVALID') + ' — hash ' + (res.hashVerified ? 'verified' : 'unverified') + ' — signature ' + res.bundle.signatureStatus);
    console.log('adapters: ' + res.profileSummary.adapterIds.join(', '));
    console.log('mode: ' + res.profileSummary.mode + ' | context: ' + res.profileSummary.context);
    for (const e of res.errors) console.error('error: ' + e);
    for (const w of res.warnings) console.log('warning: ' + w);
    return res.ok ? 0 : 1;
  }
  if (action === 'import') {
    if (!rest[1]) { console.error('usage: marina bundle import <file> [--apply] [--config F]'); return 2; }
    const cf = typeof flags.config === 'string' ? path.resolve(flags.config) : path.join(process.cwd(), 'marina.config.json');
    if (!fs.existsSync(cf)) { console.error('no config file found at ' + cf + ' (run marina init first or pass --config)'); return 1; }
    const res = bundles.importBundle(rest[1], { configPath: cf, projectDir: process.cwd(), apply: flags.apply === true, requireSignature: flags['require-signature'] === true, home: getHome() });
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return res.ok ? 0 : 1; }
    console.log((res.applied ? 'imported' : 'preview') + ' bundle ' + res.bundle.id + ' v' + res.bundle.version + ' -> ' + cf + ' (signature ' + (res.signature ? res.signature.status : 'unsigned') + ')');
    console.log('top-level changes: ' + (res.changes.topLevel.join(', ') || '(none)'));
    console.log('adapter changes: ' + (res.changes.adapters.map((a) => a.id + ':' + a.action).join(', ') || '(none)'));
    if (!res.applied) console.log('dry-run preview — pass --apply to write config');
    for (const e of res.errors) console.error('error: ' + e);
    return res.ok ? 0 : 1;
  }
  if (action === 'sign') {
    if (!rest[1] || typeof flags.key !== 'string') { console.error('usage: marina bundle sign <file> --key <private.pem> [--out FILE] [--publisher N] [--force]'); return 2; }
    try {
      const bundle = bundles.readBundleInput(rest[1]);
      const pem = fs.readFileSync(path.resolve(flags.key), 'utf8');
      const signed = bundles.signBundle(bundle, pem, { publisher: typeof flags.publisher === 'string' ? flags.publisher : 'Marina Team' });
      const out = path.resolve(typeof flags.out === 'string' ? flags.out : rest[1]);
      if (fs.existsSync(out) && out !== path.resolve(rest[1]) && flags.force !== true) throw new Error('output file already exists: ' + out + ' (pass --force to overwrite)');
      fs.writeFileSync(out, JSON.stringify(signed, null, 2) + '\n', 'utf8');
      console.log('signed bundle ' + signed.id + ' -> ' + out);
      return 0;
    } catch (e) { console.error('bundle sign failed: ' + e.message); return 1; }
  }
  if (action === 'verify') {
    if (!rest[1]) { console.error('usage: marina bundle verify <file> [--require-signature] [--json]'); return 2; }
    let v;
    try { v = bundles.validateBundle(bundles.readBundleInput(rest[1]), { home: getHome(), requireSignature: flags['require-signature'] === true }); }
    catch (e) { console.error(e.message); return 1; }
    const sig = v.signature || { status: 'unsigned', signed: false, trusted: false, signatures: [] };
    if (flags.json) { console.log(JSON.stringify({ ok: v.ok, hashVerified: v.hashVerified, signature: sig, errors: v.errors, warnings: v.warnings }, null, 2)); return v.ok ? 0 : 1; }
    console.log('bundle: ' + (v.ok ? 'valid' : 'INVALID') + ' | hash ' + (v.hashVerified ? 'verified' : 'unverified') + ' | signature ' + sig.status);
    for (const e of v.errors) console.error('  error: ' + e);
    for (const w of v.warnings) console.log('  warning: ' + w);
    return v.ok ? 0 : 1;
  }
  console.error('usage: marina bundle export <file> [--name N] [--force] | inspect <file> | import <file> [--apply] [--config F]');
  return 2;
}

async function cmdPack(argv) {
  const { flags, rest } = parseFlags(argv);
  const action = rest[0] || 'list';
  if (action === 'sync' || action === 'remote') {
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, home: getHome() };
    let res;
    try {
      if (action === 'remote' && flags['no-cache'] !== true) {
        res = packRemote.listPackIndex(remoteOpts);
        if (!res.ok && (res.cached !== true || flags.force === true)) res = await packRemote.syncPackIndex(remoteOpts);
      } else res = await packRemote.syncPackIndex(remoteOpts);
    } catch (e) { console.error(e.message); return 1; }
    if (flags.json) { console.log(JSON.stringify({ ...res, entries: res.entries.map((e) => ({ id: e.id, name: e.name, version: e.version, author: e.author, url: e.url, sha256: e.sha256, valid: e.valid, accepted: e.accepted, envelopeOk: e.envelopeOk, errors: e.errors })) }, null, 2)); return res.ok ? 0 : 1; }
    console.log('remote pack catalog ' + res.url + (res.cached ? ' (cache)' : ' (fetched)') + ' — ' + res.entries.filter((e) => e.valid).length + ' valid, ' + res.entries.filter((e) => !e.valid).length + ' invalid' + (res.envelopeSignature ? ' | envelope: ' + res.envelopeSignature.status : '') + (res.contentHash ? ' | hash ' + res.contentHash.slice(0, 12) + '…' : ''));
    for (const e of res.entries) console.log((e.valid ? (e.accepted ? 'valid  ' : 'REJECT ') : 'INVALID') + ' ' + String(e.id).padEnd(24) + ' ' + String(e.version || '').padEnd(12) + ' ' + String(e.author || '').padEnd(16) + ' ' + String(e.url || '') + (e.valid ? '' : ' :: ' + e.errors.join('; ')));
    for (const e of res.errors || []) console.error('catalog error: ' + e);
    console.log('remote packs are not auto-installed; install one explicitly with: marina pack install-remote <id>');
    return res.ok ? 0 : 1;
  }
  if (action === 'install-remote') {
    const id = rest[1];
    if (!id) { console.error('usage: marina pack install-remote <id> [--url URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force] [--dry-run]'); return 2; }
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, dryRun: flags['dry-run'] === true, home: getHome() };
    try {
      const res = await packRemote.installRemotePack(id, remoteOpts);
      if (flags.json) { console.log(JSON.stringify(res, null, 2)); return 0; }
      console.log((res.dryRun ? 'would install' : 'installed') + ' remote pack ' + res.id + ' v' + res.version + ' — skills: ' + (res.items.skills.join(', ') || '(none)') + ' | prompts: ' + (res.items.prompts.join(', ') || '(none)') + ' | signature ' + res.signatureStatus);
      console.log('source: ' + res.installedFrom + ' | catalog: ' + res.catalogUrl);
      return 0;
    } catch (e) { console.error('pack install-remote failed: ' + e.message); return 1; }
  }
  if (action === 'outdated') {
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, home: getHome() };
    let res;
    try {
      if (flags.refresh === true) await packRemote.syncPackIndex({ ...remoteOpts, force: true });
      res = packRemote.outdatedPacks(remoteOpts);
      if (!res.ok && res.cached !== true && /cache/i.test(String(res.error || ''))) {
        await packRemote.syncPackIndex(remoteOpts);
        res = packRemote.outdatedPacks(remoteOpts);
      }
    } catch (e) { console.error(e.message); return 1; }
    if (flags.json) { console.log(JSON.stringify(res, null, 2)); return res.ok ? 0 : 1; }
    if (!res.ok) { console.error(res.error || 'remote pack catalog unavailable'); return 1; }
    if (!res.packs.length) { console.log('(no installed packs)'); return 0; }
    for (const p of res.packs) console.log(String(p.id).padEnd(24) + ' installed ' + String(p.installed || '?').padEnd(10) + ' latest ' + String(p.latest || '-').padEnd(10) + ' ' + p.status);
    return 0;
  }
  if (action === 'upgrade') {
    const id = rest[1];
    if (!id) { console.error('usage: marina pack upgrade <id> [--url URL] [--sha256 HEX] [--require-signature] [--allow-remote] [--force] [--dry-run] [--json]'); return 2; }
    let config;
    try { config = loadConfig({ config: typeof flags.config === 'string' ? flags.config : undefined, projectDir: process.cwd() }).config; }
    catch (e) { console.error('config error: ' + e.message); return 1; }
    const remoteOpts = { config, url: typeof flags.url === 'string' ? flags.url : undefined, sha256: typeof flags.sha256 === 'string' ? flags.sha256 : undefined, requireSignature: flags['require-signature'] === true, allowRemote: flags['allow-remote'] === true, force: flags.force === true, dryRun: flags['dry-run'] === true, refresh: flags.refresh === true, home: getHome() };
    try {
      const res = await packRemote.upgradeRemotePack(id, remoteOpts);
      if (flags.json) { console.log(JSON.stringify(res, null, 2)); return 0; }
      if (res.updated) console.log((res.dryRun ? 'would upgrade' : 'upgraded') + ' pack ' + res.id + ' ' + (res.previousVersion || '(not installed)') + ' -> ' + res.version + ' | signature ' + res.signatureStatus);
      else if (res.wouldUpdate) console.log('would upgrade pack ' + res.id + ' from ' + res.previousVersion + ' to ' + res.latest);
      else console.log('pack ' + res.id + ' is ' + String(res.reason || 'up-to-date') + ' (installed ' + res.version + ', latest ' + res.latest + ')');
      return 0;
    } catch (e) { console.error('pack upgrade failed: ' + e.message); return 1; }
  }
  if (action === 'inspect') {
    if (!rest[1]) { console.error('usage: marina pack inspect <id> [--json]'); return 2; }
    let v;
    try { v = packs.verifyInstalledPack(rest[1]); }
    catch (e) { console.error(e.message); return 1; }
    if (flags.json) { console.log(JSON.stringify(v, null, 2)); return v.ok ? 0 : 1; }
    console.log(v.id + (v.version ? ' v' + v.version : '') + ': ' + (v.ok ? 'OK' : 'DRIFT') + ' | signature ' + v.signatureStatus + ' | hash ' + (v.hashVerified ? 'verified' : 'MISMATCH'));
    if (v.missing.length) console.log('  missing: ' + v.missing.join(', '));
    if (v.modified.length) console.log('  modified: ' + v.modified.join(', '));
    if (v.unexpected.length) console.log('  unexpected: ' + v.unexpected.join(', '));
    for (const e of v.errors) console.error('  error: ' + e);
    for (const w of v.warnings) console.log('  warning: ' + w);
    return v.ok ? 0 : 1;
  }
  if (action === 'export') {
    if (!rest[1] || !rest[2]) { console.error('usage: marina pack export <id> <out.json> [--force] [--json]'); return 2; }
    try {
      const res = packs.exportInstalledPack(rest[1], rest[2], { force: flags.force === true });
      if (flags.json) { console.log(JSON.stringify(res, null, 2)); return 0; }
      console.log('exported pack ' + res.pack.id + ' v' + res.pack.version + ' -> ' + res.path + (res.verification.ok ? '' : ' (warning: installed files have drift; exported stored pack.json)'));
      return 0;
    } catch (e) { console.error('pack export failed: ' + e.message); return 1; }
  }
  if (action === 'validate' || action === 'verify') {
    if (!rest[1]) { console.error('usage: marina pack validate <pack.json> [--json]'); return 2; }
    let pack; let v;
    try { pack = packs.readPack(rest[1]); v = packs.validatePack(pack); }
    catch (e) { console.error(e.message); return 1; }
    const sig = v.signature || { status: 'unsigned', signed: false, trusted: false, signatures: [] };
    if (flags.json) { console.log(JSON.stringify({ ok: v.ok, id: pack.id, version: pack.version, contentHash: pack.contentHash, hashVerified: v.hashVerified, signature: sig, errors: v.errors, warnings: v.warnings, items: (pack.items || []).map((i) => ({ type: i.type, id: i.id })) }, null, 2)); return v.ok ? 0 : 1; }
    console.log(String(pack.id || '?') + ' v' + String(pack.version || '?') + ': ' + (v.ok ? 'valid' : 'INVALID') + ' | hash ' + (v.hashVerified ? 'verified' : 'MISMATCH') + ' | signature ' + sig.status + ' | items ' + ((pack.items || []).map((i) => i.type + ':' + i.id).join(', ') || '(none)'));
    for (const e of v.errors) console.error('  error: ' + e);
    for (const w of v.warnings) console.log('  warning: ' + w);
    return v.ok ? 0 : 1;
  }
  if (action === 'install') {
    if (!rest[1]) { console.error('usage: marina pack install <pack.json> [--force] [--dry-run] [--json]'); return 2; }
    try {
      const res = packs.installPack(rest[1], { force: flags.force === true, dryRun: flags['dry-run'] === true });
      if (flags.json) { console.log(JSON.stringify(res, null, 2)); return 0; }
      console.log((res.dryRun ? 'would install' : 'installed') + ' pack ' + res.id + ' v' + res.version + ' — skills: ' + (res.items.skills.join(', ') || '(none)') + ' | prompts: ' + (res.items.prompts.join(', ') || '(none)') + ' | signature ' + res.signatureStatus);
      if (res.path) console.log('path: ' + res.path);
      return 0;
    } catch (e) { console.error('pack install failed: ' + e.message); return 1; }
  }
  if (action === 'list') {
    const list = packs.listInstalledPacks();
    if (flags.json) { console.log(JSON.stringify({ ok: true, packs: list }, null, 2)); return 0; }
    if (!list.length) { console.log('(no installed packs)'); return 0; }
    for (const p of list) console.log(p.id.padEnd(24) + ' v' + String(p.version || '?').padEnd(10) + ' ' + p.signatureStatus.padEnd(10) + ' skills:' + (p.items.skills || []).length + ' prompts:' + (p.items.prompts || []).length + ' installed ' + (p.installedAt || '-'));
    return 0;
  }
  if (action === 'remove') {
    if (!rest[1]) { console.error('usage: marina pack remove <id>'); return 2; }
    try { const res = packs.removePack(rest[1]); console.log('removed pack ' + res.removed); return 0; }
    catch (e) { console.error(e.message); return 1; }
  }
  if (action === 'build') {
    const out = rest[1];
    const fromDir = typeof flags['from-dir'] === 'string' ? flags['from-dir'] : '';
    if (!out || !fromDir) { console.error('usage: marina pack build <out.json> --from-dir DIR --id I --name N [--version V] [--author A] [--description D] [--tags a,b] [--sign-key KEY] [--force]'); return 2; }
    try {
      const pack = packs.buildPackFromDirectory(fromDir, {
        id: typeof flags.id === 'string' ? flags.id : undefined,
        name: typeof flags.name === 'string' ? flags.name : undefined,
        version: typeof flags.version === 'string' ? flags.version : undefined,
        author: typeof flags.author === 'string' ? flags.author : 'Marina Team',
        description: typeof flags.description === 'string' ? flags.description : undefined,
        tags: typeof flags.tags === 'string' ? flags.tags.split(',').map((x) => x.trim()).filter(Boolean) : undefined,
      });
      let toWrite = pack;
      if (typeof flags['sign-key'] === 'string') {
        const pem = fs.readFileSync(path.resolve(flags['sign-key']), 'utf8');
        toWrite = packs.signPack(pack, pem);
        const v = packs.validatePack(toWrite);
        if (!v.ok) throw new Error(v.errors.join('; '));
      }
      const res = packs.writePackFile(toWrite, out, { force: flags.force === true });
      console.log('built pack ' + res.pack.id + ' v' + res.pack.version + ' (' + res.pack.items + ' items, hash ' + res.pack.contentHash.slice(0, 12) + '…) -> ' + res.path);
      return 0;
    } catch (e) { console.error('pack build failed: ' + e.message); return 1; }
  }
  if (action === 'sign') {
    if (!rest[1] || typeof flags.key !== 'string') { console.error('usage: marina pack sign <pack.json> --key <private.pem> [--out FILE] [--force]'); return 2; }
    try {
      const pack = packs.readPack(rest[1]);
      const v = packs.validatePack(pack);
      if (!v.ok) throw new Error('invalid pack: ' + v.errors.join('; '));
      const pem = fs.readFileSync(path.resolve(flags.key), 'utf8');
      const signed = packs.signPack(pack, pem);
      const out = path.resolve(typeof flags.out === 'string' ? flags.out : rest[1]);
      const res = packs.writePackFile(signed, out, { force: out === path.resolve(rest[1]) ? true : flags.force === true });
      console.log('signed pack ' + signed.id + ' -> ' + res.path);
      return 0;
    } catch (e) { console.error('pack sign failed: ' + e.message); return 1; }
  }
  console.error('usage: marina pack validate <pack.json> | install <pack.json> [--force] [--dry-run] | list [--json] | remove <id> | inspect <id> | export <id> <out.json> | build <out.json> --from-dir DIR --id I --name N [--sign-key KEY] | sign <pack.json> --key KEY [--out FILE] | sync|remote | install-remote <id> | outdated | upgrade <id>');
  return 2;
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1);
  try {
    switch (cmd) {
      case 'init': return await cmdInit(rest);
      case 'start': return await cmdStart(rest);
      case 'mcp': return await cmdMcp(rest);
      case 'list-tools': return await cmdListTools(rest);
      case 'search-tools': return await cmdSearchTools(rest);
      case 'call': return await cmdCall(rest);
      case 'status': return await cmdStatus(rest);
      case 'doctor': return await cmdDoctor(rest);
      case 'validate': return cmdValidate(rest);
      case 'config': return await cmdConfig(rest);
      case 'audit': return cmdAudit(rest);
      case 'install-adapters': return cmdInstallAdapters(rest);
      case 'catalog': return await cmdCatalog(rest);
      case 'ecosystem': return cmdEcosystem(rest);
      case 'adapter': return cmdAdapter(rest);
      case 'bundle': return cmdBundle(rest);
      case 'pack': return await cmdPack(rest);
      case 'lsp': return await cmdLsp(rest);
      case 'project': return cmdProject(rest);
      case 'mode': return cmdMode(rest);
      case 'context': return cmdContext(rest);
      case 'export': {
        if (rest[0] === 'opencode') return cmdExport(rest.slice(1));
        if (rest[0] === 'claude') return cmdExportClaude(rest.slice(1));
        if (rest[0] === 'generic') return cmdExportGeneric();
        console.error('usage: marina export opencode|claude [--out file]   |   marina export generic');
        return 2;
      }
      case '--version': case '-v': console.log(VERSION); return 0;
      case '--help': case '-h': case 'help': case undefined: usage(); return cmd ? 0 : 2;
      default: console.error('Unknown command: ' + cmd); usage(); return 2;
    }
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (process.env.MARINA_DEBUG === '1' && e && e.stack) console.error('[marina] ' + e.stack);
    else console.error('[marina] ' + msg);
    return 1;
  }
}

main().then((code) => { process.exitCode = code; });
