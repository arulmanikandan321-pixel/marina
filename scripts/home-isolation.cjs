'use strict';
// Keep `npm test` from writing audit/config state into the developer's real
// $MARINA_HOME (~/.marina). Tests that need a specific home still override
// process.env.MARINA_HOME themselves and restore the previous value.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (!process.env.MARINA_HOME) {
  const isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-test-home-'));
  process.env.MARINA_HOME = isolated;
  process.on('exit', () => {
    try { fs.rmSync(isolated, { recursive: true, force: true, maxRetries: 30, retryDelay: 50 }); }
    catch (_) { /* Windows may still hold a file handle briefly; temp only */ }
  });
}
