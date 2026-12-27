'use strict';
/**
 * Marina remote adapter catalog (MIT, zero deps).
 * Optional, explicit, read-only HTTPS catalogs with local cache. Remote manifests are never
 * auto-loaded or auto-enabled: they must be validated (and, when required, signed and/or
 * hash-pinned), explicitly installed into the local catalog, then enabled by the user in
 * marina.config.json.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getHome } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const { validateManifest } = require('./pluginSdk');
const { addLocalManifest, summarizeCatalogEntry, inspectCatalogEntry, loadCatalog } = require('./ecosystem');
const { compareVersions, parseVersion } = require('./packs');
const signing = require('./signing');
const { verifyManifestSignatures, loadTrustedKeys } = signing;

const CATALOG_SCHEMA = 'marina.catalog/v1';
const MAX_CATALOG_BYTES = 1024 * 1024;
const MAX_MANIFESTS = 1000;
const DEFAULT_TIMEOUT_MS = 15000;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function cacheDir(home) { return path.join(home || getHome(), 'catalog', 'cache'); }
function isLoopbackHost(host) { return LOOPBACK_HOSTS.has(String(host || '').toLowerCase()); }
function hashOf(s) { return crypto.createHash('sha256').update(String(s || '')).digest('hex'); }
function normalizeSha256(v) {
  const raw = String(v == null ? '' : v).trim().toLowerCase();
  if (!raw) return '';
  if (!/^[a-f0-9]{64}$/.test(raw)) throw new Error('expected SHA-256 must be 64 hex characters');
  return raw;
}
function payloadContentHash(payload) {
  const manifests = payload && Array.isArray(payload.manifests) ? payload.manifests : [];
  return hashOf(signing.canonicalJson({ schema: CATALOG_SCHEMA, manifests }));
}
function envelopeSignedObject(payload) {
  return { schema: CATALOG_SCHEMA, manifests: payload && Array.isArray(payload.manifests) ? payload.manifests : [] };
}
function signCatalogPayload(payload, privateKeyPem, opts = {}) {
  const base = envelopeSignedObject(payload);
  const sig = signing.signObject(base, privateKeyPem, opts);
  const existing = Array.isArray(payload && payload.signatures) ? payload.signatures.filter((s) => s && s.keyId !== sig.keyId) : [];
  return { schema: CATALOG_SCHEMA, ...(payload && payload.name ? { name: payload.name } : {}), manifests: base.manifests, signatures: [...existing, sig] };
}
function verifyCatalogEnvelope(payload, opts = {}) {
  if (!payload || !Array.isArray(payload.signatures) || !payload.signatures.length) {
    return { status: 'unsigned', signed: false, valid: false, trusted: false, signatures: [] };
  }
  const signedObj = { schema: CATALOG_SCHEMA, manifests: Array.isArray(payload.manifests) ? payload.manifests : [], signatures: payload.signatures };
  return verifyManifestSignatures(signedObj, { home: opts.home, trustedKeys: opts.trustedKeys });
}
function resolveExpectedSha256(config, opts = {}, source = null) {
  const candidates = [
    opts.sha256, opts.expectedSha256,
    source && source.sha256,
    config && config.catalog && config.catalog.remoteSha256,
    config && config.catalog && config.catalog.sha256,
  ];
  for (const c of candidates) { const n = normalizeSha256(c); if (n) return n; }
  return '';
}
function resolveRequireSignature(config, opts = {}, source = null) {
  if (opts.requireSignature === true) return true;
  if (source && source.requireSignature === true) return true;
  if (config && config.catalog && config.catalog.requireRemoteSignature === true) return true;
  return process.env.MARINA_REQUIRE_REMOTE_SIGNATURE === '1';
}

function redactUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl));
    const host = u.port ? u.hostname + ':' + u.port : u.hostname;
    return u.protocol + '//' + host + u.pathname + (u.search ? '?redacted' : '');
  } catch (_) { return String(rawUrl || '').replace(/[?#].*$/, ''); }
}

function normalizeCatalogUrl(raw, opts = {}) {
  const value = String(raw || '').trim();
  if (!value) throw new Error('remote catalog URL is required');
  let u;
  try { u = new URL(value); } catch (_) { throw new Error('remote catalog URL is invalid: ' + value); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('remote catalog URL must use http or https');
  if (u.username || u.password) throw new Error('remote catalog URL must not contain credentials');
  if (u.protocol === 'http:' && !isLoopbackHost(u.hostname)) throw new Error('remote catalog http URL is only allowed for loopback hosts; use https for remote servers');
  if (u.hash) throw new Error('remote catalog URL must not contain a fragment');
  return u.toString();
}

function resolveRemoteUrl(config, opts = {}) {
  const candidates = [
    opts.url,
    config && config.catalog && config.catalog.remoteUrl,
    process.env.MARINA_CATALOG_URL,
  ];
  for (const c of candidates) if (c != null && String(c).trim()) return normalizeCatalogUrl(c, opts);
  throw new Error('no remote catalog URL configured (pass --url, set catalog.remoteUrl or MARINA_CATALOG_URL)');
}

function normalizeSourceEntry(src, index) {
  if (typeof src === 'string') return { url: normalizeCatalogUrl(src), name: 'source-' + (index + 1) };
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    return {
      url: normalizeCatalogUrl(src.url),
      name: String(src.name || ('source-' + (index + 1))).slice(0, 80),
      ...(src.sha256 ? { sha256: normalizeSha256(src.sha256) } : {}),
      ...(src.requireSignature === true ? { requireSignature: true } : {}),
    };
  }
  throw new Error('invalid remote catalog source at index ' + index + ' (use a URL string or {url,name?,sha256?,requireSignature?})');
}

function resolveRemoteUrls(config, opts = {}) {
  if (opts.url != null && String(opts.url).trim()) return [normalizeSourceEntry(String(opts.url), 0)];
  const explicit = Array.isArray(opts.urls) ? opts.urls : (opts.sources ? String(opts.sources).split(',') : null);
  if (explicit && explicit.length) return explicit.map((s, i) => normalizeSourceEntry(s, i));
  const configured = config && config.catalog && Array.isArray(config.catalog.sources) ? config.catalog.sources : [];
  if (configured.length) return configured.map((s, i) => normalizeSourceEntry(s, i));
  return [{ url: resolveRemoteUrl(config, opts), name: 'primary' }];
}

function allowRemoteCatalog(config, opts = {}) {
  return opts.allowRemote === true
    || (config && config.catalog && config.catalog.allowRemote === true)
    || process.env.MARINA_ALLOW_REMOTE_CATALOG === '1';
}

function ttlMs(config) {
  const raw = Number(config && config.catalog && config.catalog.remoteCacheTtlMs);
  if (!Number.isFinite(raw) || raw < 1000) return 600000;
  return Math.min(raw, 30 * 60 * 1000);
}

function readCache(file, maxAgeMs) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.length > MAX_CATALOG_BYTES * 2) return { ok: false, error: 'cache file too large' };
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object' || j.schema !== CATALOG_SCHEMA) return { ok: false, error: 'invalid cache schema' };
    const fetchedMs = Date.parse(j.fetchedAt) || 0;
    const age = Date.now() - fetchedMs;
    if (maxAgeMs != null && age > maxAgeMs) return { ok: false, error: 'cache expired', stale: j };
    return { ok: true, cache: j, age };
  } catch (_) { return { ok: false, error: 'cache missing or unreadable' }; }
}

async function fetchCatalog(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  try {
    const res = await fetch(url, { redirect: 'error', signal: controller.signal, headers: { accept: 'application/json', 'user-agent': 'marina-remote-catalog/1' } });
    if (!res.ok) throw new Error('remote catalog returned HTTP ' + res.status);
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value ? value.length : 0;
        if (total > MAX_CATALOG_BYTES) { try { await reader.cancel(); } catch (_) { /* ignore */ } throw new Error('remote catalog body exceeds ' + MAX_CATALOG_BYTES + ' bytes'); }
        if (value) chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    const text = await res.text();
    if (text.length > MAX_CATALOG_BYTES) throw new Error('remote catalog body exceeds ' + MAX_CATALOG_BYTES + ' bytes');
    return JSON.parse(text);
  } finally { clearTimeout(timer); }
}

