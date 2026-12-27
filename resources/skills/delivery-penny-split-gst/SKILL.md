---
name: delivery-penny-split-gst
description: Money-rounding invariants of the Delivery App — the paise-based integer GST split (Math.floor/ceil halves), where it must be applied (settlement engine, gst-allocation, fee-distribution, pricing service, consumers), the net+gst=gross and CGST+SGST=totalGST identities, and Decimal(12,2) schema facts. Use when touching any money math, fixing 1-paise reconciliation drifts, or reviewing settlement/wallet/refund calculations.
license: MIT
metadata:
  category: delivery-app
  domain: finance
---

# Penny-Split GST & Money-Rounding Invariants

## The invariant (non-negotiable)

For every monetary amount with GST:

```
net + gst === gross          (paise-exact)
CGST + SGST === totalGst     (paise-exact)
```

Violations accumulate across 4+ fee components per order and surface as
wallet-vs-SettlementLedger mismatches (the Phase-12 ₹0.04 bug class).

## THE pattern — paise-based integer split

```js
// WRONG (old): each half rounds UP on odd paise → sum exceeds total
const cgst = Math.round(totalGst / 2 * 100) / 100;

// CORRECT:
const totalPaise = Math.round(totalGst * 100);
const halfPaise = Math.floor(totalPaise / 2);   // smaller half
const cgst = halfPaise / 100;
const sgst = (totalPaise - halfPaise) / 100;    // ceiling half
```

## Where it MUST be applied (all fixed; keep them fixed)

| File | Role |
|------|------|
| `services/settlement/settlement.engine.js` (`calcGst`) | ledger TAX rows |
| `services/pricing.service.js` | checkout pricing |
| `billing/gst-allocation.engine.js` | allocation |
| `fee-distribution.engine.js` + consumer | CGST/SGST/commission splits (3 sites) |
| `events/*finance*.consumer.js` `calcNet()` | **round gst FIRST, then derive net** so `net+gst===gross` holds after downstream splits |

## Downstream rounding rules

1. Round to paise at every component boundary; never carry floats across steps.
2. Derive `net` from rounded values (`gross - roundedGst`), never from unrounded
   intermediates (FIN-2 fix).
3. Proportional capping: when distributing refunds/shares, if
   `totalDistributed > totalPrice`, cap proportionally — never emit negative or
   over-total legs.
4. Platform fee is percentage-based: `subtotal × plat% / 100 / numShops`, not
   flat division (multi-shop mismatch H7).
5. Order numbers/suffixes use `crypto.randomBytes(4).toString('hex')` — no
   timestamp collisions.

## Schema & storage facts

- All money columns are `numeric(12,2)` (`@db.Decimal`) — verified 117/117
  live columns. Prisma returns strings for Decimal: always
  `parseFloat()`/paise-math before arithmetic.
- Wallet System A: balances live on `User.walletBalance` / `Shop.walletBalance`
  with `WalletTransaction` audit rows (platform user id = 1). Legacy `Wallet`
  table is dead — don't write to it.
- Every wallet write must be inside
  `runWithContext(finance_schema, emergencyOverride)` — see
  delivery-domain-ownership skill.

## Verification recipe

```js
// property test shape (see tests/unit/settlement.engine.test.js)
expect(cgstPaise + sgstPaise).to.equal(totalPaise);
expect(netPaise + gstPaise).to.equal(grossPaise);
```

Run odd-paise cases explicitly: ₹5.49, ₹0.01, ₹999.99. E2E order #163-style
reconciliation: sum wallet GST rows === SettlementLedger TAX row, per component.
