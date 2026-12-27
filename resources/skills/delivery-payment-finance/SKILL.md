# Delivery App — Payment & Finance Skill

Complete reference for payments, wallets, financial policies, cancellation matrix, GST, settlements, refunds, withdrawals, and driver payouts.

---

## 1. Wallet System A (Single Wallet Architecture)

All wallet operations use **one system** — no dual-wallet architecture. System B (`Wallet` table) was fully migrated to System A.

### Storage

| Entity | Field | Description |
|--------|-------|-------------|
| `User` | `walletBalance` | Platform (userId=1), customers, drivers |
| `Shop` | `walletBalance` | Shop balances |
| `WalletTransaction` | (table) | Full audit trail with userId, shopId, amount, type, referenceType, referenceId |

### Platform User

- Platform user ID = `1` (MASTER_ADMIN)
- Used for all platform revenue credits/debits
- All money movement uses `tx.user.update({walletBalance: {increment/decrement}})` + `tx.walletTransaction.create()`

### Atomic Updates

All wallet operations happen within Prisma `$transaction` — no orphaned legs. Atomic increments via `walletBalance: { increment: N }` (no race conditions).

### WalletTransaction Types

| `type` | Meaning |
|--------|---------|
| `CREDIT` | Funds added to wallet |
| `DEBIT` | Funds deducted from wallet |
| `LIABILITY` | Platform liability entry (e.g., commission lost) |

### Reference Types

`referenceType` values used across the system:
`CANCEL_REFUND`, `CANCEL_DRIVER_COMP`, `CANCEL_PLATFORM_FEE`, `CANCEL_SHOP_PENALTY`, `CANCEL_ROLLBACK`, `SHOP_CANCEL_REFUND`, `SHOP_CANCEL_DRIVER`, `SHOP_CANCEL_COMMISSION`, `SHOP_CANCEL_ROLLBACK`, `SHOP_OWNER_CANCEL_REFUND`, `SHOP_OWNER_CANCEL_DRIVER`, `SHOP_OWNER_CANCEL_PENALTY`, `PARTIAL_CANCEL_REFUND`, `PARTIAL_CANCEL_COMMISSION_LOST`, `DELIVERY_REFUND`, `REFUND_CLAWBACK`, `REFUND_DEBIT`, `DRIVER_PAYOUT`

---

## 2. Payment Gateways

### Files

| File | Path |
|------|------|
| Payment gateway service | `lib/backend/payment/payment-gateway.service.js` |
| Invoice service | `lib/backend/payment/invoice.service.js` |
| Driver payout service | `lib/backend/payment/driver.payout.service.js` |

### Gateway Abstraction

Two gateway classes implement the same interface:

```js
createPaymentOrder(orderId, amount, customer) → { success, paymentOrderId, paymentSessionId, gatewayUrl }
createPayout(recipient, amount, referenceId) → { success, gatewayRef }
createRefund(paymentId, amount, referenceId) → { success, gatewayRef }
verifyWebhook(payload, signature, rawBody) → boolean
```

### CashfreeGateway

- `createPaymentOrder` — logs + returns mock order (CF-ORDER-{timestamp})
- `verifyWebhook` — HMAC-SHA256 with `CASHFREE_WEBHOOK_SECRET`, `crypto.timingSafeEqual`
- Falls back to `this.config.webhookSecret` then `process.env.CASHFREE_WEBHOOK_SECRET`
- Rejects with `false` if no secret configured (critical fix from Phase 5b)

### RazorpayGateway

- `createPaymentOrder` — logs + returns mock order (RZ-ORDER-{timestamp})
- `verifyWebhook` — HMAC-SHA256 with `RAZORPAY_WEBHOOK_SECRET`, `crypto.timingSafeEqual`
- Falls back to `this.config.webhookSecret` then `process.env.RAZORPAY_WEBHOOK_SECRET`
- Rejects with `false` if no secret configured

### Payment Intent (createPaymentIntent)

```js
createPaymentIntent(orderId, amount, customerEmail, provider, userId)
```

1. Validates amount (> 0, not NaN)
2. Gets active gateway from `PaymentGatewayConfig` table (`getActiveGateway`)
3. Calls `gateway.createPaymentOrder()`
4. Creates `Payment` record with status `CREATED`, linked via `orderGroupId`

### Webhook Handler (handleWebhook)

```js
handleWebhook(provider, payload, signature, rawBody)
```

