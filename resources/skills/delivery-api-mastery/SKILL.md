---
name: delivery-api-mastery
description: >-
  Complete API reference for the Delivery App backend — every endpoint,
  auth requirements, RBAC actions, rate limits, CQRS commands/queries,
  and middleware execution order. Cross-references E2E scenarios and unit tests.
---

# Delivery API Mastery

## Overview

Complete reference for the Express.js REST API at `lib/backend/server.js` (port 3006 default, 3005 in dev). Covers authentication, authorization, rate limiting, CQRS, domain execution boundaries, and all 120+ endpoints.

## Recent API Changes (Phase 19+)

### New Endpoints
| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| POST | `/api/admin/system/events/dlq/replay` | JWT + `super` | Re-queue dead-letter events for reprocessing |
| GET | `/api/admin/system/events/dlq` | JWT + `super` | Paginated list of DLQ events |

### Rate Limiters Added
| Endpoint | Limiter | Config |
|----------|---------|--------|
| `POST /api/auth/login` | `authLimiter` | 50/hr (config-driven) |
| `POST /api/auth/verify-admin-otp` | `verifyAdminOtpLimiter` | 10/15min |
| `POST /api/email/forgot-password` | `forgotPasswordLimiter` | 5/15min |
| `POST /api/email/reset-password` | `resetPasswordLimiter` | 10/15min |

All rate limiters now use `keyGenerator: getClientIp` which reads `x-forwarded-for` header, with fallback to `ipKeyGenerator` from `express-rate-limit` for IPv6 support.

### Auth Changes
- `POST /api/auth/login` no longer bypasses rate limiter — `authLimiter` middleware applied
- `user.block` cascade: blocking a user now suspends their shops + driver profile automatically
- `user.unblock` cascade: unblocking restores shops to ACTIVE and driver to AVAILABLE

## Quick Start

```bash
npm run dev            # starts on PORT (default 3005 for dev, 3006 in .env)
curl http://loopback-host:3006/api/health
```

## Authentication Flow

### Layers (in order)

1. **Request ID** — `x-request-id` header or `crypto.randomUUID()`
2. **Helmet** — security headers, CSP allows `checkout.razorpay.com`
3. **CORS** — `ALLOWED_ORIGINS` env var (defaults to `http://loopback-host:3000`)
4. **HPP** — HTTP Parameter Pollution protection
5. **Cookie parser** — reads `wa_jwt` cookie for web admin bridge
6. **JSON parsing** — `express.json({ limit: '1mb' })`
7. **URL encoding** — `express.urlencoded({ limit: '1mb' })`
8. **Compression** — gzip/deflate response compression
9. **Response time** — `X-Response-Time` header
10. **Static files** — `public/` and `uploads/`
11. **Universal API Gateway** (`api/universal.middleware.js`) — enriches headers (`x-request-id`, `x-correlation-id`, `x-api-version`, `x-client-platform`), resolves API contracts, handles legacy-to-CQRS migration
12. **CQRS Routers** — `/commands` and `/queries` mounted early for priority routing
13. **Circuit Breaker** (`circuit_breaker.js`) — overload protection based on event loop lag (>250ms), memory pressure (>85% of 900MB)
14. **Request logging + Prometheus metrics** — latency histogram, error counter, structured JSON log lines
15. **Web Admin cookie bridge** — reads `wa_jwt` cookie, sets `Authorization: Bearer` header
16. **Session Enforcement** (`session.middleware.js`) — JWT verification + UserSession validation
17. **Rate Limiting** — slow-down after 500 requests, hard cap 3000/15min on `/api/`
18. **Execution Domain resolution** — maps path to domain for ownership enforcement
19. **Legacy REST routes** — orders, auth, catalog, shops, admin, etc.

### Session Middleware Details (`session.middleware.js`)

- **Public paths (no auth):** `/api/auth/login`, `/api/auth/register`, `/api/auth/forgot-password`, `/api/auth/verify-otp`, `/api/auth/request-otp`, `/api/auth/verify-admin-otp`, `/api/auth/request-admin-otp`, `/api/auth/refresh`, `/api/health`, `/`, `/api/categories`, `/api/orders/delivery-rules`, `/api/web-admin/login`
- **Public GET read-only:** `/api/products`, `/api/shops`, `/api/search`, `/api/reviews`, `/api/recommendations`, `/api/orders/delivery-rules`, `/api/chat`, `/api/banners`, `/api/app-config`, `/api/master-groups`, `/api/selling-types`, `/api/promo-codes`
- All other paths require `Authorization: Bearer <JWT>` header
- JWT payload: `{ id, role, sessionId, iat, exp }`
- Normalizes role from object `{ name }` to string
- Validates `UserSession` table — rejects if revoked/expired; updates `lastSeenAt` (async, fire-and-forget)
- Old tokens without `sessionId` pass through for backward compatibility (some endpoints)
- Returns 401 (no token/invalid/expired/revoked) / 403 (insufficient permissions)

### Bot Detection (`bot.middleware.js`)

