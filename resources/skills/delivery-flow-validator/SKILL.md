---
name: delivery-flow-validator
description: >-
  Validates the complete Delivery App end-to-end flow — order lifecycle,
  cancellations, payments, wallet operations, subscriptions, loyalty,
  promos, search, chatbot, analytics, delivery KMS, geofence, admin
  operations, driver flows, and shop owner flows. Cross-references 60 E2E
  scenarios, 42 unit test files (902 tests), and integration tests per flow.
---

# Delivery Flow Validator

## Overview

Validates that the Delivery App backend processes flows correctly from end to end. Covers every major flow path with validation steps, invariant checks, and cross-references to E2E scenarios, unit tests, and integration tests.

## Flow Index

| # | Flow | E2E Scenarios | Unit Tests | Integration Tests |
|---|------|---------------|------------|-------------------|
| 1 | Order lifecycle (happy path) | 1, 6a, 15, 25 | order-state-machine, pricing, route-planner | order-lifecycle |
| 2 | Customer cancellation | 13, 25, 36 | cancellation | order-lifecycle |
| 3 | Shop cancellation | 5, 33 | shop-cancellation, cancellation | — |
| 4 | Partial cancellation | 26, 35, 36 | partial-cancellation | — |
| 5 | Payment (COD/Card/Wallet) | 1, 26, 35, 36 | payment-gateway | — |
| 6 | Wallet (System A) | 34, 35, 36 | finance, shop-balance | revenue-forecast |
| 7 | Subscription | 27 | — | — |
| 8 | Loyalty & Rewards | 24, 28 | — | — |
| 9 | Promo codes | 24, 28 | pricing | — |
| 10 | Search & Discovery | 22, 25 | — | — |
| 11 | Email campaigns | 31 | — | — |
| 12 | Chatbot | chatbot | knowledge-chunking | — |
| 13 | Analytics | 32 | — | — |
| 14 | Delivery KMS (zone pricing) | 1, 26, 35 | route-planner, pricing | — |
| 15 | Geofence | 4, 9 | route-planner | — |
| 16 | Admin (RBAC/Security/Settings) | 19, 29, 30, 32, 33 | permissions, auth.middleware | auth-rbac |
| 17 | Driver (Earnings/Availability/Ratings) | 8, 8b, 9, 12, 17 | route-planner, shop-balance | — |
| 18 | Shop owner (Catalog/Inventory/Hours) | 18, 30, 33 | shop-cancellation, shop-balance | inventory-reservation |
| 19 | Auth lifecycle | 14, 19 | auth.middleware, permissions | auth-rbac |
| 20 | Idempotency & Concurrency | 7, 7b, 20 | idempotency | — |
| 21 | Recovery & Resilience | 6, 23 | circuit_breaker | — |
| 22 | Security & OTP | 11, 19, 29 | risk.middleware, auth.middleware | auth-rbac |
| 23 | Finance & GST | 26, 35, 36, 32 | finance, pricing, payment-gateway | revenue-forecast |
| 24 | Data integrity (snapshots) | 21 | pricing | — |
| 25 | Agent-driven orchestration | agent-driven | — | — |
| 26 | Parallel model coordination | 35, 36 | — | — |
| 27 | Concurrent Cancellation | 41 | cancellation-matrix, cancellation | — |
| 28 | Concurrent Inventory Reserve | 43 | inventory-reservation | — |
| 29 | Refresh Token Rotation | 44 | auth-refresh-rotation | — |
| 30 | Admin OTP Login | 45 | auth-otp | — |
| 31 | Shop Balance Threshold | 46 | financial-policy-store, shop-balance | — |
| 32 | Pagination Shape | 47 | — | — |

---

## Flow 1: Order Lifecycle (Happy Path)

### Flow Diagram

```
CUSTOMER browses products    → GET /api/products (Public)
CUSTOMER places order        → POST /api/orders (authenticateToken + idempotency)
Pricing Snapshot generated   → PricingService.generateSnapshot()
Route planned                → RoutePlannerService.generateInitialPlanProjection()
Order materialized           → OrderMaterializerService.generateOrderProjections()
SHOP receives order          → Socket event 'new_shop_order'
SHOP accepts                 → POST /api/orders/:id/accept (idempotent)
SHOP prepares                → PATCH /api/orders/:id/status = 'PREPARING'
SHOP marks ready             → PATCH /api/orders/:id/status = 'READY_FOR_PICKUP'
ORDER_READY_FOR_ASSIGNMENT   → Outbox event
Assignment consumer runs     → PolicyEngine evaluates → finds available drivers
DRIVER receives offer        → Socket event 'driver_offer_window'
DRIVER accepts               → POST /api/drivers/requests/:id/accept
ASSIGNMENT_ACCEPTED event    → Order status → 'OUT_FOR_DELIVERY'
DRIVER picks up              → OTP generated
DELIVERY_COMPLETED event     → POST /api/orders/:id/verify-otp with OTP
ORDER_COMPLETED event        → Finance consumer runs settlement
Financial settlement         → OrderSettlement created, wallets updated
```

### Validation Steps

**Phase 1: Order Creation**
```
POST /api/orders
Authorization: Bearer <customerToken>
Idempotency-Key: <uuid>
Body: {
  items: [{ productId, quantity, shopId }],
  deliveryAddressId: <id>,
  paymentMethod: 'COD' | 'CARD' | 'WALLET'
}
```
Validate:
- `orderGroup.id` starts with "GRP-"
- `orders[0].pricingSnapshot` has all 6 required fields (itemTotal, estimatedDelivery, platformFee, packageFee, gstFee, pricingVersion)
- `orderGroup.priceLockedAt` is set (price locking timestamp)
- Status is `PENDING`

