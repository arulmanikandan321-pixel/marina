---
name: delivery-offline-idempotency
description: Offline-first & idempotency of the Delivery App — Flutter OfflineCoordinator SQLite mutation queue with exponential backoff, Idempotency-Key header transmission, backend idempotencyMiddleware + IdempotencyRecord (system_schema), pre-check 409s vs unique-violation 500s, and connectivity-driven replay. Use when adding offline-capable mutations, debugging duplicate orders/requests after retries, or wiring new endpoints into the offline queue.
license: MIT
metadata:
  category: delivery-app
  domain: flutter-backend-bridge
---

# Offline-First & Idempotency

## Flutter side (`lib/shop_owner/services/offline_coordinator.dart`)

1. Mutations (orders/products) go through `customerCartProvider`/SQLite-backed
   queue when offline — every queued item stores a **UUID idempotency key**.
2. On connectivity restore (`connectivity_plus`), replay runs with:
   - `Idempotency-Key: <uuid>` header attached to every replayed request
     (the key used to be stored but never transmitted — fixed in
     infra-resilience pass; don't regress).
   - **Exponential backoff between retries** (`1 << attempts`), not tight loops.
3. Socket.IO push (`delivery_realtime` skill) is the low-latency complement;
   polling `AutoRefresh` (20s) is the fallback — never replace push with
   polling-only assumptions.

## Backend side

### idempotencyMiddleware + IdempotencyRecord (system_schema)
- Applied per-route on sensitive mutations (payments, product create/delete via
  `catalog.routes.js`, finance routes). Stores key → response snapshot;
  replays return the stored result instead of re-executing.
- New money/order-mutating endpoints SHOULD get `idempotencyMiddleware` —
  check neighbors in the router file; its absence there is a finding.

### Placement dedup (order-command.controller.js)
- Explicit **pre-check → 409** for duplicate submissions (C-6) rather than
  surfacing a raw unique-violation 500.
- Order/group numbers use `crypto.randomBytes(4)` hex suffixes (C-10) so client
  retry collisions can't alias real duplicates.
- Server-side authoritative pricing makes replays safe even if cart drifted.

## Contract rules when adding an offline-capable feature

| Layer | Requirement |
|-------|-------------|
| Flutter API client | method accepts optional `idempotencyKey`, sends as header |
| Coordinator | enqueue {payload, key}; backoff on failure; drop only on confirmed success or permanent 4xx |
| Backend route | `idempotencyMiddleware` mounted BEFORE the handler |
| Handler | fully idempotent under repeat execution (CAS guards / updateMany-where patterns) |

## Testing anchors
- `test/offline_mutation_idempotency_test.dart` — header pass-through (9).
- E2E scenario 48-style rate-limit interplay: replays can hit limiters —
  use the `X-E2E-RateLimit-Enabled` toggle in tests.
- Distributed lock fail-open note: Redis-down means lock isn't the dedup layer —
  IdempotencyRecord + atomic DB guards are.

## Known limits
- Queue lives on-device (SQLite) — uninstall loses pending mutations (accepted).
- No server-side outbox→push notification of "your replay succeeded"; UI learns
  via socket/polling refresh.
