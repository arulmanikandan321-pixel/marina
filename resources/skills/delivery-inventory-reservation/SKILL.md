---
name: delivery-inventory-reservation
description: Inventory system of the Delivery App — atomic stock reservation on ACCEPTED, release on cancel/return, per-product distributed locks + conditional UPDATE (TOCTOU-safe), batches/warehouses/reorder points, admin inventory route gating, and the reservation-sabotage RBAC fixes. Use when touching stock logic, debugging overselling or phantom stock, adding admin inventory endpoints, or writing concurrency tests for inventory.
license: MIT
metadata:
  category: delivery-app
  domain: operations
---

# Inventory & Reservation System

## Lifecycle invariant

| Order transition | Stock action |
|------------------|--------------|
| PLACED/PENDING → ACCEPTED | `inventory.reserveStock()` — decrement |
| ACCEPTED+ → DELIVERED | log-only (already decremented) |
| ACCEPTED+ → CANCELLED / RETURNED | `releaseStock()` — increment back |
| CANCEL from PLACED/PENDING | **no-op** — never reserved (releasing here inflates stock; fixed bug) |

Reservation happens at the lifecycle engine's ACCEPTED transition
(`order-lifecycle.engine.js`), not at order creation — E2E scenarios must accept
orders before asserting stock decrement.

## Concurrency safety (RACE-1/RACE-2 fixes)

1. **Distributed lock keyed per PRODUCT** (`distributed-lock.js`), not per
   order — concurrent orders for one SKU serialize.
2. **Atomic DB guard is the real safety**: reserve uses a conditional write
   equivalent to `UPDATE ... SET stock = stock - qty WHERE id = ? AND stock >= qty`
   — check `count === 1`, else reject with "Insufficient stock". The lock is
   belt-and-suspenders.
3. Lock fail-open policy: when Redis is down, `acquireLock` returns `true`
   (proceed) — data safety lives in the atomic guard, not Redis. Don't
   "fix" this to fail-closed without understanding test-exit implications.

## Quantity guards at placement (CMD-1/CMD-2/C-5/C-7)

- qty must be ≥ 1 and an integer — rejects negative-qty price tampering.
- Submitted cart qty must not exceed server-cart qty (desync defense).
- Per-item ceiling: `pricing.maxOrderQty` (default 100) independent of stock.
- NaN stock in DB → throw 500 ("corrupted data"), NOT "out of stock" 400.
- Non-numeric productId → 400; never `parseInt(x) || 0` (coerces to product 0!).

## Admin routes (`admin.inventory.routes.js`)

- Router-wide `authorize('view')`; ALL mutating endpoints additionally gated by
  `inventoryMutatingAuth` (hierarchy ≥ 50): transactions POST, batches,
  purchase-receive, damage, adjustments, audit/count, transfers, warehouses,
  reorder-points, purchase-orders.
- **No `shopId || 1` fallbacks** — missing shopId → 400 (INV-2/e7f3a09).
- Reservations: `release/consume` require hierarchy ≥ 50 + ownership check
  (`reservation.shopInventory.shopId === req.shop.id`) — cross-shop 403 (INV-1).
- `reason` fields pass through `sanitizeReason()` (strips `< >`, caps 200 chars)
  before audit-log/stockHistory storage (stored-XSS INV-3).

## Models

`ShopInventory` (per-shop stock), `InventoryReservation`,
`StockHistory`, `InventoryLog` + warehouse/batch/purchase-order tables.
Seeded by `seed_shop_driver_admin_data.js` (Part C8).

## Testing patterns

- Unit: `tests/unit/inventory-reservation.test.js` — reserve/release,
  atomicity, rollback, concurrent contention.
- E2E scenario 43 asserts decrement **after acceptance**, using deterministic
  `?shopId=1&limit=1` product fetch.
