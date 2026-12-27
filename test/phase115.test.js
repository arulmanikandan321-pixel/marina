'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const packs = require('../src/packs');
const signing = require('../src/signing');
const { OWN_FACTORIES } = require('../src/own');

const CLI = path.join(__dirname, '..', 'bin', 'marina.js');
function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function withHome(home, fn) {
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const cleanup = () => { if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev; };
  let result;
  try { result = fn(); } catch (e) { cleanup(); throw e; }
  if (result && typeof result.then === 'function') return result.finally(cleanup);
  cleanup();
  return result;
}
function makeSource(dir) {
  fs.mkdirSync(path.join(dir, 'skills', 'pack-skill'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'pack-skill', 'SKILL.md'), '---\nname: pack-skill\ndescription: Skill from a resource pack\n---\n\n# Pack Skill\n\nUse this skill for pack tests.\n');
  fs.writeFileSync(path.join(dir, 'skills', 'pack-skill', 'notes.md'), 'extra notes\n');
  fs.mkdirSync(path.join(dir, 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'prompts', 'pack_prompt.md'), '---\nname: pack_prompt\ndescription: Prompt from a resource pack\nargument: topic|Topic to greet\n---\nHello {{topic}} from pack.\n');
}

test('resource packs: build/validate/hash/sign/install/list/remove + skills and prompt integration', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p115a-'));
  const src = path.join(home, 'src'); fs.mkdirSync(src, { recursive: true });
  makeSource(src);
  try {
  await withHome(home, async () => {
    const pack = packs.buildPackFromDirectory(src, { id: 'marina-starter', name: 'Marina Starter Pack', version: '1.2.0', author: 'Marina Team', description: 'Starter skills and prompts', tags: ['starter', 'marina'] });
    assert.equal(pack.schema, 'marina.pack/v1');
    assert.equal(pack.id, 'marina-starter');
    assert.equal(pack.author, 'Marina Team');
    assert.equal(pack.items.length, 2);
    const v = packs.validatePack(pack);
    assert.equal(v.ok, true, JSON.stringify(v.errors));
    assert.equal(v.hashVerified, true);
    assert.equal(v.signature.status, 'unsigned');

    // unsafe path and duplicate item validation
    const unsafe = JSON.parse(JSON.stringify(pack));
    unsafe.items.find((i) => i.type === 'skill').files[0].path = '../escape.md';
    unsafe.contentHash = packs.computePackHash(unsafe);
    assert.equal(packs.validatePack(unsafe).ok, false);
    const dup = JSON.parse(JSON.stringify(pack));
    dup.items.push({ type: 'skill', id: 'pack-skill', files: [{ path: 'SKILL.md', content: '---\nname: x\n---\n' }] });
    dup.contentHash = packs.computePackHash(dup);
    assert.equal(packs.validatePack(dup).ok, false);

    // Sign pack + trust key
    const pair = signing.generateKeyPair({ name: 'Marina Team' });
    const signed = packs.signPack(pack, pair.privateKeyPem, { publisher: 'Marina Team' });
    const untrusted = packs.validatePack(signed, { home });
    assert.equal(untrusted.ok, true);
    assert.equal(untrusted.signature.status, 'untrusted');
    signing.trustKey(home, pair.publicKeyPem, { name: 'Marina Team' });
    const trusted = packs.validatePack(signed, { home });
    assert.equal(trusted.ok, true);
    assert.equal(trusted.signature.status, 'trusted');
    assert.equal(trusted.signature.trusted, true);
    const tamperedHash = JSON.parse(JSON.stringify(signed)); tamperedHash.items[0].files[0].content += 'tampered';
    assert.equal(packs.validatePack(tamperedHash, { home }).ok, false);
    assert.match(packs.validatePack(tamperedHash, { home }).errors.join(' '), /contentHash mismatch/);
    const tamperedSigned = JSON.parse(JSON.stringify(signed)); tamperedSigned.items[0].files[0].content += 'tampered'; tamperedSigned.contentHash = packs.computePackHash(tamperedSigned);
    const ts = packs.validatePack(tamperedSigned, { home });
    assert.equal(ts.ok, false);
    assert.match(ts.errors.join(' '), /signature verification failed/);

    // dry-run does not write; install writes isolated pack tree + metadata
    const dry = packs.installPack(signed, { home, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.installed, false);
    assert.equal(dry.signatureStatus, 'trusted');
    assert.ok(!fs.existsSync(path.join(home, 'packs', 'marina-starter')));
    const installed = packs.installPack(signed, { home });
    assert.equal(installed.installed, true);
    assert.equal(installed.trusted, true);
    assert.deepEqual(installed.items.skills, ['pack-skill']);
    assert.deepEqual(installed.items.prompts, ['pack_prompt']);
    assert.ok(fs.existsSync(path.join(home, 'packs', 'marina-starter', 'skills', 'pack-skill', 'SKILL.md')));
    assert.ok(fs.existsSync(path.join(home, 'packs', 'marina-starter', 'skills', 'pack-skill', 'notes.md')));
    assert.ok(fs.existsSync(path.join(home, 'packs', 'marina-starter', 'prompts', 'pack_prompt.md')));
    assert.throws(() => packs.installPack(signed, { home }), /already installed/);
    const list = packs.listInstalledPacks({ home });
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'marina-starter');
    assert.equal(list[0].trusted, true);
    assert.equal(list[0].signatureStatus, 'trusted');

    // Skills adapter discovers installed pack skill
    const skills = OWN_FACTORIES.skills({}, { projectDir: home });
    const listTool = skills.tools.find((t) => t.name === 'skills_list');
    return Promise.resolve(listTool.handler({ query: 'pack-skill', limit: 10 })).then((res) => {
      const body = JSON.parse(res.content[0].text);
      assert.ok(body.skills.some((s) => s.id === 'pack-skill' && /pack/i.test(s.source || '')), 'installed pack skill discovered: ' + JSON.stringify(body.skills.map((s) => [s.id, s.source])));
    }).then(() => {
      // Prompt loader discovers pack prompt (including after first cache load)
      const master = OWN_FACTORIES.marina({}, { projectDir: home });
      assert.ok(master.prompts().some((p) => p.name === 'pack_prompt'));
      return master.getPrompt('pack_prompt', { topic: 'World' }).then((p) => {
        assert.match(p.messages[0].content.text, /Hello World from pack/);
      });
    }).then(() => {
      // Template-built prompt pack shorthand
      const tpack = packs.buildPack({ id: 'template-pack', name: 'Template Pack', version: '1.0.0', author: 'Marina Team', items: [{ type: 'prompt', id: 'temp_prompt', description: 'Templated prompt', arguments: [{ name: 'target', description: 'Target name' }], template: 'Review {{target}} now.' }] });
      assert.equal(packs.validatePack(tpack).ok, true);
      const content = packs.normalizePromptContent(tpack.items[0]);
      assert.match(content, /argument: target\|Target name/);
      assert.match(content, /Review \{\{target\}\} now\./);
      packs.installPack(tpack, { home });
      const master2 = OWN_FACTORIES.marina({}, { projectDir: home });
      return Promise.resolve(master2.getPrompt('temp_prompt', { target: 'API' })).then((p) => {
        assert.match(p.messages[0].content.text, /Review API now/);
      });
    }).then(() => {
      // install after adapter created invalidates prompt cache via mtime key
      const master3 = OWN_FACTORIES.marina({}, { projectDir: home });
      assert.ok(!master3.prompts().some((p) => p.name === 'late_prompt'));
      const late = packs.buildPack({ id: 'late-pack', name: 'Late Pack', version: '1.0.0', items: [{ type: 'prompt', id: 'late_prompt', template: 'Late prompt {{x}}', arguments: [{ name: 'x', description: 'X' }] }] });
      packs.installPack(late, { home });
      assert.ok(master3.prompts().some((p) => p.name === 'late_prompt'));

      // Remove pack cleans isolated directory + metadata
      const removed = packs.removePack('marina-starter', { home });
      assert.equal(removed.removed, 'marina-starter');
      assert.ok(!fs.existsSync(path.join(home, 'packs', 'marina-starter')));
      assert.ok(!packs.listInstalledPacks({ home }).some((p) => p.id === 'marina-starter'));
      assert.throws(() => packs.removePack('marina-starter', { home }), /not installed/);
      return null;
    });
  });
  } finally { rmDir(home); }
});

