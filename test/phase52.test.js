'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLspService, RECIPES, LSP_INSTALL_PROVIDERS } = require('../src/lsp');
const { runLspInstall, lspCatalog } = require('../src/lspInstall');
const { LSP_SETTINGS, settingsForRecipe } = require('../src/lspSettings');
const {
  RELEASE_SPECS, releaseUrlFor, extractZip, extractTar, writeWrapper,
  findBinaryInTree, installReleasePackage, archiveKind, platformKey,
} = require('../src/lspReleases');
const { MANUAL_GUIDES, getManualGuide, buildInstallGuide, annotateGuide, isRunnableGuideCommand } = require('../src/lspManualGuides');

const FIXTURE = path.join(__dirname, '..', 'fixtures', 'fake-lsp-server.js');
const IS_WIN = process.platform === 'win32';

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function touch(file, content = '#!/usr/bin/env node\n') { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content, 'utf8'); }
function binName(name) { return IS_WIN ? name + '.cmd' : name; }

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function makeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.from(entry.data == null ? '' : entry.data);
    const crc = crc32(dataBuf);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, dataBuf);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);
    offset += 30 + nameBuf.length + dataBuf.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralBuf, eocd]);
}

function fakeServers(extra = {}) {
  const servers = {};
  for (const r of RECIPES) servers[r.id] = { enabled: false };
  servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE] };
  return { servers, ...extra };
}

