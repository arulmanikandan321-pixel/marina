'use strict';
/**
 * Marina resource packs (MIT, zero deps): portable `marina.pack/v1` bundles of
 * skills (SKILL.md folders) and prompts, with content hash and optional Ed25519
 * publisher signatures. Installed packs are isolated under
 * $MARINA_HOME/packs/<packId>/ so removal is clean and never touches user skills.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const pkg = require('../package.json');
const { getHome } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');
const signing = require('./signing');

const PACK_SCHEMA = 'marina.pack/v1';
const MAX_PACK_BYTES = 4 * 1024 * 1024;
const MAX_ITEM_FILES = 100;
const MAX_FILE_BYTES = 512 * 1024;
const MAX_PROMPT_BYTES = 128 * 1024;
const MAX_ITEMS = 100;
const PACK_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ITEM_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const PROMPT_ID_RE = /^[a-z0-9_]{1,60}$/;

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }
function slug(s) { return String(s || 'pack').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'pack'; }
function packsRoot(home) { return path.join(home || getHome(), 'packs'); }
function packDir(id, home) { return path.join(packsRoot(home), String(id)); }
function installedFile(home) { return path.join(packsRoot(home), 'installed.json'); }
function sha256(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function safeRelPath(p) {
  const raw = String(p || '').replace(/\\/g, '/').trim();
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null;
  const parts = raw.split('/');
  if (parts.some((x) => !x || x === '.' || x === '..' || x.includes('\0'))) return null;
  if (raw.length > 200) return null;
  return parts.join('/');
}
function packHashPayload(pack) {
  return { schema: PACK_SCHEMA, id: pack.id, name: pack.name, version: pack.version, description: pack.description || '', author: pack.author || '', tags: Array.isArray(pack.tags) ? pack.tags : [], items: pack.items };
}
function computePackHash(pack) { return sha256(signing.canonicalJson(packHashPayload(pack))); }

function validatePack(pack, opts = {}) {
  const errors = [];
  const warnings = [];
  if (!isObj(pack)) return { ok: false, errors: ['pack must be a JSON object'], warnings, hashVerified: false, signature: { status: 'unsigned', signed: false, trusted: false, signatures: [] } };
  if (pack.schema !== PACK_SCHEMA) errors.push('unsupported pack schema: ' + String(pack.schema || '(missing)') + ' (expected ' + PACK_SCHEMA + ')');
  if (!PACK_ID_RE.test(String(pack.id || ''))) errors.push('pack id must match [a-z0-9][a-z0-9-]{0,63}');
  if (!pack.name || typeof pack.name !== 'string') errors.push('pack name is required');
  if (!pack.version || typeof pack.version !== 'string') errors.push('pack version is required');
  if (pack.tags != null && (!Array.isArray(pack.tags) || pack.tags.some((t) => typeof t !== 'string'))) errors.push('pack tags must be an array of strings');
  if (!Array.isArray(pack.items) || !pack.items.length) errors.push('pack items must be a non-empty array');
  if (Array.isArray(pack.items) && pack.items.length > MAX_ITEMS) errors.push('pack has too many items (max ' + MAX_ITEMS + ')');
  const skillIds = new Set(); const promptIds = new Set();
  let totalBytes = 0;
  for (const [i, item] of (Array.isArray(pack.items) ? pack.items : []).slice(0, MAX_ITEMS + 1).entries()) {
    if (!isObj(item)) { errors.push('items[' + i + '] must be an object'); continue; }
    if (item.type === 'skill') {
      if (!ITEM_ID_RE.test(String(item.id || ''))) { errors.push('items[' + i + '] skill id is invalid'); continue; }
      if (skillIds.has(item.id)) errors.push('duplicate skill id: ' + item.id);
      skillIds.add(item.id);
      if (!Array.isArray(item.files) || !item.files.length) { errors.push('skill ' + item.id + ' must include files'); continue; }
      if (item.files.length > MAX_ITEM_FILES) errors.push('skill ' + item.id + ' has too many files');
      const seenPaths = new Set();
      let hasSkillMd = false;
      for (const [fi, f] of item.files.slice(0, MAX_ITEM_FILES).entries()) {
        if (!isObj(f)) { errors.push('skill ' + item.id + ' file[' + fi + '] must be an object'); continue; }
        const rel = safeRelPath(f.path);
        if (!rel) { errors.push('skill ' + item.id + ' has unsafe file path: ' + String(f.path || '').slice(0, 80)); continue; }
        if (seenPaths.has(rel)) errors.push('skill ' + item.id + ' duplicate file path: ' + rel);
        seenPaths.add(rel);
        if (rel === 'SKILL.md') hasSkillMd = true;
        if (typeof f.content !== 'string') { errors.push('skill ' + item.id + ' file ' + rel + ' content must be a string'); continue; }
        const bytes = Buffer.byteLength(f.content, 'utf8');
        if (bytes > MAX_FILE_BYTES) errors.push('skill ' + item.id + ' file ' + rel + ' exceeds ' + MAX_FILE_BYTES + ' bytes');
        totalBytes += bytes;
      }
      if (!hasSkillMd) errors.push('skill ' + item.id + ' missing SKILL.md');
    } else if (item.type === 'prompt') {
      if (!PROMPT_ID_RE.test(String(item.id || ''))) errors.push('items[' + i + '] prompt id must match [a-z0-9_]{1,60}');
      else if (promptIds.has(item.id)) errors.push('duplicate prompt id: ' + item.id);
      else promptIds.add(item.id);
      if (item.content == null && item.template == null) errors.push('prompt ' + item.id + ' requires content or template');
      if (item.content != null) {
        if (typeof item.content !== 'string' || !item.content.trim()) errors.push('prompt ' + item.id + ' content must be a non-empty string');
        else {
          const bytes = Buffer.byteLength(item.content, 'utf8');
          if (bytes > MAX_PROMPT_BYTES) errors.push('prompt ' + item.id + ' exceeds ' + MAX_PROMPT_BYTES + ' bytes');
          totalBytes += bytes;
          if (!new RegExp('^---\\s*\\r?\\n(?:[\\s\\S]*?\\r?\\n)?name:\\s*' + item.id + '\\s*$', 'm').test(item.content)) warnings.push('prompt ' + item.id + ' content should include frontmatter name: ' + item.id);
        }
      } else {
        if (typeof item.template !== 'string' || !item.template.trim()) errors.push('prompt ' + item.id + ' template must be a non-empty string');
        else totalBytes += Buffer.byteLength(item.template, 'utf8');
        if (item.arguments != null && (!Array.isArray(item.arguments) || item.arguments.some((a) => !isObj(a) || !/^[A-Za-z0-9_-]{1,60}$/.test(String(a.name || ''))))) errors.push('prompt ' + item.id + ' arguments must be [{name,description?}]');
      }
    } else errors.push('items[' + i + '] unsupported type: ' + String(item.type || ''));
  }
  if (totalBytes > MAX_PACK_BYTES) errors.push('pack total content exceeds ' + MAX_PACK_BYTES + ' bytes');
  const expect = computePackHash(pack);
  const hashVerified = typeof pack.contentHash === 'string' && pack.contentHash === expect;
  if (!pack.contentHash) errors.push('pack contentHash is required');
  else if (!hashVerified) errors.push('pack contentHash mismatch (pack was modified or corrupted)');
  let signature = { status: 'unsigned', signed: false, valid: false, trusted: false, signatures: [] };
  if (Array.isArray(pack.signatures) && pack.signatures.length) {
    signature = signing.verifyManifestSignatures(pack, { home: opts.home, trustedKeys: opts.trustedKeys });
    if (signature.status === 'invalid') errors.push('pack signature verification failed: ' + (signature.signatures.map((s) => s.error).filter(Boolean).join('; ') || 'invalid signature'));
  }
  return { ok: errors.length === 0, errors, warnings, hashVerified, signature };
}

function normalizePromptContent(item) {
  if (item.content != null) return String(item.content).replace(/\r\n/g, '\n');
  const args = (Array.isArray(item.arguments) ? item.arguments : []).map((a) => 'argument: ' + a.name + '|' + String(a.description || ('Value for ' + a.name)).replace(/[\r\n|]/g, ' ')).join('\n');
  return '---\nname: ' + item.id + '\ndescription: ' + String(item.description || '').replace(/[\r\n]/g, ' ').slice(0, 300) + '\n' + (args ? args + '\n' : '') + '---\n' + String(item.template || '').replace(/\r\n/g, '\n').trim() + '\n';
}

function buildPack(meta = {}) {
  const items = Array.isArray(meta.items) ? meta.items : [];
  const pack = {
    schema: PACK_SCHEMA,
    id: PACK_ID_RE.test(String(meta.id || '')) ? String(meta.id) : slug(meta.id || meta.name || 'my-pack'),
    name: String(meta.name || meta.id || 'Marina Pack').trim(),
    version: String(meta.version || '1.0.0').trim(),
    description: String(meta.description || ''),
    author: String(meta.author || 'Marina Team'),
    tags: Array.isArray(meta.tags) ? meta.tags.map(String).slice(0, 20) : [],
    marinaVersion: pkg.version,
    createdAt: new Date().toISOString(),
    items: items.map((item) => {
      if (item && item.type === 'prompt' && item.content == null && item.template != null) return { type: 'prompt', id: item.id, description: item.description || '', content: normalizePromptContent(item) };
      if (item && item.type === 'prompt' && item.content != null) return { type: 'prompt', id: item.id, description: item.description || '', content: String(item.content).replace(/\r\n/g, '\n') };
      if (item && item.type === 'skill') return { type: 'skill', id: item.id, name: item.name || item.id, description: item.description || '', files: (Array.isArray(item.files) ? item.files : []).map((f) => ({ path: String(f.path || '').replace(/\\/g, '/'), content: String(f.content == null ? '' : f.content) })) };
      return item;
    }),
  };
  pack.contentHash = computePackHash(pack);
  return pack;
}

function signPack(pack, privateKeyPem, opts = {}) {
  const v = validatePack(pack, opts);
  if (!v.ok) {
    // allow signing unsigned valid packs even if only signature check issues; compute hash if missing
    if (!pack || typeof pack !== 'object' || !Array.isArray(pack.items)) throw new Error('invalid pack: ' + v.errors.join('; '));
    if (!pack.contentHash) pack.contentHash = computePackHash(pack);
    const pre = validatePack({ ...pack, signatures: undefined }, opts);
    if (!pre.ok) throw new Error('invalid pack: ' + pre.errors.join('; '));
  }
  const sig = signing.signObject(pack, privateKeyPem, opts);
  const existing = Array.isArray(pack.signatures) ? pack.signatures.filter((s) => s && s.keyId !== sig.keyId) : [];
  return { ...pack, signatures: [...existing, sig] };
}

function readPack(input) {
  if (isObj(input)) return JSON.parse(JSON.stringify(input));
  if (typeof input !== 'string') throw new Error('pack must be a JSON file path, JSON string or object');
  const raw = fs.existsSync(input) ? fs.readFileSync(input, 'utf8') : input;
  if (raw.length > MAX_PACK_BYTES * 2) throw new Error('pack JSON is too large');
  try { return JSON.parse(raw); } catch (e) { throw new Error('invalid pack JSON: ' + (e && e.message ? e.message : String(e))); }
}

function exportPack(packOrMeta, outFile, opts = {}) {
  if (!outFile) throw new Error('output file is required');
  const raw = readPack(packOrMeta);
  const pack = raw.schema === PACK_SCHEMA ? raw : buildPack(raw);
  const v = validatePack(pack, opts);
  if (!v.ok) throw new Error('invalid pack: ' + v.errors.join('; '));
  if (opts.signKeyPem) {
    const signed = signPack(pack, opts.signKeyPem, opts);
    const v2 = validatePack(signed, { ...opts, trustedKeys: opts.trustedKeys });
    if (v2.signature.status === 'invalid') throw new Error('signed pack failed verification');
    return writePackFile(signed, outFile, opts);
  }
  return writePackFile(pack, outFile, opts);
}

function writePackFile(pack, outFile, opts = {}) {
  const abs = path.resolve(String(outFile));
  if (fs.existsSync(abs) && opts.force !== true) throw new Error('output file already exists: ' + outFile + ' (pass force:true to overwrite)');
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const text = JSON.stringify(pack, null, 2) + '\n';
  writeFileAtomicSync(abs, text, { encoding: 'utf8', mode: 0o644 });
  return { ok: true, path: abs, bytes: Buffer.byteLength(text), pack: { id: pack.id, name: pack.name, version: pack.version, items: pack.items.length, contentHash: pack.contentHash, signed: Array.isArray(pack.signatures) && pack.signatures.length > 0 } };
}

function readInstalled(home) {
  try {
    const j = JSON.parse(fs.readFileSync(installedFile(home), 'utf8'));
    return isObj(j) && isObj(j.packs) ? j : { schema: 'marina.packs/v1', packs: {} };
  } catch (_) { return { schema: 'marina.packs/v1', packs: {} }; }
}
function writeInstalled(home, data) {
  const file = installedFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomicSync(file, JSON.stringify({ schema: 'marina.packs/v1', packs: data.packs || {}, updatedAt: new Date().toISOString() }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
}

function listInstalledPacks(opts = {}) {
  const home = opts.home || getHome();
  const data = readInstalled(home);
  return Object.values(data.packs).map((p) => ({
    id: p.id, name: p.name || p.id, version: p.version || null, description: p.description || '',
    author: p.author || '', items: p.items || { skills: [], prompts: [] }, contentHash: p.contentHash || null,
    signed: !!p.signed, trusted: !!p.trusted, signatureStatus: p.signatureStatus || 'unsigned',
    installedAt: p.installedAt || null, path: path.join(packsRoot(home), p.id),
  })).sort((a, b) => a.id.localeCompare(b.id));
}

function installPack(input, opts = {}) {
  const home = opts.home || getHome();
  const pack = readPack(input);
  const v = validatePack(pack, opts);
  if (!v.ok) throw new Error('invalid pack: ' + v.errors.join('; '));
  const existing = fs.existsSync(packDir(pack.id, home));
  if (existing && opts.force !== true && opts.dryRun !== true) throw new Error('pack already installed: ' + pack.id + ' (pass force:true to reinstall)');
  const skills = []; const prompts = [];
  for (const item of pack.items) {
    if (item.type === 'skill') skills.push(item.id);
    else if (item.type === 'prompt') prompts.push({ id: item.id, content: normalizePromptContent(item) });
  }
  const result = { ok: true, id: pack.id, name: pack.name, version: pack.version, items: { skills, prompts: prompts.map((p) => p.id) }, signed: v.signature.signed, trusted: v.signature.trusted, signatureStatus: v.signature.status, contentHash: pack.contentHash, ...(opts.dryRun === true ? { dryRun: true, installed: false } : { dryRun: false, installed: true }) };
  if (opts.dryRun === true) return result;
  const root = packsRoot(home);
  fs.mkdirSync(root, { recursive: true });
  const target = packDir(pack.id, home);
  const staging = path.join(root, '.' + pack.id + '.tmp-' + process.pid + '-' + Date.now());
  try {
    fs.mkdirSync(path.join(staging, 'skills'), { recursive: true });
    fs.mkdirSync(path.join(staging, 'prompts'), { recursive: true });
    for (const item of pack.items) {
      if (item.type === 'skill') {
        const sdir = path.join(staging, 'skills', item.id);
        fs.mkdirSync(sdir, { recursive: true });
        for (const f of item.files || []) {
          const rel = safeRelPath(f.path);
          if (!rel) throw new Error('unsafe pack file path: ' + f.path);
          const dest = path.join(sdir, ...rel.split('/'));
          if (!dest.startsWith(sdir + path.sep)) throw new Error('unsafe pack file path: ' + rel);
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          writeFileAtomicSync(dest, String(f.content), { encoding: 'utf8', mode: 0o644 });
        }
      } else if (item.type === 'prompt') {
        const content = normalizePromptContent(item);
        const dest = path.join(staging, 'prompts', item.id + '.md');
        writeFileAtomicSync(dest, content, { encoding: 'utf8', mode: 0o644 });
      }
    }
    writeFileAtomicSync(path.join(staging, 'pack.json'), JSON.stringify(pack, null, 2) + '\n', { encoding: 'utf8', mode: 0o644 });
    if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(staging, target);
  } catch (e) {
    try { if (fs.existsSync(staging)) fs.rmSync(staging, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    throw e;
  }
  const data = readInstalled(home);
  data.packs[pack.id] = { id: pack.id, name: pack.name, version: pack.version, description: pack.description || '', author: pack.author || '', tags: pack.tags || [], items: result.items, contentHash: pack.contentHash, signed: result.signed, trusted: result.trusted, signatureStatus: result.signatureStatus, installedAt: new Date().toISOString() };
  writeInstalled(home, data);
  return { ...result, path: target };
}

function removePack(id, opts = {}) {
  const want = String(id || '').trim();
  if (!PACK_ID_RE.test(want)) throw new Error('invalid pack id: ' + id);
  const home = opts.home || getHome();
  const data = readInstalled(home);
  const target = packDir(want, home);
  const existedDir = fs.existsSync(target);
  if (!data.packs[want] && !existedDir) throw new Error('pack not installed: ' + want);
  if (existedDir) fs.rmSync(target, { recursive: true, force: true });
  delete data.packs[want];
  writeInstalled(home, data);
  return { ok: true, removed: want, removedDir: existedDir, path: target };
}

function readInstalledPack(id, opts = {}) {
  const want = String(id || '').trim();
  if (!PACK_ID_RE.test(want)) throw new Error('invalid pack id: ' + id);
  const home = opts.home || getHome();
  const file = path.join(packDir(want, home), 'pack.json');
  if (!fs.existsSync(file)) throw new Error('installed pack has no stored pack.json: ' + want + ' (reinstall the pack)');
  const raw = fs.readFileSync(file, 'utf8');
  if (Buffer.byteLength(raw, 'utf8') > MAX_PACK_BYTES * 2) throw new Error('installed pack.json is too large: ' + want);
  let pack;
  try { pack = JSON.parse(raw); } catch (e) { throw new Error('installed pack.json is not valid JSON: ' + (e && e.message ? e.message : String(e))); }
  if (!isObj(pack) || String(pack.id || '') !== want) throw new Error('installed pack.json id does not match ' + want);
  return pack;
}

function expectedInstalledFiles(pack) {
  const map = new Map();
  for (const item of Array.isArray(pack.items) ? pack.items : []) {
    if (!isObj(item)) continue;
    if (item.type === 'skill') {
      for (const f of Array.isArray(item.files) ? item.files : []) {
        const rel = safeRelPath(f && f.path);
        if (rel) map.set('skills/' + item.id + '/' + rel, String(f.content == null ? '' : f.content));
      }
    } else if (item.type === 'prompt') {
      map.set('prompts/' + item.id + '.md', normalizePromptContent(item));
    }
  }
  map.set('pack.json', null);
  return map;
}

function listPackDirFiles(dir) {
  const out = [];
  (function walk(d, rel) {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch (_) { return; }
    for (const ent of entries) {
      const r = rel ? rel + '/' + ent.name : ent.name;
      if (ent.isSymbolicLink()) { out.push({ path: r, symlink: true }); continue; }
      if (ent.isDirectory()) { walk(path.join(d, ent.name), r); continue; }
      if (ent.isFile()) out.push({ path: r, symlink: false });
    }
  })(dir, '');
  return out;
}

/** Verify an installed pack against its stored pack.json and installed metadata. */
function verifyInstalledPack(id, opts = {}) {
  const want = String(id || '').trim();
  const home = opts.home || getHome();
  const dir = packDir(want, home);
  const result = {
    ok: false, id: want, installed: false, version: null, contentHash: null, hashVerified: false,
    signatureStatus: 'unsigned', signed: false, trusted: false,
    missing: [], modified: [], unexpected: [], errors: [], warnings: [],
  };
  let storedMeta = null;
  try { storedMeta = readInstalled(home).packs[want] || null; } catch (_) { /* ignore */ }
  if (!fs.existsSync(dir)) { result.errors.push('pack directory missing: ' + dir); return result; }
  result.installed = true;
  let pack;
  try { pack = readInstalledPack(want, { home }); }
  catch (e) { result.errors.push(e.message); return result; }
  result.version = pack.version || null;
  result.contentHash = pack.contentHash || null;
  const v = validatePack(pack, { home, trustedKeys: opts.trustedKeys });
  result.hashVerified = v.hashVerified;
  result.signatureStatus = v.signature ? v.signature.status : 'unsigned';
  result.signed = !!(v.signature && v.signature.signed);
  result.trusted = !!(v.signature && v.signature.trusted);
  if (!v.ok) result.errors.push(...v.errors.map((e) => 'stored pack.json: ' + e));
  result.warnings.push(...v.warnings);
  if (storedMeta) {
    if (storedMeta.version && pack.version && storedMeta.version !== pack.version) result.errors.push('installed metadata version ' + storedMeta.version + ' does not match stored pack.json version ' + pack.version);
    if (storedMeta.contentHash && pack.contentHash && storedMeta.contentHash !== pack.contentHash) result.errors.push('installed metadata contentHash does not match stored pack.json contentHash');
  } else {
    result.warnings.push('pack is present on disk but missing from installed.json metadata');
  }
  const expected = expectedInstalledFiles(pack);
  const present = listPackDirFiles(dir);
  const seen = new Set();
  for (const ent of present) {
    seen.add(ent.path);
    const exp = expected.get(ent.path);
    if (exp === undefined) { result.unexpected.push(ent.path); continue; }
    if (exp === null) continue;
    if (ent.symlink) { result.unexpected.push(ent.path + ' (symlink)'); continue; }
    let actual;
    try { actual = fs.readFileSync(path.join(dir, ...ent.path.split('/')), 'utf8').replace(/\r\n/g, '\n'); }
    catch (_) { result.missing.push(ent.path); continue; }
    if (actual !== String(exp).replace(/\r\n/g, '\n')) result.modified.push(ent.path);
  }
  for (const rel of expected.keys()) {
    if (rel === 'pack.json') continue;
    if (!seen.has(rel)) result.missing.push(rel);
  }
  if (result.missing.length) result.errors.push('missing file(s): ' + result.missing.join(', '));
  if (result.modified.length) result.errors.push('modified file(s): ' + result.modified.join(', '));
  if (result.unexpected.length) result.errors.push('unexpected file(s): ' + result.unexpected.join(', '));
  result.ok = result.errors.length === 0;
  return result;
}

