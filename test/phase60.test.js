'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OWN_FACTORIES } = require('../src/own');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function tool(adapter, name) {
  const t = adapter.tools.find((x) => x.name === name);
  assert.ok(t, 'missing tool ' + name);
  return t;
}
function parse(res) {
  assert.ok(!res.isError, (res.content || []).map((c) => c.text).join('\n'));
  return JSON.parse(res.content[0].text);
}

test('symbols carry ranges and qualified names; qualified search works', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p60a-'));
  try {
    fs.writeFileSync(path.join(dir, 'svc.js'), [
      'class UserService {',
      '  getUser(id) {',
      '    return { id };',
      '  }',
      '  listUsers() { return []; }',
      '}',
      'function outer() {',
      '  function inner() { return 1; }',
      '  return inner();',
      '}',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'svc.py'), [
      'class Repo:',
      '    def fetch(self):',
      '        return 1',
      '    def save(self):',
      '        return 2',
      '',
    ].join('\n'));
    const sem = OWN_FACTORIES.semantic({ roots: [dir] }, { projectDir: dir });
    const search = tool(sem, 'search_symbols');

    const qualified = parse(await search.handler({ query: 'UserService.getUser' }));
    assert.ok(qualified.symbols.some((s) => s.name === 'getUser' && s.qualifiedName === 'UserService.getUser' && s.match === 'exact'), JSON.stringify(qualified.symbols));

    const slash = parse(await search.handler({ query: 'UserService/listUsers' }));
    assert.ok(slash.symbols.some((s) => s.qualifiedName === 'UserService.listUsers'));

    const plain = parse(await search.handler({ query: 'getUser' }));
    const gu = plain.symbols.find((s) => s.name === 'getUser');
    assert.ok(gu);
    assert.equal(gu.qualifiedName, 'UserService.getUser');
    assert.equal(gu.container, 'UserService');
    assert.ok(gu.endLine > gu.line, 'method range endLine beyond start: line=' + gu.line + ' endLine=' + gu.endLine);

    const inner = parse(await search.handler({ query: 'inner' }));
    assert.ok(inner.symbols.some((s) => s.qualifiedName === 'outer.inner'));

    const py = parse(await search.handler({ query: 'Repo.fetch' }));
    assert.ok(py.symbols.some((s) => s.qualifiedName === 'Repo.fetch' && s.path.endsWith('.py')), JSON.stringify(py.symbols));
  } finally { rmDir(dir); }
});

test('safe_delete: referenced symbols blocked without force, allowed with force; unreferenced delete applies', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p60b-'));
  try {
    fs.writeFileSync(path.join(dir, 'lib.js'), [
      'function helper() { return 1; }',
      'function unusedHelper() { return 2; }',
      'module.exports = { helper, unusedHelper };',
      '',
    ].join('\n'));
    fs.writeFileSync(path.join(dir, 'user.js'), 'const { helper } = require("./lib.js");\nconst v = helper();\nmodule.exports = { v };\n');
    const sem = OWN_FACTORIES.semantic({ roots: [dir], allowWrite: true }, { projectDir: dir });
    const sd = tool(sem, 'safe_delete_symbol');
    const edit = tool(sem, 'edit_symbol');
    await tool(sem, 'index_project').handler({});

    // Preview works and reports references without deleting.
    const preview = parse(await sd.handler({ name: 'helper', path: 'lib.js' }));
    assert.equal(preview.dryRun, true);
    assert.equal(preview.blockedByReferences, true);
    assert.ok(preview.references.totalFiles >= 1);
    assert.ok(preview.references.files.some((f) => f.path === 'user.js'));
    assert.match(fs.readFileSync(path.join(dir, 'lib.js'), 'utf8'), /function helper/);

    // Apply without force is blocked (Serena-style safe_delete).
    const blocked = await sd.handler({ name: 'helper', path: 'lib.js', dryRun: false });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /safe_delete blocked/);
    assert.match(fs.readFileSync(path.join(dir, 'lib.js'), 'utf8'), /function helper/);

    // Qualified-name edit targeting also resolves.
    const ins = parse(await tool(sem, 'insert_before_symbol').handler({ name: 'helper', text: '// before helper', dryRun: true }));
    assert.equal(ins.symbol.name, 'helper');

    // Force applies.
    const forced = parse(await sd.handler({ name: 'helper', path: 'lib.js', dryRun: false, force: true }));
    assert.equal(forced.applied, true);
    assert.equal(forced.blockedByReferences, false);
    assert.ok(!/function helper/.test(fs.readFileSync(path.join(dir, 'lib.js'), 'utf8')));

    // Same-file references (here: the module.exports line) block too and are
    // reported distinctly in references.sameFileOccurrences.
    await tool(sem, 'index_project').handler({});
    const blockedOwn = await edit.handler({ name: 'unusedHelper', action: 'delete', dryRun: false });
    assert.equal(blockedOwn.isError, true);
    assert.match(blockedOwn.content[0].text, /safe_delete blocked/);
    const ownPreview = parse(await edit.handler({ name: 'unusedHelper', action: 'delete', dryRun: true }));
    assert.ok(ownPreview.references.sameFileOccurrences >= 1, 'same-file occurrences counted: ' + JSON.stringify(ownPreview.references));

    // Once nothing references it anywhere, the delete applies without force.
    fs.writeFileSync(path.join(dir, 'lib.js'), 'function unusedHelper() { return 2; }\n');
    await tool(sem, 'index_project').handler({});
    const gone = parse(await edit.handler({ name: 'unusedHelper', action: 'delete', dryRun: false }));
    assert.equal(gone.applied, true);
    assert.equal(gone.references.totalFiles, 0);
    assert.equal(gone.references.sameFileOccurrences, 0);
  } finally { rmDir(dir); }
});

test('find_references ignores identifiers inside string literals', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p60c-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.js'), 'function computeTotal(x) { return x; }\nmodule.exports = { computeTotal };\n');
    fs.writeFileSync(path.join(dir, 'b.js'), [
      'const { computeTotal } = require("./a.js");',
      'const label = "computeTotal is great";',
      "const note = 'call computeTotal later';",
      'const v = computeTotal(1);',
      '',
    ].join('\n'));
    const code = OWN_FACTORIES['code-tools']({ roots: [dir] }, { projectDir: dir });
    const res = await tool(code, 'find_references').handler({ name: 'computeTotal', path: dir });
    const txt = (res.content || []).map((c) => c.text).join('\n');
    assert.match(txt, /\[definition\]/);
    assert.match(txt, /b\.js:4: \[reference\]/);
    assert.ok(!txt.includes('is great'), 'double-quoted string occurrence masked: ' + txt);
    assert.ok(!txt.includes('call computeTotal later'), 'single-quoted string occurrence masked: ' + txt);
  } finally { rmDir(dir); }
});