Flow:
1. Verify webhook signature (HMAC-SHA256)
2. Deduplicate via `ProcessedEvent` (unique `eventId` + `consumerName`)
3. Route to `handlePaymentSuccess` or `handlePaymentFailure`
4. `handlePaymentSuccess` — atomically update payment status from `CREATED` → `CAPTURED`, update orders to `ACCEPTED`
5. `handlePaymentFailure` — atomically update payment status to `FAILED`

### Refund (processRefund)

```js
processRefund(orderId, amount)
```

1. Validate refund amount
2. Find latest `CAPTURED` payment for the orderGroupId
3. Check `totalRefunded + amount <= payment.amount`
4. Idempotent update: `CREATED` → `REFUNDING`
5. Call `gateway.createRefund()`
6. Update payment: increment `refundedAmount`, set `REFUNDED` if fully refunded
7. **Clawback logic**: Try to debit from shop wallet first, fallback to platform wallet (userId=1)

### Payout Queue (queuePayout / processPayout)

- `queuePayout(data)` — creates `PayoutQueue` record with status `QUEUED`
- `processPayout(payoutId)` — processes payout in transaction:
  1. Checks payout exists and is `QUEUED`
  2. Sets status to `PROCESSING`
  3. Calls `gateway.createPayout()`
  4. On success: sets `SUCCESS`, debits shop wallet
  5. On failure: sets `FAILED`
- `processScheduledPayouts()` — processes all `QUEUED` payouts
- `getWalletPayouts(walletType, walletId)` — gets payout history (last 50)

### Payout Routes (`routes/payout.routes.js`)

| Route | Method | Auth | Action |
|-------|--------|------|--------|
| `/api/admin/payout/config` | GET | admin 80+ | List gateway configs |
| `/api/admin/payout/config/:provider` | PUT | admin 80+ | Upsert gateway config |
| `/api/admin/payout/queue` | POST | finance.execute | Queue payout |
| `/api/admin/payout/process/:id` | POST | finance.execute | Process specific payout |
| `/api/admin/payout/queue` | GET | finance.view | List payout queue |
| `/api/admin/payout/auto-settle` | POST | finance.execute | Process all scheduled payouts |
| `/api/admin/payout/batch/shops` | POST | finance.execute | Batch settle all shops (with idempotency lock, 60s cooldown) |
| `/api/admin/payout/wallet/:ownerType/:ownerId` | POST | finance.execute | Withdraw from wallet to payout |
| `/api/admin/payout/wallet/:ownerType/:ownerId` | GET | finance.view | Payout history |

### Invoice Service (`payment/invoice.service.js`)

- Generates A4 PDF invoices using `pdfkit`
- Invoice path: `lib/backend/invoices/{year}/{month}/{userId}_{orderId}_{productId}.pdf`
- Invoice number format: `INV-{orderId}-{counter}`
- Includes: customer info, restaurant info, delivery partner, items table, subtotal/delivery/tax/discount, total
- Stores invoice metadata to `FinancialPolicy` table (key: `invoice:{orderId}:{invoiceNumber}`)
- Currency: `Rs.` (Indian Rupees)

### Driver Payout Service (`payment/driver.payout.service.js`)

- Scheduled driver payouts (checks hourly, processes weekly/Mondays)
- Finds eligible drivers (not SUSPENDED) with sufficient balance
- Debits full wallet balance, creates `WalletTransaction` with `DRIVER_PAYOUT` reference
- Emits `payout_processed` socket event to admin room
- Batch size: 50, max per run: 200

---

## 3. Financial Policies

### FinancialPolicy Table

Key-value JSON store for global financial configurations:

| Field | Type | Description |
|-------|------|-------------|
| `key` | String (unique) | Policy key |
| `value` | Json | Policy value |
| `version` | Int | Auto-incremented on update |
| `updatedBy` | Int | Admin user ID |

Known policy keys used across the codebase: `invoice:*`, `pricing_snapshot:*`, `refund_approval:*`, `driver_earning:*`, `payment_link:*`, `assignment_token:*`, `merchant_settlement_policy:*`, `merchant_reserve_hold:*`, `runtime_circuit:*`, `runtime_slo:*`, `runtime_incident:*`, `recovery_policy:*`, `region:*`, `release_bundle:*`, `release_manifest:*`, `readiness_review:*`, `billing_cycle:*`, `usage_ledger:*`, `journal:*`, `credit_adjustment:*`, `route_plan_version:*`, `assignment_group:*`, `route_stop:*`, `route_plan_pointer:*`, and many more (47 documented substitute models).

### ShopFinancialPolicy Table

Per-shop financial policy overrides:

| Field | Type | Description |
|-------|------|-------------|
| `shopId` | Int (unique) | Shop ID |
| `commissionPercent` | Float | Override commission % |
| `commissionFixed` | Float | Override fixed commission |
| `packageFeeOwner` | String | `SHOP` or `PLATFORM` |
| `packageFeeAmount` | Float | Package fee amount |
| `useGlobalPackaging` | Boolean | Whether to use global packaging config |
| `settlementCycle` | String | `DAILY` / `WEEKLY` / `MONTHLY` |

### Global Default Policies

```js
{
  commission: { defaultPercent: 10, defaultFixed: 0, gstOnCommission: true },
  delivery: { gstRate: 5, cgstRate: 2.5, sgstRate: 2.5 },
  platformFee: { defaultAmount: 3, gstRate: 18, cgstRate: 9, sgstRate: 9 },
  packaging: { defaultOwner: 'SHOP', defaultAmount: 2, gstRate: 5, cgstRate: 2.5, sgstRate: 2.5, refundOnCancel: 'FULL' },
  settlement: { cycle: 'DAILY', autoSettleShops: true, autoSettleDrivers: true },
  cancellation: { policy: 'MATRIX', defaultRefundMode: 'FULL' },
}
```

### Policy Routes (`controllers/finance/finance.policy.routes.js`)

| Route | Method | Auth | Action |
|-------|--------|------|--------|
| `/api/admin/finance/policies` | GET | finance.view | Get merged global + shop policies |
| `/api/admin/finance/policies/global` | PUT | finance.approve | Update global policy key |
| `/api/admin/finance/policies/shop/:shopId` | GET | finance.view | Get shop policy |
| `/api/admin/finance/policies/shop/:shopId` | PUT | finance.approve | Upsert shop policy |

---

## 4. Cancellation Matrix

### 4a. Customer Cancellation (`services/cancellation/cancellation.service.js`)

#### CancellationPolicy Table

5 stages stored in `CancellationPolicy` table with `name @unique`:

| Stage | driverPct | shopPct | keepPf | commissionPct | refundGst |
|-------|-----------|---------|--------|--------------|-----------|
| BEFORE_ACCEPT | 0 | 0 | false | 0 | true |
| DRIVER_ACCEPTED | 0.25 | 0.20 | true | 0.5 | true |
| PREPARING | 0.30 | 0.50 | true | 0.5 | true |
| PICKED_UP | 0.50 | 0.80 | true | 0.5 | true |
| DELIVERED | 1.0 | 1.0 | true | 1.0 | false |

#### Settlement Calculations (executeSettlement)

```js
driverShare = deliveryFee * driverPct
shopShare = subtotal * shopPct
pfShare = keepPf ? platformFee : 0
commissionShare = commission * commissionPct
gstKeptByPlatform = refundGst ? 0 : gstFee
platformKept = pfShare + commissionShare + gstKeptByPlatform
customerGets = totalPrice - (driverShare + shopShare + pfShare + commissionShare + gstKeptByPlatform)
```

**Proportional capping**: If `customerGets < 0 && totalDistributed > 0`, all shares are proportionally reduced so `customerGets = 0`.

#### Settlement Lifecycle

1. `executeSettlement(order, stage)` — Creates `CancellationSettlement` record (findFirst + create/update)
2. `commitSettlement(settlementId)` — Executes wallet operations:
   - Platform kept → credit to userId=1
   - Customer refund → credit to `order.userId`
   - Driver comp → credit to `deliveryPerson.userId`
   - Shop penalty → debit from `shop.walletBalance`, credit to userId=1
   - Status → `COMMITTED`
3. `rollbackSettlement(settlementId)` — Reverses all wallet operations with `safeDecrement` pattern

#### Cancellation Routes (`routes/cancellation.routes.js`)

| Route | Method | Auth | Action |
|-------|--------|------|--------|
| `/api/admin/cancellation/seed` | POST | admin 80+ | Seed default policies |
| `/api/admin/cancellation/policies` | GET | finance.view | List policies |
| `/api/admin/cancellation/policies/:name` | PUT | admin 80+ | Upsert policy |
| `/api/admin/cancellation/wallets` | GET | finance.view | All wallet balances (System A) |
| `/api/admin/cancellation/wallets/holds` | GET | finance.view | Wallet holds/available summary |
| `/api/admin/cancellation/wallets/:id` | GET | finance.view | Single wallet + transactions |
| `/api/admin/cancellation/matrix` | GET | finance.view | Policy matrix |
| `/api/admin/cancellation/settle/:orderId` | POST | finance.execute | Execute settlement |
| `/api/admin/cancellation/settle/:orderId/commit` | POST | finance.execute | Commit settlement |
| `/api/admin/cancellation/settle/:orderId/rollback` | POST | finance.execute | Rollback settlement |
| `/api/admin/cancellation/settlements` | GET | finance.view | List settlements |
| `/api/admin/cancellation/settlements/:orderId` | GET | finance.view | Single settlement |
| `/api/admin/cancellation/reconciliation` | GET | finance.audit_view | Reconciliation report |
| `/api/admin/cancellation/check/:orderId` | GET | finance.audit_view | Balance check |
| `/api/admin/cancellation/invoice/:orderId` | GET | finance.audit_view | Download cancellation invoice PDF |