Applied to `/api/auth/register` and `/api/auth/login`:
- **Honeypot field** (`website_field`): if filled in, silently reject with 403
- **Math challenge** (`challengeId` + `challengeAnswer`): validate answer stored in Redis (5 min TTL, in-memory `Map` fallback)
- Challenge generation endpoint: `GET /api/auth/challenge` returns `{ challengeId, question }`
- Login rate limited to 15/hr per IP (enforced in auth.routes.js)
- Tested by: Scenario 14

### RBAC (`rbac.middleware.js`)

| Function | Description |
|----------|-------------|
| `authenticateToken` | Extracts + verifies JWT, normalizes role |
| `optionalAuthenticateToken` | Same but doesn't fail if missing |
| `authorize('actionName')` | RBAC permission check with hierarchy math |
| `requireMinHierarchy(n)` | Hierarchy level gate (e.g., 70 for admin ops) |
| `requireRole(...roles)` | Exact role match check |
| `requireAnyPermission(actions)` | At least one of the actions |
| `requireAllPermissions(actions)` | All actions required |

- Fetches user from DB (with role + `adminTerritories`) if `hierarchyLevel` not set in req.user
- Caches RBAC lookups in `rbacCache` (1 min TTL)
- Self-view/edit rule: `view:self`/`edit:self` actions allowed if `targetUserId` matches actor
- Master Admin (level 100) bypasses all checks
- 20 seeded roles: MASTER_ADMIN (100), SUPER_ADMIN (90), PLATFORM_ADMIN (80), SECURITY_ADMIN (80), FINANCE_ADMIN (80), OPERATIONS_ADMIN (80), RBAC_ADMIN (70), GOVERNANCE_ADMIN (70), INFRASTRUCTURE_ADMIN (70), MARKETING_ADMIN (70), ANALYTICS_ADMIN (70), LOGISTICS_ADMIN (70), MERCHANT_ADMIN (60), DRIVER_ADMIN (60), CATALOG_ADMIN (60), SUPPORT_ADMIN (55), DISPUTE_ADMIN (55), SHOP_OWNER (20), DELIVERY (10), CUSTOMER (0)
- `ADMIN` and `STAFF_ADMIN` are legacy aliases for OPERATIONS_ADMIN and SUPPORT_ADMIN
- Tested by: `permissions.test.js` (20 unit tests), Scenarios 19, 29

### Ownership Enforcement (`prisma.ownership.js`)

Prisma extension intercepts all mutations. Maps each model to a domain (auth_schema, commerce_schema, operations_schema, finance_schema, security_schema, support_schema, analytics_schema, system_schema). Controlled by `OWNERSHIP_ENFORCEMENT_MODE` env var:

| Mode | Behavior |
|------|----------|
| `OBSERVE` | Log violations only (default) |
| `WARN` | Response header warnings |
| `SOFT_BLOCK` | Block P0/P1 domains (system, security, finance) |
| `STRICT` | Block all cross-domain writes |
| finance_schema, support_schema | Always SOFT_BLOCK |

Violations logged as `SecurityEventLog` entries with eventType `OWNERSHIP_VIOLATION`.

### Rate Limits

| Scope | Limit | Location |
|-------|-------|----------|
| Global `/api/` slow-down | delay after 500 req/15min, +50ms per hit | `server.js` |
| Global `/api/` hard cap | 3000 req / 15 min | `server.js` |
| Login per IP | 15 / hr | `auth.routes.js` |
| Refresh token per session | 10 / min per session | `auth.routes.js` |
| Refresh token per IP | 50 / hr per IP | `auth.routes.js` |
| Route preview | 30 / min | `order.routes.js` |
| OTP verify | 30 / 15 min | `auth.routes.js` |
| OTP regenerate | 5 / 15 min | `auth.routes.js` |
| Admin OTP verify | 10 / 15 min | `auth.routes.js` |
| Loyalty redeem | 10 / hr (500 test mode) | `loyalty.routes.js` |
| Bot detection challenge | 5 / 15 min | `auth.routes.js` |

### Idempotency (`idempotency.middleware.js`)

State-mutating endpoints support `Idempotency-Key` header:
- `POST /api/orders` (with `idempotencyKey` in body)
- `PATCH /api/orders/:id/status`
- `POST /api/orders/:id/accept`
- `POST /api/orders/:id/reject`

Uses `IdempotencyRecord` table: hashes request body with SHA-256, detects conflicts, handles stale PROCESSING records (>30s = crashed, auto-clears). 5xx errors are not cached so retries are safe. Tested by: `idempotency.test.js` (5 unit tests), Scenario 20.

### Risk Middleware (`risk.middleware.js`)

`enforceRiskPolicy(actionType)` middleware evaluates request risk before sensitive API execution. Uses `riskEngine.service.js` to check:
- User behavior profile (usual IPs, devices)
- Device fingerprint
- Action type
- Returns BLOCK/ALLOW decision

Integrated with `SecurityEventLog`. Tested by: `risk.middleware.test.js` (3 unit tests).

