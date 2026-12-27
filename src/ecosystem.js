'use strict';
/**
 * Marina ecosystem catalog (MIT, zero deps).
 * Discovers built-in adapter manifests plus user-installed community manifests
 * under $MARINA_HOME/catalog/manifests, validates them with the Plugin SDK and
 * provides search/inspect/add/remove/health operations for CLI/API.
 */
const fs = require('node:fs');
const path = require('node:path');
const { getHome, loadManifests } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const { validateManifest } = require('./pluginSdk');
const { installedNodeBin, installedUvBin, manifestUvBinName } = require('./adapterPaths');
const { verifyManifestSignatures, loadTrustedKeys, trustKey, untrustKey, listTrustedKeys, generateKeyPair, signManifest } = require('./signing');

function catalogManifestsDir(home) {
  return path.join(home || getHome(), 'catalog', 'manifests');
}

function safeReadJson(file) {
  try { return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
}

function tierFor(id, manifest, local) {
  if (local) return manifest && manifest.catalog && manifest.catalog.tier === 'verified' ? 'verified' : (manifest && manifest.catalog && manifest.catalog.tier === 'local' ? 'local' : 'community');
  if (manifest && manifest.type === 'own') return 'own';
  return 'verified';
}

function loadUserCatalogManifests(home) {
  const out = new Map();
  const dir = catalogManifestsDir(home);
  let names = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort(); } catch (_) { return out; }
  for (const f of names) {
    const r = safeReadJson(path.join(dir, f));
    if (!r.ok || !r.value || typeof r.value !== 'object' || Array.isArray(r.value)) continue;
    const id = String(r.value.id || '').trim();
    if (!id) continue;
    out.set(id, r.value);
  }
  return out;
}

function installedStateFor(manifest, home) {
  if (!manifest) return { installed: false, state: 'unknown' };
  if (manifest.type === 'own') return { installed: true, state: 'builtin' };
  if (manifest.type === 'remote-http') return { installed: true, state: 'remote' };
  if (manifest.type === 'external-npm') {
    const pkg = manifest.source && manifest.source.pkg;
    const hit = pkg ? installedNodeBin(home || getHome(), pkg) : null;
    return hit ? { installed: true, state: 'installed', path: hit.binPath, version: hit.version || null } : { installed: false, state: 'not-installed' };
  }
  if (manifest.type === 'external-pypi') {
    const bin = manifestUvBinName(manifest);
    const exe = bin ? installedUvBin(home || getHome(), bin) : null;
    return exe ? { installed: true, state: 'installed', path: exe, version: (manifest.source && manifest.source.version) || null } : { installed: false, state: 'not-installed' };
  }
  return { installed: false, state: 'unsupported' };
}

function validationFor(manifest, opts = {}) {
  const v = validateManifest(manifest, { requireMetadata: manifest && manifest.catalog && manifest.catalog.tier === 'community' });
  if (v.ok && manifest && Array.isArray(manifest.signatures) && manifest.signatures.length) {
    try {
      const sig = verifyManifestSignatures(manifest, { home: opts.home, trustedKeys: opts.trustedKeys });
      if (sig.status === 'invalid') { v.errors.push('manifest signature verification failed'); v.ok = false; }
    } catch (e) { v.errors.push('manifest signature verification failed: ' + (e && e.message ? e.message : String(e))); v.ok = false; }
  }
  return { valid: v.ok, errors: v.errors, warnings: v.warnings };
}

// Display notes overrides for built-in own adapters whose signed manifest notes
// were written before their standalone in-Marina implementation landed. The
// signed manifest file itself stays untouched so publisher signatures remain valid.
const OWN_NOTE_OVERRIDES = {
  'fast-anything': 'Standalone clean-room Marina own adapter implemented inside Marina with Node.js built-ins (project inspect, workload scan, resources/leaks measurement, size/duplicate/transfer analysis, plans, reports and local sessions). No external fast-anything CLI or package is required or wrapped.',
};

