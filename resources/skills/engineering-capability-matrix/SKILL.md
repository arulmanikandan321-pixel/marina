# Engineering Capability Matrix

## When to use
Use this skill whenever a task spans one of the 13 capability domains below, when you
need to decide WHICH tools/skills/memories apply to a task, or when you want to confirm
the verification gates for a particular class of work. It is the capability index for
this Delivery App repo — it maps every engineering discipline to concrete toolchains,
project skills, Serena memories, and pass/fail gates.

The full persistent copy lives in Serena memory `delivery-app/engineering-capability-matrix`
(mem:`delivery-app/engineering-capability-matrix`). This SKILL.md is the loadable version
of the same matrix.

## The 13 Capability Domains

### 1. Complex algorithmic logic & multi-file bug triage
- Trace data + control flow across many files to root cause, not symptoms.
- Money-movement, order state machines, inventory reserve/release, penny-split GST are the hot spots.
- **Tools:** `serena_find_referencing_symbols`, `serena_find_declaration`, `serena_get_symbols_overview`,
  `code-review-graph` `get_affected_flows_tool`/`get_flow_tool`, `.agents/skills/bug-hunter` (Recon→Hunter→Skeptic→Referee).
- **Skills:** `.opencode/skills/backend-audit-fix-round`, `.opencode/skills/avoid-loops`,
  `~/.opencode/skills/delivery-backend-core`, `~/.opencode/skills/delivery-flow-validator`.
- **Memories:** `mem:delivery-app/payment-wallet-architecture`, `mem:delivery-app/finance-math-audit-round`,
  `mem:delivery-app/cross-layer-audit-three-modules`, `mem:delivery-app/infra-resilience-verification-2026-08-20`.
- **Gate:** content-assertion tests in `tests/unit/admin-auth.test.js` + `node --check` on every touched file.

### 2. Deep software engineering, complex system refactoring
- Restructure safely while preserving API contracts, DB relationships, UI behavior.
- **Tools:** `serena_rename_symbol`, `serena_safe_delete_symbol`, `serena_replace_symbol_body`,
  `serena_replace_in_files` (dry_run first), `code-review-graph_refactor_tool` (rename preview + apply).
- **Memories:** `mem:delivery-app/frozen-zones-and-constraints`, `mem:delivery-app/web-admin-csp-system`,
  `mem:delivery-app/database-migrations-baseline`.
- **Gate:** full backend suite (`npx mocha`), `flutter analyze` 0 issues, `flutter test`, targeted E2E.

### 3. Autonomous coding loops, terminal execution, deep codebase queries
- Run multi-step tool chains without asking per-step; iterate fix→test→fix until green.
- **Tools:** bash (pwsh), `rg`, `glob`, `grep`, `code-review-graph` `query_graph_tool`/`semantic_search_nodes_tool`,
  `task` (parallel subagents).
- **Skills:** `.opencode/skills/backend-restart-await` (ONE command = start server + test + kill),
  `.opencode/skills/avoid-loops`.
- **PowerShell gotchas:** `head` is NOT a command → `Select-Object -First N`; never `cd` inside a command (use `workdir`).

### 4. Agentic workflows, tool-use, rapid multi-step execution
- Plan with todos, dispatch parallel agents for independent slices, verify each step, batch parallel calls.
- **Tools:** `todowrite`, `task` (explore/general), `.opencode/skills/dispatching-parallel-agents`.
- **Skills:** `.opencode/skills/writing-plans`, `~/.opencode/skills/delivery-enterprise-audit` (10-agent audit).
- **Gate:** one `in_progress` at a time; mark completed only after the work is actually verified.

### 5. UI/UX design, visual programming, graphics
- Clean, accessible, responsive admin/console/Flutter UI. Card-based layouts, color-coded badges,
  empty/error/loading states everywhere.
- **Skills:** `~/.opencode/skills/web-ui-ux`, `~/.opencode/skills/icon-generator`,
  `~/.opencode/skills/delivery-admin-panel`, `~/.opencode/skills/delivery-flutter-frontend`.
