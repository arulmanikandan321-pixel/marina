'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');
const { OWN_FACTORIES } = require('../src/own');
const projects = require('../src/projects');

const SERENA_53 = [
  'activate_project', 'create_text_file', 'delete_lines', 'delete_memory', 'edit_memory', 'execute_shell_command',
  'find_declaration', 'find_file', 'find_implementations', 'find_referencing_symbols', 'find_symbol',
  'get_current_config', 'get_diagnostics_for_file', 'get_diagnostics_for_symbol', 'get_symbols_overview',
  'initial_instructions', 'insert_after_symbol', 'insert_at_line', 'insert_before_symbol',
  'jet_brains_debug', 'jet_brains_find_declaration', 'jet_brains_find_implementations',
  'jet_brains_find_referencing_symbols', 'jet_brains_find_symbol', 'jet_brains_get_symbols_overview',
  'jet_brains_inline_symbol', 'jet_brains_list_inspections', 'jet_brains_move', 'jet_brains_rename',
  'jet_brains_run_inspections', 'jet_brains_safe_delete', 'jet_brains_type_hierarchy', 'list_dir',
  'list_memories', 'list_queryable_projects', 'onboarding', 'open_dashboard', 'query_project', 'read_file',
  'read_memory', 'remove_project', 'rename_memory', 'rename_symbol', 'replace_content', 'replace_in_files',
  'replace_lines', 'replace_symbol_body', 'restart_language_server', 'safe_delete_symbol', 'search_for_pattern',
  'serena_info', 'serena_repl', 'write_memory',
];

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function write(p, c) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c, 'utf8'); }
function parse(res) { assert.ok(!res.isError, res.content && res.content[0] && res.content[0].text); return JSON.parse(res.content[0].text); }

test('coverage map: all 53 Serena-style capabilities implemented in own adapters + independent marina master adapter', () => {
  const ownNames = new Set();
  const masterNames = new Set();
  for (const [id, factory] of Object.entries(OWN_FACTORIES)) {
    const adapter = factory({ enabled: true, roots: [process.cwd()], allowWrite: true }, { projectDir: process.cwd() });
    for (const t of adapter.tools) {
      ownNames.add(t.name);
      if (id === 'marina') masterNames.add(t.name);
    }
  }
  const coveredOwn = [
    'activate_project', 'create_text_file', 'delete_lines', 'delete_memory', 'edit_memory', 'execute_shell_command',
    'find_declaration', 'find_file', 'find_implementations', 'find_referencing_symbols', 'find_symbol',
    'get_current_config', 'get_diagnostics_for_file', 'get_diagnostics_for_symbol', 'get_symbols_overview',
    'initial_instructions', 'insert_after_symbol', 'insert_at_line', 'insert_before_symbol', 'list_dir',
    'list_memories', 'list_queryable_projects', 'onboarding', 'open_dashboard', 'query_project', 'read_file',
    'read_memory', 'remove_project', 'rename_memory', 'rename_symbol', 'replace_content', 'replace_in_files',
    'replace_lines', 'replace_symbol_body', 'restart_language_server', 'safe_delete_symbol', 'search_for_pattern',
    'write_memory',
  ];
  assert.equal(coveredOwn.length, 38);
  for (const n of coveredOwn) assert.ok(ownNames.has(n), 'own adapters missing Serena-equivalent tool: ' + n);
  const independentMap = {
    jet_brains_debug: 'debug_symbol',
    jet_brains_find_declaration: 'ide_find_declaration',
    jet_brains_find_implementations: 'ide_find_implementations',
    jet_brains_find_referencing_symbols: 'ide_find_referencing_symbols',
    jet_brains_find_symbol: 'ide_find_symbol',
    jet_brains_get_symbols_overview: 'ide_get_symbols_overview',
    jet_brains_inline_symbol: 'inline_symbol',
    jet_brains_list_inspections: 'list_inspections',
    jet_brains_move: 'ide_move',
    jet_brains_rename: 'ide_rename',
    jet_brains_run_inspections: 'run_inspections',
    jet_brains_safe_delete: 'ide_safe_delete',
    jet_brains_type_hierarchy: 'ide_type_hierarchy',
    serena_info: 'marina_info',
    serena_repl: 'marina_eval',
  };
  assert.equal(Object.keys(independentMap).length, 15);
  for (const target of Object.values(independentMap)) assert.ok(ownNames.has(target), 'own adapters missing independent capability: ' + target);
  assert.equal(new Set([...coveredOwn, ...Object.values(independentMap)]).size, 53);
  assert.equal(masterNames.size, 53, 'marina master adapter exposes 53 independent tools');
  assert.deepEqual([...masterNames].sort(), [...coveredOwn, ...Object.values(independentMap)].sort());
  for (const n of masterNames) {
    assert.ok(!n.startsWith('serena_') && !n.startsWith('jet_brains_'), 'master tool names must be independent: ' + n);
  }
});