function summarize(manifest, { local = false, file = null, home = null, trustedKeys = null } = {}) {
  const keys = trustedKeys || loadTrustedKeys(home);
  const v = validationFor(manifest, { home, trustedKeys: keys });
  const sig = verifyManifestSignatures(manifest, { home, trustedKeys: keys });
  const source = manifest && manifest.source && typeof manifest.source === 'object' ? manifest.source : {};
  const inst = installedStateFor(manifest, home);
  return {
    id: manifest && manifest.id || null,
    name: manifest && manifest.name || manifest && manifest.id || null,
    type: manifest && manifest.type || null,
    tier: tierFor(manifest && manifest.id, manifest, local),
    license: source.license || null,
    risk: manifest && manifest.risk || null,
    distribution: manifest && manifest.distribution || null,
    defaultEnabled: !!(manifest && manifest.defaultEnabled === true),
    version: source.version || null,
    pkg: source.pkg || null,
    repo: source.repo || null,
    homepage: manifest && manifest.homepage || null,
    tags: Array.isArray(manifest && manifest.tags) ? manifest.tags.slice(0, 20) : [],
    env: Array.isArray(manifest && manifest.env) ? manifest.env.slice(0, 30) : [],
    notes: (manifest && manifest.id && OWN_NOTE_OVERRIDES[manifest.id]) || (manifest && manifest.notes ? String(manifest.notes).slice(0, 600) : ''),
    valid: v.valid,
    errors: v.errors,
    warnings: v.warnings,
    signed: sig.signed,
    trusted: sig.trusted,
    signatureStatus: sig.status,
    signatures: sig.signatures.map((x) => ({ keyId: x.keyId, valid: x.valid, trusted: x.trusted, ...(x.signedAt ? { signedAt: x.signedAt } : {}), ...(x.error ? { error: x.error } : {}) })),
    local: !!local,
    file: file ? String(file) : null,
    installed: inst.installed,
    installedState: inst.state,
    ...(inst.path ? { installedPath: inst.path } : {}),
    ...(inst.version ? { installedVersion: inst.version } : {}),
  };
}

/** Load and validate all built-in and local catalog entries. */
function loadCatalog(opts = {}) {
  const adaptersDir = opts.adaptersDir || path.join(__dirname, '..', 'adapters');
  const home = opts.home || getHome();
  const builtin = loadManifests(adaptersDir);
  const trustedKeys = opts.trustedKeys || loadTrustedKeys(home);
  const entries = [];
  const issues = [];
  for (const [id, manifest] of builtin.entries()) {
    const file = path.join(adaptersDir, id + '.json');
    entries.push({ ...summarize(manifest, { local: false, file, home, trustedKeys }), manifest });
  }
  const localDir = catalogManifestsDir(home);
  let localFiles = [];
  try { localFiles = fs.readdirSync(localDir).filter((f) => f.endsWith('.json')).sort(); } catch (_) { localFiles = []; }
  const seenLocal = new Set();
  for (const f of localFiles) {
    const file = path.join(localDir, f);
    const r = safeReadJson(file);
    if (!r.ok || !r.value || typeof r.value !== 'object' || Array.isArray(r.value)) {
      issues.push({ file, error: r.ok ? 'manifest must be a JSON object' : ('invalid JSON: ' + r.error) });
      continue;
    }
    const manifest = r.value;
    const id = String(manifest.id || '').trim();
    if (!id) { issues.push({ file, error: 'manifest is missing id' }); continue; }
    if (builtin.has(id)) { issues.push({ file, error: 'local manifest id conflicts with built-in adapter: ' + id }); continue; }
    if (seenLocal.has(id)) { issues.push({ file, error: 'duplicate local manifest id: ' + id }); continue; }
    seenLocal.add(id);
    entries.push({ ...summarize(manifest, { local: true, file, home, trustedKeys }), manifest });
  }
  entries.sort((a, b) => {
    const order = { own: 0, verified: 1, community: 2, local: 3 };
    return (order[a.tier] - order[b.tier]) || a.id.localeCompare(b.id);
  });
  return { ok: issues.length === 0, adaptersDir, home, catalogDir: localDir, entries, issues };
}

