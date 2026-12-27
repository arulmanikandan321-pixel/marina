'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadManifests } = require('../src/config');
const {
  adapterDirs, resolveInstalledLaunch, stripNpxArgs, parseUvxArgs,
} = require('../src/adapterPaths');
const { installAdapters, classifyAdapters, buildSteps, formatStep } = require('../src/adapterInstaller');
const { Marina } = require('../src/router');

const ROOT = path.join(__dirname, '..');
const ADAPTERS = path.join(ROOT, 'adapters');
const BIN = path.join(ROOT, 'bin', 'marina.js');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function write(pathname, content) {
  fs.mkdirSync(path.dirname(pathname), { recursive: true });
  fs.writeFileSync(pathname, content, 'utf8');
}
function createFakeNpmPackage(home, pkg, version) {
  const dirs = adapterDirs(home);
  const pkgDir = path.join(dirs.nodeModules, ...pkg.split('/'));
  write(path.join(pkgDir, 'package.json'), JSON.stringify({ name: pkg, version, bin: { 'fake-bin': 'cli.js' }, main: 'cli.js' }));
  write(path.join(pkgDir, 'cli.js'), 'console.log("fake");\n');
}
function createFakeUvBin(home, name) {
  const dirs = adapterDirs(home);
  const file = path.join(dirs.uvBinDir, process.platform === 'win32' ? name + '.exe' : name);
  write(file, '#!/bin/sh\necho ok\n');
}

test('adapterPaths: resolve locally installed npm + uv packages into direct launch commands', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p21a-'));
  try {
    const manifests = loadManifests(ADAPTERS);
    // Nothing installed yet -> no override (fallback to npx/uvx).
    assert.equal(resolveInstalledLaunch(manifests.get('playwright'), { command: 'npx', args: ['-y', '@playwright/mcp@0.0.83'] }, home), null);
    assert.equal(resolveInstalledLaunch(manifests.get('git'), { command: 'uvx', args: ['mcp-server-git', '--repository', 'C:/p'] }, home), null);

    // npm package installed in MARINA_HOME/adapters/node -> node cli.js + server args (npx flags/spec stripped).
    createFakeNpmPackage(home, '@playwright/mcp', '0.0.83');
    const pw = resolveInstalledLaunch(manifests.get('playwright'), { command: 'npx', args: ['-y', '@playwright/mcp@0.0.83', '--headless', '--isolated'] }, home);
    assert.ok(pw);
    assert.equal(pw.kind, 'installed-npm');
    assert.equal(pw.command, process.execPath);
    assert.match(pw.args[0].replace(/\\/g, '/'), /adapters\/node\/node_modules\/@playwright\/mcp\/cli\.js$/);
    assert.deepEqual(pw.args.slice(1), ['--headless', '--isolated']);

    // uv tool installed in isolated MARINA_HOME/adapters/uv-bin -> executable direct + server args.
    createFakeUvBin(home, 'mcp-server-git');
    const git = resolveInstalledLaunch(manifests.get('git'), { command: 'uvx', args: ['mcp-server-git', '--repository', 'C:/p'] }, home);
    assert.ok(git);
    assert.equal(git.kind, 'installed-uv');
    assert.match(git.command.replace(/\\/g, '/'), /adapters\/uv-bin\/mcp-server-git/);
    assert.deepEqual(git.args, ['--repository', 'C:/p']);

    createFakeUvBin(home, 'code-review-graph');
    const crg = resolveInstalledLaunch({ id: 'code-review-graph', type: 'external-pypi', source: { pkg: 'code-review-graph', version: '2.3.9' }, launch: { command: 'uvx', args: ['--from', 'code-review-graph==2.3.9', 'code-review-graph', 'serve', '--repo', 'C:/p'] } }, {
      command: 'uvx', args: ['--from', 'code-review-graph==2.3.9', 'code-review-graph', 'serve', '--repo', 'C:/p'],
    }, home);
    assert.ok(crg);
    assert.match(crg.command.replace(/\\/g, '/'), /adapters\/uv-bin\/code-review-graph/);
    assert.deepEqual(crg.args, ['serve', '--repo', 'C:/p']);

    createFakeUvBin(home, 'fake-gpl');
    const fakeGplManifest = { id: 'fake-gpl', type: 'external-pypi', source: { pkg: 'fake-gpl-agent', version: '2.1.0', license: 'GPL-3.0-or-later' }, launch: { command: 'uvx', args: ['--from', 'fake-gpl-agent==2.1.0', 'fake-gpl', 'serve', '--project', '${PROJECT_DIR}'] } };
    const fakeGpl = resolveInstalledLaunch(fakeGplManifest, { command: 'uvx', args: ['--from', 'fake-gpl-agent==2.1.0', 'fake-gpl', 'serve', '--project', 'C:/p'] }, home);
    assert.ok(fakeGpl);
    assert.match(fakeGpl.command.replace(/\\/g, '/'), /adapters\/uv-bin\/fake-gpl/);
    assert.deepEqual(fakeGpl.args, ['serve', '--project', 'C:/p']);

    // Pure arg parsers
    assert.deepEqual(stripNpxArgs(['-y', 'pkg@1.2.3', '--flag', 'x'], 'pkg', '1.2.3'), ['--flag', 'x']);
    assert.deepEqual(parseUvxArgs(['--from', 'x==1', 'xbin', 'serve'], 'x'), { binName: 'xbin', rest: ['serve'] });
    assert.deepEqual(parseUvxArgs(['mcp-server-git', '--repo', 'p'], 'mcp-server-git'), { binName: 'mcp-server-git', rest: ['--repo', 'p'] });
  } finally { rmDir(home); }
});