test('own aliases: memory CRUD names, filesystem line/edit aliases, semantic symbol aliases, code-tools symbol aliases, shell alias', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p25a-'));
  const home = path.join(dir, 'home'); const proj = path.join(dir, 'proj'); fs.mkdirSync(proj, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  write(path.join(proj, 'src/sample.js'), [
    'function alpha(x) {',
    '  return x + 1;',
    '}',
    'function beta() {',
    '  const y = 2;',
    '  return y;',
    '}',
    'function main() {',
    '  return alpha(1) + beta();',
    '}',
    'module.exports = { alpha, beta, main };',
    '',
  ].join('\n'));
  const marina = new Marina({
    projectDir: proj, mode: 'editing',
    adapters: {
      memory: { enabled: true },
      filesystem: { enabled: true, roots: [proj] },
      semantic: { enabled: true, roots: [proj], allowWrite: true },
      'code-tools': { enabled: true, roots: [proj], allowWrite: true },
      powershell: { enabled: true },
      workspace: { enabled: true },
    },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  }, { log: () => {} });
  try {
    await marina.init();

    // Memory compatibility names
    const wm = parse(await marina.call('memory_write_memory', { title: 'Note A', content: 'alpha content', tags: ['x'] }));
    const id = wm.id;
    assert.match(id, /^mem_/);
    const read = parse(await marina.call('memory_read_memory', { id }));
    assert.equal(read.title, 'Note A');
    const lm = parse(await marina.call('memory_list_memories', { query: 'alpha' }));
    assert.equal(lm.length, 1);
    const em = parse(await marina.call('memory_edit_memory', { id, title: 'Note A2', content: 'updated content' }));
    assert.equal(em.title, 'Note A2');
    const rn = parse(await marina.call('memory_rename_memory', { id, title: 'Note A3' }));
    assert.equal(rn.title, 'Note A3');
    const dm = await marina.call('memory_delete_memory', { id });
    assert.match(dm.content[0].text, /deleted/);
    assert.equal((await marina.call('memory_read_memory', { id })).isError, true);

    // Filesystem aliases + line editing
    const cfile = path.join(proj, 'notes.txt');
    await marina.call('filesystem_create_text_file', { path: cfile, content: 'one\ntwo\nthree\n' });
    assert.equal(fs.readFileSync(cfile, 'utf8'), 'one\ntwo\nthree\n');
    const rc = parse(await marina.call('filesystem_replace_content', { path: cfile, oldText: 'two', newText: 'TWO' }));
    assert.equal(rc.applied, true);
    assert.equal(fs.readFileSync(cfile, 'utf8'), 'one\nTWO\nthree\n');
    const rl = parse(await marina.call('filesystem_replace_lines', { path: cfile, startLine: 2, endLine: 2, content: 'second\n2.5' }));
    assert.equal(rl.applied, true);
    assert.equal(fs.readFileSync(cfile, 'utf8'), 'one\nsecond\n2.5\nthree\n');
    const il = parse(await marina.call('filesystem_insert_at_line', { path: cfile, line: 1, content: 'zero' }));
    assert.equal(il.applied, true);
    assert.equal(fs.readFileSync(cfile, 'utf8'), 'zero\none\nsecond\n2.5\nthree\n');
    const dl = parse(await marina.call('filesystem_delete_lines', { path: cfile, startLine: 1, endLine: 1 }));
    assert.equal(dl.applied, true);
    assert.equal(fs.readFileSync(cfile, 'utf8'), 'one\nsecond\n2.5\nthree\n');
    // replace_in_files dryRun then apply
    const dry = parse(await marina.call('filesystem_replace_in_files', { oldText: 'second', newText: '2nd', path: proj, dryRun: true }));
    assert.equal(dry.applied, false);
    assert.equal(dry.totalReplacements, 1);
    assert.match(fs.readFileSync(cfile, 'utf8'), /second/);
    const applied = parse(await marina.call('filesystem_replace_in_files', { oldText: 'second', newText: '2nd', path: proj }));
    assert.equal(applied.applied, true);
    assert.match(fs.readFileSync(cfile, 'utf8'), /2nd/);
    const ff = parse(await marina.call('filesystem_find_file', { pattern: '*.js', path: proj }));
    assert.ok(ff.files.includes('src/sample.js'));
    const sp = await marina.call('filesystem_search_for_pattern', { pattern: 'return\\s+x\\s*\\+', path: proj });
    assert.match(sp.content[0].text, /src\/sample\.js:2/);
    assert.equal((await marina.call('filesystem_create_text_file', { path: path.join(dir, 'outside.txt'), content: 'x' })).isError, true);

    // Semantic symbol aliases (preview then apply)
    const prev = parse(await marina.call('semantic_replace_symbol_body', { name: 'alpha', body: 'function alpha(x) {\n  return x + 100;\n}' }));
    assert.equal(prev.applied, false);
    assert.match(prev.preview.after, /x \+ 100/);
    const rep = parse(await marina.call('semantic_replace_symbol_body', { name: 'alpha', body: 'function alpha(x) {\n  return x + 100;\n}', dryRun: false }));
    assert.equal(rep.applied, true);
    assert.match(fs.readFileSync(path.join(proj, 'src/sample.js'), 'utf8'), /x \+ 100/);
    const insB = parse(await marina.call('semantic_insert_before_symbol', { name: 'beta', text: '// before beta', dryRun: false }));
    assert.equal(insB.applied, true);
    assert.match(fs.readFileSync(path.join(proj, 'src/sample.js'), 'utf8'), /\/\/ before beta\nfunction beta/);
    const insA = parse(await marina.call('semantic_insert_after_symbol', { name: 'beta', text: '// after beta', dryRun: false }));
    assert.equal(insA.applied, true);
    assert.match(fs.readFileSync(path.join(proj, 'src/sample.js'), 'utf8'), /\/\/ after beta/);
    // beta is still referenced elsewhere in its own file: same-file references block
    // the delete until force:true overrides (distinct sameFileOccurrences count).
    const blockedDel = await marina.call('semantic_safe_delete_symbol', { name: 'beta', dryRun: false });
    assert.equal(blockedDel.isError, true);
    assert.match(blockedDel.content[0].text, /safe_delete blocked/);
    const delSym = parse(await marina.call('semantic_safe_delete_symbol', { name: 'beta', dryRun: false, force: true }));
    assert.equal(delSym.applied, true);
    assert.ok(!fs.readFileSync(path.join(proj, 'src/sample.js'), 'utf8').includes('function beta'));
    const restart = parse(await marina.call('semantic_restart_language_server', {}));
    assert.equal(restart.ok, true);
    assert.equal(restart.backend, 'own-semantic-index');

    // Code-tools symbol aliases
    const ov = await marina.call('code_tools_get_symbols_overview', { path: path.join(proj, 'src/sample.js') });
    assert.ok(!ov.isError);
    const decl = await marina.call('code_tools_find_declaration', { name: 'alpha', path: proj });
    assert.match(decl.content[0].text, /sample\.js/);
    const refs = await marina.call('code_tools_find_referencing_symbols', { name: 'alpha', path: proj });
    assert.match(refs.content[0].text, /sample\.js/);
    assert.ok(marina.listTools().some((t) => t.name === 'powershell_execute_shell_command'));

    // Workspace meta tools
    const instr = await marina.call('workspace_initial_instructions', {});
    assert.match(instr.content[0].text, /Marina is an own-first MCP host/);
    assert.match((await marina.call('workspace_onboarding', {})).content[0].text, /Current Configuration/);
    const cfgNow = parse(await marina.call('workspace_get_current_config', {}));
    assert.equal(cfgNow.ok, true);
    assert.equal(cfgNow.backendLabel, 'MCP (own)');
    assert.equal(cfgNow.projectDir, proj);
    const qp = parse(await marina.call('workspace_query_project', { project: proj }));
    assert.equal(qp.ok, true);
    assert.equal(qp.active, true);
    const dash = parse(await marina.call('workspace_open_dashboard', { open: false }));
    assert.match(dash.url, /^http:\/\/127\.0\.0\.1:4310/);
    assert.equal(dash.opened, false);
    const bugs = path.join(proj, 'src/bad.js');
    write(bugs, 'function bad(x) {\n  return eval(x);\n}\n');
    const diagFile = parse(await marina.call('workspace_get_diagnostics_for_file', { path: bugs }));
    assert.equal(diagFile.ok, true);
    assert.ok(diagFile.diagnostics.some((d) => d.rule === 'dynamic-code-execution'));
    const diagSym = parse(await marina.call('workspace_get_diagnostics_for_symbol', { name: 'bad', path: bugs }));
    assert.equal(diagSym.ok, true);
    assert.ok(diagSym.matches[0].diagnostics.some((d) => d.rule === 'dynamic-code-execution'));
    assert.equal((await marina.call('workspace_get_diagnostics_for_file', { path: path.join(dir, 'nope.js') })).isError, true);
  } finally {
    marina.stop();
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(dir);
  }
});

