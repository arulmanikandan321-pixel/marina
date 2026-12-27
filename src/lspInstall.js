'use strict';
/**
 * Cross-platform, opt-in LSP server provisioning for Marina.
 *
 * Installs only when explicitly requested (CLI/API/dashboard) into a Marina-managed
 * directory under $MARINA_HOME/lsp-servers so no admin rights or global installs
 * are required. Nothing is downloaded automatically at startup.
 *
 * Providers: npm, go, rustup, pip, gem, cargo, dotnet, composer, release.
 * Manual/system SDK servers return structured install hints/guides.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const {
  RECIPES,
  findExecutable,
  buildSpawnSpec,
  managedLspRoot,
  managedLspBinDirs,
  LSP_INSTALL_PROVIDERS,
} = require('./lsp');
const {
  RELEASE_SPECS,
  releaseUrlFor,
  platformKey,
  installReleasePackage,
  writeWrapper,
} = require('./lspReleases');

const PROVIDER_KINDS = [...LSP_INSTALL_PROVIDERS];

function cleanOutput(value, max = 4000) {
  return String(value == null ? '' : value).replace(/\r/g, '').trim().slice(-max);
}

function commandLineText(command, args) {
  return [command].concat(args || []).map((x) => (/[\s"]/.test(String(x)) ? JSON.stringify(String(x)) : String(x))).join(' ');
}

function runCommand(executable, args, opts = {}) {
  return new Promise((resolve) => {
    let spec;
    try { spec = buildSpawnSpec(executable, args || []); }
    catch (e) { resolve({ ok: false, error: e.message, stdout: '', stderr: '' }); return; }
    let child;
    try {
      child = spawn(spec.file, spec.args, {
        cwd: opts.cwd || process.cwd(),
        env: opts.env || process.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(spec.verbatim ? { windowsVerbatimArguments: true } : {}),
      });
    } catch (e) { resolve({ ok: false, error: e.message, stdout: '', stderr: '' }); return; }
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timeoutMs = Math.min(Math.max(Number(opts.timeoutMs) || 300000, 1000), 1800000);
    const timer = setTimeout(() => {
      if (settled) return;
      try { child.kill(); } catch (_) { /* ignore */ }
      try {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        }
      } catch (_) { /* ignore */ }
      settled = true;
      resolve({ ok: false, error: 'install command time-out after ' + timeoutMs + 'ms', stdout: cleanOutput(stdout), stderr: cleanOutput(stderr) });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout = (stdout + d.toString('utf8')).slice(-20000); });
    child.stderr.on('data', (d) => { stderr = (stderr + d.toString('utf8')).slice(-20000); });
    child.on('error', (e) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ ok: false, error: e.message, stdout: cleanOutput(stdout), stderr: cleanOutput(stderr) });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ ok: code === 0, status: code, stdout: cleanOutput(stdout), stderr: cleanOutput(stderr) });
    });
  });
}

function lspCatalog() {
  return RECIPES.map((r) => ({
    id: r.id,
    name: r.name,
    command: r.command,
    args: r.args || [],
    languages: r.languages || [],
    installHint: r.installHint || '',
    install: r.install ? { ...r.install } : { kind: 'manual', hint: r.installHint || 'Install this language server manually' },
  }));
}

function binDirsFor(root) {
  return [
    path.join(root, 'npm', 'node_modules', '.bin'),
    path.join(root, 'bin'),
    path.join(root, 'py', 'bin'),
    path.join(root, 'py', 'Scripts'),
    path.join(root, 'gem', 'bin'),
    path.join(root, 'cargo', 'bin'),
    path.join(root, 'dotnet'),
    path.join(root, 'composer', 'vendor', 'bin'),
  ];
}

function emptyPlan(root, binDirs) {
  return {
    root,
    binDirs,
    npm: { packages: [], servers: [], command: null },
    go: { packages: [], servers: [] },
    rustup: { components: [], servers: [], command: null },
    pip: { packages: [], servers: [], command: null },
    gem: { packages: [], servers: [], command: null },
    cargo: { packages: [], servers: [], command: null },
    dotnet: { packages: [], servers: [], command: null },
    composer: { packages: [], servers: [], command: null },
    release: [],
    manual: [],
  };
}

