'use strict';
/**
 * Marina own Spec Kit adapter (MIT, clean-room).
 * Implements spec-driven development, bug-fix and idea-assessment workflows
 * using Marina's own markdown templates and workspace state. No third-party
 * source or CLI is required or bundled.
 */
const fs = require('node:fs');
const path = require('node:path');
const { text, errResult, promptArg } = require('./filesystem');
const { writeFileAtomicSync } = require('../atomicWrite');

const MAX_TEXT = 240000;
function cap(s, n = MAX_TEXT) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '\n...[truncated]' : s; }
function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function str(v, d = '') { return v == null ? d : String(v); }
function asStrArray(v) {
  if (Array.isArray(v)) return v.map((x) => String(x == null ? '' : x).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim()) {
    return v.split(/\r?\n/).map((x) => x.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
  }
  return [];
}
function slugify(s) {
  return String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/g, '') || 'item';
}
function today() { return new Date().toISOString().slice(0, 10); }
function capList(items, max = 200) { return items.slice(0, max).map((x) => String(x).slice(0, 2000)); }

const BUILTIN_TEMPLATES = {
  constitution: {
    description: 'Project constitution: principles, constraints and governance.',
    file: 'constitution.md',
    body: `# Project Constitution

- Version: 1.0.0
- Ratified: {{DATE}}
- Last amended: {{DATE}}

## Core Principles

1. **Clarity before code** — requirements and constraints are written before implementation.
2. **Evidence over assumption** — changes are verified with tests, diagnostics and observable results.
3. **Small reversible steps** — prefer bounded changes with clear rollback paths.
4. **Consistent quality gates** — formatting, static checks, tests and review are part of done.

## Constraints

- Document trade-offs and operational risks for significant decisions.
- Keep secrets out of source control and logs.
- Preserve existing public contracts unless explicitly changed by a specification.

## Governance

- Amendments require an explicit rationale and version update.
- Every feature, bug fix and assessment should state which principles it touches.

**Version**: 1.0.0 | **Ratified**: {{DATE}} | **Last Amended**: {{DATE}}
`,
  },
  spec: {
    description: 'Feature specification template with user stories, requirements and success criteria.',
    file: 'spec.md',
    body: `# Feature Specification: {{TITLE}}

- Feature ID: {{ID}}
- Status: Draft
- Created: {{DATE}}

## Summary

{{SUMMARY}}

## Goals

{{GOALS}}

## Out of Scope

{{OUT_OF_SCOPE}}

## User Scenarios & Stories

{{USER_STORIES}}

## Functional Requirements

{{REQUIREMENTS}}

## Success Criteria

{{SUCCESS_CRITERIA}}

## Edge Cases

{{EDGE_CASES}}

## Dependencies & Assumptions

{{DEPENDENCIES}}

## Open Questions

{{OPEN_QUESTIONS}}
`,
  },
  plan: {
    description: 'Implementation plan template: architecture, components, testing and rollout.',
    file: 'plan.md',
    body: `# Implementation Plan: {{TITLE}}

- Feature: {{FEATURE}}
- Created: {{DATE}}

## Summary

{{SUMMARY}}

## Architecture

{{ARCHITECTURE}}

## Components

{{COMPONENTS}}

## Data & Contracts

{{DATA_MODEL}}

## Constraints

{{CONSTRAINTS}}

## Testing Strategy

{{TESTING}}

## Delivery Phases

{{PHASES}}

## Risks & Mitigations

{{RISKS}}

## Rollout & Rollback

{{ROLLOUT}}
`,
  },
  tasks: {
    description: 'Task list template with IDs, phases, acceptance criteria and status checkboxes.',
    file: 'tasks.md',
    body: `# Tasks: {{TITLE}}

- Feature: {{FEATURE}}
- Created: {{DATE}}
- Progress: 0/{{TOTAL}} done

## Tasks

{{TASKS}}
`,
  },
  checklist: {
    description: 'Review checklist template with category checkboxes.',
    file: 'checklist.md',
    body: `# {{NAME}} Checklist

- Feature: {{FEATURE}}
- Created: {{DATE}}

{{SECTIONS}}
`,
  },
  bugfix: {
    description: 'Bug-fix dossier template: symptom, reproduction, cause, fix and verification.',
    file: 'bugfix.md',
    body: `# Bug Fix: {{TITLE}}

- Bug ID: {{ID}}
- Status: Investigation
- Created: {{DATE}}

## Problem

{{SUMMARY}}

## Symptoms

{{SYMPTOMS}}

## Reproduction

{{REPRODUCTION}}

## Suspected Cause

{{SUSPECTED_CAUSE}}

## Root Cause

{{ROOT_CAUSE}}

## Fix Scope

{{SCOPE}}

## Verification Plan

{{VERIFICATION}}

## Risks & Regression Checks

{{RISKS}}
`,
  },
  assessment: {
    description: 'Idea assessment template: evidence, value, effort, risks and decision.',
    file: 'assessment.md',
    body: `# Idea Assessment: {{TITLE}}

- Assessment ID: {{ID}}
- Created: {{DATE}}
- Recommendation: {{DECISION}}

## Idea

{{IDEA}}

## Problem & Evidence

{{EVIDENCE}}

## Value

{{VALUE}}

## Effort & Cost

{{EFFORT}}

## Risks & Unknowns

{{RISKS}}

## Alternatives

{{ALTERNATIVES}}

## Decision Rationale

{{RATIONALE}}

## Next Steps

{{NEXT_STEPS}}
`,
  },
};

const BUILTIN_WORKFLOWS = [
  {
    id: 'sdd', name: 'Spec-Driven Development', description: 'Specify -> Clarify -> Plan -> Tasks -> Analyze -> Implement.',
    steps: ['constitution', 'specify', 'clarify', 'plan', 'tasks', 'analyze', 'implement', 'checklist'],
    artifacts: ['.specify/memory/constitution.md', '.specify/specs/<NNN-slug>/spec.md', 'plan.md', 'tasks.md', 'clarifications.md', 'checklists/*.md'],
    tools: ['spec_kit_init', 'spec_kit_specify', 'spec_kit_clarify', 'spec_kit_plan', 'spec_kit_tasks', 'spec_kit_analyze', 'spec_kit_implement', 'spec_kit_checklist', 'spec_kit_task_update'],
  },
  {
    id: 'bugfix', name: 'Agentic Bug Fix', description: 'Assess symptoms and cause, define a scoped fix, verify and record evidence.',
    steps: ['bugfix', 'analyze', 'implement'],
    artifacts: ['.specify/bugfixes/<NNN-slug>/fix.md'],
    tools: ['spec_kit_bugfix', 'spec_kit_analyze', 'spec_kit_implement', 'spec_kit_task_update'],
  },
  {
    id: 'assessment', name: 'Idea Assessment', description: 'Evaluate evidence, value, effort and risks to decide go, clarify or stop.',
    steps: ['assess'],
    artifacts: ['.specify/assessments/<NNN-slug>/assessment.md'],
    tools: ['spec_kit_assess'],
  },
];

const CHECKLIST_PROMPTS = {
  requirements: ['Every requirement has an observable acceptance criterion', 'Scope boundaries and non-goals are explicit', 'Open ambiguities are tracked or resolved'],
  architecture: ['Component responsibilities and boundaries are documented', 'Failure modes and fallback behavior are addressed', 'Data contracts and compatibility constraints are reviewed'],
  security: ['Authentication and authorization paths are checked', 'Untrusted input is validated and encoded', 'Secrets, sensitive data and audit logging are handled'],
  testing: ['Unit, integration and end-to-end coverage is planned', 'Regression scenarios and edge cases are listed', 'Test data and fixtures are deterministic'],
  ux: ['Loading, empty, error and success states are defined', 'Keyboard and accessibility behavior is considered', 'User-facing copy and error messages are clear'],
  performance: ['Performance budgets or latency targets are stated', 'Hot paths and heavy payloads are bounded', 'Concurrency and resource limits are considered'],
  operations: ['Rollout and rollback steps are documented', 'Metrics, logs and alerts are identified', 'Configuration and environment prerequisites are listed'],
};

