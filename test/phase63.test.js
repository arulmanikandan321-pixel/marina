'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const mem = require('../src/own/memory');
const { createMemoryAdapter } = require('../src/own/memory');
const { PAGE } = require('../src/dashboard');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
function textOf(res) { return (res.content || []).map((c) => c.text || '').join('\n'); }
function withHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p63-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  return Promise.resolve()
    .then(() => fn(home))
    .finally(() => {
      if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
      rmDir(home);
    });
}

test('global memory project scoping: save/list filter and recall prompt isolation', async () => {
  await withHome(async () => {
    assert.equal(mem.normalizeProject('Delivery_App'), 'delivery-app');
    assert.equal(mem.normalizeProject('C:\\Users\\x\\My Project'), 'my-project');
    assert.equal(mem.normalizeProject(''), null);
    assert.equal(mem.normalizeProject(null), null);

    const deliveryAdapter = createMemoryAdapter({}, { projectDir: path.join(os.tmpdir(), 'delivery_app') });
    await tool(deliveryAdapter, 'memory_save').handler({ title: 'Universal rule', content: 'Always verify live.' });
    await tool(deliveryAdapter, 'memory_save').handler({ title: 'Delivery cycles rule', content: 'Delivery App audit cycles run 30x.', project: 'Delivery_App' });
    await tool(deliveryAdapter, 'memory_save').handler({ title: 'Marina only rule', content: 'Marina dashboard port is 4310.', project: 'marina' });

    const summaries = mem.listNoteSummaries();
    assert.equal(summaries.length, 3);
    const byTitle = Object.fromEntries(summaries.map((n) => [n.title, n.project]));
    assert.equal(byTitle['Universal rule'], null);
    assert.equal(byTitle['Delivery cycles rule'], 'delivery-app');
    assert.equal(byTitle['Marina only rule'], 'marina');

    const all = JSON.parse(textOf(await tool(deliveryAdapter, 'memory_list').handler({})));
    assert.equal(all.length, 3);
    const filtered = JSON.parse(textOf(await tool(deliveryAdapter, 'memory_list').handler({ project: 'delivery_app' })));
    const filteredTitles = filtered.map((n) => n.title).sort();
    assert.deepEqual(filteredTitles, ['Delivery cycles rule', 'Universal rule']);

    // Recall in a delivery_app project: universal + delivery notes only.
    const p1 = await deliveryAdapter.getPrompt('recall', { query: '' });
    const body1 = p1.messages[0].content.text;
    assert.match(body1, /Universal rule/);
    assert.match(body1, /Delivery cycles rule/);
    assert.ok(!body1.includes('Marina only rule'), 'marina-scoped note must not leak into delivery_app recall');

    // Recall in a marina project: universal + marina notes only.
    const marinaAdapter = createMemoryAdapter({}, { projectDir: path.join(os.tmpdir(), 'marina') });
    const p2 = await marinaAdapter.getPrompt('recall', { query: '' });
    const body2 = p2.messages[0].content.text;
    assert.match(body2, /Marina only rule/);
    assert.ok(!body2.includes('Delivery cycles rule'), 'delivery-scoped note must not leak into marina recall');

    // Token-based recall: a natural multi-word query matches by any token, not the whole phrase.
    const pTok = await deliveryAdapter.getPrompt('recall', { query: 'delivery cycles audit' });
    const tokBody = pTok.messages[0].content.text;
    assert.match(tokBody, /Delivery cycles rule/);
    assert.match(tokBody, /Universal rule/);
    assert.ok(!tokBody.includes('Marina only rule'), 'token recall still respects project scoping');
    const pUniv = await deliveryAdapter.getPrompt('recall', { query: 'verify live always' });
    assert.match(pUniv.messages[0].content.text, /Universal rule/);

    // Updating a note can set/clear its project scope.
    const deliveryNote = summaries.find((n) => n.title === 'Delivery cycles rule');
    mem.saveNote({ id: deliveryNote.id, title: 'Delivery cycles rule', content: 'Delivery App audit cycles run 30x.', project: '' });
    assert.equal(mem.listNoteSummaries().find((n) => n.id === deliveryNote.id).project, null);
  });
});

test('dashboard: project memories card has a Title/Tags/Updated/Preview table like global Memory', () => {
  assert.ok(PAGE.includes('id="pmTable"'), 'project memory table present');
  assert.ok(PAGE.includes('data-pm-row'), 'project memory rows are clickable');
});

test('dashboard: per-project Settings menu (gear button + popup) is wired', () => {
  assert.ok(!PAGE.includes('id="projSettingsNav"'), 'sidebar Project Settings entry removed (single highlight)');
  assert.ok(PAGE.includes('a.dataset.nav'), 'setActiveNav keys off data-nav, not shared href');
  assert.ok(PAGE.includes('proj-settings'), 'settings button per project row');
  assert.ok(PAGE.includes('openProjectSettings'), 'project settings popup function');
  assert.ok(PAGE.includes('Project settings —'), 'settings popup title');
  assert.ok(PAGE.includes('Config source'), 'settings popup shows config source');
});

test('dashboard: global memory rows are clickable to open the full note popup', () => {
  assert.ok(PAGE.includes('data-mem-row'), 'global memory rows carry data-mem-row');
  assert.ok(PAGE.includes("tr[data-mem-row]"), 'row click handler present');
  assert.ok(PAGE.includes('/api/memory/get?id='), 'popup loads full note content');
});

test('dashboard: global memory form has project field and table shows scope', () => {
  assert.ok(PAGE.includes('id="memProject"'), 'project input present');
  assert.ok(PAGE.includes('blank = all projects'), 'project field explained in placeholder');
  assert.ok(PAGE.includes('(all projects)'), 'table labels universal notes');
});
