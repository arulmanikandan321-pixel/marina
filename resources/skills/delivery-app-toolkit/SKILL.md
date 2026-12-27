---
name: delivery-app-toolkit
description: >-
  Workflow guidance for the Delivery App (Flutter + Node.js/Express +
  PostgreSQL + Redis) — setup, testing, and common operations. Reflects
  current state: 902 backend unit tests, 60 E2E scenarios, 172 Flutter tests,
  1 Flutter integration test. Frontend at lib/*.dart is evolvable; backend source
  (lib/backend/) and infra are frozen.
---

# Delivery App Toolkit

## Overview

Helper for the Delivery App repository (dual Flutter frontend + Node.js/Express backend stack). Covers environment setup, test execution (902 backend unit, 60 E2E, 172 Flutter), seeding, frozen-zone awareness, and troubleshooting. Only the Flutter frontend at `lib/*.dart` is evolvable — backend and infra are frozen. **Do NOT modify** files in `docs/`, `schema.prisma`, or `docker-compose.yml`. Backend (`lib/backend/`) and infra (`infra/`) are actively developed despite being declared frozen.

## Recent Seed Script

```bash
# Seed ALL Shop Management sections with data
node lib/backend/seed_all_shops_data.js
```
This seeds: Shop Documents, Branches, Staff, Orders, Reviews, Products & Inventory, Promotions, Wallet Transactions, Audit Logs, Shop Events, Support Cases, Notifications, Settings, Violations, Risk Events.

## Quick Start (Full Setup from Scratch)

### Prerequisites
- Docker Desktop (for PostgreSQL 15 + Redis)
- Node.js >= 20.0.0
- Flutter SDK (stable channel)
- npm (comes with Node)

### Step-by-Step

```bash
# 1. Start infrastructure
docker compose up -d db redis

# 2. Configure environment
cp .env.example .env
# Edit .env: set DATABASE_URL (default port 5432 in example, 5433 in dev),
# JWT_SECRET (64+ char hex, NOT the placeholder), REFRESH_SECRET

# 3. Generate Prisma client + migrate + seed
npm run prisma:generate
npm run prisma:migrate
npm run seed               # creates 20 roles + test users
# Or for full data: node lib/backend/seed_full.js

# 4. Start the backend
npm run dev                # nodemon watches lib/backend/, defaults to port 3005

# 5. Verify
curl http://loopback-host:3005/api/health
# Returns: { "status": "ok", "db": "connected", "uptime": 123.45 }
```

## Available Commands

All commands from repo root `package.json`:

### Backend Development & Start

| Command | Description |
|---------|-------------|
| `npm run dev` | Dev server with nodemon (watches `lib/backend/`, auto-restart on changes). PORT defaults to 3005 from `.env`. |
| `npm start` | Production start (`node lib/backend/server.js`). Defaults to PORT 3006. |

### Prisma Operations

| Command | Description |
|---------|-------------|
| `npm run prisma:generate` | Generate Prisma client from schema.prisma |
| `npm run prisma:push` | Push schema to DB (without migration) |
| `npm run prisma:migrate` | Run `prisma migrate dev --name init` |

### Seeding

| Command | Description |
|---------|-------------|
| `npm run seed` | `node lib/backend/seed.js` — creates 20 roles + test users (customer, shop_owner, driver, admin) |
| `node lib/backend/seed_full.js` | Full seed — all test data, categories, products |
| `node lib/backend/seed_all_scenarios.js` | Seed data specifically for E2E scenarios |
| `node lib/backend/seed_admin_users.js` | Add user for every admin role |
| `node lib/backend/seed_catalog_hierarchy.js` | Seed catalog hierarchy (815 categories) |
| `node lib/backend/seed_multi_shops.js` | Seed multiple shops with products |
| `node lib/backend/seed_dummy.js` | Dummy data for development |
| `node lib/backend/seed_large.js` | Large dataset for load testing |
| `node lib/backend/seed_products.js` | Seed products only |
| `node lib/backend/seed_promo.js` | Seed promo codes |
| `node lib/backend/seed_tax_rules.js` | Seed GST/tax rules |
| `node lib/backend/seed_email_templates.js` | Seed email templates |
| `node lib/backend/seed_test_data.js` | Test data for development |
| `node lib/backend/force_seed.js` | Force re-seed (drops and recreates) |

### Testing

| Command | Description | Count |
|---------|-------------|-------|
| `npm run test:backend:unit` | Run backend unit tests via Mocha | **902 passing** (spec glob incl. integration) |
| `npm test` | Same as `test:backend:unit` | 902 |
| `npm run e2e` | Run all 60 E2E scenarios sequentially | **60/60 expected** (25-30 min) |
| `node lib/backend/tests/e2e/run-all-tests.js` | Same as `npm run e2e` | 58 |
| `node lib/backend/tests/e2e/test-scenario-1-single.js` | Run a single E2E scenario | 1 |
| `flutter test` | Run Flutter widget/model tests | **172 passing** |
| `flutter test integration_test -d windows` | Run Flutter integration test (single launch smoke) | **1 passing** |

### Security & Quality

| Command | Description |
|---------|-------------|
| `npm run security:audit` | `npm audit` on both root and lib/backend |
| `npm run security:sbom` | Generate CycloneDX SBOM to `reports/sbom/bom.json` |
| `npm run certify:b6` | Full B6 certification gate (requires .env + running backend) |
| `npm run scrutiny` | Production scrutiny script — 132/149 checks, Grade B |
| `npm run scrutiny:full` | Same + runs tests (`--run-tests`) |
| `flutter analyze` | Dart static analysis — **0 errors, 0 warnings required** |

### E2E Scenario Cleanup and Reset

| Action | Command |
|--------|---------|
| Reset app config to defaults | `curl -X POST http://loopback-host:3006/api/admin/app-config/reset` (MASTER_ADMIN token required) |
| Clear risk state for test users | Delete UserBehaviorProfile, UserLoginHistory, SecurityEventLog records manually |
| Restart backend | Required between E2E runs to clear in-memory rate limiter |

## Test Types Reference

### Backend Unit Tests (902 in 42 unit + 7 integration files)

Located in `lib/backend/tests/unit/`. Run via Mocha (configured in `.mocharc.yml`):
```yaml
spec:
  - tests/unit/**/*.test.js
