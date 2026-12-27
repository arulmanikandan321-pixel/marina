'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { envRequirements } = require('../src/secrets');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('envRequirements reports optional/source metadata; envStatus marks connected external adapters and keeps own token requirements not set', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p39-'));
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const prevKey = process.env.MARINA_P39_PROCESS_TOKEN;
  delete process.env.MARINA_P39_PROCESS_TOKEN;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const adaptersDir = path.join(home, 'adapters'); fs.mkdirSync(adaptersDir, { recursive: true });
  const repoAdapters = path.join(__dirname, '..', 'adapters');
  for (const f of fs.readdirSync(repoAdapters)) if (f.endsWith('.json')) fs.copyFileSync(path.join(repoAdapters, f), path.join(adaptersDir, f));
  const fakeManifest = {
    id: 'fakeenv', name: 'Fake Env Adapter', type: 'external-pypi',
    source: { pkg: 'fake-env', version: '0.0.1', license: 'MIT', repo: 'https://example.test/fake' },
    launch: { command: process.execPath, args: [path.join(__dirname, '..', 'fixtures', 'fake-mcp-server.js')] },
    env: ['FAKE_OPTIONAL?', 'FAKE_KEY'], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false, notes: 'test',
  };
  fs.writeFileSync(path.join(adaptersDir, 'fakeenv.json'), JSON.stringify(fakeManifest));
  // Unit metadata: optional + sources.
  const reqs = envRequirements(
    { env: ['A_TOKEN?', 'B_TOKEN', 'C_TOKEN', 'D_TOKEN'] },
    { envNames: ['E_NAME', 'C_TOKEN'], envVars: { A_TOKEN: 'x' } },
    { B_TOKEN: 'y', C_TOKEN: 'from-secret' },
  );
  assert.deepEqual(reqs.find((r) => r.name === 'A_TOKEN'), { name: 'A_TOKEN', optional: true, set: true, source: 'adapter' });
  assert.deepEqual(reqs.find((r) => r.name === 'B_TOKEN'), { name: 'B_TOKEN', optional: false, set: true, source: 'secret-file' });
  assert.deepEqual(reqs.find((r) => r.name === 'C_TOKEN'), { name: 'C_TOKEN', optional: false, set: true, source: 'secret-file' });
  assert.deepEqual(reqs.find((r) => r.name === 'D_TOKEN'), { name: 'D_TOKEN', optional: false, set: false, source: null });
  assert.equal(reqs.find((r) => r.name === 'E_NAME').set, false);
  assert.equal(reqs.length, 5, 'duplicate config env name declares once');

  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: {
      fakeenv: { enabled: true },
      'figma-own': { enabled: true },
      'stripe-own': { enabled: true },
      skills: { enabled: true },
    },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, adaptersDir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const env = marina.envStatus();
    const byId = Object.fromEntries(env.map((a) => [a.id, a]));
    assert.equal(byId.fakeenv.connected, true);
    assert.equal(byId.fakeenv.own, false);
    const opt = byId.fakeenv.requires.find((r) => r.name === 'FAKE_OPTIONAL');
    const key = byId.fakeenv.requires.find((r) => r.name === 'FAKE_KEY');
    assert.deepEqual(opt, { name: 'FAKE_OPTIONAL', optional: true, set: false, source: null, connected: true });
    assert.deepEqual(key, { name: 'FAKE_KEY', optional: false, set: false, source: null, connected: true });

    const fig = byId['figma-own'].requires.find((r) => r.name === 'FIGMA_ACCESS_TOKEN');
    assert.equal(byId['figma-own'].own, true);
    assert.equal(byId['figma-own'].connected, true, 'own adapter process is ready');
    assert.equal(fig.set, false);
    assert.equal(fig.connected, false, 'own token requirement is not marked connected');
    const stripe = byId['stripe-own'].requires.find((r) => r.name === 'STRIPE_SECRET_KEY');
    assert.equal(stripe.connected, false);

    const api = await (await fetch(dash.url + '/api/secrets')).json();
    const fakeApi = api.env.find((a) => a.id === 'fakeenv');
    assert.equal(fakeApi.requires.find((r) => r.name === 'FAKE_KEY').connected, true);
    const figApi = api.env.find((a) => a.id === 'figma-own');
    assert.equal(figApi.requires.find((r) => r.name === 'FIGMA_ACCESS_TOKEN').connected, false);

    // Set value clears connected -> set, source adapter.
    await marina.updateAdapterConfig('fakeenv', { envVars: { FAKE_KEY: 'secret-value' } });
    const env2 = marina.envStatus();
    const fake2 = env2.find((a) => a.id === 'fakeenv');
    const key2 = fake2.requires.find((r) => r.name === 'FAKE_KEY');
    assert.equal(key2.set, true);
    assert.equal(key2.source, 'adapter');
    assert.equal(key2.connected, false);
    const opt2 = fake2.requires.find((r) => r.name === 'FAKE_OPTIONAL');
    assert.equal(opt2.connected, true, 'remaining unset optional var stays connected');
  } finally {
    await dash.close(); marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    if (prevKey == null) delete process.env.MARINA_P39_PROCESS_TOKEN; else process.env.MARINA_P39_PROCESS_TOKEN = prevKey;
    rmDir(home);
  }
});

test('Environment requirements UI renders connected status, source label, summary count and keeps Set value action', () => {
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-env-connected.js' }));
  for (const needle of [
    'function envRequirementRows(', 'function envSourceText(', 'connectedCount', 'data-env-state',
    'data-connected', 'optional', 'connected', 'adapter connected', 'set value to override',
    'no env · ', 'Set value', 'Update', 'Clear', 'function openEnvInfo(',
  ]) assert.ok(script.includes(needle) || html.includes(needle), 'env connected UI missing ' + needle);

  const fnMatch = html.match(/function envRequirementRows\(env\)\{[\s\S]*?\n\}/);
  assert.ok(fnMatch);
  const ctx = { env: [
    { id: 'ownreq', status: 'ready', own: true, requires: [{ name: 'OWN_TOKEN', set: false, optional: false, connected: false }] },
    { id: 'extready', status: 'ready', own: false, requires: [{ name: 'EXT_KEY', set: false, optional: false, connected: true }, { name: 'EXT_OPT', set: false, optional: true, connected: true }] },
    { id: 'extset', status: 'ready', own: false, requires: [{ name: 'EXT_TOKEN', set: true, optional: false, source: 'adapter', connected: false }] },
    { id: 'noenv', status: 'ready', own: true, requires: [] },
  ] };
  vm.runInNewContext(fnMatch[0] + '; result = envRequirementRows(env);', ctx);
  assert.deepEqual(ctx.result.map((r) => r.adapter + (r.envName ? ':' + r.envName : '') + ':' + r.state), [
    'noenv:none', 'extset:EXT_TOKEN:set', 'extready:EXT_KEY:connected', 'extready:EXT_OPT:connected', 'ownreq:OWN_TOKEN:not-set',
  ]);
  assert.deepEqual(ctx.result.map((r) => r.group), [0, 1, 1, 1, 2]);
});
