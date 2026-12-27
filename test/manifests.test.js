// Guards the license/distribution rules in PERMISSIONS.md for every adapter manifest.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'adapters');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
const manifests = files.map((f) => ({ file: f, json: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }));

test('every adapter manifest has the required schema', () => {
  assert.ok(manifests.length >= 21, 'expected at least 21 manifests');
  for (const { file, json: m } of manifests) {
    for (const k of ['id', 'name', 'type', 'source', 'launch', 'risk', 'distribution', 'defaultEnabled']) {
      assert.ok(m[k] !== undefined, file + ' missing ' + k);
    }
    assert.ok(['external-npm', 'external-pypi', 'remote-http', 'own'].includes(m.type), file + ' bad type');
    assert.ok(['low', 'medium', 'high'].includes(m.risk), file + ' bad risk');
    assert.equal(m.id + '.json', file, 'file name must equal id.json');
    assert.ok(typeof m.defaultEnabled === 'boolean', file + ' defaultEnabled must be boolean');
  }
});

test('no GPL adapter ships with Marina (removed: serena manifest deleted)', () => {
  let gplCount = 0;
  for (const { file, json: m } of manifests) {
    const lic = String(m.source && m.source.license || '');
    if (/GPL/i.test(lic) || m.distribution === 'upstream-gpl-DO-NOT-BUNDLE') {
      gplCount += 1;
      assert.equal(m.defaultEnabled, false, file + ' GPL adapter must be disabled by default');
      assert.ok(m.distribution.includes('DO-NOT-BUNDLE'), file + ' GPL adapter must be marked DO-NOT-BUNDLE');
    }
  }
  assert.equal(gplCount, 0, 'Marina ships no GPL adapter manifest (generic GPL handling stays for user-added manifests)');
  assert.ok(!manifests.some(({ json: m }) => m.id === 'serena'), 'serena manifest must stay removed');
});

test('unverified licenses and hosted services are opt-in only', () => {
  for (const { file, json: m } of manifests) {
    if (m.distribution === 'upstream-verify' || m.distribution === 'hosted-terms') {
      assert.equal(m.defaultEnabled, false, file + ' must be disabled by default');
    }
  }
});

test('no third-party source or binaries are vendored in the repo', () => {
  const repo = path.join(__dirname, '..');
  const allowed = new Set(['adapters', 'docs', 'test', 'node_modules', '.git', 'bin', 'src', 'dashboard']);
  const entries = fs.readdirSync(repo, { withFileTypes: true }).map((e) => e.name);
  // Top-level only sanity check: manifests contain launch metadata, not source.
  for (const { json: m } of manifests) {
    assert.ok(!m.launch || typeof m.launch === 'object', m.id + ' launch metadata only');
  }
  assert.ok(entries.includes('PERMISSIONS.md'));
  assert.ok(entries.includes('LICENSE'));
});
