---
name: delivery-test-control
description: >-
  Action-oriented control for the Delivery App test suite — run, fix,
  diagnose, and control 60 E2E scenarios, soak tests, chaos tests, 42 unit
  test files (902 tests), 26 Flutter test files (172 tests), 1 Flutter
  integration test, and all test infrastructure.
---

# Delivery Test Control

## Overview

Practical action skill for working with the Delivery App test suite. Covers running every test type, diagnosing failures, and controlling test infrastructure. For detailed reference on test helpers, assertions, and scenario descriptions, see `delivery-test-engineer`.

## Quick Start

```bash
# Check what's broken — run a single scenario
node lib/backend/tests/e2e/test-scenario-1-single.js

# Run all 60 E2E scenarios sequentially (25-30 min)
node lib/backend/tests/e2e/run-all-tests.js

# Run backend unit tests (902 tests, Mocha + Chai)
npm run test:backend:unit

# Run Flutter tests (172 tests)
flutter test

# Run Flutter integration test (single launch smoke test)
flutter test integration_test -d windows

# Run production scrutiny script
npm run scrutiny

# Run full release gate (analyze + flutter test + integration + backend unit + e2e)
./scripts/release_gate.sh
```

## Full Control Checklist

Before running any test, verify each item:

### Server & DB State

- [ ] Backend running on `loopback-host:3006` (`curl http://loopback-host:3006/api/health`)
- [ ] `PORT=3006` set in `.env` (default is 3005)
- [ ] DB seeded: `node lib/backend/seed.js`
- [ ] Test users exist (`customer@test.com`, `shop@test.com`, `driver@test.com`, `admin@delivery.com`)
- [ ] `cleanupTestState()` run before first test (or `_cleanup.js` between tests)

### Dependencies

- [ ] `socket.io-client` installed in `lib/backend/node_modules/` for socket event tests
- [ ] `--expose-gc` flag used for soak tests
- [ ] Docker running for chaos tests (requires Docker socket access)

### Code State

- [ ] `flutter analyze` — 0 errors, 0 warnings
- [ ] No stale test data from previous runs
- [ ] In-memory rate limiter cleared (restart backend between E2E runs)
- [ ] Risk profiles reset: delete `UserBehaviorProfile`, `UserLoginHistory`, `SecurityEventLog` for test users

### mockAuth Object

`mockAuth` is an object with methods — NOT a function. Mock scenarios can call:

```js
mockAuth.createUser(email, name, role)
mockAuth.createShop(ownerId, name, location)
mockAuth.createDriver(userId, vehicleType)
mockAuth.generateToken(userId, role)
mockAuth.verifyToken(token)
```

## Workflow: Run E2E Test Suites

### Run all 60 E2E scenarios

```bash
# Starts server, runs all scenarios, kills server
node lib/backend/tests/e2e/_runner.js

# Or with already-running server
node lib/backend/tests/e2e/run-all-tests.js
```

The `run-all-tests.js` runner:
- Scans for `test-scenario-*.js` files
- Runs each with `execSync` (300s timeout per test)
- Calls `_cleanup.js` between each scenario (resets delivery state)
- Reports pass/fail summary, exits 1 on failure

### Run a single scenario

```bash
# Real backend scenario
node lib/backend/tests/e2e/test-scenario-1-single.js

# Mock scenario (no server needed)
node lib/backend/tests/e2e/test-scenario-2-multishop.js

# Chatbot scenario (551 lines, comprehensive)
node lib/backend/tests/e2e/test-scenario-chatbot.js

# Agent-driven scenario (signal-based coroutines)
node lib/backend/tests/e2e/test-scenario-agent-driven.js
```

### Run all mock scenarios (no server needed)

```bash
node lib/backend/tests/e2e/test-scenario-2-multishop.js
node lib/backend/tests/e2e/test-scenario-3-multidriver.js
node lib/backend/tests/e2e/test-scenario-3b-route-threshold.js
node lib/backend/tests/e2e/test-scenario-4-fallback.js
node lib/backend/tests/e2e/test-scenario-7-duplicate-checkout.js
node lib/backend/tests/e2e/test-scenario-7a-shop-delay.js
node lib/backend/tests/e2e/test-scenario-7b-duplicate-driver.js
node lib/backend/tests/e2e/test-scenario-8b-driver-timeout.js
```

