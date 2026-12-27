'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');
const toolNames = require('../src/toolNames');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
const CANON = /^[a-z0-9]+(?:_[a-z0-9]+)+$/;

test('canonical tool naming: flat snake_case adapter_tool, no __, no stutter, no hyphens, no duplicates; legacy aliases resolve', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p44a-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { memory: { enabled: true }, workspace: { enabled: true }, marina: { enabled: true, roots: [dir], cwd: dir }, 'http-client': { enabled: true } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: true }, tools: { disabled: [] },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const tools = marina.listTools();
    const names = tools.map((t) => t.name);
    assert.equal(new Set(names).size, names.length, 'exposed names must be unique');
    for (const n of names) {
      assert.match(n, CANON, 'non-canonical tool name: ' + n);
      assert.ok(!n.includes('__'), 'double underscore in tool name: ' + n);
      assert.ok(!n.includes('-'), 'hyphen in tool name: ' + n);
      assert.ok(!n.includes('___'), 'triple underscore in tool name: ' + n);
    }
    // Flat canonical names, stutter removed.
    assert.ok(names.includes('marina_eval'));
    assert.ok(names.includes('marina_info'));
    assert.ok(!names.includes('marina_marina_eval'));
    assert.ok(!names.includes('marina_marina_info'));
    assert.ok(names.includes('memory_save'));
    assert.ok(names.includes('memory_list'));
    assert.ok(!names.includes('memory_memory_save'));
    assert.ok(names.includes('http_client_request'));
    assert.ok(names.includes('http_client_batch'));
    assert.ok(!names.includes('http_client_http_request'));
    assert.ok(names.includes('workspace_marina_eval'));

    // Legacy + canonical names both callable and equivalent.
    for (const alias of ['marina_eval', 'marina__eval', 'marina__marina_eval']) {
      const ev = await marina.call(alias, { expression: '6 * 7' });
      assert.ok(!ev.isError, alias + ': ' + ev.content[0].text);
      assert.equal(JSON.parse(ev.content[0].text).result, 42);
    }
    for (const alias of ['workspace_marina_eval', 'workspace__marina_eval']) {
      const wsEval = await marina.call(alias, { expression: '1 + 1' });
      assert.ok(!wsEval.isError, alias + ': ' + wsEval.content[0].text);
      assert.equal(JSON.parse(wsEval.content[0].text).result, 2);
    }
    for (const alias of ['marina_info', 'marina__info', 'marina__marina_info']) {
      const info = await marina.call(alias, {});
      assert.ok(!info.isError, alias + ': ' + info.content[0].text);
      assert.equal(JSON.parse(info.content[0].text).ok, true);
    }
    // findTool resolves canonical, old canonical __, legacy hyphen and stutter forms.
    assert.equal(marina.findTool('marina_eval').canonicalName, 'marina_eval');
    assert.equal(marina.findTool('marina__marina_eval').canonicalName, 'marina_eval');
    assert.equal(marina.findTool('http_client_request').canonicalName, 'http_client_request');
    assert.equal(marina.findTool('http-client__http_request').canonicalName, 'http_client_request');
    assert.equal(marina.findTool('http_client__http_request').canonicalName, 'http_client_request');
    assert.equal(marina.findTool('memory__memory_save').canonicalName, 'memory_save');
    assert.equal(marina.findTool('workspace__marina_eval').canonicalName, 'workspace_marina_eval');

    // Save/read memory through legacy and canonical names; prompt flat names + legacy alias.
    const saved = await marina.call('memory__memory_save', { title: 'Canonical', content: 'hello canonical' });
    assert.ok(!saved.isError, saved.content[0].text);
    for (const alias of ['memory_list', 'memory__list', 'memory__memory_list']) {
      const listed = await marina.call(alias, { query: 'canonical' });
      assert.ok(!listed.isError, alias + ': ' + listed.content[0].text);
      assert.match(listed.content[0].text, /Canonical/);
    }
    const prompts = marina.listPrompts();
    assert.ok(prompts.some((p) => p.name === 'memory_recall' && p.adapter === 'memory'));
    assert.ok(!prompts.some((p) => p.name.includes('__')), 'prompt names must be flat snake_case');
    assert.ok(await marina.getPrompt('memory_recall', { query: 'canonical' }));
    assert.ok(await marina.getPrompt('memory__recall', { query: 'canonical' }));

    // Policy works with canonical and legacy rule keys.
    marina.config.policy = { default: 'allow', perTool: { memory_save: { allow: false } } };
    const denied = await marina.call('memory__memory_save', { title: 'nope', content: 'x' });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /Denied by Marina policy/);
    marina.config.policy = { default: 'allow', perTool: { 'memory__memory_save': { allow: false } } };
    const denied2 = await marina.call('memory_save', { title: 'nope', content: 'x' });
    assert.equal(denied2.isError, true);
    assert.match(denied2.content[0].text, /Denied by Marina policy/);
    marina.config.policy = { default: 'allow', perTool: {} };

    // Tool toggle: canonical and legacy forms match; stored canonical flat name.
    const off = marina.setToolEnabled('memory_save', false);
    assert.equal(off.tool, 'memory_save');
    assert.ok(!marina.listTools().some((t) => t.name === 'memory_save'));
    const blocked = await marina.call('memory__memory_save', { title: 'x', content: 'y' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /disabled in Marina configuration/);
    marina.setToolEnabled('memory_save', true);
    // legacy disable entry also hides canonical tool
    marina.setToolEnabled('memory__memory_save', false);
    assert.deepEqual(marina.config.tools.disabled, ['memory_save']);
    assert.ok(!marina.listTools().some((t) => t.name === 'memory_save'));
    marina.setToolEnabled('memory__save', true);
    assert.ok(marina.listTools().some((t) => t.name === 'memory_save'));
    // legacy stored pattern directly recognized before startup
    marina.config.tools.disabled = ['memory__memory_save'];
    assert.ok(!marina.listTools().some((t) => t.name === 'memory_save'));
    marina.config.tools.disabled = [];
    assert.ok(marina.listTools().some((t) => t.name === 'memory_save'));

    // Audit/usage/execution names are canonical and deduped (canonical + legacy calls share bucket).
    const usage = await (await fetch(dash.url + '/api/tool-usage')).json();
    const row = usage.tools.find((t) => t.tool === 'marina_eval');
    assert.ok(row && row.count >= 3, 'canonical + legacy eval calls share canonical usage bucket: ' + JSON.stringify(row));
    assert.ok(!usage.tools.some((t) => t.tool === 'marina__marina_eval' || t.tool === 'marina__eval'), 'legacy names must not appear in usage');
    const ex = await (await fetch(dash.url + '/api/executions')).json();
    assert.match(ex.last.tool, CANON);
    assert.ok(!ex.last.tool.includes('__'));

    // Tool catalog audit includes adapterName and canonical baselines.
    const audit = await (await fetch(dash.url + '/api/tools/audit')).json();
    assert.equal(audit.issues.brandMatches, 0);
    assert.ok(audit.adapters.some((a) => a.adapter === 'http-client' && a.adapterName === 'http_client'));
    const all = await (await fetch(dash.url + '/api/tools/all')).json();
    assert.ok(all.tools.every((t) => CANON.test(t.name) && !t.name.includes('__')));
    assert.ok(all.tools.some((t) => t.adapter === 'memory' && t.name === 'memory_save' && t.rawName === 'memory_save'));

    // helper idempotency / special cases (flat canonical legacy normalizer)
    assert.equal(toolNames.canonicalLegacyFullName('marina', 'marina_eval'), 'marina_eval');
    assert.equal(toolNames.canonicalLegacyFullName('marina', 'eval'), 'marina_eval');
    assert.equal(toolNames.canonicalLegacyFullName('db-query', 'db_query'), 'db_query_sql');
    assert.equal(toolNames.canonicalLegacyFullName('db_query', 'sql'), 'db_query_sql');
    assert.equal(toolNames.canonicalLegacyFullName('http-client', 'http_request'), 'http_client_request');
    assert.equal(toolNames.canonicalLegacyFullName('http_client', 'request'), 'http_client_request');
    assert.equal(toolNames.canonicalPattern('git-own__git_commit'), 'git_own_commit');
    assert.equal(toolNames.canonicalPattern('browser-own__*'), 'browser_own_*');
    assert.equal(toolNames.canonicalPattern('playwright__browser_*'), 'playwright_browser_*');

    // UI shows canonical filter labels / names
    const html = String(PAGE);
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-canonical-p44.js' }));
    assert.ok(script.includes('adapterName') || script.includes('t.adapterName'));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
});
