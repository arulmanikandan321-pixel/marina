'use strict';
/**
 * Marina ecosystem doctor (MIT, zero deps): read-only health check across
 * configuration, adapter catalog validation, installed resource-pack integrity,
 * trusted publisher keys, and remote catalog/pack sync state.
 */
const { validateConfig, getHome } = require('./config');
const { validateCatalog, catalogStats, loadCatalog } = require('./ecosystem');
const { listTrustedKeys } = require('./signing');
const { listInstalledPacks, verifyInstalledPack } = require('./packs');
const catalogRemote = require('./catalogRemote');
const packRemote = require('./packRemote');

function statusFrom(errors, warnings) {
  if (errors.length) return 'error';
  if (warnings.length) return 'warn';
  return 'ok';
}

function checkConfig(config) {
  const errors = [];
  const warnings = [];
  const v = validateConfig(config || {});
  if (!v.ok) errors.push(...(v.errors || []));
  warnings.push(...(v.warnings || []));
  const cat = (config && typeof config === 'object' && config.catalog) || {};
  const detail = {
    catalog: {
      remoteConfigured: !!(cat.remoteUrl || (Array.isArray(cat.sources) && cat.sources.length)),
      sources: Array.isArray(cat.sources) ? cat.sources.length : 0,
      allowRemote: cat.allowRemote === true,
      requireRemoteSignature: cat.requireRemoteSignature === true,
      remoteSha256: cat.remoteSha256 ? String(cat.remoteSha256).slice(0, 12) + '…' : null,
      packRemoteConfigured: !!cat.packRemoteUrl,
      packRequireRemoteSignature: cat.packRequireRemoteSignature === true,
      packRemoteSha256: cat.packRemoteSha256 ? String(cat.packRemoteSha256).slice(0, 12) + '…' : null,
    },
  };
  return {
    id: 'config', title: 'Configuration',
    status: statusFrom(errors, warnings),
    summary: errors.length ? (errors.length + ' configuration error' + (errors.length === 1 ? '' : 's')) : 'configuration is valid',
    details: detail, errors, warnings,
  };
}

function checkCatalog(opts) {
  const errors = [];
  const warnings = [];
  const home = opts.home || getHome();
  const v = validateCatalog({ home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys });
  const stats = catalogStats({ home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys });
  for (const x of v.invalid || []) errors.push('invalid manifest ' + x.id + ': ' + (x.errors || []).join('; '));
  for (const x of v.issues || []) errors.push('catalog issue: ' + x.file + ': ' + x.error);
  for (const x of v.warnings || []) warnings.push('manifest warning ' + x.id + ': ' + (x.warnings || []).join('; '));
  // Local manifests signed by a key we do not trust are actionable warnings.
  let localEntries = [];
  try { localEntries = loadCatalog({ home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys }).entries.filter((e) => e.local); } catch (_) { localEntries = []; }
  const untrustedLocal = [];
  const unsignedLocal = [];
  for (const e of localEntries) {
    if (e.signatureStatus === 'untrusted') { untrustedLocal.push(e.id); warnings.push('local manifest signed with an untrusted key: ' + e.id); }
    else if (e.signatureStatus === 'unsigned') unsignedLocal.push(e.id);
  }
  return {
    id: 'catalog', title: 'Adapter catalog',
    status: statusFrom(errors, warnings),
    summary: stats.total + ' manifests · ' + stats.valid + ' valid · ' + stats.invalid + ' invalid · ' + stats.local + ' local',
    details: {
      total: stats.total, builtin: stats.builtin, local: stats.local, valid: stats.valid, invalid: stats.invalid,
      signed: stats.signed, trusted: stats.trusted, bySignature: stats.bySignature, byTier: stats.byTier,
      localUnsigned: unsignedLocal, localUntrusted: untrustedLocal, gpl: stats.gpl, issues: v.issues || [],
      catalogDir: stats.catalogDir || null,
    },
    errors, warnings,
  };
}