### Run scenarios by focus area

```bash
# Financial flows
node lib/backend/tests/e2e/test-scenario-26-finance-and-charges.js
node lib/backend/tests/e2e/test-scenario-35-comprehensive-finance.js
node lib/backend/tests/e2e/test-scenario-36-comprehensive-finance-flow.js
node lib/backend/tests/e2e/test-scenario-32-admin-finance.js

# Security/RBAC
node lib/backend/tests/e2e/test-scenario-19-security-rbac.js
node lib/backend/tests/e2e/test-scenario-29-admin-security-rbac.js

# Auth lifecycle
node lib/backend/tests/e2e/test-scenario-14-auth-lifecycle.js

# Promo/Loyalty
node lib/backend/tests/e2e/test-scenario-24-promo-loyalty-rewards.js
node lib/backend/tests/e2e/test-scenario-28-loyalty-redeem-promo.js

# Admin
node lib/backend/tests/e2e/test-scenario-29-admin-security-rbac.js
node lib/backend/tests/e2e/test-scenario-30-catalog-admin-templates.js
node lib/backend/tests/e2e/test-scenario-31-email-campaigns.js
node lib/backend/tests/e2e/test-scenario-32-admin-finance.js
node lib/backend/tests/e2e/test-scenario-33-admin-shop-mgmt.js

# Chatbot
node lib/backend/tests/e2e/test-scenario-chatbot.js

# Agent-driven
node lib/backend/tests/e2e/test-scenario-agent-driven.js
```

## Workflow: Run Backend Unit Tests

### Configuration

Mocha config at `lib/backend/.mocharc.yml`:
```yaml
spec:
  - tests/unit/**/*.test.js
timeout: 5000
ui: bdd
```

### Run all unit tests (902 tests)

```bash
npm run test:backend:unit
# Or directly:
cd lib/backend && npx mocha
```

### Run a single unit test file

```bash
cd lib/backend
npx mocha tests/unit/permissions.test.js
npx mocha tests/unit/cancellation.test.js
npx mocha tests/unit/order-state-machine.test.js
npx mocha tests/unit/finance.test.js
npx mocha tests/unit/pricing.test.js
```

### Run unit tests with specific grep

```bash
cd lib/backend
npx mocha --grep "RBAC" tests/unit/permissions.test.js
npx mocha --grep "should reject" tests/unit/
```

### Run integration tests

```bash
cd lib/backend
npx mocha tests/integration/auth-rbac.test.js
npx mocha tests/integration/inventory-reservation.test.js
npx mocha tests/integration/order-lifecycle.test.js
npx mocha tests/integration/revenue-forecast.test.js

# Run all integration tests
npx mocha tests/integration/*.test.js

# Run unit + integration together
npx mocha 'tests/{unit,integration}/**/*.test.js'
```

## Workflow: Run Flutter Tests

### Prerequisites

- Flutter SDK installed
- `flutter pub get` has been run (dependencies resolved)

### Run all Flutter tests (172 tests)

```bash
flutter test
```

### Run a specific Flutter test file

```bash
flutter test test/cart_item_model_test.dart
flutter test test/app_button_widget_test.dart
flutter test test/analytics_test.dart
flutter test test/license_status_badge_test.dart
flutter test test/dotted_divider_widget_test.dart
flutter test test/admin_orders_test.dart
flutter test test/customer_cart_screen_test.dart
flutter test test/delivery_kms_screen_test.dart
flutter test test/driver_home_screen_test.dart
flutter test test/enterprise_design_system_test.dart
flutter test test/state_machine_test.dart
flutter test test/widget_test.dart
```

### Run Flutter integration test (single launch smoke test)

```bash
# Single consolidated launch smoke test (see IMPORTANT note below)
flutter test integration_test -d windows
# Or individually (works fine standalone):
flutter test integration_test/app_launch_test.dart
```

> **IMPORTANT:** Only `integration_test/app_launch_test.dart` exists. Do NOT add more integration_test files — running multiple files sequentially on Windows desktop triggers a Flutter tool bug (`Unable to start the app on the device` / `log reader stopped unexpectedly`) even though each passes individually. One file = one app-binary launch per invocation.

### Run Flutter analyzer (must be 0 errors, 0 warnings)

```bash
flutter analyze
```

## Workflow: Run Soak Tests

