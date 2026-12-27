---
name: delivery-admin-panel
description: >
  Complete guide for the Delivery App's web admin panel — a single-file JavaScript SPA (admin.js ~22,450 lines)
  with 90+ render functions, CSP-inline delegation, Shop Management (41 sections, 34 workspaces),
  Enterprise User Management (19 sections), and all admin modules (Orders, Shop Owners, Driver Fleet,
  Finance Hub, Analytics, Fraud, Reconciliation, Operations, Workspace, System, Metrics).
  Use when editing admin panel UI/UX, adding new sections/tabs, fixing CSP onclick handlers,
  debugging render functions, working with the tab slider system, filter bars, modals, toasts,
  or any task involving `lib/backend/web-admin/public/js/admin.js`, `api.js`, or `admin.css`.
---

# Delivery Admin Panel — Complete Reference

## Architecture

| File | Lines | Purpose |
|------|-------|---------|
| `lib/backend/web-admin/public/js/admin.js` | ~22,500 | Single-file SPA: all render functions, CSP delegation, state management |
| `lib/backend/web-admin/public/js/api.js` | ~1,500 | 914+ API methods on `window.Api` object |
| `lib/backend/web-admin/public/css/admin.css` | ~380 | Design tokens, component styles, responsive breakpoints |
| `lib/backend/web-admin/public/dashboard.html` | ~80 | Shell: sidebar, top-nav, `#contentArea` div, script imports |
| `lib/backend/server.js:158` | — | Helmet CSP config: `script-src-attr 'none'` (blocks inline onclick) |

## Recent Updates (Phase 19+)

- **escJs() defined** at admin.js:2353 — handles `\`, `'`, `\n`, `\r` (was missing, caused ReferenceError in 114+ onclick handlers)
- **CSP hardened** — `scriptSrcAttr` changed from `'unsafe-inline'` to `'none'` (delegation handles all onclick)
- **All `err.message` in innerHTML** now wrapped with `escapeHtml()` (~120 locations fixed)
- **showToast/umToast/escapeHtml** added to `_export` array for CSP delegation
- **UM Groups tab** now has full member management UI (add/remove users in groups)
- **UM Referrals tab** now shows per-user referral tree when user is selected
- **Block cascade** — blocking a SHOP_OWNER now suspends their shops; blocking a DRIVER now sets driverState = SUSPENDED
- **UM Registration role picker** — `_umRegRoles` now fetched from API on render
- **UM Config key XSS** — fixed `safeKey` with quote escaping in onclick handlers
- **SM WorkspacePicker KPI** — fixed `byStatus` → `statusDistribution` API field name
- **DF Attendance/Performance/Leaderboard** — fixed hardcoded sort/date values to read from DOM
- **usSecurityEvents** — now passes `userId` param to backend for per-user filtering

## CSP Delegation System

Helmet v4+ sets `script-src-attr 'none'` which blocks ALL inline `onclick="..."` handlers. The admin panel uses a delegation workaround:

1. **Click handler** (`admin.js:725`): Intercepts all clicks, reads `onclick` attribute text from the event target (walks up ancestors)
2. **`_evalExpr(str)`** (`admin.js:390`): Evaluates simple expressions — variable lookups (`window[x]`, `document.getElementById('id')`), string literals, ternaries, method chains
3. **`_execStmts(code)`** (`admin.js:450`): Splits on `;`, handles `var x = expr`, `if(cond)expr`, `.then(function(){...})` promise chains
4. **`_genHandler(code)`** (`admin.js:552`): Wraps multi-statement code in async IIFE, evaluates via `eval()`
5. **`_resolveFn(name)`** (`admin.js:436`): Resolves function names by checking `window[name]`, then ancestor elements for closure references
6. **`matchChangeCode(code, el)`** (`admin.js:693`): Handles `onchange` delegation (permission checkboxes, config toggles)

**Critical constraint**: All onclick code runs through `eval()`. Closure variables from IIFEs are NOT accessible. Use `window.*` exports for state that needs to persist across delegated clicks.

## State Management

| Variable | Scope | Purpose |
|----------|-------|---------|
| `window.smTab` | Global | Active Shop Management section tab |
| `window.smCurrentShopId` | Global | Currently selected shop ID |
| `window._sm*Tab` | Per-workspace | Active sub-tab within each workspace (e.g., `_smOrdersTab`) |
| `window._sm*FV` | Per-workspace | Filter values for each workspace (31 total) |
| `window.umTab` | Global | Active User Management section tab |
| `window.umCurrentUserId` | Global | Currently selected user ID |
| `window.p` | Global (clobbered) | Current page for paginated views |
| `window.loadPage` | Global (clobbered) | Current page loader function |
| `window._containerRef` | Global | Most recently clicked container element (set by click delegation at line 725) |

