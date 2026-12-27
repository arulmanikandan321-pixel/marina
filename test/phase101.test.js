'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createMarinaMasterAdapter } = require('../src/own/marinaMaster');
const { Marina } = require('../src/router');

test('bundled Marina prompts load from resources/prompts and are exposed as important own prompts', async () => {
  const dir = path.join(__dirname, '..', 'resources', 'prompts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md'));
  assert.ok(files.length >= 12, 'expected bundled prompt markdown files');
  const ad = createMarinaMasterAdapter({}, { projectDir: process.cwd() });
  const ps = ad.prompts();
  const names = ps.map((p) => p.name);
  assert.ok(names.includes('solve_task'));
  for (const n of ['guide_debug_issue', 'guide_review_changes', 'guide_security_review', 'guide_performance_pass', 'guide_release_handoff']) {
    assert.ok(names.includes(n), 'missing bundled prompt ' + n);
  }
  const got = await ad.getPrompt('guide_debug_issue', { task: 'fails on empty input' });
  assert.match(got.messages[0].content.text, /fails on empty input/);
  const missing = await ad.getPrompt('does_not_exist', {});
  assert.equal(missing, null);

  const marina = new Marina({ projectDir: process.cwd(), adapters: { marina: { enabled: true } }, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, { log: () => {} });
  await marina.init();
  try {
    const visible = marina.listPrompts({ scope: 'own' }).filter((p) => p.adapter === 'marina');
    assert.ok(visible.some((p) => p.name === 'marina_guide_debug_issue' && !p.disabled));
    const routed = await marina.getPrompt('marina_guide_debug_issue', { task: 'routed task' });
    assert.match(routed.messages[0].content.text, /routed task/);
  } finally { marina.stop(); }
});
