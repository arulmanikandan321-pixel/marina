'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const presets = require('../src/presets');
const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { startDashboard } = require('../src/dashboard');
const mem = require('../src/own/memory');
const { createMemoryAdapter } = require('../src/own/memory');
const { createWorkspaceAdapter } = require('../src/own/workspace');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
function textOf(res) { return (res.content || []).map((c) => c.text || '').join('\n'); }

test('project memories: write/list/read/delete under .marina/memory with traversal protection', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p58a-'));
  try {
    const adapter = createMemoryAdapter({}, { projectDir: dir });
    const before = JSON.parse(textOf(await tool(adapter, 'project_list').handler({})));
    assert.equal(before.count, 0);

    const w = await tool(adapter, 'project_write').handler({ name: 'how-to-run-tests', content: '# How to run tests\n\nRun `npm test` from the repo root.' });
    assert.equal(w.isError, undefined);
    const wj = JSON.parse(textOf(w));
    assert.equal(wj.name, 'how-to-run-tests');
    assert.equal(wj.path, 'how-to-run-tests.md');
    assert.ok(fs.existsSync(path.join(dir, '.marina', 'memory', 'how-to-run-tests.md')));

    await tool(adapter, 'project_write').handler({ name: 'guides/deploy', content: '# Deploy\n\nShip it.' });
    const listed = JSON.parse(textOf(await tool(adapter, 'project_list').handler({})));
    assert.equal(listed.count, 2);
    assert.ok(listed.memories.some((m) => m.name === 'how-to-run-tests' && m.title === 'How to run tests'));
    assert.ok(listed.memories.some((m) => m.name === 'guides/deploy'));

    // List entries also carry Tags (from the Tags: footer) + Preview snippet for dashboard tables.
    await tool(adapter, 'project_write').handler({ name: 'tagged-note', content: '# Tagged Note\n\nBody preview text here.\n\nTags: Alpha, beta' });
    const listed2 = JSON.parse(textOf(await tool(adapter, 'project_list').handler({})));
    const tagged = listed2.memories.find((m) => m.name === 'tagged-note');
    assert.deepEqual(tagged.tags, ['alpha', 'beta']);
    assert.match(tagged.snippet, /Body preview text here/);
    const untagged = listed2.memories.find((m) => m.name === 'how-to-run-tests');
    assert.deepEqual(untagged.tags, []);
    assert.match(untagged.snippet, /npm test/);

    const read = JSON.parse(textOf(await tool(adapter, 'project_read').handler({ name: 'how-to-run-tests' })));
    assert.match(read.content, /npm test/);
    const readExt = JSON.parse(textOf(await tool(adapter, 'project_read').handler({ name: 'how-to-run-tests.md' })));
    assert.equal(readExt.name, 'how-to-run-tests');

    // Traversal / absolute names are rejected and nothing escapes the folder.
    for (const bad of ['../evil', 'a/../../evil', '/abs', 'C:\\evil', 'bad name', '']) {
      const res = await tool(adapter, 'project_write').handler({ name: bad, content: 'x' });
      assert.equal(res.isError, true, 'should reject ' + JSON.stringify(bad) + ' -> ' + textOf(res));
    }
    assert.equal(fs.existsSync(path.join(dir, 'evil.md')), false);
    assert.equal(fs.existsSync(path.join(os.tmpdir(), 'evil.md')), false);

    const del = await tool(adapter, 'project_delete').handler({ name: 'guides/deploy' });
    assert.equal(del.isError, undefined);
    const after = JSON.parse(textOf(await tool(adapter, 'project_list').handler({})));
    assert.equal(after.count, 2);
    const delAgain = await tool(adapter, 'project_delete').handler({ name: 'guides/deploy' });
    assert.equal(delAgain.isError, true);
  } finally { rmDir(dir); }
});

test('project memories: resources, recall prompt and mode policy', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p58b-'));
  try {
    const adapter = createMemoryAdapter({}, { projectDir: dir });
    await tool(adapter, 'project_write').handler({ name: 'conventions', content: '# Conventions\n\nUse single quotes and 2-space indent.' });

    const res = adapter.resources();
    const pm = res.find((r) => r.uri.startsWith('memory://project/'));
    assert.ok(pm, 'project memory exposed as resource');
    assert.match(pm.uri, /conventions/);
    const read = adapter.readResource(pm.uri);
    assert.match(read.contents[0].text, /single quotes/);

    const prompt = await adapter.getPrompt('recall', { query: 'conventions' });
    const body = prompt.messages[0].content.text;
    assert.match(body, /Project memory: conventions/);
    assert.match(body, /single quotes/);

    // Policy: writes denied in planning, confirm-gated in interactive, reads allowed in query-projects.
    assert.equal(presets.isToolDisabledByMode('planning', 'memory', 'project_write'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'memory', 'project_delete'), true);
    assert.equal(presets.isToolDisabledByMode('planning', 'memory', 'project_read'), false);
    assert.equal(presets.modeRequiresConfirm('interactive', 'memory', 'project_write'), true);
    assert.equal(presets.modeRequiresConfirm('interactive', 'memory', 'project_delete'), true);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'memory', 'project_list'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'memory', 'project_read'), false);
    assert.equal(presets.isToolDisabledByMode('query-projects', 'memory', 'project_write'), true);
  } finally { rmDir(dir); }
});

test('project memories: initial_instructions surfaces them; dashboard API round-trips', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p58c-'));
  try {
    mem.writeProjectMemory(dir, 'setup-notes', '# Setup\n\nNode 20+, run npm install first.');
    const ws = createWorkspaceAdapter({}, { projectDir: dir });
    const ins = textOf(await tool(ws, 'initial_instructions').handler({}));
    assert.match(ins, /Project memories/);
    assert.match(ins, /setup-notes/);
    assert.match(ins, /memory_project_write/);

    const marina = new Marina(defaultConfig(dir), { projectDir: dir, log: () => {} });
    await marina.init();
    const dash = await startDashboard(marina, { port: 0 });
    try {
      const list = await (await fetch(dash.url + '/api/project-memory')).json();
      assert.equal(list.ok, true);
      assert.equal(list.count, 1);
      assert.equal(list.memories[0].name, 'setup-notes');

      const write = await fetch(dash.url + '/api/project-memory/write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'from-dashboard', content: '# From dashboard\n\nSaved in the browser.' }) });
      assert.equal(write.status, 200);

      const read = await (await fetch(dash.url + '/api/project-memory/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'from-dashboard' }) })).json();
      assert.match(read.content, /Saved in the browser/);

      const traversal = await fetch(dash.url + '/api/project-memory/write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: '../evil', content: 'x' }) });
      assert.equal(traversal.status, 400);

      const page = await (await fetch(dash.url + '/')).text();
      assert.ok(page.includes('Project memories'), 'dashboard shows project memories card');
      assert.ok(page.includes('/api/project-memory'), 'dashboard wires project-memory API');

      const del = await fetch(dash.url + '/api/project-memory/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'from-dashboard' }) });
      assert.equal(del.status, 200);
      const gone = await fetch(dash.url + '/api/project-memory/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'from-dashboard' }) });
      assert.equal(gone.status, 400);
    } finally { await dash.close(); marina.stop(); }
  } finally { rmDir(dir); }
});
