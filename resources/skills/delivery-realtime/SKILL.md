---
name: delivery-realtime
description: Complete reference for the Delivery App's real-time Socket.IO subsystem — the EVENTS map in lib/backend/services/socket.gateway.js, room targeting helpers (toRoom/toUser/toShop/toDriver/toOrder/toAdmins/toDrivers), the Socket.IO Redis adapter fallback (in-memory when Redis is down), the Flutter shared socket client (lib/socket_service.dart) and per-app providers (admin/merchant/driver socket services), the web console socket clients, and the persisted dispatch state (lib/backend/dispatch/state-persist.js PersistedMap). Covers event emission patterns, room joins on connect, and the special events NOT in the EVENTS map (e.g. delivery_otp). Use when adding real-time push, wiring new socket events between web admin/consoles and Flutter, debugging lost/duplicate events, or working with driver offer windows, order updates, or wallet pushes. Cross-references mem:delivery-backend-core, mem:delivery-consoles, mem:delivery-order-lifecycle.
---

# Delivery Realtime (Socket.IO)

## Overview

Socket.IO runs on the same HTTP server as Express. Auth via JWT in `socket.handshake.auth.token`. **Every socket auto-joins `user_{id}` on connect** — `toUser(userId)` reaches BOTH web consoles and Flutter for whoever is logged in as that user. When Redis is down, the adapter falls back to in-memory (single-process only).

## Event Map (lib/backend/services/socket.gateway.js, EVENTS L1-54)

| Event string | Constant | Emitted from |
|--------------|----------|--------------|
| `order_updated` | ORDER_UPDATED | lifecycle transitions, controllers |
| `new_shop_order` | ORDER_CREATED | order creation → `toShop(shopId)` |
| `new_admin_order` | ADMIN_ORDER_CREATED | order creation (admin rooms) |
| `new_delivery_assigned` | DELIVERY_ASSIGNED | driver assignment → `toDriver` |
| `driver_location_updated` | DRIVER_LOCATION | driver GPS PATCH |
| `driver_offer_window` | DRIVER_OFFER | preMatchDriver offer → driver room |
| `rebalance_ping` | DRIVER_REBALANCE | dispatch rebalance |
| `auto_suspended` | DRIVER_SUSPENDED | auto-suspend engine |
| `ghosting_release` | GHOSTING_RELEASE | ghost-driver release |
| `fleet_state_updated` | FLEET_STATE | fleet batch state |
| `otp_generated` | OTP_GENERATED | OTP create |
| `otp_verified` | OTP_VERIFIED | OTP verify success → `order_{id}` + shop |
| `otp_failed_attempt` | OTP_FAILED | wrong OTP (attempts count) → `order_{id}` |
| `notification` | NOTIFICATION | notification service |
| `unread_count` | UNREAD_COUNT | notification unread count |
| `bot_message` / `bot_typing` / `bot_broadcast` / `bot_escalation` | BOT_* | chatbot consumer |
| `risk_alert` / `critical_security_alert` / `suspicious_activity_detected` / `risk_score_updated` / `login_blocked` | RISK_* | security/risk engines |
| `analytics_event` / `shop_analytics_event` / `driver_analytics_event` | ANALYTICS_* | analytics |
| `driver_proximity_alert` | DRIVER_PROXIMITY | admin proximity watch |
| `document_expiry_alert` | DOCUMENT_EXPIRY | doc-expiry engine (see mem:delivery-documents) |
| `payout_processed` | PAYOUT_PROCESSED | finance consumers |
| `shop_products_changed` | SHOP_PRODUCTS_CHANGED | catalog controller → `toShop(shopId)` |
| `shop_data_changed` | SHOP_DATA_CHANGED | catalog controller → `toShop(shopId)` |
| `wallet_updated` | WALLET_UPDATED | withdrawal create, earnings approved → `toUser` |
| `addresses_changed` | ADDRESSES_CHANGED | user controller → `toUser(userId)` |
| `driver_profile_changed` | DRIVER_PROFILE_CHANGED | `PATCH /api/drivers/me` → `toUser(userId)` |

### Events NOT in the EVENTS map (do not assume they're centralized)

- **`delivery_otp`** — emitted in `order-delivery.controller.js:190-199` (order room + customer `user_{order.userId}` + driver `user_{dp.userId}`). Plaintext OTP is sent ONLY via this realtime event (never in group/order HTTP responses — hashes are stripped). Not a constant in EVENTS — grep for it if you need it.

## Room Targeting Helpers (socket.gateway.js L56-94)

```
getIO()            → global.io (guarded, null-safe)
toRoom(room)       → io.to(room) with no-op fallback
toUser(userId)     → user_{id}        (every socket joins this)
toDriver(driverId) → driver_{id}
toOrder(orderId)   → order_{id}
toShop(shopId)     → shop_{id}
toAdmins()         → 'admins'
toDrivers()        → 'drivers'
emit(event, data)  → io.emit (broadcast)
```

### Room joins on connect (server.js ~457-482)

- Every socket: `user_{id}`
- `{role:'shop_owner', id}` → `shop_{shop.id}` (owner's Flutter app AND web console both join this)
- `{role:'driver', id}` → `driver_{id}`
- `{role:'customer', id}` → `user_{id}`
- Admin sockets join `'admins'`

**CRITICAL**: Shop-scoped events (`shop_products_changed`, `shop_data_changed`) MUST target `toShop(shopId)` — `toUser` alone does NOT reach the shop owner, because their Flutter app + web console join `shop_{shopId}`.

## Redis Adapter Fallback (server.js)

- `new Redis()` uses `lazyConnect`, `maxRetriesPerRequest:1`, `connectTimeout`, `on('error')`, and a 4s `Promise.race` — if Redis is down, the adapter falls back to in-memory with a single `[SERVER] Failed to attach Redis adapter` log. No crash.
- `utils/cache.js` has `retryStrategy: null` (one-time log, no infinite reconnect-spam).
- `getRedisHealthClient` error handler present on the health route.
- Distributed lock (`utils/distributed-lock.js`) is **fail-open**: returns `true` (proceed) when Redis is unavailable/not-ready; `false` only after MAX_RETRIES of genuine SET contention. Real data safety lives in DB atomic guards (inventory `UPDATE ... WHERE stock >= qty`).

## Persisted Dispatch State (lib/backend/dispatch/state-persist.js)

- `PersistedMap` — Redis-backed key-value map hydrated on startup (resolves the in-memory dispatch-queue-loss-on-restart debt). Redis down → in-memory fallback.

## Flutter Socket Services

| Provider file | Join | Handlers |
|---------------|------|----------|
| `lib/admin/services/admin_socket_service.dart` | `adminSocketServiceProvider` | admin realtime (orders, driver location, fleet) |
| `lib/shop_owner/services/merchant_socket_service.dart` | `merchantSocketServiceProvider`, emits `{role:'shop_owner', id}` | `shop_data_changed` → invalidate dashboard KPIs/recent orders/profile; `shop_products_changed` → product provider; `wallet_updated` → wallet balance/txns/withdrawals |
| `lib/driver/services/driver_socket_service.dart` | `driverSocketServiceProvider`, emits `{role:'driver', id}` | `wallet_updated` → earnings/withdrawals/balance; `driver_profile_changed` → profile; `addresses_changed` → addresses |

Shared client: `lib/socket_service.dart` (single `SocketService.connect()` used by all apps). Wired into app bootstrap via `ref.watch(...)` in `main_merchant.dart` / `main_driver.dart`.

## Web Console Socket Clients

- `shop-console.js`: `connectSocket()` → `emitShopJoin()` (`{role:'shop_owner', id: currentUser.id}`) wired into `loadShop`; `wireSocketEvents()` handles `new_shop_order`, `order_updated`, `shop_products_changed`, `shop_data_changed`, `wallet_updated` → `refreshCurrentTab()`.
- `driver-console.js`: `emitDriverJoin()` (`{role:'driver', id}`); handles `wallet_updated`, `driver_profile_changed`, `order_updated`, `new_delivery_assigned`.

Both reload the current tab on push so cross-console/admin/Flutter changes appear live.

## Conventions

- Always prefer `EVENTS.*` constants over raw strings in backend emit call sites.
- Verify room targeting before emitting: use `toShop` for shop-scoped, `toUser` for user-scoped, `toDriver` for driver-scoped.
- The `delivery_otp` plaintext event is a special case — never log it; sent only over authenticated socket rooms.
- Backend events that mutate state should be emitted AFTER the `$transaction` commits (withdrawal `wallet_updated` pattern: moved emit out of the transaction to cover both personal + shop-wallet branches).

## Tests / Verification

- Socket smoke test pattern: backend up (Redis first if used), login as `shop@test.com` (user 3) → socket joins `shop_1`; creating a product via catalog API triggers `shop_products_changed` + `shop_data_changed` back to the socket.
- `flutter test` 172/172; `flutter analyze` 0 issues; backend unit suite 740+.

## Cross-References

- `mem:delivery-backend-core` (event consumers, outbox)
- `mem:delivery-consoles` (web console socket clients)
- `mem:delivery-order-lifecycle` (order_updated emissions from lifecycle.transition)
