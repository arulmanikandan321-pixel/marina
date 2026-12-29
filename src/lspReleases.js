'use strict';
/**
 * Marina own release/binary installer for language servers (MIT).
 *
 * Downloads official upstream release assets (GitHub Releases or vendor URLs),
 * extracts archives with an own ZIP reader or system tar, and places launchers
 * in $MARINA_HOME/lsp-servers/bin. Nothing is ever installed globally or with
 * admin rights; every download is explicitly requested by the user.
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const https = require('node:https');
const http = require('node:http');
const { URL } = require('node:url');
const { writeFileAtomicSync } = require('./atomicWrite');

const IS_WIN = process.platform === 'win32';
const MAX_DOWNLOAD_BYTES = 700 * 1024 * 1024;
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function validateDownloadUrl(raw, allowHttp) {
  let u;
  try { u = new URL(String(raw)); } catch (_) { return { error: 'invalid download URL: ' + redactUrl(raw) }; }
  if (u.username || u.password) return { error: 'refusing download URL with credentials: ' + redactUrl(raw) };
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'unsupported download protocol: ' + u.protocol };
  if (u.protocol !== 'https:' && allowHttp !== true) return { error: 'refusing non-HTTPS download URL: ' + redactUrl(raw) };
  return { url: u };
}

function redactUrl(u) {
  const s = String(u == null ? '' : u);
  try {
    const p = new URL(s);
    if (p.username || p.password) { p.username = '***'; p.password = ''; }
    for (const key of [...p.searchParams.keys()]) p.searchParams.set(key, '***');
    return p.toString();
  } catch (_) {
    return s.replace(/\/\/[^/@]*@/, '//***@').replace(/([?&][^=&#]+)=[^&#]*/g, '$1=***');
  }
}

/** Single safe filename segment (no separators/traversal/Windows reserved names). */
function isSafeSegment(v) {
  if (typeof v !== 'string') return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(v)) return false;
  if (v.includes('..') || v.endsWith('.')) return false;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(v)) return false;
  return true;
}

function gh(owner, repo, tag, assetNames, bin, extra) {
  const urls = {};
  for (const [plat, name] of Object.entries(assetNames || {})) {
    if (name) urls[plat] = 'https://github.com/' + owner + '/' + repo + '/releases/download/' + tag + '/' + name;
  }
  return { version: String(tag), owner, repo, urls, bin, ...(extra || {}) };
}

/**
 * Pinned release specifications for servers whose installers are standalone
 * release assets. Keys are recipe ids; `urls` maps `${platform}-${arch}` keys
 * (win32/linux/darwin x x64/arm64) to official asset URLs. Missing platforms
 * return a clear "no release asset for this platform" error with manual hints.
 */
