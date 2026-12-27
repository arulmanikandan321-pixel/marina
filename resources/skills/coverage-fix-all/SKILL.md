---
name: coverage-fix-all
description: "Coverage sweep playbook for the Delivery App: audit backend/Flutter for zero-coverage modules, write unit tests to close them, keep all gates green, commit conventionally, and append an AGENTS.md anchored summary. Use whenever the user says 'fix all' / 'continue the coverage sweep' / 'close zero-coverage gaps' or when starting a fresh coverage-audit round. Covers the test-stem cross-reference methodology, proxyquire stub-key gotcha, zod v4 .issues gotcha, the Riverpod 3.x rethrow-test pattern, the Flutter API-client test seam, PowerShell constraints, and the never-commit audit artifacts."
---

# Coverage Fix-All Sweep Playbook (Delivery App)

Codifies the "fix all" coverage sweep used for coverage rounds 2-5e. Follow this so a
round never stalls or re-derives the methodology.

## Scope & constraints
- Backend (`lib/backend/`) is FROZEN: test + minimal test-helper additions ONLY. No
  production behavior change. Precedent seam: `EnterpriseApiClient.setInnerClientForTest`
  in `lib/api_service.dart`.
- `docs/`, `infra/`, `schema.prisma`, `docker-compose.yml` are always frozen.
- NEVER commit: `DELIVERY_APP_ARCHITECTURE_REPORT.docx`, `analyze_coverage.ps1`,
  `count_tests.ps1` (ad-hoc audit artifacts; keep untracked). Final check each round:
  `git status --short` shows ONLY those 3.
- LF-to-CRLF warnings in git are noise. PowerShell: no `head`/`tail`; single-line commands.

## Step 1 - Audit coverage (backend)
Cross-reference source modules vs test stems. Test files live in `lib/backend/tests/unit/`.
Normalize each source basename for matching:
- Strip a trailing `.(service|engine|controller|middleware|consumer|gateway|worker|cli|utils|routes|repository|manager|store|history|assignment|kms|proof|cursor|dashboard|funnel|center|ops|docs|location).js`
- Convert remaining dots to hyphens
- Match against test-file stems (e.g. `loyalty.service.js` -> `loyalty.service.test`).

```powershell
# list test stems
Get-ChildItem "lib/backend/tests/unit" -Filter "*.test.js" | Select-Object -ExpandProperty BaseName
```
Candidates seen covered so far: auth.service, auth.middleware, session.middleware, risk.middleware,
circuit_breaker, distributed-lock, idempotency, permissions, prisma-ownership, context-provider,
decimal-normalizer, filter-builder, scope-utils, pagination-helper, validate-middleware,
inventory-reservation, logistics.service, merchant.service, support.service, audit.service,
asset.service, notification.service, loyalty.service, promo-routes, repositories, settlement.engine,
reconciliation.engine, batch-closer, analytics.worker, chat-* (10 files), doc-expiry-engine,
enterprise-docs, geo.routes, returns-controller, zone, socket.gateway, tax-*, gst-allocation,
fee-distribution, payment-gateway, payment-gateway-adapter, finance, shop-balance, shop-cancellation,
cancellation-matrix, partial-cancellation, order-lifecycle.engine, pricing, product-standards,
route-planner, session-mgmt, auth-otp, auth-refresh-rotation, outbox-publisher, earning-finance-consumer,
refund-finance-consumer, financial-policy-store, admin-auth, admin-config-get-set, security*,
input-validation, rate-limiter, _kv, delivery-cli, knowledge-chunking, orders-auth.

Documented-not-chased (low value): `services/search`, `replay`, `dlq` index stubs (return `{}`);
integration-heavy PDF generation (`cancellation/invoice.service` needs pdfkit+fs mocking).

## Step 2 - Audit coverage (Flutter)
Look for pure-logic / provider / mapper classes in `lib/` with no `test/<stem>_test.dart`.
High-value: providers (Riverpod Notifiers), state classes, model mappers, API clients.