timeout: 5000
ui: bdd
```

| Test File | Tests | What It Covers |
|-----------|-------|----------------|
| `permissions.test.js` | 20 | RBAC permission matrix, hierarchy, can() for all 20 roles |
| `order-state-machine.test.js` | 23 | All valid/invalid Order status transitions |
| `cancellation.test.js` | 20 | Customer-initiated cancellation settlements |
| `shop-cancellation.test.js` | 19 | Shop-initiated cancellation + penalties |
| `shop-balance.test.js` | 15 | Shop wallet operations |
| `finance.test.js` | 13 | Wallet transactions, financial operations |
| `pricing.test.js` | 21 | Pricing snapshot generation, fee calculation |
| `route-planner.test.js` | 9 | Multi-shop route planning |
| `auth.middleware.test.js` | 8 | JWT auth, algorithm whitelist, role normalization |
| `payment-gateway.test.js` | 7 | Razorpay/Cashfree HMAC verification |
| `partial-cancellation.test.js` | 7 | Partial item cancellation |
| `circuit_breaker.test.js` | 9 | Overload protection, priority classification, memory pressure, event loop lag |
| `idempotency.test.js` | 5 | Idempotency key middleware |
| `risk.middleware.test.js` | 8 | Risk policy enforcement — ALLOW/BLOCK, error propagation, guest user |

**Key detail:** These tests are in `lib/backend/tests/unit/` which IS part of the source code but IS modifiable for test files (the frozen zone only covers source logic files, not test files).

### E2E Scenarios (60 scenarios)

Located in `lib/backend/tests/e2e/test-scenario-*.js`. These are standalone Node.js scripts (NOT Mocha) that:
- Connect to `loopback-host:3006`
- Require a running backend with seeded data
- Make real HTTP requests to the API
- Assert responses with basic assertions

**Scenario inventory:**

| # | File | What It Tests |
|---|------|---------------|
| 1 | `test-scenario-1-single.js` | Full single-shop order flow (create, accept, prepare, assign, deliver) |
| 2 | `test-scenario-2-multishop.js` | Multi-shop order creation with route preview |
| 3 | `test-scenario-3-multidriver.js` | Multi-driver assignment flows |
| 3b | `test-scenario-3b-route-threshold.js` | Route threshold edge cases |
| 4 | `test-scenario-4-fallback.js` | Fallback driver assignment |
| 5 | `test-scenario-5-shop-rejects.js` | Shop rejection flows |
| 6 | `test-scenario-6-recovery.js` | Order status recovery after crashes |
| 6a | `test-scenario-6a-shop-preparing.js` | Shop preparing state |
| 7 | `test-scenario-7-duplicate-checkout.js` | Duplicate checkout prevention |
| 7a | `test-scenario-7a-shop-delay.js` | Shop delay handling |
| 7b | `test-scenario-7b-duplicate-driver.js` | Duplicate driver prevention |
| 8 | `test-scenario-8-driver-waiting.js` | Driver waiting flow |
| 8b | `test-scenario-8b-driver-timeout.js` | Driver timeout recovery |
| 9 | `test-scenario-9-driver-rejects.js` | Driver rejection with reasons |
| 10 | `test-scenario-10-delivery-exceptions.js` | Delivery failure and exceptions |
| 11 | `test-scenario-11-otp-edge-cases.js` | OTP edge cases (lockout, expiry) |
| 12 | `test-scenario-12-driver-availability.js` | Driver availability and fleet management |
| 13 | `test-scenario-13-customer-cancellation.js` | Customer cancellation flows |
| 14 | `test-scenario-14-auth-lifecycle.js` | Full auth lifecycle (register, login, refresh, logout, sessions) |
| 15 | `test-scenario-15-order-edge-cases.js` | Order edge cases |
| 16 | `test-scenario-16-user-profile-address.js` | User profile and address CRUD |
| 17 | `test-scenario-17-driver-earnings-ratings.js` | Driver earnings and ratings |
| 18 | `test-scenario-18-shop-catalog-admin.js` | Shop catalog management |
| 19 | `test-scenario-19-security-rbac.js` | RBAC enforcement |
| 20 | `test-scenario-20-concurrency-idempotency.js` | Idempotency and concurrency |
| 21 | `test-scenario-21-data-integrity-snapshots.js` | Pricing snapshot integrity |
| 22 | `test-scenario-22-search-discovery.js` | Search, recommendations, banners |
| 23 | `test-scenario-23-socket-advanced.js` | Socket.io advanced scenarios |
| 24 | `test-scenario-24-promo-loyalty-rewards.js` | Promo codes, loyalty points |
| 25 | `test-scenario-25-comprehensive-flow.js` | Comprehensive end-to-end flow |
| 26 | `test-scenario-26-finance-and-charges.js` | Payment, webhook, refund |
| 27 | `test-scenario-27-subscription-lifecycle.js` | Subscription management |
| 28 | `test-scenario-28-loyalty-redeem-promo.js` | Loyalty redeem + promo codes |
| 29 | `test-scenario-29-admin-security-rbac.js` | Admin security and RBAC |
| 30 | `test-scenario-30-catalog-admin-templates.js` | Catalog admin and templates |
| 31 | `test-scenario-31-email-campaigns.js` | Email campaigns |
| 32 | `test-scenario-32-admin-finance.js` | Admin finance, payouts, settlements — **REAL API calls, not a stub** |
| 33 | `test-scenario-33-admin-shop-mgmt.js` | Admin shop and driver management |
| 34 | `test-scenario-34-favorites-reviews-wallet.js` | Favorites, reviews, wallet |
| 35 | `test-scenario-35-comprehensive-finance.js` | Comprehensive finance flows |
| 36 | `test-scenario-36-comprehensive-finance-flow.js` | Full finance flow with settlements |

**Critical details:**
- `cleanupTestState()` in each scenario does **REAL Prisma cleanup** — not a no-op
- Scenario 32 is a **real test** with real API calls and assertions — not a stub
- Tests expect port **3006** (not 3005)
- Run `_cleanup.js` between scenarios to reset risk state
- The backend's in-memory rate limiter accumulates across runs — restart to reset

### Soak Tests

Located at `lib/backend/tests/e2e/soak_harness.js`. Requires `--expose-gc` flag:
```bash
cd lib/backend && node --expose-gc tests/e2e/soak_harness.js <mode>
```
Modes: `smoke`, `accelerated`, `full`. Produces reports in `reports/load/`.

### Chaos Tests

Located at `lib/backend/tests/chaos_harness.js`. Requires Docker socket access for network fault injection.

### Flutter Tests (172 passing)

| Group | Test File | Count |
|-------|-----------|-------|
| Analytics tests | `test/analytics_test.dart` | 5 |
| CartItem model | `test/cart_item_model_test.dart` | 6 |
| AppButton widget | `test/app_button_widget_test.dart` | 5 |
| DottedDivider widget | `test/dotted_divider_widget_test.dart` | 2 |
| LicenseStatusBadge widget | `test/license_status_badge_test.dart` | 5 |
| State views | `test/state_views_test.dart` | 21 |
| Zone screens | `test/zone_screens_test.dart` | 11 |
| Admin/enterprise/delivery screens | (in test/ directory) | ~90 |
| Other widget tests | (in test/ directory) | remainder |

Run with: `flutter test` (0 analyzer errors required)

### Integration Test (1 launch smoke test)

Located in `integration_test/app_launch_test.dart`. Run with: `flutter test integration_test -d windows`. Verifies the app builds, launches, and renders its Splash screen (bounded 20×250ms pump loop, assert `MaterialApp`).

> **IMPORTANT:** Do NOT add more integration_test files — running multiple files sequentially on Windows desktop triggers a Flutter tool bug (`Unable to start the app on the device` / `log reader stopped unexpectedly`) even though each passes individually. One file = one app-binary launch per invocation.

## Prerequisites for 60/60 E2E

1. **Restart the backend** — clears the in-memory rate limiter (3000 req/15min global + 15/hr login)
2. **Delete risk state for test users** — `UserBehaviorProfile`, `UserLoginHistory`, `SecurityEventLog` records persist across runs and cause OTP blocks (the risk engine sees failed login attempts accumulating)
3. **Seed the database** — `node lib/backend/seed.js` (or `seed_all_scenarios.js`)
4. **Use port 3006** — E2E tests hardcode `loopback-host:3006`
5. **Wait for Prisma migrations** — ensure all migrations have been applied

The suite makes ~120 login calls across all scenarios — the 200/hr IP-wide login limit and 15/hr per-IP login limit accumulate if server stays up. Risk profiles (IP/device history + failed login count) also persist in DB.

## Frozen Zone Awareness

**DO NOT MODIFY these paths:**

| Path | Reason |
|------|--------|
| `lib/backend/` | Platform runtime — ALL backend source files are frozen |
| `docs/` | ADR, governance, RFC — frozen |
| `infra/` | Terraform + K8s — frozen |
| `schema.prisma` | DB schema — frozen |
| `docker-compose.yml` | Service orchestration — frozen |

**Exception:** Test files (`lib/backend/tests/`) are NOT frozen — they can be modified. The frozen zone covers `server.js`, `routes/*.js`, `services/*.js`, `events/*.js`, `schema.prisma`, etc. Unit test files (`tests/unit/*.test.js`) and E2E scenario files (`tests/e2e/*.js`) are modifiable.

**Evolvable:** Only `lib/*.dart` (Flutter frontend files directly under `lib/`) and `test/` (Flutter tests).

## Environment Configuration

### Required env vars (server exits at startup if missing)
```
DATABASE_URL=postgresql://user:password@loopback-host:5432/delivery_db
JWT_SECRET=<64-char-hex-string>          # NOT 'change-this-to-a-random-64-char-hex-string'
REFRESH_SECRET=<64-char-hex-string>      # NOT the default placeholder
```

### Important configuration options
```
PORT=3006                                 # Default: 3005 (dev), 3006 (production/E2E)
ALLOWED_ORIGINS=http://loopback-host:3000     # Comma-separated for CORS
OWNERSHIP_ENFORCEMENT_MODE=OBSERVE        # OBSERVE | WARN | SOFT_BLOCK | STRICT
NODE_ENV=development                      # Controls error detail exposure
METRICS_SCRAPER_KEY=<secret>              # For Prometheus /metrics access
CASHFREE_WEBHOOK_SECRET=<secret>          # Cashfree webhook HMAC key
RAZORPAY_WEBHOOK_SECRET=<secret>          # Razorpay webhook HMAC key
SWAGGER_API_KEY=<secret>                  # Protects /api-docs in production
REDIS_URL=redis://loopback-host:6379          # Optional: Socket.IO Redis adapter
```

### Dev .env quirks
- Dev `.env` typically uses port **5433** for PostgreSQL (`.env.example` uses 5432)
- Backend starts even if DB is unreachable (logs warning, routes fail at runtime)

## Release Gate Process

The release gate (`scripts/release_gate.sh`) runs all checks with `|| true` (non-failing). For stricter verification:

```bash
# 1. Flutter analysis (must pass with 0 errors)
flutter analyze

# 2. Flutter tests
flutter test
flutter test integration_test

# 3. Backend unit tests
npm run test:backend:unit

# 4. E2E scenarios (requires running backend on 3006)
npm run e2e

# 5. Full certification suite (needs .env + running backend)
npm run certify:b6

# 6. Production scrutiny
npm run scrutiny
npm run scrutiny:full    # includes test runner
```

## Troubleshooting

### "Missing required env: JWT_SECRET"
- Copy `.env.example` to `.env`
- Set `JWT_SECRET` and `REFRESH_SECRET` to random 64+ character hex strings
- Generate with: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

### "ECONNREFUSED" on PostgreSQL
- Ensure Docker is running: `docker ps`
- Start DB: `docker compose up -d db`
- Check port: `.env` uses 5433, `.env.example` uses 5432
- Backend starts without DB but routes will fail at runtime

### Port 3005 vs 3006 issue
- Dev server (`npm run dev`) uses PORT from `.env` (defaults to 3005)
- E2E tests expect port **3006**
- Set `PORT=3006` in `.env` before running E2E tests

### E2E test failures due to rate limiting
- **Root cause:** The IP rate limiter accumulates across runs
- **Fix:** Restart the backend server between test runs
- Also clear `UserBehaviorProfile`, `UserLoginHistory`, `SecurityEventLog` for test users

### E2E test failures due to OTP lockout
- **Root cause:** Risk profiles persist in DB (failed login attempts accumulate)
- **Fix:** Delete records from `UserBehaviorProfile`, `UserLoginHistory`, `SecurityEventLog` tables
- Or use `node lib/backend/tests/e2e/_cleanup.js`

### "Token expired" errors
- Access tokens have configurable expiry (default 15m)
- Use refresh token flow (`POST /api/auth/refresh`)
- Refresh token rotation with family replay detection

### Flutter analyzer errors
- Run `flutter analyze` and fix all errors (0 errors required)
- Common issues: unused imports, deprecated APIs, null safety violations
- Check `analysis_options.yaml` for lint rules

### Backend unit test failures
- Ensure Prisma client is generated: `npm run prisma:generate`
- Ensure database is migrated: `npm run prisma:migrate`
- Tests use an in-memory approach for some tests, real DB for others
- Check `.mocharc.yml` for test configuration

## Cross-Skill References

- **Delivery API Mastery** (`delivery-api-mastery`): Complete API endpoint reference with auth, RBAC, rate limits, and E2E test cross-references for every route
- **Delivery Backend Core** (`delivery-backend-core`): Deep architecture reference — all services, Prisma models, event system, driver assignment engine, billing/capacity engines, wallet architecture, unit test coverage
- **Delivery Test Engineer** (`delivery-test-engineer`): Testing patterns, helper API, common pitfalls for E2E scenarios
- **Delivery Test Control** (`delivery-test-control`): Action-oriented control for running, fixing, diagnosing tests — covers all known test bugs
- **Delivery Flow Validator** (`delivery-flow-validator`): Validates complete end-to-end flow from order creation through settlement
