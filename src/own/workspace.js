'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { text, errResult, insideAnyRoot } = require('./filesystem');
const { checkReadableTarget } = require('./safeFs');
const projects = require('../projects');
const { scanContent } = require('./bugHunter');
const { extractSymbols } = require('./semantic');
const { listProjectMemories } = require('./memory');
const { createReplEngine } = require('./codeRepl');
const { removeProjectSpecKit } = require('../specKitCleanup');

function jsonText(obj) { return text(JSON.stringify(obj, null, 2)); }
function openInBrowser(url) {
  try {
    if (process.platform === 'win32') { spawnSync('cmd', ['/c', 'start', '', String(url)], { windowsHide: true, stdio: 'ignore' }); return true; }
    if (process.platform === 'darwin') { spawnSync('open', [String(url)], { stdio: 'ignore' }); return true; }
    spawnSync('xdg-open', [String(url)], { stdio: 'ignore' }); return true;
  } catch (_) { return false; }
}
function rootsOf(cfg, ctx) {
  const raw = (cfg && Array.isArray(cfg.roots) && cfg.roots.length) ? cfg.roots : [ctx.projectDir || process.cwd()];
  return raw.map((r) => path.resolve(String(r)));
}
function inside(p, roots) { return insideAnyRoot(p, roots); }

const INITIAL_INSTRUCTIONS = [
  '# Marina workspace instructions',
  '',
  'Marina is an own-first MCP host with a local dashboard, policy, audit, semantic retrieval, bug hunting and skills.',
  '',
  '- Start with workspace_route_task(task) to get a tailored workflow, ranked tool list, bundled skill and prompt.',
  '- For compact multi-step scripting use workspace_repl_run(code, {session}) with persistent vars, hooks (hooks.before/after/clear/list), and facades: call(tool,args), lsp, semantic, edit, fs, mem/memory, git, skills, debug, workspace; return <value> for the result. Use workspace_repl_inspect to review session vars/hooks/history.',
  '',
  '- Prefer own adapters: filesystem (read/edit/line edits/waits/changes/unified diff apply_patch/dir_diff/copy_file/unified_diff), git-own (44 git tools incl. diff_stats, file_at_rev, changed_files, fetch, stash_save, branch_delete, tag_create, git_blame, ls_files, tags, stash_list, merge_base, diff_refs, remotes, worktrees, show_file, branch_info, diff_name_status, file_history, search_commits, describe, reflog, commit_files, branch_list, stash_show, ls_tree, log_range, status_files, show_commit), db-query (Postgres/Prisma + EXPLAIN plans + table/index sizes + table lists), docker-own (run_command), semantic (index/search/context/impact/edit_symbol), code-memory (persistent codebase graph), deep static code intelligence (semantic_symbol_context/call_graph/type_hierarchy), web (fetch/scrape/search/sitemap/robots/rss/links), deps-audit (supply-chain/license/OSV/lockfile/SBOM), browser-own (own CDP browser automation + wait_for + viewport + console/network + press_key/dom_html/scroll/select_option/reload), sqlite-own (incl. indexes), redis-own (incl. memory usage), workflow (sequential thinking + plans + checkpoints + checkpoint_restore), figma-own (incl. comments), stripe-own, sentry-own, posthog-own, k8s-own (read-only kubectl), bug-hunter (scan/recon/verify/diff/report), skills (list/search/get/context), code-tools (analysis/refactor/inspections/debug/duplicate blocks/similar files), lsp (54 tools: diagnostics, workspace diagnostics, pull diagnostics, session management (trace/restart/stop), will-save previews, symbols, navigation, declaration/type definition, renameability preview, range/on-type formatting previews, document colors, color presentations, semantic token ranges, linked editing, inline values, monikers, resolve enrichment, call/type hierarchy, inlay hints, code lens, folding, links, semantic tokens, highlights, selection ranges, guarded refactors), memory (notes + stats + export + project memories in .marina/memory), dev-tools (21 incl. npm_ls, npm_outdated, lockfile_diff, runtime_versions, lockfile discovery, typecheck, test-file finder, typecheck, env-key listing, package info, workspace-package discovery, test discovery + targeted node --test), flutter (incl. devices/format-check), powershell, file-tools, context-stats (incl. token estimates), http-client.',
  '- External MCPs are optional toggles (Backend: MCP (own) + per-adapter on/off buttons in Current Configuration).',
  '- Use projects registry tools (activate_project/list_queryable_projects/query_project/remove_project) to switch folders safely.',
  '- Writes/edits may require __confirm:true in interactive modes; semantic__edit_symbol/code-tools rename writing require allowWrite:true + dryRun:false.',
  '- Secrets are never printed; bug-hunter masks secrets; audit log lives under $MARINA_HOME/audit.',
  '- Dashboard: http://127.0.0.1:4310 (auto-popup via MARINA_AUTO_DASHBOARD=1 in OpenCode).',
].join('\n');

