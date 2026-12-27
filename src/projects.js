'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getHome } = require('./config');
const { writeFileAtomicSync } = require('./atomicWrite');

function expandHome(input) {
  let s = String(input == null ? '' : input).trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1).trim();
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(1));
  return s;
}

function registryPath() { return path.join(getHome(), 'projects.json'); }
function load() {
  try {
    const p = registryPath();
    let lst = null;
    try { lst = fs.lstatSync(p); } catch (_) { lst = null; }
    if (lst && (lst.isSymbolicLink() || (lst.isFile() && lst.nlink > 1))) return [];
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!Array.isArray(data)) return [];
    return data.filter((x) => x && typeof x === 'object' && typeof x.path === 'string').map((x) => ({
      ...x,
      name: (typeof x.name === 'string' && x.name.trim()) ? x.name : path.basename(x.path),
    }));
  } catch (_) { return []; }
}
function save(list) {
  writeFileAtomicSync(registryPath(), JSON.stringify(list, null, 2) + '\n', { encoding: 'utf8' });
}
function key(p) {
  const resolved = path.resolve(String(p));
  return (process.platform === 'win32' || process.platform === 'darwin') ? resolved.toLowerCase() : resolved;
}

function list() {
  return load().sort((a, b) => String(b.lastUsedAt || '').localeCompare(String(a.lastUsedAt || '')));
}

function add(dirPath, name) {
  const abs = path.resolve(expandHome(dirPath || ''));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error('project path is not a directory: ' + abs);
  const all = load();
  const existing = all.find((p) => key(p.path) === key(abs));
  const now = new Date().toISOString();
  if (existing) {
    if (name) existing.name = String(name).slice(0, 80);
    existing.path = abs;
    existing.lastUsedAt = now;
    save(all);
    return existing;
  }
  const entry = { name: String(name || path.basename(abs) || abs).slice(0, 80), path: abs, addedAt: now, lastUsedAt: now };
  all.push(entry);
  save(all);
  return entry;
}

function find(nameOrPath) {
  const s = expandHome(nameOrPath || '');
  if (!s) return null;
  const all = load();
  const byPath = all.find((p) => key(p.path) === key(s));
  if (byPath) return byPath;
  const byName = all.find((p) => p.name.toLowerCase() === s.toLowerCase());
  if (byName) return byName;
  // Allow an unregistered existing directory path too.
  try { if (fs.existsSync(s) && fs.statSync(s).isDirectory()) return { name: path.basename(path.resolve(s)), path: path.resolve(s) }; } catch (_) { /* ignore */ }
  return null;
}

function remove(nameOrPath) {
  const all = load();
  const hit = find(nameOrPath);
  if (!hit) return false;
  const rest = all.filter((p) => key(p.path) !== key(hit.path));
  if (rest.length === all.length) return false;
  save(rest);
  return true;
}

function touch(dirPath) {
  try { return add(dirPath); } catch (_) { return null; }
}

module.exports = { list, add, find, remove, touch, registryPath, expandHome };