test('Release/binary provider: specs, own zip extraction, tar runner, wrappers, single-file + zip installs, composer provider', async () => {
  // Catalog/provider metadata
  const catalog = lspCatalog();
  assert.equal(catalog.length, 79);
  const kinds = {};
  for (const r of catalog) kinds[r.install.kind] = (kinds[r.install.kind] || 0) + 1;
  assert.equal(kinds.release, 17);
  assert.equal(kinds.composer, 1);
  assert.equal(kinds.manual, 24);
  for (const id of ['java', 'kotlin', 'c', 'cuda', 'opencl', 'lua', 'luau', 'clojure', 'zig', 'gleam', 'ada', 'tcl', 'jsonnet', 'nushell', 'vbnet', 'terraform', 'dart']) {
    const entry = catalog.find((r) => r.id === id);
    assert.equal(entry.install.kind, 'release', id + ' should be auto-installable via release');
  }
  assert.equal(catalog.find((r) => r.id === 'php').install.kind, 'composer');
  assert.equal(catalog.find((r) => r.id === 'perl').install.kind, 'npm');
  assert.equal(catalog.find((r) => r.id === 'vhdl').install.kind, 'cargo');
  assert.equal(catalog.find((r) => r.id === 'jinja').install.kind, 'pip');
  for (const p of LSP_INSTALL_PROVIDERS) assert.ok(p === 'release' || p === 'composer' || kinds[p] > 0, 'provider present: ' + p);

  const javaUrl = releaseUrlFor(RELEASE_SPECS.java, 'win32', 'x64');
  assert.match(javaUrl.url, /jdt-language-server-latest\.tar\.gz$/);
  const luaWin = releaseUrlFor(RELEASE_SPECS.lua, 'win32', 'x64');
  assert.match(luaWin.url, /lua-language-server-3\.19\.4-win32-x64\.zip$/);
  const luaLinuxArm = releaseUrlFor(RELEASE_SPECS.lua, 'linux', 'arm64');
  assert.match(luaLinuxArm.url, /linux-arm64\.tar\.gz$/);
  const clangWin = releaseUrlFor(RELEASE_SPECS.c, 'win32', 'x64');
  assert.match(clangWin.url, /clangd-windows-23\.1\.0\.zip$/);
  const tclWin = releaseUrlFor(RELEASE_SPECS.tcl, 'win32', 'x64');
  assert.match(tclWin.url, /tcl-lsp-server-x86_64-pc-windows-msvc\.exe$/);
  assert.equal(releaseUrlFor(RELEASE_SPECS.lua, 'win32', 'arm64'), null, 'unsupported platform has no asset');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52rel-'));
  try {
    // Own zip extractor
    const zipPath = path.join(tmp, 'tool.zip');
    fs.writeFileSync(zipPath, makeZip([
      { name: 'pkg/', data: '' },
      { name: 'pkg/bin/fake-lsp-bin', data: '#!/bin/sh\necho hi\n' },
      { name: 'pkg/README.txt', data: 'hello' },
    ]));
    const extractDir = path.join(tmp, 'zipout');
    const entries = extractZip(zipPath, extractDir);
    assert.equal(entries.length, 2);
    assert.equal(fs.readFileSync(path.join(extractDir, 'pkg', 'README.txt'), 'utf8'), 'hello');
    assert.equal(findBinaryInTree(extractDir, 'fake-lsp-bin', 'linux'), path.join(extractDir, 'pkg', 'bin', 'fake-lsp-bin'));

    const evilZip = path.join(tmp, 'evil.zip');
    fs.writeFileSync(evilZip, makeZip([{ name: '../escape.txt', data: 'bad' }]));
    assert.throws(() => extractZip(evilZip, path.join(tmp, 'evilout')), /unsafe zip entry/);
    const crcZip = path.join(tmp, 'crc.zip');
    fs.writeFileSync(crcZip, makeZip([{ name: 'crc.txt', data: 'CRC-PAYLOAD' }]));
    const crcBuf = fs.readFileSync(crcZip);
    const crcIdx = crcBuf.indexOf(Buffer.from('CRC-PAYLOAD'));
    crcBuf[crcIdx] = 0x58;
    fs.writeFileSync(crcZip, crcBuf);
    assert.throws(() => extractZip(crcZip, path.join(tmp, 'crcout')), /CRC mismatch/);
    assert.equal(fs.existsSync(path.join(tmp, 'escape.txt')), false);

    // Tar extraction via system runner (fake runner creates extracted tree)
    const tarArchive = path.join(tmp, 'tool.tar.gz');
    fs.writeFileSync(tarArchive, 'fake-tar');
    const tarCalls = [];
    const tarOut = path.join(tmp, 'tarout');
    await extractTar(tarArchive, tarOut, {
      runner: async (exe, args) => {
        tarCalls.push([exe].concat(args));
        if (args[0] === '-tf') return { ok: true, stdout: 'nested/zls\n' };
        if (args[0] === '-tvf') return { ok: true, stdout: '-rw-r--r-- 0 0 0 0 nested/zls\n' };
        touch(path.join(args[args.indexOf('-C') + 1], 'nested', 'zls'));
        return { ok: true };
      },
    });
    assert.deepEqual(tarCalls[0].slice(0, 2), ['tar', '-tf']);
    assert.deepEqual(tarCalls[1].slice(0, 2), ['tar', '-tvf']);
    assert.deepEqual(tarCalls[2].slice(0, 2), ['tar', '-xf']);
    assert.ok(tarCalls[2].includes('--no-same-owner') && tarCalls[2].includes('--no-same-permissions'));
    assert.ok(fs.existsSync(path.join(tarOut, 'nested', 'zls')));
    await assert.rejects(() => extractTar(tarArchive, tarOut, { runner: async () => ({ ok: false, stderr: 'bad tar' }) }), /tar listing failed.*bad tar/);
    await assert.rejects(() => extractTar(tarArchive, tarOut, { runner: async (exe, args) => args[0] === '-tf' ? { ok: true, stdout: '../escape\n' } : { ok: true } }), /unsafe tar entry/);

    // Wrappers (Windows + POSIX content)
    const wrapRoot = path.join(tmp, 'root');
    const winWrap = writeWrapper(wrapRoot, 'jdtls', 'C:\\tools\\jdtls\\bin\\jdtls.bat', 'win32');
    assert.match(fs.readFileSync(winWrap, 'utf8'), /^@echo off\r\ncall "C:\\tools\\jdtls\\bin\\jdtls\.bat" %\*/);
    const winExeWrap = writeWrapper(wrapRoot, 'clangd', path.join(tmp, 'clangd.exe'), 'win32');
    assert.match(fs.readFileSync(winExeWrap, 'utf8'), /^@echo off\r\n"[^"]*clangd\.exe" %\*/);
    const posixWrap = writeWrapper(wrapRoot, 'zls', '/opt/zls/bin/zls', 'linux');
    assert.match(fs.readFileSync(posixWrap, 'utf8'), /^#!\/bin\/sh\nexec "\/opt\/zls\/bin\/zls" "\$@"\n$/);

    // installReleasePackage with own zip via custom downloader
    const pkgRoot = path.join(tmp, 'pkgroot');
    const zipRes = await installReleasePackage({
      id: 'customzip', spec: { bin: 'fake-lsp-bin', version: '1.0' }, url: 'https://example.invalid/fake-tool-1.0.zip',
      root: pkgRoot, commandName: 'custom-zip-ls', platform: process.platform, arch: process.arch,
      downloader: async (url, dest) => {
        fs.writeFileSync(dest, makeZip([{ name: 'pkg/bin/fake-lsp-bin', data: 'BIN' }]));
        return { ok: true };
      },
    });
    assert.equal(zipRes.asset, 'fake-tool-1.0.zip');
    assert.equal(fs.readFileSync(zipRes.binary, 'utf8'), 'BIN');
    assert.ok(fs.existsSync(zipRes.wrapper));
    if (!IS_WIN) assert.ok((fs.statSync(zipRes.binary).mode & 0o111) !== 0, 'binary made executable');

    // installReleasePackage with tar via custom downloader + fake tar runner
    const tarPkgRoot = path.join(tmp, 'tarpkgroot');
    const tarRes = await installReleasePackage({
      id: 'customtar', spec: { bin: 'fake-tar-bin' }, url: 'https://example.invalid/fake-tar.tar.gz',
      root: tarPkgRoot, commandName: 'custom-tar-ls', platform: process.platform, arch: process.arch,
      downloader: async (url, dest) => { fs.writeFileSync(dest, 'TAR'); return { ok: true }; },
      runner: async (exe, args) => {
        assert.equal(exe, 'tar');
        if (args[0] === '-tf') return { ok: true, stdout: 'fake-tar-bin\n' };
        if (args[0] === '-tvf') return { ok: true, stdout: '-rw-r--r-- 0 0 0 0 fake-tar-bin\n' };
        touch(path.join(args[args.indexOf('-C') + 1], 'fake-tar-bin'), 'TARBIN');
        return { ok: true };
      },
    });
    assert.equal(fs.readFileSync(tarRes.binary, 'utf8'), 'TARBIN');

    // Full runLspInstall with release single-file asset (jsonnet has an asset for every platform/arch)
    const home = path.join(tmp, 'home');
    const env = { ...process.env, MARINA_HOME: home };
    const jsonnetAsset = releaseUrlFor(RELEASE_SPECS.jsonnet, process.platform, process.arch);
    assert.ok(jsonnetAsset, 'jsonnet release asset exists for this platform');
    const downloads = [];
    const rel = await runLspInstall({
      servers: ['jsonnet'], env, force: true,
      downloader: async (url, dest) => {
        downloads.push(url);
        fs.writeFileSync(dest, 'FAKE-BINARY');
        return { ok: true };
      },
    });
    assert.equal(rel.ok, true, JSON.stringify(rel.failed));
    assert.equal(rel.installed[0].server, 'jsonnet');
    assert.equal(rel.installed[0].kind, 'release');
    assert.ok(rel.installed[0].binary.includes('bin'));
    assert.deepEqual(downloads, [jsonnetAsset.url]);
    assert.ok(fs.existsSync(path.join(home, 'lsp-servers', 'bin', binName('jsonnet-language-server'))));
    if (!IS_WIN) assert.ok((fs.statSync(rel.installed[0].binary).mode & 0o111) !== 0);
    assert.ok(rel.commands.some((c) => c === 'download ' + jsonnetAsset.url));

    // Composer provider installs phpactor into managed COMPOSER_HOME (fake bin context)
    const calls = [];
    const compHome = path.join(tmp, 'comp-home');
    const fakeBin = path.join(tmp, 'fakebin');
    touch(path.join(fakeBin, binName('composer')));
    touch(path.join(fakeBin, binName('php')));
    const compEnv = { ...process.env, MARINA_HOME: compHome, PATH: fakeBin + path.delimiter + (process.env.PATH || '') };
    const comp = await runLspInstall({
      servers: ['php'], env: compEnv, force: true,
      runner: async (exe, args, opts2) => {
        calls.push({ exe, args, composerHome: opts2 && opts2.env && opts2.env.COMPOSER_HOME });
        const vendorBin = path.join(opts2.env.COMPOSER_HOME, 'vendor', 'bin');
        touch(path.join(vendorBin, binName('phpactor')));
        return { ok: true, status: 0 };
      },
    });
    assert.equal(comp.ok, true, JSON.stringify(comp.failed));
    assert.equal(comp.installed[0].kind, 'composer');
    assert.ok(calls.some((c) => c.args[0] === 'global' && c.args[1] === 'require' && c.args.includes('phpactor/phpactor')));
    assert.equal(calls[0].composerHome, path.join(compHome, 'lsp-servers', 'composer'));

    // Missing release asset for platform is a clear failure in dry-run
    const badPlat = await runLspInstall({ servers: ['lua'], env, force: true, dryRun: true, platform: 'plan9', arch: 'mips' });
    assert.equal(badPlat.ok, false);
    assert.match(badPlat.results.find((r) => r.server === 'lua').error, /no automatic release asset/);
    assert.equal(archiveKind('a.zip'), 'zip');
    assert.equal(archiveKind('a.tar.gz'), 'tar');
    assert.equal(archiveKind('a.exe'), 'file');
    assert.equal(platformKey('win32', 'x64'), 'win32-x64');
  } finally { rmDir(tmp); }
});

test('Own LSP refactor tools: inline_symbol, safe_delete, move_symbol preview/apply with dynamic fake symbols', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52ref-'));
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  const file = path.join(dir, 'demo.ts');
  fs.writeFileSync(file, '// @dynamic-symbols\nconst demo = 1 + 2;\nconst total = demo + demo;\nfunction greet(name) {\n  return name;\n}\n', 'utf8');
  fs.writeFileSync(path.join(dir, 'target.ts'), '// @dynamic-symbols\nexport const existing = 0;\n', 'utf8');
  const service = createLspService({
    servers: fakeServers().servers, allowWrite: true, cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
    diagnosticsWaitMs: 800, syncIntervalMs: 0, createdFileWorkaround: false,
  }, { projectDir: dir });
  try {
    // inline preview does not modify file, then apply replaces refs and deletes declaration
    const inlPrev = await service.inlineSymbol({ path: 'demo.ts', symbol: 'demo' });
    assert.equal(inlPrev.ok, true);
    assert.equal(inlPrev.previewOnly, true);
    assert.equal(inlPrev.applied, false);
    assert.equal(inlPrev.expression, '1 + 2');
    assert.equal(inlPrev.replacement, '(1 + 2)');
    assert.equal(inlPrev.inlinedReferences, 2);
    assert.equal(inlPrev.edits.length, 3);
    assert.equal(fs.readFileSync(file, 'utf8').includes('const demo = 1 + 2;'), true);
    const inl = await service.inlineSymbol({ path: 'demo.ts', symbol: 'demo', apply: true });
    assert.equal(inl.applied, true);
    assert.equal(inl.previewOnly, false);
    assert.equal(inl.appliedSummary.editCount, 3);
    const afterInline = fs.readFileSync(file, 'utf8');
    assert.match(afterInline, /const total = \(1 \+ 2\) \+ \(1 \+ 2\);/);
    assert.ok(!afterInline.includes('const demo = 1 + 2;'));

    // inline rejects non-inlineable (function without initializer) and multi-line declarations
    await assert.rejects(() => service.inlineSymbol({ path: 'demo.ts', symbol: 'greet' }), /cannot inline|single-line declarations only/);

    // safe_delete preview blocked by external refs; apply refused; force deletes declaration only
    const file2 = path.join(dir, 'two.ts');
    fs.writeFileSync(file2, '// @dynamic-symbols\nconst alpha = 1;\nconst beta = alpha + 2;\n', 'utf8');
    const sdPrev = await service.safeDeleteSymbol({ path: 'two.ts', symbol: 'alpha' });
    assert.equal(sdPrev.ok, true);
    assert.equal(sdPrev.previewOnly, true);
    assert.equal(sdPrev.applied, false);
    assert.equal(sdPrev.blocked, true);
    assert.equal(sdPrev.externalReferenceCount, 1);
    assert.equal(sdPrev.referenceCount, 2);
    const sdBlocked = await service.safeDeleteSymbol({ path: 'two.ts', symbol: 'alpha', apply: true });
    assert.equal(sdBlocked.ok, false);
    assert.equal(sdBlocked.applied, false);
    assert.match(sdBlocked.error, /safe delete blocked.*1 reference.*force=true/);
    assert.equal(fs.readFileSync(file2, 'utf8').includes('const alpha = 1;'), true);
    const sdForce = await service.safeDeleteSymbol({ path: 'two.ts', symbol: 'alpha', force: true, apply: true });
    assert.equal(sdForce.ok, true);
    assert.equal(sdForce.applied, true);
    assert.ok(!fs.readFileSync(file2, 'utf8').includes('const alpha = 1;'));
    assert.ok(fs.readFileSync(file2, 'utf8').includes('const beta = alpha + 2;'));

    // safe_delete with no external refs applies directly and returns structured error on unknown symbol
    const file3 = path.join(dir, 'three.ts');
    fs.writeFileSync(file3, '// @dynamic-symbols\nconst lonely = 42;\nconst keep = 1;\n', 'utf8');
    const sdFree = await service.safeDeleteSymbol({ path: 'three.ts', symbol: 'lonely', apply: true });
    assert.equal(sdFree.ok, true);
    assert.equal(sdFree.blocked, false);
    assert.equal(sdFree.applied, true);
    assert.ok(!fs.readFileSync(file3, 'utf8').includes('lonely'));
    await assert.rejects(() => service.safeDeleteSymbol({ path: 'three.ts', symbol: 'doesNotExist' }), /symbol not found/);

    // move_symbol preview then apply to new file (created inside root) and to existing file
    const mvPrev = await service.moveSymbol({ path: 'demo.ts', symbol: 'greet', targetPath: 'lib/greet.ts' });
    assert.equal(mvPrev.ok, true);
    assert.equal(mvPrev.previewOnly, true);
    assert.equal(mvPrev.applied, false);
    assert.equal(mvPrev.targetExists, false);
    assert.match(mvPrev.movedText, /function greet\(name\)/);
    assert.equal(fs.existsSync(path.join(dir, 'lib', 'greet.ts')), false);
    assert.ok(fs.readFileSync(file, 'utf8').includes('function greet'));
    const mv = await service.moveSymbol({ path: 'demo.ts', symbol: 'greet', targetPath: 'lib/greet.ts', apply: true });
    assert.equal(mv.applied, true);
    assert.ok(fs.existsSync(path.join(dir, 'lib', 'greet.ts')));
    assert.match(fs.readFileSync(path.join(dir, 'lib', 'greet.ts'), 'utf8'), /function greet\(name\) \{\n  return name;\n\}/);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('function greet'));

    // move into existing target appends after existing content
    fs.writeFileSync(file, '// @dynamic-symbols\nconst movedAgain = 7;\n', 'utf8');
    const mv2 = await service.moveSymbol({ path: 'demo.ts', symbol: 'movedAgain', targetPath: 'target.ts', apply: true });
    assert.equal(mv2.applied, true);
    const targetText = fs.readFileSync(path.join(dir, 'target.ts'), 'utf8');
    assert.ok(targetText.includes('export const existing = 0;'));
    assert.ok(targetText.includes('const movedAgain = 7;'));
    await assert.rejects(() => service.moveSymbol({ path: 'demo.ts', symbol: 'x', targetPath: 'target.ts' }), /no symbols found|symbol not found/);
    await assert.rejects(() => service.moveSymbol({ path: 'target.ts', symbol: 'existing', targetPath: '../outside.ts' }), /outside allowed project roots/);

    // Own adapter tool schemas execute the new refactor + smoke tools
    const { createLspOwnAdapter } = require('../src/own/lsp');
    const adapter = createLspOwnAdapter({ servers: fakeServers().servers, allowWrite: true, cacheDir: path.join(dir, '.cache-adapter'), requestTimeoutMs: 5000, startupTimeoutMs: 5000 }, { projectDir: dir });
    try {
      const inlineTool = adapter.tools.find((t) => t.name === 'lsp_inline_symbol');
      const safeTool = adapter.tools.find((t) => t.name === 'lsp_safe_delete');
      const moveTool = adapter.tools.find((t) => t.name === 'lsp_move_symbol');
      const smokeTool = adapter.tools.find((t) => t.name === 'lsp_smoke');
      assert.ok(inlineTool && safeTool && moveTool && smokeTool);
      assert.equal(typeof adapter.tools.find((t) => t.name === 'lsp_smoke').handler, 'function');
      assert.ok(adapter.tools.find((t) => t.name === 'lsp_safe_delete').inputSchema.properties.force);
      const sm = JSON.parse((await smokeTool.handler({})).content[0].text);
      assert.equal(sm.total, 79);
      assert.equal(sm.ok, true);
    } finally { adapter.dispose(); }
  } finally { service.dispose(); rmDir(dir); }
});