**Phase 2: Shop Acceptance → Socket Event**
```
POST /api/orders/:id/accept
```
Validate:
- Status transitions `PENDING → ACCEPTED`
- Shop receives socket event `new_shop_order`
- Event `ORDER_ACCEPTED` published via outbox

**Phase 3: Preparation**
```
PATCH /api/orders/:id/status → { status: 'PREPARING' }
                              → { status: 'READY_FOR_PICKUP' }
```
Validate:
- Status transitions: `ACCEPTED → PREPARING → READY_FOR_PICKUP`
- When ALL orders in group reach `READY_FOR_PICKUP`: `ORDER_READY_FOR_ASSIGNMENT` event emitted, `AssignmentCase` created, `PolicyEngine.evaluate()` runs

**Phase 4: Driver Assignment Tiers**
1. **NEAREST** (5km) — `preMatchDriver()` creates delivery request with tier=`NEAREST`
2. **REGION** (wider) — Escalated if no driver accepts within expiry
3. **ADMIN_QUEUE** — Manual intervention required

Driver receives `driver_offer_window` socket event → `GET /api/drivers/requests/pending`

Driver accepts: `POST /api/drivers/requests/:id/accept`

Validate:
- `DeliveryRequest` status → `ACCEPTED`
- Order status → `OUT_FOR_DELIVERY`
- `DeliveryAssignmentEvent` created with action `ASSIGNED`
- `ASSIGNMENT_ACCEPTED` outbox event emitted
- Socket event `order_updated` to `order_{id}` room
- `assertNoDuplicateAssignments()` — max 1 driver
- `assertDriverCompensationCorrect()` — fee within 0.01 tolerance
- `assertRouteWithinThreshold(distance, 5)` — within NEAREST tier range

**Phase 5: OTP Verification**
```
POST /api/orders/:id/verify-otp
Body: { otp: "123456" }
```
Mechanism:
- OTP generated when order reaches `OUT_FOR_DELIVERY`
- Stored in `Order.otpCode` with `otpExpiry` timestamp
- Dynamic expiry based on Haversine distance
- Brute-force lockout after `otpFailedAttempts >= 3`
- `otpVersion` tracking for OTP regeneration

Validate:
- Wrong OTP increments `otpFailedAttempts`
- After 3 wrong attempts, OTP is locked
- Correct OTP transitions order → `DELIVERED`
- `ORDER_COMPLETED` and `DELIVERY_COMPLETED` outbox events emitted

**Phase 6: Financial Settlement**
Chain: `ORDER_COMPLETED` → `finance_settlement_processor` → calculates shop settlement, delivery fee, COD liability, platform fee, GST → creates/updates `OrderSettlement` (SETTLED) → updates `User.walletBalance` / `Shop.walletBalance` → creates `WalletTransaction` records

Validate:
- `assertSettlementValid(settlement)` — has orderId
- `OrderSettlement.status === 'SETTLED'`
- `User.walletBalance` increased by delivery fee
- `Shop.walletBalance` increased by settlement amount
- `WalletTransaction` records created with correct types (type: EARNING, SETTLEMENT, PLATFORM_FEE, etc.)

### E2E Coverage
- Scenario 1: Full happy path
- Scenario 6a: Shop preparation flow
- Scenario 15: Order edge cases (stock, status transitions)
- Scenario 25: 10-phase comprehensive flow

### Unit Tests
- `order-state-machine.test.js` (23 tests): Status transition validation, invalid transitions
- `pricing.test.js` (21 tests): Pricing snapshot generation, 6 required fields, price locking
- `route-planner.test.js` (9 tests): Haversine distance, NEAREST/REGION thresholds

### Integration Tests
- `order-lifecycle.test.js`: Full lifecycle through Prisma, status transitions, event emission

---

## Flow 2: Customer Cancellation

### States & Rules

| Stage | Platform Keeps | Customer Refund | Shop Impact | Driver Impact |
|-------|---------------|-----------------|-------------|---------------|
| PENDING | Full (minus gateway) | Full refund | None | None |
| ACCEPTED | Full (minus gateway) | Full refund | None | None |
| PREPARING | Full (minus gateway) | Full refund | Lost prep cost | None |
| READY_FOR_PICKUP | Partial (GST + fee) | Item total | Full settlement | None |
| OUT_FOR_DELIVERY | Partial + penalty | Partial | Full settlement | Full fee |
| DELIVERED | Not allowed | N/A | N/A | N/A |

### Validation
```
PATCH /api/orders/:id/status → { status: 'CANCELLED' }
Authorization: Bearer <customerToken>
```

Validate:
- Order status → `CANCELLED`
- `CancelTransaction` records created
- `platformKept` includes `gstKeptByPlatform`
- Proportional capping when `totalDistributed > totalPrice`
- `User.walletBalance` adjusted (refund credited)
- `Shop.walletBalance` adjusted (if applicable)
- Stock restored to product inventory

### E2E Coverage
- Scenario 13: Full customer cancel flow
- Scenario 25: Comprehensive flow (includes cancellation phase)
- Scenario 36: Multi-stage cancellation (before_accept, driver_accepted, preparing, picked_up, delivered)

### Unit Tests
- `cancellation.test.js` (23 tests): Cancellation matrix, proportional capping, status transitions, wallet updates
- `partial-cancellation.test.js` (7 tests): Per-item cancellation, shop refund obligation

### Invariant Checks
- `assertNoDuplicateAssignments()` — order never reassigned after cancel
- Every cancellation has corresponding `WalletTransaction` records
- `gstKeptByPlatform` accounted for in `platformKept`
- Proportional refund does not exceed total price

---

## Flow 3: Shop Cancellation

