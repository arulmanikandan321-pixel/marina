'use strict';
/**
 * Marina Plugin / Adapter SDK (MIT, zero deps).
 * Public contract helpers for authoring clean-room own adapters, external adapter
 * manifests, tests and scaffolded adapter packages. No third-party code required.
 */
const path = require('node:path');
const pkg = require('../package.json');

const ADAPTER_TYPES = ['own', 'external-npm', 'external-pypi', 'remote-http'];
const DISTRIBUTIONS = [
  'own', 'upstream-mit', 'upstream-apache', 'upstream-bsd', 'hosted-terms',
  'upstream-gpl-DO-NOT-BUNDLE', 'upstream-verify',
];
const RISKS = ['low', 'medium', 'high'];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TOOL_RE = /^[a-z][a-z0-9_]{0,63}$/;
const ENV_RE = /^[A-Z][A-Z0-9_]*\??$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

function asObj(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : null; }
function slugify(s) { return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'my-adapter'; }
function snake(s) { return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'adapter'; }
function titleCase(s) { return String(s || '').split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' '); }

function compareVersions(a, b) {
  const pa = String(a || '').replace(/^v/, '').split(/[.-]/).map((x) => Number(x) || 0);
  const pb = String(b || '').replace(/^v/, '').split(/[.-]/).map((x) => Number(x) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

function normalizeSchema(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return { type: 'object', properties: {} };
  return schema;
}

/** Define a validated adapter tool (throws on invalid contract). */
function defineTool(def) {
  if (!asObj(def)) throw new Error('tool definition must be an object');
  const name = String(def.name || '').trim();
  if (!TOOL_RE.test(name)) throw new Error('invalid tool name "' + name + '" (use lowercase snake_case starting with a letter)');
  if (!def.description || typeof def.description !== 'string') throw new Error('tool "' + name + '" requires a description');
  if (typeof def.handler !== 'function') throw new Error('tool "' + name + '" requires a handler function');
  const out = {
    name,
    description: def.description,
    inputSchema: normalizeSchema(def.inputSchema),
    handler: def.handler,
  };
  if (def.readOnly === true) out.readOnly = true;
  if (def.risk && RISKS.includes(def.risk)) out.risk = def.risk;
  return out;
}

/** Validate an in-process adapter object created by an own adapter factory. */
function validateAdapter(adapter) {
  const errors = [];
  const warnings = [];
  if (!asObj(adapter)) return { ok: false, errors: ['adapter must be an object'], warnings };
  const id = String(adapter.id || '').trim();
  if (!id) errors.push('adapter.id is required');
  else if (!/^[a-z0-9][a-z0-9_-]*$/.test(id)) warnings.push('adapter.id should be lowercase letters, digits, hyphen or underscore');
  if (!Array.isArray(adapter.tools) || !adapter.tools.length) errors.push('adapter.tools must be a non-empty array');
  const names = new Set();
  for (const [i, t] of (Array.isArray(adapter.tools) ? adapter.tools : []).entries()) {
    if (!asObj(t)) { errors.push('tools[' + i + '] must be an object'); continue; }
    const tn = String(t.name || '');
    if (!TOOL_RE.test(tn)) errors.push('tools[' + i + '] invalid name: ' + (tn || '(empty)'));
    if (names.has(tn)) errors.push('duplicate tool name: ' + tn);
    names.add(tn);
    if (!t.description || typeof t.description !== 'string') errors.push('tool "' + tn + '" missing description');
    if (typeof t.handler !== 'function') errors.push('tool "' + tn + '" handler must be a function');
    if (t.inputSchema != null && (typeof t.inputSchema !== 'object' || Array.isArray(t.inputSchema))) errors.push('tool "' + tn + '" inputSchema must be an object');
  }
  for (const key of ['prompts', 'resources']) {
    if (adapter[key] != null && typeof adapter[key] !== 'function' && !Array.isArray(adapter[key])) errors.push('adapter.' + key + ' must be an array or function');
  }
  if (adapter.readResource != null && typeof adapter.readResource !== 'function') errors.push('adapter.readResource must be a function');
  if (adapter.getPrompt != null && typeof adapter.getPrompt !== 'function') errors.push('adapter.getPrompt must be a function');
  if (adapter.dispose != null && typeof adapter.dispose !== 'function') warnings.push('adapter.dispose should be a function when present');
  return { ok: errors.length === 0, errors, warnings };
}

/** Build and validate an in-process own adapter descriptor. */
function defineAdapter(def) {
  const adapter = {
    id: String(def && def.id || '').trim(),
    name: String(def && def.name || def && def.id || '').trim(),
    tools: (def && Array.isArray(def.tools) ? def.tools : []).map(defineTool),
  };
  if (def && def.description) adapter.description = String(def.description);
  if (def && def.prompts) adapter.prompts = def.prompts;
  if (def && def.resources) adapter.resources = def.resources;
  if (def && def.readResource) adapter.readResource = def.readResource;
  if (def && def.getPrompt) adapter.getPrompt = def.getPrompt;
  if (def && def.dispose) adapter.dispose = def.dispose;
  const v = validateAdapter(adapter);
  if (!v.ok) throw new Error('invalid adapter: ' + v.errors.join('; '));
  return adapter;
}

/** Static contract test for an adapter instance or descriptor. */
function testAdapter(adapter) {
  const v = validateAdapter(adapter);
  const report = { ok: v.ok, adapter: adapter && adapter.id || null, toolCount: Array.isArray(adapter && adapter.tools) ? adapter.tools.length : 0, errors: v.errors.slice(), warnings: v.warnings.slice(), checked: ['id', 'tools', 'schemas', 'handlers', 'resources', 'prompts'] };
  if (typeof adapter === 'function') report.warnings.push('descriptor is a factory function; call it with config/context to validate an instance');
  return report;
}

/** Validate an adapter manifest (metadata-only, no upstream source bundled). */
function validateManifest(manifest, opts = {}) {
  const errors = [];
  const warnings = [];
  if (!asObj(manifest)) return { ok: false, errors: ['manifest must be a JSON object'], warnings };
  const id = String(manifest.id || '').trim();
  if (!id) errors.push('id is required');
  else if (!ID_RE.test(id)) errors.push('invalid id: use lowercase letters, digits and hyphens');
  if (!manifest.name || typeof manifest.name !== 'string') errors.push('name is required');
  if (!ADAPTER_TYPES.includes(manifest.type)) errors.push('type must be one of: ' + ADAPTER_TYPES.join(', '));
  const source = asObj(manifest.source);
  if (!source) errors.push('source object is required');
  else {
    if (!source.license || typeof source.license !== 'string') errors.push('source.license is required');
    else if (/^UNVERIFIED$/i.test(source.license)) warnings.push('source.license is UNVERIFIED; keep defaultEnabled false until verified');
    if (source.version != null && !SEMVER_RE.test(String(source.version))) warnings.push('source.version should be semver (e.g. 1.2.3)');
    if (manifest.type === 'external-npm' || manifest.type === 'external-pypi') {
      if (!source.pkg) errors.push('source.pkg is required for ' + manifest.type);
    }
    if (manifest.type === 'remote-http' && !source.url && !(manifest.launch && Array.isArray(manifest.launch.args) && manifest.launch.args.length)) {
      errors.push('remote-http manifest requires source.url or launch.args URL');
    }
  }
  if (!manifest.launch || typeof manifest.launch !== 'object' || Array.isArray(manifest.launch)) errors.push('launch object is required');
  else {
    if (!manifest.launch.command || typeof manifest.launch.command !== 'string') errors.push('launch.command is required');
    if (manifest.launch.args != null && (!Array.isArray(manifest.launch.args) || manifest.launch.args.some((x) => typeof x !== 'string'))) errors.push('launch.args must be an array of strings');
    if (manifest.type === 'own' && manifest.launch.command !== 'builtin') warnings.push('own adapters usually use launch.command "builtin"');
    if (manifest.type === 'remote-http' && manifest.launch.command !== 'remote') warnings.push('remote-http adapters usually use launch.command "remote"');
  }
  if (manifest.distribution != null && !DISTRIBUTIONS.includes(manifest.distribution)) errors.push('distribution must be one of: ' + DISTRIBUTIONS.join(', '));
  if (manifest.risk != null && !RISKS.includes(manifest.risk)) errors.push('risk must be low, medium or high');
  if (manifest.env != null) {
    if (!Array.isArray(manifest.env) || manifest.env.some((e) => typeof e !== 'string' || !ENV_RE.test(e))) errors.push('env must be an array of ENV_VAR names (optional trailing ? for optional vars)');
  }
  if (manifest.defaultEnabled != null && typeof manifest.defaultEnabled !== 'boolean') errors.push('defaultEnabled must be boolean');
  if (manifest.type !== 'own' && manifest.defaultEnabled === true) errors.push('non-own adapters must be opt-in (defaultEnabled false)');
  if (manifest.type === 'own' && manifest.distribution && manifest.distribution !== 'own') warnings.push('own adapters should use distribution "own"');
  const licenseStr = String(source && source.license || '');
  if (/GPL/i.test(licenseStr) && manifest.defaultEnabled === true) errors.push('GPL adapters must never be default-enabled or bundled');
  if (/GPL/i.test(licenseStr) && manifest.distribution && !/GPL/i.test(manifest.distribution)) warnings.push('GPL license should pair with distribution upstream-gpl-DO-NOT-BUNDLE');
  if (manifest.distribution === 'upstream-gpl-DO-NOT-BUNDLE' && !/GPL/i.test(licenseStr) && licenseStr !== 'UNVERIFIED') warnings.push('GPL distribution label with non-GPL license');
  if (manifest.minMarinaVersion) {
    if (!SEMVER_RE.test(String(manifest.minMarinaVersion))) errors.push('minMarinaVersion must be semver');
    else if (compareVersions(pkg.version, manifest.minMarinaVersion) < 0) errors.push('requires Marina >= ' + manifest.minMarinaVersion + ' (current ' + pkg.version + ')');
  }
  if (manifest.homepage != null && !/^https?:\/\//i.test(String(manifest.homepage))) warnings.push('homepage should be an http(s) URL');
  if (manifest.tags != null && (!Array.isArray(manifest.tags) || manifest.tags.some((t) => typeof t !== 'string'))) errors.push('tags must be an array of strings');
  if (manifest.notes != null && typeof manifest.notes !== 'string') errors.push('notes must be a string');
  const known = new Set(['id', 'name', 'type', 'source', 'launch', 'env', 'risk', 'distribution', 'defaultEnabled', 'notes', 'homepage', 'tags', 'author', 'minMarinaVersion', 'catalog', 'icon', 'signatures']);
  if (manifest.signatures != null) {
    if (!Array.isArray(manifest.signatures)) errors.push('signatures must be an array');
    else {
      if (manifest.signatures.length > 8) errors.push('signatures must contain at most 8 entries');
      for (const [i, sig] of manifest.signatures.slice(0, 8).entries()) {
        if (!asObj(sig)) { errors.push('signatures[' + i + '] must be an object'); continue; }
        if (sig.algorithm !== 'ed25519') errors.push('signatures[' + i + '].algorithm must be ed25519');
        if (typeof sig.keyId !== 'string' || !/^ed25519:[a-f0-9]{32}$/.test(sig.keyId)) errors.push('signatures[' + i + '].keyId must be ed25519:<32 hex>');
        if (typeof sig.value !== 'string' || !/^[A-Za-z0-9+/]+=*$/.test(sig.value) || sig.value.length > 200) errors.push('signatures[' + i + '].value must be base64');
        if (sig.signedAt != null && typeof sig.signedAt !== 'string') errors.push('signatures[' + i + '].signedAt must be a string');
      }
    }
  }
  for (const k of Object.keys(manifest)) if (!known.has(k)) warnings.push('unknown manifest field: ' + k);
  if (opts.requireMetadata === true) {
    if (!manifest.homepage) warnings.push('missing homepage metadata');
    if (!Array.isArray(manifest.tags) || !manifest.tags.length) warnings.push('missing tags metadata');
  }
  return { ok: errors.length === 0, errors, warnings };
}

function distributionForLicense(license) {
  const l = String(license || 'MIT').toLowerCase();
  if (/gpl/.test(l)) return 'upstream-gpl-DO-NOT-BUNDLE';
  if (/apache/.test(l)) return 'upstream-apache';
  if (/bsd/.test(l)) return 'upstream-bsd';
  if (/mit/.test(l)) return 'upstream-mit';
  return 'upstream-verify';
}

/** Generate a valid starter manifest for a community or enterprise adapter. */
function scaffoldManifest(opts = {}) {
  const id = slugify(opts.id || opts.name || 'my-adapter');
  const type = opts.type || 'external-npm';
  if (!ADAPTER_TYPES.includes(type)) throw new Error('type must be one of: ' + ADAPTER_TYPES.join(', '));
  const license = opts.license || (type === 'own' ? 'MIT' : 'MIT');
  const version = opts.version || '';
  const source = { license };
  if (type === 'own') source.repo = opts.repo || 'local (this repository)';
  else if (opts.repo) source.repo = opts.repo;
  if (type === 'external-npm' || type === 'external-pypi') {
    source.pkg = opts.pkg || (type === 'external-npm' ? id + '-mcp-server' : id + '-mcp-server');
    if (version) source.version = version;
  }
  if (opts.url) source.url = opts.url;
  const launch = type === 'own'
    ? { command: 'builtin', args: [] }
    : type === 'remote-http'
      ? { command: 'remote', args: [opts.url || 'https://example.com/mcp'] }
      : type === 'external-pypi'
        ? { command: 'uvx', args: ['--from', source.pkg + (version ? '==' + version : ''), opts.bin || source.pkg, ...(Array.isArray(opts.args) ? opts.args : [])] }
        : { command: 'npx', args: ['-y', source.pkg + (version ? '@' + version : ''), ...(Array.isArray(opts.args) ? opts.args : [])] };
  const manifest = {
    id,
    name: opts.name || titleCase(id),
    type,
    source,
    launch,
    env: Array.isArray(opts.env) ? opts.env.map(String) : [],
    risk: opts.risk || 'medium',
    distribution: type === 'own' ? 'own' : (opts.distribution || (type === 'remote-http' ? 'hosted-terms' : distributionForLicense(license))),
    defaultEnabled: type === 'own',
    notes: opts.notes || 'Metadata-only adapter manifest. No upstream source is bundled; install or host the MCP server separately.',
    ...(opts.homepage ? { homepage: opts.homepage } : {}),
    ...(opts.author ? { author: opts.author } : {}),
    ...(opts.minMarinaVersion ? { minMarinaVersion: opts.minMarinaVersion } : {}),
    tags: Array.isArray(opts.tags) ? opts.tags.map(String) : ['mcp', 'community'],
  };
  const v = validateManifest(manifest);
  if (!v.ok) throw new Error('generated manifest invalid: ' + v.errors.join('; '));
  return manifest;
}

/** Scaffold a metadata-focused community adapter package in memory (caller writes files). */
function scaffoldAdapterProject(opts = {}) {
  const manifest = scaffoldManifest(opts);
  const dir = snake(manifest.id);
  const testName = snake(manifest.id) + '_manifest.test.js';
  const readme = `# ${manifest.name} adapter manifest\n\nMetadata-only Marina adapter manifest (no upstream source bundled).\n\n## Validate\n\n\`\`\`bash\nmarina adapter validate manifest.json\n\`\`\`\n\n## Add to local catalog\n\n\`\`\`bash\nmarina catalog add manifest.json\n\`\`\`\n\nThen enable adapter \`${manifest.id}\` in \`marina.config.json\` and install/launch its MCP server according to its license (${manifest.source.license}).\n`;
  const test = `'use strict';\nconst test = require('node:test');\nconst assert = require('node:assert');\nconst fs = require('node:fs');\nconst path = require('node:path');\nconst manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'manifest.json'), 'utf8'));\ntest('manifest is metadata-only and valid', () => {\n  assert.equal(manifest.id, ${JSON.stringify(manifest.id)});\n  assert.ok(['own', 'external-npm', 'external-pypi', 'remote-http'].includes(manifest.type));\n  assert.equal(manifest.defaultEnabled, ${manifest.defaultEnabled ? 'true' : 'false'});\n  assert.ok(manifest.source && manifest.source.license);\n});\n`;
  const pkgJson = { name: dir, version: '0.1.' + '0', private: true, description: manifest.notes, scripts: { test: 'node --test' } };
  return {
    manifest,
    files: {
      'manifest.json': JSON.stringify(manifest, null, 2) + '\n',
      'README.md': readme,
      ['test/' + testName]: test,
      'package.json': JSON.stringify(pkgJson, null, 2) + '\n',
    },
  };
}

module.exports = {
  ADAPTER_TYPES, DISTRIBUTIONS, RISKS, ID_RE, TOOL_RE,
  defineTool, defineAdapter, validateAdapter, testAdapter,
  validateManifest, scaffoldManifest, scaffoldAdapterProject, slugify, snake, compareVersions,
};
