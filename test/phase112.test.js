'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sdk = require('../src/pluginSdk');
const ecosystem = require('../src/ecosystem');
const bundles = require('../src/bundles');
const { Marina } = require('../src/router');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
const FAKE_MCP = path.join(__dirname, '..', 'fixtures', 'fake-mcp-server.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function withHome(home, fn) { const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home; try { return fn(); } finally { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; } }
function parseMcp(res) { assert.ok(res && res.content && res.content[0]); return { isError: !!res.isError, body: JSON.parse(res.content[0].text) }; }

test('plugin SDK + ecosystem catalog: validation, scaffold, local add/show/search/remove, stats and built-in validation', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p112a-'));
  try {
    const tool = sdk.defineTool({ name: 'echo_text', description: 'Echo text', inputSchema: { type: 'object', properties: {} }, handler: async (a) => a });
    assert.equal(tool.name, 'echo_text');
    assert.throws(() => sdk.defineTool({ name: 'Bad-Name', description: 'x', handler() {} }), /invalid tool name/i);
    const adapter = sdk.defineAdapter({ id: 'demo-own', name: 'Demo', tools: [tool], prompts: () => [{ name: 'p', description: 'p' }] });
    assert.equal(sdk.validateAdapter(adapter).ok, true);
    assert.equal(sdk.testAdapter(adapter).ok, true);
    assert.equal(sdk.validateAdapter({ id: '', tools: [{ name: 'x', description: '', handler: 1 }] }).ok, false);

    const scaffold = sdk.scaffoldAdapterProject({ id: 'demo-mcp', name: 'Demo MCP', type: 'external-npm', pkg: '@example/demo-mcp', version: '1.2.3', env: ['DEMO_TOKEN?'], homepage: 'https://example.test/demo', tags: ['demo', 'testing'], author: 'Tester' });
    assert.equal(scaffold.manifest.id, 'demo-mcp');
    assert.equal(scaffold.manifest.defaultEnabled, false);
    assert.equal(scaffold.manifest.source.pkg, '@example/demo-mcp');
    assert.ok(scaffold.manifest.launch.args.includes('-y'));
    assert.ok(scaffold.manifest.launch.args.some((x) => x.includes('@example/demo-mcp@1.2.3')));
    assert.ok(scaffold.files['manifest.json'] && scaffold.files['README.md'] && scaffold.files['package.json']);
    assert.ok(Object.keys(scaffold.files).some((f) => /^test\/.*_manifest\.test\.js$/.test(f)));
    assert.equal(sdk.validateManifest(scaffold.manifest).ok, true);

    assert.equal(sdk.validateManifest({ id: 'bad', name: 'x', type: 'own', source: { license: 'MIT' }, launch: { command: 'builtin', args: [] }, distribution: 'own', risk: 'low', defaultEnabled: true }).ok, true);
    assert.equal(sdk.validateManifest({ id: 'gpl-bad', name: 'x', type: 'external-pypi', source: { license: 'GPL-3.0-or-later', pkg: 'x' }, launch: { command: 'uvx', args: [] }, distribution: 'upstream-gpl-DO-NOT-BUNDLE', risk: 'low', defaultEnabled: true }).ok, false);
    assert.equal(sdk.validateManifest({ id: 'remote-no-url', name: 'x', type: 'remote-http', source: { license: 'MIT' }, launch: { command: 'remote', args: [] }, defaultEnabled: false }).ok, false);
    assert.equal(sdk.validateManifest({ id: 'future', name: 'x', type: 'own', source: { license: 'MIT' }, launch: { command: 'builtin', args: [] }, minMarinaVersion: '99.0.0' }).ok, false);
    assert.equal(sdk.validateManifest({ id: 'bad-env', name: 'x', type: 'external-npm', source: { license: 'MIT', pkg: 'p' }, launch: { command: 'npx', args: [] }, env: ['bad-var'], defaultEnabled: false }).ok, false);

    const result = withHome(home, async () => {
      const stats0 = ecosystem.catalogStats({});
      assert.equal(stats0.ok, true);
      assert.equal(stats0.total, 58);
      assert.equal(stats0.invalid, 0);
      assert.ok(stats0.byTier.own >= 34);
      assert.equal(stats0.gpl, 0, 'no GPL adapter manifests ship with Marina');
      const search = ecosystem.listCatalog({ query: 'lsp' });
      assert.ok(search.entries.some((e) => e.id === 'lsp' && e.tier === 'own'));
      const gh = ecosystem.inspectCatalogEntry('github');
      assert.equal(gh.tier, 'own');
      assert.equal(gh.installedState, 'builtin');
      assert.match(gh.installHint, /built in/);

      const manifestFile = path.join(home, 'demo-mcp.json');
      fs.writeFileSync(manifestFile, JSON.stringify(scaffold.manifest, null, 2));
      const added = ecosystem.addLocalManifest(manifestFile, { tier: 'community', publisher: 'Tester' });
      assert.equal(added.id, 'demo-mcp');
      assert.equal(added.tier, 'community');
      assert.ok(fs.existsSync(added.path));
      assert.throws(() => ecosystem.addLocalManifest(manifestFile), /already exists/);
      assert.throws(() => ecosystem.addLocalManifest({ ...scaffold.manifest, id: 'github' }), /built-in adapter id/);
      const entry = ecosystem.inspectCatalogEntry('demo-mcp');
      assert.equal(entry.local, true);
      assert.equal(entry.tier, 'community');
      assert.equal(entry.valid, true);
      assert.equal(entry.publisher, 'Tester');
      const listed = ecosystem.listCatalog({ tier: 'community', query: 'demo' });
      assert.equal(listed.entries.length, 1);
      assert.equal(listed.entries[0].id, 'demo-mcp');
      const stats1 = ecosystem.catalogStats({});
      assert.equal(stats1.local, 1);
      assert.equal(stats1.total, 59);
      const val = ecosystem.validateCatalog({});
      assert.equal(val.ok, true);
      assert.equal(val.checked, 59);
      assert.throws(() => ecosystem.removeLocalManifest('github'), /cannot remove built-in/);
      const removed = ecosystem.removeLocalManifest('demo-mcp');
      assert.equal(removed.removed, 'demo-mcp');
      assert.equal(ecosystem.catalogStats({}).local, 0);
      return true;
    });
    await result;
  } finally {
    rmDir(home);
  }
});

