'use strict';
/**
 * Marina remote resource-pack catalog (MIT, zero deps).
 * Optional, explicit, read-only HTTPS index of marina.pack/v1 packs. Remote packs are
 * never auto-installed: an index entry must validate, then the user explicitly installs
 * it with `marina pack install-remote <id>`, which re-validates the fetched pack.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getHome } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const packs = require('./packs');
const signing = require('./signing');
const { normalizeCatalogUrl, redactUrl } = require('./catalogRemote');

const PACK_INDEX_SCHEMA = 'marina.pack-catalog/v1';
const MAX_INDEX_BYTES = 1024 * 1024;
const MAX_PACK_BYTES = 8 * 1024 * 1024;
const MAX_ENTRIES = 200;
const DEFAULT_TIMEOUT_MS = 15000;
const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;

function cacheDir(home) { return path.join(home || getHome(), 'packs', 'remote-cache'); }
function hashOf(s) { return crypto.createHash('sha256').update(String(s || '')).digest('hex'); }
function normalizeSha256(v) {
  const raw = String(v == null ? '' : v).trim().toLowerCase();
  if (!raw) return '';
  if (!SHA256_RE.test(raw)) throw new Error('expected SHA-256 must be 64 hex characters');
  return raw;
}
function indexContentHash(index) {
  const list = index && Array.isArray(index.packs) ? index.packs : [];
  return hashOf(signing.canonicalJson({ schema: PACK_INDEX_SCHEMA, packs: list }));
}
function signPackIndex(index, privateKeyPem, opts = {}) {
  const base = { schema: PACK_INDEX_SCHEMA, packs: index && Array.isArray(index.packs) ? index.packs : [] };
  const sig = signing.signObject(base, privateKeyPem, opts);
  const existing = Array.isArray(index && index.signatures) ? index.signatures.filter((s) => s && s.keyId !== sig.keyId) : [];
  return { schema: PACK_INDEX_SCHEMA, ...(index && index.name ? { name: index.name } : {}), packs: base.packs, signatures: [...existing, sig] };
}
function verifyPackIndexEnvelope(index, opts = {}) {
  if (!index || !Array.isArray(index.signatures) || !index.signatures.length) {
    return { status: 'unsigned', signed: false, valid: false, trusted: false, signatures: [] };
  }
  const signedObj = { schema: PACK_INDEX_SCHEMA, packs: Array.isArray(index.packs) ? index.packs : [], signatures: index.signatures };
  return signing.verifyManifestSignatures(signedObj, { home: opts.home, trustedKeys: opts.trustedKeys });
}

function resolvePackIndexUrl(config, opts = {}) {
  const candidates = [
    opts.url,
    config && config.catalog && config.catalog.packRemoteUrl,
    process.env.MARINA_PACK_CATALOG_URL,
  ];
  for (const c of candidates) if (c != null && String(c).trim()) return normalizeCatalogUrl(c);
  throw new Error('no remote pack catalog URL configured (pass --url, set catalog.packRemoteUrl or MARINA_PACK_CATALOG_URL)');
}
function allowRemotePacks(config, opts = {}) {
  return opts.allowRemote === true
    || (config && config.catalog && config.catalog.allowRemote === true)
    || process.env.MARINA_ALLOW_REMOTE_PACKS === '1';
}
function resolveExpectedSha256(config, opts = {}) {
  const candidates = [opts.sha256, opts.expectedSha256, config && config.catalog && config.catalog.packRemoteSha256];
  for (const c of candidates) { const n = normalizeSha256(c); if (n) return n; }
  return '';
}
function resolveRequireSignature(config, opts = {}) {
  return opts.requireSignature === true
    || (config && config.catalog && config.catalog.packRequireRemoteSignature === true)
    || process.env.MARINA_REQUIRE_PACK_SIGNATURE === '1';
}
function ttlMs(config) {
  const raw = Number(config && config.catalog && config.catalog.remoteCacheTtlMs);
  if (!Number.isFinite(raw) || raw < 1000) return 600000;
  return Math.min(raw, 30 * 60 * 1000);
}

async function fetchRemoteJson(url, timeoutMs, maxBytes, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  try {
    const res = await fetch(url, { redirect: 'error', signal: controller.signal, headers: { accept: 'application/json', 'user-agent': 'marina-pack-catalog/1' } });
    if (!res.ok) throw new Error(label + ' returned HTTP ' + res.status);
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value ? value.length : 0;
        if (total > maxBytes) { try { await reader.cancel(); } catch (_) { /* ignore */ } throw new Error(label + ' body exceeds ' + maxBytes + ' bytes'); }
        if (value) chunks.push(value);
      }
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    const text = await res.text();
    if (text.length > maxBytes) throw new Error(label + ' body exceeds ' + maxBytes + ' bytes');
    return JSON.parse(text);
  } finally { clearTimeout(timer); }
}

