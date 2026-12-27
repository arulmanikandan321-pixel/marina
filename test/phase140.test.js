'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OWN_FACTORIES } = require('../src/own');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { if (res && res.isError) throw new Error(res.content[0].text); return JSON.parse(res.content[0].text); }
function parseErr(res) { return res && res.isError ? res.content[0].text : null; }

test('spec_kit_specify overwrite: replaces matching feature by slug or id prefix instead of allocating a new feature; duplicate slug guard', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p140-'));
  try {
    const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
    const tool = (n) => ad.tools.find((t) => t.name === n);
    parse(await tool('init').handler({}));

    const a = parse(await tool('specify').handler({ feature: 'Alpha feature', requirements: ['First alpha req'], successCriteria: ['SC alpha'] }));
    assert.equal(a.feature, '001-alpha-feature');
    assert.equal(a.created, true);
    const b = parse(await tool('specify').handler({ feature: 'Beta feature', requirements: ['First beta req'] }));
    assert.equal(b.feature, '002-beta-feature');
    assert.equal(b.created, true);

    // Duplicate slug without overwrite is rejected (no accidental 003-alpha-feature).
    const dupNoOverwrite = await tool('specify').handler({ feature: 'Alpha feature', requirements: ['Duplicate attempt'] });
    assert.match(parseErr(dupNoOverwrite) || '', /spec already exists:.*001-alpha-feature\/spec\.md/);
    let st = parse(await tool('status').handler({}));
    assert.deepEqual(st.features.map((f) => f.id), ['001-alpha-feature', '002-beta-feature']);

    // overwrite:true with matching slug updates 001-alpha-feature in place, no new feature.
    const a2 = parse(await tool('specify').handler({
      feature: 'Alpha feature',
      overwrite: true,
      requirements: ['Updated alpha requirement'],
      successCriteria: ['Updated SC alpha'],
    }));
    assert.equal(a2.feature, '001-alpha-feature');
    assert.equal(a2.updated, true);
    assert.equal(a2.created, undefined);
    const alphaSpec = fs.readFileSync(path.join(dir, '.specify', 'specs', '001-alpha-feature', 'spec.md'), 'utf8');
    assert.match(alphaSpec, /Updated alpha requirement/);
    assert.doesNotMatch(alphaSpec, /First alpha req/);
    assert.match(alphaSpec, /Feature ID: 001-alpha-feature/);
    st = parse(await tool('status').handler({}));
    assert.deepEqual(st.features.map((f) => f.id), ['001-alpha-feature', '002-beta-feature']);
    assert.equal(st.state.activeFeature, '001-alpha-feature');

    // overwrite:true with explicit id and a changed title updates the same feature directory (existing slug preserved).
    const a3 = parse(await tool('specify').handler({
      id: '001',
      feature: 'Alpha feature renamed',
      overwrite: true,
      requirements: ['Renamed alpha requirement'],
    }));
    assert.equal(a3.feature, '001-alpha-feature');
    assert.equal(a3.slug, 'alpha-feature');
    assert.equal(a3.updated, true);
    const renamedSpec = fs.readFileSync(path.join(dir, '.specify', 'specs', '001-alpha-feature', 'spec.md'), 'utf8');
    assert.match(renamedSpec, /# Feature Specification: Alpha feature renamed/);
    assert.match(renamedSpec, /Renamed alpha requirement/);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'specs', '001-alpha-feature-renamed')));
    st = parse(await tool('status').handler({}));
    assert.deepEqual(st.features.map((f) => f.id), ['001-alpha-feature', '002-beta-feature']);

    // overwrite:true with a brand-new title allocates the next id and creates a new feature.
    const g = parse(await tool('specify').handler({ feature: 'Gamma feature', overwrite: true, requirements: ['Gamma req'] }));
    assert.equal(g.feature, '003-gamma-feature');
    assert.equal(g.created, true);
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', '003-gamma-feature', 'spec.md')));
    st = parse(await tool('status').handler({}));
    assert.deepEqual(st.features.map((f) => f.id), ['001-alpha-feature', '002-beta-feature', '003-gamma-feature']);

    // dryRun overwrite previews the update without writing.
    const dry = parse(await tool('specify').handler({ id: '002', feature: 'Beta changed', overwrite: true, dryRun: true, requirements: ['Dry beta'] }));
    assert.equal(dry.dryRun, true);
    assert.equal(dry.feature, '002-beta-feature');
    const betaSpec = fs.readFileSync(path.join(dir, '.specify', 'specs', '002-beta-feature', 'spec.md'), 'utf8');
    assert.match(betaSpec, /First beta req/);
    assert.doesNotMatch(betaSpec, /Dry beta/);

    // Bugfix overwrite behaves the same way.
    const b1 = parse(await tool('bugfix').handler({ title: 'Duplicate reminder email', rootCause: 'First cause' }));
    assert.equal(b1.bugfix, '001-duplicate-reminder-email');
    assert.equal(b1.created, true);
    const bDup = await tool('bugfix').handler({ title: 'Duplicate reminder email' });
    assert.match(parseErr(bDup) || '', /bugfix already exists:.*001-duplicate-reminder-email\/fix\.md/);
    const b2 = parse(await tool('bugfix').handler({ title: 'Duplicate reminder email', overwrite: true, rootCause: 'Updated cause' }));
    assert.equal(b2.bugfix, '001-duplicate-reminder-email');
    assert.equal(b2.updated, true);
    assert.match(fs.readFileSync(path.join(dir, '.specify', 'bugfixes', '001-duplicate-reminder-email', 'fix.md'), 'utf8'), /Updated cause/);
    const b3 = parse(await tool('bugfix').handler({ id: '001', title: 'Renamed bug title', overwrite: true, rootCause: 'Renamed cause' }));
    assert.equal(b3.bugfix, '001-duplicate-reminder-email');
    assert.equal(b3.updated, true);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'bugfixes', '001-renamed-bug-title')));
    const b4 = parse(await tool('bugfix').handler({ title: 'Brand new bug', overwrite: true, rootCause: 'New cause' }));
    assert.equal(b4.bugfix, '002-brand-new-bug');
    assert.equal(b4.created, true);
    let bstatus = parse(await tool('status').handler({}));
    assert.deepEqual(bstatus.bugfixes.map((b) => b.id), ['001-duplicate-reminder-email', '002-brand-new-bug']);

    // Assessment overwrite behaves the same way.
    const s1 = parse(await tool('assess').handler({ idea: 'Usage billing alerts', decision: 'clarify', rationale: 'First rationale' }));
    assert.equal(s1.assessment, '001-usage-billing-alerts');
    assert.equal(s1.created, true);
    const sDup = await tool('assess').handler({ idea: 'Usage billing alerts' });
    assert.match(parseErr(sDup) || '', /assessment already exists:.*001-usage-billing-alerts\/assessment\.md/);
    const s2 = parse(await tool('assess').handler({ idea: 'Usage billing alerts', overwrite: true, decision: 'go', rationale: 'Updated rationale' }));
    assert.equal(s2.assessment, '001-usage-billing-alerts');
    assert.equal(s2.updated, true);
    const sText = fs.readFileSync(path.join(dir, '.specify', 'assessments', '001-usage-billing-alerts', 'assessment.md'), 'utf8');
    assert.match(sText, /Updated rationale/);
    assert.match(sText, /Recommendation: go/);
    const s3 = parse(await tool('assess').handler({ id: '001', idea: 'Renamed idea', overwrite: true, decision: 'stop' }));
    assert.equal(s3.assessment, '001-usage-billing-alerts');
    assert.equal(s3.updated, true);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'assessments', '001-renamed-idea')));
    const s4 = parse(await tool('assess').handler({ idea: 'Brand new idea', overwrite: true, decision: 'go' }));
    assert.equal(s4.assessment, '002-brand-new-idea');
    assert.equal(s4.created, true);
    const astatus = parse(await tool('status').handler({}));
    assert.deepEqual(astatus.assessments.map((a) => a.id), ['001-usage-billing-alerts', '002-brand-new-idea']);
  } finally {
    rmDir(dir);
  }
});
