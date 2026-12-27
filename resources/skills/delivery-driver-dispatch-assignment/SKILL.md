---
name: delivery-driver-dispatch-assignment
description: Driver assignment/dispatch engine of the Delivery App (lib/backend/driver_assignment.service.js) — PersistedMap queues (Redis-backed, hydrated on boot), batch queue, reject counts, preMatchDriver tiered matching, autoAssignDriver CAS offer race protection, handleDriverAcceptance, queue promotion/sweep, COD eligibility caps, blacklist/ghosting checks, and driver scoring. Use when debugging order assignment, driver offers/timeouts, dispatch after restarts, COD caps, or touching any assignment code.
license: MIT
metadata:
  category: delivery-app
  domain: operations
---

# Driver Dispatch & Assignment

## File map
- Engine: `lib/backend/driver_assignment.service.js` (~700+ lines)
- Persistence: `lib/backend/dispatch/state-persist.js` (`PersistedMap`, Redis-backed,
  in-memory fallback; hydrated on startup via `recoverDispatchState`)
- Policy gate: `lib/backend/dispatch/policy.engine.js` (evaluate: active/expired/
  windows/caps → candidate filtering)

## In-memory state (all PersistedMap — survive restarts)

| Map | Key | Purpose |
|-----|-----|---------|
| `driverQueues` | `(orderGroupId, orderId)` | per-order candidate queues |
| `batchQueue` | shopId | batched multi-shop dispatch (`enqueueBatch` → `processBatchQueue` → `flushBatch`) |
| `driverRejectCounts` | driverId | rejection streaks (penalize in scoring) |
| `driverLocations` | driverId (TTL 5min) | last GPS for ETA/proximity |

**Recovery rule:** `recoverDispatchState` rebuilds queue entries ONLY for drivers
in AVAILABLE/RESERVED/ON_DELIVERY — a SUSPENDED/OFFLINE driver must not get a
fresh offer window after reboot (DSP-2).

## Assignment flow

1. `autoAssignDriver(orderGroupId)` — entry point (skips batch when told).
2. `preMatchDriver(orderGroup, orders)` — scores candidates (`calculateDriverScore`:
   distance/tier multiplier/acceptance rate), merges existing queue entries,
   applies shop whitelist/blacklist (`isDriverBlacklisted`), policy engine filter,
   then creates `DeliveryRequest`s + offers **inside the lifecycle `$transaction`**
   (TOCTOU fix).
3. Offer windows expire → `promoteQueue` / `promoteQueueForRequest` advance to
   next candidate. `sweepUnassignedOrders` re-dispatches strays.
4. `handleDriverAcceptance(requestId)` — validates still-pending, transitions via
   lifecycle engine, frees the request + **deletes its queue entry** on success
   (stale-entry fix DSP-1).

## Race protections (do not regress)

- **CAS offer:** driver reservation uses `updateMany({ where: { driverState:
  'AVAILABLE' }, data: { driverState: 'RESERVED' } })` — count===1 wins, losers
  skip (dual-offer race fixed). Never replace with find→update.
- Acceptance routes through `lifecycle.transition` — never raw status writes.
- Known accepted debt: `preMatchDriver` queue merge is a sync RMW (safe single-
  process only, DSP-3); `isEmergency` fast-path is hardcoded false until
  emergency dispatch is wired (DSP-4).

## COD eligibility

- `getDriverOutstandingCod(driverIdOrUserId)` — **resolves DeliveryProfile cuid →
  numeric User.id before DriverCashAccount lookup** (cuid-vs-int bug caused
  fail-open cap bypass; fixed).
- `isDriverCodEligible(driver, orders)` — outstanding cash vs cap; applies to
  any CASH_ON_DELIVERY/COD order (`isAnyCodOrder`). Over-cap drivers are filtered
  from candidates; server returns 409 on acceptance of ineligible.

## Hygiene helpers

Ghosting detection (`checkGhostingDrivers`), stale queue cleanup, proximity
alerts to admins, ETA math (`computeEtaMinutes` haversine-based), acceptance-rate
stats for scoring.

## Testing
- Unit: policy-engine tests (15) cover evaluate branches; chai-as-promised is
  NOT installed — use try/catch assertions.
- E2E scenarios use deterministic product/shop selection near test coords so
  radius checks pass.
