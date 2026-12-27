# Workspace Inventory — All renderSm* Functions + Shared Utilities

## Architecture Classification

| Category | Count | Description |
|----------|-------|-------------|
| A — Helpers | 2 | renderSmFilterBar, renderSmTabSlider |
| B — Infrastructure | 4 | renderSmGenericList, renderSmTabContent, renderSmDashboard, renderSmShopList |
| C — Workspace Picker | 2 | renderSmWorkspacePicker, renderSmWorkspace |
| D — Old-Style (with back-link) | 15 | Single-tab functions with smTab='workspace' back-link |
| E — Old-Style (no back-link) | 10 | Single-tab functions — NOW FIXED with back-links |
| F — New-Style Workspace | 34 | Sub-tab workspaces with renderSmTabSlider |
| G — Nested Inner | 3 | renderSms, renderSmsProviders, renderSmsApis |
| H — Shared Utilities | 19 | Non-render functions (delegation, UM dispatch, toasts, modals, etc.) |

## Shared Utility Functions (19)

| Function | Line | Purpose | Called By |
|----------|------|---------|-----------|
| `escapeHtml(s)` | 2348 | XSS protection — escapes 5 chars | All render functions with user data |
| `umDataTable(headers, rows, opts)` | 2350 | Table builder with scroll wrapper | All UM/SM table views |
| `umToolbar(opts)` | 2358 | Enterprise toolbar builder | UM paginated views |
| `umToast(type, msg)` | 2367 | Enterprise toast (3.5s auto-dismiss) | UM views, workspace views |
| `renderSmFilterBar(cfg)` | 2383 | Filter bar builder | 243 call sites |
| `smFilterMatch(item, fv, textFields)` | 2458 | Client-side filter matching | 217 call sites |
| `renderSmTabSlider(tabs, active, tabVar, onClick, uid)` | 2485 | Horizontal scrollable tab bar | SM/UM nav + 34 workspace sub-tabs |
| `openUmModal(opts)` | 2527 | Async modal with save callback | UM views |
| `umConfirm(title, bodyHtml, onConfirm)` | 2572 | Confirmation dialog | UM views |
| `bindToolbar(section, container, loadFn)` | 2581 | Binds search/filter/refresh to toolbar DOM | UM paginated views |
| `renderPagination(total, page, pageSize)` | 2617 | Standalone pagination renderer | All paginated views |
| `switchUmTab(tab, userId)` | 337 | Switches UM section tab + optional user context | All UM onclick handlers |
| `refreshUmTab()` | 343 | Re-renders current UM tab content | After UM actions |
| `umAction(action, id, extra)` | 350 | Central UM action dispatcher | UM onclick handlers |
| `showToast(msg, type)` | 6545 | Legacy toast (wallet/workspace views) | Old workspace views |
| `renderToolbar(section, ...)` | 2329 | Legacy toolbar builder | Old-style views |
| `renderSmGenericList(container, section, label, icon)` | 10665 | Cross-shop paginated list fallback | All SM sections |
| `_adminRole()` | 6484 | Returns current admin role string | Role checks |
| `_isSeniorAdmin()` | 6485 | Checks MASTER_ADMIN or FINANCE_ADMIN | Permission gating |

### `_export` Mechanism (line 22369)

At end of IIFE: iterates `_export` array of 209 function names → `window.fnName = fnName`. Any new function callable from `onclick` must be added to `_export` or explicitly assigned via `window.fnName = fnName`.

## New-Style Workspace Functions (34)

| # | Function | Sub-tabs | Lines |
|---|----------|----------|-------|
| 1 | renderSmKycWorkspace | 7 (Dashboard/Verifier/Approvals/Rejections/Audit/Compliance/Export) | ~11874 |
| 2 | renderSmBranchWorkspace | 3 (Dashboard/List/BranchWorkspace) | ~12084 |
| 3 | renderSmDocumentsWorkspace | 9 | ~12362 |
| 4 | renderSmRiskWorkspace | 9 | ~12671 |
| 5 | renderSmViolationsWorkspace | 11 | ~12958 |
| 6 | renderSmStaffWorkspace | 19 | ~13207 |
| 7 | renderSmSettlementsWorkspace | 12 | ~13769 |
| 8 | renderSmGstWorkspace | 12 | ~13976 |
| 9 | renderSmCatalogWorkspace | 13 | ~14255 |
| 10 | renderSmOrdersWorkspace | 18 | ~14751 |
| 11 | renderSmInventoryWorkspace | 14 | ~15184 |
| 12 | renderSmPromotionsWorkspace | 15 | ~15587 |
| 13 | renderSmAuditWorkspace | 12 | ~15974 |
| 14 | renderSmRolesWorkspace | 14 | ~16673 |
| 15 | renderSmCustomersWorkspace | 15 | ~17063 |
| 16 | renderSmWalletWorkspace | 12 | ~17427 |
| 17 | renderSmFinanceWorkspace | 14 | ~17706 |
| 18 | renderSmSettingsWorkspace | 12 | ~18109 |
| 19 | renderSmOperationsWorkspace | 10 | ~18370 |
| 20 | renderSmReportsWorkspace | 14 | ~18658 |
| 21 | renderSmReviewsWorkspace | 13 | ~18997 |
| 22 | renderSmSupportWorkspace | 12 | ~19305 |
| 23 | renderSmNotificationsWorkspace | 12 | ~19526 |
| 24 | renderSmTimelineWorkspace | 13 | ~19809 |
| 25 | renderSmIntegrationsWorkspace | 10 | ~20063 |
| 26 | renderSmHealthWorkspace | 10 | ~20335 |
| 27 | renderSmInsightsWorkspace | 10 | ~20501 |
| 28 | renderSmBiDashboard | 9 | ~20787 |
| 29 | renderSmAutomationWorkspace | 9 | ~20923 |
| 30 | renderSmJobsWorkspace | 10 | ~21168 |
| 31 | renderSmMonitoringWorkspace | 9 | ~21424 |
| 32 | renderSmRecoveryWorkspace | 9 | ~21659 |
| 33 | renderSmAiOpsWorkspace | 9 | ~21917 |
| 34 | renderSmCommandCenterWorkspace | 10 | ~22179 |