## Step 3 - Write tests, matching real contracts
- Read the module FIRST. Tests written against hallucinated contracts fail and waste a round.
  Verify: exact export names, real `require()` strings (see proxyquire gotcha), real field names,
  real method signatures (e.g. `PromoNotifier.setPromo(code, details)` takes REQUIRED non-nullable
  details; `clearPromo()` is a method, not a copyWith param).
- Backend tests run from `lib/backend`: `npx mocha --timeout 60000` (full suite) or
  `npx mocha tests/unit/<file>.test.js --timeout 60000` (single file).

## Gotchas that cause "stuck" / false failures
### proxyquire stub keys must match the module's REAL require() strings
Stub keys are resolved against the proxied module's own `require()` strings, NOT the test file.
`loyalty.service.js` does `require('./prisma')`, so the stub key is `'./prisma'` (not `'../prisma'`).
A wrong key throws `Cannot find module '../prisma'`. When the module does
`const { _kv } = require("../../utils/_kv")` and `_kv` exports `{ _kv }`, the stub MUST be
`{ _kv: deps.kv }`. Modules exporting a SINGLETON (e.g. `new AuthService()`) - the proxyquired
value is the instance, not a constructor. `proxyquire.noPreserveCache()` needed when a module
reads `process.env.X` at load (env consts stick to first load).

### zod v4 renamed `.errors` to `.issues`
In `validate.middleware.js`, `result.error.errors.map(...)` is UNDEFINED in zod v4.4.3 (renamed to
`.issues`) - any validation failure crashed with a 500. Fix:
`(result.error.issues || result.error.errors || []).map(...)` (works on zod 3 + 4).

### Riverpod 3.x legacy rethrow testing
`container.read(provider.future)` NEVER completes with the provider's rethrown error in
`flutter_riverpod ^3.4.2` legacy mode - the exception lands only in AsyncValue state
(`next.hasError`), `.future` stays loading. Teardown `container.dispose()` then throws
`StateError: Bad state: ... was disposed during loading state`. Also `throwsException` can never
match `StateError` (StateError extends Error, not Exception).
**Correct pattern:**
```dart
import 'dart:async';
final completer = Completer<Object?>();
container.listen(provider, (_, next) {
  if (next.hasError && !completer.isCompleted) completer.complete(next.error);
});
final error = await completer.future.timeout(const Duration(seconds: 5));
expect(error, isA<Exception>());
expect(error.toString(), contains('expected message'));
```

### Flutter API-client tests
Inject `MockClient` from `package:http/testing.dart` via the
`EnterpriseApiClient.setInnerClientForTest(http.Client)` seam (lib/api_service.dart 28-41).
URL assertions use `http://127.0.0.2:3006/api` (ApiService.baseUrl). 404 -> defaultValue
contract; non-2xx -> API Error exception. Wrap baseUrl-relative paths: `'/api/orders'`.

### Dart privacy is library-scoped
Tests in `test/` cannot touch `_private` members or `_()` private constructors. Add public
test-helper methods (`forTest()` factory, `setXForTest`, `rebuildCacheForTest`) in the source
file - test-helper only, no production behavior change. Do NOT use `@visibleForTesting`
(needs the `meta` package which isn't a dependency -> `depend_on_referenced_packages` warning).

## Step 4 - Verify (batch independent gates into ONE parallel message)
- Backend: `npx mocha --timeout 60000` from `lib/backend` (expect 1245+; current 1295).
- Flutter: `flutter analyze` (0 issues) + `flutter test` (current 317/317).
- `node --check` on each modified JS file.
- No re-runs of an already-green gate - green = done, move on.

## Step 5 - Commit + document
- Commit conventionally per coherent group:
  `test(backend): <what>` / `test(flutter): <what>` / `feat(flutter): add test seam`.
- Append an AGENTS.md anchored summary (same format as prior rounds - round name, files, test
  counts delta, gotchas/root-causes found, verification) and commit separately as
  `docs(AGENTS): anchored summary for <round>`.
- Update baselines in the summary: backend unit count, flutter test count, analyze status.
- Final `git status --short` must show ONLY the 3 untracked audit artifacts.