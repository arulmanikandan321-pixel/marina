---
name: delivery-analytics-aggregation
description: Analytics subsystem of the Delivery App — analytics.worker.js daily/boot aggregation (global + per-shop stats, cancellation rates), explicit startAnalyticsWorker() lifecycle, analytics admin endpoints, dashboard KPI sources, and the AnalyticsDaily/AnalyticsShop/AnalyticsDriver/AnalyticsCustomer tables. Use when touching aggregation jobs, debugging boot-time P1001 races, adding analytics endpoints, or fixing dashboard numbers.
license: MIT
metadata:
  category: delivery-app
  domain: observability
---

# Analytics & Aggregation

## Worker (`lib/backend/analytics.worker.js`)

- `runDailyAggregation()`:
  - Global stats → upsert into `AnalyticsDaily` (orders, revenue, cancellations;
    `_sum` nulls normalized to 0).
  - Per-shop stats → `AnalyticsShop` rows incl. `cancellationRate`.
  - Empty `groupBy` results → no-op (false), not crash.
  - DB unreachable → returns `false` (never throws into the event loop).
- `runBootAggregation()` retries up to 4× at 5s intervals — fixes the boot race
  where aggregation fired before Postgres was reachable (P1001).
- `recordSystemHealth` persists health snapshots.
- **Lifecycle (explicit start):** requiring this module must NOT spawn timers
  (WK-2 boot race). `server.js` calls `startAnalyticsWorker()` after DB connect
  (idempotent via `_started` guard); tests simply never call it.
  `ANALYTICS_WORKER_AUTOSTART` is dead config — no reader exists; do not
  re-add a require-time gate.

## Tables (analytics_schema)

`AnalyticsDaily`, `AnalyticsShop`, `AnalyticsDriver`, `AnalyticsCustomer` —
precomputed rollups; dashboards read these instead of scanning Orders.

## Admin endpoints

- `/api/admin/analytics/summary` — 13 top-level KPIs (used by Flutter
  `fetchAdminAnalyticsSummary`).
- Per-shop report endpoints under shop-mgmt (`/:id/reports`,
  `/:id/finance/reports/:type`, `/:id/customers`) — see Phase Report-Screens.
- Platform-level product report does NOT exist (Flutter shows graceful
  "unavailable" — documented decision).

## Gotchas

1. Dashboard FutureProviders must NOT use `DateTime.now()` as family key
   (infinite rebuild loop — the Phase 4 adminDashboardProvider bug).
2. Aggregation writes are operations-domain; wrap in runWithContext if combined
   with finance/security targets.
3. Metrics/PCU cost data is separate — see delivery-capacity-slo-governance.
4. E2E analytics assertions should tolerate near-realtime drift between rollups
   and live tables (rollup lag is expected).