## Tab Slider System

`renderSmTabSlider(tabs, activeTab, tabVar, onClickBody, uid)` — reusable horizontal scrollable tab bar:

```javascript
renderSmTabSlider(
  [{id:'dashboard',label:'&#128202; Dashboard'}, ...],  // tab array
  window.smTab,                                            // active tab id
  'x',                                                     // unused (pass 'x')
  'onclick="window.smTab=\'__TAB_ID__\';renderFn(...)"',  // onclick template with __TAB_ID__ placeholder
  'uid_prefix'                                             // unique DOM id prefix
)
```

Returns HTML with ◀ ▶ arrow buttons, scrollable track, auto-centering active tab, mouse wheel support.

**Used in**: SM main section nav (41 tabs), UM section nav (19 tabs), all 34 workspace sub-tab bars.

## Filter Bar System

`renderSmFilterBar(cfg)` — reusable filter bar builder:

```javascript
renderSmFilterBar({
  id: 'orders',           // prefix for element IDs
  search: true,           // show search input
  searchPlaceholder: 'Search orders...',
  filters: [              // dropdown filters
    { id: 'status', label: 'Status', options: [{v:'',l:'All'},{v:'PENDING',l:'Pending'},...] }
  ],
  dateRange: true,        // show From/To date pickers
  resultCount: 25,        // result count display
  onApply: 'fnName',     // function to call on Apply
  onClear: 'fnName'      // function to call on Clear
})
```

`smFilterMatch(item, fv, textFields)` — client-side filter matching with text search, field matching, date ranges.

## Workspace Architecture

### Section Navigation (top-level)
- SM: 41 tabs (Dashboard, Shops, 360° View, General, KYC, Branches, Staff, Roles, Hours, Zones, Drivers, Catalog, Approval, Inventory, Orders, Customers, Wallet, Finance, Settlements, GST, Promotions, Reviews, Performance, Documents, Support, Risk, Violations, Audit, Settings, Operations, Reports, Notifications, Timeline, Integrations, Health, Automation, Jobs, Monitoring, Recovery, AIOps, Command Center)
- UM: 19 tabs (Dashboard, Directory, Registrations, Roles, Permissions, Verification, Devices, Sessions, Auth, Groups, Referrals, Risk & Security, Comms, Timeline, Audit, Analytics, Reports, Config, Ops Center)

### Workspace Pattern (new-style)
When a shop is selected (`smCurrentShopId` set), workspace functions render with:
1. Header with back-link button + shop name
2. `renderSmTabSlider` for sub-tabs
3. Sub-tab body div
4. Sub-tab render function that loads content into body div

### Old-Style Pattern (no workspace)
When no shop is selected, `renderSmGenericList` shows a paginated shop list. Old-style functions (Staff, Roles, Drivers, etc.) render directly into `smContent` without sub-tabs.

## Design Tokens (CSS `:root`)

```css
--primary: #6366f1;  --primary-dark: #4f46e5;  --primary-light: #eef2ff;
--success: #10b981;  --warning: #f59e0b;  --danger: #ef4444;  --info: #3b82f6;
--gray-50..900;  --card-bg: #fff;  --primary-rgb: 99,102,241;
--radius: 8px;  --shadow;  --shadow-lg;
--z-sidebar: 90;  --z-nav: 100;  --z-dropdown: 200;  --z-modal: 1000;  --z-toast: 2000;
```

## Component Classes

| Class | Usage |
|-------|-------|
| `.btn` / `.btn-sm` / `.btn-xs` | Buttons (base / small / extra-small) |
| `.btn-primary` / `.btn-outline` / `.btn-danger` / `.btn-success` / `.btn-warning` / `.btn-gray` | Button variants |
| `.card` / `.card-header` | Card containers |
| `.tbl` / `.um-table` / `.data-table` | Data tables (all equivalent, use `.tbl`) |
| `.badge` / `.badge-success` / `.badge-danger` / `.badge-warning` / `.badge-info` / `.badge-gray` / `.badge-primary` | Status badges |
| `.kpi-card` / `.kpi-card.success` / `.warning` / `.danger` / `.info` | KPI stat cards with left accent |
| `.form-control` / `.form-label` / `.form-group` | Form inputs |
| `.sub-nav` / `.sub-nav-btn` / `.sub-nav-btn.active` | Legacy sub-navigation (still used in non-SM/UM sections) |
| `.chip` / `.chip-active` | Filter chips |
| `.loading` / `.spinner` | Loading states |
| `.error-state` / `.empty-state` | Error and empty states |
| `.modal-overlay` / `.modal` / `.modal-header` / `.modal-body` | Legacy modal |
| `.um-modal-overlay` / `.um-modal` / `.um-modal-header` / `.um-modal-body` / `.um-modal-footer` | Enterprise modal |
| `.um-toast-host` / `.um-toast` / `.um-toast-success` / `.um-toast-error` / `.um-toast-info` | Toast notifications |
| `.toolbar` / `.search-input` / `.search-box` | Toolbar layout |
| `.switch` / `.slider` | Toggle switches |

