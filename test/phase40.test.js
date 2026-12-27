'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Marina, sanitizeToolDescription, TOOL_DESC_MAX } = require('../src/router');
const { startDashboard, PAGE } = require('../src/dashboard');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) { /* ignore */ } }

test('tool description sanitizer removes third-party MCP/IDE brand names and caps length', () => {
  const s1 = sanitizeToolDescription('Run the correct analyzer/linter for a file and return diagnostics. Free replacement for jet_brains_run_inspections.');
  assert.equal(s1, 'Run the correct analyzer/linter for a file and return diagnostics.');
  assert.ok(!/serena|jet_brains|jetbrains/i.test(s1));
  const s2 = sanitizeToolDescription('Report Marina master runtime info (independent of external Serena/JetBrains).');
  assert.equal(s2, 'Report Marina master runtime info.');
  const s3 = sanitizeToolDescription('Start a REAL Dart debug session (VM Service). Free replacement for jet_brains_debug.');
  assert.ok(!/jet_brains|serena/i.test(s3) && /Dart debug session/.test(s3));
  const s4 = sanitizeToolDescription('Uses Serena and JetBrains backends.');
  assert.ok(!/serena|jetbrains/i.test(s4) && s4.length > 0);
  const s5 = sanitizeToolDescription('x'.repeat(2000));
  assert.equal(s5.length, TOOL_DESC_MAX);
  assert.ok(s5.endsWith('…'));
  assert.equal(sanitizeToolDescription(''), 'Tool provided by this adapter.');
  assert.ok(sanitizeToolDescription('No period').endsWith('.'));
});

test('tool catalog audit: 455-class catalog hygiene, own flags, brand-free descriptions, dashboard filters and audit UI', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-p40-'));
  const prev = process.env.MARINA_HOME; const prevUP = process.env.USERPROFILE; const prevH = process.env.HOME;
  process.env.MARINA_HOME = home; process.env.USERPROFILE = home; process.env.HOME = home;
  const dir = path.join(home, 'proj'); fs.mkdirSync(dir, { recursive: true });
  const cfg = {
    version: 1, projectDir: dir, dashboard: { host: '127.0.0.1', port: 0 },
    adapters: { workspace: { enabled: true }, filesystem: { enabled: true, roots: [dir] }, marina: { enabled: true, roots: [dir], cwd: dir } },
    policy: { default: 'allow', perTool: {} }, audit: { enabled: false },
  };
  const marina = new Marina(cfg, { projectDir: dir, log: () => {} });
  await marina.init();
  const dash = await startDashboard(marina, { port: 0 });
  try {
    const tools = marina.listTools();
    assert.ok(tools.length >= 65);
    const wt = marina.listTools().find((t) => t.name === 'workspace_marina_info');
    const mt = marina.listTools().find((t) => t.name === 'marina_info');
    assert.ok(wt && mt);
    for (const t of tools) {
      assert.ok(t.description.length <= TOOL_DESC_MAX, t.name + ' description too long');
      assert.ok(!/serena|jet_brains|jetbrains|oraios/i.test(t.name + ' ' + t.description), t.name + ' leaks brand: ' + t.description);
    }
    assert.match(wt.description, /Report Marina runtime info/);
    assert.match(mt.description, /Marina master: Report Marina runtime info/);
    const all = marina.listAllTools();
    assert.ok(all.every((t) => typeof t.own === 'boolean' && t.own === true));
    const audit = marina.catalogAudit();
    assert.equal(audit.ok, true);
    assert.equal(audit.total, tools.length);
    assert.equal(audit.own, tools.length);
    assert.equal(audit.external, 0);
    assert.equal(audit.issues.brandMatches, 0);
    assert.equal(audit.issues.missingDescription, 0);
    assert.equal(audit.issues.missingSchema, 0);
    assert.equal(audit.issues.longDescriptions, 0);
    assert.equal(audit.descriptionMaxChars, TOOL_DESC_MAX);
    assert.ok(Array.isArray(audit.adapters) && audit.adapters.some((a) => a.adapter === 'workspace' && a.own === true));
    assert.ok(Array.isArray(audit.replicaGroups) && audit.replicaGroups.some((g) => g.tool === 'read_file'));

    const apiAll = await (await fetch(dash.url + '/api/tools/all')).json();
    assert.ok(apiAll.tools.length >= 65);
    assert.ok(apiAll.tools.every((t) => t.own === true && t.description.length <= TOOL_DESC_MAX));
    assert.ok(apiAll.tools.every((t) => !/serena|jet_brains|jetbrains/i.test(t.description)));
    const apiAudit = await (await fetch(dash.url + '/api/tools/audit')).json();
    assert.equal(apiAudit.ok, true);
    assert.equal(apiAudit.issues.brandMatches, 0);
    assert.equal(apiAudit.total, apiAll.tools.length);

    const html = String(PAGE);
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    assert.doesNotThrow(() => new vm.Script(script, { filename: 'dashboard-tools-p40.js' }));
    for (const needle of ['id="tglScope"', 'id="tglAuditBtn"', 'id="tglPager"', 'function toolScopeOptions(', 'function renderToolToggles(', 'async function openCatalogAudit(', 'TGL_PAGE_SIZE', '/api/tools/audit', 'Own adapters', 'External / custom adapters', 'Tool catalog audit', 'descriptions cleaned and capped at 600 chars']) {
      assert.ok(html.includes(needle) || script.includes(needle), 'tools UI missing ' + needle);
    }
    assert.ok(script.includes('own') && script.includes('external'));
  } finally {
    await dash.close(); marina.stop();
    if (prev == null) delete process.env.MARINA_HOME; else process.env.MARINA_HOME = prev;
    if (prevUP == null) delete process.env.USERPROFILE; else process.env.USERPROFILE = prevUP;
    if (prevH == null) delete process.env.HOME; else process.env.HOME = prevH;
    rmDir(home);
  }
});