### JWT Token Structure

```json
{
  "id": 42,
  "role": "SHOP_OWNER",
  "sessionId": "clx...uuid...",
  "iat": 1710000000,
  "exp": 1710086400
}
```

- Signed with HS256 algorithm
- `JWT_SECRET` env var (must be 64+ char hex, server rejects placeholder defaults)
- Access token expiry: configurable via `jwtExpiresIn` (default 15m in auth.service.js)
- Refresh token rotation with family replay detection
- Session tracked in `UserSession` table with `sessionId`, `refreshFamilyId`, `rotatedFromSessionId`

## API Endpoints

### Auth (`/api/auth`)
| Method | Path | Auth | Rate Limited | E2E Test |
|--------|------|------|-------------|----------|
| POST | `/api/auth/register` | Bot detection | No | S14 |
| GET | `/api/auth/challenge` | No | No (generates bot challenge) | S14 |
| POST | `/api/auth/login` | Bot detection | 15/hr/IP | S14 |
| POST | `/api/auth/verify-admin-otp` | No | 10/15min | S14 |
| POST | `/api/auth/request-admin-otp` | No | 5/15min | S14 |
| POST | `/api/auth/change-password` | authenticateToken | No | S14 |
| POST | `/api/auth/verify-otp` | No | 30/15min | S14 |
| POST | `/api/auth/request-otp` | No | 5/15min | S14 |
| POST | `/api/auth/refresh` | No | 10/min session + 50/hr IP | S14 |
| POST | `/api/auth/logout` | authenticateToken | No | S14 |
| POST | `/api/auth/logout-all` | authenticateToken | No | S14 |
| GET | `/api/auth/sessions` | authenticateToken | No | S14 |
| DELETE | `/api/auth/sessions/:id` | authenticateToken | No | S14 |
| POST | `/api/auth/forgot-password` | No | No | S14 |

### Users / Profile (`/api/users`, `/api/users/me`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/users/me` | authenticateToken | S16 |
| PUT | `/api/users/me` | authenticateToken | S16 |
| PATCH | `/api/users/me/location` | authenticateToken | S16 |
| GET | `/api/users/me/addresses` | authenticateToken | S16 |
| POST | `/api/users/me/addresses` | authenticateToken | S16 |
| PUT | `/api/users/me/addresses/:id` | authenticateToken | S16 |
| DELETE | `/api/users/me/addresses/:id` | authenticateToken | S16 |
| PATCH | `/api/users/me/addresses/:id/default` | authenticateToken | S16 |
| GET | `/api/users/me/wallet` | authenticateToken | S34 |

### Withdrawals (self-service, inline in server.js)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/withdrawals` | authenticateToken | S34 |
| POST | `/api/withdrawals` | authenticateToken | S34 |

### Driver Self-Service (inline in `server.js`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/drivers/me` | authenticateToken | S3 |
| PATCH | `/api/drivers/me/status` | authenticateToken | S12 |
| PATCH | `/api/drivers/me/availability` | authenticateToken | S12 |
| GET | `/api/drivers/me/orders` | authenticateToken | S3 |
| PATCH | `/api/drivers/me/location` | authenticateToken | S12 |
| GET | `/api/drivers/earnings` | authenticateToken | S17 |
| GET | `/api/drivers/requests/pending` | authenticateToken | S3, S9, S12 |
| POST | `/api/drivers/requests/:id/accept` | authenticateToken | S3, S8 |
| POST | `/api/drivers/requests/:id/reject` | authenticateToken | S9, S12 |

### Orders (`/api/orders`)
| Method | Path | Auth | Rate Limited | Idempotency | Domain | E2E Test |
|--------|------|------|-------------|-------------|--------|----------|
| GET | `/api/orders` | authenticateToken | No | No | operations | S1, S25 |
| POST | `/api/orders` | authenticateToken | No | Yes (idempotencyKey in body) | operations | S1, S2, S7, S20, S25 |
| POST | `/api/orders/preview-route` | authenticateToken | 30/min | No | operations | S2 |
| GET | `/api/orders/export` | authorize('view') | No | No | operations | S31 |
| GET | `/api/orders/delivery-rules` | Public | No | No | — | S15 |
| GET | `/api/orders/me` | authenticateToken | No | No | operations | S1, S25 |
| GET | `/api/orders/group/:id` | authenticateToken | No | No | operations | S2 |
| GET | `/api/orders/:id` | authenticateToken | No | No | operations | S1 |
| PATCH | `/api/orders/:id/status` | authenticateToken | No | Yes | operations | S1, S6, S6a |
| POST | `/api/orders/:id/accept` | authenticateToken | No | Yes | operations | S5, S7a |
| POST | `/api/orders/:id/reject` | authenticateToken | No | Yes | operations | S5, S7a |
| POST | `/api/orders/:id/verify-otp` | authenticateToken | 30/15min | No | operations | S11 |
| POST | `/api/orders/:id/regenerate-otp` | authenticateToken | 5/15min | No | operations | S11 |
| POST | `/api/orders/:id/assign` | authenticateToken | No | No | operations | S3, S4 |

