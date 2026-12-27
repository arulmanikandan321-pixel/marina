---
name: delivery-kv-financial-policy
description: The Delivery App's key-value persistence layers — data/_kv.json disk store (utils/_kv.js, Map + JSON file, no TTL) and the FinancialPolicy table as a typed key-value store for policies/config that have no dedicated model (shop balance thresholds, driver ledgers, region config). Use when adding config-backed features, deciding KV vs real table vs FinancialPolicy, debugging stale values after seed (in-memory cache), or finding where a feature's state actually lives.
license: MIT
metadata:
  category: delivery-app
  domain: backend-architecture
---

# KV Store & FinancialPolicy Patterns

## Two different stores

### 1. `_kv` — `lib/backend/utils/_kv.js`
- In-memory `Map` persisted to **`data/_kv.json`** (gitignored runtime artifact).
- **No TTL** — it is durable storage, not a cache (the Redis→NodeCache cache is
  `utils/cache.js`; don't confuse them).
- API: `get/set/upsert/findMany({ where: { key: { startsWith } } })/keys/delete`.
- **In-memory cached at boot** — after editing `_kv.json` or running a seed that
  writes it, restart the backend or changes won't be visible.
- Line-ending churn in `git status` is normal; restore via
  `git checkout -- data/_kv.json`.

### 2. `FinancialPolicy` table — the "no-model" escape hatch
When a feature needs persistent policy/state but has no Prisma model (schema is
frozen), it stores JSON blobs under namespaced keys:

```js
await prisma.financialPolicy.upsert({
  where: { key: 'shop_balance_policy_<shopId>' },
  update: { value: JSON.stringify(policy) },
  create: { key: 'shop_balance_policy_<shopId>', value: JSON.stringify(policy) },
});
```

Known residents: shop balance thresholds (`negativeThreshold`,
`autoDeductPct`), driver ledger entries (earning consumer), branch/staff/
violation records (admin shop-mgmt), region config, doc-type catalogs,
`enterprise_doc_type_catalog`, reminder configs.

## Decision guide

| Need | Use |
|------|-----|
| Cross-restart app config, admin-editable | `_kv` or `app-settings.json` namespaces |
| Per-entity policy queried by FK-ish key | `FinancialPolicy` kv |
| Relational integrity / FK constraints needed | Real table (requires schema change — frozen; escalate to lead) |
| Ephemeral caching | `utils/cache.js` (Redis→NodeCache), never `_kv` |
| Doc metadata | Driver docs → `DriverDocument`/`DriverKyc` tables; shop extended docs → `doc_ext_<shopId>_<docId>` KV keys |

## Key naming conventions (searchable prefixes)

- `doc_ext_<shopId>_<docId>` — shop extended document metas
- `shop_doc_meta_<...>` — legacy (removed routes); do not write new
- `shop_holidays_<shopId>`, `shop_balance_policy_*`, `driver_ledger_*`,
  `crm_segment_*`, `region_*`
- Always prefix-scan with `findMany({ where: { key: { startsWith } } })` —
  NOT full `_kv.keys()` scans (perf fix from the expiry-engine round).

## Gotchas

1. **Restart requirement** — `_kv` is hydrated once; seeds + manual edits need
   `node lib/backend/server.js` restart (see backend-restart-await skill).
2. **No transactions** — `_kv` writes are not atomic across keys; use
   FinancialPolicy-in-$transaction when consistency matters.
3. **KV-only rows are invisible to FK checks** — deleting a Shop does not clean
   `doc_ext_` metas; delete paths must clean both DB row and KV metas
   (merchant-mgmt delete bug SD-2).
4. **Corrupted values happen** — sanitize whitelist on read/write (KYC status
   quote-corruption incident); validate before trusting stored JSON.
