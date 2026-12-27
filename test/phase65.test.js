'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSkillsAdapter } = require('../src/own/skills');
const { Marina } = require('../src/router');
const { defaultConfig } = require('../src/config');

function rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ }
}
function writeSkill(root, folder, name, description, body) {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ' + name + '\ndescription: ' + description + '\n---\n\n' + body, 'utf8');
}

test('skills are exposed as prompts (slash commands) with content + optional task', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p65a-'));
  try {
    writeSkill(path.join(dir, '.claude', 'skills'), 'demo-skill', 'Demo Skill', 'Demo skill for prompt tests', '# Demo\n\nSECRET_MARKER_DEMO instructions here.');
    const adapter = createSkillsAdapter({}, { projectDir: dir });
    const prompts = adapter.prompts();
    const demo = prompts.find((p) => p.name === 'demo_skill');
    assert.ok(demo, 'demo_skill prompt present: ' + prompts.slice(0, 5).map((p) => p.name).join(','));
    assert.match(demo.description, /Demo skill/);
    assert.equal(demo.arguments[0].name, 'task');

    const got = await adapter.getPrompt('demo_skill', { task: 'Fix the login bug' });
    assert.ok(got, 'getPrompt returns a message');
    const text = got.messages[0].content.text;
    assert.match(text, /SECRET_MARKER_DEMO/);
    assert.match(text, /Task: Fix the login bug/);
    assert.match(text, /Demo Skill/);

    assert.equal(await adapter.getPrompt('no_such_skill_xyz', {}), null);
    assert.equal(await adapter.getPrompt('', {}), null);
  } finally { rmDir(dir); }
});

test('same discovered skill appears in BOTH resources and prompts (App Commands reflection)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p65c-'));
  try {
    writeSkill(path.join(dir, '.claude', 'skills'), 'reflect-skill', 'Reflect Skill', 'Reflection check skill', '# Reflect\n\nREFLECT_MARKER body.');
    const adapter = createSkillsAdapter({}, { projectDir: dir });
    const resourceUris = adapter.resources().map((r) => r.uri);
    assert.ok(resourceUris.includes('skill://reflect-skill'), 'skill listed in Resources: ' + resourceUris.slice(0, 5).join(','));
    const promptNames = adapter.prompts().map((p) => p.name);
    assert.ok(promptNames.includes('reflect_skill'), 'same skill listed as App Command prompt: ' + promptNames.slice(0, 5).join(','));
    const read = adapter.readResource('skill://reflect-skill');
    assert.match(read.contents[0].text, /REFLECT_MARKER/);
  } finally { rmDir(dir); }
});

test('router: skills prompts appear in listPrompts (flat names) and resolve via getPrompt', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p65b-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p65home-'));
  const prev = process.env.MARINA_HOME;
  process.env.MARINA_HOME = home;
  try {
    writeSkill(path.join(dir, '.claude', 'skills'), 'router-demo', 'Router Demo', 'Router demo skill', '# Router Demo\n\nROUTER_MARKER body.');
    const cfg = defaultConfig(dir);
    cfg.adapters = { skills: { enabled: true }, memory: { enabled: true } };
    cfg.audit = { enabled: false };
    const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
    await marina.init();
    try {
      const prompts = marina.listPrompts();
      const demo = prompts.find((p) => p.name === 'skills_router_demo');
      assert.ok(!demo, 'skills commands are available-to-add by default (not in OpenCode list): ' + prompts.map((p) => p.name).slice(0, 8).join(','));
      assert.ok(prompts.some((p) => p.name === 'memory_recall'), 'memory_recall still listed alongside skills');
      assert.ok(!prompts.some((p) => p.name.includes('__')), 'prompt names stay flat snake_case');
      const all = marina.listPrompts({ includeDisabled: true });
      const demoManaged = all.find((p) => p.name === 'skills_router_demo');
      assert.ok(demoManaged && demoManaged.disabled === true, 'management view lists demo skill as available-to-add');
      assert.equal(demoManaged.adapter, 'skills');
      assert.equal(await marina.getPrompt('skills_router_demo', { task: 'Review this PR' }), null, 'not-yet-added skill command is blocked by default');

      // Moving it to the active (left) set via explicit config enables resolution.
      marina.config.prompts = { disabled: all.filter((p) => p.disabled && p.name !== 'skills_router_demo').map((p) => p.name) };
      const got = await marina.getPrompt('skills_router_demo', { task: 'Review this PR' });
      assert.ok(got, 'router getPrompt resolves skills prompt once added');
      assert.match(got.messages[0].content.text, /ROUTER_MARKER/);
      assert.match(got.messages[0].content.text, /Review this PR/);
    } finally { marina.stop(); }
  } finally {
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(dir); rmDir(home);
  }
});