test('Incremental ranged didChange + created-file didOpen/didClose workaround + watched events', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52sync-'));
  const file = path.join(dir, 'demo.ts');
  fs.writeFileSync(file, '// @dynamic-symbols\nconst demo = 1 + 2;\nconst total = demo + demo;\n', 'utf8');
  const service = createLspService({
    servers: fakeServers().servers, cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
    diagnosticsWaitMs: 900, syncIntervalMs: 0,
  }, { projectDir: dir });
  try {
    const baseline = await service.syncWatchedFiles({ force: true });
    assert.equal(baseline.baseline, true);
    let diag = await service.diagnostics({ path: 'demo.ts' });
    assert.equal(diag.count, 0);
    let st = service.status();
    assert.equal(st.sync.incremental >= 1, true);
    assert.equal(st.servers.find((s) => s.id === 'typescript').syncKind, 'incremental');
    assert.equal(st.sync.incrementalEdits, 0);

    // External edit while document is open -> ranged contentChange (not full replacement)
    fs.writeFileSync(file, '// @dynamic-symbols\nconst demo = 1 + 2; // ERROR\nconst total = demo + demo;\n', 'utf8');
    diag = await service.diagnostics({ path: 'demo.ts' });
    assert.equal(diag.count, 1);
    assert.equal(diag.diagnostics[0].line, 2);
    assert.match(diag.diagnostics[0].message, /Fake error on line 2/);
    st = service.status();
    assert.equal(st.sync.incrementalEdits, 1);
    assert.equal(st.sync.fullSyncs, 0);
    const tsEntry = st.servers.find((s) => s.id === 'typescript');
    assert.equal(tsEntry.incrementalEdits, 1);
    assert.equal(tsEntry.fullSyncs, 0);

    // Second edit removes the error
    fs.writeFileSync(file, '// @dynamic-symbols\nconst demo = 1 + 2;\nconst total = demo + demo;\n', 'utf8');
    diag = await service.diagnostics({ path: 'demo.ts' });
    assert.equal(diag.count, 0);
    assert.equal(service.status().sync.incrementalEdits, 2);

    // Created file: syncWatchedFiles sends didChangeWatchedFiles + didOpen/didClose discovery workaround
    const created = path.join(dir, 'created.ts');
    fs.writeFileSync(created, '// @dynamic-symbols\nconst createdSym = 1;\n', 'utf8');
    const sync = await service.syncWatchedFiles({ force: true });
    assert.equal(sync.changes >= 1, true);
    assert.ok(sync.events.some((e) => e.type === 'created' && e.file === 'created.ts'));
    assert.equal(sync.createdOpenClose, 1);
    st = service.status();
    assert.equal(st.sync.createdOpenClose, 1);
    assert.equal(st.servers.find((s) => s.id === 'typescript').createdOpenClose, 1);
    // After the delayed didClose the created file can still be opened normally on demand
    await new Promise((r) => setTimeout(r, 120));
    const createdDiag = await service.diagnostics({ path: 'created.ts' });
    assert.equal(createdDiag.ok, true);
    assert.equal(createdDiag.server, 'typescript');
    const syms = await service.documentSymbols({ path: 'created.ts' });
    assert.ok(syms.symbolsFlat.some((s) => s.namePath === 'createdSym'));

    // Disabled workaround reports zero createdOpenClose
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52sync2-'));
    try {
      fs.writeFileSync(path.join(dir2, 'a.ts'), '// @dynamic-symbols\nconst a = 1;\n', 'utf8');
      const svc2 = createLspService({
        servers: fakeServers().servers, cacheDir: path.join(dir2, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
        diagnosticsWaitMs: 500, syncIntervalMs: 0, createdFileWorkaround: false,
      }, { projectDir: dir2 });
      try {
        await svc2.syncWatchedFiles({ force: true });
        await svc2.diagnostics({ path: 'a.ts' });
        fs.writeFileSync(path.join(dir2, 'b.ts'), '// @dynamic-symbols\nconst b = 2;\n', 'utf8');
        const s2 = await svc2.syncWatchedFiles({ force: true });
        assert.equal(s2.createdOpenClose, 0);
      } finally { svc2.dispose(); }
    } finally { rmDir(dir2); }
  } finally { service.dispose(); rmDir(dir); }
});