test('CLI resource packs: build/validate/install/list/remove', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p115b-'));
  const home = path.join(root, 'home'); const src = path.join(root, 'src'); const out = path.join(root, 'pack.json');
  fs.mkdirSync(home, { recursive: true }); fs.mkdirSync(src, { recursive: true });
  makeSource(src);
  const env = { ...process.env, MARINA_HOME: home };
  const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, env, encoding: 'utf8', timeout: 30000 });
  try {
    const build = run(['pack', 'build', out, '--from-dir', src, '--id', 'cli-pack', '--name', 'CLI Pack', '--version', '2.0.0', '--author', 'Marina Team', '--tags', 'cli,marina']);
    assert.equal(build.status, 0, build.stderr);
    assert.match(build.stdout, /built pack cli-pack v2\.0\.0/);
    assert.ok(fs.existsSync(out));
    const val = run(['pack', 'validate', out, '--json']);
    assert.equal(val.status, 0, val.stderr);
    const vj = JSON.parse(val.stdout);
    assert.equal(vj.ok, true);
    assert.equal(vj.author, undefined);
    assert.equal(vj.id, 'cli-pack');

    const dry = run(['pack', 'install', out, '--dry-run', '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(JSON.parse(dry.stdout).installed, false);
    assert.ok(!fs.existsSync(path.join(home, 'packs', 'cli-pack')));
    const ins = run(['pack', 'install', out, '--json']);
    assert.equal(ins.status, 0, ins.stderr);
    const ij = JSON.parse(ins.stdout);
    assert.equal(ij.installed, true);
    assert.deepEqual(ij.items.skills, ['pack-skill']);
    assert.ok(fs.existsSync(path.join(home, 'packs', 'cli-pack', 'skills', 'pack-skill', 'SKILL.md')));

    const list = run(['pack', 'list', '--json']);
    assert.equal(list.status, 0, list.stderr);
    assert.equal(JSON.parse(list.stdout).packs.length, 1);
    const rm = run(['pack', 'remove', 'cli-pack']);
    assert.equal(rm.status, 0, rm.stderr);
    assert.match(rm.stdout, /removed pack cli-pack/);
    assert.ok(!fs.existsSync(path.join(home, 'packs', 'cli-pack')));
  } finally { rmDir(root); }
});
