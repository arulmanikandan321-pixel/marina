---
name: delivery-documents
description: Complete reference for the Delivery App's three document-management modules — Shop Documents, Driver Documents, and Enterprise Documents (cross-entity control plane). Covers the DriverKyc/DriverDocument/ShopDocument data model, the doc_ext_/shop_doc_meta_ KV layout, the full document status lifecycle (DRAFT→UPLOADED→PENDING_VERIFICATION→VERIFIED/ACTIVE→EXPIRING_SOON→EXPIRED, plus RENEWAL_SUBMITTED/REJECTED/REUPLOAD_REQUESTED/SUSPENDED), the doc-type catalogs, the expiry engines (auto-suspend on expired DRIVING_LICENCE), restrictions, unified audit, and the exact reconciliation invariant (shop + driver == enterprise). Use when editing document upload/verify/reject/renew/expire flows, the Web Admin Documents tabs (admin.js renderDocAll/renderDrvDocAll/renderEnterpriseDocumentsView/renderShopDocWorkspace), the driver/self-service document endpoints, or the seed scripts (seed_driver_docs_upgrade.js, seed_shop_docs_all_statuses.js, seed_doc_catalogs_full.js, seed_enterprise_docs.js). Cross-references mem:delivery-backend-core, mem:delivery-admin-panel.
---

# Delivery Documents

## Overview

Three document-management modules share one KV-backed lifecycle. The **Per-Entity** modules (Shop Documents via `admin.shop-mgmt.routes.js`, Driver Documents via `admin.driver-documents.routes.js`) are the **system of record for writes**. The **Enterprise Documents** module (`admin.enterprise-documents.routes.js` + `enterprise-docs.service.js`) is a **read-mostly cross-entity control plane** that aggregates both.

Reconciliation invariant (must always hold): **shop docs + driver docs == enterprise registry count**. Entity totals are derived independently; drift indicates orphan KV metas.

## Data Model (schema.prisma)

| Model | Lines | Notes |
|-------|-------|-------|
| `DriverKyc` | 766-777 | Verified identity record; `docId` (cuid) = the identity document |
| `DriverDocument` | 779-800 | `@@unique([driverId, docId])`; `driverId` = DeliveryProfile.id (cuid); status default `UPLOADED`; documents collection per driver |
| `ShopDocument` | DB rows | DB-backed shop docs; augmented by KV metas via `documents-extended` merge (de-duped by docId) |
| `DriverKyc` KYC-keyed docs | — | Verified identity documents are **immutable** (read-only in UI, not writable via workspace actions) |

### KV keys (data/_kv.json → in-memory cache)

| Key pattern | Purpose |
|-------------|---------|
| `doc_ext_<shopId>_<docId>` | Shop extended-doc meta (JSON: status, expiry, versions, lastReminderBand) |
| `shop_doc_meta_<shopId>_<docId>` | Legacy shop doc meta (superseded by doc_ext_, but still cleaned on delete) |
| `doc_type_catalog` | Shop doc-type registry (23 types) |
| `driver_doc_type_catalog` | Driver doc-type registry (20 types) |
| `doc_reminder_config` / `driver_doc_reminder_config` | Reminder schedules |
| `enterprise_doc_type_catalog` | Unified catalog (23 types, `applicableTo` union `'all'`→`['SHOP','DRIVER']`) |

Driver document metas are **Prisma-backed only** (`DriverDocument` table) — `driver_doc_ext_*` KV keys are stale legacy leftovers (155 keys, documented non-bug). Deleting a driver doc deletes only the DB row. **Shop** delete MUST also purge `doc_ext_<shopId>_<docId>` AND `shop_doc_meta_<shopId>_<docId>` (both), or it orphans KV metas.

## Document Status Lifecycle

