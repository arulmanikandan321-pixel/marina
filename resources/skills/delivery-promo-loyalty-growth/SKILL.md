---
name: delivery-promo-loyalty-growth
description: Growth domain of the Delivery App — promo codes (validation, TOCTOU row-locking, per-user limits), loyalty points (award on DELIVERED, redeem in $transaction with min-points guard), subscriptions/achievements, and the analytics_schema models they live in. Use when touching promo redemption, coupon abuse prevention, loyalty wallets, referral bonuses, or subscription billing.
license: MIT
metadata:
  category: delivery-app
  domain: commerce
---

# Promo / Loyalty / Growth

## Promo codes (analytics_schema: PromoCode, PromoCodeUsage)

Redemption path (order placement):
- **TOCTOU lock (C-1):** when `maxUses` or `perUserLimit` is set, the PromoCode
  row is locked `FOR UPDATE` inside the placement `$transaction` so concurrent
  redemptions serialize. Unbounded promos skip the lock deliberately.
  There is NO `@@unique([promoId,userId])` — don't rely on a constraint that
  doesn't exist.
- **Parse failures throw (C-8)** — malformed `discountValue` must never silently
  become ₹0 discount while still burning a usage.
- Scope: SHOP_OWNER-created codes are forced `isGlobal:false` + shopId-scoped;
  global codes require MASTER/SUPER admin.
- Client sends `appliedPromoCode` from `promoProvider` (C-11) — backend
  recalculates authoritatively; drift checks are defense-in-depth only.

## Loyalty points (LoyaltyTier/LoyaltyPoints/LoyaltyTransaction)

`loyalty.service.js`:
- `awardPointsForOrder` — only on DELIVERED, points>0; creates missing balance
  row + LIABILITY walletTransaction (non-cash ledger entry); DB errors are
  swallowed by design (awarding must not break order flow).
- `redeemPoints` — validates positive amount, sufficient balance, ≥
  `minPointsRedemption`; runs in `$transaction` decrementing balance and
  returning the discount for pricing. Non-Insufficient errors → 500.
- Points LIABILITY rows carry no walletBalance mutation — don't "fix" the
  missing increment.

## Referrals

`AuthRepository.giveReferralBonus` — array-form `$transaction`: user wallet
increment + CREDIT walletTransaction (writes NO referenceType — E2E scenario 60
matches by description). Referral code generation on demand if seed lacks one.

## Subscriptions & achievements

SubscriptionPlan/UserSubscription/SubscriptionInvoice + Achievement/
UserAchievement live in analytics_schema; CRM rewards grant via interactive
transaction wrapped finance_schema (CRM-REWARD).

## Abuse-prevention posture

| Vector | Guard |
|--------|-------|
| Coupon farming | maxUses/perUserLimit + FOR UPDATE serialization |
| Stacked promos | single appliedPromoCode per order |
| Referral farming | one bonus per new verified user; risk engine flags multi-account signals |
| Loyalty inflation | points awarded only on terminal DELIVERED (not on cancel paths) |

## Tests
`promo-routes.test.js` (13), `loyalty.service.test.js` (12),
E2E scenarios 59–60. Proxyquire stub keys must match real requires:
`'./prisma'`, `'./audit.service'` (NOT `'../prisma'`) — module-relative!