## Shared Helper Functions

| Function | Line | Purpose |
|----------|------|---------|
| `escapeHtml(s)` | 2348 | XSS protection — 5-char escape |
| `umDataTable(headers, rowsHtml, opts)` | 2350 | Table builder with scroll wrapper |
| `umToolbar(opts)` | 2358 | Enterprise toolbar builder (search, filter chips, refresh) |
| `umToast(type, msg)` | 2367 | Enterprise toast notification (3.5s auto-dismiss) |
| `renderSmFilterBar(cfg)` | 2383 | Reusable filter bar builder |
| `smFilterMatch(item, fv, textFields)` | 2458 | Client-side filter matching |
| `renderSmTabSlider(tabs, active, tabVar, onClick, uid)` | 2485 | Horizontal scrollable tab bar |
| `openUmModal(opts)` | 2527 | Async modal with save callback |
| `umConfirm(title, bodyHtml, onConfirm)` | 2572 | Confirmation dialog |
| `bindToolbar(section, container, loadFn)` | 2581 | Binds search/filter/refresh events to toolbar DOM |
| `renderPagination(total, page, pageSize)` | 2617 | Standalone pagination renderer |
| `showToast(msg, type)` | 6545 | Legacy toast (used in wallet/workspace views — coexists with `umToast`) |
| `renderSmGenericList(container, section, label, icon)` | 10665 | Cross-shop paginated list fallback |
| `switchUmTab(tab, userId)` | 337 | Switches UM section tab + optional user context |
| `refreshUmTab()` | 343 | Re-renders current UM tab content |
| `umAction(action, id, extra)` | 350 | Central UM action dispatcher (block/unblock/approve/reject via API map) |
| `renderToolbar(section, ...)` | 2329 | Legacy toolbar builder (older pattern, uses `pageState`) |
| `_adminRole()` | 6484 | Returns current admin role string |
| `_isSeniorAdmin()` | 6485 | Checks if MASTER_ADMIN or FINANCE_ADMIN |

**Note**: `showToast` (line 6545) and `umToast` (line 2367) are separate systems. New code should use `umToast`. Old workspace views still use `showToast`.

### `_export` Mechanism (line 22369)

At the end of the IIFE, a `_export` array of 209 function names is iterated to expose them as `window.*` globals. Any new function that needs to be callable from `onclick` must be added to this array or explicitly assigned via `window.fnName = fnName`.

## Known Issues & Patterns

### CSP Violation Reports
All inline `onclick` attributes generate CSP violation reports in browser console. This is expected — the delegation handler reads `[onclick]` attribute text and evaluates it. The browser still logs the violation. No functional fix needed.

### Global State Clobbering
`window.p` and `window.loadPage` are shared across all paginated views. Only one paginated view should be active at a time. Workspace functions avoid this by using per-workspace `window._sm*Tab` state.

### Prisma v6 PromoCode quirk
`prisma.promoCode.create` rejects `shopId: id` (scalar). Use two-step: create without shopId, then `prisma.promoCode.update` to set it.

### Frozen Zones
`lib/backend/`, `docs/`, `infra/`, `schema.prisma`, `docker-compose.yml` are frozen — do not modify.

## Verification Commands

```bash
node --check lib/backend/web-admin/public/js/admin.js   # Syntax check
node --check lib/backend/web-admin/public/js/api.js     # API syntax check
node --check lib/backend/api/admin.shop-mgmt.routes.js  # Backend routes syntax
node --check lib/backend/api/admin.users.routes.js      # UM routes syntax
flutter analyze                                           # Flutter: 0 errors, 0 warnings expected
flutter test                                              # Flutter: 172/172 expected
npm run test:backend:unit                                 # Backend: 902/902 expected (npx mocha spec glob)
```

## References

- `references/uiux-audit.md` — Full UI/UX audit findings, severity matrix, fix checklist
- `references/workspace-inventory.md` — Complete inventory of all 72 renderSm* functions with capabilities
