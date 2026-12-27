'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OWN_FACTORIES } = require('../src/own');
const { Marina } = require('../src/router');
const presets = require('../src/presets');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function parse(res) { return JSON.parse(res.content[0].text); }

test('spec-kit own adapter: SDD workflow init/status/constitution/specify/clarify/plan/tasks/checklist/analyze/implement/task_update', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p110a-'));
  fs.mkdirSync(path.join(dir, '.specify'));
  const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
  const tool = (name) => ad.tools.find((t) => t.name === name);
  try {
    assert.equal(ad.tools.length, 15);
    assert.deepEqual(ad.tools.map((t) => t.name), ['status', 'init', 'constitution', 'specify', 'clarify', 'plan', 'tasks', 'analyze', 'checklist', 'task_update', 'implement', 'bugfix', 'assess', 'workflows', 'templates']);
    assert.deepEqual(ad.resources().map((r) => r.uri), ['spec-kit://status', 'spec-kit://workflows', 'spec-kit://templates']);
    assert.deepEqual(ad.prompts().map((p) => p.name), ['specify_feature', 'fix_bug', 'assess_idea']);

    let st = parse(await tool('status').handler({}));
    assert.equal(st.ok, true);
    assert.equal(st.initialized, false);
    assert.ok(st.nextActions.includes('spec_kit_init'));

    const dry = parse(await tool('init').handler({ dryRun: true }));
    assert.equal(dry.dryRun, true);
    assert.ok(dry.planned.includes('.specify/state.json'));
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'state.json')));
    const init = parse(await tool('init').handler({}));
    assert.equal(init.ok, true);
    assert.ok(init.created.includes('.specify/state.json'));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'memory', 'constitution.md')));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'templates', 'spec.md')));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'workflows', 'sdd.md')));
    const init2 = parse(await tool('init').handler({}));
    assert.ok(init2.skipped.length > 0);
    assert.equal(init2.created.length, 0);

    const constRead = parse(await tool('constitution').handler({}));
    assert.match(constRead.content, /Project Constitution/);
    const constDry = parse(await tool('constitution').handler({ principles: ['Tests first', 'Small diffs'], dryRun: true }));
    assert.equal(constDry.dryRun, true);
    const constWrite = parse(await tool('constitution').handler({ principles: ['Tests first', 'Small diffs'], version: '1.2.0' }));
    assert.equal(constWrite.version, '1.2.0');
    assert.match(fs.readFileSync(path.join(dir, '.specify', 'memory', 'constitution.md'), 'utf8'), /Tests first/);

    const tpls = parse(await tool('templates').handler({}));
    assert.equal(tpls.ok, true);
    assert.ok(tpls.templates.some((t) => t.name === 'spec'));
    const tpl = parse(await tool('templates').handler({ name: 'bugfix' }));
    assert.match(tpl.body, /Bug Fix:/);
    const wfs = parse(await tool('workflows').handler({}));
    assert.ok(wfs.builtin.some((w) => w.id === 'sdd'));

    const specDry = parse(await tool('specify').handler({ feature: 'Invoice reminders', dryRun: true }));
    assert.equal(specDry.dryRun, true);
    assert.ok(!fs.existsSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders')));
    const spec = parse(await tool('specify').handler({
      feature: 'Invoice reminders',
      userStories: ['receive timely invoice reminders', 'pause reminders for paid invoices'],
      requirements: ['Send reminder before due date', 'Skip reminders when invoice is paid'],
      successCriteria: ['Reminder sent within 5 minutes of schedule', 'No reminder sent for paid invoice'],
      edgeCases: ['Invoice has no due date', 'Customer has no email'],
    }));
    assert.equal(spec.ok, true);
    assert.equal(spec.feature, '001-invoice-reminders');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders', 'spec.md')));
    const specText = fs.readFileSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders', 'spec.md'), 'utf8');
    assert.match(specText, /FR-001: Send reminder before due date/);
    assert.match(specText, /SC-001: Reminder sent within 5 minutes/);
    await assert.rejects(async () => {
      const r = await tool('specify').handler({ feature: 'Invoice reminders', id: '001' });
      if (r.isError) throw new Error(r.content[0].text);
      return r;
    }, /spec already exists|already exists/);

    const clar = parse(await tool('clarify').handler({ questions: ['What timezone should schedules use?'], answers: [{ question: 'Who can pause reminders?', answer: 'Billing admins' }] }));
    assert.equal(clar.ok, true);
    assert.equal(clar.openQuestions, 1);
    assert.equal(clar.resolvedQuestions, 1);
    const clar2 = parse(await tool('clarify').handler({ note: 'Use UTC for schedule evaluation.' }));
    assert.equal(clar2.ok, true);
    assert.equal(clar2.resolvedQuestions, 2);

    const plan = parse(await tool('plan').handler({ architecture: 'Queue-driven scheduler with idempotent reminder jobs', components: ['Scheduler', 'Reminder worker', 'Template service'], phases: ['Queue + schema', 'Worker + tests'], testing: ['Unit tests for eligibility', 'Integration test for send + skip'] }));
    assert.equal(plan.ok, true);
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders', 'plan.md')));
    const planText = fs.readFileSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders', 'plan.md'), 'utf8');
    assert.match(planText, /Queue-driven scheduler/);
    assert.match(planText, /Phase 2: Worker \+ tests/);

    const tasks = parse(await tool('tasks').handler({}));
    assert.equal(tasks.ok, true);
    assert.equal(tasks.taskCount, 3);
    assert.ok(tasks.tasks.some((x) => /FR-001/.test(x.title)));
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders', 'tasks.md')));

    const cl = parse(await tool('checklist').handler({ categories: ['requirements', 'security', 'testing'], items: ['Reminder templates reviewed'] }));
    assert.equal(cl.ok, true);
    assert.ok(cl.itemCount >= 10);
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'specs', '001-invoice-reminders', 'checklists', 'quality.md')));

    const an = parse(await tool('analyze').handler({}));
    assert.equal(an.ok, true);
    assert.equal(an.artifacts.spec, true);
    assert.equal(an.artifacts.plan, true);
    assert.equal(an.artifacts.tasks, true);
    assert.equal(an.artifacts.checklist, true);
    assert.equal(an.passed, true);
    assert.ok(an.score >= 80, 'score=' + an.score + ' findings=' + JSON.stringify(an.findings));
    assert.ok(an.counts.tasks >= 3 && an.counts.requirements === 2);

    const impl = parse(await tool('implement').handler({ limit: 1, markInProgress: true }));
    assert.equal(impl.ok, true);
    assert.equal(impl.nextTasks.length, 1);
    assert.equal(impl.nextTasks[0].id, 'T001');
    assert.deepEqual(impl.markedInProgress, ['T001']);
    assert.match(impl.context.specExcerpt, /Invoice reminders/);
    const upd = parse(await tool('task_update').handler({ taskId: 'T001', status: 'done', note: 'Implemented and tested' }));
    assert.equal(upd.ok, true);
    assert.equal(upd.progress.done, 1);
    assert.ok(upd.updated[0].note.includes('Implemented'));
    const bad = await tool('task_update').handler({ taskId: 'T999', status: 'done' });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /not found/);

    st = parse(await tool('status').handler({}));
    assert.equal(st.initialized, true);
    assert.equal(st.state.activeFeature, '001-invoice-reminders');
    assert.equal(st.features.length, 1);
    assert.equal(st.features[0].tasksDone, 1);
    assert.equal(st.features[0].checklists, 1);
  } finally {
    rmDir(dir);
  }
});

