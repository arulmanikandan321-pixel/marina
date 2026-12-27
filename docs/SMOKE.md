# External adapter smoke matrix (2026-12-23, local Windows)

Marina spawns user-installed upstream MCP servers as separate processes; nothing is bundled.
Smoke = MCP handshake (`initialize` + `tools/list`) using locally installed binaries / remote endpoints (or `adapters.<id>.command` / `.args` overrides).

| Adapter | Upstream | Result | Tools |
|---|---|---|---|
| `git` | `uvx mcp-server-git` (MIT) | **ready**, live `git_status` call OK | 12 |
| `git-own` | Marina own (MIT) | **ready** | 44 |
| `docker` | `mcp-server-docker` (MIT) | **ready** | 1 |
| `playwright` | `@playwright/mcp` (Apache-2.0) | **ready** | 25 |
| `filesystem-upstream` | `@modelcontextprotocol/server-filesystem` (MIT OR Apache-2.0 — verified upstream `src/filesystem/LICENSE`, 2026-12-23) | **ready**, opt-in (own `filesystem` is the default) | 14 |
| `github` | Marina own REST adapter (MIT; replaces deprecated `@modelcontextprotocol/server-github`) | **ready** (live `github_search_repositories` OK, 54k+ hits); keyless public reads, optional `GITHUB_PERSONAL_ACCESS_TOKEN`; 17 MCP resources (7 docs + 10 repo, auto-detected repo) | 59 |
| `context7` | remote `https://mcp.context7.com/mcp` (hosted terms) | **reachable**, initialize + tools/list without a key at smoke time (opt-in URL adapter) | 2 |
| `serena` | `serena-agent` 2.1.0 (**GPL-3.0-or-later**) | **ready** when user-installed (`serena start-mcp-server --project <dir>`): 30 tools default / 53 with `--context=opencode-full` — **never bundled** | 30/53 |
| `postgres` | `@ahmetkca/mcp-server-postgres` 1.2.0 (MIT) | not smoked against a real DB; dummy URL exits at startup because the server requires a live PostgreSQL connection | — |
| `catalyst` | remote `https://catalyst.zohomcp.in/mcp/message` (Zoho) | not smoked (needs Zoho OAuth/account) | — |
| Own adapters (34) | Marina MIT | ready locally via `npm test` (565 tools static incl. own `lsp` adapter: 69 LSP tools + 2 resources, 79-recipe catalog, 55 auto-installable (17 release + composer etc.) / 24 manual guides; live machine: 13/79 language servers available; own git/filesystem/docker/postgres/GitHub replicas, semantic, code-memory, web, deps-audit, browser-own CDP, sqlite-own, redis-own, workflow, figma-own, stripe-own, sentry-own, posthog-own, k8s-own, bug-hunter, skills, workspace, 53-tool `marina` master covering Serena-style capabilities independently; live delivery_app 42 adapters / 605 tools / 35 ready / 7 disabled (docker-own, local-custom `opencode-code-tools`, external git/docker/postgres/filesystem-upstream replicas, catalyst; 514 own tools exposed there because docker-own is disabled)) | 515 |

Reproduce: `node bin/marina.js doctor` and `marina status` with the adapter enabled in `marina.config.json` (or override `command`/`args` to a locally installed server).