```bash
cd lib/backend
# Smoke — 30 min, 10 req/s (fastest feedback)
node --expose-gc tests/e2e/soak_harness.js smoke

# Accelerated — 4 hr, 50 req/s
node --expose-gc tests/e2e/soak_harness.js accelerated

# Full — 24 hr, 20 req/s (production simulation)
node --expose-gc tests/e2e/soak_harness.js full
```

Reports written to `reports/load/soak_{mode}.json` and `soak_summary_{mode}.md`.

Auto-abort triggers:
- RSS memory drift >25%
- Event loop lag >500ms
- DB wait time >2s
- 5xx error rate >2%

## Workflow: Run Chaos Tests

```bash
cd lib/backend
# Requires Docker socket access
node tests/e2e/chaos_harness.js
```

Runs all 5 scenarios (V3-A through V3-E):
- V3-A: JWT Revocation
- V3-B: Postgres Disconnect (Docker network)
- V3-C: Node Restart (SIGTERM)
- V3-D: Combined Fault (restart + disconnect)
- V3-E: Slow Database (Toxiproxy or tc qdisc)

## Workflow: Run Production Scrutiny

### Quick mode

```bash
npm run scrutiny
```

Runs 11 modules (149 possible points) across security, auth, API, Prisma model validation, finances, Flutter analysis, test inventory, and scoring (A-F). Reports in <1s.

### Full mode (with test runner)

```bash
npm run scrutiny:full
```

Adds Flutter SDK checks and optional test runner. Takes ~2min.

### Understand the grade

| Grade | Score | Meaning |
|-------|-------|---------|
| A | 97%+ | Production Ready |
| B | 90-96% | Production Ready |
| C | 80-89% | Needs Work |
| D | 70-79% | Needs Work |
| F | <70% | Critical |

## Workflow: Run Full Release Gate

```bash
# Complete validate-anything gating script
./scripts/release_gate.sh
```

Runs (all wrapped with `|| true` — non-failing):
1. `flutter analyze` — 0 errors, 0 warnings
2. `flutter test` — all 172 passing
3. `flutter test integration_test` — 1 launch smoke test passing
4. `npx mocha` — backend unit + integration tests (902 passing)
5. `npm run e2e` — all 60 E2E scenarios

## Workflow: Diagnose Test Failures

### Step 1 — Identify test type

Check the file header:

| Pattern | Type | Requires |
|---------|------|----------|
| `const { login, request } = require('./helpers/auth')` | **Real backend** | loopback-host:3006, seeded DB |
| `const { MockDeliveryAPI } = require('./helpers/mock_api')` | **Mock API** | Nothing (in-memory) |
| `const { createConnector } = require('./agents/index')` | **Agent-driven** | loopback-host:3006 |
| `const { createParallelModels } = require('./models/index')` | **Parallel models** | loopback-host:3006 |
| `describe(...)` | **Mocha unit/integration** | Nothing (pure logic) |
| Only `console.log` statements | **Stub** | Nothing — always passes |

### Step 2 — Check prerequisites for real-backend tests

1. Server running on port 3006? (`curl http://loopback-host:3006/api/health`)
2. DB seeded? (`node lib/backend/seed.js`)
3. Test users exist? (`customer@test.com`, `shop@test.com`, `driver@test.com`)
4. `PORT=3006` set in `.env`?
5. Rate limiter cleared? (restart backend between runs)
6. Risk profiles cleared? (delete from UserBehaviorProfile, UserLoginHistory, SecurityEventLog)
7. `socket.io-client` installed in `lib/backend/node_modules/`?

### Step 3 — Run with diagnostics

```bash
# Add Node.js debug logging
$env:NODE_DEBUG="*"
node lib/backend/tests/e2e/test-scenario-1-single.js

# Check exit code
node lib/backend/tests/e2e/test-scenario-1-single.js; echo "Exit: $LASTEXITCODE"

# Increase verbosity by directly examining event logs
# Add this to the test after the problematic step:
# console.log("Socket events:", JSON.stringify(socket.getEvents(), null, 2));
```

### Step 4 — Common failures and fixes

