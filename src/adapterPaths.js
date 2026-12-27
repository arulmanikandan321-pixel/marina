'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Layout of Marina-managed adapter dependencies (never inside the Marina source tree). */
function adapterDirs(home) {
  const base = path.join(home || '', 'adapters');
  return {
    base,
    nodePrefix: path.join(base, 'node'),
    nodeModules: path.join(base, 'node', 'node_modules'),
    uvToolDir: path.join(base, 'uv-tools'),
    uvBinDir: path.join(base, 'uv-bin'),
    stateFile: path.join(base, 'installed.json'),
  };
}

function installedNodePackage(home, pkg) {
  if (!pkg) return null;
  const dirs = adapterDirs(home);
  const pkgDir = path.join(dirs.nodeModules, ...String(pkg).split('/'));
  const pj = path.join(pkgDir, 'package.json');
  if (!fs.existsSync(pj)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(pj, 'utf8'));
    return { pkgDir, meta, version: meta.version || null };
  } catch (_) { return null; }
}

function installedNodeBin(home, pkg) {
  const hit = installedNodePackage(home, pkg);
  if (!hit) return null;
  const bin = hit.meta.bin;
  let rel = null;
  if (typeof bin === 'string') rel = bin;
  else if (bin && typeof bin === 'object') {
    const keys = Object.keys(bin);
    if (keys.length) {
      const preferred = keys.find((k) => /mcp|server|cli/i.test(k)) || keys[0];
      rel = bin[preferred];
    }
  }
  if (!rel) return null;
  const binPath = path.resolve(hit.pkgDir, rel);
  if (!fs.existsSync(binPath)) return null;
  return { binPath, pkgDir: hit.pkgDir, version: hit.version };
}

function installedUvBin(home, name) {
  if (!name) return null;
  const dirs = adapterDirs(home);
  const names = process.platform === 'win32'
    ? [name + '.exe', name + '.cmd', name + '.bat', name]
    : [name];
  for (const n of names) {
    const candidate = path.join(dirs.uvBinDir, n);
    try { if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate; } catch (_) { /* ignore */ }
  }
  return null;
}

/** Strip npx flags/package spec from manifest args, returning only the server's own args. */
function stripNpxArgs(args, pkg, version) {
  const out = [];
  let removed = false;
  let skipNext = false;
  for (let i = 0; i < (args || []).length; i++) {
    const a = String(args[i]);
    if (skipNext) { skipNext = false; continue; }
    if (!removed && (a === '--package' || a === '-p')) { skipNext = true; removed = true; continue; }
    if (!removed && (a === '-y' || a === '--yes' || a === '--quiet' || a === '-q')) continue;
    if (!removed) {
      const isPkg = a === pkg || a === pkg + '@' + version || a.startsWith(String(pkg) + '@');
      if (isPkg) { removed = true; continue; }
      if (!a.startsWith('-')) { removed = true; continue; }
    }
    out.push(a);
  }
  return out;
}

/** Parse uvx arguments (`[--from pkg==ver] <bin> <rest...>`) into bin name + server args. */
function parseUvxArgs(args, pkg) {
  const arr = (args || []).slice();
  if (arr[0] === '--from') {
    if (arr.length >= 3) return { binName: arr[2], rest: arr.slice(3) };
    return { binName: pkg || null, rest: [] };
  }
  if (arr[0] && String(arr[0]).startsWith('--from=')) {
    if (arr.length >= 2) return { binName: arr[1], rest: arr.slice(2) };
    return { binName: pkg || null, rest: [] };
  }
  let i = 0;
  while (i < arr.length && String(arr[i]).startsWith('-')) i++;
  const binName = arr[i] || pkg || null;
  return { binName, rest: arr.slice(i + 1) };
}

/** Name of the console script an external-pypi manifest launches. */
function manifestUvBinName(manifest) {
  if (!manifest) return null;
  const launch = manifest.launch || {};
  const pkg = manifest.source && manifest.source.pkg;
  if (String(launch.command || '').toLowerCase() === 'uvx') return parseUvxArgs(launch.args || [], pkg).binName;
  if (launch.command) return path.basename(String(launch.command), path.extname(String(launch.command)));
  return pkg || null;
}

/** If the installer placed this adapter's package under MARINA_HOME/adapters, return a local launch override. */
function resolveInstalledLaunch(manifest, launch, home) {
  if (!manifest || !launch || !home) return null;
  const source = manifest.source || {};
  if (manifest.type === 'external-npm' && source.pkg && /^npx(\.cmd)?$/i.test(String(launch.command || ''))) {
    const hit = installedNodeBin(home, source.pkg);
    if (hit) {
      return {
        command: process.execPath,
        args: [hit.binPath, ...stripNpxArgs(launch.args || [], source.pkg, source.version)],
        kind: 'installed-npm', path: hit.binPath,
      };
    }
  }
  if (manifest.type === 'external-pypi' && source.pkg) {
    if (String(launch.command || '').toLowerCase() === 'uvx') {
      const parsed = parseUvxArgs(launch.args || [], source.pkg);
      const exe = installedUvBin(home, parsed.binName);
      if (exe) return { command: exe, args: parsed.rest, kind: 'installed-uv', path: exe };
    } else if (launch.command) {
      const exe = installedUvBin(home, path.basename(String(launch.command), path.extname(String(launch.command))));
      if (exe) return { command: exe, args: launch.args || [], kind: 'installed-uv', path: exe };
    }
  }
  return null;
}

module.exports = {
  adapterDirs, installedNodePackage, installedNodeBin, installedUvBin,
  stripNpxArgs, parseUvxArgs, manifestUvBinName, resolveInstalledLaunch,
};