function exportInstalledPack(id, outFile, opts = {}) {
  if (!outFile) throw new Error('output file is required');
  const pack = readInstalledPack(id, opts);
  const v = validatePack(pack, opts);
  if (!v.ok) throw new Error('installed pack is invalid: ' + v.errors.join('; '));
  const res = writePackFile(pack, outFile, opts);
  return { ...res, verification: verifyInstalledPack(id, opts) };
}

function parseVersion(v) {
  const m = /^v?(\d+(?:\.\d+){0,2})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  return { nums: m[1].split('.').map((n) => parseInt(n, 10)), pre: m[2] ? m[2].split('.') : [] };
}

function compareVersions(a, b) {
  const pa = parseVersion(a); const pb = parseVersion(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  for (let i = 0; i < 3; i++) {
    const x = pa.nums[i] || 0; const y = pb.nums[i] || 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  if (!pa.pre.length && pb.pre.length) return 1;
  if (pa.pre.length && !pb.pre.length) return -1;
  const len = Math.max(pa.pre.length, pb.pre.length);
  for (let i = 0; i < len; i++) {
    const x = pa.pre[i]; const y = pb.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xn = /^\d+$/.test(x); const yn = /^\d+$/.test(y);
    if (xn && yn) { const d = Number(x) - Number(y); if (d) return d < 0 ? -1 : 1; }
    else if (xn !== yn) return xn ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

/** Build a pack from a source directory containing skills/<id>/SKILL.md and prompts/<id>.md. */
function buildPackFromDirectory(srcDir, meta = {}) {
  const root = path.resolve(String(srcDir || ''));
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error('pack source directory not found: ' + srcDir);
  const items = [];
  const skillsDir = path.join(root, 'skills');
  let skillNames = [];
  try { skillNames = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch (_) { skillNames = []; }
  for (const id of skillNames) {
    const sdir = path.join(skillsDir, id);
    const files = [];
    (function walk(dir, rel, depth) {
      if (depth > 5 || files.length >= MAX_ITEM_FILES) return;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch (_) { return; }
      for (const ent of entries) {
        if (files.length >= MAX_ITEM_FILES) break;
        if (ent.name === '.git' || ent.name === 'node_modules' || ent.isSymbolicLink()) continue;
        const abs = path.join(dir, ent.name);
        const r = rel ? rel + '/' + ent.name : ent.name;
        if (ent.isDirectory()) { walk(abs, r, depth + 1); continue; }
        if (!ent.isFile()) continue;
        const st = fs.statSync(abs);
        if (st.size > MAX_FILE_BYTES) throw new Error('skill file too large: ' + r);
        files.push({ path: r, content: fs.readFileSync(abs, 'utf8') });
      }
    })(sdir, '', 0);
    items.push({ type: 'skill', id, files });
  }
  const promptsDir = path.join(root, 'prompts');
  let promptNames = [];
  try { promptNames = fs.readdirSync(promptsDir).filter((f) => f.toLowerCase().endsWith('.md')).sort(); } catch (_) { promptNames = []; }
  for (const file of promptNames) {
    const id = file.replace(/\.md$/i, '');
    const content = fs.readFileSync(path.join(promptsDir, file), 'utf8');
    if (content.length > MAX_PROMPT_BYTES) throw new Error('prompt too large: ' + file);
    items.push({ type: 'prompt', id, content });
  }
  if (!items.length) throw new Error('pack source directory has no skills/ or prompts/ content');
  return buildPack({ ...meta, items });
}

module.exports = {
  PACK_SCHEMA, MAX_PACK_BYTES, packsRoot, packDir,
  validatePack, buildPack, signPack, readPack, exportPack, writePackFile,
  installPack, removePack, listInstalledPacks, buildPackFromDirectory, computePackHash, normalizePromptContent,
  readInstalledPack, verifyInstalledPack, exportInstalledPack, compareVersions, parseVersion,
};
