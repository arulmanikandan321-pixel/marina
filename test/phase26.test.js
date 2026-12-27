'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { popupCommand, findAppBrowser, logPopup } = require('../src/popup');

const URL = 'http://127.0.0.1:4310';

test('popupCommand: app-window uses explicit browser with --app and --new-window', () => {
  const plan = popupCommand(URL, { browser: 'C:/fake/msedge.exe', width: 1440, height: 900 });
  assert.equal(plan.method, 'app-window');
  assert.equal(plan.command, 'C:/fake/msedge.exe');
  assert.ok(plan.args.includes('--new-window'));
  assert.ok(plan.args.includes('--app=' + URL));
  assert.ok(plan.args.includes('--window-size=1440,900'));
});

test('popupCommand: reuse skips --new-window; null browser falls back to default browser', () => {
  const reuse = popupCommand(URL, { browser: 'C:/fake/chrome.exe', reuse: true });
  assert.equal(reuse.method, 'app-window');
  assert.ok(!reuse.args.includes('--new-window'));
  assert.ok(reuse.args.includes('--app=' + URL));

  const fallback = popupCommand(URL, { browser: null });
  assert.equal(fallback.method, 'default-browser');
  assert.equal(fallback.args[fallback.args.length - 1], URL);
  if (process.platform === 'win32') {
    assert.equal(fallback.command, 'rundll32');
    assert.equal(fallback.args[0], 'url.dll,FileProtocolHandler');
  } else if (process.platform === 'darwin') {
    assert.equal(fallback.command, 'open');
  } else {
    assert.equal(fallback.command, 'xdg-open');
  }
});

test('findAppBrowser: returns an existing executable path when installed (or null)', () => {
  const b = findAppBrowser();
  if (b !== null) assert.ok(fs.existsSync(b));
});

test('logPopup: appends timestamped popup diagnostics under MARINA_HOME/popup.log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-popup-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = dir;
  try {
    logPopup('test popup line');
    const file = path.join(dir, 'popup.log');
    assert.ok(fs.existsSync(file));
    const line = fs.readFileSync(file, 'utf8').trim();
    assert.match(line, /^\d{4}-\d{2}-\d{2}T.* test popup line$/);
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
  }
});
