# Marina

[![CI](https://github.com/arulmanikandan321-pixel/marina/actions/workflows/ci.yml/badge.svg)](https://github.com/arulmanikandan321-pixel/marina/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE) [![Node >= 20](https://img.shields.io/badge/node-%3E%3D20-brightgreen)](package.json)

**Marina** is a free, open-source **own-first MCP host / aggregator + dashboard**: one place to run, route, govern and inspect your MCP servers (Git, Docker, Postgres, Playwright, Context7, …) with a single MCP endpoint and a local web dashboard.

- **License:** MIT (this project's own code only)
- **Status:** v1.0.0 — core complete (own adapters, dashboard, MCP host; see `docs/ROADMAP.md`); published on GitHub: [arulmanikandan321-pixel/marina](https://github.com/arulmanikandan321-pixel/marina)
- **Free forever core:** the CLI, the host/router, the dashboard and our own adapters.
- **No third-party MCP server code is vendored here.** Third-party MCP servers are *launched as separate processes* using their published packages (see `PERMISSIONS.md`). The bundled skills library under `resources/skills/` is community skill *content* — each skill keeps its own license and attribution (see `NOTICE.md`). **GPL components are never bundled or copied into Marina's source, tarball, or Docker image** — no GPL adapter ships by default.

## Why Marina

Today every MCP server is wired independently in each client's config (`opencode.json`, Claude Desktop, IDE settings): duplicated secrets, no visibility, no per-tool policy, no audit trail. Marina sits in front of them:

```
            ┌─────────────── client (OpenCode / IDE / CLI) ───────────────┐
            │                 one MCP endpoint (stdio | HTTP)              │
            └──────────────────────────────┬──────────────────────────────┘
                                           │
                                 ┌─────────▼─────────┐
                                 │      MARINA       │
                                 │  router · policy  │
                                 │  audit · secrets  │
                                 │  dashboard (web)  │
                                 └─────────┬─────────┘
                 stdio / HTTP / remote     │
      ┌───────────┬───────────┬────────────┴───────────┬────────────┐
   git adapter  docker      postgres                playwright   your-own
   (upstream    (upstream   (upstream                 (upstream
    process)     process)    process)                  process)
```

## Highlights

- **One endpoint for everything** — connect your MCP client once (stdio or Streamable HTTP) and reach every tool, resource, and prompt through Marina, instead of wiring each server into each client separately.
- **34 own adapters, 565 tools, built in** — file/code tools, Git, browser automation, databases, dev tools, LSP orchestration, GitHub REST, memory, and more work immediately after install: no downloads, no containers, no accounts, works fully offline.
- **Zero runtime dependencies** — plain Node.js >= 20, one clone/installer command, runs the same on Windows, macOS, and Linux. No admin rights needed.
- **Clean-room and license-safe** — Marina's own code is MIT; third-party servers are launched as separate processes from their published packages, bundled skill content keeps its own per-skill licenses (see `NOTICE.md`), and GPL components are never bundled — the own adapters even cover the full advanced code-intelligence capability set on their own.
- **Beginner-friendly local dashboard** — guided "Start here" walkthroughs in plain language, dark/light themes, command palette (`Ctrl/Cmd+K`), live health/KPI views — all local, zero external assets, no telemetry.
- **Plan before you build** — the built-in Spec Kit workspace turns ideas, features, and bug reports into simple planning files (`.specify/`) with step-by-step to-do lists you can tick off, per project.
- **Safety by default** — modes from read-only planning to interactive confirmations, per-tool policy rules, a redaction-aware audit log, and secrets that stay on your machine (redacted in views, exports, and logs).
- **Switch projects live** — register multiple project folders and switch the whole workspace at runtime; tools, memory, and Spec Kit follow the active project.
- **Portable and shareable** — signed skill/prompt packs, secret-free profile bundles, and trust-tiered catalogs let you move a working Marina setup between machines — or share it — without leaking credentials.
- **Built for solo developers, local-first** — one person, one machine: everything runs locally, your files and secrets never leave your computer, and an offline install keeps working with no network at all.
- **Try before you trust** — browse all tools in the playground, generate starter arguments, and call them safely against the active project with full policy checks before any agent touches them.
- **Language servers, handled** — 79 LSP recipes with detection, opt-in managed installs into Marina's own folder (no admin rights, no global changes), smoke checks, and 69 `lsp_*` tools for diagnostics and guarded refactors.
- **See your usage** — per-tool call counts, execution queue, and token statistics (Advanced Stats) persisted locally across sessions, so you can see what your agents actually cost.
- **Extensible without forking** — add config-defined local MCP servers, community catalog manifests, your own signed packs, and trusted publisher keys; everything integrates through the same endpoint, dashboard, and policy.
- **One-command installers everywhere** — guided Windows (PowerShell) and macOS/Linux (`sh`) installers set up the `marina` command and optional adapter packages for you, with skip flags if you want only the built-in core.
- **Free forever core** — the CLI, host/router, dashboard, and all own adapters are free and open source under MIT.

## Screenshots

The local dashboard (`marina start`, default `http://127.0.0.1:4310`) — dark theme, no external assets, no telemetry:

![Marina dashboard Overview: runtime control center with tools/adapters KPIs and system health](docs/screenshots/dashboard-overview.png)

**Overview** — live configuration, runtime metrics, system health, and per-adapter external-MCP toggles. _(Screenshots show a configured workspace; a fresh install starts with the 34 own adapters / 565 tools.)_

|  |  |
|---|---|
| ![Marina Spec Kit: guided planning cards, feature list with spec/plan/tasks status](docs/screenshots/dashboard-spec-kit.png)<br>**Spec Kit** — beginner-friendly planning: guide steps, feature/bugfix/assessment cards, live task progress. | ![Marina Adapters: own-first adapter table with status, kind, tool counts, risk](docs/screenshots/dashboard-adapters.png)<br>**Adapters** — own-first table with status/kind/tools/risk and enable/edit actions. |
| ![Marina Tools & playground: tool catalog with JSON arguments editor and result pane](docs/screenshots/dashboard-tools.png)<br>**Tools & playground** — browse every aggregated tool, edit JSON arguments, call with full policy checks. | ![Marina LSP servers: language server management table with availability and install actions](docs/screenshots/dashboard-lsp.png)<br>**LSP servers** — 79 recipes with detection, managed installs, info guides, and smoke checks. |

## Install

**Prerequisites:** Node.js **>= 20** (`node --version`; Node **22+ recommended** — the `sqlite-own` adapter needs `node:sqlite` (Node 22.5+) and `browser-own` needs the global WebSocket client (Node 22+, or Node 20 with `--experimental-websocket`)). Optional: `git` (git-backed tools), `uv`/`uvx` (only for external PyPI adapters — `marina doctor` requires it only when such an adapter is enabled). Marina itself has **zero runtime dependencies**, so a clone runs with plain Node.

**Option A — installer scripts (puts a global `marina` command on your PATH):**

```powershell
# Windows (PowerShell, from the marina folder)
powershell -ExecutionPolicy Bypass -File scripts\install.ps1            # packs + installs globally
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Link     # dev mode: link this clone instead
```

```sh
# macOS / Linux (from the marina folder)
sh scripts/install.sh           # packs + installs globally
sh scripts/install.sh --link    # dev mode: link this clone instead
```

Both installers then run `marina install-adapters --best-effort` to fetch the permissive external adapter packages into `$MARINA_HOME/adapters` (no GPL adapter is installed unless you pass `-IncludeGpl` / `--include-gpl` for a manifest you added yourself). Skip that step with `-SkipAdapters` / `--skip-adapters` (or set `MARINA_SKIP_ADAPTERS=1`) and run `marina install-adapters` later.

**Option B — from a clone, no install:**

```bash
git clone https://github.com/arulmanikandan321-pixel/marina.git
cd marina
node bin/marina.js doctor   # check prerequisites + adapter readiness
# run it against YOUR project folder (see Quick start below), or `npm link` here for a global `marina` command
```

**Verify:** `marina --version` prints `1.0.0`; `marina doctor` exits 0 when prerequisites and enabled adapters are ready.

**Update:** `git pull` in the clone, then re-run the installer (or `npm link` again). Your state (`~/.marina`: config fallback, project registry, audit logs, installed adapters) is preserved. **Uninstall:** `npm uninstall -g marina-mcp` (if globally installed) and delete the clone; `~/.marina` can be deleted entirely if you no longer want local state.

Useful environment variables: `MARINA_HOME` (state folder, default `~/.marina`), `MARINA_SKIP_ADAPTERS=1`, `MARINA_MCP_TOKEN` (token for `marina mcp --http`), `MARINA_AUTO_DASHBOARD=1` (open the dashboard popup for stdio MCP sessions). Avoid `MARINA_ALLOW_INSECURE_MCP=1` (allows non-loopback HTTP MCP without a token) unless you fully control that network.

## Quick start

```bash
cd your-project
node /path/to/marina/bin/marina.js init      # creates marina.config.json (all 34 own adapters on; add --enable git to opt into an external adapter)
node /path/to/marina/bin/marina.js start     # dashboard on http://127.0.0.1:4310
node /path/to/marina/bin/marina.js list-tools
node /path/to/marina/bin/marina.js call filesystem_list_dir '{"path":"."}'
node /path/to/marina/bin/marina.js mcp           # one aggregated MCP endpoint over stdio
node /path/to/marina/bin/marina.js mcp --http [--host H] --port 4312 [--token S]  # Streamable HTTP MCP (POST /mcp; non-loopback --host requires --token/MARINA_MCP_TOKEN unless MARINA_ALLOW_INSECURE_MCP=1)
node /path/to/marina/bin/marina.js export opencode   # adds mcp.servers.marina (opt-in)
node /path/to/marina/bin/marina.js export claude     # writes claude_desktop_config.json (opt-in)
node /path/to/marina/bin/marina.js export generic    # prints a portable MCP snippet
node /path/to/marina/bin/marina.js validate          # validate marina.config.json
node /path/to/marina/bin/marina.js doctor            # check prerequisites + adapters
```

Environment: `MARINA_HOME` overrides the state folder (default `~/.marina`: global fallback config `marina.config.json`, project registry, memory notes, audit logs, installed adapter packages under `adapters/`). Secret env files default to `~/.config/marina/.env` (configurable via `secrets.files`, paths editable in the dashboard; values masked in tables/exports/logs — the Update dialog fetches a value only to prefill it, shown masked). Dashboard token auth (optional on loopback; required fail-closed when the effective host is non-loopback unless `MARINA_ALLOW_INSECURE_DASHBOARD=1`): `dashboard.token` in config, `--token <secret>`, or `MARINA_DASHBOARD_TOKEN` (the page reads the launch `?token=...` once, stores it tab-scoped for reloads, scrubs it from the URL/history, and API calls use `x-marina-token`; a page-only HttpOnly SameSite=Strict cookie lets reload work after the scrub and is never accepted on `/api/*`; `marina start` logs the URL with `?token=[redacted]`).

## Commands

Every command below is the `marina` command (from source: `node bin/marina.js <command>`). Flags accept both `--flag value` and `--flag=value`. Run `marina --help` for the built-in reference and `marina --version` to print the version.

### Everyday

| Command | What it does |
|---|---|
| `marina init [--force] [--enable a,b,c]` | Create `marina.config.json` in the current folder (all 34 own adapters on; `--enable` opts into external adapters) |
| `marina start [--port N] [--host H]` | Start adapters + local dashboard (default `http://127.0.0.1:4310`) |
| `marina status` | Adapter status as JSON |
| `marina doctor` | Check runtime prerequisites + adapter readiness (exit 1 on failure) |
| `marina validate [--config F]` | Validate `marina.config.json` (clear error list, exit 1 if invalid) |
| `marina config show [--json]` | Print the effective config with secrets redacted (same view as the dashboard) |
| `marina audit tail\|export [--limit N] [--status S] [--adapter A] [--tool T] [--q TEXT] [--json]` | Read the local audit log (`clear --confirm` deletes it) |
| `marina list-tools` | Print aggregated tool names |
| `marina search-tools <query> [--adapter A] [--limit N] [--json]` | Ranked keyword search over tool names/descriptions (every query word must match; name hits rank first) |
| `marina call <tool> [jsonArgs]` | Call one tool once, e.g. `marina call filesystem_list_dir '{"path":"."}'` |

### Connect your agent (MCP)

| Command | What it does |
|---|---|
| `marina mcp` | Serve one aggregated MCP endpoint over stdio (all tools/resources/prompts) |
| `marina mcp --http [--host H] [--port 4312] [--token S]` | Streamable HTTP MCP (`POST /mcp`); a non-loopback `--host` requires `--token`/`MARINA_MCP_TOKEN` unless `MARINA_ALLOW_INSECURE_MCP=1` |
| `marina mcp --dashboard` | Also open the dashboard popup for stdio sessions (`MARINA_AUTO_DASHBOARD=1`) |
| `marina export opencode [--out F]` | Merge a `marina` entry into `opencode.json` (opt-in) |
| `marina export claude [--out F]` | Write a Claude Desktop `mcpServers.marina` entry (opt-in) |
| `marina export generic` | Print a generic MCP client config snippet |

### Projects, modes, contexts

| Command | What it does |
|---|---|
| `marina project list\|add <path> [--name N]\|remove <name\|path>` | Registered projects (remove also deletes only that project's `.specify` planning folder; refuses the active project) |
| `marina mode list\|use\|add\|remove\|set` | Modes (multi-mode supported): `interactive`, `editing`, `planning`, `one-shot`, `benchmark`, `query-projects`, `onboarding`, `no-onboarding`, `no-memories` |
| `marina context list\|use <name> [--export]` | Client contexts (`opencode-full`, `claude-code`, `codex`, `vscode`, `chatgpt`, …) |
| `marina context export <name> [--write\|--dry-run] [--out F] [--http] [--port N] [--token T] [--auto-dashboard]` | Generate/merge that client's MCP config entry for Marina |

`--project <name|path>` works on `start`, `mcp`, `call`, `list-tools`, `status`, and `doctor` to run against a registered project other than the current folder.

### Install & maintain adapters

| Command | What it does |
|---|---|
| `marina install-adapters [--dry-run] [--force] [--only a,b] [--skip a,b] [--include-gpl] [--json] [--best-effort] [--quiet]` | Install external adapter packages into `$MARINA_HOME/adapters` (GPL skipped unless `--include-gpl`) |
| `marina catalog list\|search [query] [--type T] [--tier own\|verified\|community\|local] [--json]` | Browse the built-in + local adapter catalog |
| `marina catalog show <id>\|validate [file...]\|add <manifest.json> [--force] [--tier community\|verified]\|remove <id>` | Inspect/validate/manage local manifests in `$MARINA_HOME/catalog/manifests` |
| `marina catalog sync\|remote [--url URL] [--sources URL,URL] [--sha256 HEX] [--require-signature] [--force] [--allow-remote] [--json]` | Sync/list opt-in remote catalogs (HTTPS only; never auto-loads manifests) |
| `marina catalog sources [--url URL] [--sources URL,URL]` | List configured remote catalog sources (no fetch) |
| `marina catalog install-remote <id> [...]` | Explicitly install a validated remote manifest into the local catalog |
| `marina catalog outdated [--refresh] [--json]` | Compare local manifests with the remote catalog cache |
| `marina catalog upgrade <id> [--force] [--dry-run] [--json]` | Upgrade a local manifest from the remote catalog (newer only unless `--force`) |
| `marina catalog sign <manifest.json> --key <private.pem> [--out FILE] [--force]\|verify <manifest.json> [--json]` | Sign/verify manifest publisher signatures (Ed25519) |
| `marina adapter validate <manifest.json...>\|new <id> [--type external-npm\|external-pypi\|remote-http\|own] [--pkg P] [--license MIT] [--out DIR] [--force]` | Validate or scaffold a community adapter package |

### Language servers (LSP)

| Command | What it does |
|---|---|
| `marina lsp status [--json]` | List LSP servers (79 recipes) and detection state in `$MARINA_HOME/lsp-servers` |
| `marina lsp install [server...] [--all] [--dry-run] [--json]` | Install language servers into `$MARINA_HOME/lsp-servers` (opt-in; no global installs) |
| `marina lsp smoke [server...] [--all] [--live] [--json]` | Smoke-check LSP servers (dry-run by default; `--live` starts them) |

### Packs, bundles, ecosystem & signing

| Command | What it does |
|---|---|
| `marina pack validate <pack.json>\|install <pack.json> [--force] [--dry-run]\|list [--json]\|remove <id>` | Validate/install/list/remove skill+prompt resource packs (under `$MARINA_HOME/packs`) |
| `marina pack build <out.json> --from-dir DIR --id I --name N [--sign-key KEY] [--force]\|sign <pack.json> --key KEY [--out FILE]` | Build/sign `marina.pack/v1` packs |
| `marina pack sync\|remote [--allow-remote] [--force] [--json]` | Sync/list an opt-in remote pack catalog index (never auto-installs) |
| `marina pack install-remote <id> [--allow-remote] [--force] [--dry-run]` | Fetch, validate, and explicitly install a remote pack |
| `marina pack inspect <id> [--json]\|export <id> <out.json> [--force]` | Verify an installed pack for drift / export its stored `pack.json` |
| `marina pack outdated\|upgrade <id> [...]` | Compare installed packs with the remote catalog and upgrade |
| `marina bundle export <file> [--name N] [--sign-key KEY] [--force]\|inspect <file> [--json]\|sign <file> --key KEY [--out FILE]\|verify <file> [--require-signature] [--json]` | Export/inspect/sign/verify secret-free portable profile bundles |
| `marina bundle import <file> [--apply] [--require-signature] [--config F]` | Preview (or with `--apply`, apply) a bundle import into a config |
| `marina ecosystem [summary] [--json]` | Summarize ecosystem/catalog health and adapter coverage |
| `marina ecosystem doctor [--config F] [--json]` | Read-only ecosystem health checks (config, catalog, packs, trust, remote sync) |
| `marina ecosystem keygen [--out PREFIX] [--name N] [--force]` | Generate an Ed25519 publisher key pair (private key stays local) |
| `marina ecosystem trust <public-key.pem> [--name N]\|keys [--json]\|untrust <keyId>` | Manage trusted publisher keys |

### Adapter dependencies (installed with Marina)

Installing Marina also installs its permissive external adapter packages into `$MARINA_HOME/adapters`.
Which kind needs what:

| Kind | Count | Install needed? | Runs from |
|---|---|---|---|
| Own (MIT) | 34 adapters · 565 tools | No — built in | Marina itself |
| Permissive external | 18 installable | Yes — npm/PyPI registries | `$MARINA_HOME/adapters/…` |
| Remote hosted | 6 endpoints | No package | Opt-in endpoint URL |
| GPL adapters | 0 bundled | Never bundled | Only if you add a manifest yourself |

#### When downloads happen

- The installer scripts (`scripts/install.ps1` / `scripts/install.sh`) and the npm `postinstall` hook run `marina install-adapters` automatically.
- Skip with `-SkipAdapters` / `--skip-adapters`, or set `MARINA_SKIP_ADAPTERS=1` before `npm install`.
- Requires `npm` (Node adapters) and `uv` (PyPI adapters). Failures are best-effort in the installers — retry anytime with `marina install-adapters`.
- Playwright browser binaries may also need `npx playwright install chromium`.

#### Own adapters — nothing to install

Own (MIT) adapters (34, 565 tools) are built in; a fresh `marina init` enables all of them. Highlights:

- **GitHub REST** (`github`, 59 tools): repos/contents/branches/commits/releases/issues/PRs/reviews/actions/workflows/search — plus 7 docs resources and 10 live resources per detected repo (optional `GITHUB_PERSONAL_ACCESS_TOKEN`).
- **LSP orchestration** (`lsp`, 69 tools + 2 resources): diagnostics, definition/references, hover, completion, rename/format previews and guarded applies, including one-call `lsp_code_intelligence`.
- **Spec Kit** (`spec-kit`, 15 tools + 3 resources + 3 prompts): spec-driven planning under `.specify` — features, bugfix dossiers, idea assessments, templates, analysis.

Full set, grouped by area (see the dashboard/catalog for per-adapter tool lists):

- **Code & files:** `filesystem`, `code-tools`, `semantic`, `code-memory`, `skills`, `workspace`, `marina` master (53 tools)
- **Git & review:** `git-own`, `code-review`, `bug-hunter`
- **Dev tools:** `dev-tools`, `flutter`, `powershell`, `deps-audit`
- **Data:** `db-query`, `sqlite-own`, `redis-own`
- **Web & browser:** `web`, `http-client`, `browser-own`, `github`
- **Cloud & observability (token-gated, config/env only):** `figma-own`, `stripe-own`, `sentry-own`, `posthog-own`, `k8s-own`, `docker-own`
- **Workflow & memory:** `memory`, `workflow`, `fast-anything`, `context-stats`, `file-tools`, `spec-kit`, `lsp`

#### External adapters — fetched at install time

**Permissive external (18 installable):** `git`, `docker`, `playwright`, `postgres`, `filesystem-upstream`, `gitlab`, `chrome-devtools`, `next-devtools`, `supabase`, `mongodb`, `aws`, `cloudflare`, `vercel`, `firecrawl`, `brave-search`, `exa`, `tavily`, `notion`.

- npm packages → `$MARINA_HOME/adapters/node/node_modules` (`npm install --prefix`)
- PyPI packages → isolated `uv tool install` under `$MARINA_HOME/adapters/uv-tools` + `uv-bin`
- Launched directly when installed (`node <bin>` / `uv-bin/<exe>`), falling back to `npx`/`uvx` when not installed
- Verified launch-only pins (versions/licenses checked against the registries; no `upstream-verify` placeholders): `gitlab` (`@zereight/mcp-gitlab` 3.4.3 MIT), `chrome-devtools` 1.17.0 BSD-3-Clause, `next-devtools` 0.4.2 MIT, `supabase` 0.23.0 Apache-2.0, `mongodb` 3.6.0 Apache-2.0, `aws` (`awslabs.aws-api-mcp-server` 1.6.2 Apache-2.0), `cloudflare` 0.2.0 Apache-2.0, `vercel` 0.0.7 MIT, `firecrawl` 3.47.0 MIT, `brave-search` (`@brave/brave-search-mcp-server` 2.2.0 MIT), `exa` 3.7.0 MIT, `tavily` 0.2.22 MIT, `notion` 2.7.0 MIT

**Remote hosted (no package, opt-in endpoints):** `context7`, `catalyst`, `linear` (`https://mcp.linear.app/mcp`), `jira` (`https://mcp.atlassian.com/v1/mcp`), `slack` (`https://mcp.slack.com/mcp`), `railway` (`https://mcp.railway.com/mcp`). Configure Authorization via `adapters.<id>.headers` (supports `${env:VAR}` expansion; editable as Headers JSON in the adapter editor).

**GPL adapters:** none ship by default and none are ever bundled. If you add a GPL community manifest yourself, `marina install-adapters` skips it unless you pass `--include-gpl` (fetches upstream only; still never bundled/copied into Marina's source, tarball, or Docker image).

#### Manage adapter packages

```bash
marina install-adapters --dry-run                 # preview what would be installed
marina install-adapters --only git,docker         # installs selected adapters only
marina install-adapters --skip notion             # skip selected adapters
marina install-adapters --force --json            # reinstall, machine-readable output
marina install-adapters --include-gpl             # also fetch a self-added GPL manifest (never bundled)
```

Other flags: `--best-effort`, `--quiet`. Installer scripts also accept `-ForceAdapters` / `--force-adapters` and `-IncludeGpl` / `--include-gpl`.

#### How adapters show up in Marina

- **Clean-room coverage:** all 53 advanced code-intelligence capabilities are implemented across the own adapters, plus the independent `marina` master adapter (53 `marina_*` tools) — no external backend required.
- **Config-defined local servers:** any `adapters.<id>` entry with `command` (+ optional `args`/`cwd`/`envVars`) works without a manifest (e.g. `opencode-code-tools` or custom local scripts), shown in the dashboard as `local-custom`.
- **Own-first dashboard:** built-in own adapters sort first, then local-custom, then external. **+ Add adapter** (grouped own/external dropdown) covers enabling installed manifests, installing packages with `marina install-adapters`, or adding a config-defined server; adapters are added/edited through a structured modal (redacted env values preserved on save) instead of raw JSON.
- **Backend panel:** shows `Backend: MCP (own)` with own replica counts and an **External MCPs** row of per-adapter on/off toggles — disable any external replica your own adapters already cover, per project. If a pill shows an **own replica** chip, that MCP is fully covered by a Marina own adapter: leaving the external off is OK (the own replica is used), and turning it on is also fine as a fallback.
- **Session popup:** `marina mcp --dashboard` or `MARINA_AUTO_DASHBOARD=1` (stdio sessions only) starts/reuses the dashboard and opens the popup when a client session opens; suppress with `MARINA_DASHBOARD_POPUP=0` or `dashboard.popup: false` (attempts log to `$MARINA_HOME/popup.log`).
- **Tool naming:** exposed tool names are flat `snake_case` (`adapter_tool`, no `__`, no hyphens, no duplicated prefixes); legacy `adapter__tool` names remain accepted aliases for calls, policy rules, and toggles.
- **MCP surface:** aggregated tools, resources (`marina://<adapter>/<encoded-uri>`), and prompts over stdio and Streamable HTTP (JSON or SSE, `mcp-session-id`). `/api/resources?scope=own|external|all&q=&adapter=&limit=&offset=` and `/api/prompts?scope=…` are own-first scoped; the dashboard hides external resources by default (optional *Show external*).
- **Dashboard panels:** *Current Configuration* (project, modes, contexts, language servers, global/project config, memory, shutdown); *Available tools* (enable/disable per tool, sanitized descriptions, own/external flags, Catalog audit at `/api/tools/audit`); *Tool Usage / Executions Queue / Last Execution* (audit-backed counts, live tracker when audit is off, queue state); *Advanced Stats* (token usage with the `CHAR_COUNT` estimator, charts).
- **Presets:** registered projects (add/remove/switch at runtime), per-tool enable/disable, modes, and 18 built-in client contexts (plus custom contexts from `$MARINA_HOME/contexts/`, metadata only). Context export generates/merges the client's real MCP config entry over stdio or HTTP.
- **Path & write safety:** file-scoped own adapters confine paths to allowed roots via realpath containment and refuse symlinked write targets, directories as files, and hardlinked files; exports are project-contained and atomic; state stores (memory/workflow/code-memory, bug-hunter reports) use atomic writes with link guards.
- **External adapters are opt-in:** launched from their own packages via manifests, never vendored, and disabled by default unless enabled in config. Own adapters cover codebase graph, web research, dependency/supply-chain audit, browser/CDP + DevTools, Figma tokens, SQLite/Redis, Kubernetes diagnostics, sequential thinking/plans, Stripe/Sentry/PostHog, and GitHub REST (replacing the deprecated upstream `@modelcontextprotocol/server-github`).

### Language server orchestration (LSP) on any machine

The own **`lsp`** adapter is enabled by default and works on a fresh machine — no code edits or hardcoded paths:

1. **Detect** — `marina lsp status` (or **Current Configuration → Language Servers → LSP Servers**) checks `PATH` plus `$MARINA_HOME/lsp-servers/…` (managed npm `.bin`, go `bin`, python `py/bin`+`Scripts`, ruby `gem/bin`, cargo `cargo/bin`, dotnet tools, composer `vendor/bin`, release launcher wrappers in `bin/`). Nothing is downloaded on status/startup.
2. **Sync** — **+ Add → Automatically Sync (LSP)** (or **Sync detected** / **Auto**) detects project languages, syncs hints, enables the `lsp` adapter, and reports matched servers (available/missing). With **Auto-install matching LSP server** checked (default), missing servers with automatic providers are installed into `$MARINA_HOME/lsp-servers` while adding/syncing.
3. **Install (opt-in)** — **LSP Servers → Install** per language (or **Install missing (auto)**), or:

   ```sh
   marina lsp install typescript python yaml json bash dockerfile
   marina lsp install --all
   marina lsp install typescript --dry-run --json
   ```

#### The catalog: 79 recipes, 55 auto-installable

**55/79 auto-install** into `$MARINA_HOME/lsp-servers` (no admin/global rights):

| Provider | Recipes |
|---|---|
| npm | 20 |
| cargo | 6 |
| pip | 4 |
| go | 3 |
| dotnet | 2 |
| rustup, gem | 1 each |
| composer | 1 (`phpactor`, managed `COMPOSER_HOME`) |
| Official release assets | 17 recipes from 15 binaries (JDTLS snapshot, clangd, lua-language-server, luau-lsp, terraform-ls, kotlin-language-server, clojure-lsp, zls, gleam, ada_language_server, tcl-lsp, jsonnet-language-server, nushell `nu`, Dart SDK, OmniSharp) |

- Release installs use Marina's own HTTPS downloader + ZIP reader (system `tar` for `.tar.gz`/`.tar.xz`) and create launcher wrappers in `bin/`; unsupported platforms or missing prerequisites produce clear errors.
- The remaining **24 manual system/SDK servers** keep structured OS-specific guides (winget/brew/apt/pip/composer/git/ghcup/opam/…).
- Every row has an **i** info button (**Server info & install**): installer metadata, managed-install or manual steps, Windows/macOS/Linux commands, notes, links, copy-instructions, detected-OS marking, and default `settings`/`initializationOptions`.
- Manual rows also get a direct OS-aware **Run** button (`manual Run i`, tooltip `Run on Windows: <command>`) that executes the first runnable curated command for your OS via `/api/lsp/run-command` in `$MARINA_HOME/lsp-install-work` (never the project dir) and shows the captured output. Auto rows show `Install/Reinstall i`; after a successful install the button becomes a disabled **Installed** state.

<details>
<summary><b>All 79 recipe languages</b></summary>

Core languages plus Markdown, SQL, Java, C#, F#, Ruby, PHP, Lua, Luau, Elixir, Clojure, Scala, Haskell, Elm, Vue, Svelte, Astro, TOML, LaTeX, Nix, Zig, OCaml, Erlang, Gleam, Crystal, Ada, Pascal, Groovy, Haxe, Lean, MATLAB, Fortran, R, Perl, QML, GDScript, Solidity, XML, GraphQL, Fish, Typst, VHDL, Assembly, D, Tcl, Vala, Jsonnet, PowerShell, reST, Jinja, CMake, Protobuf, Ansible, Angular, Docker Compose, CUDA, OpenCL, SystemVerilog, Nushell, Racket, Scheme, VB.NET, Wolfram, Go templates — and more; `marina lsp status` lists the exact per-server state on your machine.

</details>

- **Smoke checks:** `POST /api/lsp/smoke`, `marina lsp smoke [--live] [--json]`, or the **Smoke matrix / Smoke (live)** buttons — dry mapping by default, live initialize only with `--live`.

#### Query / refactor: the 69 `lsp_*` tools, grouped

- **Status & lifecycle:** `lsp_status`, `lsp_code_intelligence` (one-call aggregated query), `lsp_smoke`, `lsp_restart_server`, `lsp_stop_server`, `lsp_set_trace`, `lsp_send_configuration`
- **Diagnostics:** `lsp_diagnostics`, `lsp_workspace_diagnostics`, `lsp_diagnostics_all`, `lsp_diagnostics_summary`, `lsp_document_diagnostic`, `lsp_workspace_diagnostic`
- **Navigation:** `lsp_definition`, `lsp_definition_all`, `lsp_declaration`, `lsp_type_definition`, `lsp_references`, `lsp_references_all`, `lsp_implementation`, `lsp_hover`, `lsp_hover_all`, `lsp_document_symbols`, `lsp_workspace_symbols`, `lsp_find_symbol`, `lsp_document_link_resolve`, `lsp_document_links`, `lsp_document_highlights`, `lsp_selection_ranges`
- **Completion & actions:** `lsp_completion`, `lsp_completion_resolve`, `lsp_signature_help`, `lsp_code_actions`, `lsp_code_action_apply`, `lsp_code_action_resolve`, `lsp_code_lens`, `lsp_code_lens_resolve`
- **Formatting & tokens:** `lsp_format_document`, `lsp_format_preview`, `lsp_range_formatting_preview`, `lsp_on_type_formatting_preview`, `lsp_organize_imports`, `lsp_semantic_tokens`, `lsp_semantic_tokens_delta`, `lsp_semantic_tokens_range`, `lsp_document_colors`, `lsp_color_presentation`, `lsp_folding_ranges`, `lsp_linked_editing_ranges`, `lsp_inline_values`, `lsp_monikers`, `lsp_workspace_symbol_resolve`, `lsp_inlay_hint_resolve`
- **Hierarchy & hints:** `lsp_call_hierarchy`, `lsp_type_hierarchy`, `lsp_inlay_hints`
- **Guarded edits:** `lsp_rename`, `lsp_rename_preview`, `lsp_prepare_rename`, `lsp_fix_all`, `lsp_safe_delete`, `lsp_move_symbol`, `lsp_inline_symbol`, `lsp_rename_file`, `lsp_create_file`, `lsp_delete_file`, `lsp_workspace_edit_apply`, `lsp_will_save_edits`, `lsp_save_document`

How they behave:

- Servers start **lazily** on first query; sync is **incremental ranged `didChange`** when the server advertises `textDocumentSync.change=2` (full sync otherwise), plus `workspace/didChangeWatchedFiles` and a created-file `didOpen`+`didClose` discovery workaround.
- Symbols are cached; diagnostics group by symbol; workspace/document/cache symbol search is built in. Read-only queries never execute server commands.
- Default language-specific `settings`/`initializationOptions` exist for all 79 recipes (override under `adapters.lsp.servers.<id>`).
- The running-server pool is capped by `maxRunning` (LRU eviction) and idle sessions evict after `idleTimeoutMs` (default 10 min). Multiple roots are supported (`roots` config → `workspaceFolders`, cross-root scanning/resolution).
- **Edits are guarded:** rename/format/code-action/safe-delete/move/inline apply only with `apply:true` **and** `adapters.lsp.allowWrite=true` — atomic, root-contained, precomputed with rollback and a stale-document check, preview by default (`safe_delete` blocks external references unless `force:true`; `inline` supports simple single-line initializer/arrow declarations; server commands are never auto-executed).
- **Mode gating:** mutation tools are denied in planning/benchmark/one-shot/query-projects modes and confirmation-gated in interactive-family modes; lifecycle tools (`lsp_restart_server`, `lsp_stop_server`, `lsp_set_trace`, `lsp_send_configuration`) and `lsp_smoke` are likewise confirmation-gated interactively and denied read-only.
- **Related tools in other adapters:** duplicate/similar-code finders (`code_tools_find_duplicate_blocks`, `code_tools_find_similar_files`), structured git history (`git_own_*`: blame, ls-files, tags, stash, show/log/range variants), env-key listing without values (`dev_tools_list_env_keys`), index/table introspection (`db_query_indexes`, `db_query_table_sizes`, `sqlite_own_indexes`), token estimates (`context_stats_estimate_tokens`, `CHAR_COUNT`), confirm-gated runners (`dev_tools_run_tsc`, `dev_tools_run_node_test`, `dev_tools_run_package_script`), and wait utilities (`browser_own_wait_for`, `filesystem_wait_for_file`/`wait_for_change`).

#### Environment requirements (Security & env)

- Covers every configured adapter (API: enabled + disabled; table: enabled only), ordered **no env required → set → connected → not set**, with a `no env · set · connected · not set` count badge.
- **Connected** means: external adapters that are ready (unset vars footnoted as connected, *Set value* kept for credentials/overrides); own adapters only for unset *optional* vars. Own token-required and disabled adapters stay **not set**.
- Set rows show their source — `adapter settings`, `secret file`, or `process env` — and adapter `envVars` override secret-file/process values for that adapter.
- **Set / Update / Clear:** enter the value in a masked field (Show/Hide); Marina saves it to the adapter's `envVars`, restarts the adapter, and keeps it redacted in tables/exports/logs. *Update* prefills via `/api/env/get`, shown masked.
- Every variable has an info (**i**) tooltip + **Format** modal with expected format/example (e.g. PostgreSQL `postgresql://user:password@127.0.0.1:5432/database`, GitHub `ghp_…`, Flutter `C:\src\flutter`, Docker `tcp://127.0.0.1:2375`) mirrored in the Set/Update dialog's **Expected format** box.
- Prefer files? A secret file of plain `NAME=value` lines (default `~/.config/marina/.env`) works too — see the *How to set* callout.

(The npm package `marina-mcp` is not published yet — install from source via [Install](#install) above, then use the same `marina init|start|mcp|call|export` commands.)

### Ecosystem: catalog, adapter SDK & portable bundles

- **Catalog** — built-in manifests plus local community manifests under `$MARINA_HOME/catalog/manifests`, with trust tiers (`own`, `verified`, `community`, `local`), license/GPL policy checks, compatibility validation and installed-state hints:
  `marina catalog list|search|show|validate|add|remove` and `marina ecosystem`.
- **Opt-in remote catalog** — explicit HTTPS-only sync/cache with schema validation, optional Ed25519 envelope signatures (`requireRemoteSignature`/`--require-signature`), SHA-256 content pinning (`--sha256`), and multi-source priority aggregation (`catalog.sources`); remote manifests are never auto-loaded or auto-enabled until `marina catalog install-remote <id>` copies them into the local catalog; local manifests can then be compared/upgraded with `marina catalog outdated|upgrade` (newer or content-changed only, no silent downgrades).
- **Publisher signing / trusted keys** — Ed25519 manifest signatures (`marina ecosystem keygen|trust|keys|untrust`, `marina catalog sign|verify`); all Marina own adapters are signed with the Marina Team release key (built-in protected trust anchor, shown as `trusted (own)`), signed manifests verify as `unsigned`, `untrusted`, `trusted` or `invalid`, trusted signatures auto-promote local manifests to `verified`, and tampered signatures are rejected by local/remote catalog validation.
- **Spec Kit dashboard** — Runtime → Spec Kit shows `.specify/` workspace status (active feature, specs/plans/tasks progress, bugfixes/assessments, next steps) via `GET /api/spec-kit/status`, with confirm-gated actions (explicit `confirm: true` satisfies interactive-mode policy) for feature specs, bugfix dossiers and idea assessments (`POST /api/spec-kit/create`), per-feature advance actions (plan → tasks → analyze, `POST /api/spec-kit/advance`), an active-feature task board with status updates (`POST /api/spec-kit/task-update`), a read-only next-task packet (`POST /api/spec-kit/implement`), a confined artifact viewer for `.specify/` markdown files (`GET /api/spec-kit/file`), and bugfix/assessment dossier tables with View actions.
- **Skill & prompt resource packs** — portable `marina.pack/v1` packs (`marina pack build|validate|install|list|remove|sign`) with content hashes, optional Ed25519 signatures, isolated `$MARINA_HOME/packs/<id>/` installation, skills-adapter discovery and prompt-loader integration; opt-in remote pack catalogs (`marina pack sync|remote|install-remote`) support signed envelopes, SHA-256 pins and explicit install only; installed packs store their signed manifest for drift verification (`marina pack inspect`), export (`marina pack export`), and safe upgrades (`marina pack outdated|upgrade`, no silent downgrades).
- **Plugin SDK** — `src/pluginSdk.js` provides `defineTool`, `defineAdapter`, `validateAdapter`, `testAdapter`, `validateManifest` and `scaffoldAdapterProject`; `marina adapter validate <manifest>` and `marina adapter new <id> ...` validate or scaffold metadata-only community adapter packages.
- **Portable profile bundles** — secret-free `marina.bundle/v1` JSON with content hash, schema validation, `${PROJECT_DIR}` placeholders, dry-run import and optional Ed25519 publisher signatures:
  `marina bundle export <file> [--sign-key KEY]`, `marina bundle inspect <file>`, `marina bundle sign|verify <file> [--require-signature]`, `marina bundle import <file> [--apply] [--require-signature]`; legacy top-level `bundle` target configs are exported as `profile.catalog.bundle` and flattened back to `catalog.bundle` on import; the dashboard Ecosystem section can inspect pasted bundles and preview imports (dry-run).
- **Dashboard/API** — `GET /api/catalog`, `/api/catalog/:id`, `/api/catalog/validate`, `/api/ecosystem`, `/api/ecosystem/trusted-keys`, `/api/packs`, `/api/packs/:id`, `/api/packs/remote`; the **Runtime → Ecosystem & packs** dashboard section browses/filters the catalog, validates all manifests, lists installed packs with signature/items and verify-on-demand integrity reports, surfaces remote updates for local manifests and installed packs with confirmed per-item and batch **Upgrade all** actions (plus a packs update badge), browses the cached remote adapter/pack catalogs and installs remote entries with confirmation (cache-only reads; a confirmed **Sync remote** action refreshes the configured catalogs; installs fetch + re-validate), manages trusted publisher keys (paste a public-key PEM to trust, confirmed removal), removes installed packs and local catalog manifests with confirmation (built-ins are protected), and runs the **ecosystem doctor** (`GET /api/ecosystem/health`, `marina ecosystem doctor`) across config, catalog, packs, trust and remote sync state.
- **Full guide:** [docs/ECOSYSTEM.md](docs/ECOSYSTEM.md).

## Repository layout

| Path | What |
|---|---|
| `PERMISSIONS.md` | License/redistribution audit of every adapter (source of truth for what may ship) |
| `docs/COVERAGE.md` | Mapping of the originally audited MCP servers to Marina adapters + semantic retrieval/editing toolset |
| `adapters/` | Declarative manifests (launch, env, license, risk, distribution policy) — **no third-party source** |
| `docs/ARCHITECTURE.md` | Core design: host, router, policy, secrets, dashboard |
| `docs/ECOSYSTEM.md` | Ecosystem guide: catalog/trust tiers, Plugin SDK, adapter scaffold, portable bundles |
| `docs/ROADMAP.md` | Phased plan (Phase 0 → public launch) |
| `docs/ADS-POLICY.md` | Monetization: what ads are allowed, where, consent rules |
| `LICENSE` | MIT (project code) |

## Non-negotiable rules

1. **No vendoring of third-party MCP servers.** Adapters reference published packages (`npm` / `uv` registry) or remote URLs; installers fetch packages into `$MARINA_HOME/adapters` at install time, never into Marina's source tree or npm tarball.
2. **GPL components stay external, opt-in, process-boundary only.** No source reading for reimplementation of the same features; no linking; never bundled in Marina packages, installers by default, or Docker images. The default installer skips GPL adapters; fetching one requires an explicit user opt-in (`--include-gpl`) or separate install.
3. **Remote services (Catalyst/Zoho, Context7) are opt-in URLs** used under their own terms; never re-hosted or proxied by default.
4. **Own code is MIT.** External adapters keep their upstream licenses and attributions.
5. **Ads only on the hosted/landing/docs surfaces**, never in CLI output, MCP responses or tool results; consent-first (see `docs/ADS-POLICY.md`).

## Contributing

See `PERMISSIONS.md` before adding an adapter or any code, and [docs/ECOSYSTEM.md](docs/ECOSYSTEM.md) for the catalog, Plugin SDK, adapter scaffold and bundle workflows. New external adapter = one validated manifest (`marina adapter validate`) + a license line; add it locally with `marina catalog add` or submit it under `adapters/`. Own adapters live in `src/own/` and are registered in `src/own/index.js`. If a license is unverified, the adapter stays `distribution: "upstream-verify"` (`defaultEnabled: false`) until the audit is filled.