### Flow
```
PATCH /api/orders/:id/status → { status: 'REJECTED' }
Authorization: Bearer <shopToken>
```
- Shop can reject only in `PENDING` state
- After `PREPARING`, rejection is blocked (422)
- Shop penalty: debited from `Shop.walletBalance`, credited to platform (userId 1)
- Driver compensation clawback if driver was already assigned

### Validation
Validate:
- `totalRefund`, `platformKept`, `driverKept`, `shopPenalty`, `reason` populated
- Status/stage packed into `reason` JSON
- Driver `deliveryPersonId` resolved from `DeliveryProfile`
- `Shop.walletBalance` decreased by penalty amount
- Platform wallet (userId 1) increased by penalty

### E2E Coverage
- Scenario 5: Shop rejection flows
- Scenario 33: Admin shop management (includes shop detail/validation)

### Unit Tests
- `shop-cancellation.test.js` (19 tests): Shop-initiated cancellation, penalty calculation, driver compensation clawback
- `cancellation.test.js` (23 tests): Customer cancellation matrix

---

## Flow 4: Partial Cancellation

### Flow
- Customer or admin cancels specific items within an order
- Remaining items continue through the delivery flow
- `shopRefundObligation` debited from `Shop.walletBalance`
- `lostCommission` credited to platform (userId 1)
- Stock restored for cancelled items only

### Validation
Validate:
- Only specified items marked as `CANCELLED`
- Remaining items maintain their status
- `Shop.walletBalance` decreased by `shopRefundObligation`
- Platform wallet (userId 1) credited with `lostCommission`
- Stock restored for cancelled products
- Pricing snapshot recalculated for remaining items

### E2E Coverage
- Scenario 26: 10-phase financial deep-dive (includes partial cancel)
- Scenario 35: Comprehensive finance (includes cancellation matrix)
- Scenario 36: Multi-stage cancellation with 5 products

### Unit Tests
- `partial-cancellation.test.js` (7 tests): Per-item cancellation, shop refund obligation, lost commission, stock restoration

---

## Flow 5: Payment Flows

### COD (Cash on Delivery)
```
Body: { paymentMethod: 'COD' }
```
- No payment processing at order time
- Settlement processed after `DELIVERY_COMPLETED` event
- `OrderSettlement` captures COD liability

### Card (Razorpay/Cashfree)
```
Body: { paymentMethod: 'CARD', paymentId: 'pay_xxx' }
```
- Razorpay webhook: HMAC-SHA256 with `RAZORPAY_WEBHOOK_SECRET`
- Cashfree webhook: HMAC-SHA256 with `CASHFREE_WEBHOOK_SECRET`
- Both use `timingSafeEqual` for signature comparison
- Webhooks reject if secret not configured (no production bypass)

### Wallet (System A)
```
Body: { paymentMethod: 'WALLET' }
```
- Check `User.walletBalance` >= totalAmount
- Debit from `User.walletBalance`
- Record via `WalletTransaction.create({ type: 'PAYMENT' })`

### Validation
Validate:
- `payment-gateway.service.js` verifies webhook HMAC-SHA256
- `rawBody` type safety: `typeof rawBody === 'string'` guard
- Webhook rejects if no secret configured (both Cashfree and Razorpay)
- Wallet debit atomic within Prisma transaction
- Payment idempotency enforced via `Idempotency-Key` header

### E2E Coverage
- Scenario 1: COD happy path
- Scenario 26: Finance and charges
- Scenario 35: Comprehensive finance (GST, fees, COD)
- Scenario 36: Wallet reconciliation after delivery

### Unit Tests
- `payment-gateway.test.js` (14 tests): Cashfree/Razorpay webhook verification, HMAC-SHA256, signature validation, rawBody type safety
- `finance.test.js` (13 tests): Fee calculation, settlement accuracy

---

## Flow 6: Wallet (System A)

### Architecture — Single Wallet System

All wallet operations use **System A** — no dual-wallet architecture.

| Entity | Balance Field | Audit Table |
|--------|--------------|-------------|
| Customer | `User.walletBalance` | `walletTransaction` (userId) |
| Driver | `User.walletBalance` | `walletTransaction` (userId) |
| Shop | `Shop.walletBalance` | `walletTransaction` (shopId) |
| Platform | `User.walletBalance` (id=1) | `walletTransaction` (userId=1) |

### Operations

```js
// Credit
tx.user.update({ where: { id }, data: { walletBalance: { increment: amount } } })
tx.walletTransaction.create({ userId, shopId, amount, type: 'EARNING', referenceType: 'ORDER', referenceId })

// Debit
tx.user.update({ where: { id }, data: { walletBalance: { decrement: amount } } })
tx.walletTransaction.create({ userId, amount: -amount, type: 'WITHDRAWAL', ... })

// Hold/release
tx.shop.update({ where: { id }, data: { walletBalance: { decrement: holdAmount } } })
// Reversed on cancel/delivery
```

### Wallet Transaction Types

| Type | Direction | Description |
|------|-----------|-------------|
| EARNING | Credit | Driver delivery fee |
| SETTLEMENT | Credit | Shop order settlement |
| PLATFORM_FEE | Credit | Platform commission |
| REFUND | Credit | Customer refund |
| PAYMENT | Debit | Customer payment |
| WITHDRAWAL | Debit | User withdrawal |
| PENALTY | Debit | Shop penalty for cancellation |
| LOST_COMMISSION | Credit | Platform keeps on partial cancel |
| SHOP_REFUND | Debit | Shop refund obligation on partial cancel |

### Validation
Validate:
- All balance changes use atomic `increment`/`decrement` within Prisma `$transaction`
- Every balance change has corresponding `WalletTransaction` record
- Platform user (id=1) used for all platform revenue credits/debits
- No orphaned System B operations (Wallet table no longer written by production code)