| Symptom | Cause | Fix |
|---------|-------|-----|
| `productsRes.data[0]` is undefined | DB has no products or not seeded | `node lib/backend/seed.js` |
| Socket timeout (waitFor never resolves) | `socket.io-client` not installed | `npm install socket.io-client` in `lib/backend/` |
| Login fails | Test user doesn't exist | Run `node lib/backend/seed.js` or create test users manually |
| "Delivery request expired" on accept | Test took too long | Increase `expiresAt` in `driver_assignment.service.js` or speed up test |
| Test hangs with no output | `waitFor` condition never met (usually socket event) | Install `socket.io-client` or use `simulateIncoming` in mock mode |
| `authService.createUser is not a function` | Mock test uses old `mockAuth` function | `mockAuth` is now an object with methods — update destructuring |
| `ensureStock is not a function` | Missing import | `ensureStock` IS exported from `auth.js` — ensure import is correct |
| 5xx errors on POST | In-memory rate limiter full | Restart backend between E2E runs |
| Flutter analyze errors | Dart SDK version mismatch or unused imports | Run `dart fix --apply` and check dependencies |
| Wallet assertions fail | System A (walletBalance) vs System B (Wallet table) mismatch | Check which wallet system the test expects — all operations now use System A |
| OTP assertions fail | OTP checked before OUT_FOR_DELIVERY | Fetch OTP after `OUT_FOR_DELIVERY` status |
| Port mismatch | Backend defaults to 3005, E2E expects 3006 | Set `PORT=3006` in `.env` or use `E2E_PORT` env var |

### Step 5 — For unit test failures

```bash
# Run single test file with verbose output
cd lib/backend
npx mocha tests/unit/permissions.test.js --reporter spec

# Run with stack traces
npx mocha tests/unit/cancellation.test.js --full-trace

# Run a single test by its name
npx mocha tests/unit/order-state-machine.test.js --grep "should reject invalid transition"

# Debug unit tests with Node inspector
node --inspect-brk node_modules/.bin/_mocha tests/unit/pricing.test.js
```

## Workflow: Fix Common Test Issues

### Issue 1: Rate limiter blocking E2E tests

The in-memory IP rate limiter accumulates across runs. The E2E suite makes ~120 login calls — the 200/hr limit will be hit if the server stays up.

**Fix:** Restart the backend between full E2E runs.

### Issue 2: Risk profile state persists

Failed login attempts accumulate in `UserBehaviorProfile`, `UserLoginHistory`, `SecurityEventLog`.

**Fix:** Before running E2E:
```sql
DELETE FROM "UserBehaviorProfile" WHERE userId IN (SELECT id FROM "User" WHERE email LIKE '%@test.com');
DELETE FROM "UserLoginHistory" WHERE userId IN (SELECT id FROM "User" WHERE email LIKE '%@test.com');
DELETE FROM "SecurityEventLog" WHERE userId IN (SELECT id FROM "User" WHERE email LIKE '%@test.com');
```

Or run the config.js cleanup:
```js
const { cleanupDB } = require('./helpers/config');
await cleanupDB();
```

### Issue 3: Product/delivery state corruption

Stuck orders from previous runs break assertions.

**Fix:** Run between scenarios:
```bash
node lib/backend/tests/e2e/_cleanup.js
```

Or call in test code:
```js
const { cleanupTestState } = require('./helpers/auth');
const { PrismaClient } = require('@prisma/client');
await cleanupTestState(new PrismaClient());
```

### Issue 4: Port configuration mismatch

Backend `.env` has `PORT=3005` but E2E tests hardcode `loopback-host:3006`.

**Fix:** Either set `PORT=3006` in `.env` or override with environment variable:
```bash
$env:PORT=3006; $env:E2E_PORT=3006; npm run dev
```

### Issue 5: socket.io-client not installed

If `socket.io-client` npm package is not present, `SocketClient.connect()` silently succeeds with `connected=true` but NO events ever arrive. All `waitFor(() => socket.getEvents(...))` will time out.

**Fix:**
```bash
cd lib/backend
npm install socket.io-client
```

## Workflow: Run Tests for Specific Feature Areas

### Auth tests
```bash
# E2E
node lib/backend/tests/e2e/test-scenario-14-auth-lifecycle.js
node lib/backend/tests/e2e/test-scenario-19-security-rbac.js
node lib/backend/tests/e2e/test-scenario-29-admin-security-rbac.js

# Unit
npx mocha tests/unit/auth.middleware.test.js
npx mocha tests/unit/permissions.test.js

# Integration
npx mocha tests/integration/auth-rbac.test.js
```