## Old-Style Functions

| Function | Line | Pagination | Search | Filter | Back-link | XSS Fixed |
|----------|------|------------|--------|--------|-----------|-----------|
| renderSmBranches | 13691 | No | No | No | Yes | N/A |
| renderSmHours | 13714 | No | No | No | Yes | N/A |
| renderSmZones | 13731 | No | No | No | Yes | N/A |
| renderSmGst | 13749 | No | No | No | Yes | N/A |
| renderSmLicenses | 14195 | No | No | No | Yes | N/A |
| renderSmCatalog | 14221 | Yes | Yes | No | Yes | N/A |
| renderSmApproval | 14679 | — | — | — | — | — |
| renderSmInventory | 14696 | — | — | — | — | — |
| renderSmOrders | 14718 | Yes | Yes | Yes | Yes | N/A |
| renderSmWallet | 15511 | Yes | No | No | Yes | N/A |
| renderSmSettlements | 15540 | No | No | No | Yes | N/A |
| renderSmPromotions | 15563 | No | No | No | Yes | N/A |
| renderSmReviews | 15887 | Yes | No | Yes | Yes | N/A |
| renderSmPerformance | 15919 | No | No | No | Yes | N/A |
| renderSmViolations | 15946 | No | No | No | Yes | N/A |
| **renderSmStaff** | **16649** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmRoles** | **16661** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmDrivers** | **17035** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmCustomers** | **17047** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmFinance** | **18052** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmDocuments** | **18069** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmSupport** | **18081** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmRisk** | **18093** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |
| **renderSmReports** | **18644** | **No** | **No** | **No** | **Yes (fixed)** | **N/A (fixed)** |
| **renderSmNotifications** | **19797** | **No** | **No** | **No** | **Yes (fixed)** | **Yes (fixed)** |

## Top-Level Section Navigation

### Shop Management (41 tabs)
Dashboard, Shops, 360° View, General, KYC, Branches, Staff, Roles, Hours, Zones, Drivers, Catalog, Approval, Inventory, Orders, Customers, Wallet, Finance, Settlements, GST, Promotions, Reviews, Performance, Documents, Support, Risk, Violations, Audit, Settings, Operations, Reports, Notifications, Timeline, Integrations, Health, Automation, Jobs, Monitoring, Recovery, AIOps, Command Center

### Enterprise User Management (19 tabs)
Dashboard, Directory, Registrations, Roles, Permissions, Verification, Devices, Sessions, Auth, Groups, Referrals, Risk & Security, Comms, Timeline, Audit, Analytics, Reports, Config, Ops Center

## UM Render Functions

| Function | Search | Pagination | Spinner | Error Handling | Event Wiring |
|----------|--------|------------|---------|----------------|--------------|
| renderUmDashboard | No | No | Yes (fixed) | err.message (fixed) | N/A |
| renderUmDirectory | Yes | Yes | Yes | err.message (fixed) | addEventListener |
| renderUmWorkspace | No | No | Yes | err.message (fixed) | onclick (CSP) |
| renderUmRegistrations | Yes | Yes | Yes | err.message (fixed) | addEventListener (fixed) |
| renderUmRoles | No | No | Yes (fixed) | err.message (fixed) | onclick (CSP) |
| renderUmRolePermissions | No | No | Yes (fixed) | err.message (fixed) | onchange (CSP) |
| renderUmPermissions | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmVerifications | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmDevices | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmSessions | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmAuth | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmGroups | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmReferrals | No | No | Yes (fixed) | silent catch (fixed) | onclick (CSP) |
| renderUmRisk | Yes | Yes | Yes | err.message (fixed) | addEventListener |
| renderUmCommunications | No | Yes | Yes | err.message (fixed) | onclick (CSP) |
| renderUmTimeline | Yes | Yes | Yes | err.message (fixed) | addEventListener |
| renderUmAudit | Yes | Yes | Yes | err.message (fixed) | addEventListener |
| renderUmAnalytics | No | No | Yes (fixed) | err.message (fixed) | N/A |
| renderUmReports | Yes | Yes | Yes | err.message (fixed) | addEventListener |
| renderUmConfig | No | No | Yes (fixed) | err.message (fixed) | onchange (CSP) |
| renderUmOpsCenter | Yes | No | Yes (fixed) | err.message (fixed) | onclick (CSP) |