function resolveEntryUrl(entryUrl, indexUrl) {
  const resolved = new URL(String(entryUrl || ''), indexUrl).toString();
  return normalizeCatalogUrl(resolved);
}

function validatePackIndex(index, opts = {}) {
  const errors = [];
  const entries = [];
  const contentHash = indexContentHash(index);
  let expectedSha256 = '';
  try { expectedSha256 = resolveExpectedSha256(opts.config, opts); } catch (e) { errors.push(e.message); }
  const hashOk = !expectedSha256 || expectedSha256 === contentHash;
  if (expectedSha256 && !hashOk) errors.push('remote pack catalog content hash mismatch (expected ' + expectedSha256.slice(0, 12) + '…, got ' + contentHash.slice(0, 12) + '…)');
  const envelope = verifyPackIndexEnvelope(index, { home: opts.home, trustedKeys: opts.trustedKeys });
  const requireSig = resolveRequireSignature(opts.config, opts);
  let signatureOk = true;
  if (envelope.status === 'invalid') { signatureOk = false; errors.push('remote pack catalog envelope signature verification failed: ' + (envelope.signatures.map((x) => x.error).filter(Boolean).join('; ') || 'invalid signature')); }
  if (requireSig && envelope.status !== 'trusted') { signatureOk = false; errors.push('remote pack catalog requires a trusted publisher signature (status: ' + envelope.status + ')'); }
  const envelopeOk = hashOk && signatureOk;
  if (!index || typeof index !== 'object' || Array.isArray(index)) {
    return { ok: false, errors: ['pack catalog index must be a JSON object'], entries, contentHash, expectedSha256, envelope, envelopeOk };
  }
  if (index.schema !== PACK_INDEX_SCHEMA) errors.push('unsupported pack catalog schema: ' + String(index.schema || '(missing)') + ' (expected ' + PACK_INDEX_SCHEMA + ')');
  if (!Array.isArray(index.packs)) errors.push('pack catalog packs must be an array');
  const list = Array.isArray(index.packs) ? index.packs : [];
  if (list.length > MAX_ENTRIES) errors.push('pack catalog contains too many entries (max ' + MAX_ENTRIES + ')');
  const seen = new Set();
  const baseUrl = opts.url || null;
  for (const [i, raw] of list.slice(0, MAX_ENTRIES).entries()) {
    const entryErrors = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { entries.push({ id: '(index ' + i + ')', valid: false, accepted: false, envelopeOk, contentHash, errors: ['pack catalog entry must be an object'] }); continue; }
    const id = String(raw.id || '').trim();
    if (!PACK_ID_RE.test(id)) entryErrors.push('pack id must match [a-z0-9][a-z0-9-]{0,63}');
    if (!raw.name || typeof raw.name !== 'string') entryErrors.push('pack name is required');
    if (!raw.version || typeof raw.version !== 'string') entryErrors.push('pack version is required');
    if (raw.tags != null && (!Array.isArray(raw.tags) || raw.tags.some((t) => typeof t !== 'string'))) entryErrors.push('pack tags must be an array of strings');
    let url = null;
    try { url = baseUrl ? resolveEntryUrl(raw.url, baseUrl) : (raw.url ? normalizeCatalogUrl(raw.url) : null); }
    catch (e) { entryErrors.push('pack url is invalid: ' + e.message); }
    if (!raw.url) entryErrors.push('pack url is required');
    let sha256 = '';
    if (raw.sha256 != null && String(raw.sha256).trim()) {
      try { sha256 = normalizeSha256(raw.sha256); } catch (e) { entryErrors.push(e.message); }
    }
    if (id && seen.has(id)) entryErrors.push('duplicate pack id in catalog: ' + id);
    if (id) seen.add(id);
    entries.push({
      id: id || '(index ' + i + ')',
      name: raw.name || null,
      version: raw.version || null,
      author: raw.author || null,
      description: raw.description ? String(raw.description).slice(0, 600) : '',
      tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 20) : [],
      url: url ? redactUrl(url) : (raw.url ? redactUrl(String(raw.url)) : null),
      resolvedUrl: url,
      sha256: sha256 || null,
      valid: entryErrors.length === 0,
      accepted: entryErrors.length === 0 && envelopeOk,
      envelopeOk, contentHash,
      errors: entryErrors,
    });
  }
  return { ok: errors.length === 0 && envelopeOk && entries.every((e) => e.valid), errors, entries, contentHash, expectedSha256, envelope, envelopeOk };
}

