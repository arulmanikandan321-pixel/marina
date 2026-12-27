'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}

test('app settings API: get defaults + storage, post validates then applies live fields', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p64-'));
  const marina = new Marina(defaultConfig(dir), { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  const post = (b) => fetch(dash.url + '/api/app-settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    const got = await (await fetch(dash.url + '/api/app-settings')).json();
    assert.equal(got.ok, true);
    assert.equal(got.dashboard.host, '127.0.0.1');
    assert.equal(got.dashboard.tokenSet, false);
    assert.equal(got.audit.enabled, true);
    assert.ok(got.defaults.context);
    assert.ok(Array.isArray(got.defaults.modes));
    assert.ok(got.storage.home);
    assert.ok(got.storage.tools > 0);

    const badPort = await post({ dashboard: { port: 99999 } });
    assert.equal(badPort.status, 400);
    const badHost = await post({ dashboard: { host: 'not a host!' } });
    assert.equal(badHost.status, 400);
    const badContext = await post({ context: 'no-such-context' });
    assert.equal(badContext.status, 400);
    const badNav = await post({ dashboard: { navHighlight: 'both' } });
    assert.equal(badNav.status, 400);

    const upd = await (await post({
      dashboard: { host: '127.0.0.1', port: 4310, autoOpen: true, popup: false, navHighlight: 'click' },
      audit: { enabled: false, maxPreviewChars: 123 },
      context: 'vscode',
      modes: ['planning'],
      fileEncoding: 'latin1',
      languageServersAuto: false,
    })).json();
    assert.equal(upd.ok, true);
    assert.equal(upd.dashboard.autoOpen, true);
    assert.equal(upd.dashboard.popup, false);
    assert.equal(upd.dashboard.navHighlight, 'click');
    assert.equal(upd.audit.enabled, false);
    assert.equal(upd.audit.maxPreviewChars, 123);
    assert.equal(upd.defaults.context, 'vscode');
    assert.deepEqual(upd.defaults.modes, ['planning']);
    assert.equal(upd.defaults.fileEncoding, 'latin1');
    assert.equal(upd.defaults.languageServersAuto, false);
    assert.equal(marina.auditEnabled, false, 'audit toggle applies live');
    assert.ok(Array.isArray(upd.restartRequired));
  } finally { await dash.close(); marina.stop(); rmDir(dir); }
});

test('dashboard: App Settings nav sits between Governance and Help with full wired section', () => {
  const navIdx = PAGE.indexOf('id="appSettingsNav"');
  const govIdx = PAGE.indexOf('>Governance<');
  const helpIdx = PAGE.indexOf('>Help<');
  assert.ok(navIdx > govIdx && navIdx < helpIdx, 'App Settings nav between Governance and Help groups');
  assert.ok(PAGE.includes('id="sec-app-settings"'), 'app settings section present');
  assert.ok(PAGE.includes('id="appSettingsSave"'), 'save button present');
  assert.ok(PAGE.includes('id="appHost"') && PAGE.includes('id="appPort"'), 'dashboard server fields present');
  assert.ok(PAGE.includes('id="appContextSel"') && PAGE.includes('id="appModesBox"'), 'defaults controls present');
  assert.ok(PAGE.includes('id="appStorageBody"'), 'storage table present');
  assert.ok(PAGE.includes('id="appShutdownBtn"'), 'danger zone shutdown present');
  assert.ok(PAGE.includes('id="appAuditSave"'), 'separate Audit save button present');
  assert.ok(PAGE.includes('id="appDefaultsSave"'), 'separate Session Defaults save button present');
  assert.ok(PAGE.includes('>Dashboard Server<') && PAGE.includes('>Audit<') && PAGE.includes('>Session Defaults<'), 'separate settings cards present');
  assert.ok(PAGE.includes('>Menu Highlight<'), 'Menu Highlight has its own separate card');
  assert.ok(PAGE.includes('/api/app-settings'), 'frontend wires app-settings API');
  assert.ok(PAGE.includes('navScrollLockUntil'), 'scrollspy lock keeps clicked nav highlighted during smooth scroll');
  assert.ok(PAGE.includes('id="appCommandsNav"'), 'sidebar App Commands menu entry present');
  assert.ok(PAGE.includes('id="sec-app-commands"'), 'App Commands section present');
  assert.ok(PAGE.includes('loadAppCommands'), 'commands loader present');
  assert.ok(PAGE.includes('reconnect that client'), 'restart-to-refresh alert present (all clients)');
  assert.ok(PAGE.includes('Commands for All Contexts'), 'commands heading is context-neutral, not OpenCode-only');
  assert.ok(!PAGE.includes('Commands in OpenCode'), 'old OpenCode-only heading gone');
  assert.ok(!PAGE.includes('appCommandsImportantOnly'), 'no separate important-only checkbox (left/right boxes are the model)');
  assert.ok(PAGE.includes('data-cmd-pick'), 'each section has left command list + right detail box');
  assert.ok(PAGE.includes('id="appCommandsReset"'), 'Reset to Default button present');
  assert.ok(!PAGE.includes('cmdDetail-'), 'detail renders inline in the clicked row, not a separate card below');
  assert.ok(PAGE.includes('data-cmd-view'), 'per-command View button present');
  assert.ok(PAGE.includes('openCommandDetails'), 'View opens details popup');
  assert.ok(PAGE.includes('cmdPopupCopy'), 'popup contains Copy command button');
  assert.ok(PAGE.includes('Active in commands'), 'left box = active commands');
  assert.ok(PAGE.includes('Available to add'), 'left box = available commands');
  assert.ok(PAGE.indexOf('<b>Available to add</b>') < PAGE.indexOf('<b>Active in commands</b>'), 'available box is LEFT, active box is RIGHT for every adapter');
  assert.ok(PAGE.includes('id="appNavHighlightSel"'), 'menu highlight toggle present in App Settings');
  assert.ok(PAGE.includes('NAV_HIGHLIGHT_MODE'), 'scrollspy respects nav highlight mode');
  assert.ok(PAGE.includes("appNavHighlightSel').addEventListener('change'"), 'menu highlight applies immediately on change');
  assert.ok(PAGE.includes('rememberNavHighlight'), 'mode remembered instantly (localStorage) before API confirms');
  assert.ok(PAGE.includes('function uiConfirm('), 'themed confirm popup helper present');
  assert.ok(!PAGE.includes('!confirm('), 'no native browser confirm() dialogs remain');
  assert.ok(PAGE.includes('id="sec-advanced-stats"'), 'Advanced Stats right-side section present');
  assert.ok(PAGE.includes('loadAdvancedStatsSection'), 'section loader present');
  assert.ok(PAGE.includes("buildStatsHtml(tokens,adv,'sec')"), 'section renders stats with prefixed ids (no modal id clash)');
  assert.ok(PAGE.includes("goSection('sec-advanced-stats')"), 'Advanced Stats always opens as right-side section (no popup in either nav mode)');
  assert.ok(!PAGE.includes('advRefreshSecBtn'), 'no duplicate Refresh/Clear buttons in section header');
  assert.ok(PAGE.includes("badge.style.float='right'"), 'Operational badge merged into the New-to-this help bar');
  assert.ok(PAGE.includes('nav-lock-sections'), 'lock mode shows only the opened section');
  assert.ok(PAGE.includes('navOpenSectionId'), 'opened section tracked for lock mode');
});
