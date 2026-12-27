'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { loadManifests } = require('../src/config');
const { Marina } = require('../src/router');
const { PAGE } = require('../src/dashboard');
const { findPsql } = require('../src/own/extra');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('external manifests: verified npm/PyPI versions/licenses; remote hosted endpoints documented; no upstream-verify placeholders', () => {
  const manifests = loadManifests(path.join(__dirname, '..', 'adapters'));
  for (const [id, m] of manifests) {
    assert.notEqual(m.distribution, 'upstream-verify', id + ' still marked upstream-verify after audit');
  }
  const expected = {
    gitlab: { type: 'external-npm', pkg: '@zereight/mcp-gitlab', version: '3.4.3', license: 'MIT' },
    'brave-search': { type: 'external-npm', pkg: '@brave/brave-search-mcp-server', version: '2.2.0', license: 'MIT' },
    'chrome-devtools': { type: 'external-npm', pkg: 'chrome-devtools-mcp', version: '1.17.0', license: 'BSD-3-Clause' },
    'next-devtools': { type: 'external-npm', pkg: 'next-devtools-mcp', version: '0.4.2', license: 'MIT' },
    supabase: { type: 'external-npm', pkg: '@supabase/mcp-server-supabase', version: '0.23.0', license: 'Apache-2.0' },
    mongodb: { type: 'external-npm', pkg: 'mongodb-mcp-server', version: '3.6.0', license: 'Apache-2.0' },
    aws: { type: 'external-pypi', pkg: 'awslabs.aws-api-mcp-server', version: '1.6.2', license: 'Apache-2.0' },
    cloudflare: { type: 'external-npm', pkg: '@cloudflare/mcp-server-cloudflare', version: '0.2.0', license: 'Apache-2.0' },
    vercel: { type: 'external-npm', pkg: 'vercel-mcp', version: '0.0.7', license: 'MIT' },
    firecrawl: { type: 'external-npm', pkg: 'firecrawl-mcp', version: '3.47.0', license: 'MIT' },
    exa: { type: 'external-npm', pkg: 'exa-mcp-server', version: '3.7.0', license: 'MIT' },
    tavily: { type: 'external-npm', pkg: 'tavily-mcp', version: '0.2.22', license: 'MIT' },
    notion: { type: 'external-npm', pkg: '@notionhq/notion-mcp-server', version: '2.7.0', license: 'MIT' },
  };
  for (const [id, e] of Object.entries(expected)) {
    const m = manifests.get(id);
    assert.ok(m, 'missing manifest ' + id);
    assert.equal(m.type, e.type, id);
    assert.equal(m.source.pkg, e.pkg, id);
    assert.equal(m.source.version, e.version, id);
    assert.equal(m.source.license, e.license, id);
    assert.equal(m.defaultEnabled, false, id + ' must stay opt-in');
    assert.ok(m.notes && /verified/i.test(m.notes), id + ' should carry verified note');
    if (m.launch && Array.isArray(m.launch.args)) assert.ok(m.launch.args.some((a) => String(a).includes(e.version)), id + ' launch should be pinned to verified version');
  }
  for (const [id, url] of [
    ['railway', 'https://mcp.railway.com/mcp'],
    ['slack', 'https://mcp.slack.com/mcp'],
    ['linear', 'https://mcp.linear.app/mcp'],
    ['jira', 'https://mcp.atlassian.com/v1/mcp'],
  ]) {
    const m = manifests.get(id);
    assert.ok(m, 'missing hosted manifest ' + id);
    assert.equal(m.type, 'remote-http');
    assert.equal(m.source.url, url);
    assert.equal(m.distribution, 'hosted-terms');
    assert.equal(m.defaultEnabled, false);
    assert.match(m.notes, /401|OAuth|Bearer/i);
    assert.match(m.notes, /verified/i);
  }
  // deprecated upstream packages replaced or explicitly noted
  assert.match(manifests.get('github').notes, /deprecated/i);
  assert.doesNotMatch(manifests.get('gitlab').source.pkg, /@modelcontextprotocol/);
  assert.doesNotMatch(manifests.get('brave-search').source.pkg, /@modelcontextprotocol/);
  assert.doesNotMatch(String(manifests.get('railway').notes), /^$/);
  assert.ok(/deprecated/i.test(manifests.get('railway').notes));
});