const RELEASE_SPECS = {
  terraform: {
    version: '0.39.1',
    owner: 'hashicorp',
    repo: 'terraform-ls',
    urls: {
      'win32-x64': 'https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_windows_amd64.zip',
      'win32-arm64': 'https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_windows_arm64.zip',
      'linux-x64': 'https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_linux_amd64.zip',
      'linux-arm64': 'https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_linux_arm64.zip',
      'darwin-x64': 'https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_darwin_amd64.zip',
      'darwin-arm64': 'https://releases.hashicorp.com/terraform-ls/0.39.1/terraform-ls_0.39.1_darwin_arm64.zip',
    },
    bin: 'terraform-ls',
  },
  c: gh('clangd', 'clangd', '23.1.0', {
    'win32-x64': 'clangd-windows-23.1.0.zip',
    'linux-x64': 'clangd-linux-23.1.0.zip',
    'darwin-x64': 'clangd-mac-23.1.0.zip',
    'darwin-arm64': 'clangd-mac-23.1.0.zip', // universal macOS asset
  }, 'clangd'),
  kotlin: gh('fwcd', 'kotlin-language-server', '1.3.13', {
    'win32-x64': 'server.zip', 'win32-arm64': 'server.zip',
    'linux-x64': 'server.zip', 'linux-arm64': 'server.zip',
    'darwin-x64': 'server.zip', 'darwin-arm64': 'server.zip',
  }, 'kotlin-language-server', { requires: ['java'] }),
  java: {
    version: 'latest-snapshot',
    owner: 'eclipse-jdtls',
    repo: 'eclipse.jdt.ls',
    urls: {
      'win32-x64': 'https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz',
      'win32-arm64': 'https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz',
      'linux-x64': 'https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz',
      'linux-arm64': 'https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz',
      'darwin-x64': 'https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz',
      'darwin-arm64': 'https://download.eclipse.org/jdtls/snapshots/jdt-language-server-latest.tar.gz',
    },
    bin: 'jdtls',
    requires: ['java'],
  },
  lua: gh('LuaLS', 'lua-language-server', '3.19.4', {
    'win32-x64': 'lua-language-server-3.19.4-win32-x64.zip',
    'darwin-arm64': 'lua-language-server-3.19.4-darwin-arm64.tar.gz',
    'darwin-x64': 'lua-language-server-3.19.4-darwin-x64.tar.gz',
    'linux-x64': 'lua-language-server-3.19.4-linux-x64.tar.gz',
    'linux-arm64': 'lua-language-server-3.19.4-linux-arm64.tar.gz',
  }, 'lua-language-server'),
  luau: gh('JohnnyMorganz', 'luau-lsp', '1.71.0', {
    'win32-x64': 'luau-lsp-win64.zip',
    'darwin-x64': 'luau-lsp-macos.zip',
    'darwin-arm64': 'luau-lsp-macos.zip',
    'linux-x64': 'luau-lsp-linux-x86_64.zip',
    'linux-arm64': 'luau-lsp-linux-arm64.zip',
  }, 'luau-lsp'),
  clojure: gh('clojure-lsp', 'clojure-lsp', '2026.10.15-11.42.38', {
    'win32-x64': 'clojure-lsp-native-windows-amd64.zip',
    'linux-x64': 'clojure-lsp-native-linux-amd64.zip',
    'linux-arm64': 'clojure-lsp-native-linux-aarch64.zip',
    'darwin-x64': 'clojure-lsp-native-macos-amd64.zip',
    'darwin-arm64': 'clojure-lsp-native-macos-aarch64.zip',
  }, 'clojure-lsp'),
  zig: gh('zigtools', 'zls', '0.17.1', {
    'win32-x64': 'zls-x86_64-windows.zip',
    'darwin-x64': 'zls-x86_64-macos.tar.xz',
    'darwin-arm64': 'zls-aarch64-macos.tar.xz',
    'linux-x64': 'zls-x86_64-linux.tar.xz',
    'linux-arm64': 'zls-aarch64-linux.tar.xz',
  }, 'zls'),
  gleam: gh('gleam-lang', 'gleam', 'v1.19.2', {
    'win32-x64': 'gleam-v1.19.2-x86_64-pc-windows-msvc.zip',
    'linux-x64': 'gleam-v1.19.2-x86_64-unknown-linux-musl.tar.gz',
    'darwin-x64': 'gleam-v1.19.2-x86_64-apple-darwin.tar.gz',
    'darwin-arm64': 'gleam-v1.19.2-aarch64-apple-darwin.tar.gz',
  }, 'gleam'),
  ada: gh('AdaCore', 'ada_language_server', '2027.0.202610121', {
    'win32-x64': 'als-2027.0.202610121-win32-x64.tar.gz',
    'linux-x64': 'als-2027.0.202610121-linux-x64.tar.gz',
    'linux-arm64': 'als-2027.0.202610121-linux-arm64.tar.gz',
    'darwin-x64': 'als-2027.0.202610121-darwin-x64.tar.gz',
    'darwin-arm64': 'als-2027.0.202610121-darwin-arm64.tar.gz',
  }, 'ada_language_server'),
  tcl: gh('bitwisecook', 'tcl-lsp', 'v2.2.7', {
    'win32-x64': 'tcl-lsp-server-x86_64-pc-windows-msvc.exe',
    'linux-x64': 'tcl-lsp-server-x86_64-unknown-linux-gnu',
    'darwin-x64': 'tcl-lsp-server-x86_64-apple-darwin',
    'darwin-arm64': 'tcl-lsp-server-aarch64-apple-darwin',
  }, 'tcl-lsp'),
  jsonnet: gh('grafana', 'jsonnet-language-server', 'v0.18.0', {
    'win32-x64': 'jsonnet-language-server_0.18.0_windows_amd64.exe',
    'linux-x64': 'jsonnet-language-server_0.18.0_linux_amd64',
    'linux-arm64': 'jsonnet-language-server_0.18.0_linux_arm64',
    'darwin-x64': 'jsonnet-language-server_0.18.0_darwin_amd64',
    'darwin-arm64': 'jsonnet-language-server_0.18.0_darwin_arm64',
  }, 'jsonnet-language-server'),
  nushell: gh('nushell', 'nushell', '0.118.0', {
    'win32-x64': 'nu-0.118.0-x86_64-pc-windows-msvc.zip',
    'linux-x64': 'nu-0.118.0-x86_64-unknown-linux-gnu.tar.gz',
    'linux-arm64': 'nu-0.118.0-aarch64-unknown-linux-gnu.tar.gz',
    'darwin-x64': 'nu-0.118.0-x86_64-apple-darwin.tar.gz',
    'darwin-arm64': 'nu-0.118.0-aarch64-apple-darwin.tar.gz',
  }, 'nu'),
  vbnet: gh('OmniSharp', 'omnisharp-roslyn', 'v2.0.0', {
    'win32-x64': 'omnisharp-win-x64.zip',
    'linux-x64': 'omnisharp-linux-x64.zip',
    'darwin-x64': 'omnisharp-osx-x64.zip',
    'darwin-arm64': 'omnisharp-osx-arm64.zip',
  }, 'OmniSharp'),
  dart: {
    version: 'latest-stable',
    owner: 'dart-lang',
    repo: 'dart-sdk',
    urls: {
      'win32-x64': 'https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-windows-x64-release.zip',
      'linux-x64': 'https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-linux-x64-release.zip',
      'darwin-x64': 'https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-macos-x64-release.zip',
      'darwin-arm64': 'https://storage.googleapis.com/dart-archive/channels/stable/release/latest/sdk/dartsdk-macos-arm64-release.zip',
    },
    bin: 'dart',
  },
};
// CUDA / OpenCL recipes share clangd's release assets (same command + binary).
RELEASE_SPECS.cuda = { ...RELEASE_SPECS.c, idAlias: 'c' };
RELEASE_SPECS.opencl = { ...RELEASE_SPECS.c, idAlias: 'c' };