function readCache(file, maxAgeMs) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    if (raw.length > MAX_INDEX_BYTES * 2) return { ok: false, error: 'cache file too large' };
    const j = JSON.parse(raw);
    if (!j || typeof j !== 'object' || j.schema !== PACK_INDEX_SCHEMA) return { ok: false, error: 'invalid cache schema' };
    const age = Date.now() - (Date.parse(j.fetchedAt) || 0);
    if (maxAgeMs != null && age > maxAgeMs) return { ok: false, error: 'cache expired', stale: j };
    return { ok: true, cache: j, age };
  } catch (_) { return { ok: false, error: 'cache missing or unreadable' }; }
}

function cachedIndexPayload(cache) {
  return { schema: PACK_INDEX_SCHEMA, name: cache.name || undefined, packs: Array.isArray(cache.packs) ? cache.packs : [], signatures: Array.isArray(cache.signatures) ? cache.signatures : [] };
}

async function syncPackIndex(opts = {}) {
  const home = opts.home || getHome();
  const config = opts.config || {};
  if (!allowRemotePacks(config, opts)) throw new Error('remote pack catalog access is disabled: set catalog.allowRemote=true, pass --allow-remote, or set MARINA_ALLOW_REMOTE_PACKS=1');
  const url = resolvePackIndexUrl(config, opts);
  const dir = opts.cacheDir || cacheDir(home);
  const file = path.join(dir, hashOf(url) + '.json');
  const expectedSha256 = resolveExpectedSha256(config, opts);
  const maxAge = opts.force === true ? null : ttlMs(config);
  if (maxAge != null) {
    const cached = readCache(file, maxAge);
    if (cached.ok) {
      const v = validatePackIndex(cachedIndexPayload(cached.cache), { home, config, url, sha256: expectedSha256 || undefined, requireSignature: opts.requireSignature === true, trustedKeys: opts.trustedKeys });
      return { ok: v.ok, cached: true, url: redactUrl(url), fetchedAt: cached.cache.fetchedAt, expiresAt: cached.cache.expiresAt, entries: v.entries, errors: v.errors, contentHash: v.contentHash, expectedSha256: v.expectedSha256 || null, envelopeSignature: v.envelope, envelopeOk: v.envelopeOk, cacheFile: file };
    }
  }
  const fetchedAt = new Date().toISOString();
  const fetchedMs = Date.now();
  const expiresAt = new Date(fetchedMs + ttlMs(config)).toISOString();
  let index;
  try { index = await fetchRemoteJson(url, opts.timeoutMs, MAX_INDEX_BYTES, 'remote pack catalog'); }
  catch (e) {
    const stale = readCache(file, null);
    if (stale.ok) return { ok: false, cached: true, stale: true, error: e && e.message ? e.message : String(e), url: redactUrl(url), fetchedAt: stale.cache.fetchedAt, expiresAt: stale.cache.expiresAt, entries: [], errors: [e && e.message ? e.message : String(e)], cacheFile: file };
    throw e;
  }
  const v = validatePackIndex(index, { home, config, url, trustedKeys: opts.trustedKeys, sha256: expectedSha256 || undefined, requireSignature: opts.requireSignature === true });
  const cache = {
    schema: PACK_INDEX_SCHEMA, url: redactUrl(url), fetchedAt, fetchedMs, expiresAt,
    name: index && index.name || undefined,
    contentHash: v.contentHash,
    signatures: Array.isArray(index && index.signatures) ? index.signatures : [],
    packs: Array.isArray(index && index.packs) ? index.packs : [],
    errors: v.errors,
  };
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomicSync(file, JSON.stringify(cache, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  return { ok: v.ok, cached: false, url: redactUrl(url), fetchedAt, expiresAt, entries: v.entries, errors: v.errors, contentHash: v.contentHash, expectedSha256: v.expectedSha256 || null, envelopeSignature: v.envelope, envelopeOk: v.envelopeOk, cacheFile: file };
}

function listPackIndex(opts = {}) {
  const home = opts.home || getHome();
  const config = opts.config || {};
  if (!allowRemotePacks(config, opts)) throw new Error('remote pack catalog access is disabled: set catalog.allowRemote=true, pass --allow-remote, or set MARINA_ALLOW_REMOTE_PACKS=1');
  const url = resolvePackIndexUrl(config, opts);
  const file = path.join(opts.cacheDir || cacheDir(home), hashOf(url) + '.json');
  const cached = readCache(file, opts.force === true ? null : ttlMs(config));
  if (!cached.ok) return { ok: false, cached: false, url: redactUrl(url), error: cached.error + ' (run marina pack sync)', entries: [], errors: [] };
  const expectedSha256 = resolveExpectedSha256(config, opts);
  const v = validatePackIndex(cachedIndexPayload(cached.cache), { home, config, url, trustedKeys: opts.trustedKeys, sha256: expectedSha256 || undefined, requireSignature: opts.requireSignature === true });
  return { ok: v.ok, cached: true, url: redactUrl(url), fetchedAt: cached.cache.fetchedAt, expiresAt: cached.cache.expiresAt, entries: v.entries, errors: [...v.errors, ...(cached.cache.errors || [])], contentHash: v.contentHash, expectedSha256: v.expectedSha256 || null, envelopeSignature: v.envelope, envelopeOk: v.envelopeOk, cacheFile: file };
}

async function installRemotePack(id, opts = {}) {
  const want = String(id || '').trim();
  if (!want) throw new Error('pack id is required');
  let listing = listPackIndex(opts);
  if (!listing.ok || !(listing.entries || []).some((e) => e.id === want && e.valid && e.accepted)) {
    listing = await syncPackIndex({ ...opts, force: true });
  }
  const entry = (listing.entries || []).find((e) => e.id === want && e.valid && e.resolvedUrl);
  if (!entry) {
    const invalid = (listing.entries || []).find((e) => e.id === want && !e.valid);
    throw new Error(invalid ? 'remote pack is invalid: ' + want + ': ' + (invalid.errors || []).join('; ') : 'remote pack not found in catalog: ' + want);
  }
  if (entry.accepted === false || entry.envelopeOk === false) {
    throw new Error('remote pack rejected by catalog envelope/hash/signature policy: ' + want + ((listing.errors && listing.errors.length) ? ' (' + listing.errors.join('; ') + ')' : ''));
  }
  let packJson;
  try { packJson = await fetchRemoteJson(entry.resolvedUrl, opts.timeoutMs, MAX_PACK_BYTES, 'remote pack ' + want); }
  catch (e) { throw new Error('failed to fetch remote pack ' + want + ': ' + (e && e.message ? e.message : String(e))); }
  const pack = packs.readPack(packJson);
  if (String(pack.id || '') !== want) throw new Error('remote pack id mismatch (index says ' + want + ', pack says ' + String(pack.id || '(missing)') + ')');
  if (entry.sha256) {
    if (!pack.contentHash) throw new Error('remote pack is missing contentHash required by catalog pin');
    if (String(pack.contentHash).toLowerCase() !== entry.sha256) throw new Error('remote pack content hash mismatch for ' + want + ' (expected ' + entry.sha256.slice(0, 12) + '…, got ' + String(pack.contentHash).slice(0, 12) + '…)');
  }
  const v = packs.validatePack(pack, { home: opts.home, trustedKeys: opts.trustedKeys });
  if (!v.ok) throw new Error('invalid remote pack: ' + v.errors.join('; '));
  if (opts.requirePackSignature === true && v.signature.status !== 'trusted') throw new Error('remote pack requires a trusted publisher signature (status: ' + v.signature.status + ')');
  const installed = packs.installPack(pack, { home: opts.home, force: opts.force === true, dryRun: opts.dryRun === true, trustedKeys: opts.trustedKeys });
  return { ok: true, ...installed, installedFrom: entry.url, catalogUrl: listing.url, remoteFetchedAt: listing.fetchedAt };
}

function outdatedPacks(opts = {}) {
  const home = opts.home || getHome();
  const listing = listPackIndex(opts);
  if (!listing.ok) {
    return {
      ok: false, cached: false, url: listing.url || null,
      error: listing.error || (listing.errors || []).join('; ') || 'remote pack catalog is not synced',
      errors: listing.errors || [], outdated: [], packs: [],
    };
  }
  const installed = packs.listInstalledPacks({ home });
  const byId = new Map();
  for (const e of listing.entries || []) if (e && e.id && !byId.has(e.id)) byId.set(e.id, e);
  const list = installed.map((p) => {
    const e = byId.get(p.id);
    if (!e) return { id: p.id, installed: p.version, latest: null, status: 'not-in-catalog', updateAvailable: false };
    if (!e.valid || e.accepted === false) {
      return { id: p.id, installed: p.version, latest: e.version || null, status: 'catalog-entry-invalid', updateAvailable: false, errors: e.errors || [] };
    }
    const cmp = packs.compareVersions(e.version, p.version);
    return {
      id: p.id, installed: p.version, latest: e.version || null,
      status: cmp > 0 ? 'update-available' : 'up-to-date', updateAvailable: cmp > 0,
      latestUrl: e.url || null, sha256: e.sha256 || null, sourceName: e.sourceName || null,
    };
  });
  return {
    ok: true, cached: true, url: listing.url, fetchedAt: listing.fetchedAt, expiresAt: listing.expiresAt,
    envelopeSignature: listing.envelopeSignature || null, contentHash: listing.contentHash || null,
    totalInstalled: installed.length, outdated: list.filter((p) => p.updateAvailable), packs: list,
  };
}

async function upgradeRemotePack(id, opts = {}) {
  const want = String(id || '').trim();
  if (!want) throw new Error('pack id is required');
  const home = opts.home || getHome();
  let listing;
  if (opts.refresh === true) listing = await syncPackIndex({ ...opts, force: true });
  else {
    listing = listPackIndex(opts);
    if (!listing.ok || !(listing.entries || []).some((e) => e.id === want && e.valid && e.accepted)) {
      listing = await syncPackIndex({ ...opts, force: true });
    }
  }
  const entry = (listing.entries || []).find((e) => e.id === want && e.valid && e.resolvedUrl);
  if (!entry) {
    const invalid = (listing.entries || []).find((e) => e.id === want && !e.valid);
    throw new Error(invalid ? 'remote pack is invalid: ' + want + ': ' + (invalid.errors || []).join('; ') : 'remote pack not found in catalog: ' + want);
  }
  if (entry.accepted === false || entry.envelopeOk === false) {
    throw new Error('remote pack rejected by catalog envelope/hash/signature policy: ' + want + ((listing.errors && listing.errors.length) ? ' (' + listing.errors.join('; ') + ')' : ''));
  }
  const current = packs.listInstalledPacks({ home }).find((p) => p.id === want) || null;
  const cmp = current ? packs.compareVersions(entry.version, current.version) : 1;
  if (current && cmp <= 0 && opts.force !== true) {
    return {
      ok: true, id: want, updated: false,
      reason: cmp === 0 ? 'up-to-date' : 'installed-version-newer',
      version: current.version, latest: entry.version || null, dryRun: opts.dryRun === true,
    };
  }
  const res = await installRemotePack(want, { ...opts, force: true });
  return {
    ...res, updated: opts.dryRun === true ? false : true,
    previousVersion: current ? current.version : null, latest: entry.version || null,
    ...(opts.dryRun === true ? { wouldUpdate: true } : {}),
  };
}

function clearPackIndexCache(opts = {}) {
  const home = opts.home || getHome();
  const dir = opts.cacheDir || cacheDir(home);
  let removed = 0;
  const targets = new Set();
  if (opts.url) {
    try { targets.add(path.join(dir, hashOf(normalizeCatalogUrl(opts.url)) + '.json')); } catch (_) { /* ignore */ }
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
  PACK_INDEX_SCHEMA, MAX_INDEX_BYTES, MAX_PACK_BYTES, MAX_ENTRIES, cacheDir,
  normalizeSha256, indexContentHash, signPackIndex, verifyPackIndexEnvelope,
  resolvePackIndexUrl, allowRemotePacks, redactUrl,
  validatePackIndex, syncPackIndex, listPackIndex, installRemotePack, outdatedPacks, upgradeRemotePack, clearPackIndexCache,
};
