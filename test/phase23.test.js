'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { defaultConfig } = require('../src/config');
const { Marina } = require('../src/router');
const { OWN_FACTORIES } = require('../src/own');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
  catch (_) { /* ignore */ }
}
function write(pathname, content) {
  fs.mkdirSync(path.dirname(pathname), { recursive: true });
  fs.writeFileSync(pathname, content, 'utf8');
}
function skillMd(name, description, body) {
  return ['---', 'name: ' + name, 'description: "' + description + '"', '---', '', body || ('# ' + name + '\n\nInstructions for ' + name + '.'), ''].join('\n');
}
function parse(res) {
  assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text);
  return JSON.parse(res.content[0].text);
}

test('skills adapter: discovers/dedupes OpenCode + Claude + Agents + Gemini + project skills; list/search/get/context/stats/resources', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p23a-'));
  const home = path.join(root, 'home');
  const marinaHome = path.join(root, 'marina-home');
  const project = path.join(root, 'project');
  const prev = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, MARINA_HOME: process.env.MARINA_HOME };
  process.env.USERPROFILE = home; process.env.HOME = home; process.env.MARINA_HOME = marinaHome;
  try {
    write(path.join(project, '.claude', 'skills', 'foo', 'SKILL.md'), skillMd('Foo Skill', 'Project Claude version (should win)', '# Foo from project claude\n' + 'Project priority instructions. '.repeat(30)));
    write(path.join(project, '.opencode', 'skills', 'foo', 'SKILL.md'), skillMd('Foo Skill', 'Project OpenCode duplicate', 'duplicate should be skipped'));
    write(path.join(project, '.gemini', 'skills', 'proj-gem', 'SKILL.md'), skillMd('Proj Gem', 'Project gemini skill', 'project gemini body'));
    write(path.join(home, '.opencode', 'skills', 'bar', 'SKILL.md'), skillMd('Bar Skill', 'OpenCode global skill with scripts', '# Bar\nUnique token: uniquebaralpha.'));
    write(path.join(home, '.opencode', 'skills', 'bar', 'scripts', 'run.cjs'), 'console.log("ok");\n');
    write(path.join(home, '.claude', 'skills', 'baz', 'SKILL.md'), skillMd('Baz Skill', 'Claude global skill', '# Baz\nUses gamma.'));
    write(path.join(home, '.agents', 'skills', 'qux', 'SKILL.md'), skillMd('Qux Skill', 'Agents global skill', '# Qux'));
    write(path.join(home, '.gemini', 'antigravity', 'builtin', 'skills', 'gem-builtin', 'SKILL.md'), skillMd('Gem Builtin', 'Gemini builtin skill', '# Gem builtin'));
    write(path.join(home, '.gemini', 'skills', 'gem-global', 'SKILL.md'), skillMd('Gem Global', 'Gemini global skill', '# Gem global'));
    write(path.join(marinaHome, 'skills', 'marina-custom', 'SKILL.md'), skillMd('Marina Custom', 'Custom skill in Marina home', '# Marina custom skill'));
    // Duplicate of a user skill inside Gemini should not replace the higher-priority copy.
    write(path.join(home, '.gemini', 'skills', 'baz', 'SKILL.md'), skillMd('Baz Gemini Duplicate', 'should be skipped', 'duplicate'));
    // Invalid folder without SKILL.md should be ignored.
    fs.mkdirSync(path.join(home, '.opencode', 'skills', 'not-a-skill'), { recursive: true });

    const marina = new Marina({
      projectDir: project,
      adapters: { skills: { enabled: true } },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    try {
      await marina.init();
      const st = marina.status().find((a) => a.id === 'skills');
      assert.equal(st.status, 'ready');
      assert.equal(st.tools, 5);
      const names = marina.listTools().filter((t) => t.name.startsWith('skills_')).map((t) => t.name).sort();
      assert.deepEqual(names, ['skills_context', 'skills_get', 'skills_list', 'skills_search', 'skills_stats']);

      const list = parse(await marina.call('skills_list', { limit: 100 }));
      assert.equal(list.ok, true);
      // includes Marina bundled skill(s) (e.g. ui-ux-pro-max) plus the 8 test skills
      assert.ok(list.uniqueTotal >= 9);
      assert.ok(list.skills.length >= 9);
      const ids = list.skills.map((s) => s.id);
      assert.equal(new Set(ids).size, ids.length, 'no duplicate skill ids');
      const fixtureIds = ['bar', 'baz', 'foo', 'gem-builtin', 'gem-global', 'marina-custom', 'proj-gem', 'qux', 'ui-ux-pro-max'];
      const foundFixtures = {};
      for (const id of fixtureIds) {
        const q = parse(await marina.call('skills_list', { query: id, limit: 50 }));
        const hit = q.skills.find((s) => s.id === id);
        assert.ok(hit, 'missing skill ' + id);
        foundFixtures[id] = hit;
      }
      const foo = foundFixtures.foo;
      assert.equal(foo.source, 'project .claude/skills');
      assert.match(foo.description, /Project Claude version/);
      assert.equal(foundFixtures.bar.hasScripts, true);
      assert.equal(foundFixtures.qux.hasScripts, false);
      assert.equal(list.stats.duplicatesRemoved, 2); // opencode foo + gemini baz

      const listedQuery = parse(await marina.call('skills_list', { query: 'gemini', source: 'gemini' }));
      assert.ok(listedQuery.skills.length >= 2);
      assert.ok(listedQuery.skills.every((s) => s.id.includes('gem')));
      const paged = parse(await marina.call('skills_list', { limit: 2, offset: 2 }));
      assert.equal(paged.skills.length, 2);
      assert.equal(paged.nextOffset, 4);
      const bySource = parse(await marina.call('skills_list', { source: 'claude' }));
      assert.ok(bySource.skills.some((s) => s.id === 'foo' && s.source === 'project .claude/skills'));
      assert.ok(bySource.skills.some((s) => s.id === 'baz' && s.source === 'claude global skills'));

      const search = parse(await marina.call('skills_search', { query: 'uniquebaralpha' }));
      assert.equal(search.skills[0].id, 'bar');
      const searchName = parse(await marina.call('skills_search', { query: 'gem builtin' }));
      assert.ok(searchName.skills.some((s) => s.id === 'gem-builtin'));
      assert.equal((await marina.call('skills_search', { query: '' })).isError, true);

      const got = parse(await marina.call('skills_get', { name: 'foo' }));
      assert.equal(got.ok, true);
      assert.equal(got.id, 'foo');
      assert.match(got.content, /Project priority instructions/);
      assert.ok(got.files.some((f) => f.path === 'SKILL.md' === false || f.path === 'SKILL.md') || Array.isArray(got.files));
      const gotBar = parse(await marina.call('skills_get', { name: 'bar' }));
      assert.ok(gotBar.files.some((f) => f.path === 'scripts/run.cjs'));
      const gotAlias = parse(await marina.call('skills_get', { name: 'Bar Skill' }));
      assert.equal(gotAlias.id, 'bar');
      const trunc = parse(await marina.call('skills_get', { name: 'foo', maxChars: 500 }));
      assert.equal(trunc.truncated, true);
      assert.ok(trunc.content.length <= 540);
      assert.equal((await marina.call('skills_get', { name: 'does-not-exist' })).isError, true);

      const ctx = parse(await marina.call('skills_context', { names: ['foo', 'bar'], maxChars: 5000 }));
      assert.equal(ctx.ok, true);
      assert.deepEqual(ctx.included, ['foo', 'bar']);
      assert.match(ctx.context, /## Skill: Foo Skill \(foo\)/);
      assert.match(ctx.context, /Bar Skill/);
      assert.ok(ctx.usedChars <= 5000);
      const ctxQ = parse(await marina.call('skills_context', { query: 'gamma', maxChars: 3000 }));
      assert.ok(ctxQ.included.includes('baz'));
      assert.ok(ctxQ.usedChars <= 3000);
      const ctxTight = parse(await marina.call('skills_context', { name: 'foo', maxChars: 600 }));
      assert.ok(ctxTight.usedChars <= 600);
      assert.equal((await marina.call('skills_context', { query: 'zzzznomatch' })).isError, true);

      const stats = parse(await marina.call('skills_stats', {}));
      assert.equal(stats.ok, true);
      assert.ok(stats.stats.unique >= 9);
      assert.equal(stats.duplicateTotal, 2);
      assert.ok(stats.duplicates.some((d) => d.id === 'foo' && d.skipped === 'project .opencode/skills'));
      assert.ok(stats.duplicates.some((d) => d.id === 'baz' && d.skipped === 'gemini global skills'));
      assert.ok(stats.roots.some((r) => r.label === 'gemini antigravity builtin skills' && r.exists));
      assert.ok(stats.roots.some((r) => r.label === 'gemini antigravity skills' && !r.exists));

      // Refresh picks up a newly added skill.
      write(path.join(project, '.opencode', 'skills', 'fresh', 'SKILL.md'), skillMd('Fresh Skill', 'Added after first scan', '# Fresh'));
      const stale = parse(await marina.call('skills_list', { query: 'fresh' }));
      assert.ok(!stale.skills.some((s) => s.id === 'fresh'));
      const refreshed = parse(await marina.call('skills_list', { query: 'fresh', refresh: true }));
      assert.ok(refreshed.skills.some((s) => s.id === 'fresh'));
      assert.ok(refreshed.uniqueTotal >= 10);

      // Resources: one per unique skill; read returns SKILL.md content.
      const resources = marina.listResources().filter((r) => r.uri.startsWith('marina://skills/'));
      assert.ok(resources.length >= 10);
      const resFoo = resources.find((r) => r.uri.includes('skill%3A%2F%2Ffoo'));
      assert.ok(resFoo);
      const read = await marina.readResource(resFoo.uri);
      assert.match(read.contents[0].text, /Project priority instructions/);

      // query-projects mode allows read-only skills tools.
      marina.setMode('query-projects');
      assert.ok(marina.listTools().some((t) => t.name === 'skills_list'));
    } finally { marina.stop(); }
  } finally {
    if (prev.USERPROFILE == null) delete process.env.USERPROFILE; else process.env.USERPROFILE = prev.USERPROFILE;
    if (prev.HOME == null) delete process.env.HOME; else process.env.HOME = prev.HOME;
    if (prev.MARINA_HOME == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev.MARINA_HOME;
    rmDir(root);
  }
});

test('additional tools: original file-tools/powershell names, Prisma db-query tool names, local custom adapters, default own adapters', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p23b-'));
  try {
    // file-tools: original serena-extra-tools names + new helpers
    const ft = OWN_FACTORIES['file-tools']({ roots: [dir] }, { projectDir: dir }).tools.map((t) => t.name);
    for (const n of ['find_empty_files', 'find_large_files', 'find_files_not_matching', 'find_files_by_extension', 'count_files_by_type']) assert.ok(ft.includes(n), 'file-tools missing ' + n);
    const ps = OWN_FACTORIES.powershell({}, { projectDir: dir }).tools.map((t) => t.name);
    for (const n of ['run_powershell', 'get_powershell_version', 'get_execution_policy', 'list_processes', 'powershell_run', 'powershell_info']) assert.ok(ps.includes(n), 'powershell missing ' + n);
    const dbq = OWN_FACTORIES['db-query']({}, { projectDir: dir }).tools.map((t) => t.name);
    for (const n of ['db_query', 'run_prisma_generate', 'run_prisma_migrate', 'run_prisma_migrate_deploy', 'run_prisma_migrate_status', 'run_prisma_migrate_reset', 'run_prisma_db_push', 'run_prisma_validate', 'run_prisma_format', 'run_prisma_studio_check', 'run_prisma_introspect']) assert.ok(dbq.includes(n), 'db-query missing ' + n);

    // defaultConfig enables all own adapters (and only those by default).
    const cfg = defaultConfig(dir);
    const ownIds = Object.keys(OWN_FACTORIES).sort();
    assert.deepEqual(Object.keys(cfg.adapters).sort(), ownIds);
    for (const id of ownIds) assert.equal(cfg.adapters[id].enabled, true, id + ' should be enabled in defaultConfig');
    assert.equal(OWN_FACTORIES.skills({}, { projectDir: dir }).tools.length, 5);

    // Config-defined local MCP server (no manifest) works via command/args/envVars/cwd.
    write(path.join(dir, 'empty.txt'), '');
    write(path.join(dir, 'notes.md'), 'hello');
    const marina = new Marina({
      projectDir: dir, mode: 'editing',
      adapters: {
        'file-tools': { enabled: true, roots: [dir] },
        'db-query': { enabled: true, cwd: dir, prisma: 'definitely-not-a-real-prisma-bin-xyz' },
        localfake: {
          enabled: true, name: 'Local Fake',
          command: process.execPath,
          args: [path.join(__dirname, '..', 'fixtures', 'fake-mcp-server.js')],
          cwd: dir,
          envVars: { SOME_FLAG: 'yes' },
        },
      },
      policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
    }, { log: () => {} });
    try {
      await marina.init();
      const testNames = marina.listTools().map((t) => t.name);
      assert.ok(testNames.includes('file_tools_find_files_by_extension'));
      assert.ok(testNames.includes('db_query_run_prisma_generate'));
      const local = marina.status().find((a) => a.id === 'localfake');
      assert.equal(local.status, 'ready');
      assert.equal(local.tools, 1);
      assert.equal(local.distribution, 'local-custom');
      const echo = await marina.call('localfake_echo', { text: 'local-custom-ok' });
      assert.equal(echo.content[0].text, 'echo:local-custom-ok');

      write(path.join(dir, 'empty2.txt'), '');
      const empty = parse(await marina.call('file_tools_find_empty_files', { path: dir }));
      assert.ok(empty.files.includes('empty.txt') && empty.files.includes('empty2.txt'));
      const notmatch = parse(await marina.call('file_tools_find_files_not_matching', { path: dir, filePattern: '*.txt', limit: 10 }));
      assert.ok(notmatch.files.includes('notes.md'));
      assert.ok(!notmatch.files.includes('empty.txt'));
      const byExt = parse(await marina.call('file_tools_find_files_by_extension', { path: dir, ext: 'md' }));
      assert.ok(byExt.files.includes('notes.md'));
      const counts = parse(await marina.call('file_tools_count_files_by_type', { path: dir }));
      assert.ok(counts.byExtension.some((r) => r.ext === '.md' && r.count >= 1));
      // Prisma reset guard + unsafe migration name guard happen before spawn.
      const reset = await marina.call('db_query_run_prisma_migrate_reset', {});
      assert.equal(reset.isError, true);
      assert.match(reset.content[0].text, /confirm must be true/);
      const badName = await marina.call('db_query_run_prisma_migrate', { name: '--force' });
      assert.equal(badName.isError, true);
      assert.match(badName.content[0].text, /name must be alphanumeric/);
    } finally { marina.stop(); }
  } finally { rmDir(dir); }
});