function platformKey(platform, arch) {
  return String(platform || process.platform) + '-' + String(arch || process.arch);
}

function releaseUrlFor(spec, platform, arch) {
  if (!spec) return null;
  const key = platformKey(platform, arch);
  if (spec.urls && spec.urls[key]) return { url: spec.urls[key], platformKey: key, version: spec.version || null };
  // Allow darwin-arm64 to fall back to universal/x64 assets only when explicitly mapped.
  if (spec.urls && spec.platformAliases && spec.platformAliases[key] && spec.urls[spec.platformAliases[key]]) {
    return { url: spec.urls[spec.platformAliases[key]], platformKey: key, version: spec.version || null };
  }
  return null;
}

function writeWrapper(root, commandName, targetPath, platform) {
  if (!isSafeSegment(commandName)) {
    throw new Error('invalid wrapper command name: ' + commandName);
  }
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(binDir, { recursive: true });
  const plat = platform || process.platform;
  const safeTarget = plat === process.platform ? path.resolve(targetPath) : String(targetPath);
  if (plat === 'win32') {
    const file = path.join(binDir, commandName + '.cmd');
    const esc = safeTarget.replace(/%/g, '%%');
    const isScript = /\.(cmd|bat)$/i.test(esc);
    const line = isScript ? 'call "' + esc + '" %*' : '"' + esc + '" %*';
    writeFileAtomicSync(file, '@echo off\r\n' + line + '\r\n', { encoding: 'utf8' });
    return file;
  }
  const file = path.join(binDir, commandName);
  const esc = safeTarget.replace(/(["\\$`])/g, '\\$1');
  writeFileAtomicSync(file, '#!/bin/sh\nexec "' + esc + '" "$@"\n', { encoding: 'utf8', mode: 0o755 });
  return file;
}

function extractZip(zipPath, destDir, opts = {}) {
  const maxEntryBytes = Math.max(1, Number(opts.maxEntryBytes) || MAX_DOWNLOAD_BYTES);
  const maxTotalBytes = Math.max(1, Number(opts.maxTotalBytes) || MAX_DOWNLOAD_BYTES);
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minPos; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('invalid zip archive (no end-of-central-directory record)');
  const entries = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const destRoot = path.resolve(destDir);
  let preRoot = null; try { preRoot = fs.lstatSync(destRoot); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
  if (preRoot) {
    if (preRoot.isSymbolicLink() || !preRoot.isDirectory()) throw new Error('unsafe zip extraction root (symlink or non-directory): ' + destDir);
  } else {
    fs.mkdirSync(destRoot, { recursive: true });
  }
  const postRoot = fs.lstatSync(destRoot);
  if (postRoot.isSymbolicLink() || !postRoot.isDirectory()) throw new Error('unsafe zip extraction root (symlink or non-directory): ' + destDir);
  const realDestRoot = fs.realpathSync(destRoot);
  const files = [];
  let totalBytes = 0;
  for (let i = 0; i < entries; i += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) throw new Error('invalid zip central directory entry');
    const flags = buf.readUInt16LE(offset + 8);
    const method = buf.readUInt16LE(offset + 10);
    const expectedCrc = buf.readUInt32LE(offset + 16);
    const compSize = buf.readUInt32LE(offset + 20);
    const uncompSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const extAttrs = buf.readUInt32LE(offset + 38);
    const localOffset = buf.readUInt32LE(offset + 42);
    const rawName = buf.slice(offset + 46, offset + 46 + nameLen).toString((flags & 0x800) ? 'utf8' : 'latin1');
    offset += 46 + nameLen + extraLen + commentLen;
    if (!rawName || rawName.endsWith('/')) continue;
    if (rawName.includes('\0')) throw new Error('unsafe zip entry path (NUL)');
    const safeName = rawName.replace(/\\/g, '/');
    if (safeName.startsWith('/') || /^[A-Za-z]:/.test(safeName) || safeName.split('/').includes('..')) {
      throw new Error('unsafe zip entry path: ' + rawName);
    }
    const relSegs = [];
    for (const seg of safeName.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..' || seg.includes(':') || /[\u0000-\u001f]/.test(seg) || /[ .]$/.test(seg) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(seg)) {
        throw new Error('unsafe zip entry path: ' + rawName);
      }
      relSegs.push(seg);
    }
    if (!relSegs.length) continue;
    const target = path.join(realDestRoot, ...relSegs);
    if (target !== realDestRoot && !target.startsWith(realDestRoot + path.sep)) throw new Error('unsafe zip entry path: ' + rawName);
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('invalid zip local header for ' + rawName);
    const lNameLen = buf.readUInt16LE(localOffset + 26);
    const lExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = buf.slice(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) {
      try { data = zlib.inflateRawSync(compressed, { maxOutputLength: maxEntryBytes }); }
      catch (e) {
        if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || /output length|too large|Cannot create a Buffer larger/i.test(String(e.message || e)))) {
          throw new Error('zip entry exceeds maximum size (' + maxEntryBytes + ' bytes): ' + rawName);
        }
        throw e;
      }
    } else throw new Error('unsupported zip compression method ' + method + ' for ' + rawName);
    if (data.length > maxEntryBytes) throw new Error('zip entry exceeds maximum size (' + data.length + ' > ' + maxEntryBytes + '): ' + rawName);
    if (data.length !== uncompSize) throw new Error('zip entry size mismatch for ' + rawName);
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) throw new Error('zip entry CRC mismatch for ' + rawName);
    totalBytes += data.length;
    if (totalBytes > maxTotalBytes) throw new Error('zip archive exceeds maximum extracted size (' + totalBytes + ' > ' + maxTotalBytes + ' bytes)');
    let curParent = realDestRoot;
    for (const seg of relSegs.slice(0, -1)) {
      curParent = path.join(curParent, seg);
      let plst = null; try { plst = fs.lstatSync(curParent); } catch (e) { if (!e || e.code !== 'ENOENT') throw new Error('cannot inspect zip extraction path: ' + rawName); }
      if (plst) {
        if (plst.isSymbolicLink() || !plst.isDirectory()) throw new Error('unsafe zip extraction path (symlink/non-directory): ' + rawName);
      } else {
        fs.mkdirSync(curParent);
        plst = fs.lstatSync(curParent);
        if (plst.isSymbolicLink() || !plst.isDirectory()) throw new Error('unsafe zip extraction path: ' + rawName);
      }
      const realParent = fs.realpathSync(curParent);
      if (realParent !== realDestRoot && !realParent.startsWith(realDestRoot + path.sep)) throw new Error('unsafe zip extraction path outside destination: ' + rawName);
    }
    let existing = null; try { existing = fs.lstatSync(target); } catch (e) { if (!e || e.code !== 'ENOENT') throw new Error('cannot inspect zip target: ' + rawName); }
    if (existing) throw new Error('zip entry target already exists: ' + rawName);
    fs.writeFileSync(target, data, { flag: 'wx' });
    const mode = (extAttrs >>> 16) & 0o777;
    if (!IS_WIN && mode) { try { fs.chmodSync(target, mode); } catch (_) { /* ignore */ } }
    files.push({ name: safeName, target, size: data.length });
  }
  if (files.length) validateExtractedTree(realDestRoot, { maxTotalBytes: Math.max(maxTotalBytes, totalBytes), maxEntries: 100000 });
  return files;
}

