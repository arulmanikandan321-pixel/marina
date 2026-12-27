---
name: delivery-notifications-fcm-email
description: Notification subsystem of the Delivery App — FCM push (fcm.service), email transport (email.service jsonTransport/fallback), in-app notifications with preference gating, admin campaign sends (rate limits, 429 in-progress guard, audit), notifyAdmins/notifyDrivers fail-closed preference filtering, and token validation. Use when adding notifications, debugging missing pushes/emails, wiring campaigns, or touching notification preferences.
license: MIT
metadata:
  category: delivery-app
  domain: support
---

# Notifications / FCM / Email

## Layers

1. **In-app** — `Notification` + `NotificationLog` + `NotificationPreference`
   rows (support_schema domain).
2. **Push** — `fcm.service.js` `sendPush`: validates tokens first (drops <80
   chars or non-alphanumeric — NOTIF-4 quota protection), topic fallback,
   collapsed/notification message forms; errors are swallowed + logged
   (push is never Tier-0).
3. **Email** — `email.service.js`: real transport when configured; **jsonTransport**
   dev fallback writes to console; `sendMail` callback style; missing
   transport fails soft.

## Preference gate (fail-closed)

`notifyUser` checks `NotificationPreference.push` before sending.
`notifyAdmins`/`notifyDrivers` filter the audience to users whose `push`
preference is true — **empty preference set = no broadcast** (NOTIF-2). A DB
error in the preference query also results in no send. Do not "fix" this to
fail-open: spamming everyone is worse than dropping a notification.

## Admin campaigns (`admin.notifications.routes.js`)

- Router-wide `authorize('view')` **+ `requireMinHierarchy(50)`** (BFLA-NOTIF —
  view roles could otherwise blast all users).
- `POST /campaigns/:id/send`: shared `maybeNotifyLimiter` (10/min/IP from
  `middleware/rate-limit.middleware.js`); an already-sending campaign returns
  **429** (status==='sending' guard); audit `CAMPAIGN_SEND_TRIGGERED`.
  `POST /ab-tests/:id/execute` carries the same limiter.
- **LIMITERS ARE PER-ROUTE, NEVER router-wide** (fixed 2026-08-24,
  commit 0719d4cb): `maybeNotifyLimiter` was briefly on `router.use`, which
  429'd the admin's own Logs/Analytics reads after 10 clicks/min. Reads are
  protected by auth+hierarchy only. See skill `backend-rate-limit-scoping`.
- Email campaigns mirror this via `campaignSendLimiter` (5/min) on
  `/admin/campaigns/:id/send` in email.routes.js.
- Broadcast targeting whitelist: non-admin targetRoles only; `'ALL'` requires
  MASTER/SUPER_ADMIN (CHAT-6).

## Rate-limit middleware conventions

`maybeNotifyLimiter` pattern: express-rate-limit keyed on IP, **E2E-mode
passthrough** (`E2E_TESTING=true` → no-op unless `X-E2E-RateLimit-Enabled: 1`),
mirrors admin.wallet.routes.js. Apply the same shape to new sensitive routes.

## Audit expectations

Mutations that notify (doc verify/reject, KYC actions, penalties) log via
`recordAudit`; explicit user-notification endpoints use per-(resource,message)
60s cooldowns returning 429 "Duplicate notification suppressed" (NS-1).
Silent state transitions without notification are BY DESIGN — admins trigger
notify explicitly.

## Debugging "no notification arrived"

1. Preference row exists and `push: true`? (Fail-closed default = drop.)
2. FCM token length/format valid?
3. Campaign stuck in `sending`? (Previous run crashed mid-send — reset status.)
4. E2E environment? Limiter passthrough needs the header flag.
5. Check `NotificationLog` for delivery attempts before assuming service failure.