### Catalog (`/api/categories`, `/api/products`, etc.)
| Method | Path | Auth | Domain | E2E Test |
|--------|------|------|--------|----------|
| GET | `/api/categories` | Public | commerce | S18, S30 |
| POST | `/api/categories` | authenticateToken | commerce | S30 |
| PUT | `/api/categories/:id` | authenticateToken | commerce | S30 |
| DELETE | `/api/categories/:id` | authenticateToken | commerce | S30 |
| GET | `/api/products` | Public | commerce | S18, S22 |
| GET | `/api/products/:id` | Public | commerce | S18 |
| POST | `/api/products` | authenticateToken | commerce | S18 |
| POST | `/api/products/:id/reviews` | authenticateToken | commerce | S17, S34 |
| POST | `/api/products/:id/images` | authenticateToken + upload + malware scan | commerce | S18 |
| GET | `/api/products/:productId/review-eligibility` | Public | commerce | S17 |
| GET | `/api/products/cursor` | Public | commerce | S18, S30 |

### Shop (`/api/shops`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/shops` | Public | S18 |
| GET | `/api/shops/:id` | Public | S18 |
| PATCH | `/api/shops/me/profile` | authorize('shop.edit') | S33 |
| POST | `/api/shops/me/documents` | authorize('shop.edit') | S33 |
| GET | `/api/shops/me/analytics` | authorize('shop.view') | S33 |
| GET | `/api/shops/admin` | authorize('shop.view') | S33 |
| PATCH | `/api/shops/admin/:id/status` | authorize('shop.approve') | S33 |
| PATCH | `/api/shops/admin/:id/documents/:docId/verify` | authorize('shop.approve') | S33 |
| DELETE | `/api/shops/admin/:id` | authorize('shop.delete') | S33 |
| POST | `/api/shops/:shopId/follow` | authenticateToken | S34 |
| DELETE | `/api/shops/:shopId/follow` | authenticateToken | S34 |
| PATCH | `/api/shops/:shopId/follow/preferences` | authenticateToken | S34 |
| GET | `/api/shops/:shopId/follow/status` | authenticateToken | S34 |
| GET | `/api/shops/:shopId/follow/count` | authenticateToken | S34 |

### Shop Activity / Cancellation Routes
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET/POST | `/api/shops/activity/*` | authenticateToken | S33 |
| POST | `/api/admin/shop-cancellation/*` | authorize('finance.execute') | S13, S18 |
| POST | `/api/shop/cancellation/*` | authenticateToken | S13 |
| GET | `/api/admin/shop-balance/*` | authorize('finance.view') | S32 |
| POST | `/api/admin/shop-balance/*` | authorize('finance.execute') | S32 |
| GET | `/api/admin/cancellation/*` | authorize('finance.view') | S32 |
| POST | `/api/orders/partial-cancellation/*` | authenticateToken | S13 |

### Admin Drivers (`/api/admin/drivers`)
| Method | Path | RBAC Action | E2E Test |
|--------|------|-------------|----------|
| GET | `/api/admin/drivers` | `view` | S12, S33 |
| POST | `/api/admin/drivers` | `create` | S33 |
| GET | `/api/admin/drivers/:id` | `view` | S12 |
| PUT | `/api/admin/drivers/:id` | `edit` | S33 |
| DELETE | `/api/admin/drivers/:id` | `delete` | S33 |
| PATCH | `/api/admin/drivers/:id/approve` | `approve` | S33 |
| PATCH | `/api/admin/drivers/:id/reject` | `approve` | S33 |
| PATCH | `/api/admin/drivers/:id/suspend` | `block` | S33 |
| PATCH | `/api/admin/drivers/:id/restore` | `delete` | S33 |
| POST | `/api/admin/drivers/:id/zones` | `edit` | S33 |
| GET | `/api/admin/drivers/:id/earnings` | `view` | S17, S32 |
| GET | `/api/admin/drivers/heatmap` | authorize('view') | S12 |

### Admin Users (`/api/admin/users/v2`)
| Method | Path | RBAC Action | E2E Test |
|--------|------|-------------|----------|
| GET | `/api/admin/users/v2` | `view` | S19, S29 |
| POST | `/api/admin/users/v2` | `create` | S19 |
| GET | `/api/admin/users/v2/:id` | `view` | S19 |
| PUT | `/api/admin/users/v2/:id` | `editUser` | S19 |
| PATCH | `/api/admin/users/v2/:id/reset-password` | `editUser` | S19 |
| PATCH | `/api/admin/users/v2/:id/restore` | `delete` | S19 |
| GET | `/api/admin/users/v2/:id/activity` | `viewLogs` | S19 |
| PATCH | `/api/admin/users/v2/:id/status` | `block` | S19 |
| PATCH | `/api/admin/users/v2/:id/role` | `changeRole` | S19 |
| DELETE | `/api/admin/users/v2/:id` | `delete` | S19 |
| GET | `/api/admin/users/v2/logs/audit` | `viewLogs` | S19 |
| GET | `/api/admin/users/v2/logs/logins` | `viewLogs` | S19 |