### Order flow tests
```bash
# E2E
node lib/backend/tests/e2e/test-scenario-1-single.js
node lib/backend/tests/e2e/test-scenario-6a-shop-preparing.js
node lib/backend/tests/e2e/test-scenario-13-customer-cancellation.js
node lib/backend/tests/e2e/test-scenario-15-order-edge-cases.js

# Unit
npx mocha tests/unit/order-state-machine.test.js
npx mocha tests/unit/cancellation.test.js
npx mocha tests/unit/shop-cancellation.test.js
npx mocha tests/unit/partial-cancellation.test.js

# Integration
npx mocha tests/integration/order-lifecycle.test.js
```

### Financial tests
```bash
# E2E
node lib/backend/tests/e2e/test-scenario-26-finance-and-charges.js
node lib/backend/tests/e2e/test-scenario-35-comprehensive-finance.js
node lib/backend/tests/e2e/test-scenario-36-comprehensive-finance-flow.js

# Unit
npx mocha tests/unit/finance.test.js
npx mocha tests/unit/pricing.test.js
npx mocha tests/unit/payment-gateway.test.js
npx mocha tests/unit/shop-balance.test.js

# Integration
npx mocha tests/integration/revenue-forecast.test.js
```

### Driver/Assignment tests
```bash
# E2E
node lib/backend/tests/e2e/test-scenario-8-driver-waiting.js
node lib/backend/tests/e2e/test-scenario-9-driver-rejects.js
node lib/backend/tests/e2e/test-scenario-12-driver-availability.js
node lib/backend/tests/e2e/test-scenario-17-driver-earnings-ratings.js

# Unit
npx mocha tests/unit/route-planner.test.js
npx mocha tests/unit/shop-balance.test.js
```

## Current Test Suite Status

| Suite | Count | Status |
|-------|-------|--------|
| Backend unit tests | 902 | All passing |
| Flutter tests | 172 | All passing |
| Flutter integration tests | 1 (launch smoke) | All passing |
| E2E scenarios | 58 | All passing (requires restart + risk cleanup) |
| Flutter analyze | — | 0 errors, 0 warnings |

## E2E Scenario List

| # | Scenario | Coverage |
|---|----------|----------|
| 1 | Single order happy path (COD) | Full lifecycle |
| 2 | Multi-shop order | Cross-shop isolation |
| 3 | Multi-driver assignment | Driver matching |
| 3b | Route threshold | NEAREST/REGION limits |
| 4 | Fallback escalation | NEAREST → REGION → ADMIN_QUEUE |
| 5 | Shop rejection | Status transitions + penalty |
| 6 | Recovery (socket/worker/poll) | Fault injection |
| 6a | Shop preparation | PREPARING → READY_FOR_PICKUP |
| 7 | Duplicate checkout | Idempotency |
| 7a | Shop delay | Timeout handling |
| 7b | Duplicate driver | Concurrent assignment |
| 8 | Driver waiting | Offer lifecycle |
| 8b | Driver timeout | Expiry handling |
| 9 | Driver rejection | Re-dispatch |
| 11 | OTP edge cases | Lifecycle, lockout |
| 12 | Driver availability | Toggle state |
| 13 | Customer cancellation | Full cancel flow |
| 14 | Auth lifecycle | Register → Login → Refresh → Logout |
| 15 | Order edge cases | Stock, status transitions |
| 17 | Driver earnings & ratings | Compensation |
| 18 | Shop catalog admin | Product CRUD |
| 19 | Security/RBAC | Permission enforcement |
| 20 | Concurrency & idempotency | Race prevention |
| 21 | Data integrity snapshots | Pricing snapshot |
| 22 | Search & discovery | Text search, categories |
| 23 | Socket advanced | Reconnection |
| 24 | Promo/loyalty/rewards | Discount + points |
| 25 | 10-phase comprehensive | Full platform flow |
| 26 | Finance & charges | GST, fees, cancellation matrix |
| 27 | Subscription lifecycle | CRUD, status transitions |
| 28 | Loyalty redeem + promo | Combined |
| 29 | Admin security/RBAC | Admin-level |
| 30 | Catalog admin templates | Enterprise catalog |
| 31 | Email campaigns | CRUD + send |
| 32 | Admin finance | Refund/withdrawal/settlement |
| 33 | Admin shop management | Listing/detail |
| 34 | Favorites, reviews & wallet | User profile |
| 35 | Comprehensive finance | GST, fees, wallet, reconciliation |
| 36 | Wallet reconciliation | 5 products, 8 phases |
| 37 | Admin wallet | Wallet admin ops |
| 38 | Admin inventory | Inventory management |
| 39 | Admin driver ops | Driver operations |
| 40 | Admin CRM | CRM flows |
| 41 | Admin notifications / concurrent cancellation | Notifications + race safety |
| 41c | Concurrent cancellation race | Duplicate settlement prevention |
| 42 | Multi-shop partial refund atomicity | Cross-shop consistency |
| 43 | Concurrent inventory reservation | Oversell prevention |
| 44 | Refresh token rotation replay | Protection |
| 45 | Admin OTP login flow | Verification |
| 46 | Shop balance threshold auto-suspension | FinancialPolicy |
| 47 | Pagination response shape compliance | API contract |
| 48 | Rate limiter enforcement walls | Throttling |
| 49 | Wallet reconciliation | Order+wallet+settlement numbers |
| 50 | Zones | CRUD + geo-resolution + pricing |