- **Memories:** `mem:delivery-app/web-admin-csp-system`, `mem:delivery-app/flutter-frontend-quickref`.
- **Gate:** no console errors (Playwright), no `[object Object]` renders, all API values `escapeHtml()`-wrapped.

### 6. Frontend web apps, React/Vue components, CSS, SVG layouts
- Web admin is a SINGLE-FILE vanilla JS SPA (admin.js ~32,000 lines) with a custom CSP-inline
  delegation engine — NOT React. Flutter (Dart) is the mobile frontend.
- **Tools:** Playwright browser MCP for live UI verification; `edit` on admin.js/api.js; `rg` for render functions.
- **Skills:** `~/.opencode/skills/delivery-admin-panel`, `.opencode/skills/delivery-consoles`,
  `~/.opencode/skills/delivery-flutter-frontend`.
- **CSP rule:** buttons must be CSP-safe — `data-onclick` + export via `_export` array or `window.*`;
  IDs in onclick `escJs()`-escaped; innerHTML values `escapeHtml()`-escaped.
- **Gate:** `node --check admin.js` + Playwright smoke (0 console errors) for every admin UI change.

### 7. Enterprise backend safety & predictable API wiring
- Every endpoint authenticated + RBAC-gated + rate-limited + idempotent + input-validated.
- Wallet writes MUST be wrapped in `runWithContext({executionDomain:'finance_schema', emergencyOverride:true})`.
- Admin mutating routes need `requireMinHierarchy(50)`.
- **Skills:** `~/.opencode/skills/delivery-api-mastery`, `~/.opencode/skills/delivery-backend-core`,
  `.opencode/skills/security-and-hardening`, `~/.opencode/skills/delivery-payment-finance`.
- **Memories:** `mem:delivery-app/payment-wallet-architecture`, `mem:delivery-app/frozen-zones-and-constraints`.
- **Gate:** content-assertion tests (RBAC/limiter/wrap present), `node --check`, full backend suite.
- **Session-proven wiring rules (2026-08-23):**
  1. **CSRF double-submit** — EVERY web-admin state-changing request must echo the non-httpOnly
     `wa_csrf` cookie back as `X-CSRF-Token` (api.js does this from `document.cookie`; PowerShell
     smoke tests MUST extract the cookie from the WebRequestSession and send the header, else PUT
     fails 403 "CSRF token missing" even with valid auth cookies).
  2. **Backward-compatible list endpoints** — optional `page`/`limit` returns
     `{ data, total, page, totalPages }` ONLY when requested; plain full array otherwise.
     Dropdown/picker consumers depend on the array shape (`/categories`, `/product-families`,
     `/species-profiles` pattern).
  3. **Money movement = audit + limit + wrap** — `recordAudit` + `maybeNotifyLimiter` +
     `runWithContext({executionDomain:'finance_schema', emergencyOverride:true})`.
  4. **Config-derived totals stay consistent** — split inputs (CGST+SGST) recompute and persist
     the legacy total; GET derives splits from totals when empty (floor/ceil paise).
- Never guess schema/model names — verify against `schema.prisma` (146+ models) and the live DB.
- Use `postgres_query` (read-only) for data questions. Prisma model refs must exist or map to
  `FinancialPolicy` KV-store substitutes.
