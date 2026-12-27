---
name: delivery-zones-geo
description: Zone/geofencing architecture of the Delivery App — ServiceZone circle+polygon geometry, customer zone resolution (lat/lng validation, haversine, point-in-polygon), shop/driver assignment to zones, ZonePricing/ZoneCapacity/ZoneException lifecycle, and the delivery-tier fee model. Use when working on zone routes/controllers, debugging "address outside delivery radius", adding geo features, or touching zone tests (tests/unit/zone.test.js, test-scenario-50).
license: MIT
metadata:
  category: delivery-app
  domain: operations
---

# Zones & Geo Architecture

## Models (zone_schema domain)

`ServiceZone` (geometry + active flag), `ZonePricing`, `ZoneCapacity`,
`ZoneException`, `ShopZone`, `DriverZone`, `CustomerZone`.
Zone codes are unique — cleanup in E2E must purge in FK order:
`zoneException → zoneCapacity → zonePricing → customerZone → driverZone →
shopZone → serviceZone`.

## Geometry

- Circle zones: center lat/lng + radius; match via **haversine** distance.
- Polygon zones: GeoJSON ring; match via ray-casting point-in-polygon.
- Pure helpers live in the zone controller/service — covered by
  `tests/unit/zone.test.js` (65 geometry/CRUD tests).

## Customer resolution endpoints

`resolveCustomerZone(lat, lng)` and `resolveCustomerZoneWithShops(...)`:

1. **Validate ranges first** — reject lat ∉ [-90,90] / lng ∉ [-180,180] with
   400 (ZONE-1). NaN-only checks let `999,999` through and produce garbage.
2. Optional-auth (`optionalAuthenticateToken`) + `maybeZoneResolveLimiter`
   30/min per IP (ZONE-2/3) — these endpoints enumerate zone topology otherwise.
3. Resolution order: polygon hit → circle hit → nearest fallback per product
   config; returns zone + assignable shops for the "with shops" variant.

## Shop/driver assignment & pricing

- Shops/drivers join zones via `ShopZone`/`DriverZone`; assignment can be manual
  or auto by centroid containment.
- `ZonePricing`: per-zone overrides of delivery tiers/platform fee; falls back
  to global `app-settings.json` config when absent.
- `ZoneCapacity`: ingress guard records (`auto-record capacity` on orders);
  `CapacityResolver.evaluateIngress` consults degradation tiers.
- `ZoneException`: temporary overrides with lifecycle create→resolve;
  stats/analytics aggregate over all four tables.

## Delivery-tier fees (global config)

`app-settings.json` → `shop.deliveryTiers`: 0–1km ₹20, 1–2km ₹35, 2–3km ₹45,
3–5km ₹65, 5–8km ₹80, plus `deliveryPerKmFee: 5.0`. Tier boundaries use strict
`<` on upper bound (the deleted legacy checkout-pricing engine used `<=` —
divergence bug C-9; don't resurrect it).

Flutter side: `GstConfigService.getDeliveryTiersForTest`/`deliveryFeeForDistance`
mirrors tiers client-side for estimates only — **server-side pricing is
authoritative** (drift check is defense-in-depth, accepted C-12).

## GPS spoofing posture

Velocity checks are deferred (ZONE-4): no coord/timestamp columns on
CustomerZone (frozen schema); spoofing is bounded by the order-command
delivery-radius check + server-side pricing. Don't add client-trusted distance
logic.

## Tests
- Unit: `tests/unit/zone.test.js` — geometry, CRUD, cascade delete, capacity.
- E2E: scenario 50 — full lifecycle incl. RBAC enforcement; creates/cleans
  `E2E_*` zones via `_cleanup.js` purge.