### 4b. Shop Cancellation (`services/cancellation/shop-cancellation.service.js`)

#### ShopCancellationPolicy

Default policies per stage (shopId=0 serves as global defaults):

| Stage | refundMode | refundPct | driverMode | driverAmount | penaltyMode | penaltyAmount | commissionMode | commissionPct |
|-------|-----------|-----------|-----------|-------------|------------|--------------|---------------|-------------|
| RECEIVED | FULL | 100 | NONE | 0 | OFF | 0 | NONE | 0 |
| ACCEPTED | FULL | 100 | FIXED | 20 | FIXED | 50 | PARTIAL | 50 |
| PREPARING | FULL | 100 | FIXED | 30 | FIXED | 100 | PARTIAL | 50 |
| READY | FULL | 100 | FIXED | 40 | PERCENT | 10% (max 200) | PARTIAL | 50 |
| PICKED_UP | PARTIAL | 50 | FIXED | 50 | FIXED | 200 | PARTIAL | 50 |

#### Settlement Calculations (executeSettlement)

```
refund = calcRefund(totalPrice, mode, pct, maxCap)
driverComp = calcDriverComp(deliveryFee, distance, mode, amount, rateKm, cap)
shopPenalty = calcPenalty(subtotal, mode, amount, pct, maxCap, cancelCount, escalation)
platformComp = calcCommission(commission, mode, pct)
```

#### ShopCancellationSettlement commitSettlement

1. Refund customer → `user.walletBalance` CREDIT
2. Driver comp → `deliveryPerson.userId` wallet CREDIT
3. Shop penalty → debit from `shop.walletBalance`
4. Platform kept → credit to userId=1
5. Status → `COMMITTED`

#### Shop Cancellation Routes (`routes/shop-cancellation.routes.js`)

| Route | Method | Auth | Action |
|-------|--------|------|--------|
| `/api/admin/shop-cancellation/seed` | POST | admin 80+ | Seed policies |
| `/api/admin/shop-cancellation/policies` | GET | finance.view | List policies |
| `/api/admin/shop-cancellation/policies/:shopId` | PUT | admin 80+ | Upsert shop policy |
| `/api/admin/shop-cancellation/matrix` | GET | finance.view | Policy matrix |
| `/api/admin/shop-cancellation/settle/:orderId` | POST | finance.execute | Execute settlement |
| `/api/admin/shop-cancellation/settle/:orderId/commit` | POST | admin 80+ | Commit settlement |
| `/api/admin/shop-cancellation/settle/:orderId/rollback` | POST | admin 80+ | Rollback settlement |
| `/api/admin/shop-cancellation/settlements` | GET | finance.view | List settlements |
| `/api/admin/shop-cancellation/settlements/:orderId` | GET | finance.view | Single settlement |
| `/api/admin/shop-cancellation/audit` | GET | finance.audit_view | Audit log |
| `/api/admin/shop-cancellation/audit/:shopId` | GET | finance.audit_view | Shop-specific audit |
| `/api/admin/shop-cancellation/reconciliation` | GET | finance.audit_view | Reconciliation |
| `/api/admin/shop-cancellation/check/:orderId` | GET | finance.audit_view | Balance check |

### 4c. Shop-Owner Cancellation (`services/cancellation/shop-owner-cancellation.service.js`)

#### Penalty Matrix

| Stage | Penalty | Description |
|-------|---------|-------------|
| RECEIVED | 0% | No penalty |
| ACCEPTED | 10% | 10% of cancelled item value |
| PREPARING | 25% | 25% of cancelled item value |
| READY | 50% | 50% of cancelled item value |
| PICKED_UP | 75% | 75% of cancelled item value |
| DELIVERED | 0% | Cannot cancel |

#### Escalation

Multiplier based on shop cancel count (from config `cancellation.escalationThresholds`).

#### cancelItem(shopId, orderId, itemId, reason, stage)