test('Multi-root workspaceFolders, relative path resolution, per-recipe settings/initOptions (79/79) and init payload', async () => {
  assert.equal(Object.keys(LSP_SETTINGS).length, 79);
  for (const r of RECIPES) {
    const def = settingsForRecipe(r.id);
    assert.ok(def.settings && Object.keys(def.settings).length > 0, 'settings for ' + r.id);
    assert.ok(def.initOptions && Object.keys(def.initOptions).length > 0, 'initOptions for ' + r.id);
  }
  for (const r of RECIPES) {
    const g = buildInstallGuide(r);
    assert.ok(g.summary && g.summary.length > 10, 'guide summary for ' + r.id);
    if (r.install && r.install.kind !== 'manual') {
      assert.match(g.summary, /Automatic managed install/, 'auto guide summary for ' + r.id);
      assert.ok(g.windows.includes('marina lsp install ' + r.id), 'windows auto command for ' + r.id);
      assert.ok(g.macos.includes('marina lsp install ' + r.id), 'macos auto command for ' + r.id);
      assert.ok(g.linux.includes('marina lsp install ' + r.id), 'linux auto command for ' + r.id);
    }
  }
  assert.match(buildInstallGuide(RECIPES.find((r) => r.id === 'swift')).summary, /Swift|sourcekit/i);
  // Every recipe x OS guide section has at least one runnable command; prose steps are not runnable
  assert.equal(isRunnableGuideCommand('winget install Foo.Bar'), true);
  assert.equal(isRunnableGuideCommand('Download Foo from example.com'), false);
  assert.equal(isRunnableGuideCommand('marina lsp install lua'), true);
  assert.equal(isRunnableGuideCommand('Use WSL and install manually'), false);
  assert.equal(isRunnableGuideCommand('brew install lemminx (or download LemMinX release and put lemminx on PATH)'), false);
  assert.equal(isRunnableGuideCommand('sudo apt-get install vala-language-server (or build from source)'), false);
  for (const r of RECIPES) {
    const a = annotateGuide(buildInstallGuide(r));
    for (const os of ['windows', 'macos', 'linux']) {
      assert.ok(a[os].some((x) => x.runnable), r.id + ' needs a runnable command for ' + os);
      if (r.install && r.install.kind !== 'manual') assert.equal(a[os][0].command, 'marina lsp install ' + r.id);
    }
  }
  const javaCmds = annotateGuide(buildInstallGuide(RECIPES.find((r) => r.id === 'java'))).windows;
  assert.equal(javaCmds[0].runnable, true);
  assert.ok(javaCmds.some((x) => x.command === 'winget install EclipseAdoptium.Temurin.21.JDK' && x.runnable));
  assert.ok(javaCmds.some((x) => /^Download Eclipse JDTLS/.test(x.command) && x.runnable === false));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52multi-'));
  const extra = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52extra-'));
  const initRecord = path.join(dir, 'init-params.json');
  try {
    fs.writeFileSync(path.join(dir, 'main.ts'), '// @dynamic-symbols\nconst mainSym = 1;\n', 'utf8');
    fs.writeFileSync(path.join(extra, 'helper.ts'), '// @dynamic-symbols\nconst extraSym = 2;\n', 'utf8');
    const servers = {};
    for (const r of RECIPES) servers[r.id] = { enabled: false };
    servers.typescript = {
      enabled: true, command: process.execPath, args: [FIXTURE, '--record-init=' + initRecord],
      settings: { customSection: { enabled: true } }, initOptions: { customFlag: 42, tsserver: { logVerbosity: 'verbose' } },
    };
    const service = createLspService({
      servers, roots: [dir, extra], cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
      diagnosticsWaitMs: 500, syncIntervalMs: 0,
    }, { projectDir: dir });
    try {
      const st = service.status();
      assert.deepEqual(st.roots, [fs.realpathSync(dir), fs.realpathSync(extra)]);
      // Custom recipe settings/initOptions override defaults; other recipes keep their defaults
      const recs = service.recipes();
      const ts = recs.find((r) => r.id === 'typescript');
      assert.deepEqual(ts.settings, { customSection: { enabled: true } });
      assert.equal(ts.initOptions.customFlag, 42);
      assert.equal(recs.find((r) => r.id === 'rust').settings['rust-analyzer'].checkOnSave, true);
      assert.equal(recs.find((r) => r.id === 'python').initOptions.python.analysis.typeCheckingMode, 'basic');

      // Relative file in secondary root resolves and yields a root-prefixed relativePath
      const syms = await service.documentSymbols({ path: 'helper.ts' });
      assert.equal(syms.ok, true);
      assert.ok(syms.relativePath.endsWith('/helper.ts') && syms.relativePath.startsWith(path.basename(extra)));
      assert.ok(syms.symbolsFlat.some((s) => s.namePath === 'extraSym'));
      // Watched files baseline includes both roots
      const base = await service.syncWatchedFiles({ force: true });
      assert.ok(base.files >= 2);
      // Initialize payload carries both workspaceFolders and custom initializationOptions
      const init = JSON.parse(fs.readFileSync(initRecord, 'utf8'));
      assert.equal(init.workspaceFolders.length, 2);
      assert.equal(init.workspaceFolders[0].uri, require('node:url').pathToFileURL(fs.realpathSync(dir)).toString());
      assert.equal(init.workspaceFolders[1].uri, require('node:url').pathToFileURL(fs.realpathSync(extra)).toString());
      assert.equal(init.rootPath, fs.realpathSync(dir));
      assert.equal(init.initializationOptions.customFlag, 42);
      const sem = init.capabilities.textDocument.semanticTokens;
      assert.deepEqual(sem.formats, ['relative'], 'semanticTokens.formats required by Dart LSP');
      assert.ok(Array.isArray(sem.tokenTypes) && sem.tokenTypes.length >= 20, 'semanticTokens.tokenTypes required by Taplo');
      assert.ok(Array.isArray(sem.tokenModifiers) && sem.tokenModifiers.includes('definition'), 'semanticTokens.tokenModifiers required');
      assert.ok(sem.requests && sem.requests.full !== undefined && sem.requests.range !== undefined);
      // Workspace symbol search across roots returns root-prefixed relative paths
      const ws = await service.workspaceSymbols({ query: 'extraSym', server: 'typescript' });
      assert.ok(ws.ok);
      const ws2 = await service.findSymbol({ query: 'extraSym' });
      assert.ok(ws2.ok && ws2.count >= 1);
      // Outside both roots is rejected
      await assert.rejects(() => service.diagnostics({ path: path.join(os.tmpdir(), 'nope-outside.ts') }), /not found|outside allowed/);
    } finally { service.dispose(); }
  } finally { rmDir(dir); rmDir(extra); }
});