test('user catalog manifests load in Marina router and can launch an adapter', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p112b-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    const manifest = {
      id: 'local-fake', name: 'Local Fake Adapter', type: 'external-npm',
      source: { license: 'MIT', pkg: 'local-fake-mcp', version: '1.0.0' },
      launch: { command: process.execPath, args: [FAKE_MCP] },
      env: [], risk: 'low', distribution: 'upstream-mit', defaultEnabled: false, notes: 'test user catalog manifest',
    };
    const added = ecosystem.addLocalManifest(manifest, { tier: 'community' });
    assert.equal(added.id, 'local-fake');
    const marina = new Marina({ version: 1, projectDir: home, mode: 'editing', adapters: { 'local-fake': { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { projectDir: home, marinaHome: home, log: () => {} });
    await marina.init();
    try {
      assert.ok(marina.manifests.has('local-fake'));
      const st = marina.status().find((a) => a.id === 'local-fake');
      assert.equal(st.status, 'ready');
      const tools = marina.listTools().map((t) => t.name);
      assert.ok(tools.some((n) => n.endsWith('echo')), 'fake MCP echo tool exposed: ' + tools.filter((n) => n.includes('local_fake')).join(','));
      const rawCall = await marina.call(tools.find((n) => n.endsWith('echo')), { text: 'catalog' });
      assert.ok(!rawCall.isError);
      assert.match(rawCall.content[0].text, /echo:catalog/);
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});

test('portable profile bundles: secret-free export, hash verify, preview + apply import preserving local secrets', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p112c-'));
  try {
    const projectDir = path.join(root, 'proj'); fs.mkdirSync(projectDir, { recursive: true });
    const sourceConfig = {
      version: 1, projectDir, mode: 'editing', context: 'opencode-full',
      adapters: {
        filesystem: { enabled: true, roots: [projectDir], allowWrite: true },
        github: { enabled: true, envVars: { GITHUB_PERSONAL_ACCESS_TOKEN: 'super-secret-token' }, headers: { Authorization: 'Bearer secret' }, url: 'https://api.example.test/?token=secret' },
        'remote-x': { enabled: false, url: 'https://user:pass@example.test/mcp', envVars: { X_KEY: 'secret' } },
      },
      policy: { default: 'deny', perTool: { 'filesystem_write_file': { action: 'allow' } } },
      tools: { disabled: ['git_own_commit'] },
      prompts: { disabled: ['memory_recall'], enabled: [] },
      dashboard: { autoOpen: false, popup: true, navHighlight: 'scroll', host: '127.0.0.1', port: 4310 },
      languageServers: ['typescript'], fileEncoding: 'utf-8',
    };
    const bundle = bundles.buildBundle({ config: sourceConfig, name: 'Team Profile', version: '1.2.0', description: 'Portable team profile', author: 'Team', tags: ['team', 'typescript'] });
    assert.equal(bundle.schema, 'marina.bundle/v1');
    assert.ok(bundle.contentHash);
    const raw = JSON.stringify(bundle);
    assert.ok(!raw.includes('super-secret-token'));
    assert.ok(!raw.includes('Bearer secret'));
    assert.ok(!raw.includes('user:pass'));
    assert.ok(!raw.includes('secret'));
    assert.deepEqual(bundle.profile.adapters.filesystem.roots, ['${PROJECT_DIR}']);
    assert.equal(bundle.profile.adapters.github.envVars, undefined);
    assert.equal(bundle.profile.adapters.github.headers, undefined);
    assert.equal(bundle.profile.adapters.github.url, undefined);
    assert.equal(bundle.profile.dashboard.host, undefined);
    assert.equal(bundle.profile.dashboard.port, undefined);
    assert.equal(bundle.profile.policy.default, 'deny');

    const out = path.join(root, 'team.marinabundle.json');
    const exp = bundles.exportBundle(sourceConfig, out, { name: 'Team Profile', version: '1.2.0', force: true });
    assert.equal(exp.ok, true);
    assert.ok(fs.existsSync(out));
    assert.throws(() => bundles.exportBundle(sourceConfig, out, { name: 'Again' }), /already exists/);
    const insp = bundles.inspectBundle(out);
    assert.equal(insp.ok, true);
    assert.equal(insp.hashVerified, true);
    assert.equal(insp.bundle.id, 'team-profile');
    assert.equal(insp.profileSummary.adapters.total, 3);
    assert.ok(insp.profileSummary.adapters.enabled.includes('github'));
    assert.equal(insp.profileSummary.mode, 'editing');

    const tampered = JSON.parse(fs.readFileSync(out, 'utf8'));
    tampered.profile.mode = 'planning';
    assert.equal(bundles.validateBundle(tampered).ok, false);
    assert.match(bundles.validateBundle(tampered).errors.join(' '), /contentHash mismatch/);
    await assert.rejects(async () => bundles.importBundle(tampered), /invalid bundle/);

    const secretBundle = bundles.buildBundle({ config: { projectDir, adapters: {} } });
    secretBundle.profile.adapters.bad = { enabled: true, envVars: { TOKEN: 'x' } };
    secretBundle.contentHash = bundles.hashOf({ schema: secretBundle.schema, kind: secretBundle.kind, id: secretBundle.id, name: secretBundle.name, version: secretBundle.version, profile: secretBundle.profile });
    assert.equal(bundles.validateBundle(secretBundle).ok, false);
    assert.match(bundles.validateBundle(secretBundle).errors.join(' '), /secret-bearing adapter field/);

    // Import preview into a target config with local secrets; apply merges safe profile fields only.
    const targetProject = path.join(root, 'target'); fs.mkdirSync(targetProject, { recursive: true });
    const targetCfgPath = path.join(root, 'marina.config.json');
    const targetConfig = {
      version: 1, projectDir: targetProject, mode: 'interactive',
      adapters: { github: { enabled: false, envVars: { GITHUB_PERSONAL_ACCESS_TOKEN: 'target-secret' } }, custom: { enabled: true, envVars: { KEEP: 'yes' } } },
    };
    fs.writeFileSync(targetCfgPath, JSON.stringify(targetConfig, null, 2));
    const preview = bundles.importBundle(out, { configPath: targetCfgPath, projectDir: targetProject });
    assert.equal(preview.ok, true);
    assert.equal(preview.applied, false);
    assert.equal(preview.dryRun, true);
    assert.ok(preview.changes.adapters.some((a) => a.id === 'github'));
    assert.ok(preview.changes.adapters.some((a) => a.id === 'remote-x'));
    assert.equal(JSON.parse(fs.readFileSync(targetCfgPath, 'utf8')).mode, 'interactive', 'preview does not write config');

    const applied = bundles.importBundle(out, { configPath: targetCfgPath, projectDir: targetProject, apply: true });
    assert.equal(applied.ok, true);
    assert.equal(applied.applied, true);
    const saved = JSON.parse(fs.readFileSync(targetCfgPath, 'utf8'));
    assert.equal(saved.mode, 'editing');
    assert.equal(saved.context, 'opencode-full');
    assert.equal(saved.adapters.github.enabled, true);
    assert.equal(saved.adapters.github.envVars.GITHUB_PERSONAL_ACCESS_TOKEN, 'target-secret', 'existing secrets preserved');
    assert.ok(saved.adapters.github.roots === undefined);
    assert.deepEqual(saved.adapters['remote-x'], { enabled: false });
    assert.equal(saved.adapters.filesystem.roots[0], targetProject, '${PROJECT_DIR} substituted on import');
    assert.equal(saved.adapters.filesystem.allowWrite, true);
    assert.equal(saved.adapters.custom.envVars.KEEP, 'yes');
    assert.equal(saved.dashboard.host, undefined);
    assert.equal(saved.dashboard.navHighlight, 'scroll');
    assert.ok(fs.existsSync(targetCfgPath + '.bak'));
  } finally {
    rmDir(root);
  }
});

test('CLI ecosystem commands: catalog/ecosystem/adapter/bundle', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p112d-'));
  const home = path.join(root, 'home'); const proj = path.join(root, 'proj'); fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(proj, { recursive: true });
  const env = { ...process.env, MARINA_HOME: home };
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: proj, env, encoding: 'utf8', timeout: 30000 });
  try {
    const list = run(['catalog', 'search', 'lsp', '--json']);
    assert.equal(list.status, 0, list.stderr);
    const parsed = JSON.parse(list.stdout);
    assert.ok(parsed.entries.some((e) => e.id === 'lsp'));

    const eco = run(['ecosystem', '--json']);
    assert.equal(eco.status, 0, eco.stderr);
    const es = JSON.parse(eco.stdout);
    assert.equal(es.ok, true);
    assert.equal(es.total, 58);

    const scaffoldDir = path.join(root, 'scaffold');
    const sc = run(['adapter', 'new', 'cli-demo', '--type', 'external-npm', '--pkg', '@example/cli-demo', '--out', scaffoldDir]);
    assert.equal(sc.status, 0, sc.stderr);
    assert.ok(fs.existsSync(path.join(scaffoldDir, 'manifest.json')));
    assert.ok(fs.existsSync(path.join(scaffoldDir, 'README.md')));
    const val = run(['adapter', 'validate', path.join(scaffoldDir, 'manifest.json')]);
    assert.equal(val.status, 0, val.stderr);
    assert.match(val.stdout, /valid/);

    const add = run(['catalog', 'add', path.join(scaffoldDir, 'manifest.json')]);
    assert.equal(add.status, 0, add.stderr);
    assert.ok(fs.existsSync(path.join(home, 'catalog', 'manifests', 'cli-demo.json')));
    const show = run(['catalog', 'show', 'cli-demo', '--json']);
    assert.equal(show.status, 0, show.stderr);
    assert.equal(JSON.parse(show.stdout).id, 'cli-demo');
    const rem = run(['catalog', 'remove', 'cli-demo']);
    assert.equal(rem.status, 0, rem.stderr);

    // Bundle CLI with a tiny config
    const cfg = { version: 1, projectDir: proj, mode: 'editing', adapters: { filesystem: { enabled: true, roots: [proj] }, github: { enabled: false, envVars: { TOKEN: 's3' } } } };
    fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(cfg, null, 2));
    const bundleFile = path.join(root, 'p.json');
    const be = run(['bundle', 'export', bundleFile, '--name', 'CLI Profile', '--force']);
    assert.equal(be.status, 0, be.stderr);
    const bi = run(['bundle', 'inspect', bundleFile, '--json']);
    assert.equal(bi.status, 0, bi.stderr);
    assert.equal(JSON.parse(bi.stdout).hashVerified, true);
    const cfg2 = JSON.parse(fs.readFileSync(path.join(proj, 'marina.config.json'), 'utf8')); cfg2.mode = 'planning'; fs.writeFileSync(path.join(proj, 'marina.config.json'), JSON.stringify(cfg2, null, 2));
    const impPreview = run(['bundle', 'import', bundleFile]);
    assert.equal(impPreview.status, 0, impPreview.stderr);
    assert.match(impPreview.stdout, /preview/);
    const impApply = run(['bundle', 'import', bundleFile, '--apply']);
    assert.equal(impApply.status, 0, impApply.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(proj, 'marina.config.json'), 'utf8')).mode, 'editing');
  } finally {
    rmDir(root);
  }
});
