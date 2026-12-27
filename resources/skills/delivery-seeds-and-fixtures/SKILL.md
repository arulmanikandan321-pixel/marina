---
name: delivery-seeds-and-fixtures
description: Catalog of all seed scripts in the Delivery App (lib/backend/seed*.js, 39 files) — which seed creates what, run order for a full environment, idempotency status, and restart requirements (in-memory _kv cache). Use when setting up an environment, refreshing test data, populating a specific admin module's data, or before running E2E suites.
license: MIT
metadata:
  category: delivery-app
  domain: tooling
---

# Seeds & Fixtures Map

All under `lib/backend/`. Run with `node lib/backend/<file>.js` from repo root.
**After any seed that writes `data/_kv.json`, RESTART the backend** — `_kv` is
hydrated once into memory.

## Core / baseline

| Script | Creates | Idempotent |
|--------|---------|-----------|
| `seed.js` | 20 roles + test users (users 1–5 email-verified via `_kv`) | yes |
| `seed_full.js` | everything for full test env | yes |
| `seed_admin_users.js` | one user per admin role | yes |
| `seed_all_tables.js` / `seed_empty_tables.js` | bulk table population / wipe-and-fill | careful |
| `seed_test_data.js` / `seed-test.js` / `seed_dummy.js` / `seed_large.js` | ad-hoc test volumes | no |

## Domain modules

| Script | Populates |
|--------|-----------|
| `seed_geo_india.js` + `seed_geo_enrichment.js` | Country/State/City reference (1 country, 36 states/UTs, ~4.2k cities) + districts |
| `seed_catalog_hierarchy.js` + `seed_fnb_families.js` | category hierarchy + cut families |
| `seed_full_catalog.js` | FULL enterprise PIM hierarchy (~1480 templates) + GST config; migrates mis-parented veg groups |
| `seed_products*.js` / `seed_multi_shops.js` / `seed_all_shops_data.js` | products/shops variants |
| `seed_shop_driver_admin_data.js` | shop+driver console/Flutter data incl. ShopInventory (Part C8), wallet flows (C7b/c) |
| `seed_admin_data.js` | admin panel Shop Mgmt + User Mgmt sections |
| `seed_role_perms.js` | Role/Permission rows |
| `seed_tax_rules.js` | TaxRule fixtures |
| `seed_promo.js` | promo codes |
| `seed_email_templates.js` | EmailTemplate rows |
| `seed_support_inquiries.js` | support cases |

## Documents suite (see delivery-documents skill)

| Script | Purpose |
|--------|---------|
| `seed_doc_catalogs_full.js` | merged doc-type catalogs (shop 23 + driver 20 types), sanitizes applicableTo |
| `seed_driver_docs_upgrade.js` | 15 driver docs across lifecycle states; KV→new-key migration |
| `seed_shop_docs_all_statuses.js` | 32 shop docs across ALL 11 statuses (one status each) |
| `seed_enterprise_docs.js` | unified catalog ensure + dashboard KPIs |
| `seed_documents.js` | legacy base docs |
| `seed_kv.js` / `seed_kv_startup.js` / `seed_kv_api.js` | KV bootstrap layers |

## Scenario packs
`seed_scenarios.js` (+2/+3), `seed_all_scenarios.js`, `seed_all_possibilities.js`
— curated multi-domain states for demos/E2E exploration.

## Standard full-environment recipe

```bash
docker compose up -d db redis
npm run prisma:generate && npm run prisma:migrate
node lib/backend/seed.js
node lib/backend/seed_full_catalog.js        # catalog + GST
node lib/backend/seed_shop_driver_admin_data.js
node lib/backend/seed_doc_catalogs_full.js && node lib/backend/seed_driver_docs_upgrade.js && node lib/backend/seed_shop_docs_all_statuses.js && node lib/backend/seed_enterprise_docs.js
# restart backend (KV hydration), then E2E prerequisites:
#   delete UserBehaviorProfile/UserLoginHistory/SecurityEventLog for test users
npm run dev
```

E2E suites additionally rely on scenario-created fixtures (scenario 42 builds its
own second nearby shop; `_cleanup.js` purges `E2E_*` zones).
