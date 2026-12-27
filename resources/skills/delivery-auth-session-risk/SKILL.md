---
name: delivery-auth-session-risk
description: Auth/session/risk engine of the Delivery App — login with sessionId-bound JWTs, refresh rotation + family replay detection, OTP verification with risk scoring (geo/device/behavior analyzers), auto-lockout after 10 consecutive failures, the full rate-limiter inventory with keyGenerator rules, and E2E limiter toggles. Use when touching auth routes, debugging login blocks/401s/429s, adding rate limiters, or working on OTP/risk flows.
license: MIT
metadata:
  category: delivery-app
  domain: security
---

# Auth / Session / Risk Engine

## Login flow (auth.service.js — singleton)

Order of checks matters: invalid creds (log failed attempt) → blocked user →
deactivated → email-verification gate (`requiresEmailVerification`) → risk
engine verdict → success. Consequences:
- 10 **consecutive** failures → `isBlocked` auto-lockout + AUDIT_LOG.
- JWT = `{id, role, sessionId}` ONLY — no permissions claim; every request's
  session must exist, be unrevoked, and unexpired (`session.middleware.js`).
  Missing/invalid `sessionId` in token → rejected.
- Password policy: 8+ chars, mixed case + digit (production regex).

## Refresh rotation

`updateMany({ where: { token, revokedAt: null } })` CAS guard — a raced refresh
rotates exactly once; second use hits revoked family → **replay detection
revokes the whole family**. Never replace with find→update.

## OTP + risk scoring

`verifyOtp` feeds three analyzers (all pure functions):
- `geoAnalyzer` — new IP vs UserBehaviorProfile history (+15)
- `deviceAnalyzer` — new device fingerprint (+10)
- `behaviorAnalyzer` — recent failed-login counts (>3→+25, >8→+55)

`risk-calculator`: score capped at 100; thresholds CRITICAL>90/HIGH>75/
MEDIUM>50/LOW>25 else SAFE; `isSafe` decides allow/block. Risk state lives in
DB (`UserBehaviorProfile`, `UserLoginHistory`, `SecurityEventLog`) — **E2E runs
must reset these rows** plus restart the server for the in-memory IP limiter.

## Rate limiter inventory (auth.routes.js / email.routes.js / etc.)

| Limiter | Window | keyGenerator |
|---------|--------|--------------|
| login | 50/hr | `getClientIp` |
| verify-admin-otp (adminOtpLimiter) | 10/15min | getClientIp |
| verifyOtpLimiter | per config | getClientIp |
| refresh | 10/min session + 50/hr IP | both |
| forgot-password | 5/15min | ip |
| reset-password | 10/15min | ip |
| withdrawal approve | 10/min | ip |
| campaign send (email) | 5/min | ip |
| zone resolve | 30/min | ip |

**Rules:** every limiter needs an explicit `keyGenerator` (F20/F21 — behind a
proxy, default keying maps all requests to one bucket AND the historic
`ipKeyGenerator(req)` misuse disabled limiting app-wide; correct form is keyed
on `req.ip`). E2E passthrough: limiters no-op under `E2E_TESTING=true` unless
`X-E2E-RateLimit-Enabled: 1`; test-only reset endpoint
`POST /api/auth/__reset-rate-limits` and `__verify-email` (loopback-host+E2E guarded)
exist in publicPaths.

## Web admin auth

Cookie `wa_jwt` fallback in `authenticateToken`; session expiry checked via
`expiresAt < new Date()`; global double-submit CSRF middleware covers
cookie-authed mutations.

## Testing anchors
`tests/unit/auth.service.test.js` (login matrix), `auth-refresh-rotation.test.js`
(13), `auth-otp.test.js` (11), `session.middleware.test.js` (13),
`risk-calculator.test.js`, `risk-analyzers.test.js`.
