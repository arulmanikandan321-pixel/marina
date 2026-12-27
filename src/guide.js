'use strict';
const { MODES, getContexts } = require('./presets');
const PKG_VERSION = require('../package.json').version;

/** Build the human-readable configuration guide shown by the dashboard / API. */
function buildConfigGuide(opts = {}) {
  const version = opts.version || PKG_VERSION;
  const projectDir = opts.projectDir || process.cwd();
  const cfgPath = opts.configPath || '(none — in-memory defaults or global config)';
  const globalPath = opts.globalConfigPath || '(unknown)';
  const cfg = opts.config || {};

  const example = JSON.stringify({
    version: 1,
    projectDir,
    dashboard: { host: '127.0.0.1', port: 4310 },
    adapters: {
      filesystem: { enabled: true, roots: ['${PROJECT_DIR}'] },
      'http-client': { enabled: true, allowedDomains: [] },
      'git-own': { enabled: true },
      memory: { enabled: true },
      semantic: { enabled: true, roots: ['${PROJECT_DIR}'], hashSweepMs: 10000 },
      'bug-hunter': { enabled: true, roots: ['${PROJECT_DIR}'] },
      skills: { enabled: true },
      'docker-own': { enabled: true, cwd: '${PROJECT_DIR}' },
      workspace: { enabled: true },
      marina: { enabled: true, roots: ['${PROJECT_DIR}'] },
      playwright: { enabled: false },
    },
    policy: {
      default: 'allow',
      perTool: {
        'filesystem__write_file': { requireConfirm: true },
        'powershell__powershell_run': { requireConfirm: true, argsDeny: ['rm -rf', 'format '] },
      },
    },
    audit: { enabled: true, maxPreviewChars: 300 },
    tools: { disabled: [] },
    prompts: { disabled: [], enabled: [] },
    mode: 'interactive',
    context: 'opencode-full',
    languageServers: ['dart', 'typescript', 'json', 'yaml', 'markdown', 'html', 'bash', 'python'],
    fileEncoding: 'utf-8',
    secrets: { files: ['~/.config/marina/.env'] },
  }, null, 2);

  const lines = [
    '# Marina configuration guide (v' + version + ')',
    '',
    '## Where configuration lives',
    '- **Project config**: `' + projectDir + '/marina.config.json` (current: `' + cfgPath + '`)',
    '- **Global config**: `' + globalPath + '` — used when the current folder has no `marina.config.json`; edit it from the dashboard with **Edit Global Config**.',
    '- **Explicit file**: `marina <command> --config <file>` or `marina validate --config <file>` (also supported by `start`, `mcp`, `call`, `list-tools`, `status`, `doctor`, `mode`, `context use`).',
    '- **State home**: `$MARINA_HOME` (default `~/.marina`) stores the global config, project registry (`projects.json`), memory notes (`memory.json`) and `audit/`. Secret files are separate, configured via `secrets.files` (default `~/.config/marina/.env`).',
    '- **Precedence**: `--config` > `<project>/marina.config.json` > `$MARINA_HOME/marina.config.json` > built-in defaults.',
    '',
    '## Current selection',
    '- Active modes: `' + ((() => {
      const valid = new Set(MODES.map((m) => m.id));
      const list = (Array.isArray(cfg.modes) && cfg.modes.length ? cfg.modes : [cfg.mode]).map((m) => String(m || '').trim()).filter((m) => valid.has(m));
      return (list.length ? [...new Set(list)] : ['interactive']).join(', ');
    })()) + '` — multiple modes can be active together (safe composition: any deny/allowlist/confirmation rule wins). Manage with **Add mode** / **Replace** / chip remove in the dashboard or `marina mode list|use|add|remove|set <a,b,...>`.',
    '- Context: `' + (cfg.context || 'opencode-full') + '` — change with **Use context** or `marina context use <name>`.',
    '- Language servers/analyzers: `' + ((Array.isArray(cfg.languageServers) ? cfg.languageServers : ['dart', 'typescript', 'json', 'yaml', 'markdown', 'html', 'bash', 'python']).join(', ')) + '` — auto-detected from active project file types (`languageServersAuto` default true; explicit removals are remembered in `languageServersExcluded`); manage with chips, **Sync detected** / **Auto** toggle, or `POST /api/language/sync|auto`.',
    '- File encoding: `' + (cfg.fileEncoding || 'utf-8') + '` — set `fileEncoding` in the config file.',
    '',
    '## Example marina.config.json',
    '```json',
    example,
    '```',
    '',
    '## Fields',
    '- `version` — must be `1`.',
    '- `projectDir` — project root used for `${PROJECT_DIR}`, adapter cwd and default filesystem root.',
    '- `dashboard.host` / `dashboard.port` / `dashboard.token` / `dashboard.autoOpen` / `dashboard.popup` — local dashboard binding (default `127.0.0.1:4310`); token auth is optional on loopback but required (fail-closed) when the effective host resolves non-loopback, unless `MARINA_ALLOW_INSECURE_DASHBOARD=1`.',
    '- `adapters.<id>` — `{ "enabled": true, "roots": [...], "allowedDomains": [...], "url": "...", "command": "...", "args": [...], "cwd": "...", "envNames": [...], "envVars": {...} }`; adapter ids come from `adapters/*.json` manifests (or any id with `adapters.<id>.command` for a config-defined local MCP server). Common flags: `allowWrite` enables writes/mutators (semantic/code-tools/flutter/sqlite/redis/db-query Prisma mutators/LSP apply), `allowLocal` permits local/private targets in web, browser-own and http-client (default false), `allowedDomains` narrows web and http-client hosts (also applied to redirects), `allowDataUrls`/`allowFileUrls` opt browser-own into data:/file: navigation (file URLs must stay inside projectDir), `allowUrlOverride` permits redis-own per-call `url`, and `noSandbox` adds `--no-sandbox` to browser-own only when true.',
    '- `policy` — `{ "default": "allow" | "deny", "perTool": { "adapter__tool": { "allow": bool, "requireConfirm": bool, "deny": [...], "argsDeny": [...], "timeoutMs": 60000, "maxOutputChars": 60000 } } }`. When a tool requires confirmation, re-send the call with `"__confirm": true`.',
    '- `audit` — `{ "enabled": true, "maxPreviewChars": 300 }`; JSONL files live under `$MARINA_HOME/audit/`.',
    '- `tools.disabled` — array of canonical flat `adapter_tool` names (supports `adapter_tool` / `adapter__*` prefix slots; legacy `adapter__tool` names are accepted and normalized) hidden from `tools/list` and blocked on call.',
    '- `prompts.disabled` / `prompts.enabled` — slash-command (`/marina:<adapter>_<prompt>`) visibility by flat listed name or legacy `adapter__raw` form (dashboard toggles persist the legacy forms — stable under suffix reassignment; both forms resolve to prompt identities, and a legacy entry whose adapter is not currently collected simply resolves on a later listing once it appears — it never falls through to listed-name matching; flat listed names bind to the current listed owner, so under suffix collisions an unsuffixed flat name reaches the base owner only — address the suffixed prompt by its exact listed `_2` name or the legacy form). Hand-written flat entries in `prompts.disabled`/`prompts.enabled` are order-dependent under collisions — prefer legacy forms. With neither list set, only the most important commands are active. With `prompts.enabled` present, active = important OR enabled, minus disabled (explicit `disabled` always wins). A legacy `prompts.disabled`-only config instead snapshots the enabled prompt identities (by adapter + raw prompt name) once per process (until a toggle/reset/project-switch clears it) — captured on the first full (all-scope, non-empty) listing while no adapter is starting or restarting, and grown on adapter-ready/mode-change only for adapters that contributed nothing at capture (present-at-capture adapters keep their baseline; prompts they discover later are not adopted by restarts or mode changes; newly discovered important prompts still activate automatically even in legacy mode). Manage in the dashboard **App Commands** page (toggles persist both lists when a config file is in use; without one, changes are session-only). In the default/enabled modes, non-important prompts discovered later stay available-to-add until enabled (newly added important prompts activate automatically).',
    '- `adapters.semantic.hashSweepMs` — content-hash sweep interval for semantic index freshness (default `10000` ms; finite numeric strings accepted; `0` or negative disables the sweep; other unparseable values fall back to the default). Same-size/same-mtime edits are caught within one sweep.',
    '- `adapters.skills.cacheTtlMs` — skill-index cache TTL in ms (default `3000`; finite positive numbers/numeric strings accepted, floored at 100; other values fall back to 3000).',
    '- `mode` / `modes` — primary mode and optional multi-mode array; restrictions from all active modes combine (any deny, allowlist or confirmation rule wins). A missing or invalid runtime mode falls back to `interactive` (never ungated; config files reject unknown mode names). `mode use` replaces with one mode; `mode add/remove/set` manages multiple modes.',
    '- `context` — client integration preset (see contexts below).',
    '- `languageServers` — reference names shown under **Language Servers** for agents/exports; **auto-detected** from project file types and merged automatically (no LSP is downloaded or started). `languageServersAuto: false` disables automatic merge; `languageServersExcluded` remembers names removed manually so auto-sync does not re-add them. Built-in analyzers (`code-tools`/`context-stats`) cover defaults; the built-in `lsp` adapter provides real language-server tools/diagnostics (79 recipes, managed installs when supported) and can be tuned via `adapters.lsp.*`; external MCP LSP adapters remain opt-in.',
    '- `fileEncoding` — informational encoding for file tools (default `utf-8`).',
    '- `secrets.files` — dotenv files loaded into adapter environments by name; values are redacted in tables/exports/logs (`/api/secrets` is value-free; the dashboard Update dialog fetches the effective value via `/api/env/get` to prefill, shown masked).',
    '',
    '## Placeholders',
    '- `${PROJECT_DIR}` — active project directory.',
    '- `${HOME}` — user home directory.',
    '- `${env:NAME}` — environment variable (expanded at load time).',
    '- `~` paths are accepted in secret file lists.',
    '',
    '## Modes',
    ...MODES.map((m) => '- `' + m.id + '` — ' + m.description),
    '',
    '## Contexts (client presets)',
    ...getContexts().map((c) => '- `' + c.id + '` (' + c.transport + (c.source === 'custom' ? ', custom' : '') + ') — ' + c.description),
    '',
    '## CLI quick reference',
    '- `marina init [--force] [--enable a,b,c]` — create `marina.config.json` in the current folder.',
    '- `marina start [--port N] [--host H] [--token T] [--project name]` — start adapters + dashboard; **Shutdown Server** stops it.',
    '- `marina mcp [--http [--host H] [--port 4312] [--token S]] [--dashboard] [--project name]` — single aggregated MCP endpoint (stdio or Streamable HTTP; HTTP binds loopback by default and requires a token for non-loopback hosts unless `MARINA_ALLOW_INSECURE_MCP=1`; `--dashboard` opens the popup for stdio sessions).',
    '- `marina list-tools`, `marina call <adapter_tool> \'<json>\'`, `marina status`, `marina doctor`, `marina validate`.',
    '- `marina project list|add <path> [--name N]|remove <name|path>` — registered projects; `--project <name|path>` selects one.',
    '- `marina mode list|use <name>|add <name>|remove <name>|set <a,b,...>`, `marina context list|use <name>`.',
    '- `marina export opencode|claude [--out file]`, `marina export generic`.',
    '',
    '## Good to know',
    '- **Edit Global Config** writes to `' + globalPath + '`. If the active project uses its own `marina.config.json`, the change applies to projects without a local config (or after switching to one); otherwise the running server reloads immediately when it is reading the global config.',
    '- **Change Project** switches the dashboard runtime to another registered folder; **Delete Project** removes a non-active folder from Marina\'s registry together with its `.specify` planning folder (features, bugfix dossiers, idea assessments) — no other project files are deleted.',
    '- **Shutdown Server** stops the dashboard HTTP server and all adapter processes; restart with `marina start`.',
    '- GPL and hosted third-party adapters are opt-in and never bundled into Marina source/tarball/image; see `PERMISSIONS.md` and `NOTICE.md`.',
  ];
  return lines.join('\n');
}

module.exports = { buildConfigGuide };
