---
name: backend-rate-limit-scoping
description: Rate-limiter scoping rules for the Delivery App backend — never apply express-rate-limit middleware router-wide on admin routers (it 429s the admin's own read tabs); scope limiters to blast/mutating endpoints only, and verify with the one-shot restart + burst-read test. Use when adding rate limiting, when an admin UI shows "Too many requests"/429 errors, when auditing limiter placement, or before touching rate-limit.middleware.
---

# Rate-Limiter Scoping (Delivery App backend)

## The bug this skill prevents (2026-08-24, commit 0719d4cb)

`maybeNotifyLimiter` (10/min per IP) was applied **router-wide** in
`lib/backend/api/admin.notifications.routes.js`:

```js
// WRONG — counts every read against the 10/min cap
router.use(authenticateToken, requireMinHierarchy(50), authorize('view'), maybeNotifyLimiter);
```

An admin clicking through Notification Center tabs (Dashboard → Templates →
Campaigns → Logs → Analytics …) fires >10 reads/min → every tab returns
429 `"Error: Too many notification requests. Please try again later."`
The UI looked broken; the backend was "working as (mis)configured".

## RULES

1. **Never put a limiter in `router.use(...)`.** Router-wide limiters punish
   the admin's own browsing. Limiters exist to protect expensive/abusable
   *actions*, not reads.
2. **Scope limiters per-route, on blast/mutating endpoints only:**
   - bulk sends / blasts (`POST .../send`, `POST .../execute`)
   - auth endpoints (login/OTP/forgot/reset — these DO belong on the route)
   - notification/notify endpoints (`maybeNotifyLimiter` on admin notify
     routes in shop-mgmt / driver-documents)
3. **Reads are protected by auth + hierarchy gates, not rate limits.**
4. When you find a limiter on a `router.use`, treat it as a BUG: move it to
   the individual expensive routes, keep everything else on the `use` line.

## Correct pattern

```js
// auth + RBAC router-wide (cheap, no cap)
router.use(authenticateToken, requireMinHierarchy(50), authorize('view'));

// limiter ONLY on the blast endpoint
router.post('/campaigns/:id/send', maybeNotifyLimiter, async (req, res, next) => { ... });
router.post('/ab-tests/:id/execute', maybeNotifyLimiter, async (req, res, next) => { ... });
```

Shared limiter factories live in `lib/backend/middleware/rate-limit.middleware.js`
(`maybeNotifyLimiter`, E2E passthrough via `X-E2E-RateLimit-Enabled` header).
Auth route limiters (login/OTP/forgot/reset) live in
`controllers/auth/auth.routes.js` + `email.routes.js` — those are per-route
already; do not "consolidate" them into a `router.use`.

## Diagnosis recipe (admin UI shows 429 / "Too many …")

1. `rg -n "router.use.*[Ll]imiter" lib/backend --glob "*.js"` — router-wide
   limiters are bugs (except deliberate global API limiter in server.js).
2. `rg -n "Limiter|rate-limit" <the route file>` — find what's applied where.
3. Identify the blast endpoints actually needing the cap; move the limiter
   there; drop it from `router.use`.
4. Update the content-assertion test in
   `lib/backend/tests/unit/admin-auth.test.js` (it asserts the exact
   `router.use(...)` string — it WILL fail until updated).

## Verification recipe (one-shot, per backend-restart-await skill)

All in ONE bash command (server dies between invocations):

1. Kill port-3006 listeners → start server → bounded `/api/health` poll.
2. Fresh `POST /api/auth/login` → bearer token.
3. Hit each Notification Center read endpoint 2-3× (logs, analytics,
   dashboard, templates, campaigns, schedules, delivery-queue, channels)
   — all must be 200.
4. Burst test: 10 rapid reads of the same endpoint — all 200 (was 429).
5. Blast endpoint still exists and carries the limiter (content assertion).
6. Browser walk (Playwright): open every Notification Center tab, assert no
   "Too many" text anywhere in `#contentArea`.
7. `npx mocha lib/backend/tests/unit/admin-auth.test.js` — green.

## Related gotchas hit the same session (do not repeat)

- `umToast(msg)` escapes internally — never wrap the message in
  `escapeHtml()` again (double-escaping shows `&#39;`).
- Delegated `data-onclick` ✕/Cancel buttons bypass modal close cleanup —
  intercept them in a capture-phase click listener that routes through
  `close()`/`closeModal()`.
- Legacy inline `<style>` blocks in console HTML **shadow** the extracted
  CSS files (cascade order) — tokenize or delete them, don't edit only the
  extracted file and assume it took effect.
- Dark-mode token audit: extract every `var(--x)` used in JS/CSS and diff
  against tokens *defined* in admin.css. Nonexistent tokens silently fall
  back (often `#fff`) — `--bg-card`, `--text`, `--accent` were all used
  undefined. Also every value-carrying `:root` token needs a
  `[data-theme="dark"]` override (`--card-bg` was missed once).