### E2E Coverage
- Scenario 34: Favorites, reviews & wallet (wallet balance check)
- Scenario 35: Comprehensive finance (GST, fees, wallet, reconciliation)
- Scenario 36: Wallet reconciliation — sum all credits/debits per user across 8 phases

### Unit Tests
- `finance.test.js` (13 tests): Fee calculation, settlement accuracy
- `shop-balance.test.js` (15 tests): Shop.walletBalance operations, hold/release, reconciliation

### Integration Tests
- `revenue-forecast.test.js`: Revenue projection calculations

---

## Flow 7: Subscription

### Flow
```
POST /api/subscriptions (create)
GET /api/subscriptions (list)
GET /api/subscriptions/:id (detail)
PATCH /api/subscriptions/:id (update)
DELETE /api/subscriptions/:id (cancel)
```

### Validation
Validate:
- Subscription CRUD operations
- Subscription status transitions (ACTIVE → PAUSED → CANCELLED)
- Recurring billing logic
- Subscription → order generation

### E2E Coverage
- Scenario 27: Full subscription lifecycle CRUD

---

## Flow 8: Loyalty & Rewards

### Flow
```
GET /api/loyalty/points     (check balance)
POST /api/loyalty/redeem    (redeem points)
GET /api/loyalty/history    (transactions)
```

### Validation
Validate:
- Points earned on order completion
- Points redemption at checkout
- Points expiry handling
- Points balance query

### E2E Coverage
- Scenario 24: Full promo/loyalty/rewards flow
- Scenario 28: Loyalty redeem + promo combination

---

## Flow 9: Promo Codes

### Flow
```
GET /api/promos                    (list available)
POST /api/orders with promoCode    (apply at checkout)
```

### Validation
Validate:
- Promo code listing
- Promo code validation (expiry, usage limit, minimum order)
- Promo discount applied to pricing snapshot
- Promo + loyalty stacking rules

### E2E Coverage
- Scenario 24: Full promo/loyalty/rewards flow
- Scenario 28: Loyalty redeem + promo

### Unit Tests
- `pricing.test.js` (21 tests): Pricing calculations including discounts

---

## Flow 10: Search & Discovery

### Flow
```
GET /api/products?search=chicken        (text search)
GET /api/categories?limit=10            (category listing)
GET /api/products/recommendations       (personalized recommendations)
```

### Validation
Validate:
- Text search returns relevant results
- Category listing returns hierarchy
- Recommendations return non-empty results
- Search handles empty queries gracefully
- Search handles special characters

### E2E Coverage
- Scenario 22: Search and discovery
- Scenario 25: Comprehensive flow (includes search phase)

---

## Flow 11: Email Campaigns

### Flow
```
GET /api/admin/email/campaigns            (list)
POST /api/admin/email/campaigns           (create)
POST /api/admin/email/campaigns/:id/send  (trigger)
```

### Validation
Validate:
- Campaign CRUD
- Campaign sending
- Campaign analytics (open rate, click rate)

### E2E Coverage
- Scenario 31: Email campaigns

---

## Flow 12: Chatbot

### Flow
```
POST /api/chatbot/message    (send message)
GET /api/chatbot/conversation (get history)
```
- Chat endpoints intentionally public (no auth required)
- Knowledge base chunking for response generation
- Context-aware conversation handling

### Validation
Validate:
- Chatbot responds to queries
- Conversation history maintained
- Knowledge chunking works for long documents
- Public access (no token required)

### E2E Coverage
- `test-scenario-chatbot.js`: 551-line comprehensive chatbot test with waitForDb, conversation flows

### Unit Tests
- `knowledge-chunking.test.js` (5 tests): Text splitting, chunk size limits, overlap handling

---

## Flow 13: Analytics

### Endpoints
```
GET /api/analytics/admin    (admin dashboard analytics)
GET /api/analytics/shop     (shop-level analytics)
GET /api/analytics/driver   (driver-level analytics)
```

### Validation
Validate:
- Admin analytics accessible with admin token
- Shop analytics accessible with shop token
- Driver analytics accessible with driver token
- RBAC enforcement (customer token rejected from admin analytics)

### E2E Coverage
- Scenario 32: Admin finance + analytics (Flow G)

---

## Flow 14: Delivery KMS (Zone Pricing)

### Components
- **Delivery tiers:** 0-1km ₹20, 1-2km ₹35, 2-3km ₹45, 3-5km ₹65, 5-8km ₹80
- **Platform fee:** ₹3.00
- **Delivery per km fee:** ₹5.00
- **Shop package fee:** ₹2.00
- **GST rates:** Per product hierarchy (Vegetarian:Veg Fresh:0%, Non-Vegetarian:Dishes:5%, etc.)

### Validation
Validate:
- Delivery fee calculated based on Haversine distance
- Correct tier applied (NEAREST=5km, REGION=wider)
- Platform fee applied to all orders
- Package fee applied per shop
- GST calculated per product based on selling type + category

### E2E Coverage
- Scenario 1: Delivery fee validation
- Scenario 26: 10-phase financial deep-dive
- Scenario 35: Comprehensive finance (GST, fees)

### Unit Tests
- `route-planner.test.js` (9 tests): Haversine distance, NEAREST/REGION thresholds
- `pricing.test.js` (21 tests): GST calculation, fee breakdown

---

## Flow 15: Geofence

### Flow
```
GET /api/admin/geofence/zones     (list zones)
POST /api/admin/geofence/zones    (create zone)
GET /api/admin/geofence/events    (zone entry/exit events)
```

### Validation
Validate:
- Zone CRUD operations
- Driver enters/leaves zone events
- Zone-based driver matching
- Fallback escalation: NEAREST → REGION → ADMIN_QUEUE when no driver in zone

### E2E Coverage
- Scenario 4: Fallback (NEAREST → REGION → ADMIN_QUEUE)
- Scenario 9: Driver rejection → re-dispatch across zones

### Unit Tests
- `route-planner.test.js` (9 tests): Distance calculation, threshold validation

---

## Flow 16: Admin Operations

### RBAC & Security
```
GET /api/admin/dashboard           (MASTER_ADMIN+)
GET /api/admin/users               (MASTER_ADMIN+)
GET /api/admin/finance/refunds     (FINANCE_ADMIN+)
GET /api/admin/finance/withdrawals (FINANCE_ADMIN+)
GET /api/admin/finance/settlements (FINANCE_ADMIN+)
GET /api/admin/system/observability (INFRASTRUCTURE_ADMIN+)
GET /api/admin/system/metrics/reliability (INFRASTRUCTURE_ADMIN+)
POST /api/admin/app-config/reset   (MASTER_ADMIN)
```

### Shop Management
```
GET /api/admin/shops               (list all shops)
GET /api/admin/shops/:id           (shop detail)
PATCH /api/admin/shops/:id/status  (approve/reject/suspend)
```

### Settings
```
GET /api/admin/settings/pagination (12 config namespaces)
POST /api/admin/app-config/reset   (reset to defaults)
POST /api/admin/app-config/reset/:key (reset single namespace)
```

### Audit
```
GET /api/admin/audit/log           (audit trail)
GET /api/admin/merchant-queue      (approval queue)
```

### Validation
Validate:
- RBAC enforced for all admin endpoints
- CQRS command router has `authenticateToken` + per-route `authorize()`
- Query router has auth for admin routes
- MASTER_ADMIN only for destructive operations
- Config version auto-increments on update
- Flutter clients re-fetch config automatically

### E2E Coverage
- Scenario 19: Security/RBAC (permission enforcement)
- Scenario 29: Admin security/RBAC (admin-level)
- Scenario 30: Catalog admin templates (enterprise catalog)
- Scenario 32: Admin finance (refund/withdrawal/settlement)
- Scenario 33: Admin shop management (listing/detail)

### Unit Tests
- `permissions.test.js` (20 tests): 22 ROLES, HIERARCHY levels 0-100, PERMISSIONS map, can() function, wildcard `['*']` check, GOVERNANCE_ADMIN and INFRASTRUCTURE_ADMIN permissions
- `auth.middleware.test.js` (8 tests): JWT verify, authenticateToken, optionalAuthenticateToken, algorithm whitelist `['HS256']`, missing header, expired tokens

### Integration Tests
- `auth-rbac.test.js` (206 lines): JWT validation, token expiry, algorithm whitelist, role hierarchy, permission chains

---

## Flow 17: Driver Flows

### Availability
```
PATCH /api/drivers/me/status → { driverState: 'AVAILABLE' | 'OFFLINE' }
PATCH /api/drivers/me/location → { latitude, longitude }
```

### Earnings
```
GET /api/drivers/earnings (today, week, month totals)
```

### Ratings
```
GET /api/drivers/me/ratings (average, breakdown)
GET /api/drivers/me/orders (assigned order history)
```

### Assignment
```
GET /api/drivers/requests/pending (pending offers)
POST /api/drivers/requests/:id/accept (accept offer)
```

### Validation
Validate:
- Availability toggle persists
- Location update affects driver proximity matching
- Earnings calculated from completed deliveries
- Driver compensation deterministic (±0.01)
- `assertDriverCompensationCorrect(order, expectedFee)`

### E2E Coverage
- Scenario 8: Driver waiting flow
- Scenario 8b: Driver timeout handling
- Scenario 9: Driver rejects → re-dispatch
- Scenario 12: Driver availability toggle
- Scenario 17: Driver earnings and ratings

### Unit Tests
- `route-planner.test.js` (9 tests): Distance-based driver matching
- `shop-balance.test.js` (15 tests): Driver payment settlement

---

## Flow 18: Shop Owner Flows

### Catalog
```
GET /api/products              (shop's products)
POST /api/products             (create product)
PATCH /api/products/:id        (update product)
GET /api/admin/products        (admin catalog)
```

### Inventory
```
PATCH /api/products/:id/stock (update stock)
```

### Analytics
```
GET /api/shops/me/analytics    (shop dashboard)
```

### Operating Hours
```
PATCH /api/shops/me/hours      (set operating hours)
GET /api/shops/:id/hours       (get hours)
```