function parseOpenQuestions(text) {
  const open = [];
  const resolved = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^- \[( |x)\] (?:Q|Note):\s*(.+)$/.exec(line);
    if (!m) continue;
    if (m[1] === ' ') open.push(m[2]); else resolved.push(m[2]);
  }
  return { open, resolved };
}

function createSpecKitAdapter(cfg, ctx) {
  cfg = cfg || {}; ctx = ctx || {};
  const projectDir = path.resolve(String((ctx && ctx.projectDir) || process.cwd()));
  const specRel = str(cfg.dir || '.specify').trim() || '.specify';
  const specDir = path.resolve(projectDir, specRel);
  const rootPrefix = projectDir.endsWith(path.sep) ? projectDir : projectDir + path.sep;
  const specPrefix = specDir.endsWith(path.sep) ? specDir : specDir + path.sep;
  if (specDir !== projectDir && !specDir.startsWith(rootPrefix)) throw new Error('spec-kit dir must stay inside projectDir');

  function insideSpec(p) {
    const abs = path.resolve(p);
    return abs === specDir || abs.startsWith(specPrefix);
  }
  function rel(p) { return path.relative(projectDir, path.resolve(p)).split(path.sep).join('/'); }
  // Realpath-anchored containment: lexical checks alone follow a symlinked
  // .specify (or a symlinked subfolder) outside the project in an untrusted
  // repo. The expected location is anchored at the REAL project dir plus the
  // configured specRel, and the target's nearest existing ancestor realpath
  // (plus any not-yet-created suffix) must land inside it.
  function expectedRealSpec() {
    let realProject;
    try { realProject = fs.realpathSync(projectDir); } catch (_) { realProject = path.resolve(projectDir); }
    return path.join(realProject, specRel);
  }
  function normPath(p) { return (process.platform === 'win32' || process.platform === 'darwin') ? String(p).toLowerCase() : String(p); }
  function realInsideSpec(abs) {
    const expected = expectedRealSpec();
    let cur = path.resolve(abs);
    const suffix = [];
    for (;;) {
      let lst = null;
      try { lst = fs.lstatSync(cur); } catch (_) { lst = null; }
      if (lst) break;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      suffix.unshift(path.basename(cur));
      cur = parent;
    }
    let realCur;
    try { realCur = fs.realpathSync(cur); } catch (_) { return false; }
    const realAbs = suffix.length ? path.join(realCur, ...suffix) : realCur;
    const nReal = normPath(realAbs);
    const nSpec = normPath(expected);
    return nReal === nSpec || nReal.startsWith(nSpec + path.sep);
  }
  function ensureDir(dir) {
    const abs = path.resolve(dir);
    if (!insideSpec(abs)) throw new Error('refusing path outside .specify: ' + abs);
    if (!realInsideSpec(abs)) throw new Error('refusing path outside .specify (symlink escape): ' + abs);
    fs.mkdirSync(abs, { recursive: true });
    return abs;
  }
  function writeText(file, content) {
    const abs = path.resolve(file);
    if (!insideSpec(abs)) throw new Error('refusing path outside .specify: ' + abs);
    ensureDir(path.dirname(abs));
    writeFileAtomicSync(abs, String(content), { encoding: 'utf8', mode: 0o644 });
    return abs;
  }
  function readText(file, fallback = '') {
    try {
      const abs = path.resolve(file);
      if (fs.existsSync(abs) && !realInsideSpec(abs)) return fallback;
      return fs.readFileSync(abs, 'utf8');
    } catch (_) { return fallback; }
  }
  function exists(file) { try { return fs.statSync(file).isFile(); } catch (_) { return false; } }
  function readState() {
    try {
      const j = JSON.parse(readText(path.join(specDir, 'state.json'), '{}'));
      return j && typeof j === 'object' ? j : {};
    } catch (_) { return {}; }
  }
  function writeState(patch) {
    const next = { version: 1, ...readState(), ...patch, updatedAt: new Date().toISOString() };
    writeText(path.join(specDir, 'state.json'), JSON.stringify(next, null, 2) + '\n');
    return next;
  }
  function fill(tpl, vars) {
    let out = tpl;
    for (const [k, v] of Object.entries(vars || {})) out = out.split('{{' + k + '}}').join(String(v == null ? '' : v));
    return out;
  }
  function bulletList(items, fallback) {
    const list = capList(asStrArray(items));
    return list.length ? list.map((x) => '- ' + x).join('\n') : fallback;
  }
  function numberedReqs(items, prefix, fallback) {
    const list = capList(asStrArray(items));
    if (!list.length) return fallback;
    return list.map((x, i) => '- ' + prefix + '-' + String(i + 1).padStart(3, '0') + ': ' + x).join('\n');
  }
  function nextId(dir, fileMarker = '') {
    let max = 0;
    try {
      for (const name of fs.readdirSync(dir)) {
        const m = /^(\d{3,})-/.exec(name);
        if (m) max = Math.max(max, Number(m[1]));
      }
    } catch (_) { /* missing dir */ }
    if (fileMarker) {
      const content = readText(path.join(dir, fileMarker), '');
      for (const m of content.matchAll(/\bID:\s*(\d{3,})\b/gi)) max = Math.max(max, Number(m[1]));
    }
    return String(max + 1).padStart(3, '0');
  }
  function featureDirs() {
    const dir = path.join(specDir, 'specs');
    try {
      return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d{3,}-/.test(e.name)).map((e) => e.name).sort();
    } catch (_) { return []; }
  }
  function refDirs(sub) {
    try {
      return fs.readdirSync(path.join(specDir, sub), { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d{3,}-/.test(e.name)).map((e) => e.name).sort();
    } catch (_) { return []; }
  }
  function resolveFeature(ref) {
    const list = featureDirs();
    const raw = str(ref || readState().activeFeature || '').trim();
    if (!raw) throw new Error('no feature specified and no active feature in .specify/state.json');
    if (/^\d{3,}$/.test(raw)) {
      const hit = list.find((n) => n.startsWith(raw + '-'));
      if (hit) return hit;
    }
    if (list.includes(raw)) return raw;
    const lower = raw.toLowerCase();
    const hit = list.find((n) => n.toLowerCase() === lower) || list.find((n) => n.toLowerCase().endsWith('-' + lower)) || list.find((n) => n.toLowerCase().includes(lower));
    if (hit) return hit;
    throw new Error('feature not found: ' + raw);
  }
  function featureDir(ref) { return path.join(specDir, 'specs', resolveFeature(ref)); }
  function parseTasks(content) {
    const tasks = [];
    let cur = null;
    for (const line of String(content || '').split(/\r?\n/)) {
      const m = /^- \[( |x|-|!)\] \*\*(T\d+)\*\* — (.+)$/.exec(line);
      if (m) {
        cur = { mark: m[1], id: m[2], title: m[3].trim(), phase: '', acceptance: '', note: '' };
        tasks.push(cur);
        continue;
      }
      if (cur) {
        const pm = /^\s+- Phase:\s*(.+)$/.exec(line);
        if (pm) { cur.phase = pm[1].trim(); continue; }
        const am = /^\s+- Acceptance:\s*(.+)$/.exec(line);
        if (am) { cur.acceptance = am[1].trim(); continue; }
        const nm = /^\s+- Note:\s*(.+)$/.exec(line);
        if (nm) { cur.note = nm[1].trim(); continue; }
        if (!/^\s+/.test(line)) cur = null;
      }
    }
    return tasks;
  }
  function statusOfMark(mark) { return mark === 'x' ? 'done' : mark === '-' ? 'in_progress' : mark === '!' ? 'blocked' : 'todo'; }
  function markOfStatus(status) {
    const s = String(status || '').toLowerCase().replace(/[-\s]+/g, '_');
    if (['done', 'complete', 'completed', 'closed'].includes(s)) return 'x';
    if (['in_progress', 'started', 'active', 'doing'].includes(s)) return '-';
    if (['blocked', 'blocked_by_dependency'].includes(s)) return '!';
    return ' ';
  }
  function renderTasks(featureRef, tasks) {
    const done = tasks.filter((t) => statusOfMark(t.mark) === 'done').length;
    const lines = ['# Tasks: ' + (featureRef || 'Feature'), '', '- Feature: ' + (featureRef || ''), '- Created: ' + today(), '- Progress: ' + done + '/' + tasks.length + ' done', '', '## Tasks', ''];
    for (const t of tasks) {
      lines.push('- [' + t.mark + '] **' + t.id + '** — ' + t.title);
      if (t.phase) lines.push('  - Phase: ' + t.phase);
      if (t.acceptance) lines.push('  - Acceptance: ' + t.acceptance);
      if (t.note) lines.push('  - Note: ' + t.note);
    }
    return lines.join('\n') + '\n';
  }
  function taskSummary(t) {
    return { id: t.id, title: t.title, status: statusOfMark(t.mark), phase: t.phase || null, acceptance: t.acceptance || null, ...(t.note ? { note: t.note } : {}) };
  }
  function validateSource() { return { root: projectDir, specDir, rel: rel(specDir) }; }

  const tools = [
    {
      name: 'status',
      description: 'Read-only Spec Kit workspace status: initialization, active feature, feature specs/plans/tasks, bugfixes, assessments, templates, constitution and next suggested steps.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        try {
          const state = readState();
          const features = featureDirs().map((name) => {
            const dir = path.join(specDir, 'specs', name);
            const tasks = parseTasks(readText(path.join(dir, 'tasks.md')));
            return {
              id: name, directory: rel(dir), spec: exists(path.join(dir, 'spec.md')), plan: exists(path.join(dir, 'plan.md')),
              tasks: tasks.length, tasksDone: tasks.filter((t) => t.mark === 'x').length,
              clarifications: exists(path.join(dir, 'clarifications.md')),
              checklists: (() => { try { return fs.readdirSync(path.join(dir, 'checklists')).filter((f) => f.endsWith('.md')).length; } catch (_) { return 0; } })(),
            };
          });
          const countDirs = (sub) => { try { return fs.readdirSync(path.join(specDir, sub), { withFileTypes: true }).filter((e) => e.isDirectory()).length; } catch (_) { return 0; } };
          const initialized = fs.existsSync(specDir) && fs.existsSync(path.join(specDir, 'state.json'));
          const activeFeature = state.activeFeature && featureDirs().includes(state.activeFeature) ? state.activeFeature : (state.activeFeature || null);
          const nextActions = [];
          if (!initialized) nextActions.push('spec_kit_init');
          if (!exists(path.join(specDir, 'memory', 'constitution.md'))) nextActions.push('spec_kit_constitution');
          if (!activeFeature) nextActions.push('spec_kit_specify');
          else {
            if (!exists(path.join(specDir, 'specs', activeFeature, 'plan.md'))) nextActions.push('spec_kit_plan');
            if (!exists(path.join(specDir, 'specs', activeFeature, 'tasks.md'))) nextActions.push('spec_kit_tasks');
            if (exists(path.join(specDir, 'specs', activeFeature, 'tasks.md'))) nextActions.push('spec_kit_analyze');
          }
          if (initialized && !state.activeBugfix) nextActions.push('spec_kit_bugfix');
          if (initialized && !state.activeAssessment) nextActions.push('spec_kit_assess');
          const parseHeading = (md) => { const m = /^#\s+(.+)$/m.exec(md || ''); return m ? m[1].trim() : ''; };
          const parseField = (md, label) => { const m = new RegExp('^-\\s*' + label + ':\\s*(.+)$', 'm').exec(md || ''); return m ? m[1].trim() : null; };
          const listRefDirs = (sub) => { try { return fs.readdirSync(path.join(specDir, sub), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch (_) { return []; } };
          const bugfixes = listRefDirs('bugfixes').map((name) => {
            const md = readText(path.join(specDir, 'bugfixes', name, 'fix.md'));
            return { id: name, title: parseHeading(md) || name, status: parseField(md, 'Status') || null, bytes: md.length };
          });
          const assessments = listRefDirs('assessments').map((name) => {
            const md = readText(path.join(specDir, 'assessments', name, 'assessment.md'));
            return { id: name, title: parseHeading(md) || name, decision: parseField(md, 'Recommendation') || null, bytes: md.length };
          });
          let activeFeatureTasks = [];
          if (activeFeature) {
            try { activeFeatureTasks = parseTasks(readText(path.join(specDir, 'specs', activeFeature, 'tasks.md'))).slice(0, 100).map(taskSummary); } catch (_) { activeFeatureTasks = []; }
          }
          return jsonText({ ok: true, ...validateSource(), initialized, state: { activeFeature, activeBugfix: state.activeBugfix || null, activeAssessment: state.activeAssessment || null }, constitution: exists(path.join(specDir, 'memory', 'constitution.md')), features, activeFeatureTasks, bugfixes, assessments, counts: { features: features.length, bugfixes: countDirs('bugfixes'), assessments: countDirs('assessments') }, nextActions: [...new Set(nextActions)] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'init',
      description: 'Initialize a clean-room Spec Kit workspace under .specify with own templates (spec/plan/tasks/checklist/bugfix/assessment/constitution), state file and workflow guides. Existing files are preserved unless force:true.',
      inputSchema: { type: 'object', properties: { force: { type: 'boolean' }, dryRun: { type: 'boolean' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const planned = [];
          const created = []; const updated = []; const skipped = [];
          const write = (file, content) => {
            const existsNow = exists(file);
            if (existsNow && a.force !== true) { skipped.push(rel(file)); return; }
            planned.push(rel(file));
            if (a.dryRun === true) return;
            writeText(file, content);
            (existsNow ? updated : created).push(rel(file));
          };
          for (const sub of ['memory', 'templates', 'specs', 'bugfixes', 'assessments', 'workflows']) if (!a.dryRun) ensureDir(path.join(specDir, sub));
          const blankVars = {
            DATE: today(), TITLE: '{{TITLE}}', ID: '{{ID}}', SUMMARY: '', GOALS: '', OUT_OF_SCOPE: '', USER_STORIES: '', REQUIREMENTS: '', SUCCESS_CRITERIA: '',
            EDGE_CASES: '', DEPENDENCIES: '', OPEN_QUESTIONS: '', FEATURE: '{{FEATURE}}', ARCHITECTURE: '', COMPONENTS: '', DATA_MODEL: '', CONSTRAINTS: '',
            TESTING: '', PHASES: '', RISKS: '', ROLLOUT: '', TOTAL: '{{TOTAL}}', TASKS: '', NAME: '{{NAME}}', SECTIONS: '', SYMPTOMS: '', REPRODUCTION: '',
            SUSPECTED_CAUSE: '', ROOT_CAUSE: '', SCOPE: '', VERIFICATION: '', IDEA: '', EVIDENCE: '', VALUE: '', EFFORT: '', ALTERNATIVES: '', RATIONALE: '',
            NEXT_STEPS: '', DECISION: 'clarify',
          };
          for (const [key, t] of Object.entries(BUILTIN_TEMPLATES)) {
            const targetName = key === 'constitution' ? path.join('memory', 'constitution.md') : path.join('templates', key + '.md');
            write(path.join(specDir, targetName), fill(t.body, blankVars));
          }
          write(path.join(specDir, 'state.json'), JSON.stringify({ version: 1, activeFeature: null, activeBugfix: null, activeAssessment: null, updatedAt: new Date().toISOString() }, null, 2) + '\n');
          for (const wf of BUILTIN_WORKFLOWS) write(path.join(specDir, 'workflows', wf.id + '.md'), '# Workflow: ' + wf.name + '\n\n' + wf.description + '\n\nSteps: ' + wf.steps.join(' -> ') + '\n\nTools: ' + wf.tools.join(', ') + '\n');
          return jsonText({ ok: true, ...validateSource(), dryRun: a.dryRun === true, created, updated, skipped, planned: a.dryRun === true ? planned : undefined, templates: Object.keys(BUILTIN_TEMPLATES), workflows: BUILTIN_WORKFLOWS.map((w) => w.id), next: ['spec_kit_constitution', 'spec_kit_specify'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'constitution',
      description: 'Read or write .specify/memory/constitution.md. Provide content or principles (+ optional version) to preview/write with dryRun; without input returns the current constitution.',
      inputSchema: { type: 'object', properties: { content: { type: 'string' }, principles: { type: ['array', 'string'], items: { type: 'string' } }, version: { type: 'string' }, dryRun: { type: 'boolean' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const file = path.join(specDir, 'memory', 'constitution.md');
          const hasInput = a.content != null || a.principles != null;
          if (!hasInput) {
            if (!exists(file)) return errResult('constitution not found; run spec_kit_init or provide principles/content');
            return jsonText({ ok: true, path: rel(file), content: cap(readText(file)) });
          }
          const version = str(a.version || '1.0.0');
          const content = a.content != null ? String(a.content) : '# Project Constitution\n\n- Version: ' + version + '\n- Ratified: ' + today() + '\n- Last amended: ' + today() + '\n\n## Core Principles\n\n' + asStrArray(a.principles).map((p, i) => (i + 1) + '. ' + p).join('\n') + '\n\n## Governance\n\n- Amendments require rationale and a version update.\n';
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, path: rel(file), bytes: Buffer.byteLength(content, 'utf8'), preview: cap(content, 4000) });
          writeText(file, content + (content.endsWith('\n') ? '' : '\n'));
          return jsonText({ ok: true, path: rel(file), bytes: Buffer.byteLength(content, 'utf8'), version });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'specify',
      description: 'Create a numbered feature specification (.specify/specs/NNN-slug/spec.md) with summary, goals, user stories, requirements, success criteria and edge cases; updates activeFeature. Supports dryRun and overwrite (overwrite replaces the matching feature by id prefix or slug in place instead of allocating a new id).',
      inputSchema: { type: 'object', properties: { feature: { type: 'string', description: 'Feature title or description' }, slug: { type: 'string' }, id: { type: 'string' }, userStories: { type: ['array', 'string'], items: { type: 'string' } }, requirements: { type: ['array', 'string'], items: { type: 'string' } }, successCriteria: { type: ['array', 'string'], items: { type: 'string' } }, edgeCases: { type: ['array', 'string'], items: { type: 'string' } }, outOfScope: { type: ['array', 'string'], items: { type: 'string' } }, dependencies: { type: ['array', 'string'], items: { type: 'string' } }, openQuestions: { type: ['array', 'string'], items: { type: 'string' } }, overwrite: { type: 'boolean' }, dryRun: { type: 'boolean' } }, required: ['feature'] },
      handler: async (a) => {
        try {
          a = a || {};
          const title = str(a.feature || a.title || a.description).trim();
          if (!title) return errResult('feature is required');
          const dirs = featureDirs();
          let slug = slugify(a.slug || title);
          const requestedId = str(a.id || '').trim();
          const existingSlugRef = dirs.find((d) => d.slice(d.indexOf('-') + 1) === slug) || null;
          let existingRef = null;
          let id = '';
          if (/^\d{3,}$/.test(requestedId)) {
            id = requestedId.padStart(3, '0');
            if (a.overwrite === true) existingRef = dirs.find((d) => d.startsWith(id + '-')) || null;
          } else if (a.overwrite === true) {
            existingRef = existingSlugRef;
            if (existingRef) id = existingRef.slice(0, existingRef.indexOf('-'));
          }
          if (!existingRef && !requestedId && existingSlugRef && a.overwrite !== true) {
            const dup = path.join(specDir, 'specs', existingSlugRef, 'spec.md');
            if (exists(dup)) return errResult('spec already exists: ' + rel(dup) + ' (pass overwrite:true to replace)');
          }
          if (!id) {
            let max = 0; for (const d of dirs) max = Math.max(max, Number(d.slice(0, 3)) || 0);
            id = String(max + 1).padStart(3, '0');
          }
          let ref;
          if (existingRef) {
            ref = existingRef;
            slug = existingRef.slice(existingRef.indexOf('-') + 1);
          } else {
            ref = id + '-' + slug;
          }
          const file = path.join(specDir, 'specs', ref, 'spec.md');
          const existedBefore = exists(file);
          if (existedBefore && a.overwrite !== true && a.dryRun !== true) return errResult('spec already exists: ' + rel(file) + ' (pass overwrite:true to replace)');
          const content = fill(BUILTIN_TEMPLATES.spec.body, {
            TITLE: title, ID: ref, DATE: today(), SUMMARY: title,
            GOALS: bulletList(a.goals || a.userStories, '- Define the intended user outcome and scope.'),
            OUT_OF_SCOPE: bulletList(a.outOfScope, '- None recorded yet.'),
            USER_STORIES: (() => { const list = capList(asStrArray(a.userStories)); return list.length ? list.map((x, i) => (i + 1) + '. As a user, I want ' + x + '.').join('\n') : '1. As a user, I want the described feature to work reliably.'; })(),
            REQUIREMENTS: numberedReqs(a.requirements, 'FR', '- FR-001: [NEEDS CLARIFICATION] Describe the primary behavior and acceptance criteria.'),
            SUCCESS_CRITERIA: numberedReqs(a.successCriteria, 'SC', '- SC-001: [NEEDS CLARIFICATION] Define an observable success metric.'),
            EDGE_CASES: bulletList(a.edgeCases, '- Empty input\n- Invalid or missing dependency\n- Permission or quota limit reached'),
            DEPENDENCIES: bulletList(a.dependencies, '- Project conventions and existing architecture\n- Environment and configuration prerequisites'),
            OPEN_QUESTIONS: bulletList(a.openQuestions, '- [ ] Confirm unresolved requirements with stakeholders.'),
          });
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, id, slug, feature: ref, path: rel(file), bytes: Buffer.byteLength(content, 'utf8'), preview: cap(content, 4000) });
          writeText(file, content);
          writeState({ activeFeature: ref });
          return jsonText({ ok: true, id, slug, feature: ref, path: rel(file), ...(existedBefore ? { updated: true } : { created: true }), next: ['spec_kit_clarify', 'spec_kit_plan', 'spec_kit_tasks'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'clarify',
      description: 'Record clarification questions/answers for the active or specified feature in clarifications.md and return open question counts.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' }, questions: { type: ['array', 'string'], items: { type: ['string', 'object'] } }, answers: { type: 'array', items: { type: 'object' } }, clarifications: { type: 'array', items: { type: 'object' } }, note: { type: 'string' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const dir = featureDir(ref);
          const file = path.join(dir, 'clarifications.md');
          const lines = [];
          const sectionAt = new Date().toISOString();
          for (const q of (Array.isArray(a.questions) ? a.questions : [])) {
            const question = typeof q === 'string' ? q : str(q && (q.question || q.text || q.title));
            if (question) lines.push('- [ ] Q: ' + question);
          }
          for (const item of [...(Array.isArray(a.answers) ? a.answers : []), ...(Array.isArray(a.clarifications) ? a.clarifications : [])]) {
            if (!item || typeof item !== 'object') continue;
            const question = str(item.question || item.q);
            const answer = str(item.answer || item.decision || item.clarification);
            if (!question && !answer) continue;
            lines.push('- [x] Q: ' + (question || '(answered)'));
            lines.push('  - Answer: ' + answer + (item.status ? ' [' + str(item.status) + ']' : ''));
          }
          if (a.note) lines.push('- [x] Note: ' + str(a.note).replace(/\s+/g, ' ').trim());
          if (!lines.length) return errResult('provide questions, answers, clarifications or note');
          const existing = exists(file) ? readText(file) : '# Clarifications\n';
          const appended = existing.replace(/\s+$/, '') + '\n\n## ' + sectionAt + '\n\n' + lines.join('\n') + '\n';
          writeText(file, appended);
          const all = parseOpenQuestions(appended);
          return jsonText({ ok: true, feature: ref, path: rel(file), added: lines.filter((l) => /^- \[/.test(l)).length, openQuestions: all.open.length, resolvedQuestions: all.resolved.length });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'plan',
      description: 'Create or update the implementation plan (plan.md) for a feature with architecture, components, data/contracts, constraints, testing, phases, risks and rollout.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' }, content: { type: 'string' }, summary: { type: 'string' }, architecture: { type: 'string' }, components: { type: ['array', 'string'], items: { type: 'string' } }, dataModel: { type: 'string' }, constraints: { type: ['array', 'string'], items: { type: 'string' } }, testing: { type: ['array', 'string'], items: { type: 'string' } }, phases: { type: ['array', 'string'], items: { type: ['string', 'object'] } }, risks: { type: ['array', 'string'], items: { type: 'string' } }, rollout: { type: 'string' }, overwrite: { type: 'boolean' }, dryRun: { type: 'boolean' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const dir = featureDir(ref);
          const specText = readText(path.join(dir, 'spec.md'));
          const title = (specText.match(/^# Feature Specification:\s*(.+)$/m) || [])[1] || ref;
          const file = path.join(dir, 'plan.md');
          if (exists(file) && a.overwrite !== true && a.dryRun !== true) return errResult('plan already exists: ' + rel(file) + ' (pass overwrite:true to replace)');
          const phases = (Array.isArray(a.phases) ? a.phases : []).map((p, i) => p && typeof p === 'object' ? '- Phase ' + (i + 1) + ': ' + str(p.name || p.title || p.phase || 'Implementation') + (p.details || p.goal ? ' — ' + str(p.details || p.goal) : '') : '- Phase ' + (i + 1) + ': ' + str(p));
          const content = a.content != null ? String(a.content) : fill(BUILTIN_TEMPLATES.plan.body, {
            TITLE: title, FEATURE: ref, DATE: today(), SUMMARY: str(a.summary || ('Implement ' + title + ' according to the feature specification.')),
            ARCHITECTURE: str(a.architecture || 'Describe module boundaries, data flow and integration points. Keep changes aligned with existing project patterns.'),
            COMPONENTS: bulletList(a.components, '- Core domain logic\n- API / adapter layer\n- Tests and fixtures'),
            DATA_MODEL: str(a.dataModel || 'Document data structures, persistence changes and external contracts.'),
            CONSTRAINTS: bulletList(a.constraints, '- Preserve existing public APIs unless specified otherwise\n- Keep changes inside allowed project roots'),
            TESTING: bulletList(a.testing, '- Unit tests for core behavior\n- Integration tests for cross-module flows\n- Regression test for each success criterion'),
            PHASES: phases.length ? phases.join('\n') : '- Phase 1: Foundation and contracts\n- Phase 2: Core implementation\n- Phase 3: Verification and hardening',
            RISKS: bulletList(a.risks, '- Scope creep — mitigate with task-level acceptance criteria\n- Regression risk — mitigate with targeted tests'),
            ROLLOUT: str(a.rollout || 'Document rollout steps, feature flags if needed, and rollback procedure.'),
          });
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, feature: ref, path: rel(file), bytes: Buffer.byteLength(content, 'utf8'), preview: cap(content, 4000) });
          writeText(file, content);
          writeState({ activeFeature: ref });
          return jsonText({ ok: true, feature: ref, path: rel(file), created: true, specBytes: specText.length, next: ['spec_kit_tasks', 'spec_kit_analyze'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'tasks',
      description: 'Create or regenerate tasks.md for a feature. Accepts explicit tasks (strings or {title,phase,acceptance}) or derives tasks from spec requirements/plan phases.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' }, tasks: { type: 'array', items: { type: ['string', 'object'] } }, overwrite: { type: 'boolean' }, dryRun: { type: 'boolean' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const dir = featureDir(ref);
          const file = path.join(dir, 'tasks.md');
          if (exists(file) && a.overwrite !== true && a.dryRun !== true) return errResult('tasks already exist: ' + rel(file) + ' (pass overwrite:true to regenerate)');
          let specs = [];
          if (Array.isArray(a.tasks) && a.tasks.length) {
            specs = a.tasks.map((t) => t && typeof t === 'object' ? { title: str(t.title || t.task || t.name || 'Task'), phase: str(t.phase || 'General'), acceptance: str(t.acceptance || t.done || '') } : { title: str(t), phase: 'General', acceptance: '' });
          } else {
            const spec = readText(path.join(dir, 'spec.md'));
            const plan = readText(path.join(dir, 'plan.md'));
            const reqs = [...spec.matchAll(/^- (FR-\d+):\s*(.+)$/gm)].slice(0, 20).map((m) => ({ title: 'Implement ' + m[1] + ': ' + m[2].slice(0, 140), phase: 'Requirements', acceptance: m[1] + ' behavior verified' }));
            const phaseLines = [...plan.matchAll(/^- Phase \d+:\s*(.+)$/gm)].slice(0, 10).map((m) => ({ title: 'Complete ' + m[1].slice(0, 120), phase: 'Delivery', acceptance: 'Phase outcomes verified' }));
            specs = reqs.length ? [...reqs, { title: 'Add regression tests and verify success criteria', phase: 'Verification', acceptance: 'All success criteria pass' }] : [...phaseLines, { title: 'Implement core behavior', phase: 'Implementation', acceptance: 'Requirements satisfied' }, { title: 'Add tests and verify', phase: 'Verification', acceptance: 'Targeted and regression tests pass' }];
            if (!specs.length) specs = [{ title: 'Review specification and plan', phase: 'Foundation', acceptance: 'Scope confirmed' }, { title: 'Implement feature', phase: 'Implementation', acceptance: 'Requirements satisfied' }, { title: 'Verify and document', phase: 'Verification', acceptance: 'Tests pass and docs updated' }];
          }
          const tasks = specs.map((s, i) => ({ mark: ' ', id: 'T' + String(i + 1).padStart(3, '0'), title: s.title, phase: s.phase || 'General', acceptance: s.acceptance || '', note: '' }));
          const content = renderTasks(ref, tasks);
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, feature: ref, path: rel(file), taskCount: tasks.length, tasks: tasks.map(taskSummary), preview: cap(content, 4000) });
          writeText(file, content);
          writeState({ activeFeature: ref });
          return jsonText({ ok: true, feature: ref, path: rel(file), created: true, taskCount: tasks.length, tasks: tasks.map(taskSummary), next: ['spec_kit_analyze', 'spec_kit_implement'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'analyze',
      description: 'Read-only cross-artifact consistency analysis for a feature: checks spec/plan/tasks/checklist/constitution presence, placeholders, duplicate IDs, task quality and open clarifications; returns score, grade and findings.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const dir = path.join(specDir, 'specs', ref);
          const specPath = path.join(dir, 'spec.md'); const planPath = path.join(dir, 'plan.md'); const tasksPath = path.join(dir, 'tasks.md'); const clarPath = path.join(dir, 'clarifications.md');
          const spec = readText(specPath); const plan = readText(planPath); const tasksText = readText(tasksPath);
          const findings = [];
          const add = (severity, artifact, message) => findings.push({ severity, artifact, message });
          const art = { spec: exists(specPath), plan: exists(planPath), tasks: exists(tasksPath), clarifications: exists(clarPath), constitution: exists(path.join(specDir, 'memory', 'constitution.md')), checklist: (() => { try { return fs.readdirSync(path.join(dir, 'checklists')).some((f) => f.endsWith('.md')); } catch (_) { return false; } })() };
          if (!art.spec) add('error', 'spec.md', 'Feature specification is missing');
          if (!art.plan) add('warning', 'plan.md', 'Implementation plan is missing');
          if (!art.tasks) add('warning', 'tasks.md', 'Task list is missing');
          if (!art.constitution) add('info', 'constitution.md', 'Project constitution is missing');
          if (!art.checklist) add('info', 'checklist', 'No review checklist generated yet');
          const tasks = parseTasks(tasksText);
          const taskIds = new Set();
          for (const t of tasks) {
            if (taskIds.has(t.id)) add('error', 'tasks.md', 'Duplicate task ID: ' + t.id);
            taskIds.add(t.id);
            if (!t.acceptance) add('warning', 'tasks.md', t.id + ' has no acceptance criterion');
            if (!t.phase) add('warning', 'tasks.md', t.id + ' has no phase');
          }
          if (art.tasks && !tasks.length) add('error', 'tasks.md', 'No parsable tasks found');
          const reqIds = new Set();
          for (const m of spec.matchAll(/^- (FR-\d+):/gm)) {
            if (reqIds.has(m[1])) add('error', 'spec.md', 'Duplicate requirement ID: ' + m[1]);
            reqIds.add(m[1]);
          }
          if (art.spec && !reqIds.size) add('warning', 'spec.md', 'No FR-### requirements found');
          for (const [artifact, textContent] of [['spec.md', spec], ['plan.md', plan], ['tasks.md', tasksText]]) {
            const count = (textContent.match(/\[NEEDS CLARIFICATION\]|\bTBD\b|\bTODO\b/gi) || []).length;
            if (count) add('warning', artifact, count + ' unresolved placeholder marker(s) found');
          }
          const parsedClar = parseOpenQuestions(readText(clarPath));
          if (parsedClar.open.length) add('warning', 'clarifications.md', parsedClar.open.length + ' open clarification question(s)');
          const errors = findings.filter((f) => f.severity === 'error').length;
          const warnings = findings.filter((f) => f.severity === 'warning').length;
          const infos = findings.filter((f) => f.severity === 'info').length;
          const score = Math.max(0, 100 - errors * 25 - warnings * 6 - infos * 1);
          const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 55 ? 'D' : 'F';
          return jsonText({ ok: true, feature: ref, artifacts: art, counts: { tasks: tasks.length, requirements: reqIds.size, openClarifications: parsedClar.open.length, errors, warnings, infos }, score, grade, passed: errors === 0, findings, nextActions: errors ? ['Resolve error findings before implementation'] : warnings ? ['Address warnings or confirm they are acceptable'] : ['Ready for implementation'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'checklist',
      description: 'Generate a review checklist for a feature under checklists/<name>.md with category prompts (requirements, architecture, security, testing, ux, performance, operations) or custom items.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' }, name: { type: 'string' }, categories: { type: 'array', items: { type: 'string' } }, items: { type: 'array', items: { type: 'string' } }, overwrite: { type: 'boolean' }, dryRun: { type: 'boolean' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const name = slugify(a.name || 'quality');
          const file = path.join(specDir, 'specs', ref, 'checklists', name + '.md');
          if (exists(file) && a.overwrite !== true && a.dryRun !== true) return errResult('checklist already exists: ' + rel(file) + ' (pass overwrite:true to replace)');
          const cats = (Array.isArray(a.categories) && a.categories.length ? a.categories : ['requirements', 'architecture', 'security', 'testing', 'operations']).map((c) => slugify(c)).filter(Boolean);
          const sections = [];
          let itemCount = 0;
          for (const cat of cats) {
            const prompts = CHECKLIST_PROMPTS[cat] || ['Review ' + cat + ' concerns and record evidence'];
            sections.push('## ' + cat.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()));
            for (const p of prompts) { sections.push('- [ ] ' + p); itemCount += 1; }
            sections.push('');
          }
          const custom = asStrArray(a.items);
          if (custom.length) { sections.push('## Custom'); for (const p of custom) { sections.push('- [ ] ' + p); itemCount += 1; } sections.push(''); }
          const content = fill(BUILTIN_TEMPLATES.checklist.body, { NAME: name.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()), FEATURE: ref, DATE: today(), SECTIONS: sections.join('\n') });
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, feature: ref, path: rel(file), itemCount, categories: cats, preview: cap(content, 4000) });
          writeText(file, content);
          return jsonText({ ok: true, feature: ref, path: rel(file), itemCount, categories: cats });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'task_update',
      description: 'Update task status checkbox(es) in tasks.md (todo/in_progress/done/blocked) or delete task(s) with status deleted; validates task IDs and returns new progress. Deleting removes the task line(s) and keeps the remaining task IDs unchanged.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' }, taskId: { type: 'string' }, taskIds: { type: 'array', items: { type: 'string' } }, status: { type: 'string', enum: ['todo', 'in_progress', 'done', 'blocked', 'deleted'] }, note: { type: 'string' } }, required: ['status'] },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const file = path.join(specDir, 'specs', ref, 'tasks.md');
          if (!exists(file)) return errResult('tasks.md not found for ' + ref);
          const tasks = parseTasks(readText(file));
          if (!tasks.length) return errResult('no parsable tasks in ' + rel(file));
          const wanted = new Set([...(Array.isArray(a.taskIds) ? a.taskIds : []), ...(a.taskId ? [a.taskId] : [])].map((x) => String(x).trim()).filter(Boolean));
          if (!wanted.size) return errResult('taskId or taskIds is required');
          const normalizedStatus = String(a.status || '').trim().toLowerCase().replace(/[-\s]+/g, '_');
          if (normalizedStatus === 'deleted' || normalizedStatus === 'delete' || normalizedStatus === 'remove') {
            const deleted = tasks.filter((t) => wanted.has(t.id));
            const missing = [...wanted].filter((id) => !tasks.some((t) => t.id === id));
            if (!deleted.length) return errResult('task ID(s) not found: ' + [...wanted].join(', '));
            const remaining = tasks.filter((t) => !wanted.has(t.id));
            writeText(file, renderTasks(ref, remaining));
            const done = remaining.filter((t) => t.mark === 'x').length;
            return jsonText({ ok: true, feature: ref, path: rel(file), status: 'deleted', deleted: deleted.map(taskSummary), missing, progress: { done, total: remaining.length, percent: remaining.length ? Math.round(done * 100 / remaining.length) : 0 } });
          }
          const mark = markOfStatus(a.status);
          const updated = [];
          for (const t of tasks) {
            if (!wanted.has(t.id)) continue;
            t.mark = mark;
            if (a.note) t.note = str(a.note).slice(0, 500);
            updated.push(taskSummary(t));
          }
          const missing = [...wanted].filter((id) => !tasks.some((t) => t.id === id));
          if (!updated.length) return errResult('task ID(s) not found: ' + [...wanted].join(', '));
          writeText(file, renderTasks(ref, tasks));
          const done = tasks.filter((t) => t.mark === 'x').length;
          return jsonText({ ok: true, feature: ref, path: rel(file), status: a.status, updated, missing, progress: { done, total: tasks.length, percent: tasks.length ? Math.round(done * 100 / tasks.length) : 0 } });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'implement',
      description: 'Select next pending task(s) from tasks.md, return a compact implementation packet with spec/plan context, and optionally mark selected tasks in_progress. Use spec_kit_task_update to mark completion.',
      inputSchema: { type: 'object', properties: { feature: { type: 'string' }, taskId: { type: 'string' }, limit: { type: 'number' }, markInProgress: { type: 'boolean' }, contextChars: { type: 'number' } } },
      handler: async (a) => {
        try {
          a = a || {};
          const ref = resolveFeature(a.feature);
          const dir = path.join(specDir, 'specs', ref);
          const tasksPath = path.join(dir, 'tasks.md');
          if (!exists(tasksPath)) return errResult('tasks.md not found for ' + ref);
          const tasks = parseTasks(readText(tasksPath));
          const limit = Math.min(Math.max(Number(a.limit) || 1, 1), 20);
          let selected;
          if (a.taskId) { selected = tasks.filter((t) => t.id === String(a.taskId)); if (!selected.length) return errResult('task not found: ' + a.taskId); }
          else selected = tasks.filter((t) => t.mark === ' ' || t.mark === '-').slice(0, limit);
          const marked = [];
          if (a.markInProgress === true) {
            for (const t of selected) if (t.mark === ' ') { t.mark = '-'; marked.push(t.id); }
            if (marked.length) writeText(tasksPath, renderTasks(ref, tasks));
          }
          const ctxChars = Math.min(Math.max(Number(a.contextChars) || 6000, 500), 40000);
          const specText = readText(path.join(dir, 'spec.md'));
          const planText = readText(path.join(dir, 'plan.md'));
          const done = tasks.filter((t) => t.mark === 'x').length;
          return jsonText({
            ok: true, feature: ref, complete: tasks.length > 0 && done === tasks.length && !selected.length,
            nextTasks: selected.map(taskSummary), markedInProgress: marked,
            progress: { done, total: tasks.length, remaining: tasks.filter((t) => t.mark === ' ' || t.mark === '-').length },
            context: { spec: rel(path.join(dir, 'spec.md')), plan: exists(path.join(dir, 'plan.md')) ? rel(path.join(dir, 'plan.md')) : null, specExcerpt: cap(specText, Math.floor(ctxChars / 2)), planExcerpt: planText ? cap(planText, Math.floor(ctxChars / 2)) : '' },
            instructions: ['Read the task acceptance criteria and linked spec requirements.', 'Make the smallest coherent change inside allowed project roots.', 'Verify with targeted tests, lsp diagnostics and analyze.', 'Mark tasks done with spec_kit_task_update when evidence confirms completion.'],
          });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'bugfix',
      description: 'Create a bug-fix dossier under .specify/bugfixes/NNN-slug/fix.md with problem, symptoms, reproduction, cause, scope, verification and risks; updates activeBugfix. overwrite replaces the matching dossier by id prefix or slug in place.',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' }, slug: { type: 'string' }, id: { type: 'string' }, symptoms: { type: ['array', 'string'], items: { type: 'string' } }, reproduction: { type: ['array', 'string'], items: { type: 'string' } }, suspectedCause: { type: 'string' }, rootCause: { type: 'string' }, scope: { type: ['array', 'string'], items: { type: 'string' } }, verification: { type: ['array', 'string'], items: { type: 'string' } }, risks: { type: ['array', 'string'], items: { type: 'string' } }, overwrite: { type: 'boolean' }, dryRun: { type: 'boolean' } }, required: ['title'] },
      handler: async (a) => {
        try {
          a = a || {};
          const title = str(a.title || a.description).trim();
          if (!title) return errResult('title is required');
          const base = path.join(specDir, 'bugfixes');
          const dirs = refDirs('bugfixes');
          let slug = slugify(a.slug || title);
          const requestedId = str(a.id || '').trim();
          const existingSlugRef = dirs.find((d) => d.slice(d.indexOf('-') + 1) === slug) || null;
          let existingRef = null;
          let id = '';
          if (/^\d{3,}$/.test(requestedId)) {
            id = requestedId.padStart(3, '0');
            if (a.overwrite === true) existingRef = dirs.find((d) => d.startsWith(id + '-')) || null;
          } else if (a.overwrite === true) {
            existingRef = existingSlugRef;
            if (existingRef) id = existingRef.slice(0, existingRef.indexOf('-'));
          }
          if (!existingRef && !requestedId && existingSlugRef && a.overwrite !== true) {
            const dup = path.join(base, existingSlugRef, 'fix.md');
            if (exists(dup)) return errResult('bugfix already exists: ' + rel(dup) + ' (pass overwrite:true to replace)');
          }
          if (!id) id = nextId(base, 'fix.md');
          let ref;
          if (existingRef) { ref = existingRef; slug = existingRef.slice(existingRef.indexOf('-') + 1); }
          else ref = id + '-' + slug;
          const file = path.join(base, ref, 'fix.md');
          const existedBefore = exists(file);
          if (existedBefore && a.overwrite !== true && a.dryRun !== true) return errResult('bugfix already exists: ' + rel(file) + ' (pass overwrite:true to replace)');
          const content = fill(BUILTIN_TEMPLATES.bugfix.body, {
            TITLE: title, ID: ref, DATE: today(), SUMMARY: str(a.description || title),
            SYMPTOMS: bulletList(a.symptoms, '- Describe observed behavior and impact.'),
            REPRODUCTION: bulletList(a.reproduction, '- List exact steps, inputs or failing test.'),
            SUSPECTED_CAUSE: str(a.suspectedCause || 'Investigate logs, stack traces and recent changes.'),
            ROOT_CAUSE: str(a.rootCause || 'To be confirmed with evidence.'),
            SCOPE: bulletList(a.scope, '- Identify the minimal files and behaviors to change.'),
            VERIFICATION: bulletList(a.verification, '- Add a regression test reproducing the bug\n- Run targeted tests and static diagnostics'),
            RISKS: bulletList(a.risks, '- Check adjacent call paths for regressions.'),
          });
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, id, slug, bugfix: ref, path: rel(file), preview: cap(content, 4000) });
          writeText(file, content);
          writeState({ activeBugfix: ref });
          return jsonText({ ok: true, id, slug, bugfix: ref, path: rel(file), ...(existedBefore ? { updated: true } : { created: true }), next: ['Fix the cause with scoped changes', 'Verify with regression tests', 'Record verification in fix.md'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'assess',
      description: 'Create an evidence-backed idea assessment under .specify/assessments/NNN-slug/assessment.md with decision go|clarify|stop, value, effort, risks and next steps. overwrite replaces the matching assessment by id prefix or slug in place.',
      inputSchema: { type: 'object', properties: { idea: { type: 'string' }, title: { type: 'string' }, slug: { type: 'string' }, id: { type: 'string' }, evidence: { type: ['array', 'string'], items: { type: 'string' } }, value: { type: 'string' }, effort: { type: 'string' }, risks: { type: ['array', 'string'], items: { type: 'string' } }, alternatives: { type: ['array', 'string'], items: { type: 'string' } }, decision: { type: 'string', enum: ['go', 'clarify', 'stop'] }, rationale: { type: 'string' }, nextSteps: { type: ['array', 'string'], items: { type: 'string' } }, overwrite: { type: 'boolean' }, dryRun: { type: 'boolean' } }, required: ['idea'] },
      handler: async (a) => {
        try {
          a = a || {};
          const idea = str(a.idea || a.title).trim();
          if (!idea) return errResult('idea is required');
          const base = path.join(specDir, 'assessments');
          const dirs = refDirs('assessments');
          let slug = slugify(a.slug || idea);
          const requestedId = str(a.id || '').trim();
          const existingSlugRef = dirs.find((d) => d.slice(d.indexOf('-') + 1) === slug) || null;
          let existingRef = null;
          let id = '';
          if (/^\d{3,}$/.test(requestedId)) {
            id = requestedId.padStart(3, '0');
            if (a.overwrite === true) existingRef = dirs.find((d) => d.startsWith(id + '-')) || null;
          } else if (a.overwrite === true) {
            existingRef = existingSlugRef;
            if (existingRef) id = existingRef.slice(0, existingRef.indexOf('-'));
          }
          if (!existingRef && !requestedId && existingSlugRef && a.overwrite !== true) {
            const dup = path.join(base, existingSlugRef, 'assessment.md');
            if (exists(dup)) return errResult('assessment already exists: ' + rel(dup) + ' (pass overwrite:true to replace)');
          }
          if (!id) id = nextId(base, 'assessment.md');
          let ref;
          if (existingRef) { ref = existingRef; slug = existingRef.slice(existingRef.indexOf('-') + 1); }
          else ref = id + '-' + slug;
          const file = path.join(base, ref, 'assessment.md');
          const existedBefore = exists(file);
          if (existedBefore && a.overwrite !== true && a.dryRun !== true) return errResult('assessment already exists: ' + rel(file) + ' (pass overwrite:true to replace)');
          const decision = ['go', 'clarify', 'stop'].includes(str(a.decision)) ? str(a.decision) : 'clarify';
          const content = fill(BUILTIN_TEMPLATES.assessment.body, {
            TITLE: str(a.title || idea), ID: ref, DATE: today(), DECISION: decision, IDEA: idea,
            EVIDENCE: bulletList(a.evidence, '- Record facts, measurements or user signals.'),
            VALUE: str(a.value || 'Describe expected outcome and who benefits.'),
            EFFORT: str(a.effort || 'Estimate implementation, validation and maintenance effort.'),
            RISKS: bulletList(a.risks, '- List unknowns and failure modes.'),
            ALTERNATIVES: bulletList(a.alternatives, '- Consider build/buy/defer options.'),
            RATIONALE: str(a.rationale || 'Explain why the recommendation follows from evidence, value, effort and risk.'),
            NEXT_STEPS: bulletList(a.nextSteps, decision === 'go' ? '- Create a feature specification with spec_kit_specify' : decision === 'clarify' ? '- Gather missing evidence before committing' : '- Document why the idea is stopped and revisit triggers'),
          });
          if (a.dryRun === true) return jsonText({ ok: true, dryRun: true, id, slug, assessment: ref, decision, path: rel(file), preview: cap(content, 4000) });
          writeText(file, content);
          writeState({ activeAssessment: ref });
          return jsonText({ ok: true, id, slug, assessment: ref, decision, path: rel(file), ...(existedBefore ? { updated: true } : { created: true }), next: decision === 'go' ? ['spec_kit_specify'] : decision === 'clarify' ? ['Collect evidence and rerun spec_kit_assess'] : ['Stop or defer; record review trigger'] });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'workflows',
      description: 'List built-in clean-room processes (spec-driven development, bug fix, idea assessment) and any project workflow guides under .specify/workflows.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        try {
          let custom = [];
          try { custom = fs.readdirSync(path.join(specDir, 'workflows')).filter((f) => /\.(md|json|ya?ml)$/i.test(f)).map((f) => ({ file: f, path: rel(path.join(specDir, 'workflows', f)) })); } catch (_) { /* no init yet */ }
          return jsonText({ ok: true, builtin: BUILTIN_WORKFLOWS, custom, specDir: rel(specDir) });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'templates',
      description: 'List built-in Spec Kit templates or return one template body by name (constitution, spec, plan, tasks, checklist, bugfix, assessment). Read-only.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } } },
      handler: async (a) => {
        try {
          const a0 = a || {};
          if (a0.name) {
            const key = str(a0.name).trim().toLowerCase().replace(/-/g, '_');
            const t = BUILTIN_TEMPLATES[key];
            if (!t) return errResult('unknown template: ' + a0.name + ' (available: ' + Object.keys(BUILTIN_TEMPLATES).join(', ') + ')');
            return jsonText({ ok: true, name: key, description: t.description, file: t.file, body: cap(t.body, 20000) });
          }
          return jsonText({ ok: true, templates: Object.entries(BUILTIN_TEMPLATES).map(([name, t]) => ({ name, description: t.description, file: t.file, lines: t.body.split(/\r?\n/).length })) });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
  ];

  const resources = [
    { uri: 'spec-kit://status', name: 'Spec Kit workspace status', description: 'Live .specify workspace state and artifacts', mimeType: 'application/json' },
    { uri: 'spec-kit://workflows', name: 'Spec Kit workflows', description: 'Built-in SDD, bugfix and assessment workflows', mimeType: 'application/json' },
    { uri: 'spec-kit://templates', name: 'Spec Kit templates', description: 'Built-in own templates list', mimeType: 'application/json' },
  ];

  async function getPrompt(name, args) {
    const a = args || {};
    const feature = promptArg(a.feature || '');
    if (name === 'specify_feature') {
      return { description: 'Guide a feature through Spec Kit specify -> plan -> tasks -> analyze -> implement', messages: [{ role: 'user', content: { type: 'text', text: 'Run the Spec Kit workflow with Marina tools' + (feature ? ' for: ' + feature : '') + '.\n\n1. `spec_kit_status` to check initialization; `spec_kit_init` if needed.\n2. `spec_kit_constitution` to capture principles if absent.\n3. `spec_kit_specify` with feature/userStories/requirements/successCriteria.\n4. `spec_kit_clarify` for open questions.\n5. `spec_kit_plan` then `spec_kit_tasks`.\n6. `spec_kit_analyze` then `spec_kit_implement` + `spec_kit_task_update`.' } }] };
    }
    if (name === 'fix_bug') {
      return { description: 'Guide a bug through Spec Kit bugfix dossier and verification', messages: [{ role: 'user', content: { type: 'text', text: 'Use the Spec Kit bug-fix workflow' + (feature ? ' for: ' + feature : '') + '.\n\n1. `spec_kit_bugfix` to record symptoms, reproduction, cause and verification plan.\n2. Investigate with semantic/lsp diagnostics and tests.\n3. Fix minimally, add a regression test, verify, and update the dossier/notes.' } }] };
    }
    if (name === 'assess_idea') {
      return { description: 'Guide an evidence-backed idea assessment (go/clarify/stop)', messages: [{ role: 'user', content: { type: 'text', text: 'Run the Spec Kit idea assessment' + (feature ? ' for: ' + feature : '') + '.\n\n1. `spec_kit_assess` with evidence, value, effort, risks and alternatives.\n2. Return a recommendation of go, clarify or stop and explain missing evidence.\n3. Only start `spec_kit_specify` after a go decision.' } }] };
    }
    return null;
  }

  return {
    id: 'spec-kit', name: 'Spec Kit (Marina own adapter)', tools, resources: () => resources,
    async readResource(uri) {
      if (uri === 'spec-kit://status') {
        try {
          const statusTool = tools.find((t) => t.name === 'status');
          const res = await statusTool.handler({});
          return { contents: [{ uri, mimeType: 'application/json', text: res.content[0].text }] };
        } catch (e) { return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ ok: false, error: e.message }) }] }; }
      }
      if (uri === 'spec-kit://workflows') return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ ok: true, builtin: BUILTIN_WORKFLOWS }, null, 2) }] };
      if (uri === 'spec-kit://templates') return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify({ ok: true, templates: Object.entries(BUILTIN_TEMPLATES).map(([name, t]) => ({ name, description: t.description, file: t.file })) }, null, 2) }] };
      throw new Error('unknown spec-kit resource: ' + uri);
    },
    prompts: () => [
      { name: 'specify_feature', description: 'Run Spec-Driven Development for a feature', arguments: [{ name: 'feature', description: 'Feature description or title', required: true }] },
      { name: 'fix_bug', description: 'Run the Spec Kit bug-fix workflow', arguments: [{ name: 'feature', description: 'Bug title or ID', required: false }] },
      { name: 'assess_idea', description: 'Run the Spec Kit idea assessment workflow', arguments: [{ name: 'feature', description: 'Idea title or question', required: false }] },
    ],
    getPrompt,
  };
}

module.exports = { createSpecKitAdapter, BUILTIN_TEMPLATES, BUILTIN_WORKFLOWS };