- **Tools:** `postgres_query`, `postgres_list-schemas`, `read schema.prisma`, `node --check`.
- **Skills:** `.claude/skills/prisma-database-setup`, `.opencode/skills/backend-audit-fix-round`.
- **Memories:** `mem:delivery-app/database-migrations-baseline`, `mem:delivery-app/postgres-mcp-fix`.
- **Gate:** every Prisma call validated against the schema; E2E/unit confirm behavior; no invented endpoints.
- **Session-proven anti-hallucination traps (2026-08-23):**
  1. **Syntax-clean ≠ runtime-green** — `node --check` passes on undefined identifiers; a dropped
     `var data = await Api.pimGstConfig();` shipped as runtime `Error: data is not defined`. After
     editing render functions, prove the render (Playwright), don't trust the syntax gate alone.
  2. **Verify-before-edit** — read the exact lines an audit/report cites before patching; claims
     are sometimes stale or partially applied.
  3. **proxyquire stub keys must match the module's REAL `require()` strings** — mismatched keys
     silently yield `undefined` deps, not an error.
  4. **zod v4 renamed `error.errors` → `error.issues`** — `.errors.map()` crashes → 500 instead
     of clean 400.
  5. **Prisma `where.key.startsWith` is a STRING property, not callable** — stubs must compare
     `===`; calling it throws inside try/catch and silently empties result sets.
  6. **Never guess model/field names** — `AuditLog.occurredAt`, `DeliveryProfile.driverState`,
     cuid-string vs Int PKs; check `schema.prisma` first, every time.

### 9. Large codebase navigation & history retention
- ~32k-line admin.js + ~1500-line PIM routes + Flutter lib/ repo. Use graph tools + memories
  to retain cross-session context instead of re-reading everything.
- **Tools:** `code-review-graph` `get_minimal_context_tool`, `list_flows_tool`, `get_architecture_overview_tool`,
  `serena` symbols, `rg`.
- **Memories:** `mem:serena/tool-and-memory-catalog`, `mem:delivery-app/next-session-continuation`,
  `mem:delivery-app/anchored-summary-phase-20`.
- **Skills:** `~/.opencode/skills/delivery-app-toolkit`, `~/.opencode/skills/repo-investigator`.

### 10. Analyzing legacy repositories & pasting massive documentation blocks
- Read large files in chunks (2000-line read budget, offset/limit), audit legacy/entangled code
  without breaking it, handle huge doc pastes without truncation errors.
- **Tools:** `read` (offset/limit), `serena_read_file` (0-based, chunked), `rg` targeted search,
  `code-review-graph` `detect_changes_tool`.
- **Skills:** `~/.opencode/skills/delivery-app-reviewer`, `~/.opencode/skills/delivery-enterprise-audit`,
  `.opencode/skills/coverage-fix-all`.
- **Memories:** `mem:delivery-app/report-verification-workflow`.
- **Gate:** every claim in a pasted report verified against code; report inaccuracies corrected without breaking working code.

### 11. Blistering throughput speed & quick automation
- Batch independent tool calls in one message, run suites once, avoid redundant re-reads,
  use regex/sed-style bulk edits where safe (`serena_replace_in_files` with dry_run).
- **Skills:** `.opencode/skills/avoid-loops`, `.opencode/skills/backend-audit-fix-round`.
- **Patterns:** parallel `bash` calls; `node --check` on all modified files in one command;
  targeted mocha file before full suite; full suite ONCE at the end.

### 12. Fast boilerplate generation, regex, bash scripts, format mapping
- Generate new screens/routes/tests/modals quickly from existing patterns; write pwsh scripts
  for repeated ops; map data formats (CSV/JSON/ISO/₹).
- **Tools:** `edit`/`write`, bash (pwsh), `serena_replace_in_files` (regex, dry_run + occurrence_ids).
- **Skills:** `~/.opencode/skills/delivery-app-toolkit`, `.opencode/skills/coverage-fix-all`, `~/.opencode/skills/task-generator`.
- **Pattern:** mirror existing render function / test-file structure; CSV escaping (`""` doubling);
  rupee formatting via `'₹' + parseFloat(v).toFixed(2)`.

### 13. Baseline syntax generation & literal code translation
- Write correct idiomatic JS (Node/Express/Prisma) and Dart (Flutter/Riverpod) from scratch,
  translate between the two client stacks, match repo conventions.
- **Tools:** read existing examples first, then `edit`/`write`.
- **Skills:** `~/.opencode/skills/delivery-backend-core`, `~/.opencode/skills/delivery-flutter-frontend`,
  `~/.opencode/skills/delivery-api-mastery`, `~/.opencode/skills/delivery-payment-finance`.