function downloadHttp(url, dest, opts = {}) {
  const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 600000, 1000), 1800000);
  const maxBytes = Math.min(Math.max(Number(opts.maxBytes) || MAX_DOWNLOAD_BYTES, 1024), MAX_DOWNLOAD_BYTES);
  const maxRedirects = 8;
  const shownUrl = redactUrl(url);
  return new Promise((resolve, reject) => {
    let settled = false;
    let req = null;
    let activeCleanup = null;
    const cleanupActive = () => {
      const fn = activeCleanup;
      activeCleanup = null;
      if (fn) { try { fn(); } catch (_) { /* ignore */ } }
    };
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve(value);
    };
    const timer = setTimeout(() => {
      const err = new Error('download timed out after ' + timeoutMs + 'ms: ' + shownUrl);
      finish(err);
      try { req && req.destroy(); } catch (_) { /* ignore */ }
      cleanupActive();
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    const go = (currentUrl, redirects) => {
      const checked = validateDownloadUrl(currentUrl, opts.allowHttp);
      if (checked.error) { finish(new Error(checked.error)); return; }
      const parsed = checked.url;
      const shown = redactUrl(currentUrl);
      const mod = parsed.protocol === 'https:' ? https : http;
      req = mod.get(parsed, {
        headers: { 'user-agent': 'marina-lsp-installer', accept: '*/*' },
      }, (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects >= maxRedirects) { finish(new Error('too many download redirects for ' + shownUrl)); return; }
          let next;
          try { next = new URL(res.headers.location, parsed).toString(); } catch (e) { finish(new Error('invalid redirect URL from ' + shown)); return; }
          go(next, redirects + 1);
          return;
        }
        if (status !== 200) {
          res.resume();
          finish(new Error('download failed with HTTP ' + status + ': ' + shown));
          return;
        }
        const length = Number(res.headers['content-length'] || 0);
        if (length && length > maxBytes) {
          res.resume();
          finish(new Error('download too large (' + length + ' bytes > ' + maxBytes + '): ' + shown));
          return;
        }
        // Private random temp dir next to the destination (atomic create, user-only):
        // nothing can be pre-planted in front of the download file path. A sync fs
        // throw here must reject the promise, never escape as uncaughtException.
        let partDir = null;
        let part = null;
        let out = null;
        try {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          partDir = fs.mkdtempSync(path.join(path.dirname(dest), '.marina-part-'));
          const dirLst = fs.lstatSync(partDir);
          if (!dirLst.isDirectory() || dirLst.isSymbolicLink()) throw new Error('unsafe temp directory');
          part = path.join(partDir, 'out');
          let pre = null;
          try { pre = fs.lstatSync(part); } catch (_) { pre = null; }
          if (pre) throw new Error('temp path already exists');
          out = fs.createWriteStream(part, { flags: 'wx' });
        } catch (e) {
          try { if (partDir) fs.rmSync(partDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
          try { res.destroy(); } catch (_) { /* ignore */ }
          finish(new Error('cannot prepare download target: ' + (e && e.message ? e.message : String(e))));
          return;
        }
        let received = 0;
        let failed = false;
        activeCleanup = () => {
          try { if (out) out.destroy(); } catch (_) { /* ignore */ }
          try { if (partDir) fs.rmSync(partDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
          try { res.destroy(); } catch (_) { /* ignore */ }
        };
        const fail = (err) => {
          if (failed || settled) return;
          failed = true;
          cleanupActive();
          finish(err);
        };
        res.on('data', (chunk) => {
          received += chunk.length;
          if (received > maxBytes) fail(new Error('download exceeded ' + maxBytes + ' bytes: ' + shown));
        });
        res.on('error', (e) => fail(new Error('download error: ' + e.message)));
        res.on('aborted', () => fail(new Error('download aborted by server: ' + shown)));
        res.on('close', () => { if (!res.complete) fail(new Error('download connection closed early: ' + shown)); });
        out.on('error', (e) => fail(new Error('cannot write download file: ' + e.message)));
        res.pipe(out);
        out.on('close', () => {
          if (failed) return;
          try {
            const post = fs.lstatSync(part);
            if (!post.isFile() || post.isSymbolicLink() || post.nlink !== 1) throw new Error('unsafe temp file');
            // Rename first (replaces an existing destination atomically); only
            // fall back to unlink+rename when the platform refuses to replace.
            try { fs.renameSync(part, dest); }
            catch (renameErr) {
              const code = renameErr && renameErr.code;
              if (code !== 'EPERM' && code !== 'EEXIST' && code !== 'EACCES') throw renameErr;
              try { fs.unlinkSync(dest); } catch (_) { /* ignore */ }
              fs.renameSync(part, dest);
            }
            try { fs.rmSync(partDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
            activeCleanup = null;
            finish(null, { url: currentUrl, file: dest, bytes: received });
          } catch (e) { fail(e); }
        });
      });
      req.on('error', (e) => {
        const err = new Error('download request failed: ' + e.message);
        finish(err);
        cleanupActive();
      });
    };
    go(url, 0);
  });
}

async function downloadTo(url, dest, opts = {}) {
  const checked = validateDownloadUrl(url, opts.allowHttp);
  if (checked.error) throw new Error(checked.error);
  if (typeof opts.downloader === 'function') {
    const r = await opts.downloader(url, dest, opts);
    if (r === false) throw new Error('download aborted by custom downloader: ' + url);
    if (r && typeof r === 'object' && r.ok === false) throw new Error(r.error || ('download failed: ' + url));
    if (!fs.existsSync(dest)) throw new Error('custom downloader did not create ' + dest);
    return { url, file: dest, bytes: fs.statSync(dest).size };
  }
  return downloadHttp(url, dest, opts);
}

/** Validate one tar member name (no absolute paths, drive letters, .. traversal or NUL). */
function tarEntryError(rawName) {
  const name = String(rawName == null ? '' : rawName);
  if (!name || name.includes('\0')) return 'empty or NUL member name';
  const norm = name.replace(/\\/g, '/');
  if (norm.startsWith('/') || /^[A-Za-z]:/.test(norm)) return 'absolute member path';
  if (norm.split('/').includes('..')) return 'path traversal';
  return null;
}

/** Post-extraction validation: regular files/dirs only, no links, confined paths and size/count caps. */
function validateExtractedTree(dir, opts = {}) {
  const root = path.resolve(dir);
  let rootLst;
  try { rootLst = fs.lstatSync(root); } catch (_) { throw new Error('extracted directory is missing'); }
  if (!rootLst.isDirectory() || rootLst.isSymbolicLink()) throw new Error('extracted root is not a real directory');
  const realRoot = fs.realpathSync(root);
  const maxTotalBytes = Math.max(1, Number(opts.maxTotalBytes) || MAX_DOWNLOAD_BYTES);
  const maxEntries = Math.max(1, Number(opts.maxEntries) || 100000);
  let totalBytes = 0; let files = 0;
  const stack = [root];
  while (stack.length) {
    const cur = stack.pop();
    let ents; try { ents = fs.readdirSync(cur, { withFileTypes: true }); } catch (_) { throw new Error('cannot read extracted directory: ' + path.relative(root, cur)); }
    for (const ent of ents) {
      const full = path.join(cur, ent.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      let lst; try { lst = fs.lstatSync(full); } catch (_) { throw new Error('cannot inspect extracted entry: ' + rel); }
      if (lst.isSymbolicLink()) throw new Error('archive contains a symlink: ' + rel);
      if (lst.isDirectory()) { stack.push(full); continue; }
      if (!lst.isFile()) throw new Error('archive contains a non-regular entry: ' + rel);
      if (lst.nlink > 1) throw new Error('archive contains a hardlinked entry: ' + rel);
      const real = fs.realpathSync(full);
      if (real !== realRoot && !real.startsWith(realRoot + path.sep)) throw new Error('extracted entry escapes destination: ' + rel);
      totalBytes += lst.size; files += 1;
      if (totalBytes > maxTotalBytes) throw new Error('extracted archive exceeds maximum size (' + maxTotalBytes + ' bytes)');
      if (files > maxEntries) throw new Error('extracted archive has too many entries (max ' + maxEntries + ')');
    }
  }
  return { files, totalBytes };
}

async function extractTar(archivePath, destDir, opts = {}) {
  const runner = typeof opts.runner === 'function' ? opts.runner : null;
  if (!runner) throw new Error('tar extraction requires a command runner');
  fs.mkdirSync(destDir, { recursive: true });
  const listRes = await Promise.resolve().then(() => runner('tar', ['-tf', archivePath], { timeoutMs: opts.timeoutMs }))
    .catch((e) => ({ ok: false, error: e && e.message ? e.message : String(e) }));
  if (!listRes || !listRes.ok) {
    const detail = listRes ? (listRes.error || listRes.stderr || ('exit ' + listRes.status)) : 'unknown error';
    throw new Error('tar listing failed: ' + String(detail).slice(0, 300));
  }
  const listing = String(listRes.stdout == null ? '' : listRes.stdout);
  if (listing.length > 8 * 1024 * 1024) throw new Error('tar archive listing is too large');
  const names = listing.replace(/\r/g, '').split('\n').filter(Boolean);
  if (!names.length) throw new Error('tar archive is empty or unreadable');
  if (names.length > 100000) throw new Error('tar archive has too many entries (max 100000)');
  for (const name of names) {
    const why = tarEntryError(name);
    if (why) throw new Error('unsafe tar entry (' + why + '): ' + name.slice(0, 120));
  }
  // Reject link entries BEFORE extraction: a symlink member followed by a
  // through-symlink file must never reach the extractor, relying only on the
  // system tar's own through-symlink refusal (bsdtar/GNU differ by version).
  // The verbose listing marks symlinks with a leading 'l' (and ' -> target')
  // and hardlinks with a leading 'h' (and ' link to target').
  const verboseRes = await Promise.resolve().then(() => runner('tar', ['-tvf', archivePath], { timeoutMs: opts.timeoutMs }))
    .catch((e) => ({ ok: false, error: e && e.message ? e.message : String(e) }));
  if (!verboseRes || !verboseRes.ok) {
    const detail = verboseRes ? (verboseRes.error || verboseRes.stderr || ('exit ' + verboseRes.status)) : 'unknown error';
    throw new Error('tar listing failed: ' + String(detail).slice(0, 300));
  }
  for (const line of String(verboseRes.stdout == null ? '' : verboseRes.stdout).replace(/\r/g, '').split('\n').filter(Boolean)) {
    if (/^[lh]/.test(line) || line.includes(' -> ') || line.includes(' link to ')) {
      throw new Error('unsafe tar entry (link entries are not allowed): ' + line.slice(0, 120));
    }
  }
  const res = await Promise.resolve().then(() => runner('tar', ['-xf', archivePath, '-C', destDir, '--no-same-owner', '--no-same-permissions'], { timeoutMs: opts.timeoutMs }))
    .catch((e) => ({ ok: false, error: e && e.message ? e.message : String(e) }));
  if (!res || !res.ok) {
    const detail = res ? (res.error || res.stderr || ('exit ' + res.status)) : 'unknown error';
    throw new Error('tar extraction failed (system tar required for .tar.gz/.tar.xz): ' + String(detail).slice(0, 300));
  }
  validateExtractedTree(destDir, { maxTotalBytes: opts.maxTotalBytes, maxEntries: opts.maxEntries });
  return true;
}

function sha256FileSync(file) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function expectedSha256For(spec, platform, arch) {
  if (!spec || !spec.sha256) return null;
  if (typeof spec.sha256 === 'string') return spec.sha256.trim().toLowerCase() || null;
  const key = platformKey(platform, arch);
  const v = spec.sha256[key];
  return v ? String(v).trim().toLowerCase() : null;
}

function candidateBinaryNames(binBase, platform) {
  const base = String(binBase || '').trim();
  if (!base) return [];
  const names = platform === 'win32'
    ? [base + '.cmd', base + '.bat', base + '.exe', base + '.ps1', base]
    : [base, base + '.sh', base + '.exe', base + '.cmd', base + '.bat'];
  return [...new Set(names.map((n) => (platform === 'win32' ? n.toLowerCase() : n)))];
}

function findBinaryInTree(rootDir, binBase, platform) {
  const plat = platform || process.platform;
  const wanted = candidateBinaryNames(binBase, plat);
  if (!wanted.length) return null;
  const direct = path.join(rootDir, String(binBase || ''));
  if (plat !== 'win32' && fs.existsSync(direct) && fs.statSync(direct).isFile()) return direct;
  const found = [];
  const maxDepth = 10;
  function walk(dir, depth) {
    if (depth > maxDepth) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const ent of ents) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(full, depth + 1); continue; }
      if (!ent.isFile()) continue;
      const name = plat === 'win32' ? ent.name.toLowerCase() : ent.name;
      const idx = wanted.indexOf(name);
      if (idx >= 0) {
        const rel = path.relative(rootDir, full).split(path.sep).join('/');
        found.push({ file: full, priority: idx, depth: depth + 1, len: rel.length, rel });
      }
    }
  }
  walk(rootDir, 0);
  if (!found.length) return null;
  found.sort((a, b) => (a.priority - b.priority) || (a.depth - b.depth) || (a.len - b.len) || a.rel.localeCompare(b.rel));
  return found[0].file;
}

function archiveKind(assetName) {
  const lower = String(assetName || '').toLowerCase();
  if (lower.endsWith('.zip')) return 'zip';
  if (/\.(tar\.gz|tgz|tar\.xz|txz|tar)$/.test(lower)) return 'tar';
  return 'file';
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) { fs.copyFileSync(s, d); try { const mode = fs.statSync(s).mode; if (!IS_WIN) fs.chmodSync(d, mode); } catch (_) { /* ignore */ } }
  }
}

