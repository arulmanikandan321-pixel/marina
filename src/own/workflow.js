'use strict';
/**
 * Sequential thinking & planning (Marina own, MIT, zero deps).
 * Structured reasoning steps (with revision/branch support) and persistent plans
 * stored under $MARINA_HOME/workflows.json.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { text, errResult, promptArg } = require('./filesystem');
const { getHome } = require('../config');
const { writeFileAtomicSync } = require('../atomicWrite');
const { insideAnyRoot } = require('./safeFs');

function ownGet(obj, key) { return obj && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined; }
function safeObj(v) { return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {}; }
function pruneMap(obj, limit, keepKey) {
  const keys = Object.keys(obj);
  if (keys.length <= limit) return;
  const ordered = keys.sort((x, y) => {
    const ax = ownGet(obj, x) || {}; const ay = ownGet(obj, y) || {};
    return String(ax.updatedAt || ax.createdAt || '').localeCompare(String(ay.updatedAt || ay.createdAt || ''));
  });
  for (const k of ordered) {
    if (Object.keys(obj).length <= limit) break;
    if (k === keepKey) continue;
    delete obj[k];
  }
}
function gitSafeEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^GIT_/i.test(k)) delete env[k];
  env.GIT_TERMINAL_PROMPT = '0';
  return env;
}
function runGitSafe(cwd, args) {
  return new Promise((resolve) => {
    try {
      const { execFile } = require('node:child_process');
      execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: gitSafeEnv(), windowsHide: true, timeout: 10000 }, (err, out) => resolve(err ? null : String(out || '').trim() || null));
    } catch (_) { resolve(null); }
  });
}

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function storeFile() { return path.join(getHome(), 'workflows.json'); }
/** Read a Marina state JSON object only if it is a regular single-link file (refuse links). */
function readStateObject(file) {
  try {
    const lst = fs.lstatSync(file);
    if (lst.isSymbolicLink() || !lst.isFile() || lst.nlink > 1) return {};
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (j && typeof j === 'object' && !Array.isArray(j)) ? j : {};
  } catch (_) { return {}; }
}
function loadStore() {
  const j = readStateObject(storeFile());
  return { sessions: safeObj(j.sessions), plans: safeObj(j.plans) };
}
function saveStore(store) {
  try { writeFileAtomicSync(storeFile(), JSON.stringify(store, null, 2), { encoding: 'utf8' }); return true; }
  catch (_) { return false; }
}
function newId(prefix) { return prefix + '_' + crypto.randomBytes(5).toString('hex'); }