## Known Resolved Issues

These issues have been FIXED and no longer apply:

| Issue | Old State | Current State |
|-------|-----------|---------------|
| Scenario 32 | Stub — no assertions, always passed | 7 real flows (A-G) with assertions |
| `cleanupTestState()` | No-op — did nothing | Real DB cleanup (orders, carts, assignments, drivers) |
| `mockAuth` | Function — `createUser()` etc didn't exist | Object with `createUser`, `createShop`, `createDriver`, `generateToken`, `verifyToken` |
| `request()` idempotency key | Ignored | Forwarded as `Idempotency-Key` header |
| `ensureStock` | Imported but not exported | Exported and functional |
| `deliveryAddressId: 1` hardcoded | All scenarios crashed | `createDeliveryAddress()` creates real address |
| `SocketClient` simulateIncoming | Missing in mock | `MockSocketClient.simulateIncoming()` works |
| Wallet operations | System B (Wallet table) | System A (User.walletBalance, Shop.walletBalance, walletTransaction) |
| Unused `cancelTxns` relation | Typo in cancellation routes | Fixed to `cancelTransactions` |
| `assertOrderGroupInvariant` | Silent pass on mismatch | Now THROWS on mismatch |
| `assertFalse` | Did not throw on truthy value | Now does proper falsy check and THROWS |
| `assertPRE_MATCHState` | Silent pass on invalid state | Now THROWS on invalid state |
| `assertDeliveryRequestValid` | Silent pass on invalid request | Now THROWS instead of silent pass |
| `assertInvoiceExists` | Warn-only for PENDING invoices | Now THROWS instead of warn-only |
| Risk middleware tests | 3 tests, limited coverage | 8 tests — covers ALLOW, BLOCK, error propagation, guest user |
| Circuit breaker tests | 5 tests, basic state machine | 9 tests — adds priority classification, memory pressure, event loop lag |
| Integration auth-rbac password policy | Used generic regex | Now uses production regex from auth controller |
| `logistics_e2e_test.js` | 44th paper test (no assertions) | Deleted — 43 real scenarios |
| `SocketClient` cleanup() | No cleanup method | `cleanup()` with `clearInterval` added |

## Active Concerns

- `faultInjector` is **in-process only** — doesn't actually communicate with the backend
- No fixtures in `fixtures/` directory
- Port mismatch: backend defaults to 3005, E2E hardcode 3006
- In-memory rate limiter resets on server restart only
- OTP risk profiles persist in DB across runs
- Chat endpoints are intentionally public (no auth)
- 2 pre-existing test bugs were fixed (risk middleware `'Blocked'`→`'blocked'` mock `set()` signature mismatch, circuit breaker mock `set()` signature) — tests now pass correctly, but real bug patterns may still exist in uncovered mock code

## Known Issues

- Distributed lock returns false when Redis is down (intentional fail-closed)
- Refresh rotation: concurrent refresh replays are rejected server-side
- Inventory reservation uses per-product lock keys (not per-order)
- Shop balance config stored in FinancialPolicy, not Shop model fields