function validateCatalogPayload(payload, opts = {}) {
  const errors = [];
  const entries = [];
  const trustedKeys = opts.trustedKeys || loadTrustedKeys(opts.home);
  const contentHash = payloadContentHash(payload);
  let expectedSha256 = '';
  try { expectedSha256 = resolveExpectedSha256(opts.config, opts, opts.source || null); }
  catch (e) { errors.push(e.message); }
  const hashOk = !expectedSha256 || expectedSha256 === contentHash;
  if (expectedSha256 && !hashOk) errors.push('remote catalog content hash mismatch (expected ' + expectedSha256.slice(0, 12) + '…, got ' + contentHash.slice(0, 12) + '…)');
  const envelope = verifyCatalogEnvelope(payload, { home: opts.home, trustedKeys });
  const requireSig = resolveRequireSignature(opts.config, opts, opts.source || null);
  let signatureOk = true;
  if (envelope.status === 'invalid') { signatureOk = false; errors.push('remote catalog envelope signature verification failed: ' + (envelope.signatures.map((x) => x.error).filter(Boolean).join('; ') || 'invalid signature')); }
  if (requireSig && envelope.status !== 'trusted') { signatureOk = false; errors.push('remote catalog requires a trusted publisher signature (status: ' + envelope.status + ')'); }
  const envelopeOk = hashOk && signatureOk;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, errors: ['catalog payload must be a JSON object'], entries, contentHash, expectedSha256, envelope, envelopeOk, hashOk, signatureOk };
  if (payload.schema !== CATALOG_SCHEMA) errors.push('unsupported remote catalog schema: ' + String(payload.schema || '(missing)') + ' (expected ' + CATALOG_SCHEMA + ')');
  if (!Array.isArray(payload.manifests)) errors.push('catalog.manifests must be an array');
  const manifests = Array.isArray(payload.manifests) ? payload.manifests : [];
  if (manifests.length > MAX_MANIFESTS) errors.push('catalog contains too many manifests (max ' + MAX_MANIFESTS + ')');
  const seen = new Set();
  for (const [i, manifest] of manifests.slice(0, MAX_MANIFESTS).entries()) {
    const v = validateManifest(manifest, { requireMetadata: false });
    const id = manifest && manifest.id ? String(manifest.id) : '(index ' + i + ')';
    if (!v.ok) { entries.push({ id, valid: false, accepted: false, envelopeOk, contentHash, errors: v.errors, warnings: v.warnings, manifest: null }); continue; }
    if (seen.has(id)) { entries.push({ id, valid: false, accepted: false, envelopeOk, contentHash, errors: ['duplicate manifest id in remote catalog: ' + id], warnings: v.warnings, manifest: null }); continue; }
    seen.add(id);
    const sig = verifyManifestSignatures(manifest, { trustedKeys, home: opts.home });
    if (sig.status === 'invalid') { entries.push({ id, valid: false, accepted: false, envelopeOk, contentHash, errors: ['manifest signature verification failed: ' + (sig.signatures.map((x) => x.error).filter(Boolean).join('; ') || 'verification failed')], warnings: v.warnings, manifest: null }); continue; }
    const summary = summarizeCatalogEntry(manifest, { local: false, home: opts.home, trustedKeys });
    summary.source = 'remote';
    summary.sourceUrl = opts.sourceUrl || null;
    summary.sourceName = (opts.source && opts.source.name) || null;
    summary.contentHash = contentHash;
    summary.envelopeSignature = envelope.status;
    summary.tier = sig.status === 'trusted' ? 'verified' : 'community';
    entries.push({ id, valid: true, accepted: envelopeOk, envelopeOk, contentHash, errors: [], warnings: v.warnings, manifest, summary });
  }
  return { ok: errors.length === 0 && envelopeOk && entries.every((e) => e.valid), errors, entries, contentHash, expectedSha256, envelope, envelopeOk, hashOk, signatureOk };
}