function listCatalog(opts = {}) {
  const cat = loadCatalog(opts);
  const q = String(opts.query || opts.q || '').trim().toLowerCase();
  let entries = cat.entries.filter((e) => {
    if (opts.type && e.type !== opts.type) return false;
    if (opts.tier && e.tier !== opts.tier) return false;
    if (opts.license && String(e.license || '').toLowerCase() !== String(opts.license).toLowerCase()) return false;
    if (opts.risk && e.risk !== opts.risk) return false;
    if (opts.tag && !e.tags.map((t) => t.toLowerCase()).includes(String(opts.tag).toLowerCase())) return false;
    if (opts.validOnly === true && !e.valid) return false;
    if (opts.signedOnly === true && !e.signed) return false;
    if (opts.trustedOnly === true && !e.trusted) return false;
    if (opts.signatureStatus && e.signatureStatus !== opts.signatureStatus) return false;
    if (q) {
      const hay = [e.id, e.name, e.type, e.tier, e.license, e.risk, e.notes, ...(e.tags || []), e.pkg || ''].join(' ').toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return { ok: true, total: entries.length, catalogTotal: cat.entries.length, issues: cat.issues, entries: entries.map(({ manifest, ...rest }) => rest) };
}

function inspectCatalogEntry(id, opts = {}) {
  const want = String(id || '').trim();
  if (!want) throw new Error('adapter id is required');
  const cat = loadCatalog(opts);
  const hit = cat.entries.find((e) => e.id === want);
  if (!hit) throw new Error('adapter not found in catalog: ' + want);
  const installHint = hit.type === 'own' ? 'built in; no install needed'
    : hit.type === 'remote-http' ? 'remote endpoint; configure credentials in secrets/env'
      : hit.type === 'external-pypi' ? 'install with: marina install-adapters --only ' + hit.id
        : 'install with: marina install-adapters --only ' + hit.id;
  return {
    ok: true,
    ...summarize(hit.manifest, { local: hit.local, file: hit.file, home: cat.home }),
    manifest: hit.manifest,
    installHint,
    addedAt: hit.manifest && hit.manifest.catalog && hit.manifest.catalog.addedAt || null,
    publisher: hit.manifest && hit.manifest.catalog && hit.manifest.catalog.publisher || null,
  };
}

function catalogStats(opts = {}) {
  const cat = loadCatalog(opts);
  const stats = {
    total: cat.entries.length,
    builtin: cat.entries.filter((e) => !e.local).length,
    local: cat.entries.filter((e) => e.local).length,
    valid: cat.entries.filter((e) => e.valid).length,
    invalid: cat.entries.filter((e) => !e.valid).length,
    signed: cat.entries.filter((e) => e.signed).length,
    trusted: cat.entries.filter((e) => e.trusted).length,
    warnings: cat.entries.reduce((n, e) => n + e.warnings.length, 0),
    byTier: {}, byType: {}, byLicense: {}, byRisk: {}, bySignature: {},
    gpl: cat.entries.filter((e) => /GPL/i.test(String(e.license || '')) || e.distribution === 'upstream-gpl-DO-NOT-BUNDLE').length,
    issues: cat.issues,
  };
  for (const e of cat.entries) {
    for (const [k, key] of [['byTier', e.tier], ['byType', e.type || 'unknown'], ['byLicense', e.license || 'unknown'], ['byRisk', e.risk || 'unknown'], ['bySignature', e.signatureStatus || 'unsigned']]) stats[k][key] = (stats[k][key] || 0) + 1;
  }
  if (opts.config && opts.config.adapters) {
    const cfg = opts.config.adapters;
    const enabled = Object.entries(cfg).filter(([, v]) => v && v.enabled !== false).map(([id]) => id);
    stats.config = { enabled: enabled.length, enabledKnownInCatalog: enabled.filter((id) => cat.entries.some((e) => e.id === id)).length, enabledMissingManifest: enabled.filter((id) => !cat.entries.some((e) => e.id === id)) };
  }
  return { ok: cat.issues.length === 0 && stats.invalid === 0, ...stats, catalogDir: cat.catalogDir };
}

function validateCatalog(opts = {}) {
  const cat = loadCatalog(opts);
  const invalid = cat.entries.filter((e) => !e.valid).map((e) => ({ id: e.id, file: e.file, errors: e.errors, warnings: e.warnings }));
  const warnings = cat.entries.filter((e) => e.warnings.length).map((e) => ({ id: e.id, file: e.file, warnings: e.warnings }));
  return { ok: invalid.length === 0 && cat.issues.length === 0, checked: cat.entries.length, invalid, warnings, issues: cat.issues };
}

function addLocalManifest(input, opts = {}) {
  let manifest; let sourceFile = null;
  if (typeof input === 'string') {
    const abs = path.resolve(input);
    const r = safeReadJson(abs);
    if (!r.ok) throw new Error('cannot read manifest ' + input + ': ' + r.error);
    manifest = r.value; sourceFile = abs;
  } else manifest = input && typeof input === 'object' && !Array.isArray(input) ? JSON.parse(JSON.stringify(input)) : null;
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest must be a JSON object');
  const home = opts.home || getHome();
  const trustedKeys = opts.trustedKeys || loadTrustedKeys(home);
  const v = validateManifest(manifest, { requireMetadata: false });
  if (!v.ok) throw new Error('invalid manifest: ' + v.errors.join('; '));
  const sig = verifyManifestSignatures(manifest, { home, trustedKeys });
  if (sig.status === 'invalid') throw new Error('invalid manifest signature: ' + (sig.signatures.map((x) => x.error).filter(Boolean).join('; ') || 'verification failed'));
  const id = String(manifest.id);
  if (!id) throw new Error('manifest is missing id');
  const builtin = loadManifests(opts.adaptersDir || path.join(__dirname, '..', 'adapters'));
  if (builtin.has(id)) throw new Error('cannot add local manifest with built-in adapter id: ' + id);
  const dir = catalogManifestsDir(home);
  const target = path.join(dir, id + '.json');
  if (fs.existsSync(target) && opts.force !== true) throw new Error('local manifest already exists: ' + id + ' (pass force:true to replace)');
  const tier = opts.tier === 'verified' ? 'verified' : (opts.tier === 'local' ? 'local' : (opts.tier ? 'community' : (sig.status === 'trusted' ? 'verified' : 'community')));
  manifest.catalog = { tier, addedAt: new Date().toISOString(), ...(opts.publisher ? { publisher: String(opts.publisher).slice(0, 120) } : {}), ...(opts.sourceUrl ? { sourceUrl: String(opts.sourceUrl).slice(0, 500) } : {}), ...(opts.sourceFetchedAt ? { sourceFetchedAt: String(opts.sourceFetchedAt).slice(0, 60) } : {}), ...(sourceFile ? { sourceName: path.basename(sourceFile) } : {}) };
  fs.mkdirSync(dir, { recursive: true });
  writeFileAtomicSync(target, JSON.stringify(manifest, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
  return { ok: true, id, tier, signed: sig.signed, trusted: sig.trusted, signatureStatus: sig.status, path: target, relativePath: path.relative(home, target).split(path.sep).join('/'), warnings: v.warnings };
}

function removeLocalManifest(id, opts = {}) {
  const want = String(id || '').trim();
  if (!want || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(want)) throw new Error('invalid adapter id: ' + id);
  const builtin = loadManifests(opts.adaptersDir || path.join(__dirname, '..', 'adapters'));
  if (builtin.has(want)) throw new Error('cannot remove built-in adapter manifest: ' + want);
  const home = opts.home || getHome();
  const target = path.join(catalogManifestsDir(home), want + '.json');
  if (!fs.existsSync(target)) throw new Error('local manifest not found: ' + want);
  fs.unlinkSync(target);
  return { ok: true, removed: want, path: target };
}

module.exports = {
  catalogManifestsDir, loadCatalog, listCatalog, inspectCatalogEntry, catalogStats, validateCatalog,
  addLocalManifest, removeLocalManifest, loadUserCatalogManifests, installedStateFor, summarizeCatalogEntry: summarize,
  signing: { generateKeyPair, signManifest, verifyManifestSignatures, loadTrustedKeys, listTrustedKeys, trustKey, untrustKey },
};
