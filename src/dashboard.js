'use strict';
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const audit = require('./audit');
const toolNames = require('./toolNames');
const presets = require('./presets');
const projects = require('./projects');
const memory = require('./own/memory');
const { loadConfig, defaultConfig, validateConfig, globalConfigPath, getHome } = require('./config');
const { Marina } = require('./router');
const { buildConfigGuide } = require('./guide');
const { buildAdvancedStats } = require('./stats');
const { runLspInstall } = require('./lspInstall');
const { recipeIdsForLanguage, RECIPES } = require('./lsp');
const { buildContextExport, applyContextExport, recipeForContext } = require('./contextExport');
const { listCatalog, catalogStats, inspectCatalogEntry, validateCatalog, removeLocalManifest } = require('./ecosystem');
const { listTrustedKeys, trustKey, untrustKey } = require('./signing');
const { listInstalledPacks, verifyInstalledPack, removePack } = require('./packs');
const { listPackIndex, outdatedPacks, upgradeRemotePack, installRemotePack, syncPackIndex, allowRemotePacks, resolvePackIndexUrl } = require('./packRemote');
const { outdatedManifests, upgradeRemoteManifest, listRemoteCatalog, installRemoteManifest, syncRemoteCatalog, allowRemoteCatalog, resolveRemoteUrls } = require('./catalogRemote');
const { runEcosystemDoctor } = require('./ecosystemDoctor');
const { settingsForRecipe } = require('./lspSettings');
const { getManualGuide, buildInstallGuide, annotateGuide } = require('./lspManualGuides');
const { runShellCommand } = require('./lspRun');
const { writeFileAtomicSync } = require('./atomicWrite');
const { removeProjectSpecKit } = require('./specKitCleanup');

function detectedOsName() {
  return process.platform === 'win32' ? 'windows' : (process.platform === 'darwin' ? 'macos' : 'linux');
}
const pkg = require('../package.json');
const bundles = require('./bundles');

const { PAGE } = require('./dashboardPage');
const DASHBOARD_SCRIPT_MATCH = PAGE.match(/<script>([\s\S]*?)<\/script>/);
function withToolConfirm(args, body) {
  const out = { ...(args || {}) };
  if (body && body.confirm === true) out.__confirm = true;
  return out;
}

function specKitProjectMismatch(marina, body) {
  if (!body || typeof body.projectDir !== 'string' || !body.projectDir.trim()) return null;
  const want = path.resolve(body.projectDir);
  const actual = path.resolve(String(marina.projectDir || ''));
  const norm = (p) => ((process.platform === 'win32' || process.platform === 'darwin') ? p.toLowerCase() : p);
  if (norm(want) === norm(actual)) return null;
  return 'Project changed: this page was loaded for ' + want + ' but the active project is now ' + actual + '. Refresh the page before continuing - Spec Kit actions only run in the active project.';
}

function specKitRealRoot(marina) {
  const projectDir = path.resolve(String(marina.projectDir || ''));
  const specRoot = path.join(projectDir, '.specify');
  const rootResolved = path.resolve(specRoot);
  const norm = (p) => ((process.platform === 'win32' || process.platform === 'darwin') ? String(p).toLowerCase() : String(p));
  let realProject;
  try { realProject = fs.realpathSync(projectDir); } catch (_) { realProject = projectDir; }
  const expectedRoot = path.join(realProject, '.specify');
  let realRoot;
  try { realRoot = fs.realpathSync(rootResolved); }
  catch (e) {
    if (e && e.code === 'ENOENT') return { ok: false, code: 400, error: 'Spec Kit workspace is not initialized (run spec_kit_init first)' };
    return { ok: false, code: 400, error: e && e.message ? e.message : String(e) };
  }
  const nReal = norm(realRoot);
  const nExpected = norm(expectedRoot);
  if (nReal !== nExpected && !nReal.startsWith(nExpected + path.sep)) {
    return { ok: false, code: 400, error: 'path escapes the .specify directory (symlinked .specify)' };
  }
  return { ok: true, specRoot, rootResolved, realRoot, realProject, expectedRoot, norm };
}

function specKitInsideRealRoot(realRoot, targetPath, norm) {
  const nRoot = norm(realRoot);
  const nTarget = norm(path.resolve(targetPath));
  return nTarget === nRoot || nTarget.startsWith(nRoot + path.sep);
}

function parseBundleBody(body) {
  const raw = body && body.bundle;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try { return JSON.parse(raw); } catch (e) { throw new Error('invalid bundle JSON: ' + (e && e.message ? e.message : String(e))); }
  }
  throw new Error('bundle must be a JSON object (paste the bundle JSON text)');
}

function publicRemoteCatalogEntries(entries) {
  return (entries || []).map((e) => e && e.summary ? {
    id: e.id, name: e.summary.name, type: e.summary.type, tier: e.summary.tier, license: e.summary.license, risk: e.summary.risk,
    version: e.summary.version, pkg: e.summary.pkg, signatureStatus: e.summary.signatureStatus, signed: e.summary.signed, trusted: e.summary.trusted,
    sourceName: e.sourceName || null, sourceUrl: e.sourceUrl || null, valid: e.valid, accepted: e.accepted, envelopeOk: e.envelopeOk, errors: e.errors,
  } : { id: e && e.id, valid: e && e.valid, accepted: e && e.accepted, errors: (e && e.errors) || [] });
}

const DASHBOARD_CSP = "default-src 'self'; script-src 'self'" + (DASHBOARD_SCRIPT_MATCH ? " 'sha256-" + require('node:crypto').createHash('sha256').update(DASHBOARD_SCRIPT_MATCH[1], 'utf8').digest('base64') + "'" : " 'unsafe-inline'") + "; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";

function readBody(req, max = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let done = false;
    const fail = (err) => { if (done) return; done = true; reject(err); };
    const declared = req.headers && req.headers['content-length'];
    if (declared != null && /^\d+$/.test(String(declared)) && Number(declared) > max) {
      const err = new Error('body too large'); err.statusCode = 413; fail(err);
      try { req.resume(); } catch (_) { /* ignore */ }
      return;
    }
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > max) {
        const err = new Error('body too large'); err.statusCode = 413; fail(err);
        try { req.resume(); } catch (_) { /* ignore */ }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (done) return; done = true; resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', (e) => { if (done) return; done = true; reject(e); });
    req.on('aborted', () => { if (done) return; done = true; const e = new Error('request aborted'); e.statusCode = 400; reject(e); });
    req.on('close', () => { if (done || req.complete) return; done = true; const e = new Error('request closed before body completed'); e.statusCode = 400; reject(e); });
  });
}

const SENSITIVE_CONFIG_KEY_RE = /(password|passwd|secret|token|api[_-]?key|authorization|cookie|private[_-]?key|access[_-]?key|session[_-]?id)/i;
// Credentialed URLs (scheme://user:password@host) under innocuous keys (url,
// database, ...) must not leak through config views either.
const CRED_URL_TEST_RE = /[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/;
const CRED_URL_SCRUB_RE = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/g;
function redactConfigForView(cfg) {
  const source = JSON.parse(JSON.stringify(cfg || {}));
  if (source.secrets) {
    source.secrets = { files: Array.isArray(source.secrets.files) ? source.secrets.files : [] };
  }
  const mask = (value, parentKey) => {
    if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v.replace(CRED_URL_SCRUB_RE, '$1[redacted]@') : mask(v, parentKey)));
    if (!value || typeof value !== 'object') return value;
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (parentKey === 'envVars') { out[k] = '[redacted]'; continue; }
      if (parentKey === '' && k === 'secrets') {
        out[k] = { files: Array.isArray(v && v.files) ? v.files : [] };
        continue;
      }
      if (parentKey === 'headers' && SENSITIVE_CONFIG_KEY_RE.test(k)) { out[k] = '[redacted]'; continue; }
      if (SENSITIVE_CONFIG_KEY_RE.test(k)) { out[k] = '[redacted]'; continue; }
      // Whole-value redaction for credentialed URLs so mergeRedactedConfig can
      // restore the real value when the UI saves an unchanged "[redacted]".
      if (typeof v === 'string' && CRED_URL_TEST_RE.test(v)) { out[k] = '[redacted]'; continue; }
      out[k] = mask(v, k);
    }
    return out;
  };
  return mask(source, '');
}

/** When saving edited config, keep existing secret envVars wherever the UI sent "[redacted]". */
function mergeRedactedConfig(existing, incoming) {
  if (incoming === '[redacted]') return existing !== undefined ? existing : undefined;
  if (Array.isArray(incoming)) return incoming;
  if (incoming && typeof incoming === 'object') {
    const ex = existing && typeof existing === 'object' && !Array.isArray(existing) ? existing : {};
    const out = {};
    for (const [k, v] of Object.entries(incoming)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const mv = mergeRedactedConfig(ex[k], v);
      if (mv !== undefined) out[k] = mv;
    }
    return out;
  }
  return incoming;
}

function parseHostHeader(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s || /[\s/@\\]/.test(s)) return null;
  try {
    const u = new URL('http://' + s);
    if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
    return { raw: s, host: u.host.toLowerCase(), hostname: u.hostname.toLowerCase().replace(/^\[|\]$/g, '') };
  } catch (_) { return null; }
}
function isLoopbackHostname(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1') return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && m.slice(1).every((x) => Number(x) <= 255);
}
/** Resolve a write target inside the project, following symlinks on the nearest existing ancestor. Fails closed. */
function resolveInsideProject(projectDir, out) {
  const deny = () => { throw new Error('out must stay inside projectDir'); };
  const root = path.resolve(projectDir);
  const resolved = path.resolve(root, out);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) deny();
  let rootReal;
  try { rootReal = fs.realpathSync(root); } catch (_) { deny(); }
  const realLenient = (absTarget, depth) => {
    // Real path of absTarget's nearest existing ancestor plus the remaining
    // suffix, resolving symlink components (incl. broken ones) along the way.
    const d = depth || 0;
    let cur = absTarget;
    const suffix = [];
    for (;;) {
      let lst = null;
      try { lst = fs.lstatSync(cur); } catch (_) { lst = null; }
      if (lst) {
        if (lst.isSymbolicLink()) {
          if (d > 10) deny();
          let linkTarget;
          try { linkTarget = fs.readlinkSync(cur); } catch (_) { deny(); }
          // Resolve relative links against the REAL parent (lexical parent may
          // itself traverse symlinks at different depths - depth-trick escape).
          const parentReal = realLenient(path.dirname(cur), d + 1);
          const realLink = realLenient(path.resolve(parentReal, linkTarget), d + 1);
          return suffix.length ? path.join(realLink, ...suffix) : realLink;
        }
        let realCur;
        try { realCur = fs.realpathSync(cur); } catch (_) { deny(); }
        return suffix.length ? path.join(realCur, ...suffix) : realCur;
      }
      suffix.unshift(path.basename(cur));
      const parent = path.dirname(cur);
      if (parent === cur) deny();
      cur = parent;
    }
  };
  // Walk up to the nearest component that exists under lstat (a broken symlink
  // still counts: writing through it would escape to its target).
  let cur = resolved;
  const suffix = [];
  for (;;) {
    let lst = null;
    try { lst = fs.lstatSync(cur); } catch (e) { if (!e || e.code !== 'ENOENT') deny(); }
    if (lst) {
      if (lst.isSymbolicLink()) {
        let linkTarget;
        try { linkTarget = fs.readlinkSync(cur); } catch (_) { deny(); }
        const parentReal = realLenient(path.dirname(cur));
        const absLink = path.resolve(parentReal, linkTarget);
        const realLink = realLenient(absLink);
        const finalTarget = suffix.length ? path.join(realLink, ...suffix) : realLink;
        if (finalTarget !== rootReal && !finalTarget.startsWith(rootReal + path.sep)) deny();
        // A symlink resolving to an in-project hardlink shares an inode with the
        // outside file: refuse it like a direct hardlinked target.
        if (!suffix.length) {
          let targetLst = null;
          try { targetLst = fs.lstatSync(finalTarget); } catch (_) { targetLst = null; }
          if (targetLst && targetLst.isFile() && targetLst.nlink > 1) deny();
        }
        return resolved;
      }
      if (!suffix.length && lst.isFile() && lst.nlink > 1) deny(); // hardlinked target: writing would truncate an outside inode
      let realCur;
      try { realCur = fs.realpathSync(cur); } catch (_) { deny(); }
      const finalTarget = suffix.length ? path.join(realCur, ...suffix) : realCur;
      if (finalTarget !== rootReal && !finalTarget.startsWith(rootReal + path.sep)) deny();
      return resolved;
    }
    suffix.unshift(path.basename(cur));
    const parent = path.dirname(cur);
    if (parent === cur) deny();
    cur = parent;
  }
}