1. Verifies shop owns the order
2. Gets penalty matrix + escalation multiplier
3. Checks if shop is `BLOCKED` (too many cancellations)
4. Calculates: `basePenalty = itemValue * penaltyPct / 100`, `penalty = basePenalty * multiplier`
5. Resolves driver userId via `DeliveryProfile`
6. Marks item as cancelled (`orderItem.isCancelled = true`)
7. In transaction: credits customer refund, credits driver comp, debits shop penalty, credits platform
8. Updates order totals proportionally

#### Shop Owner Cancellation Routes (`routes/shop-owner-cancellation.routes.js`)

| Route | Method | Auth | Action |
|-------|--------|------|--------|
| `/api/shop/cancellation/matrix` | GET | shop owner | View penalty matrix |
| `/api/shop/cancellation/dashboard` | GET | shop owner | Cancel stats dashboard |
| `/api/shop/orders` | GET | shop owner | Shop's orders with items |
| `/api/shop/cancellation/cancel` | POST | shop owner | Cancel single item |
| `/api/shop/cancellation/history` | GET | shop owner | Cancellation history |
| `/api/shop/cancellation/escalation` | GET | shop owner | Escalation thresholds |

### 4d. Partial Cancellation (`services/cancellation/partial-cancellation.service.js`)

#### cancelItems(orderId, itemCancellations, options)

1. Validates order is not DELIVERED or CANCELLED
2. Marks items as cancelled (orderItem)
3. Recalculates order: proportional tax, full delivery fee kept by driver
4. Creates `PartialCancellationSettlement`
5. In transaction: restocks inventory, debits shop wallet for refund obligation, credits customer, logs commission lost
6. Sets order status to `PARTIALLY_CANCELLED` or `CANCELLED` (if all items cancelled)

#### cancelMultiShopItems(orderGroupId, shopCancellations)

Handles per-shop cancellation within an order group.

#### Partial Cancellation Routes (`routes/partial-cancellation.routes.js`)

| Route | Method | Auth | Action |
|-------|--------|------|--------|
| `/api/orders/:orderId/cancel-items` | POST | orders.edit | Partial cancel single order |
| `/api/orders/group/:groupId/cancel-items` | POST | orders.edit | Multi-shop partial cancel |
| `/api/orders/:orderId/cancel-items` | GET | view | Partial cancel history |

### 4e. Cancellation Invoice (`services/cancellation/invoice.service.js`)

- Generates A4 PDF cancellation invoices
- Path: `lib/backend/invoices/cancellations/CANCEL_{orderId}_{creditNote}.pdf`
- Credit note format: `CN-{base36 counter}`
- Red-themed header, lists cancelled items, delivered items (if partial), refund summary (customer refund, driver comp, shop penalty, platform commission loss)
- Footer: "All amounts are internal ledger entries"

---

## 5. Financial Settlement

### OrderSettlement Model

Linked to orders for settlement tracking. Not directly used in cancellation flows (dedicated cancellation settlement models instead).

### Settlement Service (`finance/settlement.service.js`)

#### reconcilePostAssignment(orderGroupId)

1. Fetches order group with orders, shops, delivery person
2. Parses `pricingSnapshot` JSON
3. Calculates actual route distance using Haversine formula between shop coordinates
4. **Customer Friendly Policy A**: If actual cost < estimated delivery, refunds difference to customer wallet. If actual > estimate, platform absorbs cost.
5. Updates `orderGroup.finalPricingSnapshot`, `driverCompensation`, `platformDeliveryCost`

### Batch Closer Service (`finance/batch.closer.service.js`)

#### closeEligibleBatches()

1. Finds all `MerchantSettlementBatch` with status `OPEN`
2. For each: finds active `MerchantSettlementPolicy`, calculates:
   - `grossRevenue` = batch.grossRevenue
   - `reserveHeld` = active `MerchantReserveHold` aggregate
   - `chargebackRisk` = 0 (placeholder)
   - `previousReversals` = 0 (placeholder)
   - `eligibleAmount` = netPayout - refundsPending - chargebackRisk - previousReversals
3. Creates `MerchantSettlementEligibility` snapshot
4. Updates batch status to `READY_FOR_SETTLEMENT`
5. Emits `MERCHANT_SETTLEMENT_ELIGIBILITY_CALCULATED` event via outbox

---

## 6. Pricing Service

Based on `pricing.service.js` (part of the services layer):

### generateSnapshot()

Creates `pricingSnapshot` JSON for an order, including:
- `itemTotal` — sum of all item prices * quantities
- `estimatedDelivery` — estimated delivery fee based on distance
- `platformFee` — configurable (default ₹3)
- `packageFee` — configurable (default ₹2)
- `gstFee` — calculated per item based on GST rates
- `pricingVersion` — version number for tracking

### Fee Structure (from `app-settings.json` `shop` namespace)

