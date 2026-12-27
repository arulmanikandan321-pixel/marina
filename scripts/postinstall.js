#!/usr/bin/env node
'use strict';
/**
 * npm postinstall hook: when Marina is installed as a package (npm install -g marina-mcp,
 * or as a dependency), prefetch permissive external adapter packages into $MARINA_HOME/adapters.
 * In a checked-out development repo it is skipped unless MARINA_INSTALL_ADAPTERS=1.
 * GPL adapters are never installed by default.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const inNodeModules = __dirname.split(path.sep).includes('node_modules');
if (process.env.MARINA_SKIP_ADAPTERS === '1' || process.env.MARINA_INSTALL_ADAPTERS === '0') process.exit(0);
if (!inNodeModules && process.env.MARINA_INSTALL_ADAPTERS !== '1') process.exit(0);

const bin = path.join(__dirname, '..', 'bin', 'marina.js');
if (!fs.existsSync(bin)) process.exit(0);

try {
  const res = spawnSync(process.execPath, [bin, 'install-adapters', '--best-effort'], {
    encoding: 'utf8', windowsHide: true, timeout: 15 * 60 * 1000,
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.error) console.warn('[marina] adapter install skipped: ' + res.error.message);
} catch (e) {
  console.warn('[marina] adapter install skipped: ' + (e && e.message ? e.message : e));
}
// A failed optional adapter download must not fail `npm install`; retry via `marina install-adapters`.
process.exit(0);