```
DRAFT → UPLOADED → PENDING_VERIFICATION → VERIFIED → ACTIVE → EXPIRING_SOON → EXPIRED
                     │      ▲                                        │
                     ▼      │                                        ▼
                 REJECTED ──┴──→ REUPLOAD_REQUESTED → UPLOADED → PENDING_VERIFICATION (re-upload chain)
         ACTIVE → RENEWAL_SUBMITTED → RENEWED → ACTIVE   (renew chain)
                     SUSPENDED ──→ ACTIVE                 (restore)
                     EXPIRING_SOON/VERIFIED/ACTIVE/RENEWED ──→ SUSPENDED
```

Key transitions (enforced via `requireTransition(record, to)` in the driver-docs routes; mirrored in shop-mgmt):
- `REJECTED → REUPLOAD_REQUESTED` — admin requests new scan; driver re-submits → `UPLOADED → PENDING_VERIFICATION`
- `RENEWAL_SUBMITTED → RENEWED → ACTIVE` — `verify-ext` on a RENEWAL_SUBMITTED doc produces `RENEWED` (completes the declared chain)
- `SUSPENDED → ACTIVE` — restore endpoint (`POST /:id/documents/:docId/restore` for shop; driver unrestrict route)
- `EXPIRED` is idempotent: the already-EXPIRED branch only fires for docs flipped via `set-expiry` (bypasses branch 1); branch 1 writes `{ status:'EXPIRED', lastReminderBand:'EXPIRED', lastReminderAt: now }`
- Version history capped at newest **25** entries (evicts oldest) on every renew/replace/upload

## Status Definitions (canonical, must reconcile)

| Status | Shop (shop-mgmt) | Driver (driver-docs) | Enterprise (unified) |
|--------|------------------|----------------------|----------------------|
| Verified | `VERIFIED`\|`ACTIVE` | `VERIFIED`\|`ACTIVE`\|`RENEWED` | union (incl. RENEWED) |
| Pending | `PENDING_VERIFICATION` | `PENDING_VERIFICATION`\|`UNDER_REVIEW` | union (incl. UNDER_REVIEW) |
| Default | `m.status \|\| 'DRAFT'` | `m.status \|\| 'DRAFT'` | `return m.status \|\| 'DRAFT'` (no heuristics) |

`normalizeStatus` in enterprise-docs.service.js:93 is faithful to source (returns `m.status || 'DRAFT'`); NO `isVerified`/`verifiedAt` heuristics (prior versions used them — removed).

## Expiry Engines (lib/backend/services/doc-expiry.engine.js)