test('code-tools get_symbols_overview relative_path resolves against active project, not process cwd', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p25c-'));
  const proj = path.join(root, 'proj'); const otherCwd = path.join(root, 'other');
  fs.mkdirSync(proj, { recursive: true }); fs.mkdirSync(otherCwd, { recursive: true });
  fs.writeFileSync(path.join(proj, 'sample.js'), 'function alpha() { return 1; }\n');
  const cfg = defaultConfig(proj); cfg.audit = { enabled: false };
  cfg.adapters = { 'code-tools': { enabled: true, roots: [proj] }, workspace: { enabled: true } };
  const prevCwd = process.cwd();
  const marina = new Marina(cfg, { projectDir: proj, log: () => {} });
  try {
    await marina.init();
    process.chdir(otherCwd);
    const ov = await marina.call('code_tools_get_symbols_overview', { relative_path: 'sample.js' });
    assert.ok(!ov.isError, ov.content && ov.content[0] && ov.content[0].text);
    assert.match(ov.content[0].text, /alpha/);
    // Absolute paths outside the active project remain refused.
    const bad = await marina.call('code_tools_get_symbols_overview', { relative_path: path.join(otherCwd, 'sample.js') });
    assert.equal(bad.isError, true);
    assert.match(bad.content[0].text, /outside allowed roots/);
  } finally {
    process.chdir(prevCwd);
    marina.stop();
    rmDir(root);
  }
});