test('spec-kit own adapter: bugfix/assessments/resources/prompts/path guard + Marina routing/policy', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p110b-'));
  const ad = OWN_FACTORIES['spec-kit']({}, { projectDir: dir });
  const tool = (name) => ad.tools.find((t) => t.name === name);
  try {
    const bugDry = parse(await tool('bugfix').handler({ title: 'Duplicate reminder email', dryRun: true }));
    assert.equal(bugDry.dryRun, true);
    const bug = parse(await tool('bugfix').handler({ title: 'Duplicate reminder email', symptoms: ['Two emails within 1s'], reproduction: ['Trigger worker twice for same invoice'], rootCause: 'Missing idempotency key', verification: ['Duplicate worker delivery sends one email'] }));
    assert.equal(bug.ok, true);
    assert.equal(bug.bugfix, '001-duplicate-reminder-email');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'bugfixes', '001-duplicate-reminder-email', 'fix.md')));
    assert.match(fs.readFileSync(path.join(dir, '.specify', 'bugfixes', '001-duplicate-reminder-email', 'fix.md'), 'utf8'), /Missing idempotency key/);

    const assessDry = parse(await tool('assess').handler({ idea: 'Usage-based billing alerts', decision: 'go', dryRun: true }));
    assert.equal(assessDry.dryRun, true);
    const assess = parse(await tool('assess').handler({ idea: 'Usage-based billing alerts', decision: 'go', evidence: ['5 customers requested'], value: 'Reduce unexpected overages', effort: '2 sprints', risks: ['Alert fatigue'] }));
    assert.equal(assess.ok, true);
    assert.equal(assess.decision, 'go');
    assert.equal(assess.assessment, '001-usage-based-billing-alerts');
    assert.ok(fs.existsSync(path.join(dir, '.specify', 'assessments', '001-usage-based-billing-alerts', 'assessment.md')));

    const st = parse(await tool('status').handler({}));
    assert.equal(st.state.activeBugfix, '001-duplicate-reminder-email');
    assert.equal(st.state.activeAssessment, '001-usage-based-billing-alerts');
    assert.equal(st.counts.bugfixes, 1);
    assert.equal(st.counts.assessments, 1);

    const resStatus = await ad.readResource('spec-kit://status');
    assert.equal(JSON.parse(resStatus.contents[0].text).ok, true);
    const resWf = await ad.readResource('spec-kit://workflows');
    assert.ok(JSON.parse(resWf.contents[0].text).builtin.some((w) => w.id === 'bugfix'));
    const resTpl = await ad.readResource('spec-kit://templates');
    assert.ok(JSON.parse(resTpl.contents[0].text).templates.some((x) => x.name === 'assessment'));
    await assert.rejects(() => ad.readResource('spec-kit://nope'), /unknown spec-kit resource/);

    const p1 = await ad.getPrompt('specify_feature', { feature: 'x' });
    assert.match(p1.messages[0].content.text, /spec_kit_specify/);
    const p2 = await ad.getPrompt('fix_bug', { feature: 'duplicate' });
    assert.match(p2.messages[0].content.text, /spec_kit_bugfix/);
    const p3 = await ad.getPrompt('assess_idea', {});
    assert.match(p3.messages[0].content.text, /spec_kit_assess/);
    assert.equal(await ad.getPrompt('unknown', {}), null);

    assert.throws(() => OWN_FACTORIES['spec-kit']({ dir: '../outside' }, { projectDir: dir }), /inside projectDir/);
    for (const name of ['init', 'constitution', 'specify', 'clarify', 'plan', 'tasks', 'checklist', 'task_update', 'implement', 'bugfix', 'assess']) {
      assert.equal(presets.isToolDisabledByMode('planning', 'spec-kit', name), true, 'planning must deny spec_kit_' + name);
      assert.equal(presets.modeRequiresConfirm('interactive', 'spec-kit', name), true, 'interactive must confirm spec_kit_' + name);
    }
    for (const name of ['status', 'analyze', 'workflows', 'templates']) {
      assert.equal(presets.isToolDisabledByMode('planning', 'spec-kit', name), false, 'read-only spec_kit_' + name + ' allowed in planning');
      assert.equal(presets.modeRequiresConfirm('interactive', 'spec-kit', name), false, 'read-only spec_kit_' + name + ' no confirm');
    }

    const marina = new Marina({ version: 1, projectDir: dir, mode: 'editing', adapters: { 'spec-kit': { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const names = marina.listTools().map((t) => t.name);
      for (const n of ['spec_kit_status', 'spec_kit_init', 'spec_kit_specify', 'spec_kit_plan', 'spec_kit_tasks', 'spec_kit_analyze', 'spec_kit_implement', 'spec_kit_bugfix', 'spec_kit_assess', 'spec_kit_workflows', 'spec_kit_templates']) assert.ok(names.includes(n), 'missing exposed tool ' + n);
      const routed = JSON.parse((await marina.call('spec_kit_status', {})).content[0].text);
      assert.equal(routed.ok, true);
      assert.equal(routed.initialized, true);
    } finally {
      marina.stop();
    }
  } finally {
    rmDir(dir);
  }
});