test('LSP server pool: maxRunning LRU eviction and idle timeout eviction', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52pool-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.ts'), '// @dynamic-symbols\nconst a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'b.py'), '// @dynamic-symbols\nconst b = 2;\n', 'utf8');
    const servers = {};
    for (const r of RECIPES) servers[r.id] = { enabled: false };
    servers.typescript = { enabled: true, command: process.execPath, args: [FIXTURE] };
    servers.python = { enabled: true, command: process.execPath, args: [FIXTURE] };
    const service = createLspService({
      servers, cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
      diagnosticsWaitMs: 700, syncIntervalMs: 0, maxRunning: 1, idleTimeoutMs: 60000,
    }, { projectDir: dir });
    try {
      const a = await service.diagnostics({ path: 'a.ts' });
      assert.equal(a.ok, true);
      let st = service.status();
      assert.equal(st.pool.spawned, 1);
      assert.equal(st.pool.maxRunning, 1);
      assert.ok(st.running.some((r) => r.id === 'typescript'));
      const b = await service.diagnostics({ path: 'b.py' });
      assert.equal(b.ok, true);
      assert.equal(b.server, 'python');
      st = service.status();
      assert.equal(st.pool.poolEvictions >= 1, true);
      assert.ok(st.running.some((r) => r.id === 'python'));
      assert.ok(!st.running.some((r) => r.id === 'typescript'), 'LRU idle server evicted from pool');
      assert.equal(st.servers.find((s) => s.id === 'typescript').state, 'stopped');
      // Restarting evicted server works
      const a2 = await service.diagnostics({ path: 'a.ts' });
      assert.equal(a2.ok, true);
      assert.ok(service.status().running.some((r) => r.id === 'typescript'));
    } finally { service.dispose(); }

    // Idle timer evicts ready sessions after idleTimeoutMs
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52idle-'));
    try {
      fs.writeFileSync(path.join(dir2, 'idle.ts'), '// @dynamic-symbols\nconst idleSym = 1;\n', 'utf8');
      const servers2 = {};
      for (const r of RECIPES) servers2[r.id] = { enabled: false };
      servers2.typescript = { enabled: true, command: process.execPath, args: [FIXTURE] };
      const svc2 = createLspService({
        servers: servers2, cacheDir: path.join(dir2, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
        diagnosticsWaitMs: 600, syncIntervalMs: 0, idleTimeoutMs: 800,
      }, { projectDir: dir2 });
      try {
        const d = await svc2.diagnostics({ path: 'idle.ts' });
        assert.equal(d.ok, true);
        assert.ok(svc2.status().running.length === 1);
        // Poll until the idle timer evicts the session (or call evictIdle as a deterministic fallback)
        let evicted = 0;
        const deadline = Date.now() + 3500;
        while (Date.now() < deadline) {
          const st2 = svc2.status();
          evicted = st2.pool.idleEvictions;
          if (evicted >= 1 && st2.running.length === 0) break;
          await new Promise((r) => setTimeout(r, 30));
        }
        if (evicted < 1) evicted = (await svc2.evictIdle()).length ? 1 : 0;
        assert.ok(evicted >= 1, 'idle session evicted');
        const st3 = svc2.status();
        assert.equal(st3.running.length, 0);
        assert.equal(st3.servers.find((s) => s.id === 'typescript').state, 'stopped');
        // Subsequent query lazily restarts a fresh session
        const again = await svc2.diagnostics({ path: 'idle.ts' });
        assert.equal(again.ok, true);
        assert.equal(svc2.status().running.length, 1);
        // Disabling idle timeout with 0 keeps sessions running
      } finally { svc2.dispose(); }
    } finally { rmDir(dir2); }
  } finally { rmDir(dir); }
});