/**
 * Download + extract a release asset into $root/release/<id> and create a
 * launcher wrapper named `commandName` in $root/bin.
 */
async function installReleasePackage(opts = {}) {
  const id = String(opts.id || '').trim();
  const spec = opts.spec || {};
  const url = String(opts.url || '').trim();
  const rawRoot = String(opts.root == null ? '' : opts.root).trim();
  const root = rawRoot ? path.resolve(rawRoot) : '';
  const commandName = String(opts.commandName || spec.bin || id).trim();
  const platform = opts.platform || process.platform;
  if (!id || !url || !root) throw new Error('installReleasePackage requires id, url and root');
  // Single path segments only: prevents traversal outside the release root
  // when called directly (dashboard/CLI paths already validate ids).
  if (!isSafeSegment(id)) throw new Error('invalid release id: ' + id);
  if (!isSafeSegment(commandName)) throw new Error('invalid release commandName: ' + commandName);
  const releaseRoot = path.join(root, 'release');
  const installDir = path.join(releaseRoot, id);
  fs.mkdirSync(releaseRoot, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(releaseRoot, '.tmp-' + id + '-'));
  try {
    let assetName = id + '.bin';
    try { assetName = path.basename(new URL(url).pathname) || assetName; } catch (_) { /* ignore */ }
    assetName = assetName.replace(/[^A-Za-z0-9._+-]/g, '_');
    const downloadPath = path.join(tmpDir, assetName);
    await downloadTo(url, downloadPath, { timeoutMs: opts.timeoutMs, downloader: opts.downloader, allowHttp: opts.allowHttp });
    const expectedHash = opts.sha256 ? String(opts.sha256).trim().toLowerCase() : expectedSha256For(spec, platform, opts.arch || process.arch);
    if (expectedHash) {
      let actual;
      try { actual = sha256FileSync(downloadPath); } catch (e) { throw new Error('cannot hash downloaded release asset: ' + e.message); }
      if (actual !== expectedHash) throw new Error('SHA-256 mismatch for release asset ' + assetName + ' (expected ' + expectedHash + ', got ' + actual + ')');
    }
    const kind = archiveKind(assetName);
    const extractDir = path.join(tmpDir, 'extract');
    fs.mkdirSync(extractDir, { recursive: true });
    let binaryBefore = null;
    if (kind === 'zip') {
      extractZip(downloadPath, extractDir, { maxTotalBytes: opts.maxExtractBytes, maxEntryBytes: opts.maxEntryBytes });
      validateExtractedTree(extractDir, { maxTotalBytes: opts.maxExtractBytes });
      binaryBefore = findBinaryInTree(extractDir, spec.bin, platform);
    } else if (kind === 'tar') {
      await extractTar(downloadPath, extractDir, { runner: opts.runner, timeoutMs: opts.timeoutMs, maxTotalBytes: opts.maxExtractBytes });
      binaryBefore = findBinaryInTree(extractDir, spec.bin, platform);
    } else {
      binaryBefore = path.join(extractDir, assetName);
      fs.copyFileSync(downloadPath, binaryBefore);
    }
    if (!binaryBefore || !fs.existsSync(binaryBefore)) {
      const want = spec.bin || id;
      const hint = opts.hint ? ' — ' + opts.hint : '';
      throw new Error('release archive did not contain the expected `' + want + '` binary' + hint);
    }
    const extractRoot = path.resolve(extractDir);
    const resolvedBinary = path.resolve(binaryBefore);
    if (resolvedBinary !== extractRoot && !resolvedBinary.startsWith(extractRoot + path.sep)) {
      throw new Error('release archive binary resolves outside the extracted archive: ' + path.basename(resolvedBinary));
    }
    const binLst = fs.lstatSync(resolvedBinary);
    if (binLst.isSymbolicLink() || !binLst.isFile() || binLst.nlink > 1) {
      throw new Error('release archive binary must be a regular file inside the extracted archive: ' + path.basename(resolvedBinary));
    }
    binaryBefore = resolvedBinary;
    const relBin = path.relative(extractRoot, resolvedBinary);
    if (platform !== 'win32') { try { fs.chmodSync(binaryBefore, 0o755); } catch (_) { /* ignore */ } }
    try { fs.rmSync(installDir, { recursive: true, force: true }); } catch (e) { throw new Error('cannot replace existing install dir ' + installDir + ': ' + e.message); }
    fs.mkdirSync(releaseRoot, { recursive: true });
    try { fs.renameSync(extractDir, installDir); }
    catch (_) { copyDirRecursive(extractDir, installDir); }
    const finalBinary = path.join(installDir, relBin);
    if (!fs.existsSync(finalBinary)) throw new Error('installed binary missing after extraction: ' + finalBinary);
    if (platform !== 'win32') { try { fs.chmodSync(finalBinary, 0o755); } catch (_) { /* ignore */ } }
    const wrapper = writeWrapper(root, commandName, finalBinary, platform);
    return { binary: finalBinary, wrapper, asset: assetName, url, version: spec.version || null, installDir };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  }
}

module.exports = {
  RELEASE_SPECS,
  releaseUrlFor,
  platformKey,
  downloadHttp,
  downloadTo,
  extractZip,
  extractTar,
  validateExtractedTree,
  validateDownloadUrl,
  crc32,
  tarEntryError,
  sha256FileSync,
  expectedSha256For,
  findBinaryInTree,
  writeWrapper,
  archiveKind,
  installReleasePackage,
  MAX_DOWNLOAD_BYTES,
};
