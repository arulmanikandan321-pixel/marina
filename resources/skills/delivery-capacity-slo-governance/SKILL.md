---
name: delivery-capacity-slo-governance
description: Capacity/SLO/governance layer of the Delivery App — CapacityResolver ingress/outbox degradation tiers, AttributionEngine PCU cost accounting, SLO evaluator (thresholds, breach incidents, outbox events), telemetry facade sampling policy, and the Prometheus alert rules. Use when touching dispatch capacity gates, adding SLO metrics, debugging DLQ/incident creation, tuning observability sampling, or working on cost attribution.
license: MIT
metadata:
  category: delivery-app
  domain: observability
---

# Capacity / SLO / Telemetry Governance

## CapacityResolver (`capacity.js`)

`evaluateIngress(command, domain)`:
- Protected commands/domains (finance, settlement-critical paths) → ALLOW at tier 0.
- Degradation tiers 1–4 map to ALLOW → DEGRADE → REJECT as active tier rises
  (`_getActiveDegradationTier`); healthy system returns tier-1 ALLOW.
- `evaluateOutbox` mirrors for consumer dispatch: protected domains always EXECUTE.

**Testing gotcha:** with the healthy-tier stub returning 1, REJECT/DEGRADE
branches are unreachable — tests document this fall-through rather than fake it.
Stub Prisma `startsWith` queries by comparing the string value
(`where.key.startsWith === 'slo:'`), never by calling it (it's a property).

## AttributionEngine — PCU (Platform Cost Units)

`COST_MAP`: DB_IO ×5, QUEUE ×2, CPU-ms ×0.1, REPLAY ×100, ANALYTICS ×50,
unknown/CPU-not-ms ×1.0. `calculatePcu(entries)` sums weighted costs;
`recordConsumption` persists a pcu row and returns it. COST_BURN_RATE SLO reads
recent-pcu sums excluding old windows.

## SLO evaluator (`slo-evaluator`)

- `_evaluateThreshold(value, op, target)` — strict `===` type check; unknown
  operator → false (fail-safe).
- Metric fetchers: DLQ_RATE (0/ratio), SETTLEMENT_SUCCESS (99.99), FAILOVER_REQUIRED,
  QUEUE_SATURATION (count), COST_BURN_RATE.
- Evaluate cycle: non-ACTIVE SLOs skipped without window writes; a breach writes
  an SLO window + opens/updates an incident + emits `SLO_INCIDENT_CREATED`
  outbox envelope (CRITICAL severity); open-incident dedup prevents duplicate
  events.

## Telemetry facade

`_shouldSample` policy: 100% ERROR level, 100% auth/session services, 100%
admin service + `admin_*` operations; ~10% random otherwise. `emit` routes by
level to pino logger (observability failures must NEVER propagate — logger
throw is swallowed). Trace context carries traceId/correlationId/tenantId with
`'unknown'` defaults + `_warning` flag. **pino must be proxyquire-stubbed in
tests** or the pretty-transport worker keeps mocha alive.

## Alerting (`observability/prometheus-rules.yml`)

8 rules: error rate >5%, p95 latency >2s, circuit breaker open, memory >400MB,
event queue >100, DB pool >80%, repeated login failures → SNS email.
Metrics endpoint `GET /metrics` guarded by `METRICS_SCRAPER_KEY`
(undefined===undefined bypass fixed).

## Ops surface

DLQ replay: `GET /api/admin/system/events/dlq` + `POST .../dlq/replay`
(MASTER_ADMIN-only via `authorize('super')`) resets events to PENDING with zeroed
retry counts.

## Testing notes

Analytics worker self-starts timers at require-time — gate with
`ANALYTICS_WORKER_AUTOSTART=0` in tests (server.js requires it without the flag).