function decorateEntries(entries, source, sourceUrl, fetchedAt, v) {
  return entries.map((e) => ({
    ...e,
    sourceUrl: sourceUrl || null,
    sourceName: (source && source.name) || null,
    fetchedAt: fetchedAt || null,
    contentHash: e.contentHash || (v && v.contentHash) || null,
    envelopeSignature: v && v.envelope ? v.envelope.status : (e.summary && e.summary.envelopeSignature) || 'unsigned',
    envelopeOk: e.envelopeOk != null ? e.envelopeOk : !!(v && v.envelopeOk),
    accepted: e.accepted != null ? e.accepted : (e.valid && !!(v && v.envelopeOk)),
    ...(e.summary ? { summary: { ...e.summary, sourceUrl: sourceUrl || null, sourceName: (source && source.name) || null } } : {}),
  }));
}

function cachedPayload(cache) {
  const manifests = Array.isArray(cache.rawManifests) ? cache.rawManifests : (Array.isArray(cache.manifests) ? cache.manifests : []);
  return { schema: CATALOG_SCHEMA, manifests, signatures: Array.isArray(cache.signatures) ? cache.signatures : [] };
}

async function syncOneSource(source, opts, home, config) {
  const url = source.url;
  const dir = opts.cacheDir || cacheDir(home);
  const file = path.join(dir, hashOf(url) + '.json');
  const expectedSha256 = resolveExpectedSha256(config, opts, source);
  const maxAge = opts.force === true ? null : ttlMs(config);
  if (maxAge != null) {
    const cached = readCache(file, maxAge);
    if (cached.ok) {
      const payload = cachedPayload(cached.cache);
      const v = validateCatalogPayload(payload, { home, config, source, sourceUrl: redactUrl(url), trustedKeys: opts.trustedKeys, sha256: expectedSha256 || undefined, requireSignature: opts.requireSignature === true });
      const entries = decorateEntries(v.entries, source, redactUrl(url), cached.cache.fetchedAt, v);
      if (!Array.isArray(cached.cache.rawManifests)) {
        for (const e of (Array.isArray(cached.cache.invalid) ? cached.cache.invalid : [])) {
          entries.push({ id: e.id, valid: false, accepted: false, envelopeOk: v.envelopeOk, contentHash: v.contentHash, errors: e.errors || [], warnings: e.warnings || [], manifest: null, sourceUrl: redactUrl(url), sourceName: source.name, fetchedAt: cached.cache.fetchedAt, envelopeSignature: v.envelope.status });
        }
      }
      return { ok: v.ok && entries.every((e) => e.valid), cached: true, url: redactUrl(url), sourceName: source.name, contentHash: v.contentHash, expectedSha256: v.expectedSha256 || null, envelopeSignature: v.envelope, envelopeOk: v.envelopeOk, fetchedAt: cached.cache.fetchedAt, expiresAt: cached.cache.expiresAt, entries, errors: [...v.errors, ...(cached.cache.errors || [])], cacheFile: file };
    }
  }
  const fetchedAt = new Date().toISOString();
  const fetchedMs = Date.now();
  const expiresAt = new Date(fetchedMs + ttlMs(config)).toISOString();
  let payload;
  try { payload = await fetchCatalog(url, opts.timeoutMs); }
  catch (e) {
    const stale = readCache(file, null);
    if (stale.ok) return { ok: false, cached: true, stale: true, error: e && e.message ? e.message : String(e), url: redactUrl(url), sourceName: source.name, fetchedAt: stale.cache.fetchedAt, expiresAt: stale.cache.expiresAt, entries: [], errors: [e && e.message ? e.message : String(e)], cacheFile: file };
    throw e;
  }
  const v = validateCatalogPayload(payload, { home, config, source, sourceUrl: redactUrl(url), trustedKeys: opts.trustedKeys, sha256: expectedSha256 || undefined, requireSignature: opts.requireSignature === true });
  const entries = decorateEntries(v.entries, source, redactUrl(url), fetchedAt, v);
  let cachedFile = file;
  {
    const cache = {
      schema: CATALOG_SCHEMA, url: redactUrl(url), fetchedAt, fetchedMs, expiresAt,
      contentHash: v.contentHash,
      signatures: Array.isArray(payload.signatures) ? payload.signatures : [],
      manifests: Array.isArray(payload.manifests) ? payload.manifests : [],
      rawManifests: Array.isArray(payload.manifests) ? payload.manifests : [],
      invalid: v.entries.filter((e) => !e.valid).map((e) => ({ id: e.id, errors: e.errors, warnings: e.warnings })),
      errors: v.errors,
    };
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomicSync(file, JSON.stringify(cache, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  }
  return { ok: v.ok, cached: false, url: redactUrl(url), sourceName: source.name, contentHash: v.contentHash, expectedSha256: v.expectedSha256 || null, envelopeSignature: v.envelope, envelopeOk: v.envelopeOk, fetchedAt, expiresAt, entries, errors: v.errors, invalid: v.entries.filter((e) => !e.valid), cacheFile: cachedFile };
}

function listOneSource(source, opts, home, config) {
  const url = source.url;
  const file = path.join(opts.cacheDir || cacheDir(home), hashOf(url) + '.json');
  const cached = readCache(file, opts.force === true ? null : ttlMs(config));
  const expectedSha256 = resolveExpectedSha256(config, opts, source);
  if (!cached.ok) return { ok: false, cached: false, url: redactUrl(url), sourceName: source.name, error: cached.error + ' (run marina catalog sync)', entries: [], errors: [] };
  const payload = cachedPayload(cached.cache);
  const v = validateCatalogPayload(payload, { home, config, source, sourceUrl: redactUrl(url), trustedKeys: opts.trustedKeys, sha256: expectedSha256 || undefined, requireSignature: opts.requireSignature === true });
  const entries = decorateEntries(v.entries, source, redactUrl(url), cached.cache.fetchedAt, v);
  if (!Array.isArray(cached.cache.rawManifests)) {
    for (const e of (Array.isArray(cached.cache.invalid) ? cached.cache.invalid : [])) {
      entries.push({ id: e.id, valid: false, accepted: false, envelopeOk: v.envelopeOk, contentHash: v.contentHash, errors: e.errors || [], warnings: e.warnings || [], manifest: null, sourceUrl: redactUrl(url), sourceName: source.name, fetchedAt: cached.cache.fetchedAt, envelopeSignature: v.envelope.status });
    }
  }
  return { ok: v.ok && entries.every((e) => e.valid), cached: true, url: redactUrl(url), sourceName: source.name, contentHash: v.contentHash, expectedSha256: v.expectedSha256 || null, envelopeSignature: v.envelope, envelopeOk: v.envelopeOk, fetchedAt: cached.cache.fetchedAt, expiresAt: cached.cache.expiresAt, entries, errors: [...v.errors, ...(cached.cache.errors || [])], cacheFile: file };
}

function aggregateResults(results) {
  const seen = new Map();
  const entries = [];
  const errors = [];
  for (const r of results) {
    for (const msg of (r.errors || [])) errors.push(r.sourceName ? '[' + r.sourceName + '] ' + msg : msg);
    if (r.error) errors.push(r.sourceName ? '[' + r.sourceName + '] ' + r.error : r.error);
    for (const e of (r.entries || [])) {
      if (seen.has(e.id)) {
        const first = seen.get(e.id);
        entries.push({
          ...e, valid: false, accepted: false, manifest: null,
          errors: [...(e.errors || []), 'duplicate manifest id from source ' + (e.sourceName || e.sourceUrl || 'remote') + ' (first source wins: ' + (first.sourceName || first.sourceUrl || 'remote') + ')'],
        });
        continue;
      }
      seen.set(e.id, e);
      entries.push(e);
    }
  }
  const fetchedList = results.map((r) => r.fetchedAt).filter(Boolean).sort();
  const expiresList = results.map((r) => r.expiresAt).filter(Boolean).sort();
  return {
    ok: results.every((r) => r.ok) && entries.every((e) => e.valid),
    cached: results.length > 0 && results.every((r) => r.cached),
    stale: results.some((r) => r.stale === true),
    url: results[0] ? results[0].url : null,
    urls: results.map((r) => r.url),
    sources: results.map((r) => ({ name: r.sourceName || null, url: r.url, ok: r.ok, cached: r.cached, contentHash: r.contentHash || null, envelopeSignature: r.envelopeSignature ? r.envelopeSignature.status : null, envelopeOk: r.envelopeOk != null ? r.envelopeOk : null, fetchedAt: r.fetchedAt || null, expiresAt: r.expiresAt || null, cacheFile: r.cacheFile || null, error: r.error || null })),
    sourceCount: results.length,
    contentHash: results.length === 1 ? results[0].contentHash || null : null,
    envelopeSignature: results.length === 1 ? results[0].envelopeSignature || null : null,
    fetchedAt: fetchedList.length ? fetchedList[fetchedList.length - 1] : null,
    expiresAt: expiresList.length ? expiresList[0] : null,
    entries,
    errors,
    invalid: entries.filter((e) => !e.valid),
    cacheFile: results.length === 1 ? results[0].cacheFile || null : null,
    cacheFiles: results.map((r) => r.cacheFile).filter(Boolean),
  };
}

async function syncRemoteCatalog(opts = {}) {
  const home = opts.home || getHome();
  const config = opts.config || {};
  if (!allowRemoteCatalog(config, opts)) throw new Error('remote catalog access is disabled: set catalog.allowRemote=true, pass --allow-remote, or set MARINA_ALLOW_REMOTE_CATALOG=1');
  const sources = resolveRemoteUrls(config, opts);
  const results = [];
  let firstError = null;
  for (const source of sources) {
    try { results.push(await syncOneSource(source, opts, home, config)); }
    catch (e) {
      if (!firstError) firstError = e;
      results.push({ ok: false, cached: false, url: redactUrl(source.url), sourceName: source.name, error: e && e.message ? e.message : String(e), entries: [], errors: [e && e.message ? e.message : String(e)] });
    }
  }
  if (sources.length === 1 && firstError && !(results[0] && results[0].entries && results[0].entries.length)) throw firstError;
  return aggregateResults(results);
}

function listRemoteCatalog(opts = {}) {
  const home = opts.home || getHome();
  const config = opts.config || {};
  if (!allowRemoteCatalog(config, opts)) throw new Error('remote catalog access is disabled: set catalog.allowRemote=true, pass --allow-remote, or set MARINA_ALLOW_REMOTE_CATALOG=1');
  const sources = resolveRemoteUrls(config, opts);
  return aggregateResults(sources.map((s) => listOneSource(s, opts, home, config)));
}

function installRemoteManifest(id, opts = {}) {
  const want = String(id || '').trim();
  if (!want) throw new Error('manifest id is required');
  const listing = listRemoteCatalog(opts);
  const entry = (listing.entries || []).find((e) => e.id === want && e.valid && e.manifest);
  if (!entry) {
    const invalid = (listing.entries || []).find((e) => e.id === want && !e.valid);
    throw new Error(invalid ? 'remote manifest is invalid: ' + want + ': ' + (invalid.errors || []).join('; ') : 'remote manifest not found in catalog: ' + want);
  }
  if (entry.accepted === false || entry.envelopeOk === false) {
    throw new Error('remote manifest rejected by catalog envelope/hash/signature policy: ' + want + ((listing.errors && listing.errors.length) ? ' (' + listing.errors.join('; ') + ')' : ''));
  }
  const manifest = JSON.parse(JSON.stringify(entry.manifest));
  const added = addLocalManifest(manifest, {
    home: opts.home,
    adaptersDir: opts.adaptersDir,
    force: opts.force === true,
    tier: opts.tier === 'verified' || opts.tier === 'community' || opts.tier === 'local' ? opts.tier : undefined,
    publisher: opts.publisher || (manifest.catalog && manifest.catalog.publisher) || 'remote catalog',
    sourceUrl: entry.sourceUrl || entry.summary && entry.summary.sourceUrl || listing.url,
    sourceFetchedAt: entry.fetchedAt || listing.fetchedAt,
  });
  return { ok: true, ...added, installedFrom: entry.sourceUrl || listing.url, remoteSourceName: entry.sourceName || null, remoteFetchedAt: entry.fetchedAt || listing.fetchedAt, entry: inspectCatalogEntry(added.id, { home: opts.home, adaptersDir: opts.adaptersDir }) };
}

function manifestContentKey(manifest) {
  if (!manifest || typeof manifest !== 'object') return '';
  const copy = {};
  for (const [k, v] of Object.entries(manifest)) {
    if (k === 'catalog') continue;
    copy[k] = v;
  }
  return signing.canonicalJson(copy);
}

function compareCatalogVersions(localVersion, remoteVersion) {
  const lp = parseVersion(localVersion);
  const rp = parseVersion(remoteVersion);
  if (!lp || !rp) return null;
  return compareVersions(remoteVersion, localVersion);
}

function outdatedManifests(opts = {}) {
  const home = opts.home || getHome();
  let listing;
  try { listing = listRemoteCatalog(opts); }
  catch (e) {
    const msg = e && e.message ? e.message : String(e);
    return { ok: false, cached: false, url: null, error: msg, errors: [msg], outdated: [], manifests: [] };
  }
  if (!listing.ok) {
    return {
      ok: false, cached: false, url: listing.url || null,
      error: listing.error || (listing.errors || []).join('; ') || 'remote catalog is not synced',
      errors: listing.errors || [], outdated: [], manifests: [],
    };
  }
  const local = loadCatalog({ home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys }).entries.filter((e) => e.local);
  const byId = new Map();
  for (const e of listing.entries || []) if (e && e.id && !byId.has(e.id)) byId.set(e.id, e);
  const list = local.map((p) => {
    const e = byId.get(p.id);
    if (!e) return { id: p.id, installed: p.version || null, latest: null, status: 'not-in-catalog', updateAvailable: false };
    if (!e.valid || !e.manifest || e.accepted === false) {
      return { id: p.id, installed: p.version || null, latest: (e.summary && e.summary.version) || null, status: 'catalog-entry-invalid', updateAvailable: false, errors: e.errors || [] };
    }
    const remoteVersion = (e.summary && e.summary.version) || null;
    const cmp = compareCatalogVersions(p.version, remoteVersion);
    const contentChanged = manifestContentKey(p.manifest) !== manifestContentKey(e.manifest);
    let status; let updateAvailable = false;
    if (cmp == null) { status = 'version-unknown'; }
    else if (cmp > 0) { status = 'update-available'; updateAvailable = true; }
    else if (cmp < 0) { status = 'installed-version-newer'; }
    else if (contentChanged) { status = 'update-available'; updateAvailable = true; }
    else { status = 'up-to-date'; }
    return {
      id: p.id, installed: p.version || null, latest: remoteVersion,
      status, updateAvailable, contentChanged,
      latestPkg: (e.summary && e.summary.pkg) || null,
      sourceUrl: e.sourceUrl || null, sourceName: e.sourceName || null,
    };
  });
  return {
    ok: true, cached: true, url: listing.url, urls: listing.urls || null,
    fetchedAt: listing.fetchedAt, expiresAt: listing.expiresAt,
    envelopeSignature: listing.envelopeSignature || null, contentHash: listing.contentHash || null,
    totalLocal: local.length, outdated: list.filter((m) => m.updateAvailable), manifests: list,
  };
}

async function upgradeRemoteManifest(id, opts = {}) {
  const want = String(id || '').trim();
  if (!want) throw new Error('manifest id is required');
  const home = opts.home || getHome();
  let listing;
  if (opts.refresh === true) listing = await syncRemoteCatalog({ ...opts, force: true });
  else {
    listing = listRemoteCatalog(opts);
    if (!listing.ok || !(listing.entries || []).some((e) => e.id === want && e.valid && e.accepted && e.manifest)) {
      listing = await syncRemoteCatalog({ ...opts, force: true });
    }
  }
  const entry = (listing.entries || []).find((e) => e.id === want && e.valid && e.manifest);
  if (!entry) {
    const invalid = (listing.entries || []).find((e) => e.id === want && !e.valid);
    throw new Error(invalid ? 'remote manifest is invalid: ' + want + ': ' + (invalid.errors || []).join('; ') : 'remote manifest not found in catalog: ' + want);
  }
  if (entry.accepted === false || entry.envelopeOk === false) {
    throw new Error('remote manifest rejected by catalog envelope/hash/signature policy: ' + want + ((listing.errors && listing.errors.length) ? ' (' + listing.errors.join('; ') + ')' : ''));
  }
  let current = null;
  try { current = inspectCatalogEntry(want, { home, adaptersDir: opts.adaptersDir }); } catch (_) { current = null; }
  if (!current) throw new Error('adapter not found in local catalog: ' + want + ' (use install-remote to install it first)');
  if (current.installedState !== 'local' && !(current.local === true)) {
    throw new Error('adapter is not a local catalog manifest: ' + want + ' (built-in adapters are upgraded with Marina itself; use install-remote only to shadow one intentionally)');
  }
  const remoteVersion = (entry.summary && entry.summary.version) || null;
  const cmp = compareCatalogVersions(current.version, remoteVersion);
  const contentChanged = manifestContentKey(current.manifest) !== manifestContentKey(entry.manifest);
  const updateAvailable = cmp != null ? (cmp > 0 || (cmp === 0 && contentChanged)) : false;
  if (!updateAvailable && opts.force !== true) {
    return {
      ok: true, id: want, updated: false,
      reason: cmp == null ? 'version-unknown' : (cmp < 0 ? 'installed-version-newer' : 'up-to-date'),
      version: current.version || null, latest: remoteVersion, contentChanged,
      dryRun: opts.dryRun === true,
    };
  }
  if (opts.dryRun === true) {
    return {
      ok: true, id: want, updated: false, wouldUpdate: true, reinstall: opts.force === true && !updateAvailable,
      previousVersion: current.version || null, version: current.version || null, latest: remoteVersion,
      tier: entry.summary ? entry.summary.tier : null, dryRun: true,
    };
  }
  const res = installRemoteManifest(want, { ...opts, force: true });
  return { ...res, updated: true, previousVersion: current.version || null, latest: remoteVersion, contentChanged };
}

function clearRemoteCatalogCache(opts = {}) {
  const home = opts.home || getHome();
  const dir = opts.cacheDir || cacheDir(home);
  let removed = 0;
  const targets = new Set();
  if (opts.url) {
    let urls = [];
    try { urls = [resolveRemoteUrl({ catalog: { remoteUrl: opts.url } }, { allowRemote: true })]; } catch (_) { urls = []; }
    for (const u of urls) targets.add(path.join(dir, hashOf(u) + '.json'));
  }
  try {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const file = path.join(dir, name);
      if (targets.size && !targets.has(file)) continue;
      fs.unlinkSync(file);
      removed += 1;
    }
  } catch (_) { /* no cache */ }
  return { ok: true, removed, cacheDir: dir };
}

module.exports = {
  CATALOG_SCHEMA, MAX_CATALOG_BYTES, MAX_MANIFESTS, cacheDir,
  normalizeCatalogUrl, normalizeSha256, payloadContentHash, signCatalogPayload, verifyCatalogEnvelope,
  resolveRemoteUrl, resolveRemoteUrls, allowRemoteCatalog, redactUrl,
  syncRemoteCatalog, listRemoteCatalog, installRemoteManifest, outdatedManifests, upgradeRemoteManifest, clearRemoteCatalogCache,
};
