---
name: delivery-order-lifecycle
description: Complete reference for the Delivery App's centralized order state machine — lib/backend/services/order/order-lifecycle.engine.js. Covers the full OrderStatus enum (16 statuses), the TRANSITIONS map with every allowed edge, the ALLOWED_ACTORS role-based authorization per target state, the COMMON_MAP backward-compat alias layer, the transition() pipeline (validate → guard → authorize → timeline → audit → events → inventory → settlement), and how controllers/consumers/webhooks route through it (order routes, OTP delivery controller, payment-gateway handlePaymentSuccess, cancellation services, state-machine.service.js shim). Use when adding/changing order status transitions, wiring events for accepted/assigned/completed orders, debugging stuck orders, or implementing anything that writes order.status. Cross-references mem:delivery-realtime, mem:delivery-backend-core, mem:delivery-payment-finance.
---

# Delivery Order Lifecycle

## Golden Rule

> **No controller should update `order.status` directly.** Every transition goes through `lifecycle.transition({ orderId, toStatus, actor, reason?, metadata?, tx? })`. Direct `tx.order.update({ status })` bypasses timeline/audit/events/inventory/settlement.

## File & Entry

- `lib/backend/services/order/order-lifecycle.engine.js`
- Exported: `STATUS`, `TRANSITIONS`, `ALLOWED_ACTORS`, `COMMON_MAP`, `isValidTransition`, `isActorAuthorized`, `transition` (primary entry)
- `lib/backend/lifecycle/state-machine.service.js` is a **thin validation shim** delegating transitions to this engine (kept `canTransition`/`getAllowedTransitions` as lightweight validation helpers). Both callers (`order.routes.js`, `order-cancel.controller.js`, `order.utils.js`, `order-state-machine.service.js`) route through the single lifecycle engine.

## OrderStatus Enum (16 values)

`PLACED, PENDING, ACCEPTED, PREPARING, READY_FOR_PICKUP, ASSIGNED, DRIVER_ASSIGNED, OUT_FOR_DELIVERY, ON_THE_WAY, DELIVERED, DELIVERY_FAILED, CANCELLED, RETURNED, REFUNDED, PARTIALLY_CANCELLED, ARCHIVED`

(AGENTS.md references the older 15-value enum with WAITING/PICKED_UP — **the live engine uses the 16 above**; `WAITING` maps via COMMON_MAP to PENDING, `PICKED_UP` maps to ASSIGNED.)

## TRANSITIONS Map (every allowed edge)

```
PLACED            → PENDING, ASSIGNED, CANCELLED
PENDING           → ACCEPTED, ASSIGNED, CANCELLED, RETURNED
ACCEPTED          → PREPARING, ASSIGNED, DRIVER_ASSIGNED, CANCELLED, RETURNED
PREPARING         → READY_FOR_PICKUP, ASSIGNED, DRIVER_ASSIGNED, CANCELLED
READY_FOR_PICKUP  → ASSIGNED, DRIVER_ASSIGNED, OUT_FOR_DELIVERY, CANCELLED
ASSIGNED          → DRIVER_ASSIGNED, OUT_FOR_DELIVERY, CANCELLED, READY_FOR_PICKUP
DRIVER_ASSIGNED   → OUT_FOR_DELIVERY, READY_FOR_PICKUP, CANCELLED
OUT_FOR_DELIVERY  → ON_THE_WAY, DELIVERED, DELIVERY_FAILED, CANCELLED
ON_THE_WAY        → DELIVERED, DELIVERY_FAILED, CANCELLED
DELIVERED         → RETURNED, REFUNDED
DELIVERY_FAILED   → CANCELLED, REFUNDED
CANCELLED         → REFUNDED, PARTIALLY_CANCELLED
RETURNED          → REFUNDED
REFUNDED          → ARCHIVED
PARTIALLY_CANCELLED → REFUNDED
```

Lifecycle engine abstracts `PENDING→ACCEPTED` (payment confirmed), `ASSIGNED→DRIVER_ASSIGNED` (driver found), `OUT_FOR_DELIVERY→ON_THE_WAY` (en route) as distinct states.

## ALLOWED_ACTORS (role-based gate per target state)

| Target state | Allowed actors |
|--------------|----------------|
| ACCEPTED | SHOP_OWNER, SYSTEM, MASTER_ADMIN |
| PREPARING | SHOP_OWNER, MASTER_ADMIN |
| READY_FOR_PICKUP | SHOP_OWNER, MASTER_ADMIN |
| ASSIGNED | SYSTEM, MASTER_ADMIN |
| DRIVER_ASSIGNED | SYSTEM, MASTER_ADMIN |
| OUT_FOR_DELIVERY | DELIVERY, SHOP_OWNER, MASTER_ADMIN |
| ON_THE_WAY | DELIVERY, MASTER_ADMIN |
| DELIVERED | DELIVERY, MASTER_ADMIN, SYSTEM |
| CANCELLED | CUSTOMER, SHOP_OWNER, MASTER_ADMIN, SYSTEM |
| RETURNED | SHOP_OWNER, MASTER_ADMIN |
| REFUNDED | MASTER_ADMIN, SYSTEM |
| PARTIALLY_CANCELLED | MASTER_ADMIN, SYSTEM |