### Admin Finance (`/api/admin/finance`)
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/finance/refunds` | `finance.view` | S32, S35 |
| GET | `/api/admin/finance/withdrawals` | `finance.view` | S32 |
| GET | `/api/admin/finance/settlements` | `finance.view` | S32 |
| PUT | `/api/admin/finance/refunds/:id/approve` | `finance.approve` | S35 |
| PUT | `/api/admin/finance/refunds/:id/reject` | `finance.approve` | S35 |
| PUT | `/api/admin/finance/refunds/:id/execute` | `finance.execute` | S35 |
| PUT | `/api/admin/finance/withdrawals/:id/approve` | `finance.approve` | S32 |
| PUT | `/api/admin/finance/withdrawals/:id/reject` | `finance.approve` | S32 |
| PUT | `/api/admin/finance/withdrawals/:id/process` | `finance.execute` | S32 |
| GET | `/api/admin/finance/policies` | `finance.view` | S32 |
| POST | `/api/admin/finance/policies` | `finance.execute` | S32 |
| GET | `/api/admin/finance/transactions` | `finance.view` | S32 |
| GET | `/api/admin/finance/analytics` | `finance.view` | S32, S36 |
| GET | `/api/admin/finance/revenue` | `finance.view` | S36 |
| POST | `/api/admin/finance/disputes` | `finance.view` | S35 |

### Admin Support (`/api/admin/support`)
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/support` | `support.view` | S19, S29 |
| GET | `/api/admin/support/:id` | `support.view` | S29 |
| POST | `/api/admin/support` | `support.view` | S29 |
| PUT | `/api/admin/support/:id/transition` | `support.resolve` | S29 |
| PUT | `/api/admin/support/:id/escalate` | `support.resolve` | S29 |
| PUT | `/api/admin/support/:id/close` | `support.resolve` | S29 |
| PUT | `/api/admin/support/:id/assign` | `view` | S29 |
| GET | `/api/admin/support/analytics` | `support.view` | S29 |

### Admin Merchant (`/api/admin/merchants`)
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/merchants` | `merchant.view` | S33 |
| GET | `/api/admin/merchants/:id` | `merchant.view` | S33 |
| PUT | `/api/admin/merchants/:id/status` | `view` | S33 |
| PUT | `/api/admin/merchants/:id/verification` | `view` | S33 |
| PUT | `/api/admin/merchants/:id/suspend` | `view` | S33 |
| GET | `/api/admin/merchants/analytics` | `merchant.view` | S33 |

### Admin Logistics (`/api/admin/logistics`)
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| PUT | `/api/admin/logistics/orders/:id/assign` | `view` | S3, S12 |
| PUT | `/api/admin/logistics/orders/:id/reassign` | `view` | S12 |
| PUT | `/api/admin/logistics/orders/:id/override-dispatch` | `view` | S12 |
| GET | `/api/admin/logistics/fleet` | `logistics.view` | S12 |
| GET | `/api/admin/logistics/assignments` | `logistics.view` | S12 |
| GET | `/api/admin/logistics/zone-analytics` | `logistics.view` | S12 |
| GET | `/api/admin/logistics/geofence` | `logistics.view` | S12 |
| GET | `/api/admin/logistics/live-orders` | `logistics.view` | S12 |
| GET | `/api/admin/logistics/incentives` | `logistics.view` | S12 |
| GET | `/api/admin/logistics/analytics` | `logistics.view` | S33 |

### Admin System
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/system/trace/:correlationId` | authenticateToken + authorize('view') | S25 |
| GET | `/api/admin/system/metrics/reliability` | authenticateToken + authorize('view') | S25 |
| GET | `/api/admin/system/observability` | authenticateToken + authorize('view') | S25 |
| GET | `/api/admin/dashboard` | authenticateToken + authorize('view') | S25, S36 |
| GET | `/api/admin/config` | authenticateToken | S33 |
| GET | `/api/admin/app-config` | MASTER_ADMIN | S33 |
| PUT | `/api/admin/app-config` | MASTER_ADMIN | S33 |
| POST | `/api/admin/app-config/reset` | MASTER_ADMIN | S33 |
| POST | `/api/admin/app-config/reset/:key` | MASTER_ADMIN | S33 |