function checkPacks(opts) {
  const errors = [];
  const warnings = [];
  const home = opts.home || getHome();
  const installed = listInstalledPacks({ home });
  const failing = [];
  const bySig = { unsigned: 0, untrusted: 0, trusted: 0, invalid: 0 };
  for (const p of installed) {
    const v = verifyInstalledPack(p.id, { home, trustedKeys: opts.trustedKeys });
    const sig = v.signatureStatus || 'unsigned';
    if (bySig[sig] != null) bySig[sig] += 1;
    if (!v.ok) {
      failing.push({ id: p.id, version: v.version || p.version || null, errors: v.errors || [], missing: v.missing || [], modified: v.modified || [], unexpected: v.unexpected || [] });
      errors.push('pack ' + p.id + ': ' + ((v.errors || []).join('; ') || 'integrity check failed'));
    } else if (sig === 'untrusted') {
      warnings.push('pack ' + p.id + ' is signed with an untrusted key');
    }
  }
  return {
    id: 'packs', title: 'Installed packs',
    status: statusFrom(errors, warnings),
    summary: installed.length
      ? (installed.length + ' installed · ' + (installed.length - failing.length) + ' verified · ' + failing.length + ' with drift')
      : 'no packs installed',
    details: { installed: installed.length, verified: installed.length - failing.length, failing, bySignature: bySig },
    errors, warnings,
  };
}

function checkTrustedKeys(opts) {
  const home = opts.home || getHome();
  const keys = listTrustedKeys(home);
  const builtin = keys.filter((k) => k.builtin);
  const user = keys.filter((k) => !k.builtin);
  return {
    id: 'trusted-keys', title: 'Publisher trust store',
    status: 'ok',
    summary: keys.length
      ? (keys.length + ' trusted publisher key' + (keys.length === 1 ? '' : 's') + (builtin.length ? ' (' + builtin.length + ' built-in)' : ''))
      : 'no trusted keys yet',
    details: { count: keys.length, builtin: builtin.length, user: user.length, keyIds: keys.map((k) => k.keyId), names: keys.map((k) => k.name || '') },
    errors: [], warnings: [],
  };
}

function classifyRemoteError(msg) {
  const s = String(msg || '');
  if (/signature|envelope|hash mismatch|schema|too many|duplicate|invalid/i.test(s) && !/not synced|cache missing/i.test(s)) return 'error';
  return 'warn';
}

function checkRemoteCatalog(opts, config) {
  const errors = [];
  const warnings = [];
  const home = opts.home || getHome();
  const cat = (config && config.catalog) || {};
  const configured = !!(cat.remoteUrl || (Array.isArray(cat.sources) && cat.sources.length)) || !!process.env.MARINA_CATALOG_URL;
  const allowed = catalogRemote.allowRemoteCatalog(config, {});
  if (!configured) {
    return { id: 'remote-catalog', title: 'Remote adapter catalog', status: 'ok', summary: 'not configured', details: { configured: false, allowed }, errors: [], warnings: [] };
  }
  if (!allowed) {
    warnings.push('remote catalog is configured but access is disabled (catalog.allowRemote / --allow-remote / MARINA_ALLOW_REMOTE_CATALOG=1)');
    return { id: 'remote-catalog', title: 'Remote adapter catalog', status: 'warn', summary: 'configured but disabled', details: { configured: true, allowed: false }, errors: [], warnings };
  }
  let res;
  try { res = catalogRemote.outdatedManifests({ config, home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys }); }
  catch (e) { res = { ok: false, error: e && e.message ? e.message : String(e) }; }
  if (!res.ok) {
    const msg = String(res.error || (res.errors || []).join('; ') || 'remote catalog unavailable');
    if (classifyRemoteError(msg) === 'error') errors.push(msg); else warnings.push(msg);
    return {
      id: 'remote-catalog', title: 'Remote adapter catalog',
      status: statusFrom(errors, warnings),
      summary: classifyRemoteError(msg) === 'error' ? 'remote catalog verification failed' : 'remote catalog enabled but not synced',
      details: { configured: true, allowed: true, url: res.url || null, error: msg, cacheHint: classifyRemoteError(msg) !== 'error' ? 'run: marina catalog sync --allow-remote' : null },
      errors, warnings,
    };
  }
  const outdated = res.outdated || [];
  return {
    id: 'remote-catalog', title: 'Remote adapter catalog',
    status: 'ok',
    summary: 'synced · ' + (res.manifests || []).length + ' local manifest' + ((res.manifests || []).length === 1 ? '' : 's') + ' checked · ' + outdated.length + ' update' + (outdated.length === 1 ? '' : 's') + ' available',
    details: {
      configured: true, allowed: true, url: res.url || null, fetchedAt: res.fetchedAt || null, expiresAt: res.expiresAt || null,
      envelopeSignature: res.envelopeSignature ? res.envelopeSignature.status : 'unsigned',
      contentHash: res.contentHash || null, outdated: outdated.map((m) => ({ id: m.id, installed: m.installed, latest: m.latest, status: m.status })),
    },
    errors, warnings,
  };
}