function createWorkflowAdapter(cfg = {}, ctx = {}) {
  const gitRoots = ((cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()]).map((r) => path.resolve(String(r)));
  const projDir = ctx && ctx.projectDir ? path.resolve(String(ctx.projectDir)) : null;
  if (projDir && !gitRoots.includes(projDir)) gitRoots.push(projDir);
  const tools = [
    {
      name: 'think_step', description: 'Structured sequential thinking: append a reasoning step to a thinking session; supports revisions and branches; returns progress guidance.',
      inputSchema: {
        type: 'object',
        properties: {
          thought: { type: 'string' }, thoughtNumber: { type: 'number' }, totalThoughts: { type: 'number' },
          nextThoughtNeeded: { type: 'boolean' }, sessionId: { type: 'string' },
          isRevision: { type: 'boolean' }, revisesThought: { type: 'number' }, branchFromThought: { type: 'number' }, branchId: { type: 'string' },
        },
        required: ['thought'],
      },
      handler: async (a) => {
        const thought = String((a && a.thought) || '').trim();
        if (!thought) return errResult('thought is required');
        const store = loadStore();
        let sid = a.sessionId ? String(a.sessionId) : '';
        let sess = sid ? ownGet(store.sessions, sid) : undefined;
        if (!sess || typeof sess !== 'object' || !Array.isArray(sess.steps)) {
          sid = newId('think');
          sess = { id: sid, createdAt: new Date().toISOString(), steps: [] };
          store.sessions[sid] = sess;
        }
        const n = Number(a.thoughtNumber) || (sess.steps.length + 1);
        const total = Math.max(Number(a.totalThoughts) || n, n, 1);
        const step = {
          number: n, thought: thought.slice(0, 20000), totalThoughts: total,
          nextThoughtNeeded: a.nextThoughtNeeded !== false,
          isRevision: a.isRevision === true, revisesThought: a.revisesThought != null ? Number(a.revisesThought) : null,
          branchFromThought: a.branchFromThought != null ? Number(a.branchFromThought) : null, branchId: a.branchId ? String(a.branchId).slice(0, 200) : null,
          ts: new Date().toISOString(),
        };
        sess.steps.push(step); sess.updatedAt = step.ts;
        if (sess.steps.length > 200) sess.steps = sess.steps.slice(-200);
        pruneMap(store.sessions, 100, sid);
        const persisted = saveStore(store);
        const remaining = Math.max(0, total - n);
        const guidance = step.nextThoughtNeeded
          ? (remaining > 0 ? 'Continue with thought ' + (n + 1) + ' of ' + total + '.' : 'Reached totalThoughts=' + total + '; extend totalThoughts if more reasoning is needed or set nextThoughtNeeded=false to finish.')
          : 'Reasoning marked complete. Summarize conclusions and next actions.';
        return jsonText({ ok: true, sessionId: sid, step, steps: sess.steps.length, nextThoughtNeeded: step.nextThoughtNeeded, guidance, persisted });
      },
    },
    {
      name: 'think_history', description: 'Read a thinking session (sessionId) or list all thinking sessions with step counts.',
      inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const store = loadStore();
        if (a && a.sessionId) {
          const s = ownGet(store.sessions, String(a.sessionId));
          if (!s || typeof s !== 'object' || !Array.isArray(s.steps)) return errResult('thinking session not found: ' + a.sessionId);
          return jsonText({ ok: true, session: { ...s, steps: s.steps.slice(-Math.max(1, Number(a.limit) || 100)) } });
        }
        const list = Object.values(store.sessions).filter((s) => s && typeof s === 'object' && Array.isArray(s.steps)).map((s) => ({ id: s.id, createdAt: s.createdAt, updatedAt: s.updatedAt, steps: s.steps.length, lastThought: s.steps.length && s.steps[s.steps.length - 1] && typeof s.steps[s.steps.length - 1] === 'object' ? String(s.steps[s.steps.length - 1].thought || '').slice(0, 200) : '' })).sort((x, y) => String(y.updatedAt || '').localeCompare(String(x.updatedAt || '')));
        return jsonText({ ok: true, total: list.length, sessions: list.slice(0, Math.max(1, Number(a && a.limit) || 50)) });
      },
    },
    {
      name: 'think_reset', description: 'Delete a thinking session (or all sessions when all:true).',
      inputSchema: { type: 'object', properties: { sessionId: { type: 'string' }, all: { type: 'boolean' } } },
      handler: async (a) => {
        const store = loadStore();
        if (a && a.all === true) { const n = Object.keys(store.sessions).length; store.sessions = {}; saveStore(store); return jsonText({ ok: true, removed: n }); }
        const sid = a && a.sessionId ? String(a.sessionId) : '';
        if (!sid || !ownGet(store.sessions, sid)) return errResult('thinking session not found: ' + sid);
        delete store.sessions[sid]; saveStore(store);
        return jsonText({ ok: true, removed: 1, sessionId: sid });
      },
    },
    {
      name: 'plan_create', description: 'Create a persistent multi-step plan (goal, ordered steps with pending status, owner/notes optional).',
      inputSchema: { type: 'object', properties: { title: { type: 'string' }, goal: { type: 'string' }, steps: { type: 'array', items: { type: ['string', 'object'] } }, tags: { type: 'array', items: { type: 'string' } } }, required: ['title'] },
      handler: async (a) => {
        const title = String((a && a.title) || '').trim(); if (!title) return errResult('title is required');
        const store = loadStore(); const id = newId('plan'); const now = new Date().toISOString();
        const rawSteps = (Array.isArray(a.steps) && a.steps.length ? a.steps : ['Define scope and acceptance criteria', 'Implement changes', 'Verify with tests and review', 'Document and summarize']).slice(0, 200);
        const steps = rawSteps.map((s, i) => typeof s === 'string' ? { number: i + 1, text: s.slice(0, 1000), status: 'pending', note: '' } : { number: i + 1, text: String(s && (s.text || s.title || s.step) || '').slice(0, 1000), status: ['pending', 'in_progress', 'done', 'blocked'].includes(String((s && s.status) || 'pending')) ? String((s && s.status) || 'pending') : 'pending', note: String((s && s.note) || '').slice(0, 1000) });
        const plan = { id, title: title.slice(0, 200), goal: String(a.goal || '').slice(0, 4000), tags: Array.isArray(a.tags) ? a.tags.slice(0, 20).map((t) => String(t).slice(0, 100)) : [], createdAt: now, updatedAt: now, steps };
        store.plans[id] = plan;
        pruneMap(store.plans, 100, id);
        saveStore(store);
        return jsonText({ ok: true, plan });
      },
    },
    {
      name: 'plan_list', description: 'List saved plans with progress counts (done/total) and status.',
      inputSchema: { type: 'object', properties: { status: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const store = loadStore();
        let plans = Object.values(store.plans).filter((p) => p && typeof p === 'object' && Array.isArray(p.steps)).map((p) => {
          const steps = p.steps.filter((s) => s && typeof s === 'object');
          const done = steps.filter((s) => s.status === 'done').length;
          const blocked = steps.filter((s) => s.status === 'blocked').length;
          const inProgress = steps.filter((s) => s.status === 'in_progress').length;
          const status = steps.length && done === steps.length ? 'completed' : blocked ? 'blocked' : (done || inProgress) ? 'in_progress' : 'pending';
          return { id: p.id, title: p.title, goal: p.goal, createdAt: p.createdAt, updatedAt: p.updatedAt, total: steps.length, done, inProgress, blocked, status };
        });
        if (a && a.status) plans = plans.filter((p) => p.status === String(a.status));
        plans.sort((x, y) => String(y.updatedAt || '').localeCompare(String(x.updatedAt || '')));
        return jsonText({ ok: true, total: plans.length, plans: plans.slice(0, Math.max(1, Number(a && a.limit) || 50)) });
      },
    },
    {
      name: 'plan_get', description: 'Get a plan by id with all steps and notes.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      handler: async (a) => {
        const store = loadStore(); const p = ownGet(store.plans, String(a.id || ''));
        if (!p || typeof p !== 'object' || Array.isArray(p)) return errResult('plan not found: ' + (a && a.id));
        return jsonText({ ok: true, plan: p });
      },
    },
    {
      name: 'plan_progress', description: 'Summarize a plan: done/in-progress/blocked/pending counts, percent complete, derived status and next step.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      handler: async (a) => {
        const store = loadStore(); const p = ownGet(store.plans, String(a.id || ''));
        if (!p || typeof p !== 'object' || Array.isArray(p)) return errResult('plan not found: ' + (a && a.id));
        const steps = Array.isArray(p.steps) ? p.steps.filter((x) => x && typeof x === 'object') : [];
        const done = steps.filter((x) => x.status === 'done').length;
        const inProgress = steps.filter((x) => x.status === 'in_progress').length;
        const blocked = steps.filter((x) => x.status === 'blocked').length;
        const pending = steps.filter((x) => x.status === 'pending').length;
        const status = steps.length && done === steps.length ? 'completed' : blocked ? 'blocked' : (done || inProgress) ? 'in_progress' : 'pending';
        const next = steps.find((x) => x.status === 'in_progress') || steps.find((x) => x.status === 'pending') || null;
        return jsonText({
          ok: true, id: p.id, title: p.title, goal: p.goal || '', status,
          total: steps.length, done, inProgress, blocked, pending,
          percent: steps.length ? Math.round(done * 100 / steps.length) : 0,
          nextStep: next ? { number: next.number, text: next.text, status: next.status } : null,
          createdAt: p.createdAt, updatedAt: p.updatedAt,
        });
      },
    },
    {
      name: 'plan_update_step', description: 'Update a plan step status (pending|in_progress|done|blocked), text and/or note. Optionally append a new step when stepNumber is new.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, stepNumber: { type: 'number' }, status: { type: 'string', enum: ['pending', 'in_progress', 'done', 'blocked'] }, note: { type: 'string' }, text: { type: 'string' }, addStep: { type: 'string' }, title: { type: 'string' } }, required: ['id'] },
      handler: async (a) => {
        const store = loadStore(); const p = ownGet(store.plans, String(a.id || ''));
        if (!p || typeof p !== 'object' || Array.isArray(p) || !Array.isArray(p.steps)) return errResult('plan not found: ' + (a && a.id));
        if (a.title) p.title = String(a.title).slice(0, 200);
        if (a.addStep) {
          if (p.steps.length >= 200) return errResult('plan step limit reached (max 200)');
          p.steps.push({ number: p.steps.length + 1, text: String(a.addStep).slice(0, 1000), status: 'pending', note: '' });
        }
        const num = Number(a.stepNumber);
        if (num) {
          let st = p.steps.find((s) => s && s.number === num);
          if (!st && a.text) {
            if (p.steps.length >= 200) return errResult('plan step limit reached (max 200)');
            st = { number: num, text: String(a.text).slice(0, 1000), status: 'pending', note: '' }; p.steps.push(st); p.steps.sort((x, y) => x.number - y.number);
          }
          if (!st) return errResult('step not found: ' + num);
          if (a.status) { const status = String(a.status); if (!['pending', 'in_progress', 'done', 'blocked'].includes(status)) return errResult('invalid status: ' + status); st.status = status; }
          if (a.note != null) st.note = String(a.note).slice(0, 2000);
          if (a.text) st.text = String(a.text).slice(0, 1000);
        } else if (!a.addStep && !a.title) return errResult('provide stepNumber, addStep, or title');
        p.updatedAt = new Date().toISOString(); saveStore(store);
        const done = p.steps.filter((s) => s.status === 'done').length;
        return jsonText({ ok: true, plan: p, progress: { done, total: p.steps.length, percent: p.steps.length ? Math.round(done * 100 / p.steps.length) : 0 } });
      },
    },
    {
      name: 'checkpoint_save', description: 'Save a named coding checkpoint (git HEAD, dirty files, active plans, note/tags) to $MARINA_HOME/checkpoints.json.',
      inputSchema: { type: 'object', properties: { label: { type: 'string' }, note: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, projectDir: { type: 'string' } } },
      handler: async (a) => {
        const label = String((a && a.label) || '').trim(); if (!label) return errResult('label is required');
        const rawProjectDir = a && a.projectDir != null ? String(a.projectDir) : '';
        const projectDir = rawProjectDir ? path.resolve(projDir || gitRoots[0] || process.cwd(), rawProjectDir) : (projDir || path.resolve(process.cwd()));
        if (!insideAnyRoot(projectDir, gitRoots)) return errResult('projectDir outside allowed roots: ' + projectDir);
        const cpFile = path.join(getHome(), 'checkpoints.json');
        const store = readStateObject(cpFile);
        const now = new Date().toISOString();
        const id = newId('cp');
        let head = null, dirty = [];
        try {
          head = await runGitSafe(projectDir, ['rev-parse', 'HEAD']) || null;
          const st = await runGitSafe(projectDir, ['status', '--short']);
          dirty = st ? st.split(/\r?\n/).filter(Boolean).slice(0, 200) : [];
        } catch (_) { /* git optional */ }
        const store2 = loadStore();
        const plans = Object.values(store2.plans).map((p) => ({ id: p.id, title: p.title, done: p.steps.filter((x) => x.status === 'done').length, total: p.steps.length })).slice(0, 20);
        const entry = {
          id, label: label.slice(0, 120), note: String((a && a.note) || '').slice(0, 4000),
          tags: Array.isArray(a && a.tags) ? a.tags.map(String).slice(0, 20) : [],
          createdAt: now, projectDir, head, branch: null, dirtyCount: dirty.length, dirty, plans,
        };
        entry.branch = await runGitSafe(projectDir, ['branch', '--show-current']) || null;
        store[id] = entry;
        const keys = Object.keys(store).sort((x, y) => String(store[y].createdAt || '').localeCompare(String(store[x].createdAt || '')));
        for (const k of keys.slice(100)) delete store[k];
        let persisted = false;
        try { writeFileAtomicSync(cpFile, JSON.stringify(store, null, 2), { encoding: 'utf8' }); persisted = true; } catch (_) { /* ignore */ }
        return jsonText({ ok: true, persisted, checkpoint: entry });
      },
    },
    {
      name: 'checkpoint_list', description: 'List saved coding checkpoints (or get one full checkpoint by id). Read-only.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, limit: { type: 'number' } } },
      handler: async (a) => {
        const cpFile = path.join(getHome(), 'checkpoints.json');
        const store = readStateObject(cpFile);
        if (a && a.id) {
          const entry = ownGet(store, String(a.id));
          if (!entry || typeof entry !== 'object') return errResult('checkpoint not found: ' + a.id);
          return jsonText({ ok: true, checkpoint: entry });
        }
        const list = Object.values(store).filter((c) => c && typeof c === 'object').map((c) => ({ id: c.id, label: c.label, createdAt: c.createdAt, projectDir: c.projectDir, branch: c.branch, head: c.head, dirtyCount: c.dirtyCount, tags: c.tags || [], note: String(c.note || '').slice(0, 160) })).sort((x, y) => String(y.createdAt || '').localeCompare(String(x.createdAt || '')));
        return jsonText({ ok: true, total: list.length, checkpoints: list.slice(0, Math.max(1, Number(a && a.limit) || 50)) });
      },
    },
    {
      name: 'checkpoint_restore', description: 'Restore a saved checkpoint plan-progress snapshot into workflows.json and report recorded git HEAD/branch/dirty files. Non-destructive: never modifies the working tree or git history.',
      inputSchema: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' }, applyPlans: { type: 'boolean' } } },
      handler: async (a) => {
        const cpFile = path.join(getHome(), 'checkpoints.json');
        const store = readStateObject(cpFile);
        const wantId = String((a && a.id) || '');
        const wantLabel = String((a && a.label) || '').toLowerCase();
        const entry = wantId ? ownGet(store, wantId) : Object.values(store).find((c) => c && typeof c === 'object' && String(c.label || '').toLowerCase() === wantLabel);
        if (!entry || typeof entry !== 'object') return errResult('checkpoint not found: ' + (wantId || wantLabel));
        const store2 = loadStore();
        const restoredPlans = [];
        if (a && a.applyPlans === false) {
          // inspection only
        } else {
          for (const snap of (Array.isArray(entry.plans) ? entry.plans : [])) {
            const p = snap && snap.id != null ? ownGet(store2.plans, String(snap.id)) : undefined;
            if (!p || typeof p !== 'object' || !Array.isArray(p.steps)) continue;
            const doneTarget = Math.min(Math.max(Number(snap.done) || 0, 0), p.steps.length);
            p.steps.forEach((s, idx) => { if (s && typeof s === 'object') s.status = idx < doneTarget ? 'done' : 'pending'; });
            p.updatedAt = new Date().toISOString();
            restoredPlans.push({ id: p.id, title: p.title, done: doneTarget, total: p.steps.length });
          }
          if (restoredPlans.length) saveStore(store2);
        }
        let currentHead = null, currentBranch = null;
        try {
          const rawDir = entry.projectDir ? path.resolve(String(entry.projectDir)) : (projDir || null);
          const safeDir = rawDir && insideAnyRoot(rawDir, gitRoots) ? rawDir : null;
          if (safeDir) {
            currentHead = await runGitSafe(safeDir, ['rev-parse', 'HEAD']);
            currentBranch = await runGitSafe(safeDir, ['branch', '--show-current']);
          }
        } catch (_) { /* git optional */ }
        return jsonText({
          ok: true, restoredPlans, appliedPlans: a && a.applyPlans !== false,
          checkpoint: { id: entry.id, label: entry.label, createdAt: entry.createdAt, note: entry.note || '', tags: entry.tags || [], projectDir: entry.projectDir },
          git: { recordHead: entry.head, recordBranch: entry.branch, currentHead, currentBranch, matchesHead: entry.head && currentHead ? entry.head === currentHead : null, dirtyCount: entry.dirtyCount, dirty: (entry.dirty || []).slice(0, 50) },
          note: 'Working tree untouched; use git-own tools to restore files if needed.',
        });
      },
    },
  ];
  function prompts() {
    return [{ name: 'plan_task', description: 'Plan a task step by step with sequential thinking and a persistent plan', arguments: [{ name: 'task', description: 'Task or goal to plan', required: true }] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'plan_task') return null;
    const task = promptArg(args && args.task);
    const text = 'Plan the following task using Marina workflow tools:\nTask: ' + (task || '(ask the user what to plan)') + '\n\nSteps:\n1. Break the task down with think_step calls (one reasoning step at a time).\n2. Save the plan with plan_create (goal + ordered steps).\n3. Work step by step, marking progress with plan_update_step; use checkpoint_save before risky changes.\n4. Finish with plan_progress and summarize what was done.';
    return { description: 'Guided task planning with sequential thinking and a persistent plan', messages: [{ role: 'user', content: { type: 'text', text } }] };
  }
  return { id: 'workflow', tools, prompts, getPrompt };
}

module.exports = { createWorkflowAdapter };
