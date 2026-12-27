'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const { PAGE } = require('../src/dashboardPage');
const packs = require('../src/packs');
const signing = require('../src/signing');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('dashboard Ecosystem section: CSP-safe markup/script + live ecosystem, packs, trust and integrity APIs', async () => {
  const html = String(PAGE);
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(m, 'inline dashboard script present');
  assert.doesNotThrow(() => new vm.Script(m[1], { filename: 'dashboard-inline-p120.js' }), 'dashboard inline script must parse');
  assert.ok(html.includes('id="sec-ecosystem"'), 'ecosystem section present');
  assert.ok(html.includes('href="#sec-ecosystem"'), 'ecosystem nav link present');
  for (const id of ['ecoSummaryBadge', 'ecoRefresh', 'ecoValidateBtn', 'ecoKpiCatalog', 'ecoKpiSigned', 'ecoKpiPacks', 'ecoKpiKeys', 'ecoCatalogSearch', 'ecoSigFilter', 'ecoTierFilter', 'ecoCatalogCount', 'ecoCatalogTable', 'ecoPacksTable', 'ecoKeysTable']) {
    assert.ok(html.includes('id="' + id + '"'), 'missing ecosystem element ' + id);
  }
  for (const marker of ['loadEcosystem', '/api/ecosystem', '/api/catalog', '/api/catalog/validate', '/api/packs', '/api/ecosystem/trusted-keys', 'data-act="eco-pack-verify"', 'data-act="eco-catalog-detail"']) {
    assert.ok(html.includes(marker), 'missing dashboard ecosystem wiring: ' + marker);
  }
  // New buttons must be wired via delegation/listeners, never inline handlers.
  assert.ok(!/id="ecoRefresh"[^>]*onclick=/.test(html));
  assert.ok(!/id="ecoValidateBtn"[^>]*onclick=/.test(html));
  assert.equal((html.match(/`/g) || []).length, 0, 'dashboard template must not contain literal backticks');
  assert.equal((html.match(/\$\{/g) || []).length, 0, 'dashboard template must not contain template interpolation');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p120-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const home = path.join(root, 'home'); fs.mkdirSync(home, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const cfgPath = path.join(dir, 'marina.config.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 }, adapters: {}, policy: { default: 'allow', perTool: {} } }, null, 2));
  let dash; let marina;
  try {
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team', publisher: 'Marina Team' });
    const pack = packs.buildPack({
      id: 'dashboard-pack', name: 'Dashboard Pack', version: '1.0.0', author: 'Marina Team',
      items: [
        { type: 'skill', id: 'dash-skill', files: [{ path: 'SKILL.md', content: '---\nname: dash-skill\ndescription: Dashboard pack skill\n---\n\n# Skill\n' }] },
        { type: 'prompt', id: 'dash_prompt', template: 'Hello {{x}}', arguments: [{ name: 'x', description: 'X' }] },
      ],
    });
    const signedPack = packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' });
    packs.installPack(signedPack, { home });

    marina = new Marina(JSON.parse(fs.readFileSync(cfgPath, 'utf8')), { projectDir: dir, configPath: cfgPath, log: () => {} });
    await marina.init();
    dash = await startDashboard(marina, { port: 0 });

    const eco = await (await fetch(dash.url + '/api/ecosystem')).json();
    assert.equal(eco.ok, true);
    assert.equal(eco.counts.packs, 1);
    assert.ok(eco.catalog.total >= 1);
    assert.equal(typeof eco.catalog.signed, 'number');
    assert.equal(typeof eco.catalog.bySignature, 'object');

    const catalog = await (await fetch(dash.url + '/api/catalog?q=lsp')).json();
    const lsp = catalog.entries.find((e) => e.id === 'lsp');
    assert.ok(lsp);
    assert.equal(lsp.tier, 'own');
    assert.equal(lsp.signed, true);
    assert.equal(lsp.trusted, true);
    assert.equal(lsp.signatureStatus, 'trusted');
    const validated = await (await fetch(dash.url + '/api/catalog/validate')).json();
    assert.equal(validated.ok, true);

    const list = await (await fetch(dash.url + '/api/packs')).json();
    assert.equal(list.ok, true);
    assert.equal(list.total, 1);
    assert.equal(list.packs[0].id, 'dashboard-pack');
    assert.equal(list.packs[0].signatureStatus, 'trusted');

    const detail = await (await fetch(dash.url + '/api/packs/dashboard-pack')).json();
    assert.equal(detail.ok, true);
    assert.equal(detail.pack.id, 'dashboard-pack');
    assert.equal(detail.verification.ok, true, JSON.stringify(detail.verification.errors));
    assert.equal(detail.verification.signatureStatus, 'trusted');

    const keys = await (await fetch(dash.url + '/api/ecosystem/trusted-keys')).json();
    assert.equal(keys.ok, true);
    assert.ok(keys.keys.some((k) => k.name === 'Marina Team' && k.builtin === true));

    // Tamper a working file: the same endpoint used by the dashboard Verify button reports drift.
    fs.appendFileSync(path.join(home, 'packs', 'dashboard-pack', 'skills', 'dash-skill', 'SKILL.md'), '\n# drift\n');
    const drifted = await (await fetch(dash.url + '/api/packs/dashboard-pack')).json();
    assert.equal(drifted.ok, true);
    assert.equal(drifted.verification.ok, false);
    assert.deepEqual(drifted.verification.modified, ['skills/dash-skill/SKILL.md']);

    const missing = await fetch(dash.url + '/api/packs/no-such-pack');
    assert.equal(missing.status, 404);
    const badId = await fetch(dash.url + '/api/packs/..%2Fescape');
    assert.equal(badId.status, 400);
  } finally {
    if (dash && dash.close) { try { await dash.close(); } catch (_) { /* ignore */ } }
    if (marina) { try { marina.stop(); } catch (_) { /* ignore */ } }
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});
