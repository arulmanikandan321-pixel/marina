'use strict';
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { PAGE } = require('../src/dashboardPage');
const { Marina } = require('../src/router');

test('Language Servers UI: sorted deduped chips, collapsed +N more, detected counts, compact sync message, inline remove buttons', () => {
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-langs-p47.js' }));

  // Inline layout: chips are nowrap so the remove button never wraps onto its own line.
  assert.ok(html.includes('white-space:nowrap;'));
  assert.ok(html.includes('id="langCount"'));

  // Extract pure displayLanguages helper and verify alphabetical case-insensitive dedupe.
  const m = script.match(/function displayLanguages\(list\)\{[\s\S]*?\n\}/);
  assert.ok(m, 'displayLanguages helper present');
  const ctx = { result: null };
  vm.runInNewContext(m[0] + '; result = displayLanguages(["Yaml","dart","C","dart","python","c","DART"," sql "]);', ctx);
  assert.deepEqual(ctx.result, ['C', 'dart', 'python', 'sql', 'Yaml']);

  // Chip renderer, collapse/expand, count and detected summary are wired.
  for (const needle of [
    'function renderLanguageChips(', 'LAST_LANGUAGE_SERVERS', 'LANG_SHOW_ALL', 'const LIMIT=10;',
    'data-lang-more', 'chip-more', 'hidden>0', 'more</button>', 'Show less', 'renderLanguageChips(cc.languageServers||[])',
    'languageServersDetectedCounts', "Detected '+detected.length+' language",
    "Synced detected languages: +'+added.length+' ('+total+' total): '+list",
    "Added '+added.length+' detected language",
  ]) assert.ok(script.includes(needle), 'language UI missing ' + needle);

  // Removing one chip persists exclusion and avoids duplicate x buttons per chip (one × per chip).
  assert.ok(script.includes('data-act="lang-remove"') && script.includes('aria-label="Remove \'+esc(l)+\'"'));
  assert.ok(!script.includes('<span class="chip">\'+esc(l)+\'<button data-act="lang-remove" data-lang="\'+esc(l)+\'" title="Remove language server">×</button></span>\''), 'old unsorted unlabeled chip markup removed');
});

test('getLanguageServers dedupes case-insensitively and trims without changing configured order', () => {
  const marina = new Marina({
    version: 1,
    projectDir: process.cwd(),
    adapters: {},
    policy: { default: 'allow', perTool: {} },
    languageServers: ['dart', 'Dart', ' python ', 'python', '', 'sql', 'SQL', 'c'],
  }, { log: () => {} });
  assert.deepEqual(marina.getLanguageServers(), ['dart', 'python', 'sql', 'c']);
});
