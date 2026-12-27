# Marina — Permission & Redistribution Audit

**Rule:** Marina (MIT) owns only its own code: host/router, dashboard, policy, audit, and its own adapters. Third-party MCP servers are **never copied or vendored**; they are launched from their published packages or remote endpoints. This file is the gate for every adapter that ships in the default distribution.

**Status legend**
- `OWN` — written for Marina (MIT) → may ship in the repo/product.
- `UPSTREAM-MIT` / `UPSTREAM-APACHE` / `UPSTREAM-BSD` — permissive third-party → adapter may launch it; attribution retained; not copied into Marina's source.
- `UPSTREAM-VERIFY` — declared license is unclear/needs repository check → disabled by default, external-only until verified.
- `UPSTREAM-GPL` — copyleft → **excluded from bundling**, process-level MCP only, user-installed separately.
- `HOSTED-TERMS` — remote hosted service (proprietary/ToS) → opt-in URL adapter only.

## Audit (2026-12-23, from local installs)

| # | Adapter id | Origin (as configured locally) | Version | License found | Class | Marina handling |
|---|---|---|---|---|---|---|
| 1 | `serena` | `serena.exe` → package `serena-agent`, repo `oraios/serena` | 2.1.0 | **GPL-3.0-or-later** (METADATA `License-Expression`) | `UPSTREAM-GPL` | **Never bundle, never copy.** Optional adapter: user installs Serena themselves; Marina only spawns/communicates over MCP stdio. No reading Serena source for clean-room reimplementation. Remove "Serena" from any Marina product/feature names. |
| 2 | `postgres` | local wrapper `scripts/mcp-postgres-wrapper.js` → `@ahmetkca/mcp-server-postgres` | 1.2.0 | MIT (wrapper: OWN) | `OWN` + `UPSTREAM-MIT` | Own replica adapter (`db-query`, 18 tools) covers the postgres tool surface clean-room; the external `postgres` adapter launches the upstream package (pass URL via env/arg quoting). |
| 3 | `docker` | `mcp-server-docker` (npm), `adamdude828/mcp-server-docker` | 1.0.0 | MIT | `UPSTREAM-MIT` | External adapter (launch via `npx mcp-server-docker`). |
| 4 | `git` | `mcp-server-git` (PyPI), `modelcontextprotocol/servers` | 2026.7.10 | MIT | `UPSTREAM-MIT` | External adapter. |
| 5 | `filesystem-upstream` | `@modelcontextprotocol/server-filesystem` (npm) | 2026.8.31 | **MIT OR Apache-2.0** (project relicensing transition; verified from upstream `src/filesystem/LICENSE`) | `UPSTREAM-MIT` | External adapter, opt-in; own `filesystem` remains the default. |
| 6 | `github` | Marina own (`src/own/github.js`), replaces deprecated `@modelcontextprotocol/server-github` 2025.4.8 | own | MIT | `OWN` | Own adapter (59 tools + 7 docs resources + 10 live resources per detected repo); the deprecated upstream package is no longer referenced. |
| 7 | `playwright` | `@playwright/mcp` (npm), `microsoft/playwright-mcp` | 0.0.83 | Apache-2.0 | `UPSTREAM-APACHE` | External adapter; keep NOTICE if a bundled example config ships. |
| 8 | `context7` | remote `https://mcp.context7.com/mcp` (Upstash Context7) | hosted | Service terms, not a code license | `HOSTED-TERMS` | URL adapter, opt-in, user's own account/terms. Never mirror/scrape. |
| 9 | `code-tools` | local `scripts/mcp-code-tools/server.js` | OWN | `OWN` | `OWN` | Own adapter (`code-tools`, 39 tools): generic clean-room rewrite shipped (no project paths, no "replacement for Serena" wording/branding), MIT header. |
| 10 | `mcp-http` | local `scripts/mcp-http/server.js` | OWN | `OWN` | `OWN` | Own adapter (`http-client`), generic. |
| 11 | `db-query` | local `~/.opencode/mcp/db-query.js` | OWN | `OWN` | `OWN` | Own adapter (`db-query`, 18 tools): genericized (no hard-coded delivery_app paths/exe paths); wraps user Prisma/psql. |
| 12 | `dev-tools` | local `~/.opencode/mcp/dev-tools.js` | OWN | `OWN` | `OWN` | Own adapter (`dev-tools`, 21 tools): genericized and shipped (health, ports, node_check, npm ls/outdated/audit, package scripts, targeted tests, tsc, semgrep); see also the own `dev-tools` row below. |
| 13 | `powershell-ex` | local `~/.opencode/mcp/powershell-ex.js` | OWN | `OWN` | `OWN` | Own adapter (`powershell`, 7 tools): generic exe discovery; Windows-first. |
| 14 | `serena-extra-tools` | local `~/.opencode/mcp/serena-extra-tools.js` | OWN | `OWN` | `OWN` | Own adapter (`file-tools`, 11 tools) — renamed (no "Serena" in the name), genericized paths. |
| 15 | `context-compress` | local `~/.opencode/mcp/context-compress.js` | OWN | `OWN` | `OWN` | Own adapter (`context-stats`, 5 tools): genericized and shipped. |
| 16 | `flutter-tools` | local `~/.opencode/mcp/flutter-tools.js` | OWN | `OWN` | `OWN` | Own adapter (`flutter`, 10 tools), configurable tool paths (C:\src\flutter etc. → config/env). |
| 17 | `catalyst` | remote `https://catalyst.zohomcp.in/mcp/message` (Zoho Catalyst) | hosted | Proprietary service terms | `HOSTED-TERMS` | **Do not bundle or proxy by default**; optional user-configured URL under Zoho's terms. |
| 18 | `memory` | Marina own (`src/own/memory.js`) | own | MIT | `OWN` | Persistent notes in `$MARINA_HOME/memory.json`; exposes tools, resources (`memory://<id>`) and the `recall` prompt. |
| 19 | `dev-tools` | Marina own (`src/own/devtools.js`) | own | MIT | `OWN` | Generic developer checks (health endpoint, TCP ports, `node --check`, `git status`, `npm test`, `npm audit`, `semgrep`); configurable, no hardcoded project paths. |
| 20 | `semantic` | Marina own (`src/own/semantic.js`) | own | MIT | `OWN` | Local TF-IDF/BM25 semantic index/retrieval, context bundles, fuzzy symbol search, related files, guarded symbol edits (`dryRun` default true; writes require `adapters.semantic.allowWrite=true`). No external services or copied third-party code. |
| 21 | `bug-hunter` | Marina own (`src/own/bugHunter.js`) | own | MIT | `OWN` | Clean-room adversarial bug/security scanner (scan/recon/verify/diff_scan/report): masked secret detection, injection/XSS/crypto/logic/error-handling rules, false-positive hints, git diff scope, optional saved reports. No third-party Bug Hunter code copied; read-only on project files. |
| 22 | `skills` | Marina own (`src/own/skills.js`) | own | MIT | `OWN` | Discovers and deduplicates SKILL.md folders from project/OpenCode/Claude/Agents/Gemini/Antigravity/Marina roots; exposes list/search/get/context/stats tools + one MCP resource per unique skill. Skill files are read at runtime from user locations and from the bundled library under `resources/skills/` (community skill content, each skill under its own license — see NOTICE.md "Bundled skill content"); Marina's own adapter code remains MIT. |
| 23 | `docker-own` | Marina own (`src/own/dockerOwn.js`) | own | MIT | `OWN` | Clean-room own replica of external docker `run_command`: docker compose exec / docker exec fallback, service validation plus allowedContainers/ALLOWED_CONTAINERS allowlist (empty allowlist rejects unless a service is configured), configurable docker path. |
| 24 | `workspace` | Marina own (`src/own/workspace.js`) | own | MIT | `OWN` | Own project/meta tools: activate_project, list_queryable_projects, query_project, remove_project, get_current_config, open_dashboard, initial_instructions, onboarding, static diagnostics for file/symbol, marina_info, marina_eval. Clean-room; activates projects in-process. |
| 25 | `code-review` | Marina own (`src/own/codeReview.js`) | own | MIT | `OWN` | Clean-room graph-based code review: import/symbol graph with detect_changes, affected_flows, test_gaps, architecture_map (communities/cycles/Mermaid), risk-scored review_changes/pre_merge_check and debug_context; five workflow prompts (`code_review_*`). Read-only. No third-party code copied; replaces the former external code-review-graph adapter (removed). |
| — | local-custom adapters | Config-defined `adapters.<id>.command`/`args`/`cwd`/`envVars` | user config | User-supplied | `OWN-CONFIG` | No manifest needed; used for local MCP scripts in a project config (e.g. `opencode-code-tools` launching the project's existing script). Not shipped in Marina source. |
| 26 | `runtime.js` | local `~/.opencode/mcp/runtime.js` | OWN | `OWN` | `OWN` | Reference for Marina's own MCP server SDK; rewrite for Marina. |

## Adapter coverage appendix — every manifest (57 total)

Every manifest in `adapters/` is covered by a numbered audit row above or by this appendix. Origin rows above use pre-rename ids (`mcp-http` → `http-client`, `powershell-ex` → `powershell`, `serena-extra-tools` → `file-tools`, `context-compress` → `context-stats`, `flutter-tools` → `flutter`). New adapter = manifest + a row here or above (`CONTRIBUTING.md`).

- **Own adapters covered here** (`OWN`, MIT, built-in; no install, no third-party code): `browser-own`, `code-memory`, `deps-audit`, `figma-own`, `filesystem`, `git-own`, `k8s-own`, `lsp`, `marina`, `posthog-own`, `redis-own`, `sentry-own`, `sqlite-own`, `stripe-own`, `web`, `workflow`.
- **External/remote adapters covered here** (launch-only from pinned packages/endpoints; license per manifest `source.license` and `NOTICE.md`; opt-in unless enabled in config): `aws`, `brave-search`, `chrome-devtools`, `cloudflare`, `exa`, `firecrawl`, `gitlab`, `jira`, `linear`, `mongodb`, `next-devtools`, `notion`, `railway`, `slack`, `supabase`, `tavily`, `vercel`.

## What Marina may distribute in its own repo/package/Docker image

- Marina core, dashboard UI, docs: **MIT**.
- Manifests in `adapters/` describing external servers: metadata only (id, package, command, env schema, license, risk) - no source.
- At install time, `marina install-adapters` may fetch **permissive** external packages (`upstream-mit` / `upstream-apache` / `upstream-bsd`) from npm/PyPI into the user's `$MARINA_HOME/adapters` (outside the source tree/tarball) and launches them as separate processes. GPL adapters are skipped by default; an explicit user opt-in (`--include-gpl`) may fetch the upstream package into the same user-local area, still never copied/bundled into Marina source, tarball, or Docker image. The Dockerfile image contains Marina's own code plus the bundled skills library (`resources/`, per-skill licenses — see NOTICE.md), but still no third-party MCP server code; run `marina install-adapters` inside a container/volume if desired.
- **Not included:** any `UPSTREAM-GPL` source or binary (Serena) in Marina's source/package/image, any `HOSTED-TERMS` endpoint as a default, any `UPSTREAM-VERIFY` server, any project-proprietary script/path from delivery_app.

## Clean-room rules for overlapping features

1. Do not read or copy third-party source (especially GPL) to implement "equivalent" tools.
2. Implement from public protocol specs (MCP spec, LSP spec, Git CLI docs, Docker API docs).
3. If a contributor has read GPL source for an overlapping feature, they must not contribute that feature.
4. Feature names must be generic (`find_symbol`, `edit_symbol`), not copied registry names/strings from Serena.
5. Keep this file updated in the same PR that adds an adapter; unverified license = `disabled` by default.

## Verification checklist (Phase 0 → launch)

- [x] Pin exact upstream versions + license per external adapter (see manifest `source.version`/`source.license` + rows/appendix below; own adapters carry no upstream version).
- [x] Verify `filesystem` upstream license: **MIT OR Apache-2.0** (project relicensing transition; upstream `src/filesystem/LICENSE`, verified 2026-12-23). Adapter stays opt-in; own `filesystem` remains default.
- [x] Check `marina` / `marina-mcp` name availability: npm `marina-mcp` free (404); GitHub user `marina` taken → use a scoped repo name (e.g. `marina-mcp/marina`)
- [x] Add `NOTICE`/attribution section for third-party names/licenses (Apache-2.0 Playwright, MIT/Apache-2.0 MCP servers, etc.) in docs only (`NOTICE.md`), not code.
- [x] Remote services (`context7`, `catalyst`) documented: opt-in URL adapters only, used under each provider's terms; never re-hosted, mirrored, scraped or pre-enabled; dashboard does not embed them.
