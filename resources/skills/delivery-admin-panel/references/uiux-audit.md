# UI/UX Audit Findings — Delivery Admin Panel

## Severity Matrix

### CRITICAL (P0) — Fix Immediately

| ID | Issue | Status | Functions |
|----|-------|--------|-----------|
| C1 | CSS missing `.btn-xs` — 100+ table buttons unstyled | **FIXED** | All table action buttons |
| C2 | CSS missing `.btn-gray` — deactivate buttons invisible | **FIXED** | Deactivate/ignore buttons |
| C3 | XSS: 9 SM functions render user data without `escapeHtml()` | **FIXED** | Staff, Roles, Drivers, Customers, Finance, Documents, Support, Risk, Notifications |
| C4 | UM Registrations: 13/15 interactive elements non-functional | **FIXED** | Filter chips, sort, pagination, batch ops, row actions |
| C5 | UM Registrations: event wiring outside try-catch crashes on API error | **FIXED** | renderUmRegistrations |
| C6 | 10 SM old-style functions have no back-link — users trapped | **FIXED** | Staff, Roles, Drivers, Customers, Finance, Documents, Support, Risk, Reports, Notifications |

### HIGH (P1) — Fix Before Next Release

| ID | Issue | Status | Functions |
|----|-------|--------|-----------|
| H1 | `err.message` exposed in 24 UM error handlers (security leak) | **FIXED** | All UM catch blocks |
| H2 | 7 UM functions silently swallow errors with `catch(e) {}` | **FIXED** | Permissions, Verifications, Devices, Sessions, Auth, Groups, Referrals |
| H3 | 13/21 UM functions lack loading spinners | **FIXED** | Dashboard, Roles, Permissions, Verifications, Devices, Sessions, Auth, Groups, Referrals, Analytics, Config, OpsCenter |
| H4 | SM `renderSmReports` has no data table (placeholder only) | **FIXED** | Added recent orders table + quick actions |
| H5 | CSS missing `--card-bg` variable (used 9 times in JS) | **FIXED** | Added to :root |
| H6 | No `:focus-visible` styles (keyboard nav broken) | **FIXED** | Added focus-visible on buttons, chips, inputs, links |
| H7 | Two toast systems (`showToast` vs `umToast`) | **OPEN** | showToast (line 6545) vs umToast (line 2367) |
| H8 | Two modal systems (`.modal` vs `.um-modal`) | **OPEN** | Legacy modal (line 161) vs enterprise modal (line 349) |
| H9 | Duplicate CSS classes (`.kpi-card`/`.um-kpi`, `.chip`/`.um-chip`, `.data-table`/`.tbl`) | **OPEN** | Multiple |

### MEDIUM (P2) — Fix in Next Sprint

| ID | Issue | Status |
|----|-------|--------|
| M1 | No pagination on 12 old-style SM stubs | OPEN |
| M2 | No search on 12 old-style SM stubs | OPEN |
| M3 | No pull-to-refresh on old-style functions | OPEN |
| M4 | Global state clobbering (`window.p`, `window.loadPage`) | OPEN |
| M5 | Inconsistent table CSS classes (`.data-table` vs `.tbl`) | OPEN |
| M6 | Inconsistent stat card classes (`.kpi-card` vs `.stat-card`) | OPEN |
| M7 | Z-index conflicts (quickview at 1000 = modal at 1000) | OPEN |
| M8 | UM Config: no save confirmation, no validation | OPEN |
| M9 | UM Sessions: `active` variable computed but never displayed | OPEN |
| M10 | UM Auth: Reset 2FA is a stub placeholder | OPEN |

### LOW (P3) — Backlog

| ID | Issue | Status |
|----|-------|--------|
| L1 | No keyboard navigation in tab sliders | OPEN |
| L2 | No call-to-action empty states | OPEN |
| L3 | Inline onclick handler complexity (CSP delegation) | OPEN |
| L4 | Permissions: triple `prompt()` with no cancel flow | OPEN |
| L5 | Reports CSV export ignores date filter | OPEN |
| L6 | Roles/Verifications/Devices: destructive actions lack confirmation dialogs | OPEN |
| L7 | No `prefers-reduced-motion` media query | OPEN |
| L8 | No dark mode support | OPEN |
| L9 | Responsive workspace layout breaks on tablets (<900px) | OPEN |
| L10 | Duplicate `@media (max-width: 768px)` block in CSS | OPEN |

## Feature Coverage (SM old-style functions)

| Feature | Count (out of 38) | Percentage |
|---------|-------------------|------------|
| Back-link to workspace | 15/38 | 39% |
| Search | 4/38 | 11% |
| Filter | 4/38 | 11% |
| Sort | 2/38 | 5% |
| Pagination | 7/38 | 18% |
| Pull-to-refresh | 1/38 | 3% |
| Empty state | 38/38 | 100% |
| Error handling | 38/38 | 100% |
| Loading spinner | 38/38 | 100% |
| CRUD actions | 10/38 | 26% |

## Feature Coverage (UM functions)

| Feature | Count (out of 21) | Percentage |
|---------|-------------------|------------|
| Search/Filter | 6/21 | 29% |
| Pagination | 6/21 | 29% |
| Loading spinner | 21/21 | 100% (after fix) |
| Error handling | 21/21 | 100% (after fix) |
| Event wiring (addEventListener) | 6/21 | 29% |
| Inline onclick (CSP delegation) | 15/21 | 71% |

## CSS Audit Scores

| Category | Score | Notes |
|----------|-------|-------|
| Core Component Styles | 8/10 | .btn-xs, .btn-gray now added |
| Design Token System | 8/10 | --card-bg added; hardcoded colors in JS remain |
| Accessibility | 2/10 | :focus-visible added; no aria-labels, roles, tabindex |
| Dark Mode | 0/10 | No prefers-color-scheme support |
| Responsive | 5/10 | Basic 768px/480px breakpoints; workspace layout breaks on tablet |
| Animation Consistency | 6/10 | Two toast animation systems coexist |
| Z-index Management | 4/10 | Variables defined but not applied to all inline styles |
| Code Duplication | 5/10 | Two KPI, chip, table, toast, modal systems |
