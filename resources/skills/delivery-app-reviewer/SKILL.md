---
name: delivery-app-reviewer
description: Systematic multi-layer code review and bug fixing for the Delivery App (Flutter + Node.js/Express + PostgreSQL). Use when asked to review, audit, or fix bugs across backend, Flutter frontend, test infrastructure, admin panel, or driver app. Covers common bug patterns, test validation, and fix verification.
---

# Delivery App — Code Reviewer

## Workflow

### 1. Identify the Layer

| Layer | Path | Tools |
|-------|------|-------|
| Backend | `lib/backend/` | `npm run test:backend:unit`, grep for `prisma.` refs, check route files |
| Flutter | `lib/*.dart` | `flutter analyze`, `flutter test` |
| E2E Tests | `lib/backend/tests/e2e/` | Node directly (not jest/mocha) |
| Admin Web | `lib/backend/web-admin/` | Cookie-based auth, Express routes |

### 2. Common Bug Categories

**Backend Runtime Crashes:**
- `prisma.<modelName>` referencing non-existent Prisma model (check `schema.prisma`)
- Missing `parseInt` guard on `req.params.id` → add `isNaN` check
- `session.user` undefined in web-admin routes → use `result.user` from DB query
- `sort()` mutating arrays → `[...arr].sort()`
- Async IIFE in web admin onclick handlers — `_genHandler` must preserve async wrapper, not strip it
- Container race in .then() callbacks — capture `container` reference at click time via `window._containerRef`

**Flutter Crashes:**
- Unsafe `as` casts on dynamic JSON — use `as num?` then `.toInt()`/`.toDouble()` instead of bare `as int`
- `Row(baseline: TextBaseline.alphabetic)` + `Spacer()` in unbounded width → use `Wrap`
- `FutureProvider.family` with `DateTime.now()` as key → change to plain `FutureProvider`
- FocusNode not disposed in dialogs — create as field, dispose in callback
- StreamSubscription not cancelled in StateNotifier — override dispose()

**Test Infrastructure:**
- Assertion functions that silently pass (console.warn instead of throw) — all 18 assertion functions must throw on failure
- Inline function tests in integration tests — test the real service, not self-contained inline code
- Port hardcoded as `3006` → use `process.env.E2E_PORT || 3006`
- `POST /api/orders` without prior `POST /api/cart/sync` → `500 "Order items do not match cart contents"`
- `cleanupTestState` is no-op → implement real Prisma cleanup

**Security:**
- `error: err.message` leaking internal details → `error: 'Internal server error'`
- Unwrapped route handlers (missing try/catch) → add `try/catch` with next(err)
- Webhook verification with `return true` fallback → always reject when secret missing

### 3. Fix Verification

```bash
# After any backend change
npx mocha  # backend unit + integration, 902/902 passing

# After any Flutter change
flutter analyze
flutter test

# After any E2E test change
# (requires restarting backend to reset IP rate limiter)
node lib/backend/tests/e2e/test-scenario-<N>.js

# Full production scrutiny
npm run scrutiny
```

### 4. Known Quirks

- Backend starts even if DB unreachable (routes fail at runtime)
- E2E login rate limited to 15/hr per IP → restart server between test runs
- `_runner.js` manages server lifecycle for full suite; tests assume server on 3006
- `schema.prisma` is frozen — do not modify
- `lib/backend/`, `docs/`, `infra/` are frozen zones
- `PORT` defaults to 3005, E2E tests expect 3006 — set `E2E_PORT` env var
