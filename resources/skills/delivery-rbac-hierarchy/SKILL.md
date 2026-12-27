---
name: delivery-rbac-hierarchy
description: RBAC system of the Delivery App — 20 roles with numeric hierarchy levels (CUSTOMER 0 → MASTER_ADMIN 100), the PERMISSIONS action map, can() actor/target/action checks, requireMinHierarchy gates, legacy ADMIN/STAFF_ADMIN aliases, and JWT shape (no permissions field — derived from role). Use when adding admin routes, debugging 403s, granting actions to roles, or wiring authorize()/requireMinHierarchy middleware.
license: MIT
metadata:
  category: delivery-app
  domain: security
---

# Delivery App RBAC & Hierarchy

## Files
- `lib/backend/permissions.js` — ROLES, HIERARCHY, PERMISSIONS, `can()`
- Middleware: `authenticateToken` → session middleware → `authorize(action)` → `requireMinHierarchy(level)`

## Roles & hierarchy (higher = more power)

| Level | Roles |
|-------|-------|
| 100 | MASTER_ADMIN (wildcard bypass) |
| 90 | SUPER_ADMIN |
| 80 | OPERATIONS_ADMIN (=legacy `ADMIN`), FINANCE_ADMIN, SECURITY_ADMIN, PLATFORM_ADMIN |
| 70 | RBAC_ADMIN, GOVERNANCE_ADMIN, INFRASTRUCTURE_ADMIN, MARKETING_ADMIN, ANALYTICS_ADMIN, LOGISTICS_ADMIN |
| 60 | MERCHANT_ADMIN, DRIVER_ADMIN, CATALOG_ADMIN |
| 55 | SUPPORT_ADMIN (=legacy `STAFF_ADMIN`), DISPUTE_ADMIN |
| 20 | SHOP_OWNER |
| 10 | DELIVERY (actions: just `['view']`) |
| 0 | CUSTOMER |

## How authorization works

1. **JWT contains only `{id, role, sessionId}`** — no permissions claim.
   `permissionsProvider`/`authorize()` derives the action list from the role at
   runtime; admin roles get effective wildcard treatment in the Flutter admin app.
2. **`can(actorRole, targetRole, action)`** — three gates:
   - MASTER_ADMIN actor → always true; target MASTER_ADMIN → always false
   - Actor hierarchy must be **strictly greater** than target's
   - Action must be in the actor's `PERMISSIONS[role].actions`
3. **`requireMinHierarchy(n)`** — router/route gate on the caller's hierarchy
   level regardless of named actions. Standard gates:
   - Mutating admin routes → `requireMinHierarchy(50)`
   - Merchant/driver/catalog mgmt routers → 60
   - Platform config → `requireMasterAdmin`

## Rules when touching routes

- Every mutating route needs **both** an action gate and a hierarchy gate —
  `authorize('view')` alone is NOT sufficient (DELIVERY holds `view`; this exact
  BFLA gap was fixed across notifications, driver-ops, merchant-mgmt, pim).
- New actions MUST be added to the `PERMISSIONS` map or every non-MASTER_ADMIN
  gets 403 (authorize fails closed; see RBAC-ACTIONS fix where `order.view`,
  `finance.edit`, `asset.*`, `workflow.*` were missing and locked out admins).
- Never hardcode role arrays (`['ADMIN','MASTER_ADMIN']`) — use the shared
  8-role `ADMIN_ROLES` constant or you silently lock out FINANCE/SUPPORT/
  DISPUTE/GOVERNANCE/INFRASTRUCTURE admins.
- Legacy aliases: `ADMIN`→OPERATIONS_ADMIN, `STAFF_ADMIN`→SUPPORT_ADMIN are
  spread-copied into PERMISSIONS (not referenced).

## Debugging a 403

1. Check route order: is there an `authorize('X')` whose action isn't in the
   caller's role map?
2. Is there a `requireMinHierarchy(50)` on the router the caller doesn't clear?
3. Does `PERMISSIONS[role].actions` include the exact string (typo = fail closed)?
4. For SHOP_OWNER self-service routes: look for `:self` suffixes and
   `_requireShopOwnership`-style ownership middleware — permission alone isn't
   enough.

## Tests
- `tests/unit/rbac.test.js` — full matrix incl. hierarchy boundaries.
- Content-assertions in `admin-auth.test.js` lock gates onto specific routes.