### Admin Analytics (mounted under `/api/admin/analytics`, `/api/admin/shops/analytics`, etc.)
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/analytics` | `viewLogs` | S25 |
| GET | `/api/admin/shops/analytics/*` | `shop.view` | S33 |
| GET | `/api/admin/drivers/analytics/*` | `view` | S12 |
| GET | `/api/admin/orders/analytics/*` | `view` | S25 |
| GET | `/api/admin/finance/analytics/*` | `finance.view` | S36 |
| GET | `/api/admin/security/analytics/*` | `security.view` | S29 |
| GET | `/api/admin/support/analytics/*` | `support.view` | S29 |
| GET | `/api/admin/merchants/analytics/*` | `merchant.view` | S33 |
| GET | `/api/admin/logistics/analytics/*` | `logistics.view` | S33 |

### Admin Security
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/security/sessions` | `security.view` | S19, S29 |
| GET | `/api/admin/security/alerts/recent` | `security.view` | S29 |
| GET | `/api/admin/security/events` | `security.view` | S29 |
| GET | `/api/admin/security/devices` | `security.view` | S29 |
| GET | `/api/admin/security/settings` | `security.view` | S29 |
| DELETE | `/api/admin/security/sessions/:sessionId` | `security.edit` | S29 |
| POST | `/api/admin/security/sessions/revoke-all` | `security.edit` | S29 |
| GET | `/api/admin/security/analytics` | `security.view` | S29 |

### Admin Delivery / KMS
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/delivery/*` | authenticateToken | S12 |
| POST | `/api/admin/dispute-rules` | authenticateToken | S35 |

### Admin Operations Center / Cancellation Dashboard / Bulk / Returns / Delivery Proof / Inventory Res
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET/POST | `/api/admin/operations*` | authenticateToken | S25 |
| GET | `/api/admin/cancellation-dashboard*` | authorize('finance.view') | S32 |
| POST | `/api/admin/bulk*` | authorize('edit') | S33 |
| POST | `/api/admin/returns*` | authenticateToken | S13 |
| POST | `/api/admin/delivery-proof*` | authenticateToken | S15 |
| POST | `/api/admin/inventory-reservation*` | authenticateToken | S15 |

### Analytics (`/api/analytics`)
| Method | Path | RBAC | E2E Test |
|--------|------|------|----------|
| GET | `/api/analytics/admin` | `viewLogs` | S25, S36 |
| GET | `/api/analytics/admin/trends` | `viewLogs` | S25 |
| GET | `/api/analytics/admin/health` | `viewLogs` | S25 |
| GET | `/api/analytics/shop` | `shop.view` | S33 |
| GET | `/api/analytics/driver` | `view:self` | S17 |
| GET | `/api/analytics/customer` | `view:self` | S25 |

### Payments (`/api/payment`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| POST | `/api/payment/pay/:orderId` | authenticateToken | S1, S26 |
| POST | `/api/payment/webhook/:provider` | Raw body (signature verified) | S26 |
| POST | `/api/payment/refund/:orderId` | authenticateToken + authorize('finance.execute') | S26, S35 |
| GET | `/api/payment/status/:orderGroupId` | authenticateToken | S26 |
| GET | `/api/payment/orders` | authenticateToken | S26 |

### Razorpay (mounted at `/api/razorpay`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| POST | `/api/razorpay/create-order` | authenticateToken | S26 |
| POST | `/api/razorpay/verify-payment` | authenticateToken | S26 |
| GET | `/api/razorpay/key` | Public | S26 |

### Payouts (`/api/admin/payout`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/admin/payout/stats` | authenticateToken | S32 |
| GET | `/api/admin/payout/queue-list` | authenticateToken | S32 |
| GET/POST | `/api/admin/payout/*` | authenticateToken | S32 |

### Reconciliation
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET/POST | `/api/admin/reconciliation/*` | authenticateToken | S36 |

### Search / Promo / Cart / Other
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| GET | `/api/search?q=...` | Public | S22 |
| GET | `/api/promo-codes` | optionalAuthenticateToken | S24, S28 |
| POST | `/api/promo-codes` | authenticateToken | S28 |
| GET | `/api/cart` | authenticateToken | S1, S7 |
| POST | `/api/cart/sync` | authenticateToken | S7 |
| GET | `/api/reviews` | Public | S17, S34 |
| GET | `/api/rewards/achievements` | authenticateToken | S24 |
| POST | `/api/rewards/claim` | authenticateToken | S24 |
| GET | `/api/subscription/plans` | optionalAuthenticateToken | S27 |
| GET | `/api/subscription/me` | authenticateToken | S27 |
| POST | `/api/subscription/subscribe` | authenticateToken | S27 |
| POST | `/api/subscription/cancel` | authenticateToken | S27 |
| GET | `/api/loyalty/balance` | authorize('shop.follow') | S28 |
| POST | `/api/loyalty/redeem` | authorize('shop.follow') 10/hr | S28 |
| GET | `/api/notifications` | authenticateToken | S25 |
| GET | `/api/banners` | Public | S22 |
| GET | `/api/tags` | Public | S18 |
| GET | `/api/favorites` | authenticateToken | S34 |
| GET | `/api/recommendations` | Public (or optional auth) | S22 |
| GET | `/api/email/campaigns` | authenticateToken | S31 |
| POST | `/api/email/send` | authenticateToken | S31 |
| GET | `/api/version` | Public | S25 |
| GET | `/api/health` | Public | — |
| GET | `/health` | Public (K8s) | — |
| GET | `/ready` | Public (K8s readiness) | — |
| GET | `/live` | Public (K8s liveness) | — |
| GET | `/metrics` | Public (Prometheus, or auth if METRICS_SCRAPER_KEY set) | — |
| GET | `/api-docs` | Swagger UI (protected by SWAGGER_API_KEY in prod) | — |
| GET | `/api-docs.json` | Public | — |
| GET | `/` | Public (root health) | — |

### Chat (`/api/chat`)
| Method | Path | Auth | E2E Test |
|--------|------|------|----------|
| POST | `/api/chat/message` | authenticateToken | chatbot |
| GET | `/api/chat/history` | authenticateToken | chatbot |
| POST | `/api/chat/upload` | authenticateToken | chatbot |
| GET | `/api/admin/chat/sessions` | authenticateToken | chatbot |
| POST | `/api/admin/chat/broadcast` | authenticateToken | chatbot |
| POST | `/api/admin/chat/escalate` | authenticateToken | chatbot |
| GET | `/api/admin/kb/search` | authenticateToken | chatbot |

### Web Admin (`/api/web-admin`)
| Method | Path | Auth |
|--------|------|------|
| POST | `/api/web-admin/login` | Public (sets httpOnly `wa_jwt` cookie) |
| GET | `/api/web-admin/me` | Cookie-based |
| POST | `/api/web-admin/logout` | Cookie-based |

### Inventory / Tax / Marketplace / Zone Routes
| Method | Path | Auth |
|--------|------|------|
| GET/POST | `/api/inventory/*` | authenticateToken |
| GET/POST | `/api/tax/*` | authenticateToken |
| GET/POST | `/api/marketplace/*` | authenticateToken |
| GET/POST | `/api/zones/*` | authenticateToken |
| GET/POST | `/api/geofence/*` | authenticateToken |
| GET/POST | `/api/live-orders/*` | authenticateToken |
| GET/POST | `/api/incentives/*` | authenticateToken |
| GET/POST | `/api/bulk/*` | authenticateToken |
| GET | `/api/invoice/download/:orderId` | authenticateToken |

### CQRS Commands (`/commands`)
All POST. Accept `{ payload, actor, context }`, return `{ operationId, state, links }`. All require authenticateToken + RBAC action.

| Path | Handler | RBAC Action | E2E Test |
|------|---------|-------------|----------|
| `/commands/place-order` | `orderCommands.placeOrder` | `order.create` | S1, S25 |
| `/commands/complete-order` | `orderCommands.executeCompleteOrder` | `order.complete` | S1, S11, S25 |
| `/commands/refunds/request` | `executeRefundRequest` | `refund.issue` | S35 |
| `/commands/refunds/approve` | `executeRefundApproval` | `finance.approve` | S35 |
| `/commands/driver-earnings/create` | `executeCreateDriverEarning` | `finance.execute` | S17 |
| `/commands/driver-earnings/approve` | `executeApproveDriverEarning` | `finance.approve` | S17 |
| `/commands/driver-earnings/reverse` | `executeReverseDriverEarning` | `finance.execute` | S17 |
| `/commands/interventions/request` | `executeInterventionRequest` | `support.view` | S25 |
| `/commands/interventions/approve` | `executeInterventionApprove` | `support.resolve` | S25 |
| `/commands/interventions/revoke` | `executeInterventionRevoke` | `support.resolve` | S25 |

Chaos commands (require MASTER_ADMIN, mounted on `/commands/chaos/*`):
| Path | Handler |
|------|---------|
| `/commands/chaos/inject` | chaos router |
| `/commands/chaos/heal` | chaos router |
| `/commands/chaos/status` | chaos router |

### CQRS Queries (`/queries`)
All GET, require authenticateToken.

| Path | Description | Auth |
|------|-------------|------|
| `/queries/operations/:id` | Poll async operation status | authenticateToken |
| `/queries/runtime/releases/:id` | Get runtime release details | authorize('system.view') |
| `/queries/governance/explain/:decisionId` | Explainability API | authorize('view') |

## Webhook Endpoints

### Payment Webhooks (`POST /api/payment/webhook/:provider`)
- Provider values: `RAZORPAY`, `CASHFREE`
- Uses `express.raw({ type: 'application/json' })` — raw body needed for HMAC verification
- Signature header: `x-webhook-signature` or `x-razorpay-signature`
- HMAC-SHA256 verification via `payment-gateway.service.js` — rejects if secret not configured
- Tested by: `payment-gateway.test.js` (unit test)

### Razorpay Webhook Security
- `CASHFREE_WEBHOOK_SECRET` env var for Cashfree HMAC-SHA256
- `RAZORPAY_WEBHOOK_SECRET` env var for Razorpay HMAC-SHA256
- Webhook verification throws if secret not set or HMAC mismatch
- Tested by: `payment-gateway.test.js`

## Domain Execution Boundaries

Each request resolves an `executionDomain` from the path or explicit `setDomain()`:

| Domain | Routes |
|--------|--------|
| `operations_schema` | `/api/orders`, CQRS assignment, `/api/admin/drivers` |
| `auth_schema` | `/api/auth`, `/api/users`, `/api/cart`, `/api/admin/users/v2` |
| `commerce_schema` | `/api/shops`, `/api/categories`, `/api/products` |
| `security_schema` | `/api/admin/roles` |
| `analytics_schema` | `/api/analytics`, `/api/promo-codes` |
| `system_schema` | `/api/admin` (catch-all) |
| `finance_schema` | `/api/admin/finance` |
| `support_schema` | `/api/admin/support`, `/api/reviews` |

## E2E Scenario Coverage

| Scenario | File | Endpoints Tested |
|----------|------|------------------|
| S1 | test-scenario-1-single.js | POST/GET orders, PATCH status, OTP verify, driver accept, complete |
| S2 | test-scenario-2-multishop.js | Multi-shop order creation, route preview, order group |
| S3 | test-scenario-3-multidriver.js | Driver assignment, pending requests, accept, heatmap |
| S3b | test-scenario-3b-route-threshold.js | Route threshold calculations |
| S4 | test-scenario-4-fallback.js | Fallback driver assignment |
| S5 | test-scenario-5-shop-rejects.js | Shop reject order, PATCH accept/reject |
| S6 | test-scenario-6-recovery.js | Order status recovery after crash |
| S6a | test-scenario-6a-shop-preparing.js | Shop preparing flow |
| S7 | test-scenario-7-duplicate-checkout.js | Cart sync, duplicate order prevention |
| S7a | test-scenario-7a-shop-delay.js | Shop delay flows |
| S7b | test-scenario-7b-duplicate-driver.js | Duplicate driver prevention |
| S8 | test-scenario-8-driver-waiting.js | Driver waiting, accept flow |
| S8b | test-scenario-8b-driver-timeout.js | Driver timeout recovery |
| S9 | test-scenario-9-driver-rejects.js | Driver reject with reasons |
| S10 | test-scenario-10-delivery-exceptions.js | Delivery failure, exceptions |
| S11 | test-scenario-11-otp-edge-cases.js | OTP verify, regenerate, lockout |
| S12 | test-scenario-12-driver-availability.js | Driver availability, fleet, geofence |
| S13 | test-scenario-13-customer-cancellation.js | Customer cancellation, partial cancellation |
| S14 | test-scenario-14-auth-lifecycle.js | Register, login, refresh, logout, sessions |
| S15 | test-scenario-15-order-edge-cases.js | Delivery rules, order edge cases |
| S16 | test-scenario-16-user-profile-address.js | Profile CRUD, address management |
| S17 | test-scenario-17-driver-earnings-ratings.js | Driver earnings, reviews, ratings |
| S18 | test-scenario-18-shop-catalog-admin.js | Shop catalog, products, categories |
| S19 | test-scenario-19-security-rbac.js | RBAC enforcement, admin user CRUD |
| S20 | test-scenario-20-concurrency-idempotency.js | Idempotency, concurrency |
| S21 | test-scenario-21-data-integrity-snapshots.js | Data integrity, pricing snapshots |
| S22 | test-scenario-22-search-discovery.js | Search, recommendations, banners |
| S23 | test-scenario-23-socket-advanced.js | Socket.io advanced scenarios |
| S24 | test-scenario-24-promo-loyalty-rewards.js | Promo codes, loyalty, rewards |
| S25 | test-scenario-25-comprehensive-flow.js | End-to-end comprehensive flow |
| S26 | test-scenario-26-finance-and-charges.js | Payment, webhook, refund |
| S27 | test-scenario-27-subscription-lifecycle.js | Subscription CRUD |
| S28 | test-scenario-28-loyalty-redeem-promo.js | Loyalty redeem, promo redeem |
| S29 | test-scenario-29-admin-security-rbac.js | Admin security, RBAC, support |
| S30 | test-scenario-30-catalog-admin-templates.js | Catalog admin, templates, categories |
| S31 | test-scenario-31-email-campaigns.js | Email campaigns, order export |
| S32 | test-scenario-32-admin-finance.js | Admin finance, payouts, settlements, shop balance — **REAL API calls, not a stub** |
| S33 | test-scenario-33-admin-shop-mgmt.js | Admin shop management, drivers |
| S34 | test-scenario-34-favorites-reviews-wallet.js | Favorites, reviews, wallet |
| S35 | test-scenario-35-comprehensive-finance.js | Comprehensive finance flows |
| S36 | test-scenario-36-comprehensive-finance-flow.js | Full finance flow with settlements |

## Common Mistakes

- Using port 3005 when E2E tests expect 3006
- Calling `POST /api/orders/:id/assign` without driver proximity in DB
- Missing idempotency key on state-changing POST requests (use `test-idem-${Date.now()}` pattern)
- Forgetting to clean up between E2E tests — `cleanupTestState()` does REAL Prisma cleanup now
- Direct DB writes bypassing Ownership Enforcement (Prisma extension intercepts — use domain command handlers)
- Not resetting the backend between E2E runs — the in-memory rate limiter and IP-based login limits accumulate
- Sending `challengeId` and `challengeAnswer` on every auth request — only required for login/register