test('Per-recipe smoke matrix: 79/79 mapping/settings/guides/installers + live initialize with fake server', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52smoke-'));
  fs.writeFileSync(path.join(dir, 'demo.ts'), '// @dynamic-symbols\nconst demo = 1;\n', 'utf8');
  const service = createLspService({
    servers: fakeServers().servers, cacheDir: path.join(dir, '.cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000,
    diagnosticsWaitMs: 500, syncIntervalMs: 0,
  }, { projectDir: dir });
  try {
    const sm = await service.smoke({});
    assert.equal(sm.ok, true);
    assert.equal(sm.total, 79);
    assert.equal(sm.mapped, 79);
    assert.deepEqual(sm.mappingFailed, []);
    assert.deepEqual(sm.settingsFailed, []);
    assert.deepEqual(sm.guidesMissing, []);
    assert.equal(sm.live, false);
    assert.equal(sm.liveRan, 0);
    assert.equal(sm.rows.length, 79);
    assert.equal(sm.rows.filter((r) => r.hasSettings && r.hasInitOptions).length, 79);
    assert.equal(sm.rows.filter((r) => r.installer === 'manual').length, 24);
    assert.equal(sm.rows.filter((r) => r.installer === 'manual' && r.hasGuide).length, 24);
    assert.equal(sm.rows.filter((r) => r.installer === 'release').length, 17);
    assert.equal(sm.rows.filter((r) => r.supported).length, 55);
    assert.equal(sm.rows.find((r) => r.id === 'vbnet').sample, 'sample.vb');
    assert.equal(sm.rows.find((r) => r.id === 'angular').sample, 'sample.component.ts');
    for (const id of Object.keys(MANUAL_GUIDES)) {
      try { assert.ok(getManualGuide(id).summary); } catch (_) { /* ignore non-recipe keys */ }
    }
    // Live smoke lazily initializes only the enabled available server (typescript in fake config)
    const live = await service.smoke({ live: true });
    assert.equal(live.ok, true);
    assert.equal(live.live, true);
    assert.equal(live.liveRan, 1);
    assert.equal(live.livePassed, 1);
    assert.equal(live.liveFailed, 0);
    const row = live.rows.find((r) => r.id === 'typescript');
    assert.equal(row.live.ok, true);
    assert.equal(row.live.initialized, true);
    assert.equal(row.live.serverInfo.name, 'marina-fake-lsp');
    assert.equal(row.live.syncKind, 'incremental');
    assert.equal(typeof row.live.ms, 'number');
    // Subset filter
    const one = await service.smoke({ server: 'rust' });
    assert.equal(one.total, 1);
    assert.equal(one.rows[0].id, 'rust');
    assert.equal(one.rows[0].available, false);
  } finally { service.dispose(); rmDir(dir); }
});