/**
 * Install selected or all-missing LSP servers into $MARINA_HOME/lsp-servers.
 * opts: { servers?: string[]|string, allMissing?: boolean, force?: boolean, dryRun?: boolean,
 *         env?: object, root?: string, runner?: function, timeoutMs?: number, cwd?: string,
 *         platform?: string, arch?: string, downloader?: function }
 */
async function runLspInstall(opts = {}) {
  const env = opts.env || process.env;
  const root = opts.root ? path.resolve(String(opts.root)) : managedLspRoot(env);
  const binDirs = opts.root ? binDirsFor(root) : managedLspBinDirs(env);
  const platform = opts.platform || process.platform;
  const arch = opts.arch || process.arch;
  const catalog = lspCatalog();
  const byId = new Map(catalog.map((r) => [r.id, r]));
  let selected = [];
  if (Array.isArray(opts.servers)) selected = opts.servers.map((x) => String(x || '').trim()).filter(Boolean);
  else if (typeof opts.servers === 'string' && opts.servers.trim()) selected = opts.servers.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  const allMissing = opts.allMissing === true;
  if (allMissing) {
    for (const r of catalog) {
      if (!PROVIDER_KINDS.includes(r.install.kind)) continue;
      const requires = Array.isArray(r.install.requires) ? r.install.requires : [];
      if (requires.some((req) => !findExecutable(req, { env, baseDir: opts.cwd || process.cwd() }))) continue;
      const found = findExecutable(r.command, { env, extraDirs: binDirs });
      if (!found) selected.push(r.id);
    }
  }
  selected = [...new Set(selected)];
  const plan = emptyPlan(root, binDirs);
  if (!selected.length) {
    return { ok: false, dryRun: !!opts.dryRun, root, binDirs, error: 'no matching LSP servers selected (or all installable servers are already available)', results: [], plan };
  }
  const unknown = selected.filter((id) => !byId.has(id));
  if (unknown.length) {
    return { ok: false, dryRun: !!opts.dryRun, root, binDirs, error: 'unknown LSP server id: ' + unknown.join(', '), results: [], plan };
  }
  const results = [];
  const batch = {
    npm: new Set(), go: new Set(), rustup: new Set(), pip: new Set(), gem: new Set(), cargo: new Set(), dotnet: new Set(), composer: new Set(),
  };
  const serverGroups = { npm: [], go: [], rustup: [], pip: [], gem: [], cargo: [], dotnet: [], composer: [] };
  const releaseJobs = [];
  const manual = [];
  for (const id of selected) {
    const r = byId.get(id);
    const found = findExecutable(r.command, { env, extraDirs: binDirs });
    const kind = r.install.kind;
    const requires = Array.isArray(r.install.requires) ? r.install.requires : [];
    const missingRequires = requires.filter((req) => !findExecutable(req, { env, baseDir: opts.cwd || process.cwd() }));
    const entry = {
      server: id,
      name: r.name,
      kind,
      command: r.command,
      packages: r.install.packages || null,
      package: r.install.package || null,
      hint: r.install.hint || r.installHint || '',
      availableBefore: !!found,
      binary: found || null,
      status: 'pending',
      error: null,
      ...(requires.length ? { requires, missingRequires } : {}),
    };
    if (found && !opts.force) {
      entry.status = 'already-available';
      results.push(entry);
      continue;
    }
    if (PROVIDER_KINDS.includes(kind) && missingRequires.length) {
      entry.status = 'failed';
      entry.error = 'missing prerequisite on PATH: ' + missingRequires.join(', ');
      results.push(entry);
      continue;
    }
    if (kind === 'npm') {
      entry.status = 'planned';
      for (const pkg of (r.install.packages || [])) batch.npm.add(pkg);
      serverGroups.npm.push(id);
    } else if (kind === 'go') {
      entry.status = 'planned';
      if (r.install.package) batch.go.add(r.install.package);
      serverGroups.go.push(id);
    } else if (kind === 'rustup') {
      entry.status = 'planned';
      batch.rustup.add('rust-analyzer');
      serverGroups.rustup.push(id);
    } else if (kind === 'pip' || kind === 'gem' || kind === 'cargo' || kind === 'dotnet' || kind === 'composer') {
      entry.status = 'planned';
      for (const pkg of (r.install.packages || (r.install.package ? [r.install.package] : []))) batch[kind].add(pkg);
      serverGroups[kind].push(id);
    } else if (kind === 'release') {
      const spec = RELEASE_SPECS[r.install.spec || id];
      const resolved = spec ? releaseUrlFor(spec, platform, arch) : null;
      if (!spec || !resolved) {
        entry.status = 'failed';
        entry.error = 'no automatic release asset for ' + platformKey(platform, arch) + ' (server: ' + id + ')' + (r.installHint ? ' — ' + r.installHint : '');
      } else {
        entry.status = 'planned';
        entry.version = resolved.version || null;
        entry.url = resolved.url;
        releaseJobs.push({ entry, recipe: r, spec, url: resolved.url });
      }
    } else {
      entry.status = 'manual';
      manual.push(entry);
    }
    results.push(entry);
  }

  const composerCommand = batch.composer.size
    ? ['composer', 'global', 'require', '--no-interaction', '--no-progress', ...batch.composer]
    : null;
  plan.npm = { packages: [...batch.npm], servers: serverGroups.npm, command: batch.npm.size ? ['npm', 'install', '--prefix', path.join(root, 'npm'), '--no-audit', '--no-fund', '--loglevel=error', '--save-exact', ...batch.npm] : null };
  plan.go = { packages: [...batch.go], servers: serverGroups.go };
  plan.rustup = { components: [...batch.rustup], servers: serverGroups.rustup, command: serverGroups.rustup.length ? ['rustup', 'component', 'add', 'rust-analyzer'] : null };
  plan.pip = { packages: [...batch.pip], servers: serverGroups.pip, command: batch.pip.size ? ['pip', 'install', '--prefix', path.join(root, 'py'), '--disable-pip-version-check', '--no-input', ...batch.pip] : null };
  plan.gem = { packages: [...batch.gem], servers: serverGroups.gem, command: batch.gem.size ? ['gem', 'install', '--install-dir', path.join(root, 'gem'), '--no-document', ...batch.gem] : null };
  plan.cargo = { packages: [...batch.cargo], servers: serverGroups.cargo, command: batch.cargo.size ? ['cargo', 'install', '--root', path.join(root, 'cargo'), ...batch.cargo] : null };
  plan.dotnet = { packages: [...batch.dotnet], servers: serverGroups.dotnet, command: batch.dotnet.size ? ['dotnet', 'tool', 'install', '--tool-path', path.join(root, 'dotnet'), ...batch.dotnet] : null };
  plan.composer = { packages: [...batch.composer], servers: serverGroups.composer, command: composerCommand };
  plan.release = releaseJobs.map((j) => ({ server: j.recipe.id, version: j.entry.version, url: j.url, bin: j.spec.bin || null }));
  plan.manual = manual.map((r) => ({ server: r.server, name: r.name, hint: r.hint }));

  if (opts.dryRun) {
    for (const entry of results) if (entry.status === 'planned') entry.status = 'dry-run';
    const failedDry = results.filter((r) => r.status === 'failed').map((r) => ({ server: r.server, name: r.name, kind: r.kind, error: r.error }));
    return {
      ok: failedDry.length === 0,
      dryRun: true,
      root,
      binDirs,
      plan,
      results,
      installed: [],
      failed: failedDry,
      manual: plan.manual,
      alreadyAvailable: results.filter((r) => r.status === 'already-available'),
    };
  }

  const runner = typeof opts.runner === 'function' ? opts.runner : (exe, args, runOpts) => runCommand(exe, args, { timeoutMs: opts.timeoutMs, cwd: opts.cwd, env: runOpts && runOpts.env ? runOpts.env : env });
  const commandLog = [];
  const providerError = { npm: null, go: null, rustup: null, pip: null, gem: null, cargo: null, dotnet: null, composer: null };
  async function execProvider(provider, exe, args, runEnv) {
    if (!exe) return;
    commandLog.push(commandLineText(exe, args));
    const res = await Promise.resolve().then(() => runner(exe, args, { env: runEnv || env })).catch((e) => ({ ok: false, error: e && e.message ? e.message : String(e) }));
    if (!res || !res.ok) providerError[provider] = cleanOutput((res && (res.error || res.stderr || ('exit ' + res.status))) || (provider + ' install failed'), 800);
  }

  if (plan.npm.packages.length) {
    const npmExe = findExecutable('npm', { env });
    if (!npmExe) providerError.npm = 'npm not found on PATH (required to install: ' + plan.npm.packages.join(', ') + ')';
    else {
      const npmRoot = path.join(root, 'npm');
      try { fs.mkdirSync(npmRoot, { recursive: true }); } catch (e) { providerError.npm = 'cannot create ' + npmRoot + ': ' + e.message; }
      if (!providerError.npm) await execProvider('npm', npmExe, ['install', '--prefix', npmRoot, '--no-audit', '--no-fund', '--loglevel=error', '--save-exact', ...plan.npm.packages]);
    }
  }
  if (plan.go.packages.length) {
    const goExe = findExecutable('go', { env });
    if (!goExe) providerError.go = 'go not found on PATH (required for ' + plan.go.packages.join(', ') + ')';
    else {
      const goBin = path.join(root, 'bin');
      try { fs.mkdirSync(goBin, { recursive: true }); } catch (e) { providerError.go = 'cannot create ' + goBin + ': ' + e.message; }
      if (!providerError.go) {
        const goEnv = { ...env, GOBIN: goBin };
        for (const pkg of plan.go.packages) {
          if (providerError.go) break;
          await execProvider('go', goExe, ['install', pkg], goEnv);
        }
      }
    }
  }
  if (plan.rustup.servers.length) {
    const rustupExe = findExecutable('rustup', { env });
    if (!rustupExe) providerError.rustup = 'rustup not found on PATH (required for rust-analyzer)';
    else await execProvider('rustup', rustupExe, ['component', 'add', 'rust-analyzer']);
  }
  if (plan.pip.packages.length) {
    let pipExe = findExecutable('pip', { env });
    let pipArgsPrefix = null;
    if (!pipExe) {
      pipExe = findExecutable('python', { env });
      if (pipExe) pipArgsPrefix = ['-m', 'pip'];
    }
    if (!pipExe) providerError.pip = 'pip/python not found on PATH (required to install: ' + plan.pip.packages.join(', ') + ')';
    else {
      const pyRoot = path.join(root, 'py');
      try { fs.mkdirSync(pyRoot, { recursive: true }); } catch (e) { providerError.pip = 'cannot create ' + pyRoot + ': ' + e.message; }
      if (!providerError.pip) await execProvider('pip', pipExe, [...(pipArgsPrefix || []), 'install', '--prefix', pyRoot, '--disable-pip-version-check', '--no-input', ...plan.pip.packages]);
    }
  }
  if (plan.gem.packages.length) {
    const gemExe = findExecutable('gem', { env });
    if (!gemExe) providerError.gem = 'gem not found on PATH (required to install: ' + plan.gem.packages.join(', ') + ')';
    else {
      const gemRoot = path.join(root, 'gem');
      try { fs.mkdirSync(gemRoot, { recursive: true }); } catch (e) { providerError.gem = 'cannot create ' + gemRoot + ': ' + e.message; }
      if (!providerError.gem) await execProvider('gem', gemExe, ['install', '--install-dir', gemRoot, '--no-document', ...plan.gem.packages]);
    }
  }
  if (plan.cargo.packages.length) {
    const cargoExe = findExecutable('cargo', { env });
    if (!cargoExe) providerError.cargo = 'cargo not found on PATH (required to install: ' + plan.cargo.packages.join(', ') + ')';
    else {
      const cargoRoot = path.join(root, 'cargo');
      try { fs.mkdirSync(cargoRoot, { recursive: true }); } catch (e) { providerError.cargo = 'cannot create ' + cargoRoot + ': ' + e.message; }
      if (!providerError.cargo) {
        for (const pkg of plan.cargo.packages) {
          if (providerError.cargo) break;
          await execProvider('cargo', cargoExe, ['install', '--root', cargoRoot, pkg]);
        }
      }
    }
  }
  if (plan.dotnet.packages.length) {
    const dotnetExe = findExecutable('dotnet', { env });
    if (!dotnetExe) providerError.dotnet = 'dotnet not found on PATH (required to install: ' + plan.dotnet.packages.join(', ') + ')';
    else {
      const dotnetRoot = path.join(root, 'dotnet');
      try { fs.mkdirSync(dotnetRoot, { recursive: true }); } catch (e) { providerError.dotnet = 'cannot create ' + dotnetRoot + ': ' + e.message; }
      if (!providerError.dotnet) {
        for (const pkg of plan.dotnet.packages) {
          if (providerError.dotnet) break;
          await execProvider('dotnet', dotnetExe, ['tool', 'install', '--tool-path', dotnetRoot, pkg]);
        }
      }
    }
  }
  if (plan.composer.packages.length) {
    const composerExe = findExecutable('composer', { env });
    if (!composerExe) providerError.composer = 'composer not found on PATH (required to install: ' + plan.composer.packages.join(', ') + ')';
    else {
      const composerHome = path.join(root, 'composer');
      try { fs.mkdirSync(composerHome, { recursive: true }); } catch (e) { providerError.composer = 'cannot create ' + composerHome + ': ' + e.message; }
      if (!providerError.composer) {
        const cEnv = { ...env, COMPOSER_HOME: composerHome, COMPOSER_CACHE_DIR: path.join(composerHome, 'cache') };
        await execProvider('composer', composerExe, ['global', 'require', '--no-interaction', '--no-progress', ...plan.composer.packages], cEnv);
      }
    }
  }
  if (releaseJobs.length) {
    for (const job of releaseJobs) {
      if (job.entry.status === 'failed') continue;
      commandLog.push('download ' + job.url);
      try {
        const res = await installReleasePackage({
          id: job.recipe.id,
          spec: job.spec,
          url: job.url,
          root,
          commandName: job.recipe.command,
          platform,
          arch,
          timeoutMs: opts.timeoutMs,
          downloader: opts.downloader,
          runner: (exe, args, runOpts) => runner(exe, args, runOpts),
          hint: job.entry.hint,
          allowHttp: opts.allowHttp,
        });
        job.entry.release = { asset: res.asset, binary: res.binary, wrapper: res.wrapper, version: res.version, url: res.url };
      } catch (e) {
        job.entry.status = 'failed';
        job.entry.error = cleanOutput(e && e.message ? e.message : String(e), 800);
      }
    }
  }

  // Some packages expose a bin name different from Marina's recipe command
  // (e.g. @nomicfoundation/solidity-language-server). Create a managed
  // launcher wrapper in $root/bin so the recipe command resolves.
  function ensureCommandWrapper(entry, r) {
    if (entry.status !== 'planned' || entry.kind === 'release') return;
    if (findExecutable(r.command, { env, extraDirs: binDirs })) return;
    const candidates = Array.isArray(r.install.bins) ? r.install.bins : [];
    for (const binName of candidates) {
      const found = findExecutable(binName, { env, extraDirs: binDirs });
      if (found) {
        try {
          writeWrapper(root, r.command, found, platform);
          entry.wrapperFor = binName;
        } catch (_) { /* final availability check reports failure */ }
        return;
      }
    }
  }

  const installed = [];
  const failed = [];
  const alreadyAvailable = [];
  for (const entry of results) {
    if (entry.status === 'already-available') { alreadyAvailable.push(entry); continue; }
    if (entry.status === 'manual') continue;
    if (entry.status === 'failed') {
      failed.push(entry);
      continue;
    }
    const r = byId.get(entry.server);
    ensureCommandWrapper(entry, r);
    const err = entry.kind === 'release' ? null : (providerError[entry.kind] || null);
    if (err) {
      entry.status = 'failed';
      entry.error = cleanOutput(err, 800);
      failed.push(entry);
      continue;
    }
    const found = findExecutable(entry.command, { env, extraDirs: binDirs });
    entry.binary = found || null;
    if (found) {
      entry.status = 'installed';
      entry.availableAfter = true;
      installed.push(entry);
    } else {
      entry.status = 'failed';
      entry.error = 'install command completed but `' + entry.command + '` was not found in ' + binDirs.join(' or ');
      failed.push(entry);
    }
  }
  return {
    ok: failed.length === 0,
    dryRun: false,
    root,
    binDirs,
    plan,
    commands: commandLog,
    results,
    installed: installed.map((r) => ({ server: r.server, name: r.name, binary: r.binary, kind: r.kind, wrapperFor: r.wrapperFor || null })),
    failed: failed.map((r) => ({ server: r.server, name: r.name, kind: r.kind, error: r.error })),
    manual: plan.manual,
    alreadyAvailable: alreadyAvailable.map((r) => ({ server: r.server, binary: r.binary })),
  };
}

module.exports = { runLspInstall, lspCatalog, runCommand, PROVIDER_KINDS };