### Validation
Validate:
- Shop profile accessible
- Product CRUD
- Stock management
- Cross-shop isolation (shop cannot access other shop's products)
- Delivery rules configurable

### E2E Coverage
- Scenario 18: Shop catalog admin
- Scenario 30: Catalog admin templates (enterprise catalog)
- Scenario 33: Admin shop management

### Unit Tests
- `shop-cancellation.test.js` (19 tests): Shop-initiated operations
- `shop-balance.test.js` (15 tests): Shop wallet operations

### Integration Tests
- `inventory-reservation.test.js`: Concurrent stock reservation, oversell prevention

---

## Flow 19: Auth Lifecycle

### Flow
```
POST /api/auth/register       → { email, password, name, role }
POST /api/auth/login          → { email, password } → { token, refreshToken }
POST /api/auth/refresh        → { refreshToken } → { token, refreshToken }
POST /api/auth/logout         → (invalidate session)
```

### JWT Structure
```json
{ "id": 1, "role": "MASTER_ADMIN", "sessionId": "uuid" }
```
- Algorithm: HS256 (whitelisted in `auth.middleware.js`)
- No `permissions` field — permissions derived from role at runtime
- Admin roles return `['*']` (wildcard, full access)
- Session management: refresh rotation + family replay detection

### Security Features
- Password: 8+ chars, mixed case + digit (no defaults)
- Account lockout: auto-block after 10 consecutive failed logins
- Login rate limit: 15/hr (configurable)
- Refresh rate limit: 10/min per session + 50/hr per IP

### Validation
Validate:
- Registration creates user with hashed password
- Login returns JWT + refresh token
- Token refresh works (rotation)
- Logout invalidates session
- No-token requests rejected (401)
- Fake-token requests rejected (401)
- Algorithm whitelist enforced (`{ algorithms: ['HS256'] }`)

### E2E Coverage
- Scenario 14: Full auth lifecycle (register → login → refresh → logout)
- Scenario 19: Security/RBAC (token rejection, role enforcement)

### Unit Tests
- `auth.middleware.test.js` (8 tests): JWT verify, authenticateToken, algorithm whitelist `['HS256']`, missing header, expired tokens
- `permissions.test.js` (20 tests): ROLES, HIERARCHY, PERMISSIONS, can()

### Integration Tests
- `auth-rbac.test.js` (206 lines): JWT validation, token expiry, algorithm whitelist, role hierarchy, permission chains

---

## Flow 20: Idempotency & Concurrency

### Idempotency
```
Header: Idempotency-Key: <uuid>
```
- Applied to POST/PATCH mutations (order creation, status changes)
- Duplicate requests within TTL return cached response
- 5th parameter in `request()` helper forwarded as `Idempotency-Key`

### Concurrency Safety
- Duplicate checkout prevention (scenario 7)
- Duplicate driver assignment prevention (scenario 7b)
- Stock reservation with optimistic locking
- Wallet balance updates with atomic increment/decrement

### Validation
Validate:
- Same idempotency key returns same response
- Different idempotency key creates new resource
- Duplicate checkout blocked
- No duplicate driver assignments (`assertNoDuplicateAssignments`)

### E2E Coverage
- Scenario 7: Duplicate checkout prevention (idempotency)
- Scenario 7b: Duplicate driver prevention (concurrency)
- Scenario 20: Concurrency + idempotency keys

### Unit Tests
- `idempotency.test.js` (5 tests): Idempotency-Key header handling, duplicate detection, response caching

---

## Flow 21: Recovery & Resilience

### Socket Disconnect Recovery
```
faultInjector.disconnectSocket(driverSocket)  → reconnects → no duplicate delivery request
```

### Worker Crash Recovery
```
faultInjector.killWorker()  → accept during crash → order still assigned
```

### Poll Recovery
```
UI polls status while backend recovers → status matches despite crash
```

### Circuit Breaker
- Open/closed/half-open states
- Threshold-based tripping (error rate threshold)
- Recovery timeout (automatic half-open)

### Validation
Validate:
- After socket disconnect + reconnect, no duplicate delivery request created
- After worker crash, order is still assigned
- UI poll returns correct status after recovery
- Circuit breaker opens on error threshold, closes after recovery timeout

### E2E Coverage
- Scenario 6: Recovery (socket disconnect, worker crash, poll recovery)
- Scenario 23: Socket advanced (reconnection)

### Unit Tests
- `circuit_breaker.test.js` (5 tests): Open/closed/half-open states, threshold-based tripping, recovery timeout

---

## Flow 22: Security & OTP

### OTP Security
- OTP generated at `OUT_FOR_DELIVERY`
- Dynamic expiry based on Haversine distance
- `otpFailedAttempts` counter
- Lockout after 3 failed attempts
- `otpVersion` for OTP regeneration tracking
- Brute-force protection after lockout

### RBAC Enforcement
- CQRS command router: `authenticateToken` + `authorize()` per route
- CQRS query router: auth on admin routes
- Admin system/chat/heatmap/metrics routes locked down
- Chaos commands restricted to MASTER_ADMIN

### Rate Limiting
- 3000 req/15min on `/api/` (general)
- 200/hr login (per IP)
- 10/min refresh + 50/hr refresh (per IP)
- verify-admin-otp: 10/15min

### Validation
Validate:
- OTP lockout after 3 failed attempts
- OTP regeneration increments version
- Correct OTP allows delivery completion
- Wrong OTP from non-driver role rejected
- Rate limit exceeded → 429

### E2E Coverage
- Scenario 11: OTP edge cases (lifecycle, lockout)
- Scenario 19: Security/RBAC (permission enforcement)
- Scenario 29: Admin security/RBAC (admin-level)

### Unit Tests
- `risk.middleware.test.js` (3 tests): IP-based rate limiting, device fingerprint, velocity checks
- `auth.middleware.test.js` (8 tests): Authentication middleware
- `permissions.test.js` (20 tests): RBAC matrix

### Integration Tests
- `auth-rbac.test.js` (206 lines): Full RBAC chain

---

## Flow 23: Finance & GST

### GST Calculation
- Rates from `app-settings.json` (`shop.gstRates` JSON string)
- Per selling type: `Vegetarian:Veg Fresh:0%`, `Vegetarian:Veg Dishes:5%`, `Non-Vegetarian:Fresh:0%`, `Non-Vegetarian:Dishes:5%`, `Non-Vegetarian:Live:0%`
- Per category override: `Vegetarian:Veg Fresh:Oils & Extracts:5%`
- Category-level override: `Non-Vegetarian:Dishes:Reptiles:0%`, `Non-Vegetarian:Dishes:Amphibians:0%`
- GST split: CGST (50%) + SGST (50%)

### Fee Breakdown
- Item total (subtotal)
- Estimated delivery fee (tier-based, 0-1km ₹20 ... 5-8km ₹80)
- Platform fee (₹3.00)
- Shop package fee (₹2.00)
- GST fee (calculated on taxable items)
- Total amount

### Settlement
- `ORDER_COMPLETED` → finance consumer
- Shop settlement (item total - commission)
- Driver delivery fee
- Platform commission + fees
- GST liability
- `OrderSettlement` created/updated → SETTLED status
- Wallet transactions recorded

### Validation
Validate:
- GST calculated correctly per product category
- Fee breakdown matches app-settings.json config
- Settlement amounts reconcile with order totals
- Platform, driver, and shop wallets updated correctly
- Wallet reconciliation: sum of all credits = sum of all debits

### E2E Coverage
- Scenario 26: 10-phase financial deep-dive
- Scenario 32: Admin finance (refund, withdrawal, settlement)
- Scenario 35: Comprehensive finance (GST, fees, cancellation matrix, wallet, invoice, reconciliation)
- Scenario 36: 5 products (mixed GST), 8 phases, full wallet reconciliation

### Unit Tests
- `finance.test.js` (13 tests): Fee calculation, GST breakdown, platform fee, delivery fee, settlement accuracy
- `pricing.test.js` (21 tests): Pricing snapshot, 6 required fields, item total, GST calculation
- `payment-gateway.test.js` (14 tests): Webhook verification

### Integration Tests
- `revenue-forecast.test.js`: Revenue projection calculations

---

## Flow 24: Data Integrity (Snapshots)

### Pricing Snapshot
```json
{
  "itemTotal": 100.00,
  "estimatedDelivery": 20.00,
  "platformFee": 3.00,
  "packageFee": 2.00,
  "gstFee": 5.00,
  "pricingVersion": "1.0"
}
```

### Validation
Validate:
- Snapshot generated at order creation
- All 6 required fields present (`assertPricingSnapshotImmutability`)
- Snapshot immutable after creation
- Snapshot includes GST breakdown
- `priceLockedAt` timestamp set
- `deliveryEstimateConfidence` set

### E2E Coverage
- Scenario 21: Data integrity snapshots (pricing snapshot verification)

### Unit Tests
- `pricing.test.js` (21 tests): Pricing snapshot generation, immutability, required fields

---

## Flow 25: Agent-Driven Orchestration

### Architecture
- `ConnectorAgent` orchestrates `UserAgent`, `ShopAgent`, `DriverAgent`
- Signal/fact pattern: connector sends signal → agent waits, acts, reports fact
- All agents run as coroutines in `Promise.all`
- Fact timeline provides complete execution trace

### Flow
```
Connector sends BROWSE signal → UserAgent creates address, browses products, picks product
Connector sends ORDER signal  → UserAgent places order
Connector sends ACCEPT signal → ShopAgent accepts, prepares, marks ready
Connector sends DELIVER signal → DriverAgent goes out, fetches OTP, verifies
```

### Validation
- `connector.assertFact('ORDER_PLACED', f => f.payload.orderId, 'Order was placed')`
- `connector.awaitFact('SHOP_ALL_FACTS_DONE', 30000)`
- `connector.printTimeline()` — visual execution trace

### E2E Coverage
- `test-scenario-agent-driven.js`: Full agent-driven orchestration (283 lines)

---

## Flow 26: Parallel Model Coordination

### Architecture
- `ConnectorModel` registers `UserModel`, `ShopModel`, `DriverModel`
- Each model emits facts through the connector
- Models discover each other's state via fact log
- Key coordination: USER emits ORDER → SHOP consumes → SHOP emits SHOP_DONE → DRIVER consumes

### Flow
```
UserModel.runAllFacts()     → 40+ facts (login through RBAC checks)
ShopModel.runAllFacts()     → 13 facts (login through delivery rules)
DriverModel.runAllFacts()   → 15 facts (login through earnings)
```

### Validation
- `connector.awaitFact('ORDER_PLACED')` — waits for user to place order
- `connector.awaitFact('SHOP_ALL_FACTS_DONE')` — waits for shop to complete
- `connector.awaitFact('DRIVER_ALL_FACTS_DONE')` — waits for driver to complete

### E2E Coverage
- Scenario 35: Comprehensive finance (uses model pattern for coordinated flows)
- Scenario 36: Comprehensive finance flow (independent model coordination)

---

## Flow 27: Concurrent Cancellation

### Flow
```text
2 simultaneous cancellation requests on the same order after READY_FOR_PICKUP:
1st cancel → CancellationSettlement created, wallet updated
2nd cancel → CancellationSettlement found, ignored (idempotent)
```

### Validation
Validate:
- First cancellation creates CancellationSettlement
- Second cancellation is idempotent (no duplicate settlement)
- Wallet not double-debited/credited
- Order status is CANCELLED exactly once

### E2E Coverage
- Scenario 41: Concurrent cancellation race (duplicate settlement prevention)

### Unit Tests
- `cancellation-matrix.test.js` (22 tests): Per-stage refunds, idempotent settlements
- `cancellation.test.js` (23 tests): Cancellation matrix

---

## Flow 28: Concurrent Inventory Reserve

### Flow
```text
Stock=5 → 2 simultaneous orders for 3 each:
Order 1 reserves 3 (stock→2)
Order 2 reserves 2 (remaining stock)
Both succeed, no oversell
```

### Validation
Validate:
- Stock is atomically decremented via `prisma.product.update({ decrement })`
- Total reserved ≤ initial stock
- Per-product lock keys prevent race conditions
- Rollback on failure restores stock

### E2E Coverage
- Scenario 43: Concurrent inventory reservation (oversell prevention)

### Unit Tests
- `inventory-reservation.test.js` (9 tests): Reserve/release, atomicity, rollback

---

## Flow 29: Refresh Token Rotation

### Flow
```text
Login → 2 simultaneous refresh requests:
1st refresh → new token pair issued, old revoked
2nd refresh → old already revoked → returns ROTATED
```

### Validation
Validate:
- First concurrent refresh succeeds
- Second concurrent refresh is rejected (family replay detection)
- `updateMany` with `revokedAt: null` guard prevents race
- Both sessions cannot coexist from same token

### E2E Coverage
- Scenario 44: Refresh token rotation replay protection

### Unit Tests
- `auth-refresh-rotation.test.js` (13 tests): Concurrent refresh, replay, token lifecycle

---

## Flow 30: Admin OTP Login

### Flow
```text
Request admin OTP → POST /api/auth/admin/request-otp
Verify admin OTP → POST /api/auth/admin/verify-otp
Login with verified OTP → POST /api/auth/login
```

### Validation
Validate:
- OTP stored correctly
- OTP has expiry timestamp
- Incorrect OTP rejected
- Correct OTP allows login
- Rate limiter enforced (10/15min)

### E2E Coverage
- Scenario 45: Admin OTP login flow

### Unit Tests
- `auth-otp.test.js` (11 tests): OTP lifecycle, expiry, lockout

---

## Flow 31: Shop Balance Threshold

### Flow
```text
Admin sets negativeThreshold in FinancialPolicy
Shop wallet balance goes below threshold
Shop is automatically suspended
```

### Validation
Validate:
- Threshold config stored in FinancialPolicy kv-store (not Shop model)
- Debit below threshold triggers suspension
- Suspension updates Shop.status
- Admin can reinstate after top-up

### E2E Coverage
- Scenario 46: Shop balance threshold auto-suspension

### Unit Tests
- `financial-policy-store.test.js` (10 tests): Kv-store CRUD, transaction scoping
- `shop-balance.test.js` (15 tests): Shop balance operations

---

## Flow 32: Pagination Shape

### Flow
```text
GET /api/admin/users?page=1&limit=10
Response: { data: [...], page: 1, totalPages: 5, total: 50, hasNextPage: true }
```

### Validation
Validate:
- `page` field present (number)
- `totalPages` field present (number)
- `hasNextPage` field present (boolean)
- `total` field present (number)
- `data` field present (array)
- Consistent shape across all paginated endpoints

### E2E Coverage
- Scenario 47: Pagination response shape compliance

---

## Recovery Paths Validation

### Path A: Socket Disconnect During Assignment
```javascript
faultInjector.disconnectSocket(driverSocket);
const newSocket = new SocketClient(BASE_URL, driverToken);
await newSocket.connect();
assertNoDuplicateAssignments(orderId, deliveryRequests);
```

### Path B: Worker Crash During Acceptance
```javascript
faultInjector.killWorker();
await request('POST', `/api/drivers/requests/${id}/accept`, null, driverToken);
const dbRequest = await prisma.deliveryRequest.findFirst({ where: { ... } });
assertEqual(dbRequest.status, 'ACCEPTED');
```

### Path C: OTP Settlement After Crash Recovery
```javascript
faultInjector.killWorker();
assertExists(finalOrder.orders[0].finalPricingSnapshot, "Settlement snapshot exists");
```

### Path D: UI Poll Recovery
```javascript
const polled = await request('GET', `/api/orders/${orderId}`, null, token);
assertEqual(polled.status, 'DELIVERED', "Status matches despite crash");
```

---

## Invariant Checks

These invariants must hold at every step across ALL flows:

```
1. No order has more than one assigned driver
   → assertNoDuplicateAssignments()

2. Every order has a valid pricing snapshot until delivery
   → assertPricingSnapshotImmutability()

3. Driver compensation is deterministic (±0.01 tolerance)
   → assertDriverCompensationCorrect()

4. Delivery route distance respects tier thresholds
   → assertRouteWithinThreshold(distance, 5)   // NEAREST = 5km
   → assertRouteWithinThreshold(distance, 10)  // REGION = 10km

5. Order status transitions follow:
   PENDING → ACCEPTED → PREPARING → READY_FOR_PICKUP → OUT_FOR_DELIVERY → DELIVERED
   (or CANCELLED at any PRE-DELIVERED stage)

6. Wallet balance changes are tracked via WalletTransaction
   → Every balance change has a corresponding WalletTransaction record

7. No delivery request is created for an order already being served
   → assertNoDuplicateAssignments()

8. GST is correctly split: CGST = SGST = GST/2

9. Platform user (id=1) receives all platform revenue credits

10. All payment webhooks use timingSafeEqual for signature comparison

11. Cancellation proportional capping: totalDistributed <= totalPrice

12. Auth: JWT must have { id, role, sessionId } — no permissions field in token
```

## Common Flow Violations

| Symptom | Violation | Root Cause |
|---------|-----------|------------|
| Driver assigned without delivery request | Missing PRE_MATCH → CREATE_REQUEST step | PolicyEngine not triggered |
| Order skipped from ACCEPTED to DELIVERED | Missing intermediate states | Status transition not validated |
| Driver compensated without DELIVERY_COMPLETED event | Financial race condition | Settlement depends on event ordering |
| OTP accepted after expiry | Security violation | Dynamic expiry not calculated |
| Shop receives order after rejecting it | Duplicate assignment | Recovery sweep not checking rejection history |
| Two drivers assigned to same order | Race condition | Missing lock on DeliveryRequest creation |
| Wallet balance not updated after delivery | Settlement not triggered | Event consumer not processing ORDER_COMPLETED |
| GST not split into CGST/SGST | Tax calculation bug | GST rate misconfiguration |
| Auth accepts wrong algorithm token | Security violation | Missing algorithm whitelist `{ algorithms: ['HS256'] }` |
| Cancellation refund exceeds total | Financial integrity violation | Missing proportional capping |