test('installAdapters: dry-run plan, GPL skip/opt-in, fake installs, state, force, failures, only/skip', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p21b-'));
  try {
    const manifests = loadManifests(ADAPTERS);
    const dry = installAdapters({ home, manifests, dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(dry.summary.builtin, 34);
    assert.equal(dry.summary.remote, 6);
    assert.equal(dry.summary['skipped-gpl'] || 0, 0);
    assert.equal(dry.summary.planned, 18);
    assert.ok(!fs.existsSync(adapterDirs(home).base), 'dry-run must not create adapter dirs');
    const dockerPlan = dry.results.find((r) => r.id === 'docker');
    assert.equal(dockerPlan.action, 'npm');
    assert.equal(dockerPlan.status, 'planned');
    assert.ok(dockerPlan.steps[0].args.includes('mcp-server-docker@1.0.0'));
    assert.ok(dockerPlan.steps[0].args.includes(adapterDirs(home).nodePrefix));
    const gitPlan = dry.results.find((r) => r.id === 'git');
    assert.equal(gitPlan.action, 'pypi');
    assert.ok(gitPlan.steps[0].args.includes('mcp-server-git==2026.7.10'));
    assert.ok(gitPlan.detail.includes('UV_TOOL_DIR=' + adapterDirs(home).uvToolDir));
    const gitStep = buildSteps(classifyAdapters(manifests, {}).find((e) => e.id === 'git'), home, {})[0];
    assert.equal(gitStep.env.UV_TOOL_DIR, adapterDirs(home).uvToolDir);
    assert.equal(gitStep.env.UV_TOOL_BIN_DIR, adapterDirs(home).uvBinDir);
    // GPL handling is exercised with a synthetic GPL manifest (none ship by default).
    const manifestsGpl = new Map(manifests);
    manifestsGpl.set('fake-gpl', { id: 'fake-gpl', type: 'external-pypi', source: { pkg: 'fake-gpl-agent', version: '2.1.0', license: 'GPL-3.0-or-later' }, launch: { command: 'uvx', args: ['--from', 'fake-gpl-agent==2.1.0', 'fake-gpl', 'serve'] } });
    const dryGpl = installAdapters({ home, manifests: manifestsGpl, dryRun: true });
    const fakePlan = dryGpl.results.find((r) => r.id === 'fake-gpl');
    assert.equal(fakePlan.status, 'skipped-gpl');
    assert.match(fakePlan.detail, /GPL-3\.0-or-later/);
    assert.equal(fakePlan.steps.length, 0);

    // --include-gpl opts in explicitly (still fetched from upstream, never bundled).
    const withGpl = installAdapters({ home, manifests: manifestsGpl, dryRun: true, includeGpl: true, only: 'fake-gpl' });
    assert.equal(withGpl.results.length, 1);
    assert.equal(withGpl.results[0].action, 'pypi');
    assert.equal(withGpl.results[0].status, 'planned');
    assert.ok(withGpl.results[0].steps[0].args.includes('fake-gpl-agent==2.1.0'));
    // --only unknown throws
    assert.throws(() => installAdapters({ home, manifests, dryRun: true, only: 'nope' }), /unknown adapter id/);

    // Fake runner: installs docker (npm) + git (uv) into MARINA_HOME, verifies executable checks + state.
    const calls = [];
    const fakeRunner = (step, ctx) => {
      calls.push({ id: ctx.entry.id, tool: step.tool, args: step.args });
      if (ctx.entry.action === 'npm') createFakeNpmPackage(home, ctx.entry.pkg, ctx.entry.version);
      else if (ctx.entry.action === 'pypi') createFakeUvBin(home, ctx.entry.binName);
      return { ok: true, status: 0, stdout: 'ok', stderr: '' };
    };
    const installed = installAdapters({ home, manifests, only: 'docker,git', runner: fakeRunner });
    assert.equal(installed.ok, true);
    assert.equal(installed.results.length, 2);
    assert.equal(installed.results.find((r) => r.id === 'docker').status, 'installed');
    assert.equal(installed.results.find((r) => r.id === 'git').status, 'installed');
    assert.equal(calls.length, 2);
    const state = JSON.parse(fs.readFileSync(adapterDirs(home).stateFile, 'utf8'));
    assert.equal(state.docker.version, '1.0.0');
    assert.equal(state.docker.ok, true);
    assert.equal(state.git.version, '2026.7.10');
    assert.ok(state.git.path);
    // no actual package manager ran in this test; executables are our fakes
    assert.ok(fs.existsSync(adapterDirs(home).nodeModules));
    assert.ok(fs.existsSync(adapterDirs(home).uvBinDir));

    // Second run detects already-installed and does not invoke the runner; --force reinstalls.
    calls.length = 0;
    const second = installAdapters({ home, manifests, only: 'docker,git', runner: fakeRunner });
    assert.equal(calls.length, 0);
    assert.equal(second.results.find((r) => r.id === 'docker').status, 'already-installed');
    assert.equal(second.results.find((r) => r.id === 'git').status, 'already-installed');
    const forced = installAdapters({ home, manifests, only: 'docker', force: true, runner: fakeRunner });
    assert.equal(calls.length, 1);
    assert.equal(forced.results[0].status, 'installed');

    // Failure is reported, state marks ok:false, overall ok:false.
    const failRes = installAdapters({
      home, manifests, only: 'postgres',
      runner: () => ({ ok: false, status: 1, stdout: '', stderr: 'npm registry unavailable' }),
    });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.summary.failed, 1);
    assert.equal(failRes.results[0].status, 'failed');
    assert.match(failRes.results[0].detail, /npm registry unavailable/);
    const state2 = JSON.parse(fs.readFileSync(adapterDirs(home).stateFile, 'utf8'));
    assert.equal(state2.postgres.ok, false);

    // Direct helpers coverage
    const classified = classifyAdapters(manifests);
    assert.equal(classified.find((e) => e.id === 'semantic').action, 'builtin');
    assert.equal(classified.find((e) => e.id === 'context7').action, 'remote');
    const steps = buildSteps({ action: 'npm', pkg: 'x', version: '1.0.0' }, home, { force: true });
    assert.ok(steps[0].args.includes('--force'));
    assert.match(formatStep(steps[0]), /npm(\.cmd)? install --prefix/);
  } finally { rmDir(home); }
});