`isActorAuthorized(toState, actorRole)` checks `ALLOWED_ACTORS[toState]` contains the role or `'*'`. `transition()` defaults `actorRole` to `'SYSTEM'` when absent (`actor?.role || 'SYSTEM'`) — SYSTEM is the fallback so internal/scheduled transitions bypass the role gate.

## COMMON_MAP (backward-compat alias → enum)

`CONFIRMED→ACCEPTED`, `ACCEPTED→ACCEPTED`, `PICKED_UP→ASSIGNED`, `ASSIGNED→ASSIGNED`, `IN_TRANSIT→ON_THE_WAY`, `ON_THE_WAY→ON_THE_WAY`, `REJECTED→RETURNED`, `RETURNED→RETURNED`. Applied before validation via `COMMON_MAP[rawTo] || rawTo`.

## transition() Pipeline

1. Validate `orderId` + `toStatus` present (throw `Error` otherwise)
2. Normalize via COMMON_MAP
3. Validate `isValidTransition(fromStatus, toStatus)` — throw `ConflictError` on invalid
4. Check `isActorAuthorized(toStatus, actorRole)`
5. Optionally run in provided `tx` (composable) or open a `prisma.$transaction`
6. Update `order.status` + timeline entry
7. `recordAudit`
8. Fire domain events (outbox): `ORDER_ACCEPTED`, `ORDER_ASSIGNED`, `ORDER_COMPLETED`, `ORDER_REVENUE_REALIZED`, etc.
9. Inventory: `reserveStock` at ACCEPTED (stock reserved at accept, NOT order create); `releaseStock` only on CANCELLED/RETURNED **when fromStatus was ACCEPTED+** (cancelling from PLACED/PENDING no longer inflates stock); `consumeReservation` on DELIVERED (atomic `stock: { decrement }`, per-product lock, `UPDATE ... WHERE stock >= qty` ACID guard)
10. Settlement: finance consumers (ORDER_REVENUE_REALIZED → settlement.merchant + settlement.platform under distinct schema contexts)
11. Returns `{ order, timeline, event }`

Returns a `{ order, timeline, event }` object. For realtime push, `ORDER_UPDATED` (`order_updated`) fires to the relevant rooms (see mem:delivery-realtime).

## Key Wiring (who calls lifecycle.transition)

| Caller | Transition(s) | Notes |
|--------|---------------|-------|
| `order.routes.js` / `order-cancel.controller.js` | accept/cancel | Routes all through engine; RBAC `!ADMIN_ROLES.includes(req.user.role)` gate (8 admin roles) |
| `order-delivery.controller.js` (OTP flow) | → DELIVERED | Replaced direct status update; fires ORDER_COMPLETED + dispatches finance consumer synchronously (bypasses 30s outbox poll); emits `otp_verified` + `order_updated` + `delivery_otp` (plaintext) to rooms |
| `payment-gateway.service.js:handlePaymentSuccess` | → ACCEPTED | Inside existing `$transaction`; ensures ORDER_ACCEPTED outbox event + timeline + `reserveStock` + guard validation (was raw `tx.order.update`) |
| `cancellation.service.js` / `shop-cancellation.service.js` / `partial-cancellation.service.js` | → CANCELLED | All commit paths transition order → CANCELLED with timeline + outbox ORDER_CANCELLED (was stuck ACCEPTED) |
| `order-lifecycle.engine.js` internal | ACCEPTED→…→DELIVERED | Auto-dispatch triggers ASSIGNED/DRIVER_ASSIGNED via SYSTEM |
| `state-machine.service.js` shim | validation only | `canTransition`/`getAllowedTransitions` |

## Settlement / Finance Invariants

- Order settlement runs under `finance_schema` execution domain via `runWithContext` (consumers wrapped by `consumer.engine.js:194`). Settlement TOCTOU protected by `acquireLock` + `pg_advisory_xact_lock` + `SELECT FOR UPDATE`.
- DELIVERED settlement failure re-throws → whole transition rolls back (no DELIVERY_COMPLETED/REVENUE_REALIZED leak).
- Order revenue realized emits two consumers under DISTINCT schema locks: `finance_merchant_schema` + `finance_platform_schema` (two handlers registering under the same `finance_schema` name caused the 2nd to be skipped by `(eventId, consumerName)` lock — fixed, never regress to shared schema).

## Common Pitfalls

- Do NOT call `tx.order.update({status})` directly — missing timeline/audit/outbox/inventory/settlement side effects.
- `actorRole` missing defaults to SYSTEM — intentional for scheduled/system flows, but a bug if a user-initiated transition forgets to pass `actor`.
- Releasing stock on cancel from PLACED/PENDING over-inflates stock (reservation happens at ACCEPTED).
- `orderNumber` uses `GRP-${Date.now()}-${random}` suffix (collision fix) — don't reintroduce bare timestamp.
- Multi-shop order lifecycle is group-level; per-shop order rows transition together.

## Verification

- E2E scenarios cover the full lifecycle (Created → ACCEPTED → ASSIGNED → OUT_FOR_DELIVERY → OTP → DELIVERED); `npm run e2e` (60 scenarios), backend unit suite 740+.
- `flutter test` 172/172; `flutter analyze` 0 issues.

## Cross-References

- `mem:delivery-realtime` (order_updated / otp events)
- `mem:delivery-payment-finance` (settlement, cancellation matrix, GST)
- `mem:delivery-backend-core` (outbox, consumers, inventory engine)