function startDashboard(initialMarina, opts = {}) {
  let marina = initialMarina;
  const host = opts.host || (marina.config.dashboard && marina.config.dashboard.host) || '127.0.0.1';
  const port = Number(opts.port != null ? opts.port : (marina.config.dashboard && marina.config.dashboard.port) || 4310);
  const token = opts.token || (marina.config.dashboard && marina.config.dashboard.token) || process.env.MARINA_DASHBOARD_TOKEN || null;
  const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  const LOGIN_HOSTS = LOOPBACK_HOSTS;
  const loopbackBind = isLoopbackHostname(String(host).toLowerCase()) || LOGIN_HOSTS.has(String(host).toLowerCase());
  if (!loopbackBind && !token && process.env.MARINA_ALLOW_INSECURE_DASHBOARD !== '1') {
    throw new Error('Refusing to bind the Marina dashboard to non-loopback host "' + host + '" without a token. '
      + 'Set MARINA_DASHBOARD_TOKEN (or dashboard.token / --token), or set MARINA_ALLOW_INSECURE_DASHBOARD=1 to override on a trusted network.');
  }
  const crypto = require('node:crypto');
  const startedAt = Date.now();
  let calls = 0; let errors = 0;
  const log = opts.log || ((s) => process.stderr.write(s + '\n'));
  const writeLocks = new Map();
  function withWriteLock(key, fn) {
    const prev = writeLocks.get(key) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(() => undefined, () => undefined);
    writeLocks.set(key, tail);
    tail.finally(() => { if (writeLocks.get(key) === tail) writeLocks.delete(key); });
    return run;
  }
  let shutdownPromise = null;
  let closedResolve;
  const closed = new Promise((r) => { closedResolve = r; });
  const shutdownInternal = (notify) => {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return; finished = true;
        try { marina.stop(); } catch (_) { /* ignore */ }
        if (notify && typeof opts.onShutdown === 'function') { try { opts.onShutdown(); } catch (_) { /* ignore */ } }
        try { closedResolve(); } catch (_) { /* ignore */ }
        resolve();
      };
      try { server.close(done); } catch (_) { done(); }
      if (typeof server.closeAllConnections === 'function') { try { server.closeAllConnections(); } catch (_) { /* ignore */ } }
    });
    return shutdownPromise;
  };
  const pageCookieName = 'marina_dashboard_page';
  const pageCookieValue = token ? crypto.createHash('sha256').update('marina-page:' + token, 'utf8').digest('hex') : '';
  function getCookie(req, name) {
    const raw = String((req.headers && req.headers.cookie) || '');
    for (const part of raw.split(';')) {
      const idx = part.indexOf('=');
      if (idx < 0) continue;
      if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
    }
    return '';
  }
  const tokenOk = (req, u) => {
    if (!token) return true;
    const isPage = req.method === 'GET' && u.pathname === '/';
    const queryToken = isPage ? (u.searchParams.get('token') || '') : '';
    const supplied = String(req.headers['x-marina-token'] || queryToken || '');
    const a = crypto.createHash('sha256').update(supplied, 'utf8').digest();
    const b = crypto.createHash('sha256').update(String(token), 'utf8').digest();
    let ok = false;
    try { ok = crypto.timingSafeEqual(a, b); } catch (_) { ok = false; }
    if (ok) return true;
    if (isPage) {
      const cookieVal = getCookie(req, pageCookieName);
      if (cookieVal) {
        const ca = crypto.createHash('sha256').update(cookieVal, 'utf8').digest();
        const cb = crypto.createHash('sha256').update(pageCookieValue, 'utf8').digest();
        try { if (crypto.timingSafeEqual(ca, cb)) return true; } catch (_) { /* ignore */ }
      }
    }
    return false;
  };
  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => {
      const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
      res.writeHead(code, {
        'content-type': typeof obj === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
        'content-security-policy': DASHBOARD_CSP,
      });
      res.end(body);
    };
    const hostParsed = parseHostHeader(req.headers.host);
    if (!hostParsed) return send(400, { ok: false, error: 'bad request: invalid or missing Host header' });
    if (loopbackBind && !isLoopbackHostname(hostParsed.hostname)) {
      return send(403, { ok: false, error: 'Host header is not allowed for a loopback dashboard' });
    }
    const rawUrl = String(req.url || '/');
    if (!rawUrl.startsWith('/') || rawUrl.startsWith('//') || /[\r\n\t\0]/.test(rawUrl)) return send(400, { ok: false, error: 'bad request: invalid request target' });
    let u;
    try { u = new URL(rawUrl, 'http://' + hostParsed.host); }
    catch (_) { return send(400, { ok: false, error: 'bad request: invalid URL or Host header' }); }
    if (!tokenOk(req, u)) {
      res.writeHead(401, {
        'content-type': 'application/json; charset=utf-8', 'www-authenticate': 'MarinaToken', 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      });
      return res.end(JSON.stringify({ ok: false, error: 'unauthorized: supply x-marina-token header' }));
    }
    const method = String(req.method || 'GET').toUpperCase();
    const safeMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
    if (!safeMethod) {
      const originHeader = req.headers.origin;
      if (originHeader !== undefined) {
        let originHost = null;
        try {
          const ou = new URL(String(originHeader));
          if (ou.protocol === 'http:' || ou.protocol === 'https:') originHost = ou.host.toLowerCase();
        } catch (_) { originHost = null; }
        if (!originHost || originHost !== hostParsed.host) return send(403, { ok: false, error: 'Origin not allowed' });
      } else if (req.headers.referer) {
        let refHost = null;
        try {
          const ru = new URL(String(req.headers.referer));
          if (ru.protocol === 'http:' || ru.protocol === 'https:') refHost = ru.host.toLowerCase();
        } catch (_) { refHost = null; }
        if (!refHost || refHost !== hostParsed.host) return send(403, { ok: false, error: 'Referer not allowed' });
      }
      const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return send(403, { ok: false, error: 'cross-site request blocked' });
      const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (ct !== 'application/json' && !/^application\/[a-z0-9.+-]+\+json$/.test(ct)) {
        return send(415, { ok: false, error: 'content-type must be application/json' });
      }
    }
    try {
      if (req.method === 'GET' && u.pathname === '/') {
        if (token) res.setHeader('set-cookie', pageCookieName + '=' + pageCookieValue + '; HttpOnly; SameSite=Strict; Path=/' + (process.env.MARINA_DASHBOARD_SECURE_COOKIE === '1' ? '; Secure' : ''));
        res.setHeader('cache-control', 'no-store');
        return send(200, PAGE);
      }
      if (req.method === 'GET' && u.pathname === '/api/status') {
        const cc = marina.currentConfigInfo(pkg.version);
        cc.globalConfigPath = globalConfigPath();
        return send(200, {
          ok: true, version: pkg.version, projectDir: marina.projectDir, adapters: marina.status(), policy: marina.config.policy || {},
          stats: { calls, errors, uptimeSec: Math.floor((Date.now() - startedAt) / 1000) },
          resources: marina.listResources().length, prompts: marina.listPrompts().length,
          mode: marina.getMode(), activeModes: marina.getActiveModes ? marina.getActiveModes() : [marina.getMode()], context: marina.getContext(), toolsDisabled: (marina.config.tools && marina.config.tools.disabled || []).length,
          memoryNotes: memory.listNoteSummaries().length,
          currentConfig: cc,
          globalConfigPath: globalConfigPath(),
        });
      }
      if (req.method === 'GET' && u.pathname === '/api/stats/advanced') {
        const addr = server.address();
        const adv = buildAdvancedStats(marina, {
          host, port: addr && typeof addr === 'object' ? addr.port : port, startedAt, calls, errors,
          globalConfigPath: globalConfigPath(),
        });
        if (typeof marina.getTokenStats === 'function') adv.tokens = marina.getTokenStats();
        return send(200, adv);
      }
      if (req.method === 'GET' && u.pathname === '/api/stats/tokens') {
        const stats = typeof marina.getTokenStats === 'function' ? marina.getTokenStats() : aggregateTokenEntries([], { source: 'live' });
        return send(200, { ok: true, ...stats });
      }
      if (req.method === 'POST' && u.pathname === '/api/stats/tokens/clear') {
        const stats = typeof marina.clearTokenStats === 'function' ? marina.clearTokenStats() : aggregateTokenEntries([], { source: 'live' });
        return send(200, { ok: true, cleared: true, ...stats });
      }
      const appSettingsPayload = () => {
        const dcfg = marina.config.dashboard || {};
        const acfg = marina.config.audit || {};
        let auditFiles = 0; let auditBytes = 0;
        try {
          const adir = audit.auditDir();
          for (const f of fs.readdirSync(adir)) {
            if (!/^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) continue;
            auditFiles++;
            try { auditBytes += fs.statSync(path.join(adir, f)).size; } catch (_) { /* ignore */ }
          }
        } catch (_) { /* ignore */ }
        let projectMemoryFiles = 0;
        try { projectMemoryFiles = memory.listProjectMemories(marina.projectDir).entries.length; } catch (_) { /* ignore */ }
        const adapters = marina.status();
        return {
          dashboard: {
            host: dcfg.host || '127.0.0.1',
            port: Number.isFinite(Number(dcfg.port)) && Number(dcfg.port) > 0 ? Number(dcfg.port) : 4310,
            autoOpen: dcfg.autoOpen === true,
            popup: dcfg.popup !== false,
            navHighlight: dcfg.navHighlight === 'click' ? 'click' : 'scroll',
            tokenSet: Boolean(token),
          },
          audit: {
            enabled: marina.auditEnabled !== false,
            maxPreviewChars: Number.isFinite(Number(acfg.maxPreviewChars)) ? Number(acfg.maxPreviewChars) : 300,
          },
          defaults: {
            context: marina.getContext(),
            modes: marina.getActiveModes(),
            fileEncoding: marina.getFileEncoding(),
            languageServersAuto: marina.config.languageServersAuto !== false,
          },
          storage: {
            home: getHome(),
            globalConfigPath: globalConfigPath(),
            projectConfigPath: marina.configPath || null,
            auditDir: audit.auditDir(),
            auditFiles,
            auditBytes,
            globalMemoryNotes: memory.listNoteSummaries().length,
            projectMemoryFiles,
            tools: marina.listTools().length,
            adaptersReady: adapters.filter((a) => a.status === 'ready').length,
            adaptersTotal: adapters.length,
          },
        };
      };
      if (req.method === 'GET' && u.pathname === '/api/app-settings') {
        return send(200, { ok: true, ...appSettingsPayload() });
      }
      if (req.method === 'POST' && u.pathname === '/api/app-settings') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, { ok: false, error: 'settings object is required' });
        const d = body.dashboard || {};
        const au = body.audit || {};
        const bad = (msg) => send(400, { ok: false, error: msg });
        if (body.dashboard !== undefined && (!body.dashboard || typeof body.dashboard !== 'object' || Array.isArray(body.dashboard))) return bad('dashboard must be an object');
        if (body.audit !== undefined && (!body.audit || typeof body.audit !== 'object' || Array.isArray(body.audit))) return bad('audit must be an object');
        // Validate everything before mutating anything.
        let newHost; let newPort;
        if (d.host !== undefined) {
          newHost = String(d.host || '').trim();
          if (!/^[A-Za-z0-9._:\[\]-]{1,253}$/.test(newHost)) return bad('dashboard.host is invalid');
        }
        if (d.port !== undefined) {
          if (typeof d.port !== 'number') return bad('dashboard.port must be a number');
          newPort = d.port;
          if (!Number.isInteger(newPort) || newPort < 1 || newPort > 65535) return bad('dashboard.port must be an integer 1-65535');
        }
        for (const k of ['autoOpen', 'popup']) if (d[k] !== undefined && typeof d[k] !== 'boolean') return bad('dashboard.' + k + ' must be true or false');
        if (d.navHighlight !== undefined && d.navHighlight !== 'scroll' && d.navHighlight !== 'click') return bad('dashboard.navHighlight must be "scroll" or "click"');
        if (au.enabled !== undefined && typeof au.enabled !== 'boolean') return bad('audit.enabled must be true or false');
        let newMaxPreview;
        if (au.maxPreviewChars !== undefined) {
          if (typeof au.maxPreviewChars !== 'number') return bad('audit.maxPreviewChars must be a number');
          newMaxPreview = au.maxPreviewChars;
          if (!Number.isInteger(newMaxPreview) || newMaxPreview < 0 || newMaxPreview > 5000) return bad('audit.maxPreviewChars must be an integer 0-5000');
        }
        let newEncoding;
        if (body.fileEncoding !== undefined) {
          if (typeof body.fileEncoding !== 'string') return bad('fileEncoding must be a string');
          newEncoding = body.fileEncoding.trim();
          if (!newEncoding || newEncoding.length > 40) return bad('fileEncoding must be a non-empty string (max 40 chars)');
          if (!Buffer.isEncoding(newEncoding)) return bad('fileEncoding is not supported by Node: ' + newEncoding);
        }
        if (body.languageServersAuto !== undefined && typeof body.languageServersAuto !== 'boolean') return bad('languageServersAuto must be true or false');
        if (body.modes !== undefined && !Array.isArray(body.modes)) return bad('modes must be an array');
        if (body.modes !== undefined) {
          if (!body.modes.length) return bad('modes must be a non-empty array');
          const knownModeIds = new Set(presets.MODES.map((m) => m.id));
          for (const m of body.modes) if (typeof m !== 'string' || !knownModeIds.has(m)) return bad('unknown mode: ' + m + ' (available: ' + [...knownModeIds].join(', ') + ')');
        }
        if (body.context !== undefined) {
          if (typeof body.context !== 'string') return bad('context must be a string');
          const ctxId = body.context;
          if (!presets.getContexts().some((c) => c.id === ctxId)) return bad('unknown context: ' + ctxId);
        }
        const restartRequired = [];
        const appliedLive = [];
        const touchedKeys = ['dashboard', 'audit', 'fileEncoding', 'languageServersAuto', 'context', 'mode', 'modes'];
        const configSnapshot = {};
        for (const k of touchedKeys) configSnapshot[k] = marina.config ? marina.config[k] : undefined;
        let requestPersisted = false;
        const prevLegacySnapshot = marina._legacyPromptEnabledSnapshot ? new Set(marina._legacyPromptEnabledSnapshot) : null;
        const prevLegacyAdapters = marina._legacySnapshotAdapters ? new Set(marina._legacySnapshotAdapters) : null;
        const auditEnabledSnapshot = marina.auditEnabled;
        try {
          // Context/modes first (validated; persistence deferred to the single
          // write below so a failure cannot leave file/memory half-applied).
          if (body.context !== undefined) { marina.setContext(body.context, { persist: false }); appliedLive.push('defaults.context'); }
          if (body.modes !== undefined) { marina.setModes(body.modes, { persist: false }); appliedLive.push('defaults.modes'); }
          if (newHost !== undefined) {
            marina.config.dashboard = { ...(marina.config.dashboard || {}), host: newHost };
            if (newHost.toLowerCase() !== String(host).toLowerCase()) restartRequired.push('dashboard.host');
            else appliedLive.push('dashboard.host');
          }
          if (newPort !== undefined) {
            marina.config.dashboard = { ...(marina.config.dashboard || {}), port: newPort };
            if (newPort !== Number(port)) restartRequired.push('dashboard.port');
            else appliedLive.push('dashboard.port');
          }
          if (d.autoOpen !== undefined) { marina.config.dashboard = { ...(marina.config.dashboard || {}), autoOpen: d.autoOpen }; appliedLive.push('dashboard.autoOpen'); }
          if (d.popup !== undefined) { marina.config.dashboard = { ...(marina.config.dashboard || {}), popup: d.popup }; appliedLive.push('dashboard.popup'); }
          if (d.navHighlight !== undefined) { marina.config.dashboard = { ...(marina.config.dashboard || {}), navHighlight: d.navHighlight }; appliedLive.push('dashboard.navHighlight'); }
          if (au.enabled !== undefined) { marina.auditEnabled = au.enabled; marina.config.audit = { ...(marina.config.audit || {}), enabled: au.enabled }; appliedLive.push('audit.enabled'); }
          if (newMaxPreview !== undefined) { marina.config.audit = { ...(marina.config.audit || {}), maxPreviewChars: newMaxPreview }; appliedLive.push('audit.maxPreviewChars'); }
          if (newEncoding !== undefined) { marina.config.fileEncoding = newEncoding; appliedLive.push('fileEncoding'); }
          if (body.languageServersAuto !== undefined) { marina.config.languageServersAuto = body.languageServersAuto; appliedLive.push('languageServersAuto'); }
          const needsPersist = newHost !== undefined || newPort !== undefined || d.autoOpen !== undefined || d.popup !== undefined || d.navHighlight !== undefined
            || au.enabled !== undefined || newMaxPreview !== undefined || newEncoding !== undefined || body.languageServersAuto !== undefined
            || body.context !== undefined || body.modes !== undefined;
          if (needsPersist && marina.configPath) {
            const persisted = marina._persistConfig((raw) => {
              if (newHost !== undefined || newPort !== undefined || d.autoOpen !== undefined || d.popup !== undefined || d.navHighlight !== undefined) raw.dashboard = marina.config.dashboard;
              if (au.enabled !== undefined || newMaxPreview !== undefined) raw.audit = marina.config.audit;
              if (newEncoding !== undefined) raw.fileEncoding = newEncoding;
              if (body.languageServersAuto !== undefined) raw.languageServersAuto = body.languageServersAuto;
              if (body.context !== undefined) raw.context = marina.config.context;
              if (body.modes !== undefined) { raw.mode = marina.config.mode; raw.modes = marina.config.modes; }
            });
            if (!persisted) throw new Error('failed to persist app settings to config file');
            requestPersisted = true;
          }
        } catch (e) {
          // Roll back in-memory config (in place, preserving object identity for
          // adapters that captured the config reference) and the persisted keys.
          for (const k of touchedKeys) {
            if (configSnapshot[k] === undefined) delete marina.config[k]; else marina.config[k] = configSnapshot[k];
          }
          marina.auditEnabled = auditEnabledSnapshot;
          marina._legacyPromptEnabledSnapshot = prevLegacySnapshot;
          marina._legacySnapshotAdapters = prevLegacyAdapters;
          let rollbackOk = true;
          if (requestPersisted && marina.configPath) {
            // Single-persist design: the file only changed if our own persist
            // succeeded, so only then roll file namespaces back — and only the
            // ones this request actually wrote (never clobber external edits).
            try {
              rollbackOk = marina._persistConfig((raw) => {
                const restoreKey = (k) => { if (configSnapshot[k] === undefined) delete raw[k]; else raw[k] = configSnapshot[k]; };
                if (newHost !== undefined || newPort !== undefined || d.autoOpen !== undefined || d.popup !== undefined || d.navHighlight !== undefined) restoreKey('dashboard');
                if (au.enabled !== undefined || newMaxPreview !== undefined) restoreKey('audit');
                if (newEncoding !== undefined) restoreKey('fileEncoding');
                if (body.languageServersAuto !== undefined) restoreKey('languageServersAuto');
                if (body.context !== undefined) restoreKey('context');
                if (body.modes !== undefined) { restoreKey('mode'); restoreKey('modes'); }
              });
            } catch (_) { rollbackOk = false; }
          }
          const persistFailed = (e && e.message && e.message.includes('persist')) || !rollbackOk;
          return send(persistFailed ? 500 : 400, { ok: false, error: e.message, rollbackFailed: !rollbackOk });
        }
        if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'app_settings_update', status: 'ok' });
        return send(200, { ok: true, ...appSettingsPayload(), restartRequired, appliedLive });
      }
      if (req.method === 'GET' && u.pathname === '/api/config/guide') {
        return send(200, {
          ok: true,
          guide: buildConfigGuide({
            version: pkg.version, projectDir: marina.projectDir, configPath: marina.configPath,
            globalConfigPath: globalConfigPath(), config: marina.config,
          }),
          paths: { projectConfig: marina.configPath || null, globalConfig: globalConfigPath() },
        });
      }
      if (req.method === 'GET' && u.pathname === '/api/config/global') {
        const gp = globalConfigPath();
        let exists = false; let raw = null;
        if (fs.existsSync(gp)) {
          exists = true;
          try { raw = JSON.parse(fs.readFileSync(gp, 'utf8')); }
          catch (e) { return send(400, { ok: false, error: 'Global config is not valid JSON: ' + e.message }); }
        }
        const cfg = raw || defaultConfig(marina.projectDir);
        return send(200, { ok: true, path: gp, exists, config: redactConfigForView(cfg) });
      }
      if (req.method === 'POST' && u.pathname === '/api/config/global') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.config !== 'object' || body.config === null || Array.isArray(body.config)) return send(400, { ok: false, error: 'config object is required' });
        const gp = globalConfigPath();
        const saved = await withWriteLock('config-save:' + path.resolve(gp), async () => {
          let existing = null;
          if (fs.existsSync(gp)) {
            try { existing = JSON.parse(fs.readFileSync(gp, 'utf8')); }
            catch (e) { return { status: 400, body: { ok: false, error: 'Existing global config is not valid JSON: ' + e.message } }; }
          }
          const merged = mergeRedactedConfig(existing || {}, body.config);
          const v = validateConfig(merged);
          if (!v.ok) return { status: 400, body: { ok: false, error: 'Invalid global config: ' + v.errors.join('; '), errors: v.errors } };
          try {
            writeFileAtomicSync(gp, JSON.stringify(merged, null, 2) + '\n', { encoding: 'utf8' });
          } catch (e) { return { status: 400, body: { ok: false, error: 'Could not write global config: ' + e.message } }; }
          return { status: 200, body: { ok: true, merged } };
        });
        if (saved.status !== 200) return send(saved.status, saved.body);
        const merged = saved.body.merged;
        let applied = false; let note = ''; let reloadError = null;
        const activeIsGlobal = !marina.configPath || path.resolve(marina.configPath).toLowerCase() === path.resolve(gp).toLowerCase();
        if (activeIsGlobal) {
          try {
            const activeDir = marina.projectDir;
            const nextCfg = loadConfig({ config: gp, projectDir: activeDir }).config;
            nextCfg.projectDir = activeDir;
            const newM = new Marina(nextCfg, { projectDir: activeDir, configPath: gp, log });
            await newM.init();
            const old = marina;
            marina = newM;
            try { old.stop(); } catch (_) { /* ignore */ }
            applied = true;
          } catch (e) { reloadError = e.message; note = 'Saved, but reload failed: ' + e.message; }
        } else {
          note = 'Active project uses its own marina.config.json; restart with the global config or switch to a project without a local config.';
        }
        return send(200, {
          ok: true, saved: true, path: gp, applied, config: redactConfigForView(merged),
          ...(reloadError ? { reloadError } : {}), ...(note ? { note } : {}),
        });
      }
      if (req.method === 'POST' && u.pathname === '/api/language/add') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const before = marina.getLanguageServers();
          const rawName = String(body && body.name != null ? body.name : '').trim();
          const list = marina.addLanguageServer(body && body.name);
          const added = !!rawName && !before.some((x) => x.toLowerCase() === rawName.toLowerCase());
          const gp = globalConfigPath();
          const target = !marina.configPath ? 'memory'
            : (path.resolve(marina.configPath).toLowerCase() === path.resolve(gp).toLowerCase() ? 'global' : 'project');
          const language = list.find((x) => x.toLowerCase() === rawName.toLowerCase()) || rawName;
          return send(200, {
            ok: true, added, language, languageServers: list,
            project: { name: path.basename(marina.projectDir || '') || marina.projectDir, path: path.resolve(marina.projectDir || '') },
            configPath: marina.configPath || null, persisted: !!marina.configPath, target,
            languageServer: {
              status: added ? 'ready' : 'configured', backend: 'built-in', referenceOnly: true,
              note: added ? 'Saved as agent reference metadata; no dependencies are downloaded and no external language server is started by this action. Built-in analyzers are available immediately; optional external LSP/MCP adapters manage their own dependencies.' : 'Language already configured.',
            },
          });
        } catch (e) { return send(/failed to persist/i.test(String(e && e.message || '')) ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/language/remove') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try { return send(200, { ok: true, removed: body && body.name, languageServers: marina.removeLanguageServer(body && body.name) }); }
        catch (e) { return send(/failed to persist/i.test(String(e && e.message || '')) ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/language/sync') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const res = marina.syncLanguageServers({ force: body && body.force === true });
          return send(res.ok === false ? 500 : 200, { ok: res.ok !== false, ...res, currentConfig: marina.currentConfigInfo(pkg.version) });
        } catch (e) { return send(/failed to persist/i.test(String(e && e.message || '')) ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && (u.pathname === '/api/language/auto')) {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          if (!body || typeof body.enabled !== 'boolean') return send(400, { ok: false, error: 'enabled (boolean) is required' });
          const prevAuto = marina.config.languageServersAuto;
          marina.config.languageServersAuto = body.enabled;
          if (marina.configPath) {
            const ok = marina._persistConfig((raw) => { raw.languageServersAuto = body.enabled; });
            if (!ok) { marina.config.languageServersAuto = prevAuto; return send(500, { ok: false, error: 'failed to persist languageServersAuto to config file' }); }
          }
          let res;
          try {
            res = body.enabled ? marina.syncLanguageServers() : { ok: true, auto: false, added: [], detected: marina._lastDetectedLanguages || [], languageServers: marina.getLanguageServers() };
          } catch (e) {
            if (marina.configPath) marina._persistConfig((raw) => { raw.languageServersAuto = prevAuto; });
            marina.config.languageServersAuto = prevAuto;
            return send(400, { ok: false, error: e.message });
          }
          return send(200, { ok: true, ...res, currentConfig: marina.currentConfigInfo(pkg.version) });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/memory') {
        return send(200, { ok: true, notes: memory.listNoteSummaries(), storePath: memory.storePath() });
      }
      if (req.method === 'GET' && u.pathname === '/api/memory/get') {
        const id = u.searchParams.get('id') || '';
        const note = memory.listNotes().find((n) => n.id === id);
        if (!note) return send(404, { ok: false, error: 'memory not found: ' + id });
        return send(200, { ok: true, note });
      }
      if (req.method === 'POST' && u.pathname === '/api/memory/add') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const tags = typeof body.tags === 'string' ? body.tags.split(',') : body.tags;
        try {
          const note = memory.saveNote({ id: body.id, title: body.title, content: body.content, tags });
          if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'memory_add', status: 'ok' });
          return send(200, { ok: true, note: { id: note.id, title: note.title, tags: note.tags, createdAt: note.createdAt, updatedAt: note.updatedAt }, notes: memory.listNoteSummaries() });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/memory/delete') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.id !== 'string' || !body.id) return send(400, { ok: false, error: 'id is required' });
        const removed = memory.deleteNote(body.id);
        if (!removed) return send(404, { ok: false, error: 'memory not found: ' + body.id });
        if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'memory_delete', status: 'ok' });
        return send(200, { ok: true, removed: removed.id, notes: memory.listNoteSummaries() });
      }
      if (req.method === 'GET' && u.pathname === '/api/project-memory') {
        const listed = memory.listProjectMemories(marina.projectDir);
        return send(200, { ok: true, projectDir: marina.projectDir, dir: '.marina/memory', count: listed.entries.length, memories: listed.entries });
      }
      if (req.method === 'POST' && (u.pathname === '/api/project-memory/read' || u.pathname === '/api/project-memory/write' || u.pathname === '/api/project-memory/delete')) {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          if (u.pathname.endsWith('/read')) {
            const got = memory.readProjectMemory(marina.projectDir, body && body.name);
            return send(200, { ok: true, name: got.name, path: got.path, content: got.content });
          }
          if (u.pathname.endsWith('/write')) {
            const written = memory.writeProjectMemory(marina.projectDir, body && body.name, body && body.content);
            if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'memory_project_write', status: 'ok' });
            return send(200, { ok: true, memory: written, memories: memory.listProjectMemories(marina.projectDir).entries });
          }
          const removed = memory.deleteProjectMemory(marina.projectDir, body && body.name);
          if (!removed) return send(404, { ok: false, error: 'project memory not found: ' + (body && body.name) });
          if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'memory_project_delete', status: 'ok' });
          return send(200, { ok: true, removed: removed.name, memories: memory.listProjectMemories(marina.projectDir).entries });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/tool-usage/reset') {
        const reset = typeof marina.resetToolUsage === 'function' ? marina.resetToolUsage() : { resetAt: new Date().toISOString(), usage: { source: 'live', total: 0, tools: [] } };
        return send(200, { ok: true, cleared: true, resetAt: reset.resetAt, usage: reset.usage });
      }
      if (req.method === 'GET' && u.pathname === '/api/tool-usage') {
        const live = typeof marina.getLiveToolUsage === 'function' ? marina.getLiveToolUsage() : { source: 'live', total: 0, tools: [] };
        const usage = marina.auditEnabled ? audit.toolUsage() : live;
        return send(200, { ok: true, ...usage });
      }
      if (req.method === 'GET' && u.pathname === '/api/executions') {
        const live = typeof marina.getLiveToolUsage === 'function' ? marina.getLiveToolUsage() : { source: 'live', total: 0, tools: [] };
        const info = typeof marina.getExecutionInfo === 'function'
          ? marina.getExecutionInfo()
          : { queue: [], running: [], last: null, recent: [], counts: { queued: 0, running: 0, recorded: 0 }, usage: live };
        if (!info.last || !Array.isArray(info.recent) || !info.recent.length) {
          const sinceUsage = audit.usageResetAt();
          const entries = audit.tail(20).filter((e) => e && e.adapter && !audit.isMetaEntry(e) && e.tool && (!sinceUsage || String(e.ts || '') >= sinceUsage));
          if (entries.length) {
            const mapAuditExec = (e) => {
              const ts = e.ts || new Date().toISOString();
              const full = toolNames.canonicalLegacyFullName(e.adapter, e.tool);
              const canonAdapter = toolNames.canonicalAdapterId(e.adapter);
              const canonTool = toolNames.canonicalToolForLegacy(e.adapter, e.tool);
              const auditStatus = e.status === 'ok' ? 'succeeded'
                : e.status === 'confirm_required' ? 'confirmation_required'
                : e.status === 'denied_by_policy' ? 'denied_by_policy'
                : (e.status === 'disabled_by_mode' || e.status === 'disabled_by_config') ? e.status
                : 'failed';
              const auditError = e.status === 'ok' ? null
                : e.status === 'confirm_required' ? 'Confirmation required — retry with __confirm:true'
                : e.status === 'denied_by_policy' ? 'Denied by policy'
                : (e.status || 'error');
              return {
                id: '#' + String(Date.parse(ts) || Date.now()),
                task: null,
                taskLabel: full,
                adapter: canonAdapter, tool: full, toolName: canonTool,
                status: auditStatus,
                startedAt: ts, finishedAt: ts,
                durationMs: e.durationMs == null ? null : Number(e.durationMs),
                error: auditError,
                fromAudit: true,
              };
            };
            if (!info.last) info.last = mapAuditExec(entries[0]);
            if (!Array.isArray(info.recent) || !info.recent.length) {
              const recent = entries.slice(0, 10).map(mapAuditExec);
              info.recent = recent;
              if (!info.counts || !info.counts.recorded) {
                info.counts = { ...(info.counts || { queued: 0, running: 0 }), recorded: recent.length, fromAudit: recent.length };
              }
            }
          }
        }
        return send(200, { ok: true, ...info });
      }
      if (req.method === 'POST' && u.pathname === '/api/shutdown') {
        const rawShutdown = await readBody(req).catch(() => '');
        let shutdownBody = {}; try { shutdownBody = rawShutdown ? JSON.parse(rawShutdown) : {}; } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!shutdownBody || shutdownBody.confirm !== true) return send(400, { ok: false, error: 'confirm:true is required to shut down Marina' });
        send(200, { ok: true, message: 'Marina is shutting down' });
        const t = setTimeout(() => { shutdownInternal(true); }, 60);
        if (t.unref) t.unref();
        return;
      }
      if (req.method === 'GET' && u.pathname === '/api/modes') return send(200, { ok: true, ...marina.getModeInfo() });
      if (req.method === 'POST' && u.pathname === '/api/mode') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try { return send(200, { ok: true, ...marina.setMode(String(body && body.name || '')) }); }
        catch (e) { return send(e.message && e.message.includes('persist') ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/modes/add') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try { return send(200, { ok: true, ...marina.addMode(String(body && body.name || '')) }); }
        catch (e) { return send(e.message && e.message.includes('persist') ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/modes/remove') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try { return send(200, { ok: true, ...marina.removeMode(String(body && body.name || '')) }); }
        catch (e) { return send(e.message && e.message.includes('persist') ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/modes/set') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try { return send(200, { ok: true, ...marina.setModes(body && body.names) }); }
        catch (e) { return send(e.message && e.message.includes('persist') ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/contexts') return send(200, { ok: true, ...marina.getContextInfo() });
      if (req.method === 'POST' && u.pathname === '/api/context') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try { return send(200, { ok: true, ...marina.setContext(String(body && body.name || '')) }); }
        catch (e) { return send(e.message && e.message.includes('persist') ? 500 : 400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/contexts/export') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const id = String((body && (body.name || body.id)) || marina.getContext());
          let out;
          if (body && typeof body.out === 'string' && body.out.trim()) {
            out = resolveInsideProject(marina.projectDir, body.out);
          }
          const opts = {
            cwd: marina.projectDir,
            out,
            http: body && body.http === true ? true : undefined,
            port: body && body.port != null ? Number(body.port) : undefined,
            token: body && typeof body.token === 'string' ? body.token : undefined,
            autoDashboard: Boolean(body && body.autoDashboard),
            project: body && typeof body.project === 'string' ? body.project : undefined,
            dryRun: !(body && body.write === true),
          };
          if (!out) {
            // Default-path targets get the same containment check as explicit
            // `out`, BEFORE any read/merge of the existing file at that path
            // (a symlinked default dir must not redirect reads or writes outside).
            const ctxObj = presets.getContexts().find((c) => c.id === id);
            const recipe = recipeForContext(ctxObj);
            out = resolveInsideProject(marina.projectDir, recipe.defaultPath);
            opts.out = out;
          }
          const res = opts.dryRun ? buildContextExport(id, opts) : await withWriteLock('ctx-export:' + path.resolve(String(opts.out || '')), async () => applyContextExport(id, opts));
          if (res.entry && res.entry.headers && res.entry.headers['x-marina-token']) res.entry.headers['x-marina-token'] = '[redacted]';
          if (body && typeof body.token === 'string' && body.token && typeof res.text === 'string') res.text = res.text.split(body.token).join('[redacted]');
          return send(200, { ok: true, ...res });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/tools/all') {
        return send(200, { ok: true, tools: marina.listAllTools(), mode: marina.getMode(), disabled: (marina.config.tools && marina.config.tools.disabled) || [] });
      }
      if (req.method === 'POST' && u.pathname === '/api/tools/toggle') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.tool !== 'string' || typeof body.enabled !== 'boolean') return send(400, { ok: false, error: 'tool (string) and enabled (boolean) are required' });
        try { return send(200, { ok: true, ...marina.setToolEnabled(body.tool, body.enabled), tools: marina.listAllTools() }); }
        catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/projects') {
        const activeKey = path.resolve(marina.projectDir || '').toLowerCase();
        return send(200, {
          ok: true, active: marina.projectDir,
          projects: projects.list().map((p) => {
            const projectCfg = path.join(path.resolve(p.path), 'marina.config.json');
            const hasProjectCfg = fs.existsSync(projectCfg);
            return {
              ...p,
              active: path.resolve(p.path).toLowerCase() === activeKey,
              exists: fs.existsSync(path.resolve(p.path)),
              configPath: hasProjectCfg ? projectCfg : globalConfigPath(),
              configSource: hasProjectCfg ? 'project' : 'global',
            };
          }),
        });
      }
      if (req.method === 'POST' && u.pathname === '/api/projects/add') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.path !== 'string' || !body.path.trim()) return send(400, { ok: false, error: 'path is required' });
        try { const entry = projects.add(body.path.trim(), body.name); return send(200, { ok: true, project: entry, projects: projects.list() }); }
        catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/projects/remove') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const key = body && (body.path || body.name);
        if (!key || typeof key !== 'string') return send(400, { ok: false, error: 'path or name is required' });
        const registered = projects.list();
        const keyStr = String(key).trim();
        const normPath = (p) => ((process.platform === 'win32' || process.platform === 'darwin') ? path.resolve(String(p || '')).toLowerCase() : path.resolve(String(p || '')));
        const hit = registered.find((p) => normPath(p.path) === normPath(keyStr) || String(p.name || '').toLowerCase() === keyStr.toLowerCase());
        if (!hit) return send(404, { ok: false, error: 'project not found: ' + key });
        if (normPath(hit.path) === normPath(marina.projectDir || '')) {
          return send(400, { ok: false, error: 'cannot remove the active project; switch to another project first' });
        }
        const removed = projects.remove(keyStr);
        if (!removed) return send(404, { ok: false, error: 'project not found: ' + key });
        const specKit = removeProjectSpecKit(hit.path);
        return send(200, { ok: true, projects: projects.list(), removed: hit, specKit });
      }
      if (req.method === 'POST' && u.pathname === '/api/projects/switch') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const key = body && (body.path || body.name);
        if (!key || typeof key !== 'string') return send(400, { ok: false, error: 'path or name is required' });
        const target = projects.find(key);
        if (!target) return send(404, { ok: false, error: 'unknown project: ' + key });
        const newDir = path.resolve(target.path);
        try {
          const cfgFile = path.join(newDir, 'marina.config.json');
          const hasCfg = fs.existsSync(cfgFile);
          const gp = globalConfigPath();
          const hasGlobal = fs.existsSync(gp);
          let cfg; let usedCfgPath = null;
          if (hasCfg) { cfg = loadConfig({ config: cfgFile, projectDir: newDir }).config; usedCfgPath = cfgFile; }
          else if (hasGlobal) { cfg = loadConfig({ config: gp, projectDir: newDir }).config; usedCfgPath = gp; }
          else cfg = defaultConfig(newDir);
          cfg.projectDir = newDir;
          const newM = new Marina(cfg, { projectDir: newDir, configPath: usedCfgPath, log: opts.log || ((s) => process.stderr.write(s + '\n')) });
          await newM.init();
          const old = marina;
          marina = newM;
          try { old.stop(); } catch (_) { /* ignore */ }
          projects.add(newDir);
          return send(200, { ok: true, active: newDir, project: target, adapters: marina.status(), mode: marina.getMode(), context: marina.getContext(), tools: marina.listTools() });
        } catch (e) { return send(400, { ok: false, error: 'switch failed: ' + e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/resources') {
        const all = marina.listResources();
        const scope = ['own', 'external', 'all'].includes(u.searchParams.get('scope')) ? u.searchParams.get('scope') : 'all';
        let list = marina.listResources({ scope, q: u.searchParams.get('q') || '', adapter: u.searchParams.get('adapter') || '' });
        const total = list.length;
        const limitRaw = u.searchParams.get('limit');
        const limit = limitRaw != null && limitRaw !== '' ? Math.max(0, Math.min(1000, parseInt(limitRaw, 10) || 0)) : null;
        const offset = Math.max(0, parseInt(u.searchParams.get('offset') || '0', 10) || 0);
        if (limit != null) list = list.slice(offset, offset + limit);
        else if (offset) list = list.slice(offset);
        const adapters = [];
        const counts = new Map();
        for (const r of all) {
          const key = r.adapter || 'unknown';
          if (!counts.has(key)) counts.set(key, { adapter: key, own: !!r.own, count: 0 });
          counts.get(key).count += 1;
        }
        for (const v of counts.values()) adapters.push(v);
        adapters.sort((a, b) => (Number(b.own) - Number(a.own)) || String(a.adapter).localeCompare(String(b.adapter)));
        const ownTotal = all.filter((r) => r.own).length;
        return send(200, { ok: true, scope, total, allTotal: all.length, ownTotal, hidden: all.length - ownTotal, offset, limit, adapters, resources: list });
      }
      if (req.method === 'GET' && u.pathname === '/api/prompts') {
        const scope = ['own', 'external', 'all'].includes(u.searchParams.get('scope')) ? u.searchParams.get('scope') : 'all';
        const includeDisabled = u.searchParams.get('includeDisabled') === '1';
        // One collection: scoped list + global breakdown totals (inclDisabledTotal
        // is the scoped count; own/external totals are global; allTotal is the
        // all-scope visible count).
        const allIncl = marina.listPrompts({ includeDisabled: true });
        const scopedIncl = scope === 'own' ? allIncl.filter((p) => p.own) : scope === 'external' ? allIncl.filter((p) => !p.own) : allIncl;
        const prompts = includeDisabled ? scopedIncl : scopedIncl.filter((p) => !p.disabled);
        return send(200, { ok: true, scope, total: prompts.length, allTotal: allIncl.filter((p) => !p.disabled).length, inclDisabledTotal: scopedIncl.length, allInclDisabledTotal: allIncl.length, ownInclDisabledTotal: allIncl.filter((p) => p.own).length, externalInclDisabledTotal: allIncl.filter((p) => !p.own).length, prompts });
      }
      if (req.method === 'POST' && u.pathname === '/api/app-commands/reset-default') {
        // Back to the backend default: only the most important commands active,
        // everything else available-to-add. Removing the explicit disabled list
        // re-enables the default rule in listPrompts (new prompts follow it too).
        const prevPromptsReset = marina.config.prompts;
        const prevSnapshotReset = marina._legacyPromptEnabledSnapshot;
        const prevSnapshotAdaptersReset = marina._legacySnapshotAdapters;
        marina.config.prompts = {};
        marina._legacyPromptEnabledSnapshot = null;
        marina._legacySnapshotAdapters = null;
        if (marina.configPath) {
          const persistedReset = marina._persistConfig((raw) => { delete raw.prompts; });
          if (!persistedReset) {
            marina.config.prompts = prevPromptsReset;
            marina._legacyPromptEnabledSnapshot = prevSnapshotReset;
            marina._legacySnapshotAdapters = prevSnapshotAdaptersReset;
            return send(500, { ok: false, error: 'failed to persist prompts reset to config file' });
          }
        }
        if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'prompts_update', status: 'ok' });
        const visible = marina.listPrompts();
        return send(200, { ok: true, persisted: !!marina.configPath, visible: visible.length, names: visible.map((p) => p.name) });
      }
      if (req.method === 'POST' && u.pathname === '/api/app-commands/toggle') {
        const rawBody = await readBody(req);
        let body; try { body = JSON.parse(rawBody || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const name = toolNames.toSnake(String((body && body.name) || ''));
        if (!name) return send(400, { ok: false, error: 'name is required' });
        if (!body || typeof body.enabled !== 'boolean') return send(400, { ok: false, error: 'enabled (boolean) is required' });
        // Materialize the effective disabled AND enabled sets first (default = important-only),
        // so the persisted explicit lists capture exactly what OpenCode should/should not see,
        // and prompts discovered later stay available-to-add instead of silently becoming active.
        const currentAll = marina.listPrompts({ includeDisabled: true });
        let candidate = currentAll.find((p) => p.legacyName === String((body && body.name) || '')) || null;
        if (!candidate) {
          const rawBodyName = String((body && body.name) || '');
          const sepIdx = rawBodyName.indexOf('__');
          if (sepIdx > 0) {
            const adapterPart = rawBodyName.slice(0, sepIdx);
            const snakeLegacy = toolNames.toSnake(rawBodyName);
            candidate = currentAll.filter((p) => p.adapter === adapterPart).find((p) => toolNames.toSnake(p.legacyName) === snakeLegacy)
              || currentAll.filter((p) => toolNames.canonicalAdapterId(p.adapter) === toolNames.canonicalAdapterId(adapterPart)).find((p) => toolNames.toSnake(p.legacyName) === snakeLegacy)
              || null;
          }
        }
        if (!candidate) {
          candidate = currentAll.find((p) => p.name === name)
            || currentAll.find((p) => toolNames.toSnake(p.legacyName) === toolNames.toSnake(String((body && body.name) || ''))) || null;
        }
        if (!candidate) return send(404, { ok: false, error: 'unknown prompt: ' + name });
        const disabled = new Set(currentAll.filter((p) => p.disabled).map((p) => p.name));
        if (body.enabled) disabled.delete(candidate.name); else disabled.add(candidate.name);
        const enabledPrompts = currentAll.map((p) => p.name).filter((n) => !disabled.has(n));
        // Persist legacy adapter__raw forms: unlike listed names, they are stable
        // under suffix reassignment when adapters appear/disappear or reorder.
        const persistedDisabled = currentAll.filter((p) => disabled.has(p.name)).map((p) => p.legacyName);
        const persistedEnabled = currentAll.filter((p) => !disabled.has(p.name)).map((p) => p.legacyName);
        const prevPromptsToggle = marina.config.prompts;
        marina.config.prompts = { ...((marina.config.prompts) || {}), disabled: persistedDisabled, enabled: persistedEnabled };
        if (marina.configPath) {
          const persistedToggle = marina._persistConfig((raw) => { raw.prompts = { ...((raw && raw.prompts) || {}), disabled: persistedDisabled, enabled: persistedEnabled }; });
          if (!persistedToggle) {
            marina.config.prompts = prevPromptsToggle;
            return send(500, { ok: false, error: 'failed to persist prompt toggle to config file' });
          }
        }
        // Toggle success puts config into enabled-present mode; drop the stale
        // legacy snapshot so it cannot resurrect if `enabled` is later removed.
        marina._legacyPromptEnabledSnapshot = null;
        marina._legacySnapshotAdapters = null;
        if (marina.auditEnabled) audit.record({ ts: new Date().toISOString(), adapter: 'marina', tool: 'prompts_update', status: 'ok' });
        return send(200, { ok: true, persisted: !!marina.configPath, name: candidate.name, enabled: body.enabled, disabled: [...disabled], enabledPrompts });
      }
      if (req.method === 'POST' && u.pathname === '/api/resource/read') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.uri !== 'string' || !body.uri) return send(400, { ok: false, error: 'uri is required' });
        const res = await marina.readResource(body.uri);
        if (!res) return send(404, { ok: false, error: 'Resource not found: ' + body.uri });
        return send(200, { ok: true, result: res });
      }
      if (req.method === 'POST' && u.pathname === '/api/prompt/get') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.name !== 'string' || !body.name) return send(400, { ok: false, error: 'name is required' });
        const res = await marina.getPrompt(body.name, body.args && typeof body.args === 'object' ? body.args : {});
        if (!res) return send(404, { ok: false, error: 'Prompt not found: ' + body.name });
        return send(200, { ok: true, result: res });
      }
      if (req.method === 'GET' && u.pathname === '/api/tools/audit') {
        return send(200, typeof marina.catalogAudit === 'function' ? marina.catalogAudit() : { ok: true, total: 0, issues: {} });
      }
      if (req.method === 'GET' && u.pathname === '/api/tools') {
        return send(200, { ok: true, tools: marina.listTools() });
      }
      if (req.method === 'POST' && u.pathname === '/api/env/get') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.adapter !== 'string' || !body.adapter.trim()) return send(400, { ok: false, error: 'adapter is required' });
        if (typeof body.name !== 'string' || !body.name.trim()) return send(400, { ok: false, error: 'name is required' });
        try {
          const res = marina.getAdapterEnv(body.adapter.trim(), body.name.trim());
          // Raw values are returned only on explicit reveal (the dashboard Update
          // dialog); default responses are masked, and reveals are audit-logged
          // (adapter + variable name only, never the value).
          if (body.reveal === true) {
            try { audit.record({ ts: new Date().toISOString(), adapter: body.adapter.trim(), tool: 'env_get', status: 'env_revealed', durationMs: 0, args: { name: body.name.trim() } }); } catch (_) { /* ignore */ }
            return send(200, { ok: true, ...res, revealed: true });
          }
          return send(200, { ok: true, set: res.set, source: res.source, value: res.set ? '[redacted]' : null, revealed: false });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/env/set') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.adapter !== 'string' || !body.adapter.trim()) return send(400, { ok: false, error: 'adapter is required' });
        if (typeof body.name !== 'string' || !body.name.trim()) return send(400, { ok: false, error: 'name is required' });
        if (body.value != null && typeof body.value !== 'string') return send(400, { ok: false, error: 'value must be a string' });
        try {
          const res = await marina.setAdapterEnv(body.adapter.trim(), body.name.trim(), body.value == null ? null : body.value);
          return send(200, { ok: true, ...res });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/lsp/status') {
        if (u.searchParams.get('refresh') === '1') {
          const rt = marina.state.get('lsp');
          const svc = rt && rt.own && rt.own.service;
          if (svc && typeof svc.invalidateRecipesCache === 'function') svc.invalidateRecipesCache();
        }
        return send(200, { ok: true, ...marina.lspStatus() });
      }
      if (req.method === 'GET' && u.pathname === '/api/lsp/guide') {
        const serverId = String(u.searchParams.get('server') || '').trim();
        if (!serverId) return send(400, { ok: false, error: 'server query parameter required' });
        const recipe = RECIPES.find((r) => r.id === serverId);
        if (!recipe) return send(404, { ok: false, error: 'unknown LSP server: ' + serverId });
        const cfgDefaults = settingsForRecipe(recipe.id);
        const guide = buildInstallGuide(recipe);
        return send(200, { ok: true, currentOs: detectedOsName(), platform: process.platform, arch: process.arch, server: { id: recipe.id, name: recipe.name, command: recipe.command, args: recipe.args || [], languages: recipe.languages || [], extensions: recipe.extensions || [], installHint: recipe.installHint || '', install: recipe.install || null, settings: cfgDefaults.settings, initOptions: cfgDefaults.initOptions }, guide, commands: annotateGuide(guide) });
      }
      if (req.method === 'POST' && u.pathname === '/api/lsp/run-command') {
        const raw = await readBody(req).catch(() => '');
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const currentOs = detectedOsName();
        const serverId = String(body.server || '').trim();
        if (!serverId) return send(400, { ok: false, error: 'server is required', currentOs });
        const recipe = RECIPES.find((r) => r.id === serverId);
        if (!recipe) return send(404, { ok: false, error: 'unknown LSP server: ' + serverId, currentOs });
        if (body.confirm !== true) return send(400, { ok: false, error: 'confirm:true is required to run an install command', currentOs });
        const requestedOs = String(body.os || currentOs).trim().toLowerCase();
        if (requestedOs !== currentOs) return send(400, { ok: false, error: 'command targets ' + requestedOs + ' but detected OS is ' + currentOs, currentOs, requestedOs });
        const guide = buildInstallGuide(recipe);
        const annotated = annotateGuide(guide);
        const list = annotated[currentOs] || [];
        const indexRaw = body.index;
        const index = (typeof indexRaw === 'number' && Number.isFinite(indexRaw)) ? indexRaw : NaN;
        if (!Number.isInteger(index) || index < 0 || index >= list.length) return send(400, { ok: false, error: 'invalid command index for ' + serverId + ' on ' + currentOs, currentOs, count: list.length });
        const entry = list[index];
        if (!entry || entry.runnable !== true) return send(400, { ok: false, error: 'selected guide step is not an executable command', currentOs, command: entry ? entry.command : null });
        const cmd = entry.command;
        if (/^marina\s+lsp\s+install\s+/i.test(cmd.trim())) {
          const parts = cmd.trim().split(/\s+/);
          const targetId = parts[3] || serverId;
          if (targetId !== recipe.id) return send(400, { ok: false, error: 'managed install target mismatch', currentOs });
          const started = Date.now();
          try {
            const result = await runLspInstall({ servers: [recipe.id] });
            const invRt = marina.state.get('lsp');
            const invSvc = invRt && invRt.own && invRt.own.service;
            if (invSvc && typeof invSvc.invalidateRecipesCache === 'function') invSvc.invalidateRecipesCache();
            const installed = result.installed || [];
            const failed = result.failed || [];
            const already = result.alreadyAvailable || [];
            const output = [
              installed.length ? 'Installed: ' + installed.map((x) => x.server).join(', ') : '',
              already.length ? 'Already available: ' + already.map((x) => x.server).join(', ') : '',
              failed.length ? 'Failed: ' + failed.map((x) => x.server + ': ' + (x.error || 'failed')).join(' | ') : '',
              result.error ? 'Error: ' + result.error : '',
            ].filter(Boolean).join('\n') || (result.ok ? 'Done' : 'Install failed');
            return send(200, { ok: result.ok === true, mode: 'managed', server: recipe.id, os: currentOs, command: cmd, index, durationMs: Date.now() - started, installed: installed.map((x) => x.server), alreadyAvailable: already.map((x) => x.server), failed, output, stdout: output, stderr: failed.map((x) => x.error).filter(Boolean).join('\n') });
          } catch (e) {
            return send(200, { ok: false, mode: 'managed', server: recipe.id, os: currentOs, command: cmd, index, durationMs: Date.now() - started, error: e && e.message ? e.message : String(e), output: e && e.message ? e.message : String(e), stdout: '', stderr: '' });
          }
        }
        const result = await runShellCommand(cmd, { timeoutMs: body.timeoutMs, env: process.env });
        const invRt = marina.state.get('lsp');
        const invSvc = invRt && invRt.own && invRt.own.service;
        if (invSvc && typeof invSvc.invalidateRecipesCache === 'function') invSvc.invalidateRecipesCache();
        return send(200, { ...result, mode: 'shell', server: recipe.id, os: currentOs, index });
      }
      if (req.method === 'POST' && u.pathname === '/api/lsp/smoke') {
        const raw = await readBody(req).catch(() => '');
        let body = {};
        try { body = raw ? JSON.parse(raw) : {}; } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const rt = marina.state.get('lsp');
          if (!rt || rt.status === 'disabled') {
            try { await marina.setAdapterEnabled('lsp', true); } catch (_) { /* best-effort enable */ }
          }
          const rt2 = marina.state.get('lsp');
          const svc = rt2 && rt2.own && rt2.own.service;
          if (!svc) return send(503, { ok: false, error: 'lsp adapter service is not available' });
          const result = await svc.smoke({ live: body.live === true, servers: Array.isArray(body.servers) ? body.servers : undefined, server: body.server });
          return send(200, result);
        } catch (e) { return send(500, { ok: false, error: e && e.message ? e.message : String(e) }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/lsp/evict') {
        try {
          const rt = marina.state.get('lsp');
          const svc = rt && rt.own && rt.own.service;
          const evicted = svc && typeof svc.evictIdle === 'function' ? await svc.evictIdle() : [];
          return send(200, { ok: true, evicted, lsp: marina.lspStatus() });
        } catch (e) { return send(500, { ok: false, error: e && e.message ? e.message : String(e) }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/lsp/install') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          let targetServers = body.servers != null ? body.servers : body.server;
          if (body.language) targetServers = recipeIdsForLanguage(body.language);
          const result = await runLspInstall({
            servers: targetServers,
            allMissing: body.allMissing === true,
            force: body.force === true,
            dryRun: body.dryRun === true,
          });
          if (!result.dryRun && result.installed && result.installed.length) {
            const rt = marina.state.get('lsp');
            if (!rt || rt.status === 'disabled') {
              try { await marina.setAdapterEnabled('lsp', true); } catch (_) { /* best-effort enable */ }
            }
          }
          const invRt = marina.state.get('lsp');
          const invSvc = invRt && invRt.own && invRt.own.service;
          if (invSvc && typeof invSvc.invalidateRecipesCache === 'function') invSvc.invalidateRecipesCache();
          return send(200, { ...result, lsp: marina.lspStatus() });
        } catch (e) { return send(500, { ok: false, error: e && e.message ? e.message : String(e) }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/lsp/sync') {
        try {
          const rawBody = await readBody(req).catch(() => '');
          let body = {};
          try { body = rawBody ? JSON.parse(rawBody) : {}; } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
          const autoInstall = body && body.autoInstall === true;
          const rt = marina.state.get('lsp');
          if (!rt || rt.status === 'disabled') {
            try { await marina.setAdapterEnabled('lsp', true); } catch (_) { /* best-effort enable */ }
          }
          const langSync = marina.syncLanguageServers({ force: true });
          let status = marina.lspStatus();
          const rt2 = marina.state.get('lsp');
          const svc = rt2 && rt2.own && rt2.own.service;
          let matched = svc && typeof svc.matchLanguages === 'function' ? svc.matchLanguages(langSync.detected || []) : [];
          let install = null;
          if (autoInstall) {
            const installable = matched.filter((m) => !m.available && m.installer && m.installer.supported).map((m) => m.server);
            const manualMissing = matched.filter((m) => !m.available && (!m.installer || !m.installer.supported)).map((m) => m.server);
            if (installable.length) {
              install = await runLspInstall({ servers: [...new Set(installable)] });
              const rtInv = marina.state.get('lsp');
              const svcInv = rtInv && rtInv.own && rtInv.own.service;
              if (svcInv && typeof svcInv.invalidateRecipesCache === 'function') svcInv.invalidateRecipesCache();
              status = marina.lspStatus();
              const rt3 = marina.state.get('lsp');
              const svc3 = rt3 && rt3.own && rt3.own.service;
              matched = svc3 && typeof svc3.matchLanguages === 'function' ? svc3.matchLanguages(langSync.detected || []) : matched;
            } else {
              install = { ok: true, skipped: true, reason: 'no auto-installable missing servers for detected languages', installed: [], failed: [], manual: manualMissing };
            }
          }
          return send(200, {
            ok: true,
            auto: langSync.auto,
            autoInstall: autoInstall,
            detected: langSync.detected || [],
            added: langSync.added || [],
            counts: langSync.counts || {},
            filesScanned: langSync.filesScanned || 0,
            languageServers: langSync.languageServers || marina.getLanguageServers(),
            install,
            lsp: { ...status, matched },
          });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }

      if (req.method === 'GET' && u.pathname === '/api/secrets') {
        return send(200, { ok: true, env: marina.envStatus() });
      }
      if (req.method === 'GET' && u.pathname === '/api/policy') {
        return send(200, { ok: true, policy: marina.getPolicy() });
      }
      if (req.method === 'POST' && u.pathname === '/api/policy') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const saved = marina.setPolicy(body.policy != null ? body.policy : body);
          return send(200, { ok: true, policy: saved, persisted: !!marina.configPath });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/config') {
        return send(200, { ok: true, config: redactConfigForView(marina.config) });
      }
      if (req.method === 'POST' && u.pathname === '/api/config/secrets') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const res = marina.setSecretsFiles(body && body.files);
          return send(200, { ok: true, ...res });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/catalog') {
        try {
          const res = listCatalog({ adaptersDir: marina.adaptersDir, home: marina.marinaHome, query: u.searchParams.get('q') || u.searchParams.get('query') || '', type: u.searchParams.get('type') || undefined, tier: u.searchParams.get('tier') || undefined, license: u.searchParams.get('license') || undefined, risk: u.searchParams.get('risk') || undefined, tag: u.searchParams.get('tag') || undefined, validOnly: u.searchParams.get('validOnly') === '1' || u.searchParams.get('validOnly') === 'true', signedOnly: u.searchParams.get('signedOnly') === '1' || u.searchParams.get('signedOnly') === 'true', trustedOnly: u.searchParams.get('trustedOnly') === '1' || u.searchParams.get('trustedOnly') === 'true' });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/catalog/validate') {
        try { return send(200, validateCatalog({ adaptersDir: marina.adaptersDir, home: marina.marinaHome })); }
        catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/catalog/outdated') {
        try {
          const res = outdatedManifests({ config: marina.config, home: marina.marinaHome, adaptersDir: marina.adaptersDir });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/catalog/remote') {
        let res;
        try { res = listRemoteCatalog({ config: marina.config, home: marina.marinaHome }); }
        catch (e) { const msg = e && e.message ? e.message : String(e); res = { ok: false, cached: false, url: null, error: msg, errors: [msg], entries: [] }; }
        return send(200, { ...res, entries: publicRemoteCatalogEntries(res.entries) });
      }
      if (req.method === 'POST' && u.pathname === '/api/catalog/sync') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const res = await syncRemoteCatalog({ config: marina.config, home: marina.marinaHome, adaptersDir: marina.adaptersDir, force: body.force !== false });
          return send(200, { ok: res.ok, cached: res.cached === true, stale: res.stale === true, sourceCount: res.sourceCount, sources: res.sources || [], urls: res.urls || [], url: res.url || null, fetchedAt: res.fetchedAt || null, expiresAt: res.expiresAt || null, envelopeSignature: res.envelopeSignature || null, contentHash: res.contentHash || null, errors: res.errors || [], entries: publicRemoteCatalogEntries(res.entries) });
        } catch (e) { return send(200, { ok: false, cached: false, error: e && e.message ? e.message : String(e), errors: [e && e.message ? e.message : String(e)], entries: [] }); }
      }
      if (req.method === 'POST' && /^\/api\/catalog\/[^/]+\/remove$/.test(u.pathname)) {
        const raw = await readBody(req);
        try { if (raw) JSON.parse(raw); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const id = decodeURIComponent(u.pathname.slice('/api/catalog/'.length, -'/remove'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return send(400, { ok: false, error: 'invalid adapter id' });
        try {
          const res = removeLocalManifest(id, { home: marina.marinaHome, adaptersDir: marina.adaptersDir });
          return send(200, { ok: true, ...res });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && /^\/api\/catalog\/[^/]+\/install-remote$/.test(u.pathname)) {
        const raw = await readBody(req);
        try { if (raw) JSON.parse(raw); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const id = decodeURIComponent(u.pathname.slice('/api/catalog/'.length, -'/install-remote'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return send(400, { ok: false, error: 'invalid adapter id' });
        try {
          const res = installRemoteManifest(id, { config: marina.config, home: marina.marinaHome, adaptersDir: marina.adaptersDir });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && /^\/api\/catalog\/[^/]+\/upgrade$/.test(u.pathname)) {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const id = decodeURIComponent(u.pathname.slice('/api/catalog/'.length, -'/upgrade'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return send(400, { ok: false, error: 'invalid adapter id' });
        try {
          const res = await upgradeRemoteManifest(id, { config: marina.config, home: marina.marinaHome, adaptersDir: marina.adaptersDir, refresh: body.refresh === true, dryRun: body.dryRun === true });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname.startsWith('/api/catalog/')) {
        try {
          const id = decodeURIComponent(u.pathname.slice('/api/catalog/'.length));
          return send(200, inspectCatalogEntry(id, { adaptersDir: marina.adaptersDir, home: marina.marinaHome }));
        } catch (e) { return send(404, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/ecosystem/upgrade-all') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const cfg = marina.config || {};
        const errors = [];
        const refreshed = { catalog: false, packs: false };
        let catConfigured = false;
        try { resolveRemoteUrls(cfg, {}); catConfigured = true; } catch (_) { catConfigured = false; }
        const catEnabled = catConfigured && allowRemoteCatalog(cfg, {});
        let pkConfigured = false;
        try { resolvePackIndexUrl(cfg, {}); pkConfigured = true; } catch (_) { pkConfigured = false; }
        const pkEnabled = pkConfigured && allowRemotePacks(cfg, {});
        if (body.refresh === true && catEnabled) {
          try { await syncRemoteCatalog({ config: cfg, home: marina.marinaHome, adaptersDir: marina.adaptersDir, force: true }); refreshed.catalog = true; }
          catch (e) { errors.push('catalog sync: ' + (e && e.message ? e.message : String(e))); }
        }
        if (body.refresh === true && pkEnabled) {
          try { await syncPackIndex({ config: cfg, home: marina.marinaHome, force: true }); refreshed.packs = true; }
          catch (e) { errors.push('packs sync: ' + (e && e.message ? e.message : String(e))); }
        }
        const catalog = { enabled: catEnabled, configured: catConfigured, outdated: 0, updated: [], unchanged: [], failed: [] };
        if (catEnabled) {
          let out = null;
          try { out = outdatedManifests({ config: cfg, home: marina.marinaHome, adaptersDir: marina.adaptersDir }); }
          catch (e) { errors.push('catalog outdated: ' + (e && e.message ? e.message : String(e))); }
          if (out && out.ok) {
            catalog.outdated = (out.outdated || []).length;
            for (const m of out.outdated || []) {
              try {
                const r = await upgradeRemoteManifest(m.id, { config: cfg, home: marina.marinaHome, adaptersDir: marina.adaptersDir });
                if (r && r.updated) catalog.updated.push({ id: m.id, from: r.previousVersion || m.installed || null, to: r.latest || m.latest || null });
                else catalog.unchanged.push({ id: m.id, reason: (r && r.reason) || 'unchanged' });
              } catch (e) {
                const msg = e && e.message ? e.message : String(e);
                catalog.failed.push({ id: m.id, error: msg });
                errors.push('catalog ' + m.id + ': ' + msg);
              }
            }
          } else if (out) {
            for (const x of (out.errors && out.errors.length ? out.errors : [out.error].filter(Boolean))) errors.push('catalog: ' + x);
          }
        } else {
          catalog.skippedReason = !catConfigured ? 'not-configured' : 'disabled';
        }
        const packResult = { enabled: pkEnabled, configured: pkConfigured, outdated: 0, updated: [], unchanged: [], failed: [] };
        if (pkEnabled) {
          let out = null;
          try { out = outdatedPacks({ config: cfg, home: marina.marinaHome }); }
          catch (e) { errors.push('packs outdated: ' + (e && e.message ? e.message : String(e))); }
          if (out && out.ok) {
            packResult.outdated = (out.outdated || []).length;
            for (const m of out.outdated || []) {
              try {
                const r = await upgradeRemotePack(m.id, { config: cfg, home: marina.marinaHome });
                if (r && r.updated) packResult.updated.push({ id: m.id, from: r.previousVersion || m.installed || null, to: r.latest || m.latest || null });
                else packResult.unchanged.push({ id: m.id, reason: (r && r.reason) || 'unchanged' });
              } catch (e) {
                const msg = e && e.message ? e.message : String(e);
                packResult.failed.push({ id: m.id, error: msg });
                errors.push('packs ' + m.id + ': ' + msg);
              }
            }
          } else if (out) {
            for (const x of (out.errors && out.errors.length ? out.errors : [out.error].filter(Boolean))) errors.push('packs: ' + x);
          }
        } else {
          packResult.skippedReason = !pkConfigured ? 'not-configured' : 'disabled';
        }
        const totalUpdated = catalog.updated.length + packResult.updated.length;
        const totalFailed = catalog.failed.length + packResult.failed.length;
        return send(200, { ok: errors.length === 0, refreshed, catalog, packs: packResult, totalUpdated, totalFailed, totalOutdated: catalog.outdated + packResult.outdated, errors });
      }
      if (req.method === 'POST' && u.pathname === '/api/bundles/inspect') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const bundle = parseBundleBody(body);
          const catalogIds = new Set((marina.manifests ? Array.from(marina.manifests.keys()) : []));
          const res = bundles.inspectBundle(bundle, { home: marina.marinaHome, trustedKeys: undefined, catalogIds });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/bundles/import-preview') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const bundle = parseBundleBody(body);
          const res = bundles.importBundle(bundle, {
            config: marina.config,
            projectDir: marina.projectDir,
            home: marina.marinaHome,
            requireSignature: body.requireSignature === true,
          });
          return send(200, { ...res, dryRun: true, applied: false, bundle: { id: bundle.id, name: bundle.name, version: bundle.version, signatureStatus: res.signature ? res.signature.status : 'unsigned' } });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/create') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const kind = String(body.kind || 'feature');
        const title = String(body.title || '').trim();
        if (!title) return send(400, { ok: false, error: 'title is required' });
        if (title.length > 200) return send(400, { ok: false, error: 'title must be 200 characters or fewer' });
        if (!['feature', 'bugfix', 'assessment'].includes(kind)) return send(400, { ok: false, error: 'kind must be feature, bugfix or assessment' });
        const tool = kind === 'feature' ? 'spec_kit_specify' : (kind === 'bugfix' ? 'spec_kit_bugfix' : 'spec_kit_assess');
        const args = kind === 'feature' ? { feature: title } : (kind === 'bugfix' ? { title } : { idea: title });
        try {
          const res = await marina.call(tool, withToolConfirm(args, body));
          const txt = res && res.content && res.content[0] ? res.content[0].text : '';
          let parsed = null;
          try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          if (res && res.isError) return send(400, { ok: false, error: (parsed && parsed.error) || txt || (tool + ' failed') });
          if (!parsed) return send(400, { ok: false, error: 'unexpected ' + tool + ' response' });
          return send(200, { ...parsed, kind, tool });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/advance') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const step = String(body.step || '');
        const steps = { plan: 'spec_kit_plan', tasks: 'spec_kit_tasks', analyze: 'spec_kit_analyze', checklist: 'spec_kit_checklist' };
        if (!steps[step]) return send(400, { ok: false, error: 'step must be plan, tasks, analyze or checklist' });
        const feature = body.feature == null ? '' : String(body.feature).trim();
        if (feature && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(feature)) return send(400, { ok: false, error: 'invalid feature id' });
        const args = feature ? { feature } : {};
        try {
          const res = await marina.call(steps[step], withToolConfirm(args, body));
          const txt = res && res.content && res.content[0] ? res.content[0].text : '';
          let parsed = null;
          try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          if (res && res.isError) return send(400, { ok: false, error: (parsed && parsed.error) || txt || (steps[step] + ' failed') });
          if (!parsed) return send(400, { ok: false, error: 'unexpected ' + steps[step] + ' response' });
          return send(200, { ...parsed, step, tool: steps[step], feature: feature || parsed.feature || null });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/task-update') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const status = String(body.status || '');
        if (!['todo', 'in_progress', 'done', 'blocked', 'deleted'].includes(status)) return send(400, { ok: false, error: 'status must be todo, in_progress, done, blocked or deleted' });
        const feature = body.feature == null ? '' : String(body.feature).trim();
        if (feature && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(feature)) return send(400, { ok: false, error: 'invalid feature id' });
        const ids = [...(Array.isArray(body.taskIds) ? body.taskIds : []), ...(body.taskId ? [body.taskId] : [])].map((x) => String(x || '').trim()).filter(Boolean);
        if (!ids.length) return send(400, { ok: false, error: 'taskId is required' });
        if (ids.length > 100 || ids.some((id) => !/^T\d{1,6}$/i.test(id))) return send(400, { ok: false, error: 'invalid task id (expected T001 style)' });
        const note = body.note == null ? '' : String(body.note).slice(0, 500);
        const args = { status, ...(feature ? { feature } : {}), ...(ids.length === 1 ? { taskId: ids[0] } : { taskIds: ids }), ...(note ? { note } : {}) };
        try {
          const res = await marina.call('spec_kit_task_update', withToolConfirm(args, body));
          const txt = res && res.content && res.content[0] ? res.content[0].text : '';
          let parsed = null; try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          if (res && res.isError) return send(400, { ok: false, error: (parsed && parsed.error) || txt || 'spec_kit_task_update failed' });
          if (!parsed) return send(400, { ok: false, error: 'unexpected spec_kit_task_update response' });
          return send(200, { ...parsed, tool: 'spec_kit_task_update' });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/implement') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const feature = body.feature == null ? '' : String(body.feature).trim();
        if (feature && !/^[a-z0-9][a-z0-9-]{0,79}$/.test(feature)) return send(400, { ok: false, error: 'invalid feature id' });
        const taskId = body.taskId == null ? '' : String(body.taskId).trim();
        if (taskId && !/^T\d{1,6}$/i.test(taskId)) return send(400, { ok: false, error: 'invalid taskId (expected T001 style)' });
        const args = { ...(feature ? { feature } : {}), ...(taskId ? { taskId } : {}), markInProgress: body.markInProgress === true };
        if (body.limit !== undefined) {
          const lim = Number(body.limit);
          if (!Number.isInteger(lim) || lim < 1 || lim > 20) return send(400, { ok: false, error: 'limit must be an integer between 1 and 20' });
          args.limit = lim;
        }
        try {
          const res = await marina.call('spec_kit_implement', withToolConfirm(args, body));
          const txt = res && res.content && res.content[0] ? res.content[0].text : '';
          let parsed = null; try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          if (res && res.isError) return send(400, { ok: false, error: (parsed && parsed.error) || txt || 'spec_kit_implement failed' });
          if (!parsed) return send(400, { ok: false, error: 'unexpected spec_kit_implement response' });
          return send(200, { ...parsed, tool: 'spec_kit_implement' });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/spec-kit/file') {
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const relRaw = String(u.searchParams.get('path') || '').trim();
        if (!relRaw) return send(400, { ok: false, error: 'path query parameter is required' });
        const normalized = relRaw.replace(/\\/g, '/');
        if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').includes('..')) return send(400, { ok: false, error: 'path must be relative to the project .specify directory' });
        const rel = normalized.startsWith('.specify/') ? normalized.slice('.specify/'.length) : normalized;
        if (!rel || rel.startsWith('.') || !rel.toLowerCase().endsWith('.md')) return send(400, { ok: false, error: 'path must name a markdown file under .specify/' });
        const checked = specKitRealRoot(marina);
        if (!checked.ok) return send(checked.code, { ok: false, error: checked.error });
        const { realRoot, norm } = checked;
        // Build from the resolved root so symlinked OS temp dirs (macOS /var -> /private/var) match.
        const abs = path.resolve(realRoot, rel);
        if (!specKitInsideRealRoot(realRoot, abs, norm)) return send(400, { ok: false, error: 'path escapes the .specify directory' });
        try {
          const realAbs = fs.realpathSync(abs);
          if (!specKitInsideRealRoot(realRoot, realAbs, norm)) return send(400, { ok: false, error: 'path escapes the .specify directory' });
          const st = fs.statSync(realAbs);
          if (!st.isFile()) return send(404, { ok: false, error: 'not a file: ' + normalized });
          if (st.size > 256 * 1024) return send(400, { ok: false, error: 'file too large (max 256 KB)' });
          const content = fs.readFileSync(realAbs, 'utf8');
          return send(200, { ok: true, path: '.specify/' + rel, bytes: st.size, content });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(404, { ok: false, error: 'file not found: ' + normalized });
          return send(400, { ok: false, error: e && e.message ? e.message : String(e) });
        }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/active') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const kind = String(body.kind || 'feature').trim().toLowerCase();
        if (!['feature', 'bugfix', 'assessment'].includes(kind)) return send(400, { ok: false, error: 'kind must be feature, bugfix or assessment' });
        const id = String(body.id != null ? body.id : (body.feature != null ? body.feature : '')).trim();
        if (!id) return send(400, { ok: false, error: (kind === 'feature' ? 'feature' : kind === 'bugfix' ? 'bugfix id' : 'assessment id') + ' is required' });
        if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) return send(400, { ok: false, error: 'invalid ' + (kind === 'feature' ? 'feature' : kind === 'bugfix' ? 'bugfix' : 'assessment') + ' id' });
        const checked = specKitRealRoot(marina);
        if (!checked.ok) return send(checked.code, { ok: false, error: checked.error });
        const { specRoot, norm } = checked;
        const stateFile = path.join(specRoot, 'state.json');
        if (!fs.existsSync(stateFile)) return send(400, { ok: false, error: 'Spec Kit workspace is not initialized (run spec_kit_init first)' });
        const sub = kind === 'feature' ? 'specs' : (kind === 'bugfix' ? 'bugfixes' : 'assessments');
        const kindRoot = path.join(specRoot, sub);
        const targetResolved = path.resolve(kindRoot, id);
        const rootResolved = path.resolve(kindRoot);
        if (!norm(targetResolved).startsWith(norm(rootResolved) + path.sep)) return send(400, { ok: false, error: 'invalid ' + kind + ' path' });
        let isDir = false;
        try { isDir = fs.statSync(targetResolved).isDirectory(); } catch (_) { isDir = false; }
        if (!isDir) return send(404, { ok: false, error: kind + ' not found: ' + id });
        try {
          const realRoot = fs.realpathSync(rootResolved);
          const realTarget = fs.realpathSync(targetResolved);
          if (!norm(realTarget).startsWith(norm(realRoot) + path.sep) || !specKitInsideRealRoot(checked.realRoot, realTarget, norm)) return send(400, { ok: false, error: kind + ' path escapes the .specify folder' });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(404, { ok: false, error: kind + ' not found: ' + id });
          return send(400, { ok: false, error: e && e.message ? e.message : String(e) });
        }
        try {
          const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
          if (!state || typeof state !== 'object' || Array.isArray(state)) return send(400, { ok: false, error: 'invalid .specify/state.json' });
          const stateKey = kind === 'feature' ? 'activeFeature' : (kind === 'bugfix' ? 'activeBugfix' : 'activeAssessment');
          const previous = state[stateKey] || null;
          state[stateKey] = id;
          state.updatedAt = new Date().toISOString();
          fs.mkdirSync(specRoot, { recursive: true });
          writeFileAtomicSync(stateFile, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
          return send(200, {
            ok: true, kind, id,
            activeFeature: state.activeFeature || null,
            activeBugfix: state.activeBugfix || null,
            activeAssessment: state.activeAssessment || null,
            ...(kind === 'feature' ? { activeFeatureId: id, previousFeature: previous } : {}),
            previous, state,
          });
        } catch (e) { return send(400, { ok: false, error: e && e.message ? e.message : String(e) }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/dossier-update') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const kind = String(body.kind || '').trim().toLowerCase();
        if (kind !== 'bugfix' && kind !== 'assessment') return send(400, { ok: false, error: 'kind must be bugfix or assessment' });
        const id = String(body.id || '').trim();
        if (!id || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) return send(400, { ok: false, error: 'valid id is required' });
        if (body.confirm !== true) return send(400, { ok: false, error: 'confirm:true is required to update a dossier' });
        const BUG_STATUSES = ['Investigation', 'Fixing', 'Verification', 'Resolved', 'Closed'];
        const DECISIONS = ['go', 'clarify', 'stop'];
        let fieldValue;
        if (kind === 'bugfix') {
          const status = String(body.status || '').trim();
          if (!BUG_STATUSES.includes(status)) return send(400, { ok: false, error: 'status must be Investigation, Fixing, Verification, Resolved or Closed' });
          fieldValue = status;
        } else {
          const decision = String(body.decision || '').trim().toLowerCase();
          if (!DECISIONS.includes(decision)) return send(400, { ok: false, error: 'decision must be go, clarify or stop' });
          fieldValue = decision;
        }
        const checked = specKitRealRoot(marina);
        if (!checked.ok) return send(checked.code, { ok: false, error: checked.error });
        const { specRoot, norm } = checked;
        const kindRoot = path.join(specRoot, kind === 'bugfix' ? 'bugfixes' : 'assessments');
        const dirResolved = path.resolve(kindRoot, id);
        const rootResolved = path.resolve(kindRoot);
        if (!norm(dirResolved).startsWith(norm(rootResolved) + path.sep)) return send(400, { ok: false, error: 'invalid dossier path' });
        const file = path.join(dirResolved, kind === 'bugfix' ? 'fix.md' : 'assessment.md');
        if (!fs.existsSync(file)) return send(404, { ok: false, error: kind + ' not found: ' + id });
        try {
          const realRoot = fs.realpathSync(rootResolved);
          const realFile = fs.realpathSync(file);
          if (!norm(realFile).startsWith(norm(realRoot) + path.sep) || !specKitInsideRealRoot(checked.realRoot, realFile, norm)) return send(400, { ok: false, error: 'dossier file escapes .specify' });
          const md = fs.readFileSync(realFile, 'utf8');
          const re = kind === 'bugfix' ? /^-\s*Status:\s*.*$/m : /^-\s*Recommendation:\s*.*$/m;
          const line = kind === 'bugfix' ? '- Status: ' + fieldValue : '- Recommendation: ' + fieldValue;
          let next;
          if (re.test(md)) next = md.replace(re, () => line);
          else {
            const nl = md.indexOf('\n');
            next = nl >= 0 ? md.slice(0, nl + 1) + line + '\n' + md.slice(nl + 1) : md + '\n' + line + '\n';
          }
          writeFileAtomicSync(realFile, next, { encoding: 'utf8', mode: 0o644 });
          return send(200, { ok: true, kind, id, ...(kind === 'bugfix' ? { status: fieldValue } : { decision: fieldValue }), path: '.specify/' + (kind === 'bugfix' ? 'bugfixes' : 'assessments') + '/' + id + '/' + (kind === 'bugfix' ? 'fix.md' : 'assessment.md') });
        } catch (e) { return send(400, { ok: false, error: e && e.message ? e.message : String(e) }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/dossier-delete') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const kind = String(body.kind || '').trim().toLowerCase();
        if (kind !== 'bugfix' && kind !== 'assessment') return send(400, { ok: false, error: 'kind must be bugfix or assessment' });
        const id = String(body.id || '').trim();
        if (!id || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) return send(400, { ok: false, error: 'valid id is required' });
        if (body.confirm !== true) return send(400, { ok: false, error: 'confirm:true is required to delete a dossier' });
        const checked = specKitRealRoot(marina);
        if (!checked.ok) return send(checked.code, { ok: false, error: checked.error });
        const { specRoot, norm } = checked;
        const stateFile = path.join(specRoot, 'state.json');
        if (!fs.existsSync(stateFile)) return send(400, { ok: false, error: 'Spec Kit workspace is not initialized (run spec_kit_init first)' });
        const kindRoot = path.join(specRoot, kind === 'bugfix' ? 'bugfixes' : 'assessments');
        const targetResolved = path.resolve(kindRoot, id);
        const rootResolved = path.resolve(kindRoot);
        if (!norm(targetResolved).startsWith(norm(rootResolved) + path.sep)) return send(400, { ok: false, error: 'invalid ' + kind + ' path' });
        let isDir = false;
        try { isDir = fs.statSync(targetResolved).isDirectory(); } catch (_) { isDir = false; }
        if (!isDir) return send(404, { ok: false, error: kind + ' not found: ' + id });
        let realTarget;
        try {
          const realRoot = fs.realpathSync(rootResolved);
          realTarget = fs.realpathSync(targetResolved);
          if (!norm(realTarget).startsWith(norm(realRoot) + path.sep) || !specKitInsideRealRoot(checked.realRoot, realTarget, norm)) return send(400, { ok: false, error: kind + ' path escapes .specify' });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(404, { ok: false, error: kind + ' not found: ' + id });
          return send(400, { ok: false, error: e && e.message ? e.message : String(e) });
        }
        fs.rmSync(realTarget, { recursive: true, force: true });
        let state = null; let wasActive = false;
        try {
          state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
          if (state && typeof state === 'object' && !Array.isArray(state)) {
            const stateKey = kind === 'bugfix' ? 'activeBugfix' : 'activeAssessment';
            if (state[stateKey] === id) { wasActive = true; state[stateKey] = null; }
            state.updatedAt = new Date().toISOString();
            writeFileAtomicSync(stateFile, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
          }
        } catch (_) { /* state unreadable: deletion already done */ }
        return send(200, { ok: true, kind, id, deleted: id, wasActive, state });
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/init') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        try {
          const res = await marina.call('spec_kit_init', withToolConfirm({}, body));
          const txt = res && res.content && res.content[0] ? res.content[0].text : '';
          let parsed = null; try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          if (res && res.isError) return send(400, { ok: false, error: (parsed && parsed.error) || txt || 'spec_kit_init failed' });
          if (!parsed) return send(400, { ok: false, error: 'unexpected spec_kit_init response' });
          return send(200, { ...parsed, tool: 'spec_kit_init' });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/spec-kit/delete-feature') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!marina.listTools().some((t) => t.name === 'spec_kit_status')) return send(400, { ok: false, error: 'Spec Kit adapter is not enabled in this workspace' });
        const __mm = specKitProjectMismatch(marina, body); if (__mm) return send(400, { ok: false, error: __mm });
        const feature = String(body.feature || '').trim();
        if (!feature) return send(400, { ok: false, error: 'feature is required' });
        if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(feature)) return send(400, { ok: false, error: 'invalid feature id' });
        if (body.confirm !== true) return send(400, { ok: false, error: 'confirm:true is required to delete a feature spec' });
        const checked = specKitRealRoot(marina);
        if (!checked.ok) return send(checked.code, { ok: false, error: checked.error });
        const { specRoot, norm } = checked;
        const stateFile = path.join(specRoot, 'state.json');
        if (!fs.existsSync(stateFile)) return send(400, { ok: false, error: 'Spec Kit workspace is not initialized (run spec_kit_init first)' });
        const specsRoot = path.join(specRoot, 'specs');
        const target = path.join(specsRoot, feature);
        const targetResolved = path.resolve(target);
        const specsResolved = path.resolve(specsRoot);
        if (!norm(targetResolved).startsWith(norm(specsResolved) + path.sep)) return send(400, { ok: false, error: 'invalid feature path' });
        let isDir = false;
        try { isDir = fs.statSync(targetResolved).isDirectory(); } catch (_) { isDir = false; }
        if (!isDir) return send(404, { ok: false, error: 'feature not found: ' + feature });
        let realTarget;
        try {
          const realRoot = fs.realpathSync(specsResolved);
          realTarget = fs.realpathSync(targetResolved);
          if (!norm(realTarget).startsWith(norm(realRoot) + path.sep) || !specKitInsideRealRoot(checked.realRoot, realTarget, norm)) return send(400, { ok: false, error: 'feature path escapes the specs directory' });
        } catch (e) {
          if (e && e.code === 'ENOENT') return send(404, { ok: false, error: 'feature not found: ' + feature });
          return send(400, { ok: false, error: e && e.message ? e.message : String(e) });
        }
        fs.rmSync(realTarget, { recursive: true, force: true });
        let state = null;
        let wasActive = false;
        try {
          state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
          if (state && typeof state === 'object' && !Array.isArray(state)) {
            if (state.activeFeature === feature) { wasActive = true; state.activeFeature = null; }
            state.updatedAt = new Date().toISOString();
            writeFileAtomicSync(stateFile, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
          }
        } catch (_) { /* state unreadable: deletion already done */ }
        return send(200, { ok: true, deleted: feature, wasActive, state });
      }
      if (req.method === 'GET' && u.pathname === '/api/spec-kit/status') {
        try {
          const hasTool = marina.listTools().some((t) => t.name === 'spec_kit_status');
          if (!hasTool) return send(200, { ok: false, enabled: false, error: 'Spec Kit adapter is not enabled in this workspace. Enable the spec-kit adapter in marina.config.json to use spec-driven workflows.' });
          const res = await marina.call('spec_kit_status', {});
          const txt = res && res.content && res.content[0] ? res.content[0].text : '';
          let parsed = null;
          try { parsed = JSON.parse(txt); } catch (_) { parsed = null; }
          if (res && res.isError) return send(200, { ok: false, enabled: true, error: (parsed && parsed.error) || txt || 'spec_kit_status failed' });
          if (!parsed) return send(200, { ok: false, enabled: true, error: 'unexpected spec_kit_status response' });
          return send(200, { ok: true, enabled: true, ...parsed });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/ecosystem/health') {
        try {
          const res = runEcosystemDoctor({ config: marina.config, home: marina.marinaHome, adaptersDir: marina.adaptersDir });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/ecosystem/trusted-keys') {
        return send(200, { ok: true, keys: listTrustedKeys(marina.marinaHome) });
      }
      if (req.method === 'POST' && u.pathname === '/api/ecosystem/trusted-keys') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const pem = body && typeof body.publicKeyPem === 'string' ? body.publicKeyPem : '';
        if (!pem || pem.length > 16384) return send(400, { ok: false, error: 'publicKeyPem is required (max 16384 chars)' });
        try {
          const res = trustKey(marina.marinaHome, pem, {
            name: body && typeof body.name === 'string' ? body.name.slice(0, 120) : '',
            publisher: body && typeof body.publisher === 'string' ? body.publisher.slice(0, 120) : undefined,
          });
          return send(200, { ok: true, ...res, keys: listTrustedKeys(marina.marinaHome) });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && u.pathname === '/api/ecosystem/trusted-keys/remove') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const keyId = body && typeof body.keyId === 'string' ? body.keyId.trim() : '';
        if (!keyId) return send(400, { ok: false, error: 'keyId is required' });
        try {
          const res = untrustKey(marina.marinaHome, keyId);
          return send(200, { ok: true, ...res, keys: listTrustedKeys(marina.marinaHome) });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/packs/outdated') {
        let res;
        try { res = outdatedPacks({ config: marina.config, home: marina.marinaHome }); }
        catch (e) { const msg = e && e.message ? e.message : String(e); res = { ok: false, cached: false, url: null, error: msg, errors: [msg], outdated: [], packs: [] }; }
        return send(200, res);
      }
      if (req.method === 'GET' && u.pathname === '/api/packs/remote') {
        let res;
        try { res = listPackIndex({ config: marina.config, home: marina.marinaHome }); }
        catch (e) { const msg = e && e.message ? e.message : String(e); res = { ok: false, cached: false, url: null, error: msg, errors: [msg], entries: [] }; }
        return send(200, { ...res, entries: (res.entries || []).map((e) => ({ id: e.id, name: e.name, version: e.version, author: e.author, url: e.url, sha256: e.sha256, valid: e.valid, accepted: e.accepted, errors: e.errors })) });
      }
      if (req.method === 'POST' && u.pathname === '/api/packs/sync') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        try {
          const res = await syncPackIndex({ config: marina.config, home: marina.marinaHome, force: body.force !== false });
          return send(200, { ok: res.ok, cached: res.cached === true, stale: res.stale === true, url: res.url || null, fetchedAt: res.fetchedAt || null, expiresAt: res.expiresAt || null, envelopeSignature: res.envelopeSignature || null, contentHash: res.contentHash || null, errors: res.errors || [], entries: (res.entries || []).map((e) => ({ id: e.id, name: e.name, version: e.version, author: e.author, url: e.url, sha256: e.sha256, valid: e.valid, accepted: e.accepted, errors: e.errors || [] })) });
        } catch (e) { return send(200, { ok: false, cached: false, error: e && e.message ? e.message : String(e), errors: [e && e.message ? e.message : String(e)], entries: [] }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/packs') {
        const list = listInstalledPacks({ home: marina.marinaHome });
        return send(200, { ok: true, total: list.length, packs: list });
      }
      if (req.method === 'POST' && /^\/api\/packs\/[^/]+\/install-remote$/.test(u.pathname)) {
        const raw = await readBody(req);
        try { if (raw) JSON.parse(raw); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const id = decodeURIComponent(u.pathname.slice('/api/packs/'.length, -'/install-remote'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return send(400, { ok: false, error: 'invalid pack id' });
        try {
          const res = await installRemotePack(id, { config: marina.config, home: marina.marinaHome });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && /^\/api\/packs\/[^/]+\/upgrade$/.test(u.pathname)) {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const id = decodeURIComponent(u.pathname.slice('/api/packs/'.length, -'/upgrade'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return send(400, { ok: false, error: 'invalid pack id' });
        try {
          const res = await upgradeRemotePack(id, { config: marina.config, home: marina.marinaHome, refresh: body.refresh === true, dryRun: body.dryRun === true });
          return send(200, res);
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && /^\/api\/packs\/[^/]+\/remove$/.test(u.pathname)) {
        const raw = await readBody(req);
        try { if (raw) JSON.parse(raw); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        const idRaw = decodeURIComponent(u.pathname.slice('/api/packs/'.length, -'/remove'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(idRaw)) return send(400, { ok: false, error: 'invalid pack id' });
        try {
          const res = removePack(idRaw, { home: marina.marinaHome });
          return send(200, { ok: true, ...res, packs: listInstalledPacks({ home: marina.marinaHome }) });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname.startsWith('/api/packs/')) {
        const id = decodeURIComponent(u.pathname.slice('/api/packs/'.length));
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) return send(400, { ok: false, error: 'invalid pack id' });
        const meta = listInstalledPacks({ home: marina.marinaHome }).find((p) => p.id === id) || null;
        if (!meta) return send(404, { ok: false, error: 'pack not installed: ' + id });
        return send(200, { ok: true, pack: meta, verification: verifyInstalledPack(id, { home: marina.marinaHome }) });
      }
      if (req.method === 'GET' && u.pathname === '/api/ecosystem') {
        try {
          const cc = (marina.config && marina.config.catalog) || {};
          const catConfigured = !!(cc.remoteUrl || (Array.isArray(cc.sources) && cc.sources.length)) || !!process.env.MARINA_CATALOG_URL;
          const packConfigured = !!cc.packRemoteUrl || !!process.env.MARINA_PACK_CATALOG_URL;
          const remote = {
            catalog: { configured: catConfigured, allowed: cc.allowRemote === true || process.env.MARINA_ALLOW_REMOTE_CATALOG === '1', requireSignature: cc.requireRemoteSignature === true },
            packs: { configured: packConfigured, allowed: cc.allowRemote === true || process.env.MARINA_ALLOW_REMOTE_PACKS === '1', requireSignature: cc.packRequireRemoteSignature === true },
          };
          return send(200, {
            ok: true, version: pkg.version,
            adapters: marina.status(), counts: { adapters: marina.status().length, tools: marina.listTools().length, resources: marina.listResources().length, prompts: marina.listPrompts().length, packs: listInstalledPacks({ home: marina.marinaHome }).length },
            catalog: catalogStats({ adaptersDir: marina.adaptersDir, home: marina.marinaHome, config: marina.config }),
            remote,
          });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/adapters/manifests') {
        const configured = marina.config.adapters && typeof marina.config.adapters === 'object' ? marina.config.adapters : {};
        const list = [...(marina.manifests ? marina.manifests.values() : [])].map((m) => ({
          id: m.id, name: m.name || m.id, type: m.type || null, risk: m.risk || null,
          distribution: m.distribution || null, defaultEnabled: !!m.defaultEnabled,
          configured: Object.prototype.hasOwnProperty.call(configured, m.id),
          enabled: Object.prototype.hasOwnProperty.call(configured, m.id) ? configured[m.id].enabled !== false : false,
          notes: m.notes || '',
        })).sort((a, b) => ((a.type === 'own' ? 0 : 1) - (b.type === 'own' ? 0 : 1)) || String(a.id).localeCompare(String(b.id)));
        return send(200, { ok: true, manifests: list });
      }
      if (req.method === 'POST' && /^\/api\/adapters\/[a-z0-9-]+\/config$/.test(u.pathname)) {
        const id = u.pathname.split('/')[3];
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.config !== 'object' || body.config === null || Array.isArray(body.config)) return send(400, { ok: false, error: 'config object is required' });
        try {
          const st = await marina.updateAdapterConfig(id, body.config);
          return send(200, { ok: true, adapter: st });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && /^\/api\/adapters\/[a-z0-9-]+$/.test(u.pathname)) {
        const id = u.pathname.split('/')[3];
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (typeof body.enabled !== 'boolean') return send(400, { ok: false, error: 'enabled must be boolean' });
        try {
          const st = await marina.setAdapterEnabled(id, body.enabled);
          return send(200, { ok: true, adapter: st });
        } catch (e) { return send(400, { ok: false, error: e.message }); }
      }
      if (req.method === 'GET' && u.pathname === '/api/audit/export') {
        const entries = audit.tail(1000);
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'content-disposition': 'attachment; filename="marina-audit.jsonl"',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        });
        return res.end(entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
      }
      if (req.method === 'GET' && u.pathname === '/api/audit') {
        const limit = Math.min(Math.max(Number(u.searchParams.get('limit')) || 100, 1), 1000);
        const fStatus = String(u.searchParams.get('status') || '').trim().toLowerCase();
        const fAdapter = String(u.searchParams.get('adapter') || '').trim().toLowerCase();
        const fTool = String(u.searchParams.get('tool') || '').trim().toLowerCase();
        const fQuery = String(u.searchParams.get('q') || '').trim().toLowerCase();
        let entries = audit.tail(1000);
        if (fStatus || fAdapter || fTool || fQuery) {
          entries = entries.filter((e) => {
            if (fStatus && String(e.status || '').toLowerCase() !== fStatus) return false;
            if (fAdapter && String(e.adapter || '').toLowerCase() !== fAdapter) return false;
            if (fTool && String(e.tool || '').toLowerCase() !== fTool) return false;
            if (fQuery && !JSON.stringify(e).toLowerCase().includes(fQuery)) return false;
            return true;
          });
        }
        return send(200, { ok: true, total: entries.length, entries: entries.slice(0, limit) });
      }
      if (req.method === 'POST' && u.pathname === '/api/audit/clear') {
        const rawClear = await readBody(req);
        let clearBody = {}; try { clearBody = rawClear ? JSON.parse(rawClear) : {}; } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!clearBody || clearBody.confirm !== true) return send(400, { ok: false, error: 'confirm:true is required to permanently delete audit logs' });
        const cleared = audit.clearAuditFiles();
        return send(200, { ok: true, cleared: true, files: cleared.files, bytes: cleared.bytes, entries: [] });
      }
      if (req.method === 'POST' && u.pathname === '/api/call') {
        const raw = await readBody(req);
        let body; try { body = JSON.parse(raw || '{}'); } catch (_) { return send(400, { ok: false, error: 'invalid JSON body' }); }
        if (!body || typeof body.tool !== 'string' || !body.tool) return send(400, { ok: false, error: 'tool is required' });
        calls += 1;
        let result;
        try { result = await marina.call(body.tool, body.args && typeof body.args === 'object' ? body.args : {}); }
        catch (e) { errors += 1; throw e; }
        if (result && result.isError) errors += 1;
        return send(200, { ok: true, result });
      }
      return send(404, { ok: false, error: 'not found' });
    } catch (e) {
      const code = e && Number.isInteger(e.statusCode) ? e.statusCode : (/body too large/i.test(String(e && e.message || '')) ? 413 : (/request (aborted|closed)/i.test(String(e && e.message || '')) ? 400 : 500));
      return send(code, { ok: false, error: code === 500 ? 'internal dashboard error' : (e && e.message ? e.message : String(e)) });
    }
  });
  try {
    server.headersTimeout = 20000;
    server.requestTimeout = 120000;
    server.keepAliveTimeout = 5000;
  } catch (_) { /* ignore */ }
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      const publicHost = host === '0.0.0.0' ? 'localhost' : (String(host).includes(':') && !String(host).startsWith('[') ? '[' + host + ']' : host);
      const runtimeUrl = 'http://' + publicHost + ':' + addr.port;
      try { if (initialMarina) initialMarina._dashboardRuntime = { host, port: addr.port, url: runtimeUrl }; } catch (_) { /* ignore */ }
      resolve({
        server,
        host,
        port: addr.port,
        url: runtimeUrl,
        token: token || null,
        closed,
        close: () => shutdownInternal(false),
      });
    });
  });
}

module.exports = { startDashboard, PAGE, redactConfigForView };
