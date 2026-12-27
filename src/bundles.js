'use strict';
/**
 * Marina portable profile bundles (MIT, zero deps).
 * Export/import shareable, secret-free configuration profiles (adapter enables and safe
 * settings, policies, modes/context, prompts/tools flags, safe dashboard prefs) with
 * schema validation and content integrity hashes. Secrets/envVars/headers/tokens are
 * never included.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const pkg = require('../package.json');
const { loadConfig, validateConfig } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const signing = require('./signing');

const BUNDLE_SCHEMA = 'marina.bundle/v1';
const SAFE_ADAPTER_KEYS = [
  'enabled', 'roots', 'allowedDomains', 'allowWrite', 'allowLocal', 'allowUrlOverride', 'allowDataUrls',
  'dir', 'database', 'healthUrl', 'allowedContainers', 'allowContainers',
];
const SAFE_DASHBOARD_KEYS = ['autoOpen', 'popup', 'navHighlight', 'theme'];
const TOP_LEVEL_PROFILE_KEYS = ['mode', 'context', 'languageServers', 'languageServersAuto', 'languageServersExcluded', 'fileEncoding'];
const SAFE_CATALOG_KEYS = ['allowRemote', 'remoteCacheTtlMs', 'remoteSha256', 'requireRemoteSignature', 'packRemoteSha256', 'packRequireRemoteSignature'];
// Aligned with audit SECRET_KEY_RE (plus envVars/headers): apiKey/Authorization/
// cookie/sessionId/privateKey/dsn fields are secret-bearing too and must fail
// bundle validation, not just token/password-shaped names.
const SECRET_FIELD_RE = /(token|secret|password|passwd|authorization|cookie|api[_-]?key|access[_-]?key|private[_-]?key|session|dsn|credentials|envVars|headers)/i;
function scrubCatalogUrl(raw) {
  const value = String(raw == null ? '' : raw);
  try {
    const u = new URL(value);
    u.username = ''; u.password = ''; u.search = ''; u.hash = '';
    return u.toString();
  } catch (_) { return value.replace(/\/\/[^/@]*@/, '//'); }
}
function sanitizeCatalog(cfg, projectDir) {
  if (!isObj(cfg)) return null;
  const out = {};
  for (const k of SAFE_CATALOG_KEYS) if (cfg[k] !== undefined) out[k] = clone(cfg[k]);
  const primary = cfg.remoteUrl != null && String(cfg.remoteUrl).trim() ? scrubCatalogUrl(cfg.remoteUrl) : '';
  if (primary) out.remoteUrl = primary;
  const packUrl = cfg.packRemoteUrl != null && String(cfg.packRemoteUrl).trim() ? scrubCatalogUrl(cfg.packRemoteUrl) : '';
  if (packUrl) out.packRemoteUrl = packUrl;
  if (cfg.bundle !== undefined) {
    if (isObj(cfg.bundle)) {
      const nested = clone(cfg.bundle);
      if (!nested.projectDir && projectDir) nested.projectDir = projectDir;
      if (isObj(nested.catalog)) delete nested.catalog.bundle;
      out.bundle = profileFromConfig(nested);
    }
  }
  if (Array.isArray(cfg.sources)) {
    out.sources = cfg.sources.map((src) => {
      if (typeof src === 'string') return scrubCatalogUrl(src);
      if (isObj(src)) {
        const s = { url: scrubCatalogUrl(src.url || '') };
        if (src.name) s.name = String(src.name).slice(0, 80);
        if (src.sha256) s.sha256 = String(src.sha256).toLowerCase();
        if (src.requireSignature != null) s.requireSignature = src.requireSignature === true;
        return s;
      }
      return src;
    }).filter((s) => (typeof s === 'string' && s) || (isObj(s) && s.url));
  }
  return Object.keys(out).length ? out : null;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
function hashOf(obj) { return crypto.createHash('sha256').update(canonicalJson(obj)).digest('hex'); }
function slug(s) { return String(s || 'bundle').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'bundle'; }
function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function clone(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

function portableValue(v, projectDir) {
  if (typeof v === 'string') {
    if (projectDir) {
      const raw = path.resolve(String(projectDir));
      const variants = [...new Set([
        raw,
        raw.replace(/\\/g, '/'),
        raw.replace(/\//g, '\\'),
      ])].filter(Boolean).sort((a, b) => b.length - a.length);
      let out = v;
      for (const variant of variants) {
        const esc = variant.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out = out.replace(new RegExp(esc, 'gi'), '${PROJECT_DIR}');
      }
      return out;
    }
    return v;
  }
  if (Array.isArray(v)) return v.map((x) => portableValue(x, projectDir));
  return v;
}

function sanitizeAdapters(config) {
  const out = {};
  const adapters = isObj(config && config.adapters) ? config.adapters : {};
  for (const [id, raw] of Object.entries(adapters)) {
    if (!isObj(raw)) continue;
    const safe = {};
    for (const key of SAFE_ADAPTER_KEYS) {
      if (raw[key] === undefined) continue;
      if (key === 'roots' || key === 'allowedDomains' || key === 'allowedContainers') {
        safe[key] = portableValue(clone(raw[key]), config && config.projectDir);
      } else safe[key] = portableValue(clone(raw[key]), config && config.projectDir);
    }
    if (Object.keys(safe).length) out[id] = safe;
  }
  return out;
}

function profileFromConfig(config) {
  const c = isObj(config) ? config : {};
  const profile = { adapters: sanitizeAdapters(c) };
  for (const k of TOP_LEVEL_PROFILE_KEYS) if (c[k] !== undefined) profile[k] = portableValue(clone(c[k]), c.projectDir);
  if (isObj(c.policy)) profile.policy = clone(c.policy);
  if (isObj(c.tools)) profile.tools = clone(c.tools);
  if (isObj(c.prompts)) profile.prompts = clone(c.prompts);
  const catalogIn = isObj(c.catalog) ? clone(c.catalog) : null;
  if (c.bundle !== undefined && (!catalogIn || catalogIn.bundle === undefined)) {
    if (catalogIn) catalogIn.bundle = c.bundle;
    else profile.catalog = sanitizeCatalog({ bundle: c.bundle }, c.projectDir);
  }
  if (!profile.catalog) {
    const catalog = sanitizeCatalog(catalogIn ? catalogIn : null, c.projectDir);
    if (catalog) profile.catalog = catalog;
  }
  if (isObj(c.dashboard)) {
    const dash = {};
    for (const k of SAFE_DASHBOARD_KEYS) if (c.dashboard[k] !== undefined) dash[k] = clone(c.dashboard[k]);
    if (Object.keys(dash).length) profile.dashboard = dash;
  }
  return profile;
}

function buildBundle(opts = {}) {
  let config = opts.config;
  if (!config && opts.configPath) config = loadConfig({ configPath: opts.configPath }).config;
  if (!config) throw new Error('config or configPath is required to build a bundle');
  const profile = profileFromConfig(config);
  const name = String(opts.name || 'Marina profile').trim() || 'Marina profile';
  const version = String(opts.version || '1.0.0').trim();
  const base = {
    schema: BUNDLE_SCHEMA,
    kind: 'profile',
    id: slug(opts.id || name),
    name,
    version,
    description: String(opts.description || ''),
    author: String(opts.author || ''),
    tags: Array.isArray(opts.tags) ? opts.tags.map(String).slice(0, 20) : [],
    marinaVersion: pkg.version,
    createdAt: new Date().toISOString(),
    profile,
  };
  base.contentHash = hashOf({ schema: base.schema, kind: base.kind, id: base.id, name: base.name, version: base.version, profile: base.profile });
  return base;
}

function exportBundle(configOrPath, outFile, opts = {}) {
  if (!outFile) throw new Error('output file is required');
  let config = configOrPath;
  if (typeof configOrPath === 'string') config = loadConfig({ configPath: configOrPath }).config;
  let bundle = buildBundle({ ...opts, config });
  if (opts.signKeyPem) {
    bundle = signBundle(bundle, opts.signKeyPem, { publisher: opts.publisher || 'Marina Team', home: opts.home });
    const v = validateBundle(bundle, { home: opts.home });
    if (v.signature.status === 'invalid') throw new Error('signed bundle failed verification');
  }
  const abs = path.resolve(String(outFile));
  if (fs.existsSync(abs) && opts.force !== true) throw new Error('output file already exists: ' + outFile + ' (pass force:true to overwrite)');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  writeFileAtomicSync(abs, JSON.stringify(bundle, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
  return { ok: true, path: abs, bytes: Buffer.byteLength(JSON.stringify(bundle)), bundle: { id: bundle.id, name: bundle.name, version: bundle.version, adapters: Object.keys(bundle.profile.adapters || {}).length, hash: bundle.contentHash, signed: Array.isArray(bundle.signatures) && bundle.signatures.length > 0, signatureStatus: opts.signKeyPem ? verifyBundleSignatures(bundle, { home: opts.home }).status : 'unsigned' } };
}

function readBundleInput(input) {
  if (isObj(input)) return input;
  if (typeof input !== 'string') throw new Error('bundle must be a file path, JSON string or object');
  const raw = fs.existsSync(input) ? fs.readFileSync(input, 'utf8') : input;
  try { return JSON.parse(raw); } catch (e) { throw new Error('invalid bundle JSON: ' + (e && e.message ? e.message : String(e))); }
}

function bundleContentHash(bundle) {
  return hashOf({ schema: bundle.schema, kind: bundle.kind, id: bundle.id, name: bundle.name, version: bundle.version, profile: bundle.profile });
}

function verifyBundleSignatures(bundle, opts = {}) {
  if (!isObj(bundle) || !Array.isArray(bundle.signatures) || !bundle.signatures.length) {
    return { status: 'unsigned', signed: false, valid: false, trusted: false, signatures: [] };
  }
  return signing.verifyManifestSignatures(bundle, { home: opts.home, trustedKeys: opts.trustedKeys });
}

function signBundle(bundle, privateKeyPem, opts = {}) {
  if (!isObj(bundle)) throw new Error('bundle must be an object');
  const copy = { ...bundle };
  delete copy.signatures;
  delete copy.signature;
  if (copy.schema === BUNDLE_SCHEMA) {
    const expect = bundleContentHash(copy);
    if (copy.contentHash && copy.contentHash !== expect) throw new Error('bundle contentHash mismatch; refusing to sign a corrupted bundle');
    copy.contentHash = expect;
  }
  const pre = validateBundle({ ...copy, signatures: undefined }, { home: opts.home, trustedKeys: opts.trustedKeys });
  if (!pre.ok) throw new Error('invalid bundle: ' + pre.errors.join('; '));
  const sig = signing.signObject(copy, privateKeyPem, opts);
  const existing = Array.isArray(bundle.signatures) ? bundle.signatures.filter((s) => s && s.keyId !== sig.keyId) : [];
  return { ...copy, signatures: [...existing, sig] };
}

function validateBundle(bundle, opts = {}) {
  const errors = [];
  const warnings = [];
  const signature = verifyBundleSignatures(bundle, opts);
  if (!isObj(bundle)) return { ok: false, errors: ['bundle must be an object'], warnings, hashVerified: false, signature };
  if (bundle.schema !== BUNDLE_SCHEMA) errors.push('unsupported bundle schema: ' + String(bundle.schema || '(missing)'));
  if (bundle.kind !== 'profile') errors.push('unsupported bundle kind: ' + String(bundle.kind || '(missing)'));
  if (!bundle.name || typeof bundle.name !== 'string') errors.push('bundle name is required');
  if (!isObj(bundle.profile)) errors.push('profile object is required');
  if (isObj(bundle.profile)) {
    if (bundle.profile.adapters != null && !isObj(bundle.profile.adapters)) errors.push('profile.adapters must be an object');
    if (isObj(bundle.profile.adapters)) {
      for (const [id, cfg] of Object.entries(bundle.profile.adapters)) {
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) errors.push('invalid adapter id in bundle: ' + id);
        if (!isObj(cfg)) { errors.push('profile.adapters.' + id + ' must be an object'); continue; }
        for (const k of Object.keys(cfg)) {
          if (SECRET_FIELD_RE.test(k)) errors.push('bundle must not contain secret-bearing adapter field: ' + id + '.' + k);
        }
      }
    }
    if (isObj(bundle.profile.catalog) && isObj(bundle.profile.catalog.bundle) && isObj(bundle.profile.catalog.bundle.adapters)) {
      for (const [id, cfg] of Object.entries(bundle.profile.catalog.bundle.adapters)) {
        if (!isObj(cfg)) continue;
        for (const k of Object.keys(cfg)) {
          if (SECRET_FIELD_RE.test(k)) errors.push('bundle must not contain secret-bearing bundle-target adapter field: ' + id + '.' + k);
        }
      }
    }
    if (bundle.profile.dashboard && isObj(bundle.profile.dashboard)) {
      for (const k of Object.keys(bundle.profile.dashboard)) if (!SAFE_DASHBOARD_KEYS.includes(k)) warnings.push('dashboard field not in safe allowlist will be ignored: ' + k);
    }
  }
  const expect = isObj(bundle) && bundle.schema === BUNDLE_SCHEMA ? bundleContentHash(bundle) : null;
  const hashVerified = !!(bundle && typeof bundle.contentHash === 'string' && expect && bundle.contentHash === expect);
  if (bundle && bundle.contentHash && !hashVerified) errors.push('bundle contentHash mismatch (file was modified or corrupted)');
  if (bundle && !bundle.contentHash) warnings.push('bundle has no contentHash; integrity cannot be verified');
  if (bundle && bundle.signatures != null) {
    if (!Array.isArray(bundle.signatures)) errors.push('bundle signatures must be an array');
    else {
      if (bundle.signatures.length > 8) errors.push('bundle has too many signatures (max 8)');
      if (signature.status === 'invalid') errors.push('bundle signature verification failed: ' + (signature.signatures.map((s) => s.error).filter(Boolean).join('; ') || 'invalid signature'));
    }
  }
  if (opts.requireSignature === true && signature.status !== 'trusted') errors.push('bundle requires a trusted publisher signature (status: ' + signature.status + ')');
  if (bundle && Array.isArray(bundle.tags) && bundle.tags.some((t) => /gpl/i.test(String(t)))) warnings.push('bundle tags mention GPL; ensure no GPL code is bundled');
  if (opts.catalogIds && isObj(bundle && bundle.profile) && isObj(bundle.profile.adapters)) {
    const known = opts.catalogIds instanceof Set ? opts.catalogIds : new Set(opts.catalogIds);
    for (const id of Object.keys(bundle.profile.adapters)) if (!known.has(id)) warnings.push('adapter not in local catalog: ' + id + ' (requires a local manifest or external adapter)');
  }
  return { ok: errors.length === 0, errors, warnings, hashVerified, signature };
}

function inspectBundle(input, opts = {}) {
  const bundle = readBundleInput(input);
  const v = validateBundle(bundle, opts);
  const p = isObj(bundle && bundle.profile) ? bundle.profile : {};
  const adapters = isObj(p.adapters) ? p.adapters : {};
  return {
    ok: v.ok,
    hashVerified: v.hashVerified,
    signature: v.signature,
    errors: v.errors,
    warnings: v.warnings,
    bundle: {
      schema: bundle && bundle.schema || null, kind: bundle && bundle.kind || null, id: bundle && bundle.id || null,
      name: bundle && bundle.name || null, version: bundle && bundle.version || null,
      description: bundle && bundle.description || '', author: bundle && bundle.author || '',
      tags: Array.isArray(bundle && bundle.tags) ? bundle.tags : [],
      marinaVersion: bundle && bundle.marinaVersion || null, createdAt: bundle && bundle.createdAt || null,
      contentHash: bundle && bundle.contentHash || null,
      signatureStatus: v.signature.status,
    },
    profileSummary: {
      adapters: { total: Object.keys(adapters).length, enabled: Object.values(adapters).filter((a) => a && a.enabled !== false).map((a) => Object.keys(adapters).find((k) => adapters[k] === a)).filter(Boolean) },
      adapterIds: Object.keys(adapters),
      mode: p.mode || null, context: p.context || null,
      policy: isObj(p.policy) ? { default: p.policy.default || null, perToolRules: isObj(p.policy.perTool) ? Object.keys(p.policy.perTool).length : 0 } : null,
      toolsDisabled: isObj(p.tools) && Array.isArray(p.tools.disabled) ? p.tools.disabled : [],
      promptsDisabled: isObj(p.prompts) && Array.isArray(p.prompts.disabled) ? p.prompts.disabled : [],
      dashboardKeys: isObj(p.dashboard) ? Object.keys(p.dashboard) : [],
      catalog: isObj(p.catalog) ? { remoteUrl: p.catalog.remoteUrl ? scrubCatalogUrl(p.catalog.remoteUrl) : null, sources: Array.isArray(p.catalog.sources) ? p.catalog.sources.length : 0, allowRemote: p.catalog.allowRemote === true, requireRemoteSignature: p.catalog.requireRemoteSignature === true, remoteSha256: p.catalog.remoteSha256 ? String(p.catalog.remoteSha256).slice(0, 12) + '…' : null, bundle: isObj(p.catalog.bundle) ? { adapters: Object.keys(isObj(p.catalog.bundle.adapters) ? p.catalog.bundle.adapters : {}).length, mode: p.catalog.bundle.mode || null } : null } : null,
      languageServers: p.languageServers || null,
    },
  };
}

function substituteProjectDir(value, projectDir) {
  if (typeof value === 'string') return value.split('${PROJECT_DIR}').join(projectDir || process.cwd());
  if (Array.isArray(value)) return value.map((x) => substituteProjectDir(x, projectDir));
  if (isObj(value)) { const out = {}; for (const [k, v] of Object.entries(value)) out[k] = substituteProjectDir(v, projectDir); return out; }
  return value;
}

function mergeProfileIntoConfig(currentConfig, bundle, opts = {}) {
  const current = clone(currentConfig && typeof currentConfig === 'object' ? currentConfig : {});
  const profile = clone(bundle.profile || {});
  const projectDir = opts.projectDir || current.projectDir || process.cwd();
  if (!isObj(current.adapters)) current.adapters = {};
  const changes = { topLevel: [], adapters: [] };
  const adapters = isObj(profile.adapters) ? profile.adapters : {};
  for (const [id, raw] of Object.entries(adapters)) {
    if (!isObj(raw)) continue;
    const incoming = substituteProjectDir(raw, projectDir);
    const existing = isObj(current.adapters[id]) ? current.adapters[id] : null;
    const fields = {};
    for (const key of SAFE_ADAPTER_KEYS) {
      if (incoming[key] === undefined) continue;
      fields[key] = incoming[key];
    }
    const next = { ...(existing || {}), ...fields };
    if (!existing) changes.adapters.push({ id, action: incoming.enabled === false ? 'add-disabled' : 'add', fields: Object.keys(fields) });
    else {
      const changedFields = Object.keys(fields).filter((k) => canonicalJson(existing[k]) !== canonicalJson(fields[k]));
      if (changedFields.length) changes.adapters.push({ id, action: 'update', fields: changedFields });
    }
    current.adapters[id] = next;
  }
  for (const k of TOP_LEVEL_PROFILE_KEYS) {
    if (profile[k] === undefined) continue;
    const val = substituteProjectDir(profile[k], projectDir);
    if (canonicalJson(current[k]) !== canonicalJson(val)) { current[k] = val; changes.topLevel.push(k); }
  }
  if (isObj(profile.policy)) {
    current.policy = { ...(isObj(current.policy) ? current.policy : {}), ...profile.policy };
    changes.topLevel.push('policy');
  }
  if (isObj(profile.tools)) { current.tools = { ...(isObj(current.tools) ? current.tools : {}), ...profile.tools }; changes.topLevel.push('tools'); }
  if (isObj(profile.prompts)) { current.prompts = { ...(isObj(current.prompts) ? current.prompts : {}), ...profile.prompts }; changes.topLevel.push('prompts'); }
  if (isObj(profile.dashboard)) {
    const safe = {};
    for (const k of SAFE_DASHBOARD_KEYS) if (profile.dashboard[k] !== undefined) safe[k] = profile.dashboard[k];
    current.dashboard = { ...(isObj(current.dashboard) ? current.dashboard : {}), ...safe };
    changes.topLevel.push('dashboard');
  }
  if (isObj(profile.catalog)) {
    const safe = sanitizeCatalog(profile.catalog, projectDir) || {};
    const incoming = substituteProjectDir(safe, projectDir);
    current.catalog = { ...(isObj(current.catalog) ? current.catalog : {}), ...incoming };
    changes.topLevel.push('catalog');
    // Top-level legacy bundle configs are superseded by catalog.bundle.
    if (incoming.bundle !== undefined && current.bundle !== undefined) {
      delete current.bundle;
      changes.topLevel.push('bundle');
    }
  }
  // Ensure secrets are never merged from bundles; preserve existing adapter secret fields only.
  return { config: current, changes };
}

function importBundle(input, opts = {}) {
  const bundle = readBundleInput(input);
  const v = validateBundle(bundle, opts);
  if (!v.ok) throw new Error('invalid bundle: ' + v.errors.join('; '));
  const configPath = opts.configPath ? path.resolve(String(opts.configPath)) : null;
  let currentConfig;
  if (opts.config) currentConfig = opts.config;
  else if (configPath && fs.existsSync(configPath)) {
    try { currentConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')); }
    catch (e) { throw new Error('cannot parse config file ' + configPath + ': ' + (e && e.message ? e.message : String(e))); }
  } else currentConfig = {};
  if (!currentConfig.projectDir) currentConfig.projectDir = opts.projectDir || process.cwd();
  const merged = mergeProfileIntoConfig(currentConfig, bundle, opts);
  const validation = validateConfig(merged.config);
  const preview = {
    ok: validation.ok, verified: v.hashVerified, signature: v.signature, warnings: v.warnings.slice(), errors: validation.ok ? [] : validation.errors.slice(),
    applied: false, dryRun: opts.apply !== true, bundle: { id: bundle.id, name: bundle.name, version: bundle.version },
    changes: merged.changes, configPath,
  };
  if (validation.ok && opts.apply === true) {
    if (!configPath) throw new Error('configPath is required to apply a bundle import');
    if (fs.existsSync(configPath) && opts.backup !== false) {
      try { fs.copyFileSync(configPath, configPath + '.bak'); } catch (_) { /* best-effort backup */ }
    }
    writeFileAtomicSync(configPath, JSON.stringify(merged.config, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    preview.applied = true;
    preview.dryRun = false;
  }
  return preview;
}

module.exports = {
  BUNDLE_SCHEMA, SAFE_ADAPTER_KEYS, SAFE_DASHBOARD_KEYS, SAFE_CATALOG_KEYS, sanitizeCatalog, scrubCatalogUrl,
  buildBundle, exportBundle, readBundleInput, validateBundle, inspectBundle, importBundle,
  bundleContentHash, verifyBundleSignatures, signBundle,
  profileFromConfig, mergeProfileIntoConfig, hashOf, canonicalJson,
};
