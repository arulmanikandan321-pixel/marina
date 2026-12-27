'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const BIN = path.join(__dirname, '..', 'bin', 'marina.js');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }
function run(args, env = {}) {
  return spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 30000 });
}

test('CLI parser supports --k=v and does not consume positional args for boolean flags', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p99-'));
  const home = path.join(dir, 'home'); fs.mkdirSync(home, { recursive: true });
  const cfg = path.join(dir, 'marina.config.json');
  fs.writeFileSync(cfg, JSON.stringify({ version: 1, adapters: {}, policy: { default: 'allow', perTool: {} }, audit: { enabled: false } }, null, 2));
  try {
    const portEq = run(['validate', '--config=' + cfg], { MARINA_HOME: home });
    assert.equal(portEq.status, 0, portEq.stdout + portEq.stderr);
    assert.match(portEq.stdout, /valid/);

    const badPort = run(['start', '--port=abc', '--config', cfg], { MARINA_HOME: home });
    assert.equal(badPort.status, 1);
    assert.match(badPort.stderr + badPort.stdout, /--port must be an integer/);

    const help = run(['lsp', '--help'], { MARINA_HOME: home });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /usage:/i);
    assert.match(help.stdout, /marina lsp status/);

    const dryRunJson = run(['install-adapters', '--dry-run', '--json', '--only', 'filesystem'], { MARINA_HOME: home });
    assert.equal(dryRunJson.status, 0, dryRunJson.stdout + dryRunJson.stderr);
    const parsed = JSON.parse(dryRunJson.stdout);
    assert.equal(parsed.dryRun, true);

    const projectRemove = run(['project', 'remove'], { MARINA_HOME: home });
    assert.equal(projectRemove.status, 2);
    assert.match(projectRemove.stderr, /usage: marina project remove/);
  } finally { rmDir(dir); }
});

test('postinstall honors MARINA_SKIP_ADAPTERS and guide/help avoid legacy --config/call forms', () => {
  const root = path.join(__dirname, '..');
  const post = spawnSync(process.execPath, [path.join(root, 'scripts', 'postinstall.js')], {
    encoding: 'utf8', env: { ...process.env, MARINA_SKIP_ADAPTERS: '1', MARINA_INSTALL_ADAPTERS: '1' }, timeout: 30000,
  });
  assert.equal(post.status, 0, post.stdout + post.stderr);
  assert.equal((post.stdout || '') + (post.stderr || ''), '');

  const guide = fs.readFileSync(path.join(root, 'src', 'guide.js'), 'utf8');
  assert.doesNotMatch(guide, /marina --config <file> \.\.\./);
  assert.match(guide, /marina <command> --config <file>/);
  assert.doesNotMatch(guide, /marina call <adapter__tool>/);
  assert.match(guide, /marina call <adapter_tool>/);

  const help = spawnSync(process.execPath, [BIN, 'help'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /marina lsp status\|install/);
  assert.match(help.stdout, /smoke/);
});
