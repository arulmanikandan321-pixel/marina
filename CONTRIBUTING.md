# Contributing to Marina

## Ground rules (license-clean by construction)

1. **Own code:** MIT (see `LICENSE`).
2. **Never vendor third-party MCP servers or GPL code.** Adapters only *launch* upstream packages (`npx`, `uvx`, remote URL) via manifests in `adapters/`.
3. **Serena / GPL-3.0-or-later is excluded from bundling.** Do not copy its code, do not read it for clean-room re-implementations, do not name features after it.
4. **Remote hosted services** (Context7, Zoho Catalyst) are opt-in URL adapters only — don't re-host, mirror or scrape.
5. **New adapter = manifest + PERMISSIONS.md row** (id, package, pinned version, license, distribution class, risk, env names). If the license isn't verified, set `distribution: "upstream-verify"` and `defaultEnabled: false`.
6. **Own adapters** must be generic: no hard-coded user paths (e.g. `C:\Users\...`), no project-specific scripts, path-traversal guards, bounded outputs, timeouts, no secrets in logs.
7. **Untrusted input:** validate tool args, clamp sizes/timeouts, redact secrets in audit/errors.
8. **Tests:** `npm test` must pass; add tests for new behavior (`test/*.test.js`, `node:test`). Do not hang the test runner (fixtures must live outside `test/` or not stay alive; Node runs every file under `test/`).

## Hotspot files (change with extra care + run the full suite)

- `src/dashboardPage.js` — the whole dashboard UI is one CSP-safe template literal: **no literal backticks or `${}` in page code**, inline handlers are attached by id at the end of the script. Prefer small, targeted edits; verify in a real browser after changes.
- `src/lsp.js` and `src/own/extra.js` — large single modules (LSP orchestration / compatibility extras such as code-tools and db-query). Keep new behaviour in the smaller adapter files (`src/own/*.js`, `src/contextExport.js`) when possible.

## Workflow

- `node bin/marina.js doctor` for local prerequisites.
- Run `npm test` before opening a PR.
- Update `PERMISSIONS.md` whenever an adapter's origin/license changes.
- Ads/analytics: never in CLI/MCP output or the local dashboard (`docs/ADS-POLICY.md`).

## Commit style

Conventional commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`), small scoped changes.