test('router uses an installed local npm adapter package instead of npx (integration with fake MCP server)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p21c-'));
  const home = path.join(root, 'home');
  const projectDir = path.join(root, 'project'); fs.mkdirSync(projectDir, { recursive: true });
  const adaptersDir = path.join(root, 'adapters'); fs.mkdirSync(adaptersDir, { recursive: true });
  try {
    const manifest = {
      id: 'fake-local', name: 'Fake local installed', type: 'external-npm',
      source: { pkg: 'fake-mcp-pkg', version: '1.0.0', license: 'MIT' },
      launch: { command: 'npx', args: ['-y', 'fake-mcp-pkg@1.0.0', '--tag', 'demo'] },
      env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false, notes: 'test',
    };
    write(path.join(adaptersDir, 'fake-local.json'), JSON.stringify(manifest));
    // package.json + cli.js; cli ignores extra args and speaks MCP stdio
    const pkgDir = path.join(adapterDirs(home).nodeModules, 'fake-mcp-pkg');
    write(path.join(pkgDir, 'package.json'), JSON.stringify({ name: 'fake-mcp-pkg', version: '1.0.0', bin: { 'fake-mcp': 'cli.js' }, main: 'cli.js' }));
    write(path.join(pkgDir, 'cli.js'), fs.readFileSync(path.join(ROOT, 'fixtures', 'fake-mcp-server.js'), 'utf8'));
    const marina = new Marina({
      projectDir,
      adapters: { 'fake-local': { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { adaptersDir, marinaHome: home, log: () => {} });
    try {
      await marina.init();
      const st = marina.status().find((a) => a.id === 'fake-local');
      assert.equal(st.status, 'ready', st.error || '');
      const echo = await marina.call('fake-local__echo', { text: 'hello-installed' });
      assert.ok(!echo.isError);
      assert.equal(echo.content[0].text, 'echo:hello-installed');
    } finally { marina.stop(); }
  } finally { rmDir(root); }
});

test('CLI install-adapters --dry-run --json + installer scripts/package hooks are wired', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p21d-'));
  try {
    const r = spawnSync(process.execPath, [BIN, 'install-adapters', '--dry-run', '--json'], {
      cwd: ROOT, env: { ...process.env, MARINA_HOME: home }, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    const plan = JSON.parse(r.stdout);
    assert.equal(plan.ok, true);
    assert.equal(plan.dryRun, true);
    assert.equal(plan.summary.planned, 18);
    assert.equal(plan.summary['skipped-gpl'] || 0, 0, 'no GPL adapters ship by default');
    assert.equal(plan.results.find((x) => x.id === 'git').status, 'planned');
    assert.ok(!fs.existsSync(adapterDirs(home).base));

    const rBad = spawnSync(process.execPath, [BIN, 'install-adapters', '--dry-run', '--only', 'nope'], {
      cwd: ROOT, env: { ...process.env, MARINA_HOME: home }, encoding: 'utf8',
    });
    assert.equal(rBad.status, 1);
    assert.match(rBad.stderr, /unknown adapter id/);

    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.equal(pkg.scripts.postinstall, 'node scripts/postinstall.js');
    assert.equal(pkg.scripts['install-adapters'], 'node bin/marina.js install-adapters');
    const post = fs.readFileSync(path.join(ROOT, 'scripts', 'postinstall.js'), 'utf8');
    assert.match(post, /install-adapters/);
    assert.match(post, /inNodeModules/);
    const ps = fs.readFileSync(path.join(ROOT, 'scripts', 'install.ps1'), 'utf8');
    assert.match(ps, /install-adapters/);
    assert.match(ps, /\[switch\]\$IncludeGpl/);
    assert.match(ps, /\[switch\]\$SkipAdapters/);
    const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'install.sh'), 'utf8');
    assert.match(sh, /install-adapters/);
    assert.match(sh, /--include-gpl/);
    assert.match(sh, /--skip-adapters/);
  } finally { rmDir(home); }
});
