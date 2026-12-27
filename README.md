# Marina

**Marina** is a free, open-source **own-first MCP host / aggregator + dashboard**: one place to run, route, govern and inspect your MCP servers (Git, Docker, Postgres, Playwright, Context7, …) with a single MCP endpoint and a local web dashboard.

- **License:** MIT (this project's own code only)
- **Status:** v1.0.0 — core complete (own adapters, dashboard, MCP host; see `docs/ROADMAP.md`); published on GitHub: [arulmanikandan321-pixel/marina](https://github.com/arulmanikandan321-pixel/marina)
- **Free forever core:** the CLI, the host/router, the dashboard and our own adapters.
- **No third-party code is vendored here.** Third-party MCP servers are *launched as separate processes* using their published packages (see `PERMISSIONS.md`). **Serena (GPL-3.0-or-later) is never bundled or copied into Marina's source, tarball, or Docker image** — users install and launch it themselves if they want it.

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

Both installers then run `marina install-adapters --best-effort` to fetch the permissive external adapter packages into `$MARINA_HOME/adapters` (GPL Serena is never installed unless you pass `-IncludeGpl` / `--include-gpl`). Skip that step with `-SkipAdapters` / `--skip-adapters` (or set `MARINA_SKIP_ADAPTERS=1`) and run `marina install-adapters` later.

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
| `marina list-tools` | Print aggregated tool names |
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
| GPL (`serena`) | 1 | Never bundled | Your own user install only |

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

**GPL `serena`:** never bundled and skipped by default. Install it yourself (`uv tool install serena-agent`) or opt in with `marina install-adapters --include-gpl` (fetches upstream only; still never bundled/copied into Marina's source, tarball, or Docker image).

#### Manage adapter packages

```bash
marina install-adapters --dry-run                 # preview what would be installed
marina install-adapters --only git,docker         # installs selected adapters only
marina install-adapters --skip notion             # skip selected adapters
marina install-adapters --force --json            # reinstall, machine-readable output
marina install-adapters --include-gpl             # also fetch upstream Serena (never bundled)
```

Other flags: `--best-effort`, `--quiet`. Installer scripts also accept `-ForceAdapters` / `--force-adapters` and `-IncludeGpl` / `--include-gpl`.

#### How adapters show up in Marina

- **Serena-style coverage, clean-room:** all 53 Serena-style capabilities are implemented across the own adapters, plus the independent `marina` master adapter (53 `marina_*` tools) — no external Serena/JetBrains backend required.
- **Config-defined local servers:** any `adapters.<id>` entry with `command` (+ optional `args`/`cwd`/`envVars`) works without a manifest (e.g. `opencode-code-tools` or custom local scripts), shown in the dashboard as `local-custom`.
- **Own-first dashboard:** built-in own adapters sort first, then local-custom, then external. **+ Add adapter** (grouped own/external dropdown) covers enabling installed manifests, installing packages with `marina install-adapters`, or adding a config-defined server; adapters are added/edited through a structured modal (redacted env values preserved on save) instead of raw JSON.
- **Backend panel:** shows `Backend: MCP (own)` with own replica counts and an **External MCPs** row of per-adapter on/off toggles — disable any external replica your own adapters already cover, per project.
- **Session popup:** `marina mcp --dashboard` or `MARINA_AUTO_DASHBOARD=1` (stdio sessions only) starts/reuses the dashboard and opens the popup when a client session opens; suppress with `MARINA_DASHBOARD_POPUP=0` or `dashboard.popup: false` (attempts log to `$MARINA_HOME/popup.log`).
- **Tool naming:** exposed tool names are flat `snake_case` (`adapter_tool`, no `__`, no hyphens, no duplicated prefixes); legacy `adapter__tool` names remain accepted aliases for calls, policy rules, and toggles.
- **MCP surface:** aggregated tools, resources (`marina://<adapter>/<encoded-uri>`), and prompts over stdio and Streamable HTTP (JSON or SSE, `mcp-session-id`). `/api/resources?scope=own|external|all&q=&adapter=&limit=&offset=` and `/api/prompts?scope=…` are own-first scoped; the dashboard hides external resources by default (optional *Show external*).
- **Dashboard panels:** *Current Configuration* (project, modes, contexts, language servers, global/project config, memory, shutdown); *Available tools* (enable/disable per tool, sanitized descriptions, own/external flags, Catalog audit at `/api/tools/audit`); *Tool Usage / Executions Queue / Last Execution* (audit-backed counts, live tracker when audit is off, queue state); *Advanced Stats* (token usage with the `CHAR_COUNT` estimator, charts).
- **Presets:** registered projects (add/remove/switch at runtime), per-tool enable/disable, modes, and 18 built-in client contexts (plus custom contexts from `$MARINA_HOME/contexts/`, metadata only). Context export generates/merges the client's real MCP config entry over stdio or HTTP.
- **Path & write safety:** file-scoped own adapters confine paths to allowed roots via realpath containment and refuse symlinked write targets, directories as files, and hardlinked files; exports are project-contained and atomic; state stores (memory/workflow/code-memory, bug-hunter reports) use atomic writes with link guards.
- **External adapters are opt-in:** launched from their own packages via manifests, never vendored, and disabled by default unless enabled in config. Own adapters cover codebase graph, web research, dependency/supply-chain audit, browser/CDP + DevTools, Figma tokens, SQLite/Redis, Kubernetes diagnostics, sequential thinking/plans, Stripe/Sentry/PostHog, and GitHub REST (replacing the deprecated upstream `@modelcontextprotocol/server-github`).

### Language server orchestration (LSP) on any machine

The own **`lsp`** adapter is enabled by default and works on a fresh machine without editing code or hardcoded paths:

1. **Detect:** `marina lsp status` or **Current Configuration → Language Servers → LSP Servers** checks PATH plus `$MARINA_HOME/lsp-servers/...` (managed npm `.bin`, go `bin`, python `py/bin`+`Scripts`, ruby `gem/bin`, cargo `cargo/bin`, dotnet tools, composer `vendor/bin`, and release launcher wrappers in `bin/`) — nothing is downloaded on status/startup.
2. **Sync:** **+ Add → Automatically Sync (LSP)** (or **Sync detected** / enabling **Auto**) detects project languages, syncs the language hints, enables the `lsp` adapter, and reports matched LSP servers (available/missing). With **Auto-install matching LSP server** checked (default), missing servers with automatic providers are installed into `$MARINA_HOME/lsp-servers` while adding/syncing.
3. **Install (opt-in):** click **LSP Servers → Install** per language (or **Install missing (auto)**), or run:
   ```sh
   marina lsp install typescript python yaml json bash dockerfile
   marina lsp install --all
   marina lsp install typescript --dry-run --json
   ```
   The catalog has **79 server recipes** covering broad languages (core + Markdown, SQL, Java, C#, F#, Ruby, PHP, Lua, Luau, Elixir, Clojure, Scala, Haskell, Elm, Vue, Svelte, Astro, TOML, LaTeX, Nix, Zig, OCaml, Erlang, Gleam, Crystal, Ada, Pascal, Groovy, Haxe, Lean, MATLAB, Fortran, R, Perl, QML, GDScript, Solidity, XML, GraphQL, Fish, Typst, VHDL, Assembly, D, Tcl, Vala, Jsonnet, PowerShell, reST, Jinja, CMake, Protobuf, Ansible, Angular, Docker Compose, CUDA, OpenCL, SystemVerilog, Nushell, Racket, Scheme, VB.NET, Wolfram, Go templates). **55/79 are auto-installable** into `$MARINA_HOME/lsp-servers` (no admin/global): **npm** (20), **go** (3), **rustup** (1), **pip** (4), **gem** (1), **cargo** (6), **dotnet** (2), **composer** (1: phpactor with managed `COMPOSER_HOME`) and **official release assets** (17 release-asset recipes from 15 distinct release binaries: JDTLS snapshot, clangd (serves C/CUDA/OpenCL), lua-language-server, luau-lsp, terraform-ls, kotlin-language-server, clojure-lsp, zls, gleam, ada_language_server, tcl-lsp, jsonnet-language-server, nushell `nu`, Dart SDK, OmniSharp). Release installs use Marina own HTTPS downloader + own ZIP reader (system `tar` for .tar.gz/.tar.xz) and create launcher wrappers in `bin/`; unsupported platforms/missing prerequisites produce clear errors. The remaining **24 manual system/SDK servers** keep structured guides; **every one of the 79 rows** has an **i** info icon (**Server info & install** tooltip) opening installer metadata, automatic managed install details (or manual/system steps), Windows/macOS/Linux command rows, notes, links, Copy instructions and default settings/initializationOptions. **Manual rows (24) also have a direct OS-aware Run button in both LSP tables** (Action column: `manual Run i`, tooltip `Run on Windows: <command>`), executing the first runnable curated guide command for the detected OS via `/api/lsp/run-command` and showing the captured output in a result modal; auto rows show `Install/Reinstall i`. The tables (and status summary/modal banner) display the detected OS. Every recipe has at least one runnable command per OS; the info modal detects and marks the current OS, shows a **Run** button on every runnable command (enabled for the detected OS, disabled for other OSes), executes validated guide commands from Marina via `POST /api/lsp/run-command` in `$MARINA_HOME/lsp-install-work` (never project dir), and displays status/exit output. Automatic recipes run `marina lsp install <id>` in-process via the managed installer; manual recipes run their curated commands (winget/brew/apt/pip/composer/git/ghcup/opam/…). After a successful managed install the Run button becomes a disabled **Installed** button (tooltip `Already installed and available`), and already-available servers open with that state directly. Add modal has **Auto-install matching LSP server** checked by default; typed sync uses `/api/lsp/sync {autoInstall:true}`; per-language install uses `/api/lsp/install {language}`; smoke checks use `POST /api/lsp/smoke`, `marina lsp smoke [--live] [--json]`, and the LSP Servers page **Smoke matrix / Smoke (live)** buttons.
4. **Query / refactor:** OpenCode/agents call the **69** `lsp_*` tools (`lsp_status`, `lsp_diagnostics`, `lsp_workspace_diagnostics`, `lsp_document_diagnostic`, `lsp_workspace_diagnostic`, `lsp_set_trace`, `lsp_restart_server`, `lsp_stop_server`, `lsp_will_save_edits`, `lsp_send_configuration`, `lsp_definition`, `lsp_declaration`, `lsp_type_definition`, `lsp_references`, `lsp_implementation`, `lsp_hover`, `lsp_document_symbols`, `lsp_workspace_symbols`, `lsp_find_symbol`, `lsp_completion`, `lsp_signature_help`, `lsp_code_actions`, `lsp_prepare_rename`, `lsp_rename_preview`, `lsp_format_preview`, `lsp_range_formatting_preview`, `lsp_on_type_formatting_preview`, `lsp_rename`, `lsp_format_document`, `lsp_code_action_apply`, `lsp_safe_delete`, `lsp_move_symbol`, `lsp_inline_symbol`, `lsp_call_hierarchy`, `lsp_type_hierarchy`, `lsp_inlay_hints`, `lsp_code_lens`, `lsp_folding_ranges`, `lsp_document_links`, `lsp_semantic_tokens`, `lsp_semantic_tokens_range`, `lsp_document_highlights`, `lsp_selection_ranges`, `lsp_document_colors`, `lsp_color_presentation`, `lsp_linked_editing_ranges`, `lsp_inline_values`, `lsp_monikers`, `lsp_completion_resolve`, `lsp_code_action_resolve`, `lsp_code_lens_resolve`, `lsp_inlay_hint_resolve`, `lsp_workspace_symbol_resolve`, `lsp_smoke`). Servers start **lazily** on first query and sync files with **incremental ranged `didChange`** when the server advertises `textDocumentSync.change=2` (full sync otherwise), `workspace/didChangeWatchedFiles`, and a created-file `didOpen`+`didClose` discovery workaround; cache symbols; group diagnostics by symbol; search workspace + document + cache symbols; bounded workspace diagnostics, pull document/workspace diagnostics, range/on-type formatting previews, declaration/type definition, renameability preview, call/type hierarchy, inlay hints, code lenses, folding ranges, document links, semantic tokens (full + range), document highlights, selection ranges, document colors, color presentations, linked editing ranges, inline values, monikers and LSP resolve enrichment are read-only (server commands are never executed); expose default language-specific `settings` and `initializationOptions` for all 79 recipes (overridable under `adapters.lsp.servers.<id>`); cap the running server pool with `maxRunning` LRU eviction and evict idle sessions after `idleTimeoutMs` (default 10 min); support multiple project roots (`roots` config -> `workspaceFolders`, cross-root scanning/resolution). Rename/format/code-action/safe-delete/move/inline edits apply only with `apply:true` **and** `adapters.lsp.allowWrite=true` (atomic, root-contained, precomputed with rollback and stale-document check, preview by default; safe_delete blocks external references unless `force:true`; move accepts existing or new target files; inline supports simple single-line initializer/arrow declarations; server commands are never auto-executed). Mutation tools are denied in planning/benchmark/one-shot/query-projects and confirmation-gated in interactive-family modes (editing allows them without confirmation); LSP edit tools ask for confirmation, and LSP lifecycle/configuration tools (`lsp_restart_server`, `lsp_stop_server`, `lsp_set_trace`, `lsp_send_configuration`) are confirmation-gated in interactive-family modes and denied in read-only modes (`lsp_smoke` is also denied in read-only modes). Other coding tools: `code_tools_find_duplicate_blocks` (duplicated normalized line windows), `code_tools_find_similar_files` (whole-file Jaccard similarity), `git_own_show_commit` (structured commit metadata + files), `dev_tools_list_env_keys` (env var names only — values never returned), `db_query_indexes` (largest indexes), `file_tools_compare_files` (LCS line diff), `memory_stats`, `context_stats_estimate_tokens` (CHAR_COUNT token estimates), `git_own_tag_info`, `dev_tools_run_tsc` (confirm-gated typecheck), `sqlite_own_indexes`, `web_rss_feed`, `semantic_impact_analysis`, `browser_own_wait_for`, `filesystem_wait_for_file`, `git_own_branch_contains`, `dev_tools_find_test_file`, `deps_audit_lockfile`, `redis_own_memory_usage`, `browser_own_set_viewport`, `flutter_devices`, `filesystem_wait_for_change`, `git_own_rev_count`, `dev_tools_list_lockfiles`, `db_query_list_tables`, `flutter_dart_format_check`, `web_extract_links`, `figma_own_comments`, `lsp_send_configuration`, `workflow_plan_progress`, `git_own_status_files` (structured staged/unstaged/untracked), `dev_tools_list_workspace_packages`, `db_query_table_sizes` (largest tables by relation size), `dev_tools_run_node_test` (targeted `node --test` on validated files, confirm-gated), `git_own_blame` (file/line blame), `git_own_ls_files` (tracked files), `git_own_tags`, `git_own_stash_list`, `git_own_merge_base`, `git_own_diff_refs` (read-only ref diff/stat), `git_own_remotes`, `git_own_worktrees`, `git_own_show_file` (file at ref/line range), `git_own_branch_info` (upstream ahead/behind), `git_own_diff_name_status`, `git_own_file_history`, `git_own_search_commits` (pickaxe/regex), `git_own_describe`, `git_own_reflog`, `git_own_commit_files`, `git_own_branch_list`, `git_own_stash_show`, `git_own_ls_tree`, `git_own_log_range`, `dev_tools_list_test_files`, `dev_tools_runtime_versions`, `dev_tools_package_info`, `db_query_explain_query` (EXPLAIN plan without executing), `dev_tools_list_package_scripts` + `dev_tools_run_package_script` (validated package.json scripts, confirm-gated).

**Environment requirements** in **Security & env** cover every configured adapter (API: enabled and disabled; table: enabled only), ordered **no env required first, then set, then connected, then not set** (with a `no env · set · connected · not set` count badge). Ready external adapters show **connected** for unset variables (adapter is ready) while keeping **Set value** for credentials/overrides; ready own adapters show connected only for unset optional variables, and own token-required adapters and disabled adapters stay **not set**, and set rows show their source (`adapter settings`, `secret file`, or `process env`), and show an **info icon (i)** per variable (hover tooltip + click **Format** modal) with format/example guidance and an **Expected format** box in the Set/Update modal (e.g. PostgreSQL `postgresql://user:password@127.0.0.1:5432/database`, GitHub `ghp_...`, Flutter `C:\src\flutter`, Docker `tcp://127.0.0.1:2375`) plus an **Action** column: click **Set value** on any `not set` variable (or **Update / Clear** when set), enter it in a masked field with Show/Hide, and Marina saves it to that adapter's `envVars`, restarts the adapter and keeps the value redacted in tables/exports/logs (the Update dialog fetches it via `/api/env/get` to prefill, shown masked). **Update** loads the existing value masked into the editor (Show reveals) with a source note (adapter settings / secret file / process env); adapter `envVars` override global secrets/process env for that adapter. A **How to set** callout also explains using `NAME=value` lines in a secret file.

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
2. **GPL components (e.g. Serena) stay external, opt-in, process-boundary only.** No source reading for reimplementation of the same features; no linking; never bundled in Marina packages, installers by default, or Docker images. The default installer skips GPL adapters; fetching one requires an explicit user opt-in (`--include-gpl`) or separate install.
3. **Remote services (Catalyst/Zoho, Context7) are opt-in URLs** used under their own terms; never re-hosted or proxied by default.
4. **Own code is MIT.** External adapters keep their upstream licenses and attributions.
5. **Ads only on the hosted/landing/docs surfaces**, never in CLI output, MCP responses or tool results; consent-first (see `docs/ADS-POLICY.md`).

## Contributing

See `PERMISSIONS.md` before adding an adapter or any code, and [docs/ECOSYSTEM.md](docs/ECOSYSTEM.md) for the catalog, Plugin SDK, adapter scaffold and bundle workflows. New external adapter = one validated manifest (`marina adapter validate`) + a license line; add it locally with `marina catalog add` or submit it under `adapters/`. Own adapters live in `src/own/` and are registered in `src/own/index.js`. If a license is unverified, the adapter stays `distribution: "upstream-verify"` (`defaultEnabled: false`) until the audit is filled.