function createWorkspaceAdapter(cfg, ctx) {
  let replEngine = null;
  const getRepl = () => { if (!replEngine) replEngine = createReplEngine(ctx && ctx.marina, ctx || {}); return replEngine; };
  cfg = cfg || {};
  ctx = ctx || {};
  const roots = rootsOf(cfg, ctx);
  const projectDir = path.resolve(ctx.projectDir || roots[0]);
  const marina = ctx.marina;

  function buildInitialInstructions() {
    let extra = '';
    try {
      const pm = listProjectMemories(projectDir);
      const names = pm.entries.map((m) => m.name);
      extra = '\n\n## Project memories (.marina/memory)\n'
        + 'This project has ' + names.length + ' project memor' + (names.length === 1 ? 'y' : 'ies') + ' stored as markdown files under .marina/memory/ inside the project folder (they travel with the project). '
        + 'At the start of work, call memory_project_list and read the relevant ones with memory_project_read so previous decisions are not lost. '
        + 'When you learn a durable decision, convention, or gotcha, save it with memory_project_write (name + markdown content). '
        + (names.length ? 'Available now: ' + names.join(', ') + '.' : 'No project memories yet.');
    } catch (_) { extra = '\n\n## Project memories (.marina/memory)\nCall memory_project_list to see this project memories.'; }
    return INITIAL_INSTRUCTIONS + extra;
  }

  const tools = [
    {
      name: 'initial_instructions', description: 'Return Marina quick-start instructions for coding agents (tool groups, safety, projects, dashboard).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => text(buildInitialInstructions()),
    },
    {
      name: 'onboarding', description: 'Guided onboarding checklist for using Marina in this project.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const list = [
          '1. Check Current Configuration in the dashboard (http://127.0.0.1:4310).',
          '2. Run semantic__index_project, then semantic__semantic_search / semantic__semantic_context to retrieve code context.',
          '3. Use code-tools / semantic__search_symbols / find_symbol for navigation; filesystem/semantic edit tools for edits.',
          '4. Run bug-hunter__bug_hunter_recon, scan, verify, diff_scan and report for reviews.',
          '5. Use skills__skills_list / skills_search / skills_get for installed OpenCode/Gemini/Claude skills.',
          '6. Manage other folders with activate_project / list_queryable_projects; view external toggles under External MCPs.',
        ];
        return text(list.join('\n'));
      },
    },
    {
      name: 'get_current_config', description: 'Return current Marina configuration summary (project, backend own-first, adapters, modes, contexts, language servers).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        if (!marina || typeof marina.currentConfigInfo !== 'function') return errResult('marina context unavailable');
        const info = marina.currentConfigInfo(ctx.version || null);
        return jsonText({ ok: true, ...info, globalConfigPath: require('../config').globalConfigPath() });
      },
    },
    {
      name: 'list_queryable_projects', description: 'List registered Marina projects (including the active folder).',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const activeKey = projectDir.toLowerCase();
        return jsonText({ ok: true, active: projectDir, projects: projects.list().map((p) => ({ ...p, active: path.resolve(p.path).toLowerCase() === activeKey })) });
      },
    },
    {
      name: 'activate_project', description: 'Switch Marina active project to a registered project name/path (or existing folder path); reloads adapters.',
      inputSchema: { type: 'object', properties: { project: { type: 'string' }, path: { type: 'string' }, name: { type: 'string' } }, required: ['project'] },
      handler: async (a) => {
        if (!marina || typeof marina.activateProject !== 'function') return errResult('project switching unavailable in this context');
        const target = String((a && (a.project || a.path || a.name)) || '').trim();
        if (!target) return errResult('project/path is required');
        try {
          let res;
          try { res = await marina.activateProject(target); }
          catch (e) {
            const alt = a && a.path ? String(a.path).trim() : '';
            if (!alt || alt === target) throw e;
            res = await marina.activateProject(alt);
          }
          return jsonText({ ok: true, active: res.active, project: res.project, mode: res.mode, context: res.context, tools: res.tools, adapters: res.adapters.map((x) => ({ id: x.id, status: x.status, tools: x.tools })) });
        } catch (e) { return errResult(e && e.message ? e.message : String(e)); }
      },
    },
    {
      name: 'query_project', description: 'Inspect a registered project config/status without switching to it.',
      inputSchema: { type: 'object', properties: { project: { type: 'string' }, path: { type: 'string' }, name: { type: 'string' } }, required: ['project'] },
      handler: async (a) => {
        const target = String((a && (a.project || a.path || a.name)) || '').trim();
        if (!target) return errResult('project/path is required');
        const hit = projects.find(target);
        if (!hit) return errResult('unknown project: ' + target);
        const dir = path.resolve(hit.path);
        const cfgFile = path.join(dir, 'marina.config.json');
        let cfg = null; let error = null;
        if (fs.existsSync(cfgFile)) {
          try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (e) { error = e.message; }
        }
        const enabled = cfg && cfg.adapters ? Object.entries(cfg.adapters).filter(([, v]) => v && v.enabled !== false).map(([k]) => k) : [];
        return jsonText({
          ok: !error, name: hit.name, path: dir, active: dir.toLowerCase() === projectDir.toLowerCase(),
          addedAt: hit.addedAt || null, lastUsedAt: hit.lastUsedAt || null,
          hasConfig: fs.existsSync(cfgFile), configPath: fs.existsSync(cfgFile) ? cfgFile : null,
          error, mode: cfg ? cfg.mode : null, modes: cfg ? (Array.isArray(cfg.modes) && cfg.modes.length ? cfg.modes : [cfg.mode].filter(Boolean)) : [], context: cfg ? cfg.context : null,
          languageServers: cfg ? cfg.languageServers : null, enabledAdapters: enabled,
          fileCount: (() => { try { return fs.readdirSync(dir).length; } catch (_) { return 0; } })(),
        });
      },
    },
    {
      name: 'remove_project', description: 'Remove a project from Marina registry and delete only its .specify planning folder (features, bugfix dossiers, idea assessments). Refuses the active project; no other project files are deleted.',
      inputSchema: { type: 'object', properties: { project: { type: 'string' }, path: { type: 'string' }, name: { type: 'string' } }, required: ['project'] },
      handler: async (a) => {
        const target = String((a && (a.project || a.path || a.name)) || '').trim();
        if (!target) return errResult('project/path is required');
        const hit = projects.find(target);
        if (!hit) return errResult('project not found: ' + target);
        if (path.resolve(hit.path).toLowerCase() === projectDir.toLowerCase()) return errResult('cannot remove the active project; activate another project first');
        const ok = projects.remove(target);
        if (!ok) return errResult('project not found: ' + target);
        const specKit = removeProjectSpecKit(hit.path);
        return jsonText({ ok: true, removed: hit.name, specKit, projects: projects.list() });
      },
    },
    {
      name: 'open_dashboard', description: 'Open the Marina dashboard URL in the local browser (session popup equivalent).',
      inputSchema: { type: 'object', properties: { open: { type: 'boolean' }, path: { type: 'string' } } },
      handler: async (a) => {
        const d = (ctx.config && ctx.config.dashboard) || {};
        const runtime = (ctx && ctx.marina && ctx.marina._dashboardRuntime) || null;
        const host = String((runtime && runtime.host) || d.host || '127.0.0.1');
        const port = runtime && runtime.port ? Number(runtime.port) : Number(d.port != null ? d.port : 4310);
        const urlHost = host === '0.0.0.0' ? 'localhost' : (host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host);
        const token = d.token || process.env.MARINA_DASHBOARD_TOKEN || '';
        const publicUrl = 'http://' + urlHost + ':' + port;
        const launchUrl = token ? publicUrl + '?token=' + encodeURIComponent(token) : publicUrl;
        const opened = (a && a.open === false) ? false : openInBrowser(launchUrl);
        // Never return the dashboard token to tool callers; the browser launch above uses it.
        return jsonText({ ok: true, url: publicUrl, tokenRequired: !!token, opened, projectDir });
      },
    },
    {
      name: 'get_diagnostics_for_file', description: 'Static diagnostics for a file (own heuristics: bug-hunter rules, no external LSP required).',
      inputSchema: { type: 'object', properties: { path: { type: 'string' }, relative_path: { type: 'string' } }, required: ['path'] },
      handler: async (a) => {
        const raw = (a && (a.path || a.relative_path)) || '';
        const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(projectDir, raw);
        if (!inside(abs, roots) && !inside(abs, [projectDir])) return errResult('path outside allowed roots');
        const readGuard = checkReadableTarget(abs, roots.concat([projectDir]));
        if (readGuard) return errResult(readGuard);
        if (!fs.existsSync(abs)) return errResult('file not found: ' + raw);
        let st; try { st = fs.statSync(abs); } catch (_) { return errResult('file not found: ' + raw); }
        if (!st.isFile()) return errResult('not a file: ' + raw);
        if (st.size > 2 * 1024 * 1024) return errResult('file too large for diagnostics (max 2 MB): ' + raw);
        const rel = path.relative(projectDir, abs).replace(/\\/g, '/');
        const content = fs.readFileSync(abs, 'utf8');
        const diagnostics = scanContent(rel, content);
        return jsonText({ ok: true, path: abs, relativePath: rel, backend: 'own-static-heuristics', count: diagnostics.length, diagnostics, note: 'Heuristic diagnostics (no LSP); use an external LSP/MCP adapter for live LSP diagnostics.' });
      },
    },
    {
      name: 'get_diagnostics_for_symbol', description: 'Static diagnostics around a symbol definition (own heuristics, no external LSP).',
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, path: { type: 'string' }, relative_path: { type: 'string' }, radiusLines: { type: 'number' } }, required: ['name'] },
      handler: async (a) => {
        const name = String((a && a.name) || '').trim();
        if (!name) return errResult('name is required');
        const rawPath = a && (a.path || a.relative_path);
        const candidates = [];
        const fileList = [];
        if (rawPath) {
          const abs = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(projectDir, rawPath);
          if (!inside(abs, roots) && !inside(abs, [projectDir])) return errResult('path outside allowed roots');
          if (fs.existsSync(abs)) fileList.push(abs);
        } else {
          const skip = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', '.idea', 'coverage', '.next', '.venv', '__pycache__']);
          const walk = (dir, depth) => {
            if (fileList.length >= 4000 || depth > 10) return;
            let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
            for (const ent of ents) {
              if (fileList.length >= 4000) return;
              if (ent.isDirectory()) { if (!skip.has(ent.name)) walk(path.join(dir, ent.name), depth + 1); continue; }
              if (ent.isFile() && /\.(?:js|mjs|cjs|ts|tsx|jsx|dart|py|java|kt|go|cs|rb|php|rs|swift)$/i.test(ent.name)) fileList.push(path.join(dir, ent.name));
            }
          };
          for (const r of roots) if (fs.existsSync(r)) walk(r, 0);
        }
        const radius = Math.min(Math.max(Number(a && a.radiusLines) || 80, 5), 500);
        for (const file of fileList) {
          if (checkReadableTarget(file, roots.concat([projectDir]))) continue;
        let content; try { content = fs.readFileSync(file, 'utf8'); } catch (_) { continue; }
          const lines = content.split(/\r?\n/);
          const syms = extractSymbols(lines);
          const hits = syms.filter((s) => s.name.toLowerCase() === name.toLowerCase());
          if (!hits.length) continue;
          const rel = path.relative(projectDir, file).replace(/\\/g, '/');
          const allDiag = scanContent(rel, content);
          for (const h of hits) {
            const near = allDiag.filter((d) => Math.abs(d.line - h.line) <= radius);
            candidates.push({ name: h.name, kind: h.kind, path: file, relativePath: rel, line: h.line, diagnostics: near });
            if (candidates.length >= 5) break;
          }
          if (candidates.length >= 5) break;
        }
        if (!candidates.length) return errResult('symbol not found: ' + name);
        return jsonText({ ok: true, backend: 'own-static-heuristics', name, matches: candidates, count: candidates.reduce((n, c) => n + c.diagnostics.length, 0), note: 'Heuristic diagnostics around definitions (no LSP).' });
      },
    },
    {
      name: 'marina_info',
      description: 'Report Marina runtime info: version, own-first backend, own adapter counts, active tools count, language server references and project path.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => {
        const pkg = require('../../package.json');
        const m = ctx.marina;
        let info = null;
        try { if (m && typeof m.currentConfigInfo === 'function') info = m.currentConfigInfo(pkg.version); } catch (_) { info = null; }
        let toolsCount = null;
        try { if (m && typeof m.listTools === 'function') toolsCount = m.listTools().length; } catch (_) { toolsCount = null; }
        return jsonText({
          ok: true, name: 'Marina', version: pkg.version, backend: 'own-first · MCP (own)',
          projectDir, tools: toolsCount,
          ownAdapters: info ? info.ownAdapters : null, ownReady: info ? info.ownReady : null,
          languageServers: info ? info.languageServers : null,
          context: info ? info.context : null, mode: info ? info.mode : null,
          note: 'Own-first Marina master tool suite (clean-room MIT); no external backend required.',
        });
      },
    },
    {
      name: 'marina_eval',
      description: 'Safe numeric expression evaluator/REPL helper: supports numbers, + - * / % ** parentheses and sqrt/abs/round/floor/ceil/min/max/pow/pi/e. No arbitrary code execution.',
      inputSchema: { type: 'object', properties: { expression: { type: 'string' }, expr: { type: 'string' } }, required: ['expression'] },
      handler: async (a) => {
        const raw = String((a && (a.expression != null ? a.expression : a.expr)) || '').trim();
        if (!raw) return errResult('expression is required');
        if (raw.length > 500) return errResult('expression too long (max 500 chars)');
        let normalized = raw.replace(/\b(sqrt|abs|round|floor|ceil|min|max|pow)\s*\(/g, 'Math.$1(');
        normalized = normalized.replace(/\b(pi|PI)\b/g, 'Math.PI').replace(/\b(?:e|E)\b/g, 'Math.E');
        if (!/^[0-9\s+\-*/%().,A-Za-z]+$/.test(normalized)) return errResult('only numeric expressions with supported Math helpers are allowed');
        const leftover = normalized.replace(/Math\.(sqrt|abs|round|floor|ceil|min|max|pow|PI|E)/g, '');
        if (/[A-Za-z]/.test(leftover)) return errResult('unsupported identifier in expression');
        try {
          const val = Function('"use strict";return (' + normalized + ');')();
          if (typeof val !== 'number' || !Number.isFinite(val)) return errResult('expression did not evaluate to a finite number');
          return jsonText({ ok: true, expression: raw, result: val });
        } catch (e) { return errResult('expression error: ' + (e && e.message ? e.message : String(e))); }
      },
    },
    {
      name: 'route_task',
      description: 'Guided task router for agents: given a plain-English task, recommend the best Marina workflow, tools, bundled skills and prompts while avoiding 600-tool overload. Read-only.',
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'What the user wants to do (for example: debug failing test, rename symbol, profile slow endpoint, review security)' },
          maxTools: { type: 'number', description: 'Max recommended tools to show (default 12, max 30)' },
        },
        required: ['task'],
      },
      handler: async (a) => {
        const raw = String((a && a.task) || '').trim();
        if (!raw) return errResult('task is required');
        const maxTools = Math.min(Math.max(Number(a.maxTools) || 12, 1), 30);
        const intents = [
          { id: 'understand', label: 'Understand an unfamiliar codebase or flow', re: /\b(understand|explore|map|onboard|architecture|overview|how does|where is|trace|read codebase|new to)\b/i,
            steps: ['Read workspace_initial_instructions and call workspace_get_current_config.', 'Map the project with code_review_architecture_map + code_tools_file_outline.', 'Trace one flow end-to-end; locate symbols with lsp_code_intelligence / lsp_find_symbol.'],
            tools: ['workspace_initial_instructions', 'workspace_get_current_config', 'code_review_architecture_map', 'code_tools_file_outline', 'code_memory_index_repo', 'semantic_symbol_context', 'semantic_call_graph', 'semantic_type_hierarchy', 'lsp_code_intelligence', 'lsp_definition_all', 'lsp_references_all', 'lsp_hover_all', 'lsp_find_symbol', 'filesystem_read_file'],
            skills: ['marina-codebase-understanding', 'marina-implementation-workflow'], prompts: ['marina_guide_understand_codebase'], safety: 'Read-only; no edits.' },
          { id: 'debug', label: 'Debug a bug, error or failing test', re: /\b(bug|debug|error|exception|crash|fails?|failing|broken|wrong|unexpected|traceback|stack trace|flaky)\b/i,
            steps: ['Reproduce with the smallest command/input.', 'Collect diagnostics and locate the symbol with lsp_diagnostics/lsp_code_intelligence.', 'Fix minimally, add a regression test, rerun targeted checks.'],
            tools: ['workspace_initial_instructions', 'code_review_debug_context', 'bug_hunter_scan', 'semantic_debug_failure', 'semantic_diagnostics', 'lsp_diagnostics', 'lsp_diagnostics_all', 'lsp_code_intelligence', 'semantic_symbol_context', 'semantic_call_graph', 'semantic_type_hierarchy', 'lsp_find_symbol', 'code_tools_find_referencing_symbols', 'filesystem_read_file', 'dev_tools_find_test_file', 'dev_tools_run_node_test'],
            skills: ['marina-debugging-playbook', 'marina-test-strategy'], prompts: ['marina_guide_debug_issue'], safety: 'Prefer read-only inspection first; edit only after root cause is clear.' },
          { id: 'implement', label: 'Implement a feature or change', re: /\b(add|implement|build|create|feature|endpoint|support|change|update|new)\b/i,
            steps: ['Confirm acceptance criteria and existing patterns.', 'Plan the smallest diff, then implement in small increments.', 'Add/update tests and run relevant checks; summarize changes.'],
            tools: ['workspace_initial_instructions', 'code_review_architecture_map', 'code_tools_find_symbol', 'filesystem_read_file', 'filesystem_edit_file', 'filesystem_apply_patch', 'dev_tools_run_npm_test', 'code_review_changes'],
            skills: ['marina-implementation-workflow', 'marina-code-review-checklist', 'marina-api-design'], prompts: ['marina_guide_implement_feature'], safety: 'Use apply/dry-run where available; never touch unrelated files.' },
          { id: 'refactor', label: 'Symbolic refactor / precise multi-file edit', re: /\b(refactor|rename|move symbol|inline|extract|safe delete|signature|symbolic|cleanup|code smell|duplicate)\b/i,
            steps: ['Preview first (lsp_rename_preview / lsp_move_symbol / lsp_inline_symbol / lsp_safe_delete or code_tools_rename_symbol_preview).', 'Inspect references and unified diff.', 'Apply only with explicit writes enabled (adapters.lsp.allowWrite=true or adapters.code-tools.allowWrite=true; semantic allowWrite for semantic edits), then run tests.'],
            tools: ['lsp_find_symbol', 'lsp_references', 'lsp_references_all', 'lsp_prepare_rename', 'lsp_rename_preview', 'lsp_rename', 'lsp_rename_file', 'lsp_workspace_edit_apply', 'lsp_move_symbol', 'lsp_inline_symbol', 'lsp_safe_delete', 'semantic_symbol_context', 'semantic_type_hierarchy', 'code_tools_rename_symbol_preview', 'code_tools_rename_symbol', 'semantic_edit_symbol', 'filesystem_unified_diff', 'filesystem_apply_patch'],
            skills: ['marina-refactor-safe', 'marina-test-strategy'], prompts: ['marina_guide_refactor_safely'], safety: 'Preview by default; mutating apply requires allowWrite + policy/mode approval.' },
          { id: 'test', label: 'Write or fix tests', re: /\b(test|tests|testing|spec|coverage|assert|unit|integration|e2e|regression)\b/i,
            steps: ['Choose the smallest useful test level.', 'Cover happy path + edge/error cases; reproduce bugs before fixing.', 'Run targeted tests first, then the relevant suite once.'],
            tools: ['dev_tools_list_test_files', 'dev_tools_find_test_file', 'dev_tools_run_node_test', 'dev_tools_run_npm_test', 'flutter_test', 'code_review_test_gaps', 'bug_hunter_scan', 'filesystem_read_file'],
            skills: ['marina-test-strategy', 'marina-debugging-playbook'], prompts: ['marina_guide_write_tests'], safety: 'Prefer deterministic isolated tests; avoid sleeps and brittle assertions.' },
          { id: 'security', label: 'Security review / hardening', re: /\b(security|vulnerab|vuln|cve|auth|authoriz|permission|secret|token|xss|injection|csrf|ssrf|audit)\b/i,
            steps: ['Map trust boundaries and auth/data flows.', 'Run static scans and targeted checks.', 'Fix highest-impact issues with regression tests and report residuals.'],
            tools: ['bug_hunter_scan', 'deps_audit_scan_install_scripts', 'deps_audit_query_osv', 'deps_audit_license_audit', 'code_tools_find_hardcoded_secrets', 'dev_tools_run_semgrep', 'code_review_pre_merge_check', 'http_client_request'],
            skills: ['marina-security-review', 'marina-code-review-checklist'], prompts: ['marina_guide_security_review'], safety: 'Do not run destructive probes or exfiltrate secrets; validate fixes with tests.' },
          { id: 'performance', label: 'Profile / improve performance or memory', re: /\b(perf|performance|slow|latency|profil|bottleneck|memory leak|optimi[sz]e|speed|throughput|benchmark|fast)\b/i,
            steps: ['Measure a repeatable baseline first.', 'Find the real bottleneck and test a change in a copy.', 'Re-measure and verify correctness plus tradeoffs.'],
            tools: ['fast_anything_doctor', 'fast_anything_inspect', 'fast_anything_scan', 'fast_anything_resources', 'fast_anything_status', 'fast_anything_plan', 'code_tools_metrics', 'context_stats_estimate_tokens', 'dev_tools_runtime_versions'],
            skills: ['marina-performance-pass', 'marina-test-strategy'], prompts: ['marina_guide_performance_pass'], safety: 'Measure before optimizing; review diffs before apply.' },
          { id: 'database', label: 'Database / SQL / schema work', re: /\b(sql|database|db|schema|migration|migrate|postgres|prisma|sqlite|redis|query|index|table)\b/i,
            steps: ['Inspect schema and live query plans first.', 'Design backward-compatible migrations and parameterized queries.', 'Verify with EXPLAIN/targeted tests and rollback plan.'],
            tools: ['db_query_describe_schema', 'db_query_list_tables', 'db_query_sql', 'db_query_explain_query', 'db_query_run_prisma_migrate_status', 'db_query_indexes', 'sqlite_own_tables', 'sqlite_own_query', 'redis_own_info'],
            skills: ['marina-database-sql', 'marina-migrations-upgrades'], prompts: ['marina_guide_database_change'], safety: 'Read-only modes block writes; never run destructive migrations without approval.' },
          { id: 'frontend', label: 'Frontend / UI / Flutter work', re: /\b(ui|ux|frontend|css|html|react|vue|svelte|component|layout|responsive|accessibility|a11y|flutter|dart|screenshot)\b/i,
            steps: ['Inspect UI structure and runtime console/network.', 'Make small UI edits and verify visually + accessibility.', 'Run analyzer/tests and check responsive states.'],
            tools: ['code_tools_file_outline', 'lsp_diagnostics', 'lsp_code_intelligence', 'browser_own_launch', 'browser_own_goto', 'browser_own_snapshot', 'browser_own_console', 'browser_own_screenshot', 'flutter_analyze', 'flutter_test', 'dev_tools_run_npm_test'],
            skills: ['ui-ux-pro-max', 'marina-frontend-ui'], prompts: ['marina_guide_implement_feature'], safety: 'Use browser-own only on trusted/local URLs; capture console errors before claiming success.' },
          { id: 'git', label: 'Git / commit / PR preparation', re: /\b(git|commit|branch|diff|merge|rebase|pr|pull request|stash|blame|history|tag)\b/i,
            steps: ['Inspect status/diff first; stage only intended files.', 'Run relevant checks and write a clear commit/PR summary.', 'Never rewrite shared history or discard user work without explicit approval.'],
            tools: ['git_own_status', 'git_own_diff', 'git_own_diff_stats', 'git_own_diff_name_status', 'git_own_log', 'git_own_blame', 'git_own_stash_list', 'code_review_changes', 'code_review_pre_merge_check'],
            skills: ['marina-git-workflow', 'marina-code-review-checklist'], prompts: ['marina_guide_git_workflow'], safety: 'No force-push/reset hard/amend pushed commits without explicit request.' },
          { id: 'api', label: 'API / HTTP integration work', re: /\b(api|http|rest|graphql|endpoint|webhook|request|response|openapi|swagger)\b/i,
            steps: ['Define request/response/error contracts and auth.', 'Implement validation/backward compatibility and test.', 'Probe with http_client_* tools and inspect structured results.'],
            tools: ['http_client_request', 'http_client_batch', 'http_client_assert', 'http_client_probe', 'http_client_graphql', 'code_tools_api_endpoints', 'code_review_changes'],
            skills: ['marina-api-design', 'marina-backend-services'], prompts: ['marina_guide_api_design'], safety: 'Do not call production endpoints with destructive requests; validate auth and inputs.' },
          { id: 'docs', label: 'Docs / handoff / explanation', re: /\b(docs?|documentation|readme|comment|handoff|explain|summary|changelog|release note)\b/i,
            steps: ['Collect changed files, behavior and verification evidence.', 'Write concise copy-pastable docs/handoff with risks and follow-ups.', 'Update the source of truth instead of duplicating stale docs.'],
            tools: ['filesystem_read_file', 'code_review_architecture_map', 'code_review_changes', 'context_stats_repo_stats', 'filesystem_search', 'code_tools_file_outline'],
            skills: ['marina-docs-handoff', 'marina-codebase-understanding'], prompts: ['marina_guide_release_handoff'], safety: 'Never include secrets/tokens/private data in docs.' },
          { id: 'release', label: 'Release / deployment readiness', re: /\b(release|deploy|deployment|ci|cd|pipeline|docker|kubernetes|k8s|rollout|production|publish|ship)\b/i,
            steps: ['Verify tests/checks and config/migration compatibility.', 'Review rollout/monitoring/rollback plan.', 'Confirm secrets are external and health checks pass.'],
            tools: ['dev_tools_run_npm_test', 'dev_tools_run_semgrep', 'dev_tools_check_ports', 'deps_audit_license_audit', 'docker_own_run_command', 'k8s_own_context', 'k8s_own_rollout_status', 'k8s_own_events', 'git_own_status'],
            skills: ['marina-release-readiness', 'marina-ci-cd-pipelines', 'marina-observability-logging'], prompts: ['marina_guide_release_handoff'], safety: 'Never deploy or mutate production without explicit user approval.' },
          { id: 'lsp', label: 'Language server setup / code intelligence', re: /\b(lsp|language server|diagnostic|dignostic|hover|definition|references|symbols|completion)\b/i,
            steps: ['Check lsp_status for installed servers and install hints.', 'Use lsp_code_intelligence for a one-call file summary; install missing servers only when allowed.', 'Report missing-server hints instead of guessing.'],
            tools: ['lsp_status', 'lsp_code_intelligence', 'lsp_diagnostics', 'lsp_diagnostics_all', 'lsp_document_symbols', 'lsp_hover', 'lsp_definition', 'lsp_references', 'lsp_rename_preview', 'lsp_rename_file', 'lsp_create_file', 'lsp_delete_file', 'lsp_workspace_edit_apply', 'lsp_smoke'],
            skills: ['marina-debugging-playbook', 'marina-codebase-understanding'], prompts: ['lsp_check_diagnostics'], safety: 'Lazy-start servers; late downloads only into Marina managed folder.' },
          { id: 'skills', label: 'Find or apply a bundled skill', re: /\b(skill|skills|resource|resources|prompt|prompts|guide|workflow|how to)\b/i,
            steps: ['Search bundled skills with skills_search.', 'Read the chosen skill with skills_get and assemble context if needed.', 'Follow the skill checklist for the task.'],
            tools: ['skills_list', 'skills_search', 'skills_get', 'skills_context', 'skills_stats'],
            skills: ['marina-codebase-understanding', 'marina-implementation-workflow'], prompts: ['marina_guide_understand_codebase'], safety: 'Skills are instructions, not permission to execute unsafe actions.' },
          { id: 'memory', label: 'Save/recall project memory', re: /\b(memory|memories|remember|recall|context|notes?)\b/i,
            steps: ['Read existing notes before writing to avoid duplicates.', 'Save durable project decisions with tags and correct project scope.', 'Use recall/context at the start of future tasks.'],
            tools: ['memory_list', 'memory_get', 'memory_save', 'memory_project_list', 'memory_project_read', 'memory_project_write', 'memory_delete'],
            skills: ['marina-docs-handoff'], prompts: ['marina_solve_task'], safety: 'Never store secrets/tokens in memory.' },
          { id: 'repl', label: 'Compact multi-step coding workflow via own REPL', re: /\b(repl|codemode|orchestrate|multi-step|batch|run code|script|pipeline)\b/i,
            steps: ['Use workspace_repl_run with a small script; inspect results and persist state in vars or session variables.', 'Call facades: call(tool,args), lsp.*, semantic.*, edit.*, fs.*, mem.*, debug.*, workspace.*.', 'Keep scripts small and verify mutations in preview mode first.'],
            tools: ['workspace_repl_run', 'workspace_repl_reset', 'workspace_repl_inspect', 'workspace_route_task', 'semantic_symbol_context', 'semantic_call_graph', 'semantic_type_hierarchy', 'lsp_code_intelligence', 'filesystem_apply_patch'],
            skills: ['marina-implementation-workflow', 'marina-debugging-playbook'], prompts: ['marina_solve_task'], safety: 'REPL scripts are confirm-gated in interactive modes and denied in read-only modes; nested calls obey policy/mode gates.' },
        ];
        const general = { id: 'general', label: 'General coding task', re: /$^/,
          steps: ['Read workspace_initial_instructions, recall relevant project memory, and inspect the codebase.', 'Use workspace_route_task with a more specific description or pick tools from the returned catalog.', 'Make a small safe change and verify with targeted tests.'],
          tools: ['workspace_initial_instructions', 'workspace_get_current_config', 'skills_search', 'code_review_architecture_map', 'filesystem_read_file', 'filesystem_search', 'dev_tools_run_npm_test'],
          skills: ['marina-codebase-understanding', 'marina-implementation-workflow'], prompts: ['marina_solve_task'], safety: 'Inspect first; respect mode/policy gates for writes and commands.' };
        const scored = [];
        for (const it of intents) {
          const ms = raw.match(new RegExp(it.re.source, 'gi')) || [];
          if (ms.length) scored.push({ intent: it, score: ms.length });
        }
        scored.sort((x, y) => y.score - x.score);
        const primary = scored.length ? scored[0].intent : general;
        const secondary = scored.slice(1, 3).map((x) => x.intent);
        const toolSet = [];
        const pushTools = (arr) => { for (const t of arr) { if (!toolSet.includes(t)) toolSet.push(t); } };
        pushTools(primary.tools);
        for (const s of secondary) pushTools(s.tools.slice(0, 4));
        for (const t of general.tools) pushTools([t]);
        return jsonText({
          ok: true, task: raw, intent: primary.id, label: primary.label,
          matches: scored.slice(0, 6).map((x) => ({ intent: x.intent.id, label: x.intent.label, score: x.score })),
          workflow: primary.steps,
          tools: toolSet.slice(0, maxTools),
          skills: [...new Set([...(primary.skills || []), ...secondary.flatMap((s) => (s.skills || []).slice(0, 2))])],
          prompts: [...new Set([...(primary.prompts || []), ...secondary.flatMap((s) => (s.prompts || []).slice(0, 1))])],
          safety: primary.safety,
          note: 'Recommendation only; follow policy/mode confirmation rules and verify before applying changes.',
        });
      },
    },
    {
      name: 'repl_run',
      description: 'Own compact REPL-style code-execution interface (persistent JS sandbox per session). Exposes curated facades: call(tool,args), hooks.before/after/clear/list, lsp.*, semantic.*, edit.*, fs.*, mem.*/memory.*, git.*, skills.*, debug.*, workspace.*; persistent vars; per-run timeout, output cap and tool-call limit; session history inspection. No process/require/host fs globals. Nested tool calls pass through Marina policy/audit; scripts are confirm-gated in interactive-family modes and denied in read-only modes.',
      inputSchema: {
        type: 'object',
        properties: {
          code: { type: 'string', description: 'JavaScript expression or statements inside an async function; use return <value> for result. Persistent state via vars.<name> or persistent session sandbox.' },
          session: { type: 'string', description: 'Optional session id [A-Za-z0-9._-]{1,64} (default "default")' },
          timeoutMs: { type: 'number', description: 'Execution timeout 100-30000ms (default 10000)' },
          maxOutputChars: { type: 'number', description: 'Max output chars 500-200000 (default 30000)' },
          maxCalls: { type: 'number', description: 'Max nested tool calls allowed in this run, 1-500 (default 50)' },
        },
        required: ['code'],
      },
      handler: async (a) => {
        const args = a || {};
        if (!args.code || !String(args.code).trim()) return errResult('code is required');
        const out = await getRepl().run(args);
        return text(JSON.stringify(out, null, 2));
      },
    },
    {
      name: 'repl_reset',
      description: 'Reset one REPL session (vars/context) or all REPL sessions (all:true). Read-only safe.',
      inputSchema: {
        type: 'object',
        properties: {
          session: { type: 'string', description: 'Session id to reset (default "default")' },
          all: { type: 'boolean', description: 'Reset all sessions when true' },
        },
      },
      handler: async (a) => jsonText(getRepl().reset(a || {})),
    },
    {
      name: 'repl_inspect',
      description: 'Inspect one REPL session read-only: persistent vars, registered hook counts, recent hook errors and recent run history.',
      inputSchema: {
        type: 'object',
        properties: { session: { type: 'string', description: 'Session id to inspect (default "default")' } },
      },
      handler: async (a) => jsonText(getRepl().inspect(a || {})),
    },
  ];
  function prompts() {
    return [{ name: 'start_here', description: 'Marina quick-start instructions for coding agents (tools, safety, projects, memories)', arguments: [] }];
  }
  async function getPrompt(name, args) {
    if (name !== 'start_here') return null;
    return { description: 'Marina quick-start instructions (same as initial_instructions)', messages: [{ role: 'user', content: { type: 'text', text: buildInitialInstructions() } }] };
  }
  return { id: 'workspace', tools, prompts, getPrompt };
}

module.exports = { createWorkspaceAdapter, INITIAL_INSTRUCTIONS };
