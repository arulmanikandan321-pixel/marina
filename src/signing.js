'use strict';
/**
 * Marina publisher signing / trust store (MIT, zero deps).
 * Ed25519 signatures over canonical JSON for adapter manifests and catalog
 * entries. Private keys are never stored by Marina; trusted public keys live
 * under $MARINA_HOME/catalog/trusted-keys.json.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getHome } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');

const TRUST_SCHEMA = 'marina.trust/v1';
const ALGORITHM = 'ed25519';
const RELEASE_PUBLIC_KEY_FILE = path.join(__dirname, 'marina-team-release.pem');
let builtinTrustCache = null;

function builtinTrustedKeys() {
  if (builtinTrustCache !== null) return builtinTrustCache;
  try {
    const pem = normalizePem(fs.readFileSync(RELEASE_PUBLIC_KEY_FILE, 'utf8'));
    const keyId = publicKeyId(pem);
    builtinTrustCache = {
      [keyId]: { name: 'Marina Team', publisher: 'Marina Team', publicKeyPem: pem, addedAt: null, builtin: true },
    };
  } catch (_) { builtinTrustCache = {}; }
  return builtinTrustCache;
}

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}
function sha256Hex(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function trustedKeysPath(home) { return path.join(home || getHome(), 'catalog', 'trusted-keys.json'); }

function normalizePem(pem) {
  return String(pem || '').replace(/\r\n/g, '\n').trim() + '\n';
}
function publicKeyId(publicKeyPem) {
  const key = crypto.createPublicKey(normalizePem(publicKeyPem));
  const der = key.export({ type: 'spki', format: 'der' });
  return 'ed25519:' + crypto.createHash('sha256').update(der).digest('hex').slice(0, 32);
}

function generateKeyPair(opts = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const keyId = publicKeyId(publicKeyPem);
  return {
    keyId, algorithm: ALGORITHM,
    publicKeyPem: normalizePem(publicKeyPem),
    privateKeyPem: normalizePem(privateKeyPem),
    name: String(opts.name || '').slice(0, 120),
    createdAt: new Date().toISOString(),
  };
}

function loadPrivateKey(privateKeyPem) {
  try { return crypto.createPrivateKey(String(privateKeyPem || '')); }
  catch (e) { throw new Error('invalid private key PEM: ' + (e && e.message ? e.message : String(e))); }
}
function loadPublicKey(publicKeyPem) {
  let key;
  try { key = crypto.createPublicKey(String(publicKeyPem || '')); }
  catch (e) { throw new Error('invalid public key PEM: ' + (e && e.message ? e.message : String(e))); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('trusted key must be an Ed25519 public key');
  return key;
}

function payloadForSignature(obj) {
  const copy = {};
  for (const [k, v] of Object.entries(isObj(obj) ? obj : {})) {
    if (k === 'signatures' || k === 'signature' || k === 'catalog') continue;
    copy[k] = v;
  }
  return canonicalJson(copy);
}

function signObject(obj, privateKeyPem, opts = {}) {
  const priv = loadPrivateKey(privateKeyPem);
  const pubPem = crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' });
  const keyId = opts.keyId || publicKeyId(pubPem);
  const value = crypto.sign(null, Buffer.from(payloadForSignature(obj), 'utf8'), priv).toString('base64');
  return { algorithm: ALGORITHM, keyId, value, signedAt: new Date().toISOString(), ...(opts.publisher ? { publisher: String(opts.publisher).slice(0, 120) } : {}) };
}

function signManifest(manifest, privateKeyPem, opts = {}) {
  if (!isObj(manifest)) throw new Error('manifest must be an object');
  const sig = signObject(manifest, privateKeyPem, opts);
  const existing = Array.isArray(manifest.signatures) ? manifest.signatures.filter((s) => s && s.keyId !== sig.keyId) : [];
  return { ...manifest, signatures: [...existing, sig] };
}

function verifySignature(obj, signature, publicKeyPem) {
  try {
    if (!isObj(signature) || signature.algorithm !== ALGORITHM || !signature.value) return { valid: false, error: 'unsupported or malformed signature' };
    const pub = loadPublicKey(publicKeyPem);
    const ok = crypto.verify(null, Buffer.from(payloadForSignature(obj), 'utf8'), pub, Buffer.from(String(signature.value), 'base64'));
    return ok ? { valid: true } : { valid: false, error: 'signature does not match payload' };
  } catch (e) { return { valid: false, error: e && e.message ? e.message : String(e) }; }
}

function readTrustFile(home) {
  const file = trustedKeysPath(home);
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isObj(j) || !isObj(j.keys)) return { schema: TRUST_SCHEMA, keys: {} };
    return { schema: TRUST_SCHEMA, keys: { ...j.keys } };
  } catch (_) { return { schema: TRUST_SCHEMA, keys: {} }; }
}
function writeTrustFile(home, data) {
  const file = trustedKeysPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomicSync(file, JSON.stringify({ schema: TRUST_SCHEMA, keys: data.keys || {}, updatedAt: new Date().toISOString() }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  return file;
}
function loadTrustedKeys(home) {
  const builtin = builtinTrustedKeys();
  const user = readTrustFile(home).keys;
  const out = {};
  for (const [id, k] of Object.entries(builtin)) out[id] = { ...k };
  for (const [id, k] of Object.entries(user)) {
    out[id] = builtin[id] ? { ...k, publicKeyPem: builtin[id].publicKeyPem, builtin: true, name: k.name || builtin[id].name } : { ...k };
  }
  return out;
}
function listTrustedKeys(home) {
  return Object.entries(loadTrustedKeys(home)).map(([keyId, k]) => ({
    keyId, name: k.name || '', algorithm: ALGORITHM, addedAt: k.addedAt || null,
    ...(k.publisher ? { publisher: k.publisher } : {}),
    ...(k.builtin ? { builtin: true } : {}),
    fingerprint: keyId,
  })).sort((a, b) => {
    if (!!a.builtin !== !!b.builtin) return a.builtin ? -1 : 1;
    return a.keyId.localeCompare(b.keyId);
  });
}
function trustKey(home, publicKeyPem, opts = {}) {
  const pem = normalizePem(publicKeyPem);
  loadPublicKey(pem);
  const keyId = publicKeyId(pem);
  const data = readTrustFile(home);
  const existed = !!loadTrustedKeys(home)[keyId];
  const prevUser = data.keys[keyId] || null;
  data.keys[keyId] = {
    name: String(opts.name || (prevUser && prevUser.name) || '').slice(0, 120),
    publicKeyPem: pem,
    addedAt: (prevUser && prevUser.addedAt) || new Date().toISOString(),
    ...(opts.publisher ? { publisher: String(opts.publisher).slice(0, 120) } : {}),
  };
  const file = writeTrustFile(home, data);
  return { ok: true, keyId, existed, path: file, name: data.keys[keyId].name };
}
function untrustKey(home, keyId) {
  const want = String(keyId || '').trim();
  const data = readTrustFile(home);
  const builtin = !!(want && builtinTrustedKeys()[want]);
  if (!want || !data.keys[want]) {
    if (builtin) throw new Error('cannot remove built-in Marina Team release key: ' + want);
    throw new Error('trusted key not found: ' + want);
  }
  delete data.keys[want];
  writeTrustFile(home, data);
  return { ok: true, removed: want, ...(builtin ? { builtin: true, note: 'user trust entry removed; built-in anchor remains trusted' } : {}) };
}

function verifyManifestSignatures(manifest, opts = {}) {
  const home = opts.home || getHome();
  const trusted = opts.trustedKeys || loadTrustedKeys(home);
  const sigs = Array.isArray(manifest && manifest.signatures) ? manifest.signatures : [];
  if (!sigs.length) return { status: 'unsigned', signed: false, valid: false, trusted: false, signatures: [] };
  const results = sigs.map((sig) => {
    const keyRec = sig && sig.keyId ? trusted[sig.keyId] : null;
    if (!keyRec) return { keyId: sig && sig.keyId || null, algorithm: sig && sig.algorithm || null, trusted: false, unknownKey: true, valid: false, error: 'public key is not trusted' };
    const v = verifySignature(manifest, sig, keyRec.publicKeyPem);
    return { keyId: sig.keyId, algorithm: sig.algorithm || null, trusted: true, valid: !!v.valid, ...(v.error ? { error: v.error } : {}), ...(sig.signedAt ? { signedAt: sig.signedAt } : {}) };
  });
  const validAny = results.some((r) => r.valid);
  const trustedAny = results.some((r) => r.valid && r.trusted);
  const invalidTrusted = results.some((r) => r.trusted && !r.valid);
  const unknownAny = results.some((r) => r.unknownKey);
  let status;
  if (trustedAny && !invalidTrusted) status = 'trusted';
  else if (invalidTrusted) status = 'invalid';
  else if (validAny || unknownAny) status = 'untrusted';
  else status = 'invalid';
  return { status, signed: true, valid: validAny, trusted: trustedAny, signatures: results };
}

module.exports = {
  TRUST_SCHEMA, ALGORITHM, RELEASE_PUBLIC_KEY_FILE,
  canonicalJson, sha256Hex, trustedKeysPath,
  generateKeyPair, signObject, signManifest, verifySignature,
  verifyManifestSignatures, loadTrustedKeys, listTrustedKeys, trustKey, untrustKey,
  loadPublicKey, loadPrivateKey, publicKeyId, builtinTrustedKeys,
};