test('remote-http adapter expands ${env:VAR} headers from adapter envVars and editor exposes Headers JSON', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p43h-'));
  const prev = process.env.MARINA_HOME; process.env.MARINA_HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const adaptersDir = path.join(home, 'adapters'); fs.mkdirSync(adaptersDir, { recursive: true });
  let sawAuth = [];
  const server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => {
      sawAuth.push(req.headers.authorization || '');
      if (req.headers.authorization !== 'Bearer secret-token-123') {
        res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' }));
      }
      let msg; try { msg = JSON.parse(raw || '{}'); } catch (_) { msg = {}; }
      if (msg.id == null) { res.writeHead(202); return res.end(); }
      const result = msg.method === 'initialize'
        ? { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'remoteauth', version: '1' } }
        : msg.method === 'tools/list' ? { tools: [] }
        : msg.method === 'resources/list' ? { resources: [] }
        : msg.method === 'prompts/list' ? { prompts: [] }
        : {};
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  fs.writeFileSync(path.join(adaptersDir, 'remoteauth.json'), JSON.stringify({
    id: 'remoteauth', name: 'Remote Auth Test', type: 'remote-http',
    source: { url: 'http://127.0.0.1:' + port + '/mcp', license: 'test' },
    launch: { command: 'remote', args: ['http://127.0.0.1:' + port + '/mcp'] },
    env: ['TEST_MCP_TOKEN'], risk: 'low', distribution: 'hosted-terms', defaultEnabled: false, notes: 'test',
  }));
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { remoteauth: { enabled: true, headers: { Authorization: 'Bearer ${env:TEST_MCP_TOKEN}' }, envVars: { TEST_MCP_TOKEN: 'secret-token-123' } } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, adaptersDir, log: () => {} });
  try {
    await marina.init();
    const st = marina.status().find((a) => a.id === 'remoteauth');
    assert.equal(st.status, 'ready', st.error || 'remote header expansion failed');
    assert.ok(sawAuth.length >= 1 && sawAuth.every((x) => x === 'Bearer secret-token-123'));
    // updateAdapterConfig accepts headers and validates types.
    await assert.rejects(() => marina.updateAdapterConfig('remoteauth', { envVars: { A: 1 } }), /must be a string/);
    const updated = await marina.updateAdapterConfig('remoteauth', { headers: { Authorization: 'Bearer ${env:TEST_MCP_TOKEN}', 'X-Extra': '1' } });
    assert.equal(updated.status, 'ready');
  } finally {
    await new Promise((r) => server.close(r));
    marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    rmDir(home);
  }
  const html = String(PAGE);
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-headers-p43.js' }));
  assert.ok(html.includes('id="adapterHeaders"'));
  assert.ok(script.includes('Headers JSON is invalid'));
  assert.ok(script.includes('adapterHeaders'));
});

test('db-query psql discovery finds installed PostgreSQL client (or clear fallback) and config accepts psql path', () => {
  const found = findPsql({});
  assert.ok(found === 'psql' || fs.existsSync(found), 'psql path should exist when resolved: ' + found);
  if (process.platform === 'win32' && found !== 'psql') assert.match(found.toLowerCase(), /psql\.exe$/);
  assert.equal(findPsql({ psql: 'C:/custom/psql' }), 'C:/custom/psql');
  const prev = process.env.PSQL_PATH;
  process.env.PSQL_PATH = 'C:/env/psql';
  assert.equal(findPsql({}), 'C:/env/psql');
  if (prev == null) delete process.env.PSQL_PATH; else process.env.PSQL_PATH = prev;
});