- **Gate:** `node --check` / `flutter analyze` 0 issues; run the corresponding unit tests.

## Recent Verified Capability Demonstrations (2026-08-23)
Concrete evidence each domain has been exercised to green recently — cite these when a
task resembles them instead of re-deriving the approach.

- **Domains 1 + 7 + 12 + 13 (PIM pagination sweep):** Server-side pagination on `/product-families`
  (199 → 20/page) + `/species-profiles` (44 → 20/page), client-side grid pagination on the Catalog
  card grids (24/page), search + page-reset wiring. Backend suite 1522→1523 (new `PIM-PAGE` test).
  Live smoke verified paging while pickers keep the full array.
- **Domains 1 + 7 + 13 (GST Config CGST/SGST split):** Independent **CGST + SGST inputs**
  (Total = CGST + SGST) instead of one rate auto-halved 50/50. GET derives split maps from legacy
  totals (floor/ceil paise) when empty; PUT persists split + recomputed total (backward compatible);
  `/categories` effectiveGst sums split overrides; fees each get CGST+SGST with auto total.
  Live-verified save→persist→revert via Playwright + CSRF. New `PIM-GST-SPLIT` test.
- **Root-cause gotcha (Domain 1 triage):** dropping `var data = await Api.pimGstConfig();` caused
  runtime `Error: data is not defined` — `node --check` passes on undefined vars, so confirm runtime
  render (Playwright) after editing render functions. Syntax-clean ≠ runtime-green.

## Universal Verification Gates (apply to EVERY task)
0. **Run ONLY the tests for what you touched, per the flow** — see
   `.opencode/skills/targeted-test-flow` (decision table maps "modified file → targeted test").
   Do NOT run the full suite per-edit; run it ONCE at the end of the round.
1. `node --check` on every modified JS file.
2. Targeted test run for touched files (`npx mocha tests/unit/<file>` or `flutter test test/<file>`).
3. `flutter analyze` — 0 errors (only if Flutter files touched).
4. Full backend suite `npx mocha` + `flutter test` ONCE after the whole round of fixes.
5. Playwright live smoke for any Web Admin UI change (login → navigate → 0 console errors).
6. lefthook pre-commit (backend-lint + gitleaks + format) before commit.
7. Backend is FROZEN except explicit unfreeze passes — confirm before touching `lib/backend/`.

## Project Command Cheat-sheet (pwsh, repo root)
- Backend unit: `cd lib/backend; npx mocha --timeout 60000` (~1523 passing)
- Single test: `cd lib/backend; npx mocha tests/unit/<file>.test.js --timeout 60000`
- Flutter: `flutter analyze` / `flutter test`
- E2E: restart backend first, then `node lib/backend/tests/e2e/run-all-tests.js`
- Restart+test in ONE command: see `.opencode/skills/backend-restart-await`
- Health: `Invoke-WebRequest http://loopback-host:3006/api/health`

## Cross-references
- Tools catalog: `mem:serena/tool-and-memory-catalog`
- Frozen zones: `mem:delivery-app/frozen-zones-and-constraints`
- CSP system: `mem:delivery-app/web-admin-csp-system`
- Restart pattern: `.opencode/skills/backend-restart-await`
- Avoid loops: `.opencode/skills/avoid-loops`
- Coverage sweep: `.opencode/skills/coverage-fix-all`
- Admin panel SPA: `~/.opencode/skills/delivery-admin-panel` + `.opencode/skills/delivery-consoles`
- Documents modules: `~/.opencode/skills/delivery-documents`
- Order lifecycle state machine: `~/.opencode/skills/delivery-order-lifecycle`
- Realtime/Socket.IO: `~/.opencode/skills/delivery-realtime`
- Security scan: `~/.opencode/skills/delivery-security-scan`
- Backend audit-fix rounds: `.opencode/skills/backend-audit-fix-round`
- Code review + quality: `.opencode/skills/code-review-and-quality`
- Targeted test flow (run ONLY what you touched): `.opencode/skills/targeted-test-flow`