---
name: delivery-app-settings-config
description: Runtime configuration of the Delivery App — app-settings.json namespaces (shop/GST/delivery tiers, pagination 12-namespace system, pricing fees), admin app-config reset endpoints with auto-incrementing config version, admin-config.service access patterns, and required env vars. Use when adding editable settings, changing pagination defaults, wiring Flutter config re-fetch, or debugging stale config values.
license: MIT
metadata:
  category: delivery-app
  domain: backend-architecture
---

# App Settings & Runtime Config

## app-settings.json (`lib/backend/config/`)

Namespaced JSON edited at runtime by admins; accessed via
`config/admin-config.service.js` (`config.get(namespace, key)`).

| Namespace | Contents |
|-----------|----------|
| `shop` | gstRates, gstRateOverrides, fee GST rates, platformFee 3.0, deliveryPerKmFee 5.0, shopPackageFee 2.0, deliveryTiers |
| `pagination` (+11 more) | infinite-scroll config: home, loading, images, cache, refresh, search, filters, performance, recommendations, shop, network, analytics |
| `assignment` | dispatch knobs (e.g. queueTtlMs) |

**No hardcoded fallbacks remain** for fees/delivery config — `GstConfigService`
loads everything from here; a missing value is a data bug, not something to
paper over client-side.

## Version & re-fetch contract

Every update **auto-increments the config version**; Flutter clients detect the
bump and re-fetch automatically (GstConfigService caches + `invalidateCache()`).
Any new client-cached setting must participate in this version bump.

## Admin endpoints

- `POST /api/admin/app-config/reset` — factory reset all namespaces
  (**MASTER_ADMIN token required**, router-wide requireMasterAdmin).
- `POST /api/admin/app-config/reset/:key` — single namespace reset.
- PIM GST editor writes the `shop` namespace via
  `admin-app-config.service` (see delivery-catalog-pim-gst skill).
- Admin panel route `/admin/settings/pagination` edits the 12 scroll namespaces.

## Required env vars (server exits without them)

`JWT_SECRET`, `REFRESH_SECRET`, `DATABASE_URL`; mode flags:
`OWNERSHIP_ENFORCEMENT_MODE` (OBSERVE/WARN/SOFT_BLOCK/STRICT),
`E2E_TESTING`, `METRICS_SCRAPER_KEY`, webhook secrets
(`CASHFREE_WEBHOOK_SECRET`, `RAZORPAY_WEBHOOK_SECRET`), `REDIS_URL`
(absent in this env — every consumer fails open to in-memory), `PORT`
(default 3006; dev .env uses 5433 DB port). Copy `.env.example` → `.env`.

## Rules

1. New runtime-tunable values go into a namespace + admin endpoint — not env
   vars (env = deploy-time only).
2. Reset endpoints restore from embedded factory defaults; keep defaults in sync
   when changing schema of a namespace.
3. KV-backed feature state is NOT config — see delivery-kv-financial-policy.
4. Frozen zone: schema.prisma/docker-compose are frozen but
   `lib/backend/config/app-settings.json` IS mutable (seeds write it).
