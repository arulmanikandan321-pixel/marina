'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OWN_FACTORIES } = require('../src/own/index.js');

function rmDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch (_) {} }
function parse(res) { return JSON.parse(res.content[0].text); }

test('fast-anything own adapter: standalone built-in engine (no external CLI/install required)', async () => {
  assert.equal(typeof OWN_FACTORIES['fast-anything'], 'function');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marina-fast-anything-'));
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fast-own-demo', version: '1.2.3', scripts: { bench: 'node bench.js', test: 'node -e "console.log(1)"' } }, null, 2));
    fs.writeFileSync(path.join(dir, 'bench.js'), "console.log('bench-file');\n");
    fs.writeFileSync(path.join(dir, 'dup-a.txt'), 'same-content\n');
    fs.writeFileSync(path.join(dir, 'dup-b.txt'), 'same-content\n');
    fs.writeFileSync(path.join(dir, 'notes.md'), '# demo\n');
    fs.writeFileSync(path.join(dir, 'empty.txt'), '');

    const cfg = { home, cwd: dir, timeoutMs: 10000 };
    const a = OWN_FACTORIES['fast-anything'](cfg, { projectDir: dir });
    const names = a.tools.map((t) => t.name).sort();
    for (const n of ['fast_anything_doctor', 'fast_anything_version', 'fast_anything_mcp_config', 'fast_anything_inspect', 'fast_anything_scan', 'fast_anything_status', 'fast_anything_plan', 'fast_anything_resources', 'fast_anything_size', 'fast_anything_report', 'fast_anything_run']) {
      assert.ok(names.includes(n), 'missing tool ' + n);
    }
    assert.deepEqual(a.resources.map((r) => r.uri), ['fast-anything://status']);
    for (const t of a.tools) assert.ok(!/install it|npm install -g @el4cteo|executable not found/i.test(t.description || ''), t.name + ' description must not ask for external CLI install');

    const statusRes = JSON.parse((await a.readResource('fast-anything://status')).contents[0].text);
    assert.equal(statusRes.standalone, true);
    assert.equal(statusRes.externalRequired, false);
    assert.equal(statusRes.mode, 'own');
    assert.ok(!/wraps|external CLI is required|executable/i.test(statusRes.note || ''));
    assert.equal(statusRes.tools, 11);

    const ver = parse(await a.tools.find((t) => t.name === 'fast_anything_version').handler({}));
    assert.equal(ver.ok, true);
    assert.equal(ver.standalone, true);
    assert.equal(ver.externalRequired, false);
    assert.ok(/^\d+\.\d+\.\d+$/.test(ver.version));

    const doctor = parse(await a.tools.find((t) => t.name === 'fast_anything_doctor').handler({ json: false }));
    assert.equal(doctor.ok, true);
    assert.equal(doctor.engine, 'fast-anything-own');
    assert.equal(doctor.standalone, true);
    assert.equal(doctor.externalRequired, false);
    assert.ok(doctor.checks.some((c) => c.id === 'engine' && /no external fast-anything CLI/i.test(c.summary)));

    // Even if an old config points to a nonexistent executable, the standalone engine must still work.
    const legacy = OWN_FACTORIES['fast-anything']({ command: path.join(dir, 'does-not-exist-fast-anything'), exe: 'nope', home, cwd: dir }, { projectDir: dir });
    const legacyDoc = await legacy.tools.find((t) => t.name === 'fast_anything_doctor').handler({});
    assert.equal(legacyDoc.isError, undefined);
    const legacyDocObj = parse(legacyDoc);
    assert.equal(legacyDocObj.ok, true);
    assert.equal(legacyDocObj.standalone, true);
    assert.ok(!/not found|install/i.test(legacyDoc.content[0].text));

    const mcpJson = (await a.tools.find((t) => t.name === 'fast_anything_mcp_config').handler({ config: 'json', cwd: dir })).content[0].text;
    assert.match(mcpJson, /mcpServers/);
    assert.match(mcpJson, /"command": "marina"/);
    const mcpToml = (await a.tools.find((t) => t.name === 'fast_anything_mcp_config').handler({ config: 'toml', cwd: dir })).content[0].text;
    assert.match(mcpToml, /\[mcp_servers\.marina\]/);
    const badMcp = await a.tools.find((t) => t.name === 'fast_anything_mcp_config').handler({ config: 'yaml' });
    assert.match(badMcp.content[0].text, /json or toml/);

    const inspect = parse(await a.tools.find((t) => t.name === 'fast_anything_inspect').handler({ cwd: dir, script: 'bench' }));
    assert.equal(inspect.ok, true);
    assert.equal(inspect.standalone, true);
    assert.equal(inspect.packageJson.name, 'fast-own-demo');
    assert.ok(inspect.scripts.some((s) => s.name === 'bench'));
    assert.ok(inspect.workloads.some((w) => w.path === 'bench.js'));
    assert.equal(inspect.requestedScript.found, true);
    assert.equal(inspect.requestedScript.kind, 'package-script');

    // No-arg scan is a safe read-only project pre-scan (does not execute project code).
    const preScan = parse(await a.tools.find((t) => t.name === 'fast_anything_scan').handler({ cwd: dir }));
    assert.equal(preScan.ok, true);
    assert.equal(preScan.kind, 'project-scan');
    assert.equal(preScan.executed, false);
    assert.ok(preScan.files.scanned >= 5);
    assert.ok(preScan.scripts.some((s) => s.name === 'bench'));
    assert.ok(preScan.workloads.some((w) => w.path === 'bench.js'));
    assert.ok(preScan.session.id);
    assert.equal(preScan.session.persisted, true);
    assert.ok(fs.existsSync(path.join(home, 'fast-anything', 'sessions.json')));

    // Workload scan measures the user-supplied workload with Node built-ins, no external fast-anything CLI.
    const workloadArgs = [process.execPath, '-e', "console.log('workload-ok')"];
    const scanRes = await a.tools.find((t) => t.name === 'fast_anything_scan').handler({ cwd: dir, args: workloadArgs, quick: true, json: true });
    const scan = parse(scanRes);
    assert.equal(scan.ok, true);
    assert.equal(scan.kind, 'workload-scan');
    assert.equal(scan.standalone, true);
    assert.equal(scan.run.exitCode, 0);
    assert.ok(scan.run.durationMs >= 0);
    assert.match(scan.run.stdoutPreview + scan.run.stdout, /workload-ok/);
    assert.equal(scan.run.spawnError, null);
    assert.ok(scan.session.id);

    // Package.json script workloads also run through the own engine (no external CLI).
    const scriptScan = parse(await a.tools.find((t) => t.name === 'fast_anything_scan').handler({ cwd: dir, script: 'bench', json: true }));
    assert.equal(scriptScan.ok, true, JSON.stringify(scriptScan.run));
    assert.equal(scriptScan.workload.kind, 'package-script');
    assert.match(scriptScan.run.stdoutPreview + scriptScan.run.stdout, /bench-file/);
    const scriptFileScan = parse(await a.tools.find((t) => t.name === 'fast_anything_scan').handler({ cwd: dir, script: 'bench.js', json: true }));
    assert.equal(scriptFileScan.ok, true, JSON.stringify(scriptFileScan.run));
    assert.equal(scriptFileScan.workload.kind, 'file');
    assert.match(scriptFileScan.run.stdoutPreview + scriptFileScan.run.stdout, /bench-file/);

    // Resource measurement with repeated runs + diff against saved runs.
    const resRes = parse(await a.tools.find((t) => t.name === 'fast_anything_resources').handler({ command: 'resources', cwd: dir, args: [process.execPath, '-e', '1+1'], runs: 2, json: true }));
    assert.equal(resRes.ok, true);
    assert.equal(resRes.command, 'resources');
    assert.equal(resRes.runs.length, 2);
    assert.equal(resRes.summary.runs, 2);
    assert.equal(resRes.summary.successes, 2);
    assert.ok(resRes.summary.durationMs.avg >= 0);
    assert.equal(typeof resRes.memoryTrend.leakSuspect, 'boolean');

    const leaks = parse(await a.tools.find((t) => t.name === 'fast_anything_resources').handler({ command: 'leaks', cwd: dir, args: [process.execPath, '-e', '1+1'], runs: 3, maxMemory: '2gb', maxTime: '10s' }));
    assert.equal(leaks.ok, true);
    assert.equal(leaks.command, 'leaks');
    assert.equal(leaks.runs.length, 3);
    assert.equal(leaks.limits.maxMemoryBytes, 2 * 1024 ** 3);
    assert.equal(leaks.limits.maxTimeMs, 10000);
    assert.equal(typeof leaks.memoryTrend.leakSuspect, 'boolean');

    const noWorkSnapshot = parse(await a.tools.find((t) => t.name === 'fast_anything_resources').handler({ cwd: dir }));
    assert.equal(noWorkSnapshot.ok, true);
    assert.equal(noWorkSnapshot.executed, false);
    assert.ok(noWorkSnapshot.process.memory.rss > 0);

    // Size: bytes, largest files, duplicate detection and compressed estimate.
    fs.writeFileSync(path.join(dir, 'big.txt'), 'x'.repeat(4096));
    const size = parse(await a.tools.find((t) => t.name === 'fast_anything_size').handler({ cwd: dir, maxBytes: '1kb', compare: '.', delivery: 'demo' }));
    assert.equal(size.ok, true);
    assert.equal(size.kind, 'size');
    assert.ok(size.bytes > 4096);
    assert.ok(size.files >= 5);
    assert.ok(size.topFiles.some((f) => f.path === 'big.txt'));
    assert.ok(size.duplicates.groups >= 1, 'duplicate files detected');
    assert.ok(size.duplicates.groupsList.some((g) => g.files.includes('dup-a.txt') && g.files.includes('dup-b.txt')));
    assert.equal(size.limits.withinBudget, false);
    assert.equal(size.compare.deltaBytes, 0);
    assert.ok(size.transferEstimate.estimatedGzipBytes > 0);

    // Status/history/context/diff all work against own session store.
    const status = parse(await a.tools.find((t) => t.name === 'fast_anything_status').handler({ command: 'status', cwd: dir, json: true }));
    assert.equal(status.ok, true);
    assert.ok(status.sessions >= 1);
    assert.ok(status.session && status.session.id);
    const history = parse(await a.tools.find((t) => t.name === 'fast_anything_status').handler({ command: 'history', cwd: dir, json: true }));
    assert.equal(history.ok, true);
    assert.ok(Array.isArray(history.history) && history.history.length >= 1);
    const context = parse(await a.tools.find((t) => t.name === 'fast_anything_status').handler({ command: 'context', cwd: dir }));
    assert.equal(context.ok, true);
    assert.ok(context.scripts.some((s) => s.name === 'bench'));
    const diff = parse(await a.tools.find((t) => t.name === 'fast_anything_status').handler({ command: 'diff', cwd: dir, session: resRes.session.id }));
    assert.equal(diff.ok, true);
    assert.equal(diff.available, true);
    assert.ok(diff.delta && typeof diff.delta.durationMs === 'number');

    const plan = parse(await a.tools.find((t) => t.name === 'fast_anything_plan').handler({ cwd: dir, goal: 'faster startup', session: scan.session.id }));
    assert.equal(plan.ok, true);
    assert.equal(plan.readOnly, true);
    assert.ok(Array.isArray(plan.experiments) && plan.experiments.length >= 5);
    assert.equal(plan.recommendedNext, 'baseline');
    assert.ok(plan.observations.latestRun);

    const report = parse(await a.tools.find((t) => t.name === 'fast_anything_report').handler({ command: 'report', cwd: dir }));
    assert.equal(report.ok, true);
    assert.equal(report.kind, 'report');
    assert.ok(report.sessions.total >= 1);
    assert.ok(report.plan && report.plan.experiments.length >= 1);
    const studio = parse(await a.tools.find((t) => t.name === 'fast_anything_report').handler({ command: 'studio', cwd: dir, session: scan.session.id }));
    assert.equal(studio.kind, 'studio');
    assert.ok(studio.studio && studio.studio.cards.length >= 4);

    // Generic run maps own subcommands and rejects unsupported/dangerous names.
    const runVer = parse(await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'version' }));
    assert.equal(runVer.ok, true);
    const runHelp = parse(await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'help' }));
    assert.ok(runHelp.tools.includes('fast_anything_scan'));
    const runDoctor = parse(await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'doctor' }));
    assert.equal(runDoctor.standalone, true);
    const runScan = parse(await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'scan', cwd: dir, args: [process.execPath, '-e', "console.log('run-scan-ok')"], quick: true, json: true }));
    assert.equal(runScan.ok, true);
    assert.match(runScan.run.stdoutPreview + runScan.run.stdout, /run-scan-ok/);
    const bad = await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'rm-rf' });
    assert.match(bad.content[0].text, /unsupported fast-anything command/);
    const apply = await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'apply' });
    assert.match(apply.content[0].text, /does not rewrite code/);
    assert.match((await a.tools.find((t) => t.name === 'fast_anything_run').handler({ command: 'scan', cwd: dir, args: ['definitely-no-such-command-xyz'] })).content[0].text, /could not start|ENOENT/i);

    const missingCwd = await a.tools.find((t) => t.name === 'fast_anything_doctor').handler({ cwd: path.join(dir, 'nope-dir') });
    assert.match(missingCwd.content[0].text, /working directory not found/);
  } finally { rmDir(dir); }
});