- `runDriverExpiryCheck()` — driver docs; auto-suspends the driver (`driverState → SUSPENDED`) when a `DRIVING_LICENCE` expires. Writes `{ status:'EXPIRED', lastReminderBand:'EXPIRED' }`.
- `runShopExpiryCheck()` — wrapped in `withShopCheckMutex(fn)` single-flight promise mutex (concurrent cron + admin "Check Expiry Now" can't double-notify). Uses `_kv.findMany({ where: { key: { startsWith: 'doc_ext_' } } })` (prefix query — NOT a full `_kv.keys()` scan). Returns `triggered.restrictions` (parity with driver engine).
- `runScheduledExpiryChecks()` — cron entry, runs both.
- Reminder bands advance via `lastReminderBand` marker; already-EXPIRED docs with `lastReminderBand:'EXPIRED'` are skipped (no double-count, no duplicate notifications).
- Admin "Check Expiry Now" → `POST /check-expiry` in enterprise docs (also audits `ENTERPRISE_EXPIRY_CHECK`).

## Backend Route Tables

### Driver Documents (`/api/admin/driver-documents`, mounted server.js:1075, ~740 lines)
- `GET /drivers/documents/dashboard` — KPI cards (verified/pending/expiring/restricted)
- `GET /drivers/documents/all` — paginated/searchable doc list, N+1-free batch profile+user fetch, returns `docTypes` catalog
- `GET/POST /drivers/documents/expiring` + `/check-expiry` — expiring-soon list + engine trigger
- `GET /drivers/documents/restrictions` + `POST /drivers/:driverId/restrict|unrestrict`
- `GET/POST/PUT/DELETE /drivers/documents/types` + `GET /types/categories` — type catalog CRUD
- `GET/PUT /drivers/documents/reminder-config`
- `GET /drivers/documents/audit` — `action` filter + `search`, joins actor + driver names
- Per-doc routes (regex `^[a-z0-9-]{6,40}$`): `POST /:driverId/documents-advanced` (multipart), `GET /:driverId/documents-extended`, `GET /:driverId/documents/:docId/ext`, `PUT /:driverId/documents/:docId/verify-ext`, `POST /:driverId/documents/:docId/reject`, `/renew`, `/set-expiry`, `/update-extmeta`, `/request-reupload`, `/expire`, `/suspend`, `/restore`, `/replace`, `/notify`, `DELETE /:driverId/documents/:docId`
- All mutating routes audit via `docAudit()` (`DRIVER_DOC_*` actions); `requireMinHierarchy(50)` gates mutations.

### Shop Documents (`/api/admin/shop-mgmt`, admin.shop-mgmt.routes.js)
- Same per-doc action set (view/verify/reject/request-reupload/set-expiry/replace/notify/renew/suspend/expire/restore/delete + versions) — **full parity with Driver**
- `POST /:id/documents-advanced` — KV collision guard: if the new autoincrement id collides with an existing KV `doc_ext_<shopId>_<docId>`, the KV meta is left intact and the DB row surfaces via the merge
- `GET /:id/documents-extended` — merges `ShopDocument` DB rows + `doc_ext_<shopId>_*` KV metas (de-duped by docId)
- `PUT /documents/categories/:category` + `DELETE /documents/categories/:category` (moves types to General)
- `POST /kyc/cleanup` — fixes corrupted `verificationStatus` (quote-strip + whitelist)
- `PUT /:id/kyc/verify` — whitelisted to Approved/Rejected/Pending (quote-strip + trim ONLY; the old `(.)\1+` dedup corrupted "Approved"→"Aproved")

### Enterprise Documents (`/api/admin/enterprise-documents`, mounted server.js:1181)
- Guard: `router.use(authenticateToken, authorize('view'), requireMinHierarchy(50))`
- `GET /dashboard`, `GET /registry` (filter entityType/status/type/entityId/search + pagination), `GET /verification`, `GET /expiring?days=`, `POST /check-expiry`, `GET /restrictions`, `POST /restrict` (404 on unsupported entity), `GET /types`, `GET /types/categories`, `POST /types` (409 on dup code), `PUT /types/:id`, `DELETE /types/:id`, `GET /audit`, `GET /entity-docs`
- Mutations audit with `resourceType: 'ENTERPRISE_DOCUMENT'`; resourceId format `ENTITY:ID`
- **Audit filter must use `resourceType: { in: ['DRIVER_DOCUMENT','ENTERPRISE_DOCUMENT'] }`** — filtering only DRIVER_DOCUMENT hides the module's own ENTERPRISE_DOCUMENT entries

### Self-service (server.js)
- `GET /api/drivers/me/documents`, `POST /api/drivers/me/documents`, `POST /api/drivers/me/documents/:docId/renew`, `POST /api/drivers/me/documents/:docId/re-upload`
- `POST /api/drivers/me/documents` returns **403** when `profile.driverState === 'SUSPENDED'` (blocks bypassing suspension via resubmit)
- `docId` validated (typeof string, length ≤ 200) → 400/404 on invalid (no more 500)
- Driver upload audits `DRIVER_DOC_UPLOADED`; shop upload audits `DOCUMENT_UPLOADED` (recordAudit failure never blocks the response)
- `upsertDriverDocExt` wrapped in `prisma.$transaction` with `SELECT "metadata" ... FOR UPDATE` row lock (ignored on first-insert); only ignores `42P01` (relation missing = first insert); real lock conflicts (deadlock `40P01`, lock timeout `55P03`, conn errors) rethrow with `lockConflict=true`

## Security & Hardening (verified applied)

- XSS: all Web Admin onclick IDs use `escJs()`; `escHtml()` on err.message; both consoles use `safeUrl()` (https-only whitelist) on document View links + `rel="noopener noreferrer"`
- Notification: admin notify endpoints carry `maybeNotifyLimiter` (10/min per IP) + per-(resource,message) 60s cooldown dedup → 429 "Duplicate notification suppressed"
- Shop-owner doc upload blocked when `verificationStatus === 'Approved'` (403, shop.routes.js:338); URL scheme (`/uploads/` or https-only) + type regex validated
- Doc-verify → KYC cascade: NONE (by design — `ShopDocument.isVerified` fully independent of `Shop.verificationStatus`; document verification and KYC approval are separate workflows)
- Suspended driver cannot self-upload (see above)
- `setRestriction`: restrict only if not already SUSPENDED; unrestrict only if currently SUSPENDED → AVAILABLE; no-op otherwise (never clobbers OFFLINE/ON_DELIVERY)

## Web Admin UI (admin.js)

- **Shop Documents** tabs: Dashboard / Verification / All Documents / Expiry & Renewals / **Renewal Center** / **Restrictions** / Categories / Settings / **Audit** (real unified-audit SHOP-filtered viewer)
- **Driver Documents** tabs: Dashboard / Verification / Documents / Expiry / Restrictions / Categories (8 cat_* quick-tabs) / Settings / Audit
- **Enterprise Documents** tabs: Dashboard / Registry / Verification / Expiry / Restrictions / Types / Audit
- `renderShopDocWorkspace(container, shopId, shopName)` — per-shop document workspace, full action set (View, Versions(n), Verify, Reject, Re-upload Req., Set Expiry, Replace, Notify, Renew, Suspend, Expire, Restore, Delete) with status-colored badges and per-status conditional buttons
- `__shopDocVersions` / `__drvDocVersions` — version-history modal (newest-first: Version/Uploaded/Status/Reason/Preview)
- All Documents lists: searchable entity pickers (shop name+phone / driver name+phone) via `Api.smList(1,{search})` / `Api.listDriversSearch(q)`; Type+Category dropdowns with auto-sync; header sort (▲/▼) via `__docHeaderSort` / `__drvHeaderSort`
- Shop All Documents shows per-shop lifecycle badges (ACTIVE/PENDING/SUSPENDED/CLOSED/KYC PENDING/GST PENDING)
- All handlers CSP-safe: window-global + `_export` array (any new render fn MUST be added to `_export` or onclick breaks)

## Seed Scripts (idempotent)

| Script | Purpose |
|--------|---------|
| `seed_driver_docs_upgrade.js` | Default type catalog + 15 docs across 2 drivers exercising every lifecycle state |
| `seed_shop_docs_all_statuses.js` | Distributes 32 shop docs across all 11 lifecycle statuses |
| `seed_doc_catalogs_full.js` | Expands shop catalog to 23 types, driver catalog to 20 types |
| `seed_enterprise_docs.js` | Runs `ensureUnifiedCatalog()` + prints dashboard KPIs/registry count |

Restart the backend after KV seeding (`_kv` is cached in-memory).

## Tests

- `lib/backend/tests/unit/doc-expiry-engine.test.js` — expiry branch logic, single-flight mutex, already-EXPIRED branch, `findMany` prefix query (NOT `keys()`)
- Backend suite target: **740+ passing** (`npx mocha` from `lib/backend`); `flutter test` 172/172; `flutter analyze` 0 issues
- Reconciliation check: registry SHOP + DRIVER == ENTERPRISE (0 orphans, 0 dups)

## Working Conventions

- API paths: collection routes are `/drivers/documents/*`; per-driver doc routes are `/:driverId/documents/:docId/*` (NO `/drivers/` prefix)
- `docAudit` null-meta-safe; pass `details:` explicitly to `recordAudit` (custom details middleware param shadows default message building)
- `/documents/all` returns **one entry per document** (`{driverId, driverName, driverState, vehicleType, extended}`), NOT per-driver nested arrays
- Never repurpose old KV hash prefixes — distinct keys, merged only by explicit migration

## Cross-References

- `mem:delivery-backend-core` (Prisma models, KV store)
- `mem:delivery-admin-panel` (render functions, CSP delegation, `_export`)
- `mem:delivery-realtime` (document_expiry_alert socket event)