| Fee | Default | Description |
|-----|---------|-------------|
| `platformFee` | ₹3 | Platform fee per order |
| `deliveryPerKmFee` | ₹5 | Per-km delivery charge |
| `shopPackageFee` | ₹2 | Packaging fee per order |

### Delivery Tiers

| Distance | Fee |
|----------|-----|
| 0-1 km | ₹20 |
| 1-2 km | ₹35 |
| 2-3 km | ₹45 |
| 3-5 km | ₹65 |
| 5-8 km | ₹80 |

---

## 7. GST Configuration

### Tax Service (`services/tax/tax.service.js`)

Resolution order (highest priority wins):
1. Product-level `TaxAssignment` (entityType: 'product')
2. Category-level `TaxAssignment` (entityType: 'category')
3. Selling-type-level `TaxAssignment` (entityType: 'sellingType')
4. Global default (gstRate from pricing config)

#### resolveProductTax(productId)

Walks the `TaxAssignment → TaxProfile → TaxRule` chain with 5-minute in-memory cache.

#### computeItemTax(itemTotal, taxResult)

Returns: `{ cgstAmount, sgstAmount, igstAmount, cessAmount, totalTax, cgstRate, sgstRate, igstRate }`

#### createTaxLedgerRecords(orderId, itemsWithTax)

Creates `TaxLedger` records for each item with per-tax-type amounts.

### TaxAssignment Model

| Field | Description |
|-------|-------------|
| `entityType` | `product`, `category`, `sellingType` |
| `entityId` | ID of the entity |
| `profileId` | References `TaxProfile` |
| `priority` | Higher priority wins |

### TaxProfile → TaxRule Chain

`TaxProfile` links to `TaxRule` which defines:
- `cgstRate`, `sgstRate`, `igstRate`, `cessRate`
- `hsnCode`, `taxType`, `isExempt`

### GST Rates by Selling Type

| Selling Type | GST Rate |
|-------------|----------|
| Vegetarian > Veg Fresh | 0% |
| Vegetarian > Veg Dishes | 5% |
| Non-Vegetarian > Fresh | 0% |
| Non-Vegetarian > Live | 0% |
| Non-Vegetarian > Dishes | 5% |

### GST Rate Overrides

- Non-Vegetarian > Dishes > Reptiles: 0%
- Non-Vegetarian > Dishes > Amphibians: 0%
- Vegetarian > Veg Fresh > Oils & Extracts: 5%

### GTIN/HSN

HSN codes are optional on products; if present, they appear in TaxLedger records.

---

## 8. Finance Service (`services/finance/finance.service.js`)

### State Machines

#### RefundRequest States

```
REQUESTED → UNDER_REVIEW → APPROVED → EXECUTING → COMPLETED
                                                → FAILED
         → REJECTED
```

#### WithdrawalRequest States

```
REQUESTED → UNDER_REVIEW → APPROVED → PROCESSING → PAID
                                                → FAILED
         → REJECTED
```

### Refund Lifecycle (transitionRefundState)

1. Validates state transition (allowedNextStates check)
2. For APPROVED/EXECUTING: verifies refund amount <= captured payment amount
3. For EXECUTING: calls `PaymentGatewayAdapter.processLedgerTransaction` (CREDIT to user wallet)
4. On duplicate: returns with `isDuplicate` flag, sets status to COMPLETED
5. On failure: sets status to FAILED
6. Publishes audit events + telemetry

### Withdrawal Lifecycle (transitionWithdrawalState)

1. Validates state transition
2. For APPROVED/PROCESSING: verifies withdrawal amount <= available balance
3. For PROCESSING: calls `PaymentGatewayAdapter.processLedgerTransaction` (DEBIT from user/shop wallet)
4. On success: sets PAID
5. On failure: sets FAILED
6. Publishes audit events + telemetry

### Financial Aggregates (getFinancialAggregates)

Returns totalDebits, totalCredits, transactionCount within a date range from `WalletTransaction` records.

### Finance Routes (`controllers/finance/finance.routes.js`)

| Route | Method | Auth | Idempotency | Action |
|-------|--------|------|-------------|--------|
| `/api/admin/finance/refunds` | GET | finance.view | — | List refunds |
| `/api/admin/finance/withdrawals` | GET | finance.view | — | List withdrawals |
| `/api/admin/finance/settlements` | GET | finance.view | — | Settlement aggregates |
| `/api/admin/finance/refunds/:id/approve` | PUT | finance.approve | Yes | Approve refund |
| `/api/admin/finance/refunds/:id/reject` | PUT | finance.approve | Yes | Reject refund |
| `/api/admin/finance/refunds/:id/execute` | PUT | finance.execute | Yes | Execute refund |
| `/api/admin/finance/withdrawals/:id/approve` | PUT | finance.approve | Yes | Approve withdrawal |
| `/api/admin/finance/withdrawals/:id/reject` | PUT | finance.approve | Yes | Reject withdrawal |
| `/api/admin/finance/withdrawals/:id/process` | PUT | finance.execute | Yes | Process withdrawal |

