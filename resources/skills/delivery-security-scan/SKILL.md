---
name: delivery-security-scan
description: Runs the Delivery App's dynamic API security scanner against a live backend. Use whenever the user asks to check the running server's security posture, verify auth/authz/webhook/input hardening at runtime, run an OWASP-style black-box scan, or gate a release/deploy on live security checks. Complements the static scanners (semgrep, gitleaks, npm audit, production_scrutiny.js).
---

# Delivery Security Scan

## Overview

`scripts/security-scan.js` is a self-contained dynamic (black-box) security scanner for the Delivery App backend. It sends real HTTP requests to a **running** server and verifies that the deployed hardening actually holds at runtime — unlike static scanners which only inspect code.

**Model: scan → report → remediate → re-scan until grade A.**

## When to Use

- Before any release/deploy gate (`just audit`, `just release`) when the backend is running
- After hardening changes to auth, RBAC, payments, webhooks, or input validation
- When the user asks "is the server actually secure?" / "run a security check"
- To reproduce a runtime security concern (e.g. "does the webhook really verify signatures?")
- As the dynamic counterpart to `scripts/production_scrutiny.js` (static) and the Bug Hunter skill (source-level)

## Prerequisites

1. Backend running (default `http://loopback-host:3006`). Verify with `curl http://loopback-host:3006/api/health`.
2. Seeded test data — scanner logs in as the seeded users:
   - `customer@test.com` / `test123`
   - `driver@test.com` / `test123`
   - `admin@delivery.com` / `admin123`
3. Run from repo root: `node scripts/security-scan.js`

## Workflow

### 1. Run the scan

```bash
node scripts/security-scan.js                # read-only probes
node scripts/security-scan.js --aggressive   # + rate-limit burst (RATE probes)
node scripts/security-scan.js --json         # machine-readable JSON report
node scripts/security-scan.js --quiet        # summary only
node scripts/security-scan.js --run-unit-tests  # self-check: run the scanner's unit tests via mocha
node scripts/security-scan.js --base-url http://loopback-host:3005
```

Exit codes: `0` = no FAIL, `1` = at least one FAIL, `2` = scanner error / no backend.

### 2. Interpret the report

Each result: `[PASS|WARN|FAIL|SKIP] <ID> [CATEGORY] <name>` + detail.

| Category | What it verifies |
|----------|------------------|
| `AUTHN` | login failure paths, password policy, JWT `alg:none` / tampered-token rejection, protected routes |
| `AUTHZ` | customer→admin 403, driver→shop-mgmt 403, no IDOR on foreign orders, unsigned webhook rejected, admin positive control |
| `INPUT` | SQLi probes inert, oversized body rejected, negative quantity rejected |
| `PAYMENT` | webhook signature verification actually enforced |
| `HEADERS` | Helmet `nosniff`, CSP `frame-ancestors`, CORS no origin reflection, health alive |
| `RATE` | login rate limiter trips at 429 (aggressive only) |

Grade: `A` ≥90%, `B` ≥80%, `C` ≥70%, `D` ≥60%, `F` below. Weighted score down-weights low-severity findings.

- **FAIL** = a real runtime vulnerability → fix it (see below).
- **WARN** = deviation, not necessarily exploitable (e.g. header missing in dev) → judge in context.
- **SKIP** = probe couldn't run (e.g. login unavailable) → not penalized.
- **RATE FAIL/WARN** only appears with `--aggressive`; a WARN (no 429 after 40 tries) may simply mean the dev limiter is relaxed — confirm against `config/rate-limit-settings.json`.

### 3. Remediate FAILs

Follow the project's security conventions (see `.opencode/skills/security-and-hardening` and AGENTS.md Security Audit Reference):

- **AUTHN**: enforce JWT `{ algorithms: ['HS256'] }` in `auth.middleware.js`; keep rate limiters on login/register/change-password; keep the register password schema.
- **AUTHZ**: ensure RBAC `authorize()` / `requireMinHierarchy()` gates admin routes; add ownership checks (e.g. `order.userId !== req.user.id` → 403).
- **INPUT**: `parseInt(x, 10)` + `isNaN` guards; body size cap; reject qty < 1 in order commands.
- **PAYMENT**: keep `verifyWebhook` HMAC-SHA256 (never `return true`); reject unsigned webhooks with 4xx.
- **HEADERS**: keep Helmet CSP with `frame-ancestors`; never weaken `script-src-attr` to `'unsafe-inline'`.

Minimal refactor only — add guards/validation, do not redesign.

### 4. Re-scan until clean

After each fix: restart the backend, re-run `node scripts/security-scan.js --aggressive`, and confirm the FAIL is now PASS with no new FAILs.

## Verification

- Scanner self-test: `cd lib/backend && npx mocha tests/unit/security-scan.test.js --timeout 20000` (probe registry integrity + grading logic).
- Full backend suite: `npm run test:backend:unit` (all `tests/unit/**`).
- `flutter analyze` — 0 issues if any Flutter file was touched.
- `node --check scripts/security-scan.js`.

## Notes / Pitfalls

- The scanner is **read-only by default** — the only writes are a handful of login attempts and deliberately-rejected bad requests. `--aggressive` burns the IP rate-limit quota (login limiter is 30/hr per `config/rate-limit-settings.json`) — run it last, or on a fresh IP/`E2E_TESTING` server, reset via `POST /api/auth/__reset-rate-limits`, and expect subsequent logins to be blocked for an hour otherwise.
- Backend must be **restarted** after backend source changes for the scanner to test the new code.
- Probe endpoints assume seeded data. If a probe SKIPs, it's usually a missing login, not a broken probe.
- The scanner targets the real running server — never point it at a production DB.