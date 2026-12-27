---
name: delivery-consoles
description: Complete reference for the two web role consoles — Shop Console (/admin/shop-console) and Driver Console (/admin/driver-console). Covers the 12 shop tabs and 8 driver tabs, the exact API surface each tab calls, the feature-parity rule (any Flutter Shop Owner lib/shop_owner/ or Driver lib/driver/ feature MUST be mirrored in the matching console JS), real-browser GPS helpers, post-verification read-only enforcement, the Socket.IO sync clients (shop-console.js emitShopJoin/wireSocketEvents, driver-console.js emitDriverJoin/wireSocketEvents), authentication via the wa_jwt cookie + requireWebAdmin, and the CSP-safe no-inline-handler conventions. Use when editing shop-console.js or driver-console.js, adding tabs, adding document/product/wallet/withdrawal features to either console, or checking parity between a Flutter panel and its web console. Cross-references mem:delivery-realtime, mem:delivery-documents, mem:delivery-api-mastery.
---

# Delivery Consoles (Web Role Portals)

## Overview

Two web portals for non-admin roles, served statically at `/admin/js/*.js` (no backend restart needed after JS edits). They share backend APIs with the Flutter apps and are kept at feature parity.

| Console | URL | JS file | Auth | Audience |
|---------|-----|---------|------|----------|
| Shop Console | `/admin/shop-console` | `lib/backend/web-admin/public/js/shop-console.js` | `requireWebAdmin` + `wa_jwt` cookie | SHOP_OWNER |
| Driver Console | `/admin/driver-console` | `lib/backend/web-admin/public/js/driver-console.js` | `requireWebAdmin` + `wa_jwt` cookie | DELIVERY / DRIVER |

Post-login role routing (`admin.js:185`): SHOP_OWNER → shop-console; DELIVERY/DRIVER → driver-console; admin roles → `/admin/dashboard`. `authenticateToken` middleware already reads the `wa_jwt` cookie fallback, so console API calls use `credentials: 'same-origin'` and send the cookie automatically.

## Feature-Parity Rule (IMPORTANT — read before editing)

Whenever you add/modify a feature in the **Flutter Shop Owner panel** (`lib/shop_owner/`) or **Flutter Driver app** (`lib/driver/`), mirror the corresponding function in the matching web console:
- Flutter Shop Owner → `shop-console.js`
- Flutter Driver → `driver-console.js`

Backend APIs are shared — no backend change needed for parity, only the console JS. If a backend endpoint is missing for a Flutter feature, the console feature must wait until the endpoint exists.

## Shop Console — 12 Tabs

Nav order: Dashboard, Analytics, Profile, Documents, Orders, Wallet, Products, Inventory, Promotions, Holidays, Hours, Settings.

| Tab | render fn | API endpoint(s) | Flutter counterpart |
|-----|-----------|-----------------|---------------------|
| Dashboard | `renderDashboard` | `GET /api/shops/me/dashboard` | `shop_owner/dashboard_screen.dart` (ShopDashboardView tab) |
| Analytics | `renderAnalytics` | `GET /api/analytics/merchant` | `shop_owner/analytics_screen.dart` |
| Profile | `renderProfile` | `GET/PATCH /api/shops/me/profile`, `POST /api/shops/me/location` | `shop_owner/registration_screen.dart` |
| Documents | `renderDocuments` | `GET /api/shops/me/document-types`, `GET/POST /api/shops/me/documents`, `GET /api/shops/me/verification-status/recheck` | `shop_owner/verification_detail_screen.dart` |
| Orders | `renderOrders` | `GET /api/orders?limit=50` | `shop_owner/orders_screen.dart` |
| Wallet | `renderWallet` | `GET /api/users/me/wallet`, `GET /api/users/me/wallet/transactions?limit=25`, `GET/POST /api/withdrawals` | `shop_wallet_screen.dart` |
| Products | `renderProducts` | `GET/POST/PUT/DELETE /api/products`, `GET /api/categories` | `shop_owner/products_screen.dart` |
| Inventory | `renderInventory` | `GET/PUT /api/admin/merchant/inventory` (ShopInventory table) | `shop_owner/inventory_screen.dart` |
| Promotions | `renderPromotions` | `GET/POST/PUT /api/promo-codes` | `shop_owner/promotions_screen.dart` |
| Holidays | `renderHolidays` | `GET/POST/DELETE /api/shops/:id/holidays` (KV `shop_holidays_<shopId>`) | `shop_owner/holiday_management_screen.dart` |
| Hours | `renderHours` | `GET/PUT /api/shops/me/hours` | `shop_owner/operating_hours_screen.dart` |
| Settings | `renderSettings` | `GET/PATCH /api/shops/me/notification-rules`, `GET/PUT /api/shops/me/bank-details`, `GET/PUT /api/shops/me/privacy`, `POST /api/auth/change-password` | `settings_screen.dart`, `notification_preferences_screen.dart`, `merchant_privacy_screen.dart`, `settlement_preferences_screen.dart`, `change_password_screen.dart` |

Tab state: `var currentTab = 'dashboard'` + `NAV_ITEMS` array (12 items). Tab switching is plain `renderCurrentTab()` dispatch (no inline handlers).

## Driver Console — 8 Tabs

Nav order: Dashboard, Profile, Availability, Orders, Requests, History, Documents, Wallet.

| Tab | render fn | API endpoint(s) | Flutter counterpart |
|-----|-----------|-----------------|---------------------|
| Dashboard | `renderDashboard` | `GET /api/drivers/me`, `GET /api/drivers/earnings`, `GET /api/drivers/me/orders` | `driver/screens/home_screen.dart` |
| Profile | `renderProfile` | `GET/PATCH /api/drivers/me`, `POST /api/auth/change-password`, `GET/POST/PUT/DELETE /api/users/me/addresses` (+`/default`) | `driver/screens/profile_screen.dart`, `driver/profile/driver_addresses_screen.dart` |
| Availability | `renderAvailability` | `PATCH /api/drivers/me/status`, `PATCH /api/drivers/me/location` | `driver/screens/availability` |
| Orders | `renderOrders` | `GET /api/drivers/me/orders` | `driver/screens/home_screen.dart` |
| Requests | `renderRequests` | `GET /api/drivers/requests/pending`, accept/reject `/api/drivers/requests/...` | `driver/api/driver_api.dart` |
| History | `renderHistory` | `GET /api/drivers/me/orders` filtered to DELIVERED/CANCELLED/RETURNED/REFUNDED | `driver/screens/history_screen.dart` |
| Documents | `renderDocuments` | `GET /api/drivers/me/document-types`, `GET /api/drivers/me/documents-extended`, `GET/POST /api/drivers/me/documents`, `POST /api/drivers/me/documents/:docId/renew`, `POST /api/drivers/me/documents/:docId/re-upload` | `driver/screens/documents_screen.dart` |
| Wallet | `renderWallet` | `GET /api/drivers/earnings`, `GET /api/users/me/wallet`, `GET /api/users/me/wallet/transactions?limit=25`, `POST /api/withdrawals` | `driver/earnings/earnings_detail_screen.dart` |

Both consoles end with `GET /api/web-admin/me` + `POST /api/web-admin/logout` for session management.

## Real-Browser GPS Helpers (both consoles)

Mirror Flutter `Geolocator.getCurrentPosition`:
- `getCurrentPosition()` — calls `navigator.geolocation.getCurrentPosition({enableHighAccuracy:true, timeout:8000})` FIRST; falls back to stored seed coordinates via `fallbackCoords()` (shop-console.js ~L100, driver-console.js ~L137).
- Shop Console: Profile → Location card "📍 Tag Current Location" → `POST /api/shops/me/location` (zones auto-assigned). Driver Console: Availability "📍 Use Current Location" (fills locLat/locLng); My-Addresses modal "Tag Current Location" uses the same helper.
- Reuse these helpers for any future GPS feature — they're defined once per file.

## Post-Verification Read-Only Enforcement

Verified profile/identity/vehicle/location fields become view-only at BOTH API and UI (users can't silently alter data after verification):

| Actor | Verified state | Backend block | Console UI |
|-------|---------------|---------------|------------|
| Shop owner | `Shop.verificationStatus === 'Approved'` | `PATCH /api/shops/me/profile` → 403; `POST /api/shops/me/location` → 403 | Profile/Location cards: fields readonly, Save/Update hidden, "Tag Current Location" disabled, "view-only" hint |
| Driver | `DriverKyc.status === 'VERIFIED'` | `PATCH /api/drivers/me` with name/phone/vehicleType/vehicleNumber → 403 | Profile: Personal+Vehicle readonly, no Save button, vehicle type as readonly text |

Not blocked: driver location/status PATCH, document upload, change password, My Addresses (not admin-verified fields).

## Socket.IO Sync Clients

Both consoles connect Socket.IO for live cross-client sync (see `mem:delivery-realtime` for the full event map):
- Shop: `connectSocket()` → `emitShopJoin()` (`{role:'shop_owner', id: currentUser.id}`) wired into `loadShop`. Handlers: `new_shop_order`, `order_updated`, `shop_products_changed`, `shop_data_changed`, `wallet_updated` → `refreshCurrentTab()` (dashboard/orders/products/inventory/wallet as appropriate).
- Driver: `emitDriverJoin()` (`{role:'driver', id}`); handlers: `wallet_updated`, `driver_profile_changed`, `order_updated`, `new_delivery_assigned`.
- Socket auth via JWT in `socket.handshake.auth.token` (same server).

## Conventions & Gotchas

- **No inline `onclick`/`oninput`/`onchange`** in the consoles — all handlers via `addEventListener` (CSP `script-src-attr 'none'`). innerHTML interpolation uses the local `escHtml()` helper (driver-console.js L63) — NOT the admin.js `escapeHtml`. Document View links use `safeUrl()` (https-only whitelist) + `rel="noopener noreferrer"`.
- Both consoles are single-file IIFEs with module state (`currentTab`, `currentUser`).
- Files served statically — JS edits take effect on browser refresh; no backend restart.
- **Auto-refresh polling** (Flutter `AutoRefresh` State mixin, ~20s) is a low-latency fallback; real-time push is handled by Socket.IO sync (Phase 31) — backend push is not Flutter-only.
- Seeded logins for manual testing: `shop@test.com`/`test123` (Shop Console), `driver@test.com`/`test123` (Driver Console). Verification: `node --check` on both JS files + manual browser check of each tab.

## Cross-References

- `mem:delivery-realtime` (socket events, room targeting)
- `mem:delivery-documents` (document tabs, doc lifecycle, self-service endpoints)
- `mem:delivery-api-mastery` (shared endpoints)
- `mem:delivery-flutter-frontend` (Flutter counterparts for parity)