### Finance Controller (`controllers/finance/finance.controller.js`)

- `getRefunds` — paginated, searchable, filterable by status/date, sortable by amount/date
- `processRefundState` — transitions refund state, records audit
- `getWithdrawals` — paginated, searchable, filterable by status/date
- `processWithdrawalState` — transitions withdrawal state, records audit
- `getSettlements` — 30-day financial aggregates

---

## 9. Shop Balance Service (`services/finance/shop-balance.service.js`)

### Functions

| Function | Description |
|----------|-------------|
| `getShopBalance(shopId)` | Returns balance, threshold, negative days, auto-deduct %, status |
| `adjustBalance(shopId, delta, reason, referenceId)` | Atomically adjusts shop wallet, auto-suspends if balance < threshold, logs to `ShopBalanceLog` |
| `autoDeduct(shopId, orderId, availableAmount)` | Deducts % of available amount to cover negative balance |
| `checkAndSuspend()` | Suspends shops with negative balance exceeding threshold days |
| `topUp(shopId, amount, referenceId)` | Credits shop, auto-unsuspends if balance >= 0 |
| `setThreshold(shopId, threshold)` | Sets negative balance threshold (must be negative) |
| `setAutoDeductPct(shopId, pct)` | Sets auto-deduction percentage (0-100) |

### Shop Balance Thresholds

- `DEFAULT_THRESHOLD` from config `finance.shopBalanceThreshold`
- `SUSPEND_AFTER_DAYS` from config `finance.shopSuspendAfterDays`
- Shop can have custom `negativeThreshold` per record
- Auto-suspension reasons: `BALANCE_CRITICAL`, `NEGATIVE_BALANCE`

---

## 10. Unit Tests

| Test File | What it tests | Count |
|-----------|--------------|-------|
| `tests/unit/finance.test.js` | FinanceService state machines, refund lifecycle, withdrawal lifecycle, financial aggregates | 13 |
| `tests/unit/cancellation.test.js` | Cancellation.service: policy seed, get, settlement calc, commit, rollback, checkBalances, proportional capping | 20 |
| `tests/unit/shop-cancellation.test.js` | ShopCancellation: policy, settlement, commit, rollback, escalation, penalty calc | 19 |
| `tests/unit/partial-cancellation.test.js` | Partial cancel: single item, multi-item, multi-shop, inventory restock | 7 |
| `tests/unit/payment-gateway.test.js` | Cashfree/Razorpay createPaymentOrder, verifyWebhook, HMAC validation | 8 |
| `tests/unit/pricing.test.js` | Pricing service: generateSnapshot, itemTotal, fees, GST, pricingVersion | 21 |
| `tests/unit/shop-balance.test.js` | Shop balance: get, adjust, autoDeduct, checkAndSuspend, topUp, setThreshold | 15 |
| `tests/unit/wallet.test.js` | Wallet service (System B — orphaned, no production callers) | 14 |
| `tests/unit/settlement.engine.test.js` | calcGst paise-invariant, settleOrder ledger-balance contract, advisory lock, idempotent skip | 29 |
| `tests/unit/fee-distribution.test.js` | Penny-split, grossAmount, per-product GST | 18 |
| `tests/unit/financial-policy-store.test.js` | KV-store CRUD, transaction scoping | 10 |
| `tests/unit/cancellation-matrix.test.js` | Per-stage refunds, idempotent settlements | 22 |
| `tests/unit/order-lifecycle.engine.test.js` | State machine, 16 statuses + transitions | 16 |
| `tests/unit/reconciliation.engine.test.js` | Billing reconciliation | 10 |
| `tests/unit/batch-closer.test.js` | Payout-frequency age gate, malformed-policy JSON guard | 4 |
| `tests/unit/refund-finance-consumer.test.js` | Refund finance consumer: recordAudit, envelope emission | — |
| `tests/unit/admin-auth.test.js` | Auth routes: content assertions for finance_schema, recordAudit, canCancel, etc. | 49+ finance content |

Full backend unit suite: **1565 passing / 0 failing**.

---

## 11. E2E Tests

E2E scenarios that test payment/finance flows:

| Scenario | Focus |
|----------|-------|
| Scenario 13 | Payment gateway flow — create order, capture, refund |
| Scenario 17 | Cancellation settlement — execute, commit, rollback |
| Scenario 26 | Wallet operations — credit, debit, balance check |
| Scenario 32 | Financial policy CRUD — global and per-shop |
| Scenario 34 | Driver payout processing |
| Scenario 35 | Withdrawal request lifecycle |
| Scenario 36 | Financial reconciliation |

---

## 12. Domain Ownership & Cross-Domain Write Protection

All money-movement writes (wallet, settlement, refund, payout) are protected by the **domain ownership** extension (`lib/backend/prisma.ownership.js`). Finance and security targets are force-promoted to `SOFT_BLOCK` regardless of `OWNERSHIP_ENFORCEMENT_MODE`.

### `runWithContext` Pattern

Every wallet/settlement/refund/payout `$transaction` MUST be wrapped:

```js
const { runWithContext } = require('../../context.provider');

await runWithContext({ executionDomain: 'finance_schema', emergencyOverride: true }, async () => {
  await prisma.$transaction([...]);
});
```

- `executionDomain: 'finance_schema'` — authorizes writes to finance/security targets
- `emergencyOverride: true` — overrides SOFT_BLOCK for P0/P1 domains
- Bare `prisma.$transaction([...])` without this wrap throws `CrossDomainWriteException` in ENFORCE mode

**Applies to**: `cancellation.service.js`, `shop-cancellation.service.js`, `shop-owner-cancellation.service.js`, `partial-cancellation.service.js`, `admin.wallet.routes.js`, `admin.driver-fleet.routes.js`, `payment-gateway.service.js`, `fee-distribution.engine.js`, `settlement.platform.consumer.js`, `refund.finance.consumer.js`, `payout.routes.js`, `batch.closer.service.js`, `admin.finance.routes.js`, `admin.users.routes.js` (POST /merge), `driver_assignment.service.js` (penalty debit), `payment_gateway.adapter.js`, `TransactionManager.js`, `AuthRepository.js`.

### `recordAudit` Pattern

All money-movement endpoints MUST call `recordAudit()` (not raw `tx.auditLog.create`):

```js
const { recordAudit } = require('../audit.service');

recordAudit({
  action: 'WITHDRAWAL_APPROVED',
  actorId: req.user.id,
  resourceType: 'WithdrawalRequest',
  resourceId: payoutId,
  details: { amount, method }
});
```

**Applies to**: all wallet endpoints in `admin.wallet.routes.js`, `admin.driver-fleet.routes.js`, `admin.users.routes.js`, `shop-cancellation.service.js`, `shop-owner-cancellation.service.js`, `settlement.platform.consumer.js`, `refund.finance.consumer.js`.

### Penny-Split Invariant

GST is split using paise-based integer arithmetic to avoid rounding drift:

```js
const totalPaise = Math.round(totalGst * 100);
const halfPaise = Math.floor(totalPaise / 2);
const cgst = halfPaise / 100;
const sgst = (totalPaise - halfPaise) / 100;
// cgst + sgst === totalGst (always, even for odd paise)
```

**Invariants**:
- `net + gst === gross` (per component)
- `cgst + sgst === totalGst` (per component)
- Applied in: `settlement.engine.js`, `fee-distribution.engine.js`, `gst-allocation.engine.js`, `pricing.service.js`, `checkout-pricing.engine.js`

### `calcGstInclusive`

Defined in `lib/backend/services/finance/fee-distribution.engine.js`. Computes CGST/SGST from a gross amount (inclusive GST):

```js
function calcGstInclusive(grossAmount, gstRate) {
  // Returns { cgst, sgst, gst } where cgst + sgst === gst and net + gst === gross
}
```

**Critical**: `splitGstInclusive` was an undefined alias — always use `calcGstInclusive`.

---

## 13. Cross-Reference
|--------------|-----------|
| `delivery-api-mastery` | Complete API reference for all finance/payment endpoints with RBAC actions and rate limits |
| `delivery-backend-core` | Event system (outbox events for settlements), service layer patterns, domain model for OrderSettlement |
| `delivery-test-engineer` | E2E test scenarios for payment/finance flows, helper API, test patterns |
| `delivery-test-control` | Action-oriented control for running/fixing finance test scenarios |
| `delivery-flow-validator` | Validates complete order-to-settlement flow, including payment capture, cancellation, and financial reconciliation |
| `delivery-domain-ownership` | Prisma domain-ownership enforcement, runWithContext pattern, finance_schema context |
| `delivery-penny-split-gst` | Money-rounding invariants, paise-based GST split, net+gst=gross |
