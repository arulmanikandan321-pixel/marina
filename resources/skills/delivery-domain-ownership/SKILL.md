---
name: delivery-domain-ownership
description: Prisma domain-ownership enforcement in the Delivery App — prisma.ownership.js extension, DOMAIN_MODELS map (10 domains), OWNERSHIP_ENFORCEMENT_MODE (OBSERVE/WARN/SOFT_BLOCK/STRICT), P0/P1 domains (system/security/finance), and the runWithContext({executionDomain:'finance_schema', emergencyOverride:true}) pattern for wallet writes. Use when hitting CrossDomainWriteException, adding money-movement transactions, or deciding which executionDomain a write needs.
license: MIT
metadata:
  category: delivery-app
  domain: backend-architecture
---

# Delivery App Domain Ownership Enforcement

## How it works

`lib/backend/prisma.ownership.js` installs a `Prisma.defineExtension` that
intercepts **all mutations** (`create/update/upsert/delete/createMany/
updateMany/deleteMany`) on `$allModels`, resolves the model's domain from
`DOMAIN_MODELS`, and compares it to the caller's `context.executionDomain`
(AsyncLocalStorage via `lib/backend/context.provider.js`).

| Mode | Behavior |
|------|----------|
| `OBSERVE` | Log only (finance still hard-blocks — see below) |
| `WARN` | WARNED_ALLOWED for commerce; finance violations still throw |
| `SOFT_BLOCK` | commerce → WARNED_ALLOWED; finance/system/security → BLOCKED_CRITICAL |
| `STRICT` | everything blocked cross-domain |

**Critical invariant:** the P0/P1 domains — `system_schema`,
`security_schema`, `finance_schema` — are force-promoted to SOFT_BLOCK
regardless of configured mode. A mismatched-domain write to WalletTransaction /
AuditLog / UserSession / OutboxEvent **throws in every mode**, even OBSERVE.
Only `emergencyOverride: true` bypasses.

## The fix pattern (used ~30× across the codebase)

Any transaction touching wallet balances, settlements, refunds, payouts, or
audit logs must run inside:

```js
const { runWithContext } = require('../context.provider');

await runWithContext(
  { executionDomain: 'finance_schema', emergencyOverride: true },
  () => prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id }, data: { walletBalance: { increment } } });
    await tx.walletTransaction.create({ ... });
  })
);
```

### Choosing a domain

| Writes touch | executionDomain |
|--------------|-----------------|
| walletBalance / walletTransaction / settlements / refunds / withdrawals / payoutQueue | `finance_schema` |
| AuditLog / SecurityEventLog / sessions / login history | `security_schema` |
| OutboxEvent / SystemSetting / idempotency | `system_schema` |
| Orders / inventory / DeliveryProfile | `operations_schema` |
| Shops / products / catalog | `commerce_schema` |

Mixed writes (e.g., order transition + settlement) → use `finance_schema` +
`emergencyOverride: true`.

## Gotchas

1. **Nested contexts REPLACE, not merge** — an inner `runWithContext` without
   `emergencyOverride` drops the outer override; same-domain writes stay OK,
   P0/P1 writes start throwing.
2. **Event consumers are auto-wrapped** — `consumer.engine.js` runs each handler
   under `runWithContext(envelope.ownerDomain)`. Don't double-wrap blindly;
   check whether your code already executes inside a consumer.
3. **Unmapped models pass through** — if a new model isn't in `DOMAIN_MODELS`,
   its writes aren't policed. Add new models to the map.
4. Violations log to `SecurityEventLog` (eventType `OWNERSHIP_VIOLATION`,
   riskScore 85) via raw SQL to avoid recursion.

## Diagnosis flow for CrossDomainWriteException

1. Read the error's model name → find its domain in `DOMAIN_MODELS`.
2. Find the enclosing `$transaction` — is it bare?
3. Wrap with the correct `runWithContext` (see table).
4. Check server logs for `[OWNERSHIP_VIOLATION]` lines — they name model + action.