test('published marina.config.json enables every own adapter in defaultConfig (stable tools across project switches)', () => {
  const repoCfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'marina.config.json'), 'utf8'));
  const ownIds = Object.keys(defaultConfig('X').adapters).filter((id) => id !== 'github');
  for (const id of ownIds) assert.equal(repoCfg.adapters[id] && repoCfg.adapters[id].enabled, true, id + ' must stay enabled in published config');
});

test('workspace project switching: register/list/query/activate/remove via tools (in-process reload)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p25b-'));
  const home = path.join(root, 'home'); const projA = path.join(root, 'ProjA'); const projB = path.join(root, 'ProjB');
  fs.mkdirSync(projA, { recursive: true }); fs.mkdirSync(projB, { recursive: true });
  const prevHome = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  try {
    const cfgA = defaultConfig(projA); cfgA.adapters = { filesystem: { enabled: true, roots: [projA] }, workspace: { enabled: true } }; cfgA.audit = { enabled: false }; cfgA.mode = 'editing';
    const cfgB = defaultConfig(projB); cfgB.adapters = { filesystem: { enabled: true, roots: [projB] }, workspace: { enabled: true } }; cfgB.audit = { enabled: false }; cfgB.mode = 'editing';
    write(path.join(projA, 'marina.config.json'), JSON.stringify(cfgA, null, 2));
    write(path.join(projB, 'marina.config.json'), JSON.stringify(cfgB, null, 2));
    write(path.join(projA, 'a.txt'), 'A');
    write(path.join(projB, 'b.txt'), 'B');
    projects.add(projA, 'ProjA'); projects.add(projB, 'ProjB');
    const marina = new Marina(cfgA, { projectDir: projA, configPath: path.join(projA, 'marina.config.json'), log: () => {} });
    await marina.init();
    try {
      const list = parse(await marina.call('workspace_list_queryable_projects', {}));
      assert.equal(list.projects.length, 2);
      assert.equal(list.projects.find((p) => p.name === 'ProjA').active, true);
      // removing active project is refused
      const rmActive = await marina.call('workspace_remove_project', { project: 'ProjA' });
      assert.equal(rmActive.isError, true);
      assert.match(rmActive.content[0].text, /cannot remove the active project/);
      // activate ProjB reloads in process
      const act = parse(await marina.call('workspace_activate_project', { project: 'ProjB' }));
      assert.equal(act.ok, true);
      assert.equal(act.active, projB);
      assert.equal(marina.projectDir, projB);
      assert.ok(marina.listTools().some((t) => t.name === 'filesystem_read_file'));
      const readB = await marina.call('filesystem_read_file', { path: path.join(projB, 'b.txt') });
      assert.equal(readB.content[0].text, 'B');
      const qpB = parse(await marina.call('workspace_query_project', { project: 'ProjB' }));
      assert.equal(qpB.active, true);
      // remove non-active ProjA now allowed
      const rmA = parse(await marina.call('workspace_remove_project', { project: 'ProjA' }));
      assert.equal(rmA.ok, true);
      assert.ok(!rmA.projects.some((p) => p.name === 'ProjA'));
      assert.equal((await marina.call('workspace_activate_project', { project: 'Nope' })).isError, true);
    } finally { marina.stop(); }
  } finally {
    if (prevHome == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prevHome;
    rmDir(root);
  }
});
