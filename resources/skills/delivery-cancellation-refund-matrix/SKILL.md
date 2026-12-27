---
name: delivery-cancellation-refund-matrix
description: Cancellation & refund matrix of the Delivery App — customer/shop/shop-owner/partial cancellation services, cancellation-matrix engine, per-stage component shares (refund/driverKept/platformKept/shopPenalty), SettlementLedger + rollback with FOR UPDATE locks, refund finance consumer, gateway processRefund, and order transition to CANCELLED. Use when touching any cancel/refund path, debugging stuck-ACCEPTED orders, missing refunds, or double-settlement issues.
license: MIT
metadata:
  category: delivery-app
  domain: finance
---

# Cancellation & Refund Matrix

## Services (lib/backend/services/cancellation/)

| Service | Trigger | Notes |
|---------|---------|-------|
| `cancellation.service.js` | customer/admin cancel | `executeSettlement` + `rollbackSettlement`; proportional capping when totalDistributed > totalPrice |
| `shop-cancellation.service.js` | shop cancels | fields: totalRefund, platformKept, driverKept, shopPenalty, reason; stage packed into reason JSON |
| `shop-owner-cancellation.service.js` | owner-initiated | customer refund + driver comp + penalty debit + platform credit |
| `partial-cancellation.service.js` | item-level | multi-shop partial refunds; updates OrderCharges atomically (H3 — else finance consumer over-pays) |
| `invoice.service.js` | PDF generation | pdfkit+fs heavy — not unit-tested |
| `cancellation-matrix.engine.js` | shared matrix | runs under `runWithContext(finance_schema, emergencyOverride)` |

## Hard rules

1. **Every wallet write is wrapped** in
   `runWithContext({executionDomain:'finance_schema', emergencyOverride:true})`
   — all 4 services' execute/commit/rollback paths (CAN-SET 1–5). Bare
   `$transaction` throws CrossDomainWriteException.
2. **Order must transition to CANCELLED** via lifecycle engine with timeline +
   ORDER_CANCELLED outbox event (H2) — cancellations that leave orders ACCEPTED
   forever are regressions of this fix.
3. **Stock release** only when fromStatus was ACCEPTED+ (reservation happens at
   ACCEPTED); cancelling from PLACED/PENDING must not release.
4. **Zero-commission guard:** use `!= null`, never `\|\|` truthiness — falsy 0%
   commission otherwise credits platform 15% (H5).
5. **Prepaid refunds:** CAPTURED payments call gateway `processRefund` (H1),
   not just a platform-wallet credit.

## Idempotency & locking

- `commitSettlement` / `rollbackSettlement`: row-lock the settlement row
  (`SELECT ... FOR UPDATE`) inside the transaction and re-check status/meta
  there — outer checks are fast-fails only (FIN-4 double-rollback fix).
- Settlements use `findFirst` + create/update, NOT `upsert({where:{orderId}})`
  (no `@@unique([orderId])` on CancellationSettlement — schema frozen).
- Refund consumer (`refund.finance.consumer.js`) has advisory lock + idempotency
  guards; uses `recordAudit` (NOT bare `auditLog` — K1 crash bug); skips phantom
  shop debits when payoutTx lacks shopId (FIN-1).

## Money invariants

- `platformKept` includes gstKeptByPlatform.
- All GST splits follow delivery-penny-split-gst skill.
- Rollback reversals: shopPenalty INCREMENTS shop balance (was decrement =
  double-penalty F18); platform credit clawed back via safeDecrement(user,
  PLATFORM_USER_ID=1); WalletTransaction rows always carry real userIds (0 = FK
  violation crash F13).

## E2E anchors

Scenario 35 asserts against REAL field names (`totalRefund/driverKept/
shopPenalty`); scenario 41 covers concurrent cancellation; scenario 42 multi-shop
refund with a dedicated nearby test shop.

## Debugging checklist

Stuck ACCEPTED → check transition fired? Missing refund → consumer DLQ?
(look for undefined-function crashes / CrossDomainWriteException in logs).
Wrong amounts → verify per-stage shares against OrderCharges AFTER partial-cancel
update.