function checkRemotePacks(opts, config) {
  const errors = [];
  const warnings = [];
  const home = opts.home || getHome();
  const cat = (config && config.catalog) || {};
  const configured = !!cat.packRemoteUrl || !!process.env.MARINA_PACK_CATALOG_URL;
  const allowed = packRemote.allowRemotePacks(config, {});
  if (!configured) {
    return { id: 'remote-packs', title: 'Remote pack catalog', status: 'ok', summary: 'not configured', details: { configured: false, allowed }, errors: [], warnings: [] };
  }
  if (!allowed) {
    warnings.push('remote pack catalog is configured but access is disabled (catalog.allowRemote / --allow-remote / MARINA_ALLOW_REMOTE_PACKS=1)');
    return { id: 'remote-packs', title: 'Remote pack catalog', status: 'warn', summary: 'configured but disabled', details: { configured: true, allowed: false }, errors: [], warnings };
  }
  let listing;
  try { listing = packRemote.listPackIndex({ config, home, trustedKeys: opts.trustedKeys }); }
  catch (e) { listing = { ok: false, cached: false, error: e && e.message ? e.message : String(e) }; }
  if (!listing.ok) {
    const msg = String(listing.error || (listing.errors || []).join('; ') || 'remote pack catalog unavailable');
    if (classifyRemoteError(msg) === 'error') errors.push(msg); else warnings.push(msg);
    return {
      id: 'remote-packs', title: 'Remote pack catalog',
      status: statusFrom(errors, warnings),
      summary: classifyRemoteError(msg) === 'error' ? 'remote pack catalog verification failed' : 'remote pack catalog enabled but not synced',
      details: { configured: true, allowed: true, url: listing.url || null, error: msg, cacheHint: classifyRemoteError(msg) !== 'error' ? 'run: marina pack sync --allow-remote' : null },
      errors, warnings,
    };
  }
  const outdated = packRemote.outdatedPacks({ config, home, trustedKeys: opts.trustedKeys });
  const updates = (outdated && outdated.ok && outdated.outdated) || [];
  return {
    id: 'remote-packs', title: 'Remote pack catalog',
    status: 'ok',
    summary: 'synced · ' + (listing.entries || []).length + ' pack' + ((listing.entries || []).length === 1 ? '' : 's') + ' in index · ' + updates.length + ' update' + (updates.length === 1 ? '' : 's') + ' available',
    details: {
      configured: true, allowed: true, url: listing.url || null, fetchedAt: listing.fetchedAt || null, expiresAt: listing.expiresAt || null,
      envelopeSignature: listing.envelopeSignature ? listing.envelopeSignature.status : 'unsigned',
      contentHash: listing.contentHash || null, outdated: updates.map((p) => ({ id: p.id, installed: p.installed, latest: p.latest, status: p.status })),
    },
    errors, warnings,
  };
}

/** Run all ecosystem health checks (read-only; never fetches network or mutates state). */
function runEcosystemDoctor(opts = {}) {
  const config = opts.config || {};
  const home = opts.home || getHome();
  const checks = [
    checkConfig(config),
    checkCatalog({ home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys }),
    checkPacks({ home, trustedKeys: opts.trustedKeys }),
    checkTrustedKeys({ home }),
    checkRemoteCatalog({ home, adaptersDir: opts.adaptersDir, trustedKeys: opts.trustedKeys }, config),
    checkRemotePacks({ home, trustedKeys: opts.trustedKeys }, config),
  ];
  const errors = checks.reduce((n, c) => n + c.errors.length, 0);
  const warnings = checks.reduce((n, c) => n + c.warnings.length, 0);
  const failedChecks = checks.filter((c) => c.status === 'error').map((c) => c.id);
  const warnChecks = checks.filter((c) => c.status === 'warn').map((c) => c.id);
  return {
    ok: errors === 0,
    timestamp: new Date().toISOString(),
    summary: {
      status: errors ? 'error' : (warnings ? 'warn' : 'ok'),
      checks: checks.length, errors, warnings, failedChecks, warnChecks,
    },
    checks,
  };
}

module.exports = { runEcosystemDoctor, checkConfig, checkCatalog, checkPacks, checkTrustedKeys, checkRemoteCatalog, checkRemotePacks };
