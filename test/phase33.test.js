'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('adapter manifests API lists own adapters before external/local and Add modal exposes guidance + help', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p33-'));
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
    const cfg = defaultConfig(dir); cfg.audit = { enabled: false }; cfg.adapters = { memory: { enabled: true } };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    const dash = await startDashboard(marina, { port: 0 });
    try {
      const j = await (await fetch(dash.url + '/api/adapters/manifests')).json();
      assert.equal(j.ok, true);
      const types = j.manifests.map((m) => m.type);
      const firstExternal = types.indexOf(types.find((t) => t !== 'own'));
      assert.ok(types.includes('own') && firstExternal > 0, 'own manifests present and first');
      assert.ok(types.slice(0, firstExternal).every((t) => t === 'own'), 'no non-own manifest before own ones');
    } finally { await dash.close(); marina.stop(); }
  } finally { if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome; rmDir(home); }
});

test('dashboard UI: own adapters sorted first, adapter help, env info icon, language dropdown reference note', () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m);
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-p33.js' }));
  for (const needle of [
    'function adapterRank(', 'own adapters always first',
    'id="adapterHelpBtn"', 'function openAdapterHelpModal(', 'How to add adapters in Marina',
    '<optgroup label="Own adapters', '<optgroup label="Other adapters',
    'marina install-adapters', 'config-defined', 'local-custom',
    'data-act="env-info"', 'class="info-btn"', 'function openEnvInfo(', 'Format — ', 'Expected format:',
    '<select id="langNameInput"', "openModal('Add Language Server'", 'What happens when you add it?',
    'No dependencies are downloaded and no external language server is started', 'reference hint for agents',
  ]) assert.ok(html.includes(needle), 'p33 UI missing ' + needle);
  assert.ok(!m[1].includes('Note that this may download some dependencies needed for the language server'), 'old dependency note removed');
});