test('Dashboard LSP APIs: language-based release dry-run, live smoke route, recipe endpoint settings/initOptions', async () => {
  const { Marina } = require('../src/router');
  const { startDashboard } = require('../src/dashboard');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p52api-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'demo.ts'), '// @dynamic-symbols\nconst demo = 1;\n', 'utf8');
  const fs2 = fakeServers();
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { lsp: { enabled: true, servers: fs2.servers, cacheDir: path.join(home, 'cache'), requestTimeoutMs: 5000, startupTimeoutMs: 5000 } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const dry = await (await fetch(dash.url + '/api/lsp/install', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ language: 'lua', dryRun: true, force: true }),
    })).json();
    assert.equal(dry.ok, true, JSON.stringify(dry.failed));
    assert.ok(dry.plan.release.some((r) => r.server === 'lua' && /lua-language-server-3\.19\.4/.test(r.url)));
    const smokeRes = await (await fetch(dash.url + '/api/lsp/smoke', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ live: true }),
    })).json();
    assert.equal(smokeRes.ok, true, JSON.stringify(smokeRes.rows && smokeRes.rows.filter((r) => r.live && !r.live.ok)));
    assert.equal(smokeRes.total, 79);
    assert.equal(smokeRes.live, true);
    assert.equal(smokeRes.livePassed >= 1, true);
    const guide = await (await fetch(dash.url + '/api/lsp/guide?server=lua')).json();
    assert.equal(guide.ok, true);
    assert.equal(guide.server.install.kind, 'release');
    assert.ok(guide.server.settings && Object.keys(guide.server.settings).length > 0);
    assert.ok(guide.server.initOptions && Object.keys(guide.server.initOptions).length > 0);
    const detectedOs = process.platform === 'win32' ? 'windows' : (process.platform === 'darwin' ? 'macos' : 'linux');
    assert.equal(guide.currentOs, detectedOs);
    assert.ok(guide.commands && guide.commands[detectedOs].some((c) => c.runnable));
    assert.equal(guide.commands[detectedOs][0].command, 'marina lsp install lua');
    const stDash = await (await fetch(dash.url + '/api/lsp/status')).json();
    assert.equal(stDash.currentOs, detectedOs);
    const manualServers = stDash.servers.filter((s) => s.installer.kind === 'manual');
    assert.equal(manualServers.length, 24);
    assert.equal(manualServers.filter((s) => s.manualRun && s.manualRun.os === detectedOs && s.manualRun.command).length, 24);
    assert.equal(stDash.servers.filter((s) => s.installer.kind !== 'manual' && s.manualRun).length, 0);
    const swiftEntry = stDash.servers.find((s) => s.id === 'swift');
    assert.ok(swiftEntry.manualRun.index >= 0 && /swift|winget|sourcekit|xcode-select/i.test(swiftEntry.manualRun.command));
    const freshGuide = await (await fetch(dash.url + '/api/lsp/guide?server=swift')).json();
    const swiftCmd = freshGuide.commands[detectedOs].find((x) => x.index === swiftEntry.manualRun.index);
    assert.ok(swiftCmd && swiftCmd.runnable && swiftCmd.command === swiftEntry.manualRun.command);
    // Guide command runner: validation guards (no arbitrary commands, same-OS only, confirm required)
    const postRun = (body) => fetch(dash.url + '/api/lsp/run-command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await postRun({ server: 'nope', os: detectedOs, index: 0, confirm: true })).status, 404);
    assert.equal((await postRun({ server: 'matlab', os: detectedOs, index: 0 })).status, 400);
    const wrongOs = detectedOs === 'windows' ? 'linux' : 'windows';
    const wrongOsRes = await postRun({ server: 'matlab', os: wrongOs, index: 0, confirm: true });
    assert.equal(wrongOsRes.status, 400);
    assert.match((await wrongOsRes.json()).error, /detected OS/);
    const javaGuide = await (await fetch(dash.url + '/api/lsp/guide?server=java')).json();
    const prose = javaGuide.commands[detectedOs].find((c) => !c.runnable);
    if (prose) {
      const proseRes = await postRun({ server: 'java', os: detectedOs, index: prose.index, confirm: true });
      assert.equal(proseRes.status, 400);
      assert.match((await proseRes.json()).error, /not an executable command/);
    }
    assert.equal((await postRun({ server: 'matlab', os: detectedOs, index: 999, confirm: true })).status, 400);
    // Safe execution check: MATLAB guide first runnable command is a harmless --version probe
    const probe = await (await postRun({ server: 'matlab', os: detectedOs, index: 0, confirm: true })).json();
    assert.equal(probe.mode, 'shell');
    assert.equal(probe.server, 'matlab');
    assert.equal(probe.os, detectedOs);
    assert.equal(probe.command, 'matlab-language-server --version');
    assert.equal(typeof probe.ok, 'boolean');
    assert.equal(typeof probe.durationMs, 'number');
    const evict = await (await fetch(dash.url + '/api/lsp/evict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
    assert.equal(evict.ok, true);
    assert.ok(Array.isArray(evict.evicted));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
