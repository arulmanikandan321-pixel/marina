'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { getHome } = require('./config');

function redactUrlForLog(url) {
  const raw = String(url == null ? '' : url);
  try {
    const u = new URL(raw);
    if (u.searchParams.has('token')) u.searchParams.set('token', '[redacted]');
    return u.toString();
  } catch (_) {
    return raw.replace(/([?&]token=)[^&\s]*/gi, '$1[redacted]');
  }
}

function logPopup(line) {
  try {
    const dir = getHome();
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'popup.log'), new Date().toISOString() + ' ' + line + '\n', 'utf8');
  } catch (_) { /* logging must never break popup */ }
}

function findAppBrowser() {
  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    );
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge');
  }
  for (const c of candidates) {
    try { if (c && fs.existsSync(c)) return c; } catch (_) { /* ignore */ }
  }
  return null;
}

/** Pure command description for popup (useful for tests). */
function popupCommand(url, opts = {}) {
  const appBrowser = opts.browser !== undefined ? opts.browser : findAppBrowser();
  if (appBrowser) {
    return {
      method: 'app-window',
      command: appBrowser,
      args: [opts.reuse ? '' : '--new-window', '--app=' + url, '--window-size=' + (opts.width || 1280) + ',' + (opts.height || 860)].filter(Boolean),
    };
  }
  if (process.platform === 'win32') return { method: 'default-browser', command: 'rundll32', args: ['url.dll,FileProtocolHandler', url] };
  if (process.platform === 'darwin') return { method: 'default-browser', command: 'open', args: [url] };
  return { method: 'default-browser', command: 'xdg-open', args: [url] };
}

/** Open the Marina dashboard as a standalone popup/app window when Edge/Chrome exists, else the default browser. */
function openBrowserPopup(url, opts = {}) {
  const plan = popupCommand(url, opts);
  logPopup('popup ' + plan.method + ' ' + redactUrlForLog(url) + ' -> ' + plan.command + ' ' + plan.args.map((x) => redactUrlForLog(x)).join(' '));
  try {
    const child = spawn(plan.command, plan.args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', (e) => logPopup('popup error: ' + (e && e.message ? e.message : e)));
    if (child.unref) child.unref();
    return true;
  } catch (e) {
    logPopup('popup spawn failed: ' + (e && e.message ? e.message : e));
    return false;
  }
}

module.exports = { openBrowserPopup, popupCommand, findAppBrowser, logPopup, redactUrlForLog };
