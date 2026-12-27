'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const bundles = require('../src/bundles');
const { validateConfig } = require('../src/config');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('portable bundles: top-level bundle target exported, sanitized, flattened into catalog.bundle on import', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p131-'));
  const srcDir = path.join(root, 'src'); const targetDir = path.join(root, 'target');
  fs.mkdirSync(srcDir, { recursive: true }); fs.mkdirSync(targetDir, { recursive: true });
  try {
    // Source config carries a legacy top-level bundle target plus catalog settings.
    const source = {
      version: 1, projectDir: srcDir, mode: 'editing',
      adapters: { filesystem: { enabled: true, roots: [srcDir] } },
      catalog: {
        allowRemote: false, remoteUrl: 'https://catalog.example.test/c.json',
        bundle: {
          version: 1, projectDir: srcDir, mode: 'planning',
          adapters: {
            lsp: { enabled: true, allowWrite: false, token: 'MUST_NOT_LEAK' },
            filesystem: { enabled: true, roots: [srcDir], envVars: { KEY: 'secret' } },
          },
          policy: { default: 'ask', perTool: { shell: 'deny' } },
          dashboard: { theme: 'dark' },
        },
      },
    };
    const bundle = bundles.buildBundle({ config: source, name: 'Bundle Target Profile', author: 'Marina Team' });
    const raw = JSON.stringify(bundle);
    assert.ok(!raw.includes('MUST_NOT_LEAK'), 'secret-bearing adapter field stripped from bundle target');
    assert.ok(!raw.includes('"secret"'), 'envVars stripped from bundle target');
    const target = bundle.profile.catalog.bundle;
    assert.ok(target, 'catalog.bundle present in exported profile');
    assert.equal(target.mode, 'planning');
    assert.equal(target.policy.default, 'ask');
    assert.equal(target.adapters.lsp.enabled, true);
    assert.equal(target.adapters.lsp.allowWrite, false);
    assert.equal(target.adapters.lsp.token, undefined);
    assert.equal(target.adapters.filesystem.envVars, undefined);
    assert.deepEqual(target.adapters.filesystem.roots, ['${PROJECT_DIR}'], 'paths inside bundle target use ${PROJECT_DIR}');
    assert.equal(bundle.profile.catalog.allowRemote, false);
    assert.equal(bundle.profile.catalog.remoteUrl, 'https://catalog.example.test/c.json');

    const insp = bundles.inspectBundle(bundle);
    assert.equal(insp.ok, true, JSON.stringify(insp.errors));
    assert.equal(insp.hashVerified, true);
    assert.equal(insp.profileSummary.catalog.bundle.adapters, 2);
    assert.equal(insp.profileSummary.catalog.bundle.mode, 'planning');

    // A legacy config with bundle at top level (and no catalog.bundle) also exports it into profile.catalog.bundle.
    const legacy = {
      version: 1, projectDir: srcDir,
      adapters: {},
      bundle: { version: 1, projectDir: srcDir, mode: 'interactive', adapters: { memory: { enabled: true } } },
    };
    const legacyBundle = bundles.buildBundle({ config: legacy, name: 'Legacy Bundle Target' });
    assert.ok(legacyBundle.profile.catalog && legacyBundle.profile.catalog.bundle, 'top-level bundle exported as catalog.bundle');
    assert.equal(legacyBundle.profile.catalog.bundle.mode, 'interactive');
    assert.equal(bundles.inspectBundle(legacyBundle).profileSummary.catalog.bundle.adapters, 1);

    // Merging into a config with legacy top-level bundle flattens it into catalog.bundle, removing the top-level key.
    const current = {
      version: 1, projectDir: targetDir, adapters: {},
      bundle: { version: 1, projectDir: targetDir, adapters: { old: { enabled: true } } },
      catalog: { remoteCacheTtlMs: 600000 },
    };
    const merged = bundles.mergeProfileIntoConfig(current, bundle, { projectDir: targetDir });
    assert.equal(merged.config.bundle, undefined, 'legacy top-level bundle removed after flattening');
    assert.ok(merged.config.catalog.bundle, 'catalog.bundle present');
    assert.equal(merged.config.catalog.bundle.mode, 'planning');
    assert.deepEqual(merged.config.catalog.bundle.adapters.filesystem.roots, [targetDir], '${PROJECT_DIR} substituted into target project');
    assert.ok(!JSON.stringify(merged.config).includes('MUST_NOT_LEAK'));
    assert.ok(merged.changes.topLevel.includes('catalog'));
    assert.ok(merged.changes.topLevel.includes('bundle'));
    const v = validateConfig(merged.config);
    assert.equal(v.ok, true, JSON.stringify(v.errors));

    // Import with apply writes flattened config to disk and validates.
    const cfgPath = path.join(targetDir, 'marina.config.json');
    fs.writeFileSync(cfgPath, JSON.stringify(current, null, 2));
    const preview = bundles.importBundle(bundle, { configPath: cfgPath, projectDir: targetDir });
    assert.equal(preview.ok, true, JSON.stringify(preview.errors));
    assert.equal(preview.applied, false);
    const applied = bundles.importBundle(bundle, { configPath: cfgPath, projectDir: targetDir, apply: true });
    assert.equal(applied.ok, true, JSON.stringify(applied.errors));
    assert.equal(applied.applied, true);
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(onDisk.bundle, undefined);
    assert.equal(onDisk.catalog.bundle.mode, 'planning');
    assert.deepEqual(onDisk.catalog.bundle.adapters.filesystem.roots, [targetDir]);
    assert.equal(validateConfig(onDisk).ok, true);

    // Secret-bearing bundle target adapters are rejected at validation.
    const evil = JSON.parse(JSON.stringify(bundle));
    evil.profile.catalog.bundle.adapters.lsp.token = 'leak';
    evil.contentHash = bundles.bundleContentHash(evil);
    const ve = bundles.validateBundle(evil);
    assert.equal(ve.ok, false);
    assert.match(ve.errors.join(' '), /secret-bearing bundle-target adapter field/);

    // Round-trip export/import with legacy top-level bundle source.
    const outFile = path.join(root, 'legacy-bundle.json');
    const exp = bundles.exportBundle(legacy, outFile, { name: 'Legacy Export' });
    assert.equal(exp.ok, true);
    const back = bundles.inspectBundle(outFile);
    assert.equal(back.ok, true);
    assert.equal(back.profileSummary.catalog.bundle.mode, 'interactive');
  } finally {
    rmDir(root);
  }
});
