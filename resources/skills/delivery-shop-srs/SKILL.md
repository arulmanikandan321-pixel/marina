# Delivery App — Shop Management Enterprise Specification

> **Software Requirements Specification (SRS)**
> Module: Shop Management (30 Sections)
> Phase 1: Foundation — Dashboard, Shop Directory, 360° Workspace, General

---

## Architecture Overview

### 4-Layer Chain

Every feature connects across 4 layers:

```
Frontend (admin.js renderSm*) → API Client (api.js Api.sm*) → Backend Route (admin.shop-mgmt.routes.js GET/POST/PUT/DELETE) → Database (Prisma models)
```

### Mount Point

```
/app.use('/api/admin/shop-mgmt', adminShopMgmtRoutes)  // server.js:667
```

All shop management API endpoints are mounted at `/api/admin/shop-mgmt`. The web admin panel serves the frontend at `/admin/dashboard`.

### Navigation Flow — Cross-Shop Management View Pattern

Each section tab (General, KYC, Staff, Catalog, Orders, Wallet, etc.) is a **cross-shop management view** — it shows ALL shops filtered by that domain's criteria. The 360° Workspace is the *only* per-shop detail view, and it is accessed by clicking a shop row from *any* section tab.

```
┌───────────────────────────────────────────────────────────────────────┐
│  SHOP MANAGEMENT  (renderShopMgmtView)                                 │
│                                                                       │
│  [Dashboard] [Shops] [General] [KYC] [Staff] [Catalog] ...30 tabs... │
│       │          │         │       │       │         │                │
│       │          │         │       │       │         │                │
│       │    ┌─────┴─────────┴───────┴───────┴─────────┴──┐             │
│       │    │        30 CROSS-SHOP MANAGEMENT VIEWS       │             │
│       │    │  (Sections 2, 4–36)                        │             │
│       │    │                                            │             │
│       │    │  ┌──────────────────────────────────────┐  │             │
│       │    │  │  Section Title + KPIs (auto-fill grid)│  │             │
│       │    │  ├──────────────────────────────────────┤  │             │
│       │    │  │  [Search...] [Status ▼] [Filter]     │  │             │
│       │    │  ├──────────────────────────────────────┤  │             │
│       │    │  │  Table: domain-specific columns       │  │             │
│       │    │  │  ┌─────────┬────────┬──────┬────────┐ │  │             │
│       │    │  │  │ Shop    │Domain  │Status│ 360°   │ │  │             │
│       │    │  │  │ Name    │Col     │      │ View   │ │  │             │
│       │    │  │  ├─────────┼────────┼──────┼────────┤ │  │             │
│       │    │  │  │ Kumar   │ KYC    │🟢    │ [View] │ │  │             │
│       │    │  │  │ Green F  │GST miss│🔴    │ [View] │ │  │             │
│       │    │  │  └─────────┴────────┴──────┴────────┘ │  │             │
│       │    │  │  Page 1 of N       [◀ Prev] [Next ▶]  │  │             │
│       │    │  └──────────────────────────────────────┘  │             │
│       │    └────────────────────────────────────────────┘             │
│       │                        │                                      │
│       │                        │ Click "360° View" button             │
│       │                        ▼                                      │
│       │    ┌────────────────────────────────────────────────────┐     │
│       │    │  360° WORKSPACE  (Section 3) — single shop detail  │     │
│       │    │  ┌────────────────────────────────────────────────┐│     │
│       │    │  │ Shop: "Kumar Meat Shop" #42  Health: 80%      ││     │
│       │    │  │ Owner: Rajesh | Since: Jan 2024 | Orders: 342 ││     │
│       │    │  │                                                ││     │
│       │    │  │ [General] [KYC] [Catalog] [Orders] [Wallet]…  ││     │
│       │    │  │ ──────────────────────────────────────────    ││     │
│       │    │  │ Per-shop detail for active tab                ││     │
│       │    │  └────────────────────────────────────────────────┘│     │
│       │    └────────────────────────────────────────────────────┘     │
│       │                                                               │
│       │  Dashboard (Section 1): cross-shop KPIs, no shop needed      │
│       └───────────────────────────────────────────────────────────────┘
```

### Entry Points

| Entry Point | What it does |
|-------------|-------------|
| **Dashboard** tab | Cross-shop KPIs, charts, alerts. Aggregate across all shops. No shop needed. |
| **Any section tab** (General, KYC, Staff, Catalog, Orders, Wallet, etc.) | Renders a cross-shop management view showing ALL shops filtered by that domain. Each view has its own search/filter/sort/pagination + "360° View" button per row. |
| **"360° View" button** (in any section) | Opens 360° Workspace (Section 3) for that specific shop. Shows all per-shop details in one place. |

### Step-by-Step Flow

```
Step 1: Click any section tab → cross-shop list loads (e.g., "KYC" shows all shops' KYC status)
Step 2: Search/filter the list to find target shop
Step 3: Click "360° View" on that shop's row → Workspace opens for that shop
Step 4: Browse all per-shop tabs in the Workspace
Step 5: Click "← Back" or switch tabs → returns to the cross-shop management view
```

### Tab Dispatch

**Function:** `renderShopMgmtView(el)` — renders 34-tab sub-navigation bar. Each tab routes to its own cross-shop management render function. Shop selection is NOT required at the tab level — it happens per-row via the "360° View" button.

**`renderSmTabContent(container)`** — switch statement routing `window.smTab` to the appropriate cross-shop render function. Each render function fetches its own data and renders a searchable, filterable, paginated table of shops with domain-specific columns.

The 360° Workspace (`renderSmWorkspace(shopId, container)`) is called from ANY section when the "360° View" button is clicked. It sets `window.smCurrentShopId` and renders the per-shop detail view with its own sub-tabs.

### State Variables (window.*)

```
window.smTab              — current sub-nav tab key
window.smCurrentShopId    — selected shop ID (null = none)
window.smPage             — current page in paginated lists
window.smFilter           — text search string
window.smStatusFilter     — status filter value
window.smCatFilter        — category filter value
window.smRatingFilter     — rating filter value
window.smComplianceFilter — compliance filter value
window.smWalletMin        — minimum wallet balance filter
window.smWalletMax        — maximum wallet balance filter
window.smSortBy           — sort field
window.smSortOrder        — sort order (asc/desc)
```

---

# Phase 1 — Foundation

---

## Section 1: Shop Management Dashboard

### 1.1 Purpose

Provide a comprehensive real-time overview of all shops in the platform — key performance indicators, trends, alerts, and quick actions — enabling administrators to monitor platform health and identify issues at a glance.

### 1.2 Function Name

```javascript
renderSmDashboard(container)  // container = document.getElementById('smContent')
```

### 1.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 1.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/dashboard`

**API Client:**
```javascript
smDashboard: () => request('GET', '/api/admin/shop-mgmt/dashboard')
```

**Response structure** (40+ computed fields):

| Field | Type | Source |
|-------|------|--------|
| `total` | Number | `prisma.shop.count()` |
| `activeShops` | Number | `groupBy status` → Active |
| `pendingShopsCount` | Number | `groupBy status` → Pending |
| `suspendedShops` | Number | `groupBy status` → Suspended |
| `closedShops` | Number | `groupBy status` → Closed |
| `newToday` | Number | `count createdAt >= today` |
| `newThisWeek` | Number | `count createdAt >= 7 days ago` |
| `newThisMonth` | Number | `count createdAt >= 30 days ago` |
| `deletedShops` | Number | `count deletedAt != null` |
| `totalOrders` | Number | `order.count shopId != null` |
| `weeklyOrders` | Number | `order.count createdAt >= 7 days` |
| `monthlyOrders` | Number | `order.count createdAt >= 30 days` |
| `todaysOrders` | Number | `order.count createdAt >= today` |
| `deliveredOrders` | Number | `order.count status = DELIVERED` |
| `cancelledOrders` | Number | `order.count status = CANCELLED` |
| `cancellationRate` | Number | `cancelledOrders / totalOrders * 100` |
| `totalRevenue` | Number | `order.aggregate _sum.totalPrice` |
| `totalCommission` | Number | `order.aggregate _sum.commission` |
| `todaysRevenue` | Number | `order.aggregate today _sum.totalPrice` |
| `weeklyRevenue` | Number | `order.aggregate 7d _sum.totalPrice` |
| `monthlyRevenue` | Number | `order.aggregate 30d _sum.totalPrice` |
| `avgOrderValue` | Number | `totalRevenue / totalOrders` or 0 |
| `totalProducts` | Number | `product.count` |
| `pendingProductApproval` | Number | `productTemplate.count status=PENDING` |
| `lowStockProducts` | Number | `product.count stock<=5 isActive` |
| `lowStockShops` | Number | `shop.count products stock<=5` |
| `totalReviews` | Number | `review.count` |
| `avgRating` | String\|null | `review.aggregate _avg.rating` |
| `totalComplaints` | Number | `review.count rating<=2 comment!=null` |
| `pendingKyc` | Number | `shop.count verificationStatus != Approved` |
| `pendingGst` | Number | `shop.count no verified GST document` |
| `byStatus` | Array | `shop.groupBy status {_count.id}` |
| `byVerification` | Array | `shop.groupBy verificationStatus {_count.id}` |
| `ordersByStatus` | Array | `order.groupBy status {_count.id}` |
| `topShops` | Array[5] | `shop.findMany orderBy orders._count desc take 5` — each with `{id, name, ownerName, orders, revenue, rating}` |
| `bottomShops` | Array[5] | `shop.findMany orderBy averageRating asc take 5 with orders` — each with `{id, name, rating, orders}` |
| `recentShops` | Array[5] | `shop.findMany orderBy createdAt desc take 5` — each with `{id, name, ownerName, createdAt}` |
| `pendingShops` | Array[5] | `shop.findMany where status=Pending orderBy createdAt desc` |
| `violations` | Array[5] | `shopActivityLog.findMany where action contains VIOLATION` |
| `negativeWalletShops` | Array | `shop.findMany where walletBalance < 0` |
| `recentActivity` | Array[10] | `shopEvent.findMany orderBy createdAt desc take 10` |
| `registrationTrend` | Array[30] | Computed from `shop.findMany 30d createdAt` grouped by date |
| `revenueTrend` | Array[30] | Computed from `order.findMany 30d {createdAt, totalPrice}` grouped by date |
| `ordersTrend` | Array[30] | Computed from `order.findMany 30d {createdAt}` grouped by date |

### 1.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📊 Shop Management Dashboard          [🔄 Refresh] [📥 Export] │
├──────────────────────────────────────────────────────────────┤
│ [Search __________________] [Status ▼] [Category ▼] [Rating ▼]│
│ [🔍 Filter] [Clear]                                           │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────┬──────────────────┬──────────────────┬─── │
│ │ Total Shops: 42  │ Active: 35      │ Pending: 3       │... │
│ │ Today Orders: 128│ This Week: 892  │ This Month: 3845 │... │
│ │ Today Rev: ₹45K  │ Weekly Rev: ₹312K│ Monthly: ₹1.2M  │... │
│ │ Pending KYC: 2   │ Pending GST: 1  │ Low Stock: 5     │... │
│ └──────────────────┴──────────────────┴──────────────────┴─── │
├──────────────────────────────────────────────────────────────┤
│ ┌───────┐ ┌───────┐ ┌───────┐                               │
│ │Status │ │Orders │ │Verify │  (mini charts)                  │
│ │Distrib│ │Status │ │Status │                                 │
│ └───────┘ └───────┘ └───────┘                               │
│ ┌────────────────┐ ┌────────────────┐ ┌────────────────┐     │
│ │ Signups (30d)  │ │ Revenue (30d)  │ │ Orders (30d)   │     │
│ │ ▄▄▄▄▇▄▄▆▇▆█▇▆▄│ │ ▄▃▄▅▆▇▆▅▆▇█▇▆▅│ │ ▄▃▄▅▆▆▅▆▇█▇▆▅▄│     │
│ └────────────────┘ └────────────────┘ └────────────────┘     │
├──────────────────────────────────────────────────────────────┤
│ ┌───────────────────────────┐ ┌───────────────────────────┐   │
│ │ 🏆 Top Performing Shops  │ │ 😡 Lowest Rated Shops     │   │
│ │ 1. Shop A — ₹500K ⭐4.8  │ │ 1. Shop X — ⭐2.1 (12 ord)│   │
│ │ 2. Shop B — ₹420K ⭐4.6  │ │ 2. Shop Y — ⭐2.3 (8 ord) │   │
│ └───────────────────────────┘ └───────────────────────────┘   │
│ ┌───────────────────────────┐ ┌───────────────────────────┐   │
│ │ 📝 Recently Registered   │ │ ⏳ Awaiting Approval      │   │
│ │ Shop C — John (12 Jun)   │ │ Shop Z — [✅ Approve]     │   │
│ └───────────────────────────┘ └───────────────────────────┘   │
│ ┌───────────────────────────┐ ┌───────────────────────────┐   │
│ │ ⚠️ Violations            │ │ 💰 Negative Wallet        │   │
│ │ Shop F — License expired │ │ Shop G — ₹-5,000          │   │
│ └───────────────────────────┘ └───────────────────────────┘   │
├──────────────────────────────────────────────────────────────┤
│ ⚠️ 2 pending KYC • 1 pending GST • 5 low stock • 1 neg wallet│
│ 🚨 High cancellation: 12.3%  [➡️ View all shops]              │
├──────────────────────────────────────────────────────────────┤
│ 📅 Recent Activity Timeline                                   │
│ 🟢 Shop A approved  • 2 min ago                              │
│ ⚠️ Shop B submitted docs  • 5 min ago                        │
│ 🚨 Shop C suspended  • 12 min ago                            │
│ ...                                                           │
├──────────────────────────────────────────────────────────────┤
│ Total shops: 42 | Total orders: 18,243 | Total revenue: ₹5.2M│
│ Updated: 15-Jul-2026 10:30 AM                                 │
└──────────────────────────────────────────────────────────────┘
```

### 1.6 KPI Cards

**Row 1 — Shop Statistics** (6 cards, `auto-fill,minmax(130px,1fr)`)

| Card | CSS Class | Data Field |
|------|-----------|------------|
| Total Shops | default | `d.total` |
| Active | `success` | `d.activeShops` |
| Pending | `warning` | `d.pendingShopsCount` |
| Suspended | `danger` | `d.suspendedShops` |
| Closed | default | `d.closedShops` |
| New Today | `info` | `d.newToday` |

**Row 2 — Order KPIs** (6 cards)

| Card | CSS Class | Data Field |
|------|-----------|------------|
| Today Orders | `info` | `d.todaysOrders` |
| This Week | default | `d.weeklyOrders` |
| This Month | default | `d.monthlyOrders` |
| Delivered | `success` | `d.deliveredOrders` |
| Cancelled | `danger` | `d.cancelledOrders` |
| Cancel % | `warning` | `d.cancellationRate%` |

**Row 3 — Revenue & Customer KPIs** (6 cards)

| Card | CSS Class | Data Field |
|------|-----------|------------|
| Today Revenue | `success` | `₹d.todaysRevenue` |
| Weekly Revenue | default | `₹d.weeklyRevenue` |
| Monthly Revenue | default | `₹d.monthlyRevenue` |
| Commission | default | `₹d.totalCommission` |
| Avg Order | default | `₹d.avgOrderValue` |
| Avg Rating | default | `d.avgRating` or `—` |

**Row 4 — Compliance & Inventory** (6 cards)

| Card | CSS Class | Data Field |
|------|-----------|------------|
| Pending KYC | `warning` | `d.pendingKyc` |
| Pending GST | `warning` | `d.pendingGst` |
| Products Pending | `warning` | `d.pendingProductApproval` |
| Low Stock | `danger` | `d.lowStockShops` |
| Total Products | default | `d.totalProducts` |
| Reviews | default | `d.totalReviews` |

### 1.7 Charts

**Mini Distribution Charts** (3-column grid)

| Chart | Visual | Data |
|-------|--------|------|
| Shop Status | Color-coded badges with percentages | Active %, Pending %, Suspended %, Closed % |
| Order Status | Color-coded badges with percentages | Pending %, Preparing %, Delivered %, Cancelled % |
| Verification | Color-coded badges with raw counts | Approved count, Pending count, Rejected count |

**Trend Bar Charts** (3-column grid, mini bar chart)

| Chart | Color | Data | Bar Height |
|-------|-------|------|------------|
| Signups (30d) | `--primary` | `d.registrationTrend[]` | `(count/max)*60`, min 2px |
| Revenue (30d) | `--success` | `d.revenueTrend[]` (₹) | `(count/max)*60`, min 2px |
| Orders (30d) | `--info` | `d.ordersTrend[]` | `(count/max)*60`, min 2px |

Each bar chart is a `<div>` with `height:Npx;background:var(--color)` for each day.

### 1.8 Operational Panels

**Row 1** (2-column grid)
- **🏆 Top Performing Shops** — Ranked #1–5: name, owner, order count, revenue (₹), rating ⭐
- **😡 Lowest Rated Shops** — Ranked #1–5: name, rating ⭐, order count

**Row 2** (2-column grid)
- **📝 Recently Registered** — List: shop name, owner name, registration date
- **⏳ Awaiting Approval** — List: shop name, owner, KYC badge, **[✅ Approve]** button per item

**Row 3** (2-column grid)
- **⚠️ Violations** — List: shop name, violation type badge (danger)
- **💰 Negative Wallet** — List: shop name, balance in red `₹`

### 1.9 Alerts Section

Conditionally displayed badges:
- `⚠️ X pending KYC`
- `⚠️ X pending GST`
- `⚠️ X low stock shops`
- `⚠️ X products pending`
- `🚨 X negative wallets`
- `🚨 High cancellation: X%` (if > 15%)
- `[➡️ View all shops]` button — navigates to shops tab

### 1.10 Activity Timeline

List of recent `shopEvent` records (last 10, newest first):
- Color-coded left border: APPROVE/ACTIVATE → `var(--success)`, SUSPEND/VIOLATION → `var(--danger)`, PENDING/SUBMIT → `var(--warning)`, others → `var(--info)`
- Each entry: action badge + shop name + relative timestamp

### 1.11 Search & Filters

Search/filter bar at the top of dashboard — when applied, navigates to the Shops Directory tab with these filters pre-set:

| Control | ID | Values |
|---------|----|--------|
| Text input | `#smDashSearch` | Free text (search name, ID, owner) |
| Status dropdown | `#smDashStatus` | (All), Active, Pending, Suspended, Closed |
| Category dropdown | `#smDashCategory` | (All), Restaurant, Grocery, Meat, Pharmacy |
| Rating dropdown | `#smDashRating` | (All), 4+, 3+, 2+ |
| Filter button | `#smDashFilterBtn` | Reads filters → stores in `window.*` → sets `smPage=1` → navigates to shops tab |
| Clear button | `#smDashClearBtn` | Resets all filters and window vars |

### 1.12 Export

**Client-side CSV export** via `#smDashExportBtn`. Generates CSV with columns: Metric, Value. Exports all displayed KPIs as rows. Triggered via Blob download with filename `shop-dashboard-export-{timestamp}.csv`.

### 1.13 Refresh

`#smDashRefreshBtn` — calls `renderSmDashboard(container)` to fully re-fetch all data.

### 1.14 Event Handling

All buttons use `addEventListener` (CSP-safe). No inline `onclick`.

### 1.15 State Handling

| State | Behavior |
|-------|----------|
| Loading | `<div class="loading"><div class="spinner"></div></div>` |
| Error | `<div class="error-state"><p>Error: {message}</p></div>` |
| Empty data | Charts show 0 values; panels show "No data yet" |
| No shops | All KPIs show 0, panels show empty messages |

### 1.16 Performance Notes

- Backend runs **~20 parallel Prisma queries** across 10 `Promise.all` batches
- Dashboard response typically takes 200-800ms depending on database size
- No pagination (single-page KPI view)
- Registration/orders/revenue trends computed client-side from raw 30-day data

---

## Section 2: Shop Directory

### 2.1 Purpose

Full-featured enterprise shop directory with search, multi-filter, sort, bulk actions, pagination, CSV export, and inline Quick View — replaces the basic shop list with an industrial-strength management interface.

### 2.2 Function Name

```javascript
renderSmShopList(container)  // container = document.getElementById('smContent')
```

### 2.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 2.4 API Integration

**Primary endpoint:** `GET /api/admin/shop-mgmt`

**API Client:**
```javascript
smList: (p=1, params={}) => request('GET', '/api/admin/shop-mgmt?' + qs)
```

**Accepted query parameters:** page, limit, id, search, status, verificationStatus, city, businessType, minRating, walletMin, walletMax, dateFrom, dateTo, compliance (kyc_pending|gst_pending), minProducts, noProducts, sort (name|orders|rating|revenue|createdAt), order (asc|desc)

**Response format:**
```json
{
  "data": [{
    "id": Number,
    "name": String,
    "email": String,
    "contactNumber": String,
    "description": String,
    "address": String,
    "city": String,
    "state": String,
    "pincode": String,
    "latitude": Number,
    "longitude": Number,
    "logoUrl": String,
    "bannerUrl": String,
    "status": String,
    "verificationStatus": String,
    "averageRating": Number,
    "reviewCount": Number,
    "walletBalance": Number,
    "createdAt": Date,
    "updatedAt": Date,
    "owner": { "id": Number, "name": String, "email": String, "phone": String },
    "settings": { "openingTime": String, "closingTime": String, "deliveryRadius": Number, "minOrderValue": Number },
    "documents": [{ "type": String }],
    "_count": { "products": Number, "orders": Number, "reviews": Number, "documents": Number }
  }],
  "total": Number,
  "page": Number,
  "totalPages": Number
}
```

**Quick View endpoint:** `GET /api/admin/shop-mgmt/quick-view/{id}` — returns shop + order count + revenue + active products + violations.

**Bulk status endpoint:** `POST /api/admin/shop-mgmt/bulk/status` — body: `{shopIds: number[], status: string, reason?: string}`.

**Export endpoint:** `GET /api/admin/shop-mgmt/export` — returns CSV file with same filters.

### 2.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🖼️ Shop Directory                [🔽 Filters] [📥 Export] [🔄]│
├──────────────────────────────────────────────────────────────┤
│ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌─── │
│ │Total │ │Active│ │Pending│ │Susp. │ │Closed│ │KYC P│ │GST │
│ │  42  │ │  35  │ │   3  │ │  2   │ │  2   │ │  1  │ │  1 │
│ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘ └──── │
├──────────────────────────────────────────────────────────────┤
│ [Search name, owner... ___] [Status ▼] [Category ▼] [Rating]│
│ [Sort: Newest ▼]           [🔍] [Clear]                      │
│ [▼ Advanced Filters]                                          │
├──────────────────────────────────────────────────────────────┤
│ [■ Bulk: 3 selected  [Approve] [Suspend] [Activate] [Clear]] │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ ☐│ ID│ Name       │ Owner      │Status│Vrf│Rate│Prod│  │ │
│ │ ☐│ 1 │ Test Cafe  │ Master ... │🟢Act│✅  │⭐4.2│ 45│  │ │
│ │ ☐│ 2 │ Shop B     │ Jane ...   │🟡Pnd│⚠️  │⭐3.5│ 12│  │ │
│ │ ☐│ 3 │ Shop C     │ Bob ...    │🔴Sus│❌  │⭐2.1│ 0 │  │ │
│ │   │   │            │            │     │    │    │   │  │ │
│ │ Page 1 of 5 (42 shops)  [◀ Prev] [Next ▶]                │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 2.6 Toolbar

| Element | ID | Action |
|---------|----|--------|
| Title | — | "🖼️ Shop Directory" |
| Filters toggle | `#smAdvFilterBtn` | Toggles `showFilters` state, re-renders to show/hide advanced filter section |
| Export | `#smExportBtn` | Opens `/api/admin/shop-mgmt/export?status=X&search=Y` in new tab |
| Refresh | `#smRefreshListBtn` | Re-calls `loadPage()` with current filters |

### 2.7 KPI Filter Cards

7 clickable cards in a `auto-fill,minmax(100px,1fr)` grid. Clicking any card sets a filter and calls `loadPage()`.

| Card | CSS Class | `data-filter` | Effect |
|------|-----------|---------------|--------|
| Total | default | `status=` | Clears status filter |
| Active | `success` | `status=Active` | Filter by Active |
| Pending | `warning` | `status=Pending` | Filter by Pending |
| Suspended | `danger` | `status=Suspended` | Filter by Suspended |
| Closed | default | `status=Closed` | Filter by Closed |
| KYC Pending | `warning` | `compliance=kyc_pending` | Filter by KYC pending |
| GST Pending | `danger` | `compliance=gst_pending` | Filter by GST pending |

### 2.8 Search & Quick Filters

| Control | ID | Behavior |
|---------|----|----------|
| Text search | `#smSearch` | Free text — searches name, email, contact number, owner name |
| Status dropdown | `#smStatusFilter` | (All), Active, Pending, Suspended, Closed |
| Category dropdown | `#smCatFilter` | (All), Restaurant, Grocery, Meat |
| Rating dropdown | `#smRatingFilter` | (All), 4+, 3+, 2+ |
| Sort dropdown | `#smSortBy` | Newest, Name A-Z, Rating, Orders |
| Search button | `#smSearchBtn` | Reads all filters into `window.*`, calls `loadPage()` |
| Clear button | `#smClearBtn` | Resets all filters and `window.*` vars to defaults |
| Enter key on search | `#smSearch` | Triggers same as Search button |

### 2.9 Advanced Filters (Collapsible)

Shown when `showFilters === true` (toggled by Filters button):

| Control | ID | Type |
|---------|----|------|
| Wallet Min | `#smWalletMin` | Number input |
| Wallet Max | `#smWalletMax` | Number input |
| Compliance | `#smComplianceFilter` | Dropdown: (All), KYC Pending, GST Pending |
| Apply button | `#smApplyAdvFilter` | Reads advanced filters, calls `loadPage()` |

### 2.10 Data Table

11-column table with alternating row background colors by status.

**Columns:**

| Col | Width | Data Field | Formatting |
|-----|-------|------------|------------|
| ☐ | 30px | — | `<input type="checkbox" class="sm-select-row">` + `#smSelectAll` header checkbox |
| ID | auto | `s.id` | Plain number |
| Name | auto | `s.name` | Bold |
| Owner | auto | `s.owner.name` + `s.owner.phone` | Small gray text below |
| Status | auto | `s.status` | Badge: Active→`badge-success`, Pending→`badge-warning`, Suspended→`badge-danger`, Closed→`badge-gray` |
| Verification | auto | `s.verificationStatus` | Badge: Approved→`badge-success`, Rejected→`badge-danger`, else→`badge-warning`. Plus document type badges below. |
| Rating | auto | `s.averageRating` | `⭐ X.X` or `—` |
| Products | auto | `s._count.products` | Plain number |
| Orders | auto | `s._count.orders` | Plain number |
| Wallet | auto | `s.walletBalance` | `₹X,XXX` |
| Created | auto | `s.createdAt` | `new Date().toLocaleDateString()` (small gray) |
| Actions | auto | 3 buttons | 🔍 View workspace, ⚙️ Change status, 📖 Quick View |

**Row background colors:**
- Active: default (white)
- Pending: `#fffbe6` (yellow tint)
- Suspended: `#fff0f0` (red tint)
- Closed: `#f5f5f5` (gray tint)

### 2.11 Row Actions

| Button | Class | Handler |
|--------|-------|---------|
| 🔍 View | `.sm-view-shop` | Sets `window.smCurrentShopId = id`, sets `window.smTab = 'workspace'`, re-renders `renderShopMgmtView` |
| ⚙️ Status | `.sm-status-shop` | `prompt('Enter new status (Active/Pending/Suspended/Closed):')` → calls `Api.smUpdateStatus(id, {status})` → refreshes |
| 📖 Quick View | `.sm-quickview-btn` | Opens side panel with `Api.smQuickView(id)` data |

### 2.12 Quick View Side Panel

Positioned fixed: top 60px, right 10px, width 340px, max-height 80vh, shadow, z-index 1000. Initially `display:none`.

**Content:**
```
┌──────────────────────────────────────┐
│ Shop Name (bold)               [×]   │
│ Owner: name / Email / Phone          │
│ Status: [badge]  Verification: [badge│
│                                      │
│ ┌──────────┬──────────┐              │
│ │ Orders:X │ Revenue:₹│              │
│ ├──────────┼──────────┤              │
│ │Products:X│Violations│              │
│ └──────────┴──────────┘              │
│                                      │
│ [🔍 Workspace] [⚙️ Change Status]    │
└──────────────────────────────────────┘
```

**Panel buttons:**
| Button | ID | Action |
|--------|----|--------|
| Close | `#qvCloseBtn` | Sets `panel.style.display = 'none'` |
| Workspace | `#qvWorkspaceBtn` | Sets `smCurrentShopId`, navigates to workspace tab, hides panel |
| Status | `#qvStatusBtn` | `prompt()` for new status, calls `Api.smUpdateStatus` |

### 2.13 Bulk Operations

Bulk action bar appears when `selectedIds.length > 0` (CSS: `#smBulkBar`):

| Button | ID | Handler |
|--------|----|---------|
| Selected count | `#smBulkCount` | Shows "■ Bulk: N selected" |
| Approve | `#smBulkApprove` | `Api.smBulkStatus({shopIds, status: 'Active', reason: 'Bulk approve'})` |
| Suspend | `#smBulkSuspend` | `Api.smBulkStatus({shopIds, status: 'Suspended', reason: 'Bulk suspend'})` |
| Activate | `#smBulkActivate` | `Api.smBulkStatus({shopIds, status: 'Active', reason: 'Bulk activate'})` |
| Clear | `#smBulkClear` | Clears `selectedIds` array, unchecks all checkboxes, hides bar |

**Select all** (`#smSelectAll`): Toggles all `.sm-select-row` checkboxes. When checked, adds all visible row IDs to `selectedIds`. When unchecked, clears `selectedIds`.

### 2.14 Pagination

Controls at bottom of table:
- Label: "Page X of Y (Z shops)"
- `#smPrevBtn`: `window.smPage--`, calls `loadPage()`. Hidden when `page <= 1`.
- `#smNextBtn`: `window.smPage++`, calls `loadPage()`. Hidden when `page >= totalPages`.

### 2.15 Export

`#smExportBtn` opens `{BASE}/api/admin/shop-mgmt/export?search=X&status=Y` in a new browser tab. The backend returns a CSV with headers: `ID,Name,Owner,Email,Phone,Status,Verification,Rating,Products,Orders,Wallet,Created`.

### 2.16 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner in place of table |
| Error | `catch` → error-state div with message |
| Empty (no results) | "No shops match your filters" message in table area |
| Empty (no data at all) | "No shops found" |
| Quick View loading | Spinner inside panel before data loads |

---

## Section 3: Shop 360° Workspace

### 3.1 Purpose

Single-shop enterprise workspace — 3-column layout providing a complete view of a shop's operations: Overview with 20+ KPIs, tabbed detail sections, real-time health scoring, compliance status, financial snapshot, and risk indicators.

**Entry point:** The 360° Workspace is launched by clicking the "360° View" button on any shop row in ANY section's cross-shop management list (General, KYC, Staff, Catalog, Orders, Wallet, etc.). It is NOT a tab in the main navigation — it's a detail view opened from within sections.

### 3.2 Function Name

```javascript
renderSmWorkspace(shopId, container)     // Shop selected → full workspace
```

### 3.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 3.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/workspace`

**API Client:**
```javascript
smWorkspace: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/workspace')
```

**Response structure:**

| Field | Type | Source |
|-------|------|--------|
| `shop` | Object | `prisma.shop.findUnique` with owner, settings, documents |
| `orderStats` | Object | `prisma.order.aggregate` + `_count` for today, week, month |
| `productStats` | Object | `prisma.product.aggregate` _count + _sum.price |
| `recentOrders` | Array[10] | `prisma.order.findMany` take 10 desc |
| `recentActivity` | Array[20] | `prisma.shopEvent.findMany` take 20 desc |
| `todayOrders` | Number | Count orders created today |
| `weekOrders` | Number | Count orders 7 days |
| `monthOrders` | Number | Count orders 30 days |
| `todayRevenue` | Number | Sum totalPrice today |
| `weekRevenue` | Number | Sum totalPrice 7 days |
| `monthRevenue` | Number | Sum totalPrice 30 days |
| `customerCount` | Number | Distinct userIds in orders |
| `staffCount` | Number | ShopStaff count |
| `verifiedDocCount` | Number | Documents where isVerified=true |
| `pendingDocCount` | Number | Documents where isVerified=false |
| `refundTotal` | Number | Sum of cancellation settlement refund |

### 3.5 UI Layout (3-Column)

```
┌──────────────────────────────────────────────────────────────┐
│ [Gradient Banner: Logo + Name + ID + Owner + Badges + Status] │
├──────────┬───────────────────────────────────┬────────────────┤
│ Sidebar  │ Main Content                      │ Right Widgets  │
│ (160px)  │ (flex:1)                          │ (200px)        │
│          │                                   │                │
│ Overview │ ┌─────────────────────────────┐   │ ┌────────────┐ │
│ Orders   │ │ 📊 Overview                 │   │ │ Health     │ │
│ Products │ │                             │   │ │ Score: 85  │ │
│ Wallet   │ │ Orders KPIs: 5 cards        │   │ │ ════╗     │ │
│ Reviews  │ │ Revenue KPIs: 5 cards       │   │ │ ════╣     │ │
│ Promotns │ │ Products KPIs: 4 cards      │   │ │ ════╝     │ │
│ Activity │ │ Wallet & People: 4 cards    │   │ │            │ │
│          │ │ Documents: 3 cards          │   │ ├────────────┤ │
│          │ │                             │   │ │ Compliance │ │
│          │ │ ── Recent Orders Table ──   │   │ │ Docs: 5/7  │ │
│          │ │ Order#│Cust│Items│Total│St  │   │ │ KYC: ✅    │ │
│          │ │ #1001 │ A  │ 3   │₹450│🟢  │   │ │ GST: ✅    │ │
│          │ │                             │   │ │            │ │
│          │ │ ── Activity Timeline ──     │   │ ├────────────┤ │
│          │ │ 🟢 Approved · 2m ago       │   │ │ Financial   │ │
│          │ │ ⚠️ Suspended · 1h ago      │   │ │ Wallet:₹45K│ │
│          │ │                             │   │ │ Revenue:₹2M│ │
│          │ └─────────────────────────────┘   │ │ Comm:₹120K │ │
│          │                                   │ │            │ │
│          │                                   │ ├────────────┤ │
│          │                                   │ │ Risk       │ │
│          │                                   │ │ Low Stock:2│ │
│          │                                   │ │ Pend Prod:5│ │
│          │                                   │ │ Avg Ord:₹85│ │
│          │                                   │ └────────────┘ │
└──────────┴───────────────────────────────────┴────────────────┘
```

### 3.6 Enterprise Header (Gradient Banner)

Displays at the top of the workspace above the 3-column layout:

```
┌──────────────────────────────────────────────────────────────┐
│ [T] Test Cafe       [Active ✅] [Approved ✅]                │
│ ID: 1 · Master Admin                        [Status: Active▼]│
│                                             [Apply]          │
└──────────────────────────────────────────────────────────────┘
```

- Background: `linear-gradient(135deg, var(--primary), var(--primary-dark))`
- Logo: Circle with first letter of shop name, white semi-transparent background
- Name + subtitle (ID, owner name)
- Status badges: Semi-transparent white background
- Inline status change: `<select id="smWsStatusSelect">` + `<button id="smWsStatusApplyBtn">Apply</button>` — calls `Api.smUpdateStatus(shopId, {status})` then refreshes

### 3.7 Left Sidebar (Tab Navigation)

7 tabs, each with icon and tooltip:

| Tab Key | Display | Render Function |
|---------|---------|-----------------|
| `overview` | 📊 Overview | `renderWsOverview(body, data, shopId)` |
| `orders` | 🛒 Orders | `renderWsOrders(body, data, shopId)` |
| `products` | 🖼️ Products | `renderWsProducts(body, data, shopId)` |
| `wallet` | 💰 Wallet | `renderWsWallet(body, data, shopId)` |
| `reviews` | ⭐ Reviews | `renderWsReviews(body, data, shopId)` |
| `promotions` | 🎉 Promotions | `renderWsPromotions(body, data, shopId)` |
| `activity` | 📋 Activity | `renderWsActivity(body, data, shopId, container)` |

Tab state persisted in `window._smWorkspaceTab`. Click event on `.sm-ws-tab` elements reads `data-tab` attribute, stores in `window._smWorkspaceTab`, and re-renders.

### 3.8 Right Sidebar (Widget Cards)

4 fixed widget cards:

**Health Score Card** — weighted 0-100 algorithm:
- Product activity (30pts): `activeProducts / totalProducts * 30`
- Has orders (20pts): `totalOrders > 0 ? 20 : 0`
- Verified docs (20pts): `verifiedDocs > 0 ? 20 : 0`
- Active status (30pts): `status === 'Active' ? 30 : 0`
- Visual: progress bar (`═══╗`) with colored segments

**Compliance Card:**
- Verified documents count
- Pending documents count
- Verification status badge (Approved→🟢, Pending→🟡, Rejected→🔴)

**Financial Card:**
- Wallet balance (₹)
- Total revenue (₹) — lifetime
- Commission earned (₹)
- Refunds total (₹, red) — from cancellation settlements

**Risk Card:**
- Low stock products (danger/warning/success badge)
- Pending products count
- Average order value (₹)

### 3.9 Main Content — Overview Tab

**KPI Grid Sections** — displayed with section headers and mini KPI card grids:

**📊 Orders** (5 cards):
| KPI | Value Source |
|-----|-------------|
| Total | `orderStats._count.id` |
| Today | `todayOrders` |
| This Week | `weekOrders` |
| This Month | `monthOrders` |
| Avg Order | `₹orderStats._avg.totalPrice` |

**💰 Revenue** (5 cards):
| KPI | Value Source |
|-----|-------------|
| Total Revenue | `₹orderStats._sum.totalPrice` |
| Commission | `₹orderStats._sum.commission` |
| Delivery Fees | `₹orderStats._sum.deliveryFee` |
| Today Revenue | `₹todayRevenue` |
| Week Revenue | `₹weekRevenue` |

**🖼️ Products** (4 cards):
| KPI | Value Source |
|-----|-------------|
| Total Products | `productStats._count.id` |
| Total Inventory | `₹productStats._sum.price` |
| Active Products | Computed from products list |
| Pending Approval | Computed |

**👥 Wallet & People** (4 cards):
| KPI | Value Source |
|-----|-------------|
| Wallet Balance | `₹shop.walletBalance` |
| Customer Count | `customerCount` |
| Staff Count | `staffCount` |
| Refund Total | `₹refundTotal` |

**📄 Documents** (3 cards):
| KPI | Value Source |
|-----|-------------|
| Verified Docs | `verifiedDocCount` |
| Pending Docs | `pendingDocCount` |
| Total Docs | `verifiedDocCount + pendingDocCount` |

### 3.10 Main Content — Orders Tab

Table with columns: Order#, Customer, Items, Total, Status, Date, Actions (View link).

Data source: `data.recentOrders` — last 10 orders.

### 3.11 Main Content — Activity Tab

Color-coded timeline entries from `data.recentActivity` (shop events):
- Left border: action-dependent color
- Icon: violation→⚠️, else context-appropriate
- Content: action title + truncated details + relative timestamp
- "No activity yet" when empty

### 3.12 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| Shop not found | Error state from `Api.smWorkspace` response |
| No shop selected | `renderSmWorkspacePicker(container)` — filter/search interface |
| Error | Catch → error-state with message |
| Tab error | Tab catch → error message in tab body |

### 3.13 Workspace Picker (When No Shop Selected)

When `window.smCurrentShopId` is null/undefined, the 360° View tab shows a picker interface:

```
┌──────────────────────────────────────────────────────────────┐
│ 🔍 Find a Shop for 360° View                                 │
├──────────────────────────────────────────────────────────────┤
│ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐ ┌──────┐                │
│ │ All  │ │Active│ │Pending│ │Susp. │ │Closed│                │
│ │  42  │ │  35  │ │  3   │ │  2   │ │  2   │                │
│ └──────┘ └──────┘ └──────┘ └──────┘ └──────┘                │
│                                                              │
│ [All Categories ▼] [All Status ▼] [Search name, ID... ___]   │
│ [🔍 Filter]  [Clear]                                         │
├──────────────────────────────────────────────────────────────┤
│ 5 shop(s) found                                              │
│ ┌─────────────────────────────────────────────────────────┐  │
│ │ 🏪 Test Cafe #1                    🟢 Active  ⭐4.2    │  │
│ │   Master Admin · 9898989898                             │  │
│ ├─────────────────────────────────────────────────────────┤  │
│ │ 🏪 Shop B #2                      🟡 Pending  ⭐3.5    │  │
│ │   Jane · 9876543210                                     │  │
│ └─────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────┘
```

**KPI cards:** Same status distribution as dashboard — All, Active, Pending, Suspended, Closed. Clicking a KPI card sets the status dropdown value (but does NOT auto-search; user must click Filter).

**Filter controls:**
| Control | ID | Purpose |
|---------|----|---------|
| Category dropdown | `#wsCatFilter` | All Categories, Veg, Non-Veg, Both |
| Status dropdown | `#wsStatFilter` | All Status, Active, Pending, Suspended, Closed |
| Search input | `#wsFilInput` | Free text (name, ID, phone, owner) |
| Filter button | `#wsFilBtn` | Reads all controls, calls `Api.smList(1, params)` |
| Clear button | `#wsClrBtn` | Resets all controls to defaults, clears results |

**Results:** Each result row is clickable — sets `window.smCurrentShopId` and opens workspace.

---

## Section 4: General

### 4.1 Purpose

**Cross-shop management view** showing ALL shops' general profile information. Each row represents a shop with its name, owner, contact info, status, and verification status. Clicking "360° View" opens the per-shop Workspace (Section 3).

### 4.2 Function Name

```javascript
renderSmGeneral(container)  // container = document.getElementById('smContent')
```

Note: No `shopId` parameter — this is a cross-shop view, not per-shop.

### 4.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 4.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/general?page=1&search=...&status=...`

**API Client:**
```javascript
smGeneralList: (p=1, params={}) => {
  var qs = 'page=' + p + '&limit=20';
  if (params.search) qs += '&search=' + encodeURIComponent(params.search);
  if (params.status) qs += '&status=' + encodeURIComponent(params.status);
  return request('GET', '/api/admin/shop-mgmt/general?' + qs);
},
```

**Response:**
```json
{
  "data": [
    {
      "id": Number,
      "name": String,
      "email": String,
      "phone": String,
      "status": String,
      "verificationStatus": String,
      "owner": { "name": String, "email": String, "phone": String },
      "createdAt": Date
    }
  ],
  "total": Number,
  "page": Number,
  "totalPages": Number
}
```

### 4.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📄 General Information                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌────────┬──────────┬───────────┬────────┬────────┬────────┐│
│ │ Shop   │ Owner    │ Email     │ Phone  │ Status │ 360°   ││
│ ├────────┼──────────┼───────────┼────────┼────────┼────────┤│
│ │ Test   │ Admin    │ cafe@t.c  │ 989898 │ 🟢 Act │ [View] ││
│ │ Shop B │ Jane     │ j@b.com   │ 987654 │ 🟡 Pnd │ [View] ││
│ └────────┴──────────┴───────────┴────────┴────────┴────────┘│
│ [Search...] [Status ▼] [Filter]                              │
│ Page 1 of 5                    [◀ Prev] [Next ▶]            │
└──────────────────────────────────────────────────────────────┘
```

### 4.6 Data Table Columns

| Column | Data Source | Format |
|--------|-------------|--------|
| Shop Name | `d.name` | Bold |
| Owner | `d.owner?.name \|\| d.owner?.email` | Plain (fallback `—`) |
| Email | `d.email` | Plain |
| Phone | `d.phone` | Plain |
| Status | `d.status` | Badge: Active→success, Pending→warning, Suspended→danger, Closed→gray |
| Created | `d.createdAt` | `toLocaleDateString()`, small gray |
| 360° View | — | Button: `onclick="openWorkspace(d.id)"` |

### 4.7 Filter Controls

| Control | ID | Options |
|---------|----|---------|
| Search input | `#smGenSearch` | Free text (name, owner, email, phone) |
| Status dropdown | `#smGenStatus` | All Status, Active, Pending, Suspended, Closed |
| Filter button | inline | Reads search + status → `loadPage()` |

### 4.8 State Variables

| Variable | Scope | Default |
|----------|-------|---------|
| `window.p` | window | 1 |
| `window.genFilter` | window | `''` |
| `window.genStatus` | window | `''` |
| `window.loadPage` | window | Function |

### 4.9 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| Empty | "No shops found" empty state |
| Error | Catch → error-state with message |
| Missing fields | Default `—` |

---

## Navigation & Tab Registration

### Adding a Tab to Shop Management

1. Add tab key to the `sub-nav` array in `renderShopMgmtView` (line 10408)
2. Add icon/label to the icon map
3. Add `case 'tabname':` to `renderSmTabContent` switch — cross-shop views call `renderSmTabname(container)` (no shopId)
4. Create render function `renderSmTabname(container)` — follows the cross-shop pattern (paginated table of shops with "360° View" button per row)
5. Add render function to `_export` array (line 12611)
6. Add API method to `api.js` — `smTabnameList(p, params)` calling `GET /{section}`
7. Add backend route to `admin.shop-mgmt.routes.js` — `GET /{section}` returning paginated shop list with section-specific columns

### Tab-by-tab Wiring

**Pattern:** Cross-shop management views use `GET /{section}` (no shop ID), while the 360° Workspace uses `GET /{id}/workspace` (per-shop).

| Tab | API Method | Backend Route | Pattern |
|-----|------------|---------------|---------|
| dashboard | `smDashboard()` | `GET /dashboard` | Cross-shop (no ID) |
| shops | `smList(p, params)` | `GET /` | Cross-shop (no ID) |
| workspace | `smWorkspace(id)` | `GET /:id/workspace` | **Per-shop detail** |
| general | `smGeneralList(p, params)` | `GET /general` | Cross-shop (no ID) |
| kyc | `smKycList(p, params)` | `GET /kyc` | Cross-shop (no ID) |
| branches | `smBranchesList(p, params)` | `GET /branches` | Cross-shop (no ID) |
| staff | `smStaffList(p, params)` | `GET /staff` | Cross-shop (no ID) |
| hours | `smHoursList(p, params)` | `GET /hours` | Cross-shop (no ID) |
| zones | `smZonesList(p, params)` | `GET /zones` | Cross-shop (no ID) |
| drivers | `smDriversList(p, params)` | `GET /drivers` | Cross-shop (no ID) |
| catalog | `smCatalogList(p, params)` | `GET /catalog` | Cross-shop (no ID) |
| approval | `smApprovalList(p, params)` | `GET /approval` | Cross-shop (no ID) |
| inventory | `smInventoryList(p, params)` | `GET /inventory` | Cross-shop (no ID) |
| orders | `smOrdersList(p, params)` | `GET /orders` | Cross-shop (no ID) |
| customers | `smCustomersList(p, params)` | `GET /customers` | Cross-shop (no ID) |
| wallet | `smWalletList(p, params)` | `GET /wallet` | Cross-shop (no ID) |
| finance | `smFinanceList(p, params)` | `GET /finance` | Cross-shop (no ID) |
| settlements | `smSettlementsList(p, params)` | `GET /settlements` | Cross-shop (no ID) |
| gst | `smGstList(p, params)` | `GET /gst` | Cross-shop (no ID) |
| promotions | `smPromotionsList(p, params)` | `GET /promotions` | Cross-shop (no ID) |
| reviews | `smReviewsList(p, params)` | `GET /reviews` | Cross-shop (no ID) |
| performance | `smPerformanceList(p, params)` | `GET /performance` | Cross-shop (no ID) |
| documents | `smDocumentsList(p, params)` | `GET /documents` | Cross-shop (no ID) |
| support | `smSupportList(p, params)` | `GET /support` | Cross-shop (no ID) |
| risk | `smRiskList(p, params)` | `GET /risk` | Cross-shop (no ID) |
| violations | `smViolationsList(p, params)` | `GET /violations` | Cross-shop (no ID) |
| audit | `smAuditList(p, params)` | `GET /audit` | Cross-shop (no ID) |
| settings | `smSettingsList(p, params)` | `GET /settings` | Cross-shop (no ID) |
| operations | `smOpsList(p, params)` | `GET /ops` | Cross-shop (no ID) |
| reports | `smReportsList(p, params)` | `GET /reports` | Cross-shop (no ID) |
| notifications | `smNotifsList(p, params)` | `GET /notifications` | Cross-shop (no ID) |
| timeline | `smTimelineList(p, params)` | `GET /timeline` | Cross-shop (no ID) |
| integrations | `smIntegrationsList(p, params)` | `GET /integrations` | Cross-shop (no ID) |
| health | `smHealthList(p, params)` | `GET /health` | Cross-shop (no ID) |

---

## Cross-Shop Management View Template

Every section tab (General, KYC, Staff, Catalog, Orders, Wallet, etc.) follows this exact pattern:

### Common Signature

```javascript
renderSmGeneral(container)          // cross-shop: no shopId parameter
// NOT renderSmGeneral(shopId, container)  // old per-shop pattern
```

### Common Backend Pattern

```
GET /api/admin/shop-mgmt/{section}?page=X&search=Y&status=Z
→ { data: [...], total, page, totalPages }
```

Where `{section}` is the tab key (general, kyc, orders, wallet, etc.) and each item includes `shopId` + domain-specific fields + a "360° View" button.

### Common Frontend Pattern

```
┌──────────────────────────────────────────────────────────────┐
│ 📄 Section Title                                             │
├──────────────────────────────────────────────────────────────┤
│ Optional: KPI stat cards (auto-fill grid)                    │
│                                                              │
│ [Search...] [Status/Filter Dropdown ▼] [Filter]              │
│                                                              │
│ ┌─────────┬──────────┬────────────┬──────────┬─────────┐    │
│ │ Shop    │Domain    │ Domain     │ Status   │ 360°    │    │
│ │ Name    │ Col 1    │ Col 2      │          │ View    │    │
│ ├─────────┼──────────┼────────────┼──────────┼─────────┤    │
│ │ Shop A  │ value    │ value      │ 🟢 badge  │ [View]  │    │
│ │ Shop B  │ value    │ value      │ 🔴 badge  │ [View]  │    │
│ └─────────┴──────────┴────────────┴──────────┴─────────┘    │
│                                                              │
│ Page 1 of N                           [◀ Prev] [Next ▶]    │
└──────────────────────────────────────────────────────────────┘
```

### Common Implementation Code

```javascript
async function renderSmSection(container) {
    container.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    window.p = 1; window.sectionFilter = ''; window.sectionStatus = '';
    window.loadPage = loadPage;
    async function loadPage() {
      try {
        var res = await Api.smSectionList(p, { search: sectionFilter, status: sectionStatus });
        container.innerHTML =
          '<div class="section-header"><h4>Section Title</h4></div>' +
          // Optional KPI cards
          '<div style="display:flex;gap:12px;margin-bottom:12px;align-items:center;font-size:13px">' +
          '<input class="form-control" id="secSearch" placeholder="Search..." style="width:200px" value="' + escapeHtml(sectionFilter) + '">' +
          '<select class="form-control" id="secStatus" style="width:auto">' +
          '<option value="">All</option><option value="Active">Active</option>...' +
          '</select>' +
          '<button class="btn btn-sm" onclick="sectionFilter=document.getElementById(\'secSearch\').value;sectionStatus=document.getElementById(\'secStatus\').value;p=1;loadPage()">Filter</button>' +
          '</div>' +
          '<table class="tbl"><thead><tr><th>Shop</th><th>Domain Col</th><th>Status</th><th></th></tr></thead><tbody>' +
          ((res.data || []).length ? res.data.map(function(item) {
            return '<tr><td><strong>' + escapeHtml(item.shop?.name || '') + '</strong></td>' +
              '<td>' + escapeHtml(item.domainField || '') + '</td>' +
              '<td><span class="badge badge-' + (item.status === 'OK' ? 'success' : 'danger') + '">' + escapeHtml(item.status || '') + '</span></td>' +
              '<td><button class="btn btn-sm btn-outline" onclick="window.smCurrentShopId=' + item.shopId + ';window.smTab=\'workspace\';renderShopMgmtView(document.getElementById(\'contentArea\'))">360° View</button></td></tr>';
          }).join('') : '<tr><td colspan="4" class="empty-state">No data</td></tr>') +
          '</tbody></table>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;font-size:12px">' +
          '<span>Page ' + (res.page || p) + ' of ' + (res.totalPages || 1) + '</span>' +
          '<div>' +
          ((res.page || p) > 1 ? '<button class="btn btn-sm" onclick="p--;loadPage()">◀ Prev</button> ' : '') +
          ((res.page || p) < (res.totalPages || 1) ? '<button class="btn btn-sm" onclick="p++;loadPage()">Next ▶</button>' : '') +
          '</div></div>';
      } catch (err) { container.innerHTML = '<div class="error-state"><p>Error: ' + err.message + '</p></div>'; }
    }
    loadPage();
  }
```

### State Variables (per section)

Each section has its own `window.*` variables for search text, status filter, and pagination:

| Variable | Purpose |
|----------|---------|
| `window.p` | Current page |
| `window.sectionFilter` | Search text |
| `window.sectionStatus` | Status filter value |
| `window.loadPage` | Pagination function |

### "360° View" Button

Every row in every cross-shop management table has a button that sets:
```javascript
window.smCurrentShopId = item.shopId;
window.smTab = 'workspace';
renderShopMgmtView(document.getElementById('contentArea'));
```

This opens the 360° Workspace (Section 3) for that specific shop.

---

## ⚠️ Current State: Per-Shop Implementation (Needs Redesign)

All 30 sections (4–36) currently implement **per-shop detail views** (`renderSmXxx(shopId, container)`). They need to be redesigned to the cross-shop management pattern above. The existing per-shop render functions should be moved to the 360° Workspace as tab content, while the main navigation tabs become cross-shop lists.

### Section Directory

| # | Section | Render Function | Primary Management Function |
| -: | ------- | --------------- | --------------------------------------------------------- |
| 1 | Dashboard | `renderSmDashboard()` | Shop business overview, KPIs, alerts, operational summary |
| 2 | Shops Directory | `renderSmShopList()` | Register, search, filter, approve, suspend, archive shops |
| 3 | Shop 360° Workspace | `renderSmWorkspace(shopId)` | Complete operational overview of a selected shop |
| 4 | General Information | `renderSmGeneral()` | Cross-shop: Shop profiles, identity, ownership, business info |
| 5 | KYC Management | `renderSmKyc()` | Cross-shop: Identity verification and compliance management |
| 6 | Branch Management | `renderSmBranches()` | Cross-shop: Multi-branch operations and administration |
| 7 | Operating Hours | `renderSmHours()` | Cross-shop: Business hours, holidays, temporary closures |
| 8 | Delivery Zones | `renderSmZones()` | Cross-shop: Delivery coverage, service areas, radius |
| 9 | GST & Tax | `renderSmGst()` | Cross-shop: GST registration, tax configuration, HSN mapping |
| 10 | Licenses | `renderSmLicenses()` | Cross-shop: FSSAI, Trade License, legal documents |
| 11 | Product Catalog | `renderSmCatalog()` | Cross-shop: Product catalogue and template sync |
| 12 | Product Approval | `renderSmApproval()` | Cross-shop: Product review, approval workflow, moderation |
| 13 | Inventory | `renderSmInventory()` | Cross-shop: Stock control, reserved stock, purchase inventory |
| 14 | Orders | `renderSmOrders()` | Cross-shop: Order lifecycle and fulfillment |
| 15 | Wallet | `renderSmWallet()` | Cross-shop: Wallet balance, credits, debits, transactions |
| 16 | Settlements | `renderSmSettlements()` | Cross-shop: Settlement processing and payout management |
| 17 | Promotions | `renderSmPromotions()` | Cross-shop: Offers, coupons, campaigns, marketing |
| 18 | Reviews | `renderSmReviews()` | Cross-shop: Ratings, customer reviews, moderation |
| 19 | Performance | `renderSmPerformance()` | Cross-shop: KPIs, sales analytics, SLA monitoring |
| 20 | Violations | `renderSmViolations()` | Cross-shop: Policy violations, penalties, compliance |
| 21 | Audit Logs | `renderSmAudit()` | Cross-shop: Activity history and system audit trail |
| 22 | Staff Management | `renderSmStaff()` | Cross-shop: Employees, permissions, activity |
| 23 | Role Management | `renderSmRoles()` | Cross-shop: RBAC roles, permissions, access policies |
| 24 | Driver Management | `renderSmDrivers()` | Cross-shop: Shop delivery drivers and assignments |
| 25 | Customer Management | `renderSmCustomers()` | Cross-shop: Customer relationships, loyalty, support |
| 26 | Finance | `renderSmFinance()` | Cross-shop: Revenue, commissions, GST, profitability |
| 27 | Document Center | `renderSmDocuments()` | Cross-shop: All uploaded documents and lifecycle |
| 28 | Support Center | `renderSmSupport()` | Cross-shop: Support tickets, escalations, communication |
| 29 | Risk Management | `renderSmRisk()` | Cross-shop: Fraud detection, operational risk, compliance |
| 30 | Shop Settings | `renderSmSettings()` | Cross-shop: Shop configuration and feature controls |
| 31 | Operations Center | `renderSmOperations()` | Cross-shop: Operational overview and metrics |
| 32 | Reports | `renderSmReports()` | Cross-shop: Analytics and report generation |
| 33 | Notifications | `renderSmNotifications()` | Cross-shop: Notification center and history |
| 34 | Timeline | `renderSmTimeline()` | Cross-shop: Activity timeline and events |
| 35 | Integrations | `renderSmIntegrations()` | Cross-shop: API connections and third-party services |
| 36 | Health Monitor | `renderSmHealth()` | Cross-shop: Shop health scores and monitoring |

### Per-Shop Detail (Workspace Only)

The 360° Workspace (Section 3) is the **only** per-shop detail view. It has its own sub-tabs (Overview, Orders, Products, Wallet, Reviews, Promotions, Activity) that show per-shop data using the old per-shop render functions. All other tabs are cross-shop management views.

### Cross-Shop Management View Template

### CSP-Safe Event Wiring

```javascript
// GOOD:
document.getElementById('someId').addEventListener('click', function() { ... });

// BAD (blocked by CSP):
<button onclick="someFunction()">Click</button>
```

---

## Verification Checklist (Per Section)

Before marking any section complete:

- [ ] Frontend render function exists and has no syntax errors (`node --check`)
- [ ] API client method exists in `api.js` and matches the call signature
- [ ] Backend route exists and handles all expected parameters
- [ ] Route uses `parseInt(id, 10)` with radix for all numeric params
- [ ] Route wraps in `try/catch` with `next(err)`
- [ ] All DB queries use real Prisma models
- [ ] Function listed in `_export` array
- [ ] `flutter analyze` — 0 errors, 0 warnings
- [ ] All buttons use `addEventListener` (not inline `onclick`)
- [ ] User-provided values escaped with `escapeHtml()`
- [ ] Loading, error, and empty states handled
- [ ] CSP-compliant (no inline event handlers)

---

# Phase 2 — Compliance & Business

---

## Section 5: KYC & Verification

### 5.1 Purpose

View and manage a shop's KYC (Know Your Customer) status — display verification state, FSSAI number, GST number, and uploaded documents. Admin can approve, reject, or mark verification as pending.

### 5.2 Function Name

```javascript
renderSmKyc(shopId, container)  // container = document.getElementById('smContent')
```

### 5.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, COMPLIANCE_ADMIN

### 5.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/kyc` | `smKyc(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/kyc/verify` | `smVerifyKyc(id, data)` |

**GET response:**
```json
{
  "id": Number,
  "verificationStatus": "Approved" | "Rejected" | "Pending",
  "status": "Active" | "Pending" | "Suspended" | "Closed",
  "documents": [
    { "id": Number, "shopId": Number, "type": String, "isVerified": Boolean, "createdAt": Date }
  ]
}
```

**PUT body:** `{ "verificationStatus": "Approved"|"Rejected"|"Pending", "notes": "optional string" }`

### 5.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ KYC & Verification                                        │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ Shop Status:        🟢 Active                            │ │
│ │ Verification Status: ✅ Approved                         │ │
│ │ FSSAI:              ######12345                          │ │
│ │ GST:                27AABCU1234D1Z1                      │ │
│ │                                                          │ │
│ │ [Approve ▼] [Update]                                      │ │
│ └──────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Documents (3)                                            │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ┌──────────┬──────────┬────────────┐                     │ │
│ │ │ Type     │ Verified │ Uploaded   │                     │ │
│ │ ├──────────┼──────────┼────────────┤                     │ │
│ │ │ GST Cert │ ✅ Yes   │ 12-Jun-2026│                     │ │
│ │ │ FSSAI    │ ⏳ No    │ 10-Jun-2026│                     │ │
│ │ │ Address  │ ✅ Yes   │ 01-May-2026│                     │ │
│ │ └──────────┴──────────┴────────────┘                     │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 5.6 Status Badges

| Field | Value | Badge |
|-------|-------|-------|
| Shop Status | Active | `badge-success` 🟢 |
| Shop Status | Suspended | `badge-danger` 🔴 |
| Shop Status | Pending/Closed | `badge-warning` 🟡 |
| Verification | Approved | `badge-success` ✅ |
| Verification | Rejected | `badge-danger` ❌ |
| Verification | Pending | `badge-warning` ⏳ |
| Document | Verified | `badge-success` Yes |
| Document | Unverified | `badge-warning` No |

### 5.7 KYC Status Workflow

```
Pending ──→ Approved  (via PUT /:id/kyc/verify)
Pending ──→ Rejected  (via PUT /:id/kyc/verify)
Approved → Pending    (via PUT /:id/kyc/verify)
Approved → Rejected   (via PUT /:id/kyc/verify)
Rejected → Pending    (via PUT /:id/kyc/verify)
Rejected → Approved   (via PUT /:id/kyc/verify)
```

No restrictions — admin can set any status at any time. Each change creates a `ShopActivityLog` entry with action `KYC_{newStatus}`.

### 5.8 Controls

| Control | ID | Behavior |
|---------|----|----------|
| Verification status dropdown | `#smKycStatus` | Options: Approve, Reject, Mark Pending |
| Update button | inline `onclick` | Reads dropdown → `Api.smVerifyKyc()` → re-renders |
| Back link | inline `onclick` | Sets `smTab = 'workspace'` → `renderShopMgmtView()` |

### 5.9 Documents Table

Conditionally rendered when `k.documents.length > 0`. Columns:
| Col | Data | Format |
|-----|------|--------|
| Type | `d.type` | Plain text |
| Verified | `d.isVerified` | Badge: Yes (`badge-success`) / No (`badge-warning`) |
| Uploaded | `d.createdAt` | `new Date().toLocaleDateString()` |

### 5.10 Database

- **Read:** `prisma.shop.findUnique({ id }, select: { id, verificationStatus, status, documents })` — documents ordered newest-first
- **Write (verification):** `prisma.shop.update({ id }, { verificationStatus })` + `prisma.shopActivityLog.create()`
- **Note:** FSSAI and GST numbers shown on this screen are NOT stored on the Shop model. They are referenced from other sources or displayed as `—` when unavailable.

### 5.11 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No shop selected | "Select a shop first" (by `renderSmTabContent`) |
| Shop not found | 404 from backend + error state |
| No documents | "Documents (0)" card is hidden entirely |

---

## Section 6: Branch Management

### 6.1 Purpose

Manage a shop's physical branches — add new branches with name/address/phone, view existing branches in a table, and delete branches. Uses the `_kv` key-value store (not Prisma).

### 6.2 Function Name

```javascript
renderSmBranches(shopId, container)  // container = document.getElementById('smContent')
```

### 6.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 6.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/branches` | `smBranches(id)` |
| POST | `/api/admin/shop-mgmt/{id}/branches` | `smBranchCreate(id, data)` |
| DELETE | `/api/admin/shop-mgmt/{id}/branches/{branchId}` | `smBranchDelete(id, bid)` |

**Storage:** `_kv` key-value store with key pattern `shop_branch_{shopId}_{branchId}`. Value is JSON string containing all branch fields.

**GET response:** Array of parsed branch objects:
```json
[{ "id": "br_1700000000000", "name": "Downtown", "address": "123 Main St", "phone": "9898989898", "latitude": null, "longitude": null, "openingTime": null, "closingTime": null, "isActive": true, "createdBy": 1, "createdAt": "2026-07-15T..." }]
```

**POST body:** `{ "name": "required", "address": "", "phone": "", "latitude": null, "longitude": null, "openingTime": null, "closingTime": null }`

### 6.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Add Branch                                                │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ [Name _____] [Address ___________] [Phone _______] [+ Add]│ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                              │
│ ┌────────────┬────────────┬────────────┬──────┬─────────┐    │
│ │ Name       │ Address    │ Phone      │Active│ Actions │    │
│ ├────────────┼────────────┼────────────┼──────┼─────────┤    │
│ │ Downtown   │ 123 Main St│ 9898989898 │ 🟢Y  │ [✖]    │    │
│ │ Uptown     │ 456 Elm St │ 9876543210 │ 🟢Y  │ [✖]    │    │
│ └────────────┴────────────┴────────────┴──────┴─────────┘    │
└──────────────────────────────────────────────────────────────┘
```

### 6.6 Add Branch Form

| Field | ID | Type | Validation |
|-------|----|------|------------|
| Name | `#brName` | Text input (150px) | Required — alerts "Name required" if empty |
| Address | `#brAddr` | Text input (200px) | Optional |
| Phone | `#brPhone` | Text input (120px) | Optional |
| Add button | — | `+ Add` | Calls `Api.smBranchCreate()` → re-renders |

### 6.7 Branches Table

| Column | Data | Format |
|--------|------|--------|
| Name | `b.name` | Plain text |
| Address | `b.address` | Plain text |
| Phone | `b.phone` | Plain text |
| Active | `b.isActive` | Badge: Yes (`badge-success`) / No (`badge-gray`) |
| Actions | — | `✖` Delete button (`.btn-danger`) |

### 6.8 Delete Workflow

1. Click ✖ button
2. `confirm('Delete?')` dialog appears
3. If confirmed → `Api.smBranchDelete(shopId, branchId)` → re-renders
4. If cancelled → no action

### 6.9 Event Handling

⚠️ **CSP WARNING:** Both the Add and Delete buttons use inline `onclick` attributes — these are blocked by `script-src-attr 'none'` CSP. The CSP delegation layer (`_genHandler` + `_execStmts` + `_evalExpr` in admin.js:372-534) extracts the `onclick` text and evaluates it. This works but is fragile.

### 6.10 Database

- **Storage engine:** `_kv` (in-memory key-value store), NOT Prisma
- **Key pattern:** `shop_branch_{shopId}_{branchId}`
- **Key generation:** `'br_' + Date.now()` — timestamp-based unique ID
- **List:** `_kv.findMany({ where: { key: { startsWith: 'shop_branch_{id}_' } } })` — then parses each value JSON
- **Create:** `_kv.create({ data: { key, value: JSON.stringify(obj) } })` — stores full branch object
- **Delete:** `_kv.delete({ where: { key: 'shop_branch_{id}_{bid}' } })`

### 6.11 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No shop selected | "Select a shop first" |
| No branches | `<tr><td colspan="5">No branches</td></tr>` |

---

## Section 7: Operating Hours

### 7.1 Purpose

View and update a shop's operating hours — opening time and closing time. Uses the `ShopSetting` Prisma model with upsert.

### 7.2 Function Name

```javascript
renderSmHours(shopId, container)  // container = document.getElementById('smContent')
```

### 7.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 7.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/hours` | `smHours(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/hours` | `smUpdateHours(id, data)` |

**GET response:** `ShopSetting` object or `{ openingTime: null, closingTime: null }` fallback.

**PUT body:** `{ "openingTime": "09:00", "closingTime": "21:00", "daysOpen": [] }`

### 7.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Operating Hours                                           │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │                                                          │ │
│ │ Opening Time:  [09:00 ▼]  Closing Time:  [21:00 ▼]      │ │
│ │                                                          │ │
│ │ [Save]                                                    │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 7.6 Controls

| Field | ID | Type | Default |
|-------|----|------|---------|
| Opening Time | `#smOpen` | `<input type="time">` | `h.openingTime` or `'09:00'` |
| Closing Time | `#smClose` | `<input type="time">` | `h.closingTime` or `'21:00'` |
| Save button | — | Button | Reads values → `Api.smUpdateHours()` → `alert('Hours updated!')` |

### 7.7 Workflow

1. Load current hours from API → populate time inputs
2. Admin modifies times
3. Click Save
4. `Api.smUpdateHours(shopId, {openingTime, closingTime})` → `ShopSetting.upsert`
5. `alert('Hours updated!')` on success

### 7.8 Database

- **Model:** `ShopSetting` (one-to-one with Shop via `shopId` unique key)
- **Fields used:** `openingTime`, `closingTime`
- **Operation:** `prisma.shopSetting.upsert({ where: { shopId }, update: { openingTime, closingTime }, create: { shopId, openingTime, closingTime } })`

### 7.9 Event Handling

⚠️ **CSP WARNING:** The Save button uses inline `onclick` — relies on CSP delegation layer.

### 7.10 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No settings exist | Falls back to defaults `{ openingTime: null, closingTime: null }`; inputs show `09:00`/`21:00` |
| Error | Error state with message |

---

## Section 8: Delivery Zones

### 8.1 Purpose

Configure a shop's delivery area — radius in kilometers, minimum order value, and view custom zones (geofence data). Uses the `ShopSetting` Prisma model.

### 8.2 Function Name

```javascript
renderSmZones(shopId, container)  // container = document.getElementById('smContent')
```

### 8.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 8.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/delivery-zones` | `smDeliveryZones(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/delivery-zones` | `smUpdateDeliveryZones(id, data)` |

**GET response:**
```json
{
  "zones": [{ "lat": 12.34, "lng": 56.78, "radius": 2 }],
  "deliveryRadius": 5,
  "minOrderValue": 0
}
```

**PUT body:** `{ "zones": [...], "deliveryRadius": 5, "minOrderValue": 0 }` — `zones` is serialized to JSON string for DB storage.

### 8.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Delivery Zones                                            │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │                                                          │ │
│ │ Radius (km):   [5.0 ___]   Min Order:   [0 ___]         │ │
│ │                                                          │ │
│ │ [Save]                                                    │ │
│ │                                                          │ │
│ │ Custom Zones:                                             │ │
│ │ ┌──────────────────────────────────────────────────────┐  │ │
│ │ │ [                                 {                 │  │ │
│ │ │   { "lat": 12.34, "lng": 56.78, "radius": 2 },     │  │ │
│ │ │   { "lat": 12.35, "lng": 56.79, "radius": 3 }      │  │ │
│ │ │ ]                                                    │  │ │
│ │ └──────────────────────────────────────────────────────┘  │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 8.6 Controls

| Field | ID | Type | Default |
|-------|----|------|---------|
| Radius (km) | `#smRadius` | `<input type="number" step="0.5">` (100px) | `z.deliveryRadius` or `5` |
| Min Order | `#smMinOrder` | `<input type="number" step="10">` (100px) | `z.minOrderValue` or `0` |
| Save button | — | Button | `parseFloat` both values → `Api.smUpdateDeliveryZones()` → `alert('Delivery settings updated!')` |

### 8.7 Custom Zones Display

When `z.zones` is a non-empty array, it is displayed as read-only pretty-printed JSON inside a `<pre>` tag below the form. No edit UI for individual zones in this version.

### 8.8 Database

- **Model:** `ShopSetting` (one-to-one with Shop via `shopId`)
- **Fields used:** `deliveryRadius` (Decimal), `minOrderValue` (Decimal), `deliveryZones` (String — JSON serialized)
- **Operation:** `prisma.shopSetting.upsert()`
- **JSON serialization:** `zones` array is `JSON.stringify()`'d before storage, `JSON.parse()`'d after retrieval

### 8.9 Event Handling

⚠️ **CSP WARNING:** Save button uses inline `onclick`.

### 8.10 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No settings exist | Defaults: radius=5, minOrder=0, zones=[] |
| No custom zones | `z.zones` check — `<pre>` section hidden when empty |

---

## Section 9: GST & Tax Configuration

### 9.1 Purpose

View and update a shop's GST information — GST number, registration type, and tax rate. Note: The Shop model does NOT have GST fields; all data is stored as audit log entries in `ShopActivityLog`. Tax overrides are read from `_kv` store.

### 9.2 Function Name

```javascript
renderSmGst(shopId, container)  // container = document.getElementById('smContent')
```

### 9.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, FINANCE_ADMIN

### 9.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/gst` | `smGst(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/gst` | `smUpdateGst(id, data)` |

**GET response:**
```json
{
  "shop": { "id": Number, "name": String },
  "taxOverrides": [{ "id": "shop_tax_1_...", "category": String, "rate": Number }]
}
```

**PUT body:** `{ "gstNumber": "27AABCU1234D1Z1", "gstType": "registered"|"unregistered", "taxRate": 18 }`

### 9.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ GST & Tax Configuration                                   │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │                                                          │ │
│ │ GST Number: [27AABCU1234D1Z1 ___________]                │ │
│ │ GST Type:  [Registered ▼]                                 │ │
│ │ Tax Rate:  [18.0 ___] %                                  │ │
│ │                                                          │ │
│ │ [Save]                                                    │ │
│ │                                                          │ │
│ │ Tax Overrides:                                            │ │
│ │ ┌──────────────────────────────────────────────────────┐  │ │
│ │ │ [                                                  │  │ │
│ │ │   { "category": "Vegetarian", "rate": 5 },         │  │ │
│ │ │   { "category": "Non-Vegetarian", "rate": 12 }     │  │ │
│ │ │ ]                                                    │  │ │
│ │ └──────────────────────────────────────────────────────┘  │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 9.6 Controls

| Field | ID | Type | Default |
|-------|----|------|---------|
| GST Number | `#smGstNo` | Text input (180px) | `shop.gstNumber` or `''` |
| GST Type | `#smGstType` | Dropdown | `registered` or `unregistered`; pre-selects current |
| Tax Rate % | `#smTaxRate` | `<input type="number" step="0.1">` (80px) | `shop.taxRate` or `0` |
| Save button | — | Button | Reads inputs → `Api.smUpdateGst()` → `alert('GST updated!')` |

### 9.7 Tax Overrides Display

When `g.taxOverrides` is a non-empty array, it is displayed as read-only pretty-printed JSON inside a `<pre>` tag. These are per-category tax rate overrides stored in `_kv` with key prefix `shop_tax_{shopId}_`.

### 9.8 Important Design Note

The `Shop` Prisma model does NOT have fields for `gstNumber`, `gstType`, or `taxRate`. When the user clicks Save:
1. The values are NOT stored on the Shop record
2. They are stored ONLY as a `ShopActivityLog` entry with action `GST_UPDATE`
3. The response returns the shop identity only (`{ id, name }`)
4. When the page is re-loaded, the GST fields will be empty (previous values lost)

This is a gap — the UI shows GST fields but the backend has no persistent storage for them beyond the audit log.

### 9.9 Tax Override Storage

Tax overrides use the `_kv` store with key pattern `shop_tax_{shopId}_{randomId}`. Each entry is a JSON object with category-specific tax rates. These are read-only in this screen (must be managed elsewhere).

### 9.10 Event Handling

⚠️ **CSP WARNING:** Save button uses inline `onclick`.

### 9.11 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No tax overrides | `g.taxOverrides` check — `<pre>` hidden |
| Save (no persistence) | GST fields revert to empty on reload (data loss on each Save) |

---

## Section 10: Licenses (FSSAI & Documents)

### 10.1 Purpose

Manage a shop's FSSAI license information — license number, expiry date, and uploaded documents. View documents list with verify/delete actions.

### 10.2 Function Name

```javascript
renderSmLicenses(shopId, container)  // container = document.getElementById('smContent')
```

### 10.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, COMPLIANCE_ADMIN

### 10.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/licenses` | `smLicenses(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/licenses` | `smUpdateLicenses(id, data)` |
| PUT | `/api/admin/shop-mgmt/{id}/documents/{docId}/verify` | `smVerifyDocument(id, docId, data)` |
| DELETE | `/api/admin/shop-mgmt/{id}/documents/{docId}` | `smDeleteDocument(id, docId)` |

**GET response:**
```json
{
  "shop": { "id": Number, "name": String },
  "documents": [
    { "id": Number, "shopId": Number, "type": String, "url": String, "name": String, "isVerified": Boolean, "createdAt": Date }
  ]
}
```

**PUT license body:** `{ "fssaiLicenseNumber": "12345678901234", "fssaiLicenseExpiry": "2027-06-30" }`
**PUT document verify body:** `{ "isVerified": true }`

### 10.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ FSSAI & Licenses                                          │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │                                                          │ │
│ │ FSSAI License No.: [12345678901234 ___________]          │ │
│ │ Expiry Date:       [2027-06-30 ▼]                        │ │
│ │                                                          │ │
│ │ [Save]                                                    │ │
│ └──────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Documents (3)                                            │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ┌──────────┬──────────┬────────────┬──────────────┐      │ │
│ │ │ Type     │ Verified │ Uploaded   │ Actions      │      │ │
│ │ ├──────────┼──────────┼────────────┼──────────────┤      │ │
│ │ │ FSSAI    │ ⏳ No    │ 10-Jun-2026│ [Verify] [✖]  │      │ │
│ │ │ GST Cert │ ✅ Yes   │ 12-Jun-2026│ [Verify] [✖]  │      │ │
│ │ │ Address  │ ✅ Yes   │ 01-May-2026│ [Verify] [✖]  │      │ │
│ │ └──────────┴──────────┴────────────┴──────────────┘      │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 10.6 License Form Controls

| Field | ID | Type | Default |
|-------|----|------|---------|
| FSSAI License No. | `#smFssai` | Text input (200px) | `shop.fssaiLicenseNumber` or `''` |
| Expiry Date | `#smFssaiExpiry` | `<input type="date">` | `shop.fssaiLicenseExpiry` (strips time via `.split('T')[0]`) |
| Save button | — | Button | Reads inputs → `Api.smUpdateLicenses()` → `alert('License updated!')` |

### 10.7 Documents Table

2-column table with Actions column. Conditionally rendered when `l.documents.length > 0`.

| Column | Data | Format |
|--------|------|--------|
| Type | `d.type` | Plain text |
| Verified | `d.isVerified` | Badge: Yes (`badge-success`) / No (`badge-warning`) |
| Uploaded | `d.createdAt` | Locale date string (small gray) |
| Actions | — | Two buttons: [Verify] + [✖ Delete] |

**Verify button** (`.btn-success`): `Api.smVerifyDocument(shopId, docId, {isVerified: true})` → re-renders.
**Delete button** (`.btn-danger`): `confirm('Delete?')` → `Api.smDeleteDocument(shopId, docId)` → re-renders.

### 10.8 Important Design Note

Like the GST section, the `Shop` model does NOT have `fssaiLicenseNumber` or `fssaiLicenseExpiry` fields. When Saved:
1. Values are stored ONLY as `ShopActivityLog` entry with action `LICENSE_UPDATE`
2. On reload, license fields revert to empty
3. Documents (ShopDocument model) ARE properly persisted and managed

### 10.9 Database

| Operation | Model | Query |
|-----------|-------|-------|
| Read shop | `Shop` | `findUnique({ id }, select: { id, name })` |
| Read documents | `ShopDocument` | `findMany({ shopId }, orderBy: { createdAt: 'desc' })` |
| Save license | `ShopActivityLog` | `create({ shopId, actorId, action: 'LICENSE_UPDATE', details })` |
| Verify document | `ShopDocument` | `update({ id: docId }, { isVerified: true })` |
| Delete document | `ShopDocument` | `delete({ id: docId })` |

### 10.10 Event Handling

⚠️ **CSP WARNING:** All buttons (Save, Verify, Delete) use inline `onclick`.

### 10.11 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No shop selected | "Select a shop first" |
| No documents | Documents card hidden entirely |
| Delete confirmed | Document removed, table re-rendered |

---

## Tab Wired Events (Phase 2)

All Phase 2 tabs are dispatched in `renderSmTabContent`:

```javascript
case 'kyc':       sid ? renderSmKyc(sid, container)     : emptyState; break;
case 'branches':  sid ? renderSmBranches(sid, container) : emptyState; break;
case 'hours':     sid ? renderSmHours(sid, container)    : emptyState; break;
case 'zones':     sid ? renderSmZones(sid, container)    : emptyState; break;
case 'gst':       sid ? renderSmGst(sid, container)      : emptyState; break;
case 'licenses':  sid ? renderSmLicenses(sid, container) : emptyState; break;
```

All 6 functions are in the `_export` array for CSP delegation.

## Phase 2 Summary Table

| # | Section | Function | Storage | Backend Routes | Inline onclick? |
|---|---------|----------|---------|----------------|:---:|
| 5 | KYC | `renderSmKyc` | Shop + ShopActivityLog | GET+PUT /:id/kyc | ✅ CSP issue |
| 6 | Branches | `renderSmBranches` | `_kv` key-value | GET+POST /:id/branches, DELETE /:id/branches/:bid | ✅ CSP issue |
| 7 | Hours | `renderSmHours` | ShopSetting | GET+PUT /:id/hours | ✅ CSP issue |
| 8 | Zones | `renderSmZones` | ShopSetting | GET+PUT /:id/delivery-zones | ✅ CSP issue |
| 9 | GST | `renderSmGst` | ShopActivityLog + `_kv` overrides | GET+PUT /:id/gst | ✅ CSP issue |
| 10 | Licenses | `renderSmLicenses` | ShopDocument + ShopActivityLog | GET+PUT /:id/licenses, PUT/DELETE /:id/documents/:docId | ✅ CSP issue |

**Key CSP Issue:** All Phase 2 screens use inline `onclick` attributes for action buttons. These work through the CSP delegation layer in admin.js but should be migrated to `addEventListener` for reliability.

---

# Phase 3 — Product Operations

---

## Section 11: Catalog (Product List)

### 11.1 Purpose

Read-only product catalog view for a shop — paginated table of all products with search, stock-level color coding, and basic product info (name, price, stock, status, category).

### 11.2 Function Name

```javascript
renderSmCatalog(shopId, container)
```

### 11.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 11.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/catalog`

**API Client:**
```javascript
smCatalog: (id, p=1, params={}) => {
  var ps = params.pageSize || 50;
  var qs = 'page=' + p + '&limit=' + ps;
  if (params.search) qs += '&search=' + encodeURIComponent(params.search);
  if (params.isApproved !== undefined) qs += '&isApproved=' + params.isApproved;
  if (params.stockFilter) qs += '&stockFilter=' + encodeURIComponent(params.stockFilter);
  return request('GET', '/api/admin/shop-mgmt/' + id + '/catalog?' + qs);
},
```

**Accepted query parameters:** `page`, `limit` (default 50, max 200), `search` (case-insensitive name), `stockFilter` (`low` or `out`), `isApproved` (`true`/`false`)

**Response:**
```json
{
  "data": [{ "id": Number, "name": String, "price": Number, "stock": Number, "isActive": Boolean, "images": [...], "category": { "name": String }, "createdAt": Date }],
  "total": Number,
  "page": Number,
  "totalPages": Number
}
```

### 11.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ [Search products... ______________] [🔍 Search]              │
│                                                              │
│ ┌──────────┬───────┬───────┬────────┬────────────┐          │
│ │ Name     │ Price │ Stock │ Status │ Category   │          │
│ ├──────────┼───────┼───────┼────────┼────────────┤          │
│ │ Chicken  │ ₹450  │ 🟢 42 │ 🟢Active│ Meat       │          │
│ │ Mutton   │ ₹800  │ 🟡 3  │ 🟢Active│ Meat       │          │
│ │ Fish     │ ₹350  │ 🔴 0  │ ⚫ Inact│ Seafood    │          │
│ └──────────┴───────┴───────┴────────┴────────────┘          │
│                                                              │
│ Page 1 of 3 (142 total)                    [◀ Prev] [Next ▶]│
└──────────────────────────────────────────────────────────────┘
```

### 11.6 Search & Filters

| Control | ID | Behavior |
|---------|----|----------|
| Search input | `#catSearch` | Text input, placeholder "Search products...", value set from `catFilter` |
| Search button | inline | Reads `catSearch.value` → `catFilter = value; p = 1; loadPage()` |
| Enter key | `#catSearch` `keyup` | Same as Search button when Enter pressed |

### 11.7 Data Table

5-column table with stock color coding:

| Column | Data | Format |
|--------|------|--------|
| Name | `pr.name` | `escapeHtml()` |
| Price | `pr.price` | `₹X.XX` (toFixed 2) |
| Stock | `pr.stock` | Badge: >5 → `badge-success` 🟢, >0 → `badge-warning` 🟡, =0 → `badge-danger` 🔴 |
| Status | `pr.isActive` | `true` → `badge-success` "Active", `false` → `badge-gray` "Inactive" |
| Category | `pr.category?.name` | `escapeHtml()` or `''` |

### 11.8 Pagination

| Control | Condition | Action |
|---------|-----------|--------|
| Page info | Always | "Page X of Y (Z total)" |
| ◀ Prev | `page > 1` | `p--; loadPage()` |
| Next ▶ | `page < totalPages` | `p++; loadPage()` |

### 11.9 State Management

| Variable | Scope | Default | Purpose |
|----------|-------|---------|---------|
| `window.p` | window | 1 | Current page |
| `window.catFilter` | window | `''` | Search filter string |
| `window.loadPage` | window | Function | Re-fetch and re-render |

### 11.10 Workflow

1. `renderSmCatalog(shopId, container)` called
2. Sets `window.p = 1`, `window.catFilter = ''` (resets state)
3. Defines `loadPage()` as inner function with closure access to `shopId`, `p`, `catFilter`
4. Exports `window.loadPage = loadPage` for CSP delegation
5. Calls `loadPage()` → API fetch → renders table
6. User types search → clicks Search or presses Enter → updates `catFilter`, resets `p=1`, calls `loadPage()`
7. User clicks Prev/Next → adjusts `p`, calls `loadPage()`

### 11.11 Event Handling

⚠️ **CSP:** Search, Prev, Next buttons use inline `onclick`. The `keyup` handler uses `addEventListener`. The `loadPage` function is exported to `window` so inline onclick can reference it.

### 11.12 Database

- **Model:** `prisma.product`
- **Filter:** `where = { shopId, name (contains, insensitive), stock (lte/eq), template.status }`
- **Sort:** `createdAt desc`
- **Select:** `id, name, price, stock, isActive, images, category.name, createdAt`

---

## Section 12: Product Approval

### 12.1 Purpose

Approve or reject pending products for a shop. Shows products with `template.status = 'PENDING'` and provides approve/reject actions. Note: Approval operates on `ProductTemplate` (shared across products), not the individual Product record.

### 12.2 Function Name

```javascript
renderSmApproval(shopId, container)
```

### 12.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, CATALOG_MANAGER

### 12.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/products/pending` | `smPendingProducts(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/products/{pid}/approve` | `smApproveProduct(id, pid, data)` |

**GET response:** `Product[]` (direct array, NOT wrapped) — up to 100 items, ordered by `createdAt desc`.

**PUT body:** `{ "isApproved": true|false, "rejectionReason": "optional string" }`

**PUT response:** `{ "success": true, "productId": Number, "status": "APPROVED"|"REJECTED" }`

### 12.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ Pending Approvals: 3                                         │
│                                                              │
│ ┌──────────┬───────┬───────┬────────┬──────────┬───────────┐ │
│ │ Name     │ Price │ Stock │ Cat.   │ Created  │ Actions   │ │
│ ├──────────┼───────┼───────┼────────┼──────────┼───────────┤ │
│ │ New Item │ ₹299  │ 50    │ Meat   │ 12-Jun   │[✓Approve]│ │
│ │          │       │       │        │          │[✕Reject] │ │
│ │ Item 2   │ ₹150  │ 0     │ Veg    │ 10-Jun   │[✓Approve]│ │
│ │          │       │       │        │          │[✕Reject] │ │
│ └──────────┴───────┴───────┴────────┴──────────┴───────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 12.6 Data Table

6-column table:

| Column | Data | Format |
|--------|------|--------|
| Name | `pr.name` | `escapeHtml()` |
| Price | `pr.price` | `₹X.XX` |
| Stock | `pr.stock` | Plain number (no color coding) |
| Category | `pr.category?.name` | `escapeHtml()` |
| Created | `pr.createdAt` | `toLocaleDateString()`, small gray |
| Actions | — | Two buttons: [✓ Approve] and [✕ Reject] |

### 12.7 Action Workflow

**Approve:**
1. Click ✓ Approve button
2. `Api.smApproveProduct(shopId, productId, {isApproved: true})` called
3. Backend updates `ProductTemplate.status = 'APPROVED'`
4. `ShopActivityLog` created with action `PRODUCT_APPROVED`
5. Full page re-rendered

**Reject:**
1. Click ✕ Reject button
2. `prompt('Rejection reason:')` dialog appears
3. If user enters a reason → `Api.smApproveProduct(shopId, productId, {isApproved: false, rejectionReason: r})`
4. Backend updates `ProductTemplate.status = 'REJECTED'`
5. `ShopActivityLog` created with action `PRODUCT_REJECTED`
6. Full page re-rendered

If user cancels prompt → no action.

### 12.8 Business Rules

- **Template-level approval:** The approval operates on the `ProductTemplate` that the product references. All products sharing the same template are affected.
- **Template required:** Products without `templateId` return a 400 error — cannot approve/reject at the individual product level.
- **100-item limit:** The route returns up to 100 pending products, no pagination.

### 12.9 Database

| Operation | Model | Query |
|-----------|-------|-------|
| List pending | `prisma.product` | `findMany({ template: { status: 'PENDING' } }, take: 100)` |
| Approve | `prisma.productTemplate` | `update({ id: templateId }, { status: 'APPROVED', approvedAt, approvedById })` |
| Reject | `prisma.productTemplate` | `update({ id: templateId }, { status: 'REJECTED', rejectedAt })` |
| Audit | `prisma.shopActivityLog` | `create({ shopId, actorId, action, details })` |

### 12.10 Event Handling

⚠️ **CSP:** Approve and Reject buttons use inline `onclick`. Both call `Api.smApproveProduct(...)` then re-render. Works via CSP delegation layer.

### 12.11 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No pending products | `<tr><td colspan="6">No pending products</td></tr>` |
| API error (no template) | 400 error shown in catch handler |
| API error (not found) | 404 error shown in catch handler |

---

## Section 13: Inventory

### 13.1 Purpose

Inventory overview for a shop — 4 KPI cards (Total, In Stock, Low Stock, Out of Stock) followed by a product table sorted by stock (ascending) showing the 20 lowest-stock items.

### 13.2 Function Name

```javascript
renderSmInventory(shopId, container)
```

### 13.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 13.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/inventory`

**API Client:**
```javascript
smInventory: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/inventory')
```

**Response:**
```json
{
  "total": 142,
  "inStock": 98,
  "lowStock": 28,
  "outOfStock": 16,
  "products": [
    { "id": 1, "name": "Product A", "price": 99, "stock": 0, "isActive": true, "updatedAt": "2026-07-15T..." },
    { "id": 2, "name": "Product B", "price": 50, "stock": 1, "isActive": true, "updatedAt": "2026-07-14T..." },
    ...
  ]
}
```

### 13.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌─────────┬───────────┬─────────────┬──────────────┐        │
│ │ Total   │ In Stock  │ Low Stock   │ Out of Stock │        │
│ │  142    │    98     │     28      │     16       │        │
│ └─────────┴───────────┴─────────────┴──────────────┘        │
│                                                              │
│ ┌──────────┬───────┬───────┬────────┬───────────┐           │
│ │ Product  │ Price │ Stock │ Active │ Updated   │           │
│ ├──────────┼───────┼───────┼────────┼───────────┤           │
│ │ Product A│ ₹99   │ 🔴 0  │ 🟢Yes  │ 15-Jul    │           │
│ │ Product B│ ₹50   │ 🟡 1  │ 🟢Yes  │ 14-Jul    │           │
│ │ Product C│ ₹200  │ 🟢 42 │ ⚫No   │ 10-Jul    │           │
│ └──────────┴───────┴───────┴────────┴───────────┘           │
└──────────────────────────────────────────────────────────────┘
```

### 13.6 KPI Cards

4 cards in a `repeat(auto-fill,minmax(120px,1fr))` grid:

| Card | CSS Class | Value | Description |
|------|-----------|-------|-------------|
| Total | default | `i.total` | All products |
| In Stock | `success` (green bg) | `i.inStock` | Stock > 5 |
| Low Stock | `warning` (yellow bg) | `i.lowStock` | 1 ≤ Stock ≤ 5 |
| Out of Stock | `danger` (red bg) | `i.outOfStock` | Stock = 0 |

### 13.7 Data Table

5-column table. Products sorted by `stock asc`, limited to 20 items (lowest stock first).

| Column | Data | Format |
|--------|------|--------|
| Product | `pr.name` | `escapeHtml()` |
| Price | `pr.price` | `₹X.XX` |
| Stock | `pr.stock` | Badge: >5 → `badge-success` 🟢, >0 → `badge-warning` 🟡, =0 → `badge-danger` 🔴 |
| Active | `pr.isActive` | `true` → `badge-success` "Active", `false` → `badge-gray` "Inactive" |
| Updated | `pr.updatedAt` | `toLocaleDateString()` or `—`, small gray |

### 13.8 Business Rules

- **Stock thresholds are hardcoded:**
  - In Stock: stock > 5
  - Low Stock: 1 ≤ stock ≤ 5
  - Out of Stock: stock = 0
- **20-item limit:** Only the 20 lowest-stock products are displayed (sorted ascending by stock)
- **Read-only:** No stock adjustment UI in this version

### 13.9 Database

- **Model:** `prisma.product`
- **5 parallel queries:** `count(shopId)`, `count(shopId + stock > 5)`, `count(shopId + 0 < stock ≤ 5)`, `count(shopId + stock = 0)`, `findMany(shopId, orderBy stock asc, take 20)`
- **Select:** `id, name, price, stock, isActive, updatedAt`

### 13.10 State Handling

| State | Behavior |
|-------|----------|
| Loading | Spinner |
| No products | All KPI cards show 0, table shows empty body |

---

## Phase 3 Summary Table

| # | Section | Function | Storage | Backend Routes | Inline onclick? |
|---|---------|----------|---------|----------------|:---:|
| 11 | Catalog | `renderSmCatalog` | `prisma.product` | GET /:id/catalog | ✅ CSP (search, pagination) |
| 12 | Approval | `renderSmApproval` | `prisma.product` + `prisma.productTemplate` | GET /:id/products/pending, PUT /:id/products/:pid/approve | ✅ CSP (approve, reject) |
| 13 | Inventory | `renderSmInventory` | `prisma.product` | GET /:id/inventory | none (no action buttons) |

**Key Finding:** Approval operates on `ProductTemplate` (shared template), not on individual Products. Approving one product's template approves ALL products linked to that template.

---

# Phase 4 — Order & Finance

---

## Section 14: Orders

### 14.1 Purpose

View a shop's order history with status filtering, pagination, and order detail display (customer, items, total, status, date).

### 14.2 Function Name

```javascript
renderSmOrders(shopId, container)
```

### 14.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 14.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/orders`

**API Client:**
```javascript
smOrders: (id, p=1, params={}) => {
  var ps = params.pageSize || 20;
  var qs = 'page=' + p + '&limit=' + ps;
  if (params.status) qs += '&status=' + encodeURIComponent(params.status);
  if (params.dateFrom) qs += '&dateFrom=' + encodeURIComponent(params.dateFrom);
  if (params.dateTo) qs += '&dateTo=' + encodeURIComponent(params.dateTo);
  return request('GET', '/api/admin/shop-mgmt/' + id + '/orders?' + qs);
},
```

**Accepted query parameters:** `page` (default 1), `limit` (default 20, max 100), `status` (PENDING/ACCEPTED/PREPARING/DELIVERED/CANCELLED), `dateFrom`, `dateTo`

**Response:**
```json
{
  "data": [{
    "id": Number, "orderNumber": String,
    "status": String, "totalPrice": Number, "createdAt": Date,
    "user": { "name": String },
    "items": [{ "productName": String, "quantity": Number }]
  }],
  "total": Number, "page": Number, "totalPages": Number
}
```

### 14.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ [All Status ▼] [Filter]                                      │
│                                                              │
│ ┌───────┬──────────┬─────────────┬───────┬────────┬─────────┐│
│ │ Order │ Customer │ Items       │ Total │ Status │ Date    ││
│ ├───────┼──────────┼─────────────┼───────┼────────┼─────────┤│
│ │ #1001 │ John Doe │Chicken x2   │₹499   │🟢 Del. │15-Jul   ││
│ │ #1002 │ Jane Roe │Mutton x1    │₹800   │🟡 Pndg │14-Jul   ││
│ └───────┴──────────┴─────────────┴───────┴────────┴─────────┘│
│                                                              │
│ Page 1 of 3                          [◀ Prev] [Next ▶]      │
└──────────────────────────────────────────────────────────────┘
```

### 14.6 Filter Controls

| Control | ID | Options |
|---------|----|---------|
| Status dropdown | `#smOrdStatus` | All Status, PENDING, ACCEPTED, PREPARING, DELIVERED, CANCELLED |
| Filter button | inline | Reads dropdown → `oStatus = value; p = 1; loadPage()` |

### 14.7 Data Table

6-column table:

| Column | Data | Format |
|--------|------|--------|
| Order | `o.orderNumber \|\| o.id` | Bold `#XXX` |
| Customer | `o.user?.name` | `escapeHtml()` |
| Items | `o.items[]` | `ProductName x Qty, ...` (comma-separated) |
| Total | `o.totalPrice` | `₹X,XXX` locale |
| Status | `o.status` | `badge-info` |
| Date | `o.createdAt` | `toLocaleDateString()`, small gray |

### 14.8 State Variables

| Variable | Scope | Default |
|----------|-------|---------|
| `window.p` | window | 1 |
| `window.oStatus` | window | `''` |
| `window.loadPage` | window | Function |

### 14.9 Event Handling

⚠️ **CSP:** Filter, Prev, Next buttons use inline `onclick`. Works via CSP delegation.

### 14.10 Database

- **Model:** `prisma.order`
- **Filter:** `where = { shopId, status?, createdAt? }`
- **Include:** `{ user: { name } }`, `{ items: { take: 2 } }` (productName, quantity)
- **Sort:** `createdAt desc`

---

## Section 15: Wallet

### 15.1 Purpose

View a shop's wallet balance, net transaction volume, and paginated transaction history with credit/debit indicators.

### 15.2 Function Name

```javascript
renderSmWallet(shopId, container)
```

### 15.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, FINANCE_ADMIN, SHOP_MANAGER

### 15.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/wallet`

**API Client:**
```javascript
smWallet: (id, p=1) => request('GET', '/api/admin/shop-mgmt/' + id + '/wallet?page=' + (p || 1) + '&pageSize=20')
```

**Note:** API sends `pageSize=20` but backend expects `limit=20`. Works by coincidence (backend defaults to 20 when `limit` is NaN from `parseInt('pageSize', 10)`).

**Response:**
```json
{
  "shop": { "id": Number, "name": String, "walletBalance": Number },
  "transactions": [{ "id": Number, "type": "CREDIT"|"DEBIT", "amount": Number, "referenceType": String, "referenceId": String, "createdAt": Date }],
  "total": Number, "page": Number, "totalPages": Number,
  "balanceLogs": [...],
  "netAmount": Number
}
```

### 15.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────┬─────────────┬──────────────┐                    │
│ │ Balance  │ Net Volume  │ Transactions │                    │
│ │ ₹50,000  │ ₹1,20,000   │    342       │                    │
│ └──────────┴─────────────┴──────────────┘                    │
│                                                              │
│ ┌──────┬────────┬──────────┬───────────┬──────────┐          │
│ │ Type │ Amount │ Ref Type │ Reference │ Date     │          │
│ ├──────┼────────┼──────────┼───────────┼──────────┤          │
│ │ 🟢CR │ ₹1,200 │ ORDER_P  │ 123       │ 15-Jul   │          │
│ │ 🔴DR │ ₹500   │ PAYOUT   │ STL-001   │ 14-Jul   │          │
│ └──────┴────────┴──────────┴───────────┴──────────┘          │
│                                                              │
│ Page 1 of 18                         [◀ Prev] [Next ▶]      │
└──────────────────────────────────────────────────────────────┘
```

### 15.6 KPI Cards

| Card | Data Source | Format |
|------|-------------|--------|
| Balance | `w.shop?.walletBalance` | `₹X,XXX` locale |
| Net Volume | `w.netAmount` | `₹X,XXX` locale |
| Transactions | `w.total` | Plain number |

### 15.7 Transactions Table

| Column | Data | Format |
|--------|------|--------|
| Type | `t.type` | CREDIT → `badge-success` 🟢, DEBIT → `badge-danger` 🔴 |
| Amount | `t.amount` | `₹X,XXX` locale |
| Ref Type | `t.referenceType` | `escapeHtml()` |
| Reference | `t.referenceId` | `String(t.referenceId)` escaped |
| Date | `t.createdAt` | `toLocaleDateString()`, small gray |

### 15.8 Pagination

Same Prev/Next pattern with `window.p` and `window.loadPage`.

### 15.9 Database

| Query | Model | Purpose |
|-------|-------|---------|
| `findUnique` | `prisma.shop` | Get `walletBalance` |
| `findMany` | `prisma.walletTransaction` | Paginated transactions |
| `count` | `prisma.walletTransaction` | Total count |
| `findMany` | `prisma.shopBalanceLog` | Last 20 balance logs |
| `aggregate` | `prisma.walletTransaction` | `_sum.amount` (netAmount) |

---

## Section 16: Settlements

### 16.1 Purpose

View and configure a shop's settlement policy (cycle, type, min payout, hold days) and view settlement batch history.

### 16.2 Function Name

```javascript
renderSmSettlements(shopId, container)
```

### 16.3 Required Permissions

MASTER_ADMIN, FINANCE_ADMIN

### 16.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/settlements` | `smSettlements(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/settlements/policy` | `smUpdateSettlementPolicy(id, data)` |

**GET response:**
```json
{
  "batches": [{ "batchId": String, "totalAmount": Number, "status": "COMPLETED"|"PENDING", "createdAt": Date }],
  "settlementPolicy": { "settlementCycle": "weekly", "settlementType": "auto", "minPayoutAmount": 100, "holdDays": 0, "updatedBy": Number, "updatedAt": Date } | null
}
```

**PUT body:** `{ "settlementCycle": "daily"|"weekly"|"biweekly"|"monthly", "settlementType": "auto"|"manual", "minPayoutAmount": Number, "holdDays": Number }`

### 16.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Settlement Policy                                         │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ Cycle: [Weekly ▼]  Type: [Auto ▼]  Min Payout: [100]    │ │
│ │ Hold Days: [0]                                           │ │
│ │ [Save]                                                    │ │
│ └──────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Settlement Batches (3)                                    │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ┌──────────┬────────┬───────────┬──────────┐             │ │
│ │ │ Batch ID │ Amount │ Status    │ Created  │             │ │
│ │ ├──────────┼────────┼───────────┼──────────┤             │ │
│ │ │ STL-001  │₹25,000 │ 🟢 COMPLTD │ 15-Jul   │             │ │
│ │ │ STL-002  │₹18,000 │ 🟡 PENDING │ 14-Jul   │             │ │
│ │ └──────────┴────────┴───────────┴──────────┘             │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 16.6 Settlement Policy Form

| Field | ID | Type | Default |
|-------|----|------|---------|
| Cycle | `#smSettCycle` | Select | daily/weekly(default)/biweekly/monthly |
| Type | `#smSettType` | Select | auto(default)/manual |
| Min Payout | `#smSettMin` | Number input | `policy.minPayoutAmount \|\| 100` |
| Hold Days | `#smSettHold` | Number input | `policy.holdDays \|\| 0` |

Save button reads all 4 fields → `Api.smUpdateSettlementPolicy()` → `alert('Settlement policy updated!')`.

### 16.7 Settlement Batches Table

Conditionally rendered. Shows "No settlement batches yet" when empty.

| Column | Data | Format |
|--------|------|--------|
| Batch ID | `b.batchId \|\| b.id` | `escapeHtml()` |
| Amount | `b.totalAmount \|\| b.amount` | `₹X,XXX` locale |
| Status | `b.status` | COMPLETED → `badge-success`, PENDING → `badge-warning`, else → `badge-info` |
| Created | `b.createdAt` | `toLocaleDateString()` |

### 16.8 Database

| Operation | Storage | Details |
|-----------|---------|---------|
| Read batches | `prisma.merchantSettlementBatch` | Last 20, ordered by `createdAt desc` |
| Read policy | `_kv` | Key: `shop_settlement_{id}_policy` |
| Save policy | `_kv` | `upsert` with key `shop_settlement_{id}_policy`, value is JSON with all policy fields + `updatedBy` + `updatedAt` |

---

## Section 17: Finance

### 17.1 Purpose

Financial summary for a shop — revenue, payout, orders, and commission rate KPIs with period breakdowns.

### 17.2 Function Name

```javascript
renderSmFinance(shopId, container)
```

### 17.3 Required Permissions

MASTER_ADMIN, FINANCE_ADMIN

### 17.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/finance`

**API Client:**
```javascript
smFinance: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/finance')
```

**Response (current backend):**
```json
{
  "totalRevenue": Number,
  "totalCommission": Number,
  "totalDelivery": Number,
  "totalOrders": Number,
  "walletBalance": Number
}
```

**Frontend expects additional fields** (`totalPayout`, `commissionRate`, `periods`) — these are not yet returned by the backend. The frontend will show `0`, `0%`, and "No finance data" respectively.

### 17.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 💰 Financial Reports                                         │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────┬──────────────┬─────────┬─────────────┐     │
│ │ Total        │ Total        │ Orders  │ Commission  │     │
│ │ Revenue      │ Payout       │         │ Rate        │     │
│ │ ₹12,34,567   │ ₹10,00,000   │   342   │    15%      │     │
│ └──────────────┴──────────────┴─────────┴─────────────┘     │
│                                                              │
│ ┌──────────┬──────────┬───────────┬────────┬────────┐       │
│ │ Period   │ Revenue  │ Comm.     │ Payout │ Orders │       │
│ ├──────────┼──────────┼───────────┼────────┼────────┤       │
│ │ Jul 2026 │₹4,50,000 │ ₹67,500   │₹3,80K  │ 120    │       │
│ │ Jun 2026 │₹3,80,000 │ ₹57,000   │₹3,20K  │ 98     │       │
│ └──────────┴──────────┴───────────┴────────┴────────┘       │
└──────────────────────────────────────────────────────────────┘
```

### 17.6 KPI Stat Cards

| Stat | Data Source | Format |
|------|-------------|--------|
| Total Revenue | `d.totalRevenue` | `₹X,XXX` |
| Total Payout | `d.totalPayout` (not in backend — shows 0) | `₹X,XXX` |
| Orders | `d.totalOrders` | Plain number |
| Commission | `d.commissionRate` (not in backend — shows 0%) | `X%` |

### 17.7 Period Data Table

| Column | Data |
|--------|------|
| Period | `p.label` |
| Revenue | `p.revenue` |
| Commission | `p.commission` |
| Payout | `p.payout` |
| Orders | `p.orders` |

Empty state: "No finance data"

### 17.8 Database

| Query | Model | Purpose |
|-------|-------|---------|
| `aggregate` | `prisma.order` | `_sum.totalPrice`, `_sum.commission`, `_sum.deliveryFee`, `_count.id` |
| `findUnique` | `prisma.shop` | `walletBalance` |

### 17.9 ⚠️ Known Gap

The frontend expects `totalPayout`, `commissionRate`, and `periods[]` but the backend only returns `totalRevenue`, `totalCommission`, `totalDelivery`, `totalOrders`, `walletBalance`. The KPI cards for Payout and Commission Rate will display `0`/`0%`, and the period table will show "No finance data". This is a backend enhancement opportunity.

---

## Phase 4 Summary Table

| # | Section | Function | Storage | Backend Routes | Inline onclick? |
|---|---------|----------|---------|----------------|:---:|
| 14 | Orders | `renderSmOrders` | `prisma.order` | GET /:id/orders | ✅ (filter, pagination) |
| 15 | Wallet | `renderSmWallet` | `prisma.walletTransaction` + `prisma.shop` | GET /:id/wallet | ✅ (pagination) |
| 16 | Settlements | `renderSmSettlements` | `prisma.merchantSettlementBatch` + `_kv` | GET /:id/settlements, PUT /:id/settlements/policy | ✅ (save button) |
| 17 | Finance | `renderSmFinance` | `prisma.order.aggregate` | GET /:id/finance | none |

**Known Issues:**
- **Wallet API mismatch:** Frontend sends `pageSize=20` but backend expects `limit=20` — works by coincidence (NaN defaults to 20)
- **Finance gap:** Backend missing `totalPayout`, `commissionRate`, `periods` fields that frontend displays

---

# Phase 5 — Marketing & Performance

---

## Section 18: Promotions

### 18.1 Purpose

Create, list, and delete promo codes for a shop. Supports percentage or fixed discounts with min order and max discount limits.

### 18.2 Function Name

```javascript
renderSmPromotions(shopId, container)
```

### 18.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN, SHOP_MANAGER

### 18.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/promotions` | `smPromotions(id)` |
| POST | `/api/admin/shop-mgmt/{id}/promotions` | `smCreatePromotion(id, data)` |
| DELETE | `/api/admin/shop-mgmt/{id}/promotions/{promoId}` | `smDeletePromotion(id, pid)` |

**POST body:** `{ code, discountType, discountValue, minOrderValue, maxDiscount?, usageLimit?, validFrom?, validTo? }`

**GET response:** Array of `PromoCode` objects.

### 18.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Create Promotion                                          │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ [Code____] [Type: % Off ▼] [Value: ___] [Min: ___]      │ │
│ │ [Max Dsc: ___]  [➕ Create]                               │ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                              │
│ ┌───────┬──────┬───────┬──────────┬──────┬────────┬─────────┐│
│ │ Code  │ Type │ Value │ Min Ord  │Usage │ Valid  │ Actions ││
│ ├───────┼──────┼───────┼──────────┼──────┼────────┼─────────┤│
│ │ SAVE20│ %    │ 20%   │ ₹500     │ ∞    │— → ∞   │ 🗑      ││
│ └───────┴──────┴───────┴──────────┴──────┴────────┴─────────┘│
└──────────────────────────────────────────────────────────────┘
```

### 18.6 Create Promotion Form

| Field | ID | Type | Validation |
|-------|----|------|------------|
| Code | `#proCode` | Text input | Required |
| Type | `#proType` | Select | PERCENTAGE / FIXED |
| Value | `#proVal` | Number (step 0.01) | Required, parseFloat |
| Min Order | `#proMin` | Number (step 10) | parseFloat |
| Max Discount | `#proMax` | Number (step 10) | parseFloat |

Create button reads all 5 fields → `Api.smCreatePromotion()` → re-renders list.

### 18.7 Data Table

| Column | Data | Format |
|--------|------|--------|
| Code | `p.code` | **Bold** |
| Type | `p.discountType` | Plain |
| Value | `p.discountValue` | `X%` if PERCENTAGE, else plain number |
| Min Order | `p.minOrderValue` | `₹X` |
| Usage Limit | `p.usageLimit` | Number or `∞` |
| Valid | `p.validFrom` → `p.validTo` | `toLocaleDateString()` or `—` / `∞` |
| Actions | Delete button | Red `✕`, calls confirm → `Api.smDeletePromotion()` → re-render |

Empty state: "No promotions"

### 18.8 Event Handling

⚠️ **CSP:** Create button and Delete buttons use inline `onclick`. Works via CSP delegation. Create button inlines `shopId` as a literal number.

### 18.9 Database

- **Model:** `prisma.promoCode`
- **Create:** All fields optional except `shopId`, `code`, `discountType`, `discountValue`
- **List:** `findMany` with `shopId` filter, `createdAt desc` sort, limit 50
- **Delete:** `delete` by promo ID

---

## Section 19: Reviews

### 19.1 Purpose

View customer reviews for a shop's products with star rating filter, pagination, and average rating KPI.

### 19.2 Function Name

```javascript
renderSmReviews(shopId, container)
```

### 19.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN, SHOP_MANAGER

### 19.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/reviews`

**API Client:**
```javascript
smReviews: (id, p=1, params={}) => {
  var qs = 'page=' + p + '&limit=20';
  if (params.rating) qs += '&rating=' + params.rating;
  return request('GET', '/api/admin/shop-mgmt/' + id + '/reviews?' + qs);
},
```

**Response:**
```json
{
  "data": [{ "user": { "name": String }, "product": { "name": String }, "rating": Number, "comment": String, "createdAt": Date }],
  "total": Number, "page": Number, "totalPages": Number,
  "avgRating": Number, "totalReviews": Number
}
```

### 19.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ Avg Rating: 4.2    Total: 128                                │
│ [All Ratings ▼] [Filter]                                     │
│ ┌────────┬─────────┬────────┬─────────┬──────────┐          │
│ │ User   │ Product │ Rating │ Comment │ Date     │          │
│ ├────────┼─────────┼────────┼─────────┼──────────┤          │
│ │ John   │ Chicken │ ★★★★☆ │ Great!  │ 15-Jul   │          │
│ └────────┴─────────┴────────┴─────────┴──────────┘          │
│ Page 1 of 7                    [◀ Prev] [Next ▶]            │
└──────────────────────────────────────────────────────────────┘
```

### 19.6 Filter Controls

| Control | ID | Options |
|---------|----|---------|
| Rating dropdown | `#revRating` | All Ratings, 5, 4, 3, 2, 1 Star |
| Filter button | inline | `rRating = dropdown value; p = 1; loadPage()` |

### 19.7 State Variables

| Variable | Scope | Default |
|----------|-------|---------|
| `window.p` | window | 1 |
| `window.rRating` | window | `''` |
| `window.loadPage` | window | Function (defined as inner function) |

### 19.8 Data Table

| Column | Data | Format |
|--------|------|--------|
| User | `r.user?.name` | `escapeHtml()` |
| Product | `r.product?.name` | `escapeHtml()` |
| Rating | `r.rating` | `★` repeat + `☆` to fill 5 |
| Comment | `r.comment \|\| r.text` | `substring(0, 80)`, escaped, small font |
| Date | `r.createdAt` | `toLocaleDateString()`, small gray |

### 19.9 Database

| Query | Model | Purpose |
|-------|-------|---------|
| `findMany` | `prisma.review` | Paginated with `include: { user, product }` |
| `count` | `prisma.review` | Total for pagination |
| `aggregate` | `prisma.review` | `_avg.rating` and `_count.id` |

---

## Section 20: Performance

### 20.1 Purpose

Performance analytics dashboard showing 9 KPI stat cards and a daily orders table for the last 30 days.

### 20.2 Function Name

```javascript
renderSmPerformance(shopId, container)
```

### 20.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN

### 20.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/performance?days=30`

**API Client:**
```javascript
smPerformance: (id, days) => request('GET', '/api/admin/shop-mgmt/' + id + '/performance?days=' + (days || 30)),
```

**Response:**
```json
{
  "totalOrders": Number,
  "ordersInPeriod": Number,
  "revenue": Number,
  "commission": Number,
  "deliveryFees": Number,
  "avgOrderValue": Number,
  "dailyOrders": [{ "createdAt": Date, "_count": { "id": Number }, "_sum": { "totalPrice": Number } }],
  "totalProducts": Number,
  "totalStock": Number,
  "promoUsage": Number,
  "cancelledOrders": Number,
  "avgRating": Number,
  "reviewCount": Number
}
```

### 20.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌────────┬─────────┬──────────┬──────────┬────────┐         │
│ │ Orders │ 30d Ord │ Rev(30d) │ Comm(30d)│ Avg Ord│         │
│ │   500  │   120   │ ₹12,345  │  ₹1,852  │ ₹102.87│         │
│ ├────────┼─────────┼──────────┼──────────┼────────┤         │
│ │Products│ Cancell │ Avg Rat  │ PromoUse │        │         │
│ │   45   │    5    │   4.2    │    18    │        │         │
│ └────────┴─────────┴──────────┴──────────┴────────┘         │
│                                                              │
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Daily Orders (Last 30 Days) (scrollable)                  │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ 15-Jul-2026                        120 orders | ₹4,500   │ │
│ │ 14-Jul-2026                         98 orders | ₹3,800   │ │
│ └──────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 20.6 KPI Stat Cards

9 cards in a CSS grid (`grid-template-columns: repeat(auto-fill, minmax(130px, 1fr))`):

| Label | Data Source | Format |
|-------|-------------|--------|
| Total Orders | `p.totalOrders` | Plain number |
| Orders (30d) | `p.ordersInPeriod` | Plain number |
| Revenue (30d) | `p.revenue` | `₹X,XXX` locale |
| Commission | `p.commission` | `₹X,XXX` locale |
| Avg Order | `p.avgOrderValue` | `₹X.XX` with `.toFixed(2)` |
| Products | `p.totalProducts` | Plain number |
| Cancelled | `p.cancelledOrders` | Plain number |
| Avg Rating | `p.avgRating` | `X.X` with `.toFixed(1)` or `—` |
| Promo Usage | `p.promoUsage` | Plain number |

### 20.7 Daily Orders Table

Rendered inside a scrollable container (max-height 200px), each row:

| Column | Format |
|--------|--------|
| Date | `toLocaleDateString()` |
| Data | `X orders | ₹X,XXX` (bold for order count + revenue) |

Empty state: "No data"

### 20.8 Database

7 parallel queries via `Promise.all`:

| Variable | Query | Model |
|----------|-------|-------|
| `ordersTotal` | `count` | `prisma.order` |
| `ordersInPeriod` | `count` (gte: `days` ago) | `prisma.order` |
| `revenueAgg` | `aggregate` (_sum.price/commission/deliveryFee, _count) | `prisma.order` |
| `dailyOrders` | `groupBy` (by createdAt, _count, _sum.totalPrice) | `prisma.order` |
| `productStats` | `aggregate` (_count, _sum.stock) | `prisma.product` |
| `promoUsage` | `count` (promo.shopId, gte period) | `prisma.promoCodeUsage` |
| `cancellationStats` | `count` (status=CANCELLED, gte period) | `prisma.order` |
| `avgRating` | `aggregate` (_avg.rating) | `prisma.review` |
| `reviewCount` | `count` | `prisma.review` |

---

## Section 21: Violations

### 21.1 Purpose

Report, list, and resolve shop violations (e.g., PRICE_MISMATCH, quality issues) with severity levels and optional penalties.

### 21.2 Function Name

```javascript
renderSmViolations(shopId, container)
```

### 21.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN, COMPLIANCE_ADMIN

### 21.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/violations` | `smViolations(id)` |
| POST | `/api/admin/shop-mgmt/{id}/violations` | `smCreateViolation(id, data)` |
| PUT | `/api/admin/shop-mgmt/{id}/violations/{violationKey}` | `smUpdateViolation(id, vkey, data)` |

**POST body:** `{ type (required), description (required), severity (default MEDIUM), penalty, notes }`

**GET response:** Array of violation objects parsed from `_kv` store.

```json
[{ "id": "shop_violation_1_1712345678901", "shopId": 1, "type": "PRICE_MISMATCH", "description": "...", "severity": "HIGH", "penalty": 5000, "status": "PENDING", "createdAt": "..." }]
```

### 21.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────────────────────────────────────────┐ │
│ │ Report Violation                                          │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ [Type: ________] [Description: ________]                 │ │
│ │ [Severity: Low ▼] [Penalty: ₹ ____]  [➕ Report]         │ │
│ └──────────────────────────────────────────────────────────┘ │
│                                                              │
│ ┌────────┬──────────┬──────────────┬────────┬───────┬───────┐│
│ │ Type   │ Severity │ Description  │Penalty │Status │Actions││
│ ├────────┼──────────┼──────────────┼────────┼───────┼───────┤│
│ │PRICE_MT│ 🔴 HIGH  │Price mismatch│ ₹5,000 │ACTIVE │ Resolve│
│ │LATE_ORD│ 🟡 MEDIUM│Late delivery  │ ₹2,000 │PENDING│ Resolve│
│ └────────┴──────────┴──────────────┴────────┴───────┴───────┘│
└──────────────────────────────────────────────────────────────┘
```

### 21.6 Report Violation Form

| Field | ID | Type | Validation |
|-------|----|------|------------|
| Type | `#violType` | Text input | Required |
| Description | `#violDesc` | Text input | Required |
| Severity | `#violSev` | Select | LOW(default)/MEDIUM/HIGH |
| Penalty | `#violPenalty` | Number (step 10) | parseFloat |

Report button reads all 4 → `Api.smCreateViolation()` → re-render.

### 21.7 Data Table

| Column | Data | Format |
|--------|------|--------|
| Type | `viol.type` | `escapeHtml()` |
| Severity | `viol.severity` | Badge: HIGH → `badge-danger`, MEDIUM → `badge-warning`, LOW → `badge-gray` |
| Description | `viol.description` | `substring(0, 60)`, escaped |
| Penalty | `viol.penalty` | `₹X` |
| Status | `viol.status` | Badge: RESOLVED → `badge-success`, ACTIVE → `badge-danger`, else → `badge-warning`, defaults to `PENDING` |
| Created | `viol.createdAt` | `toLocaleDateString()`, small gray |
| Actions | Resolve button | Green button, shown only if `status !== 'RESOLVED'`, calls `Api.smUpdateViolation()` with `{ status: 'RESOLVED', resolution: 'Admin resolved' }` → re-render |

Empty state: "No violations"

### 21.8 Database

| Operation | Storage | Details |
|-----------|---------|---------|
| List violations | `_kv` | `findMany` where `key startsWith 'shop_violation_{id}_'`, ordered by `updatedAt desc` |
| Create violation | `_kv` | Key: `shop_violation_{id}_{Date.now()}`, value is JSON with all fields + `status: 'PENDING'`, `createdBy: req.user.id` |
| Create audit log | `prisma.shopActivityLog` | `action: 'VIOLATION_' + type` |
| Update violation | `_kv` | `findUnique` to get existing, parse JSON, merge status/resolution, `update` |

### 21.9 State Persistence

Violation data stored entirely in `_kv` key-value store — NOT in a dedicated Prisma model. The `id` is the full key string (e.g., `shop_violation_1_1712345678901`).

---

## Phase 5 Summary Table

| # | Section | Function | Storage | Backend Routes | Inline onclick? |
|---|---------|----------|---------|----------------|:---:|
| 18 | Promotions | `renderSmPromotions` | `prisma.promoCode` | GET/POST /:id/promotions, DELETE /:id/promotions/:promoId | ✅ (create, delete) |
| 19 | Reviews | `renderSmReviews` | `prisma.review` | GET /:id/reviews | ✅ (filter, pagination) |
| 20 | Performance | `renderSmPerformance` | `prisma.order` + `prisma.product` + `prisma.review` + `prisma.promoCodeUsage` | GET /:id/performance | none (no action buttons) |
| 21 | Violations | `renderSmViolations` | `_kv` + `prisma.shopActivityLog` | GET/POST /:id/violations, PUT /:id/violations/:violationKey | ✅ (report, resolve) |

**Known Issues:**
- **Violations not persisted in Prisma model** — stored in `_kv` as serialized JSON. Audit log entry is written to `ShopActivityLog` but violation data is not queryable via Prisma.
- **Promotions Create button inlines shopId** — `shopId` is embedded as a literal JavaScript number in the `onclick` string, not read from a data attribute.

---

# Phase 6 — Organization Management

---

## Section 22: Staff

### 22.1 Purpose

List staff members (SHOP_OWNER users) linked to the shop — their names, roles, contact info, and active status.

### 22.2 Function Name

```javascript
renderSmStaff(shopId, container)
```

### 22.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN

### 22.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/staff`

**API Client:**
```javascript
smStaff: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/staff'),
```

**Response:**
```json
{
  "data": [{ "id": Number, "name": String, "email": String, "phone": String, "isActive": Boolean, "createdAt": Date }]
}
```

### 22.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 👥 Staff (3)                                                 │
├──────────────────────────────────────────────────────────────┤
│ ┌─────────┬──────────┬───────────────┬──────────┬──────────┐ │
│ │ Name    │ Role     │ Email         │ Phone    │ Status   │ │
│ ├─────────┼──────────┼───────────────┼──────────┼──────────┤ │
│ │ Rajesh  │—         │ raj@shop.com │ 98XXXXX  │ 🟢 Active │ │
│ └─────────┴──────────┴───────────────┴──────────┴──────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 22.6 Data Table

5-column table, single page (no pagination):

| Column | Data | Format |
|--------|------|--------|
| Name | `s.name` | Plain (fallback `—`) |
| Role | `s.role` | ⚠️ NOT selected in Prisma query — always shows `—` |
| Email | `s.email` | Plain (fallback `—`) |
| Phone | `s.phone` | Plain (fallback `—`) |
| Status | `s.isActive` | Active → `badge-success`, Inactive → `badge-gray` |

### 22.7 Database

| Query | Model | Filter |
|-------|-------|--------|
| `findMany` | `prisma.user` | `roleName: 'SHOP_OWNER'`, `shops: { some: { id } }` |
| Select | — | `id`, `name`, `email`, `phone`, `isActive`, `createdAt` |

### 22.8 ⚠️ Known Issues

- **Role renders as `—`** — `s.role` is referenced in the template but the Prisma query doesn't select a `role` field. The `role` column always shows `—`.

---

## Section 23: Roles

### 23.1 Purpose

Display a read-only table of all system roles with descriptions, hierarchy levels, and user counts. **Ignores the shop context** — fetches global roles.

### 23.2 Function Name

```javascript
renderSmRoles(shopId, container)
```

### 23.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN

### 23.4 API Integration

**Endpoint:** `GET /api/admin/users/roles` (via `Api.usRoles()` — global endpoint, not shop-specific)

**API Client (from `Api` object):**
```javascript
usRoles: () => request('GET', '/api/admin/users/roles'),
```

**Alternative endpoint (exists but unused):** `GET /api/admin/shop-mgmt/{id}/roles` (same query without user counts)

**Response:**
```json
{
  "data": [{ "name": String, "description": String, "hierarchyLevel": Number, "_count": { "users": Number } }]
}
```

### 23.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🔑 Roles & Permissions                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌─────────────┬──────────────────────┬───────┬───────┐       │
│ │ Role        │ Description          │ Level │ Users │       │
│ ├─────────────┼──────────────────────┼───────┼───────┤       │
│ │ MASTER_ADMIN│ Full system access   │ 100   │     2 │       │
│ │ SHOP_OWNER  │ Manage own shop      │  30   │    20 │       │
│ └─────────────┴──────────────────────┴───────┴───────┘       │
└──────────────────────────────────────────────────────────────┘
```

### 23.6 Data Table

4-column table, read-only:

| Column | Data | Format |
|--------|------|--------|
| Role | `r.name` | Plain (fallback `—`) |
| Description | `r.description` | Plain (fallback `—`) |
| Level | `r.hierarchyLevel` | Number (fallback 0) |
| Users | `r._count?.users \|\| r.userCount` | Number (fallback 0) |

### 23.7 Database

| Query | Model |
|-------|-------|
| `findMany` | `prisma.role` |
| Select | `name`, `description`, `hierarchyLevel`, `_count.users` |

### 23.8 ⚠️ Known Issues

- **Ignores shop context** — calls `Api.usRoles()` (global) instead of `Api.smRoles()` (shop-specific). If the unused `/shop-mgmt/:id/roles` route should be used instead, the frontend would need to switch to `Api.smRoles()` (which doesn't exist — api.js has no `smRoles`).

---

## Section 24: Drivers

### 24.1 Purpose

List delivery partners (drivers) who have delivered orders for this shop.

### 24.2 Function Name

```javascript
renderSmDrivers(shopId, container)
```

### 24.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN

### 24.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/drivers`

**API Client:**
```javascript
smDrivers: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/drivers'),
```

**Response:**
```json
{
  "data": [{ "id": Number, "name": String, "email": String, "phone": String, "isActive": Boolean }]
}
```

### 24.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🚚 Delivery Partners (8)                                     │
├──────────────────────────────────────────────────────────────┤
│ ┌─────────┬───────────┬──────────┬────────┬─────────────┐   │
│ │ Name    │ Vehicle   │ Status   │ Rating │ Deliveries  │   │
│ ├─────────┼───────────┼──────────┼────────┼─────────────┤   │
│ │ Vikram  │ Bike      │ 🟢 AVAIL │  4.8   │   156       │   │
│ │ Suresh  │ Scooter   │ 🟡 ON_DE…│  4.5   │    89       │   │
│ └─────────┴───────────┴──────────┴────────┴─────────────┘   │
└──────────────────────────────────────────────────────────────┘
```

### 24.6 Data Table

5-column table, single page, no pagination:

| Column | Data | Format |
|--------|------|--------|
| Name | `dr.name` | Plain (fallback `—`) |
| Vehicle | `dr.vehicleType` | Plain (fallback `—`) |
| Status | `dr.driverState` | AVAILABLE → `badge-success`, ON_DELIVERY → `badge-warning`, else → `badge-gray` |
| Rating | `dr.rating` | Plain (fallback `—`) |
| Deliveries | `dr.deliveries` | Number (fallback 0) |

### 24.7 Database

2-step query:

| Step | Query | Model | Purpose |
|------|-------|-------|---------|
| 1 | `findMany` | `prisma.order` | Get distinct `deliveryPersonId` values where `shopId = id` and `deliveryPersonId not null` |
| 2 | `findMany` | `prisma.user` | Fetch user records for those driver IDs |

Select: `id`, `name`, `email`, `phone`, `isActive`

### 24.8 ⚠️ **CRASH BUG**

**Line:** `admin.shop-mgmt.routes.js:835`
```javascript
driverIds.map(Number)
```

**Problem:** `deliveryPersonId` is stored as a **cuid** (string like `"clx..."`) in the `Order` model, not as an integer. `Number("clx...")` returns `NaN`. The `where: { id: { in: [NaN] } }` query will return empty results or crash.

**Fix:** Either:
- Parse as string: `driverIds.filter(Boolean)` without `map(Number)`, and use `id: { in: driverIds }` (requires schema change if `User.id` is Int)
- Or fetch `DeliveryProfile` records instead of `User` records, keyed by the cuid `deliveryPersonId`

**Current behavior:** Returns empty array silently — no drivers shown.

Additionally, the frontend renders `dr.vehicleType`, `dr.driverState`, `dr.rating`, `dr.deliveries` — but the backend only selects `id`, `name`, `email`, `phone`, `isActive`. **Vehicle, Status, Rating, and Deliveries columns will always show fallback values.**

---

## Section 25: Customers

### 25.1 Purpose

Display customer insights for the shop — total customers, new (30d), repeat count, and a customer list with order history and spend.

### 25.2 Function Name

```javascript
renderSmCustomers(shopId, container)
```

### 25.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN

### 25.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/customers`

**API Client:**
```javascript
smCustomers: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/customers'),
```

**Response:**
```json
{
  "data": [{ "name": String, "email": String, "orderCount": Number }],
  "total": Number
}
```

### 25.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 👤 Customer Insights                                         │
├──────────────────────────────────────────────────────────────┤
│ ┌───────────────┬──────────────┬──────────────┐              │
│ │ Total Cust.   │ New (30d)    │ Repeat       │              │
│ │     342       │     45       │    120       │              │
│ └───────────────┴──────────────┴──────────────┘              │
│                                                              │
│ ┌─────────┬───────────────┬────────┬────────┬──────────────┐ │
│ │ Name    │ Email         │ Orders │ Spent  │ Last Order   │ │
│ ├─────────┼───────────────┼────────┼────────┼──────────────┤ │
│ │ Ananya  │ a@b.com       │   12   │ ₹3,400 │ 10-Jul-2026  │ │
│ └─────────┴───────────────┴────────┴────────┴──────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

### 25.6 KPI Stat Cards

3 cards in CSS grid:

| Label | Data Source | Format |
|-------|-------------|--------|
| Total Customers | `d.total` | Plain number |
| New (30d) | `d.newThisMonth` | ⚠️ Not in backend — shows 0 |
| Repeat | `d.repeat` | ⚠️ Not in backend — shows 0 |

### 25.7 Data Table

5-column table:

| Column | Data | Format |
|--------|------|--------|
| Name | `c.name` | Plain (fallback `—`) |
| Email | `c.email` | Plain (fallback `—`) |
| Orders | `c.orderCount` | Number (fallback 0) |
| Spent | `c.totalSpent` | `₹X` — ⚠️ Not in backend, always 0 |
| Last Order | `c.lastOrderAt` | `toLocaleDateString()` — ⚠️ Not in backend, always `—` |

### 25.8 Database

| Query | Model | Filter |
|-------|-------|--------|
| `findMany` | `prisma.user` | `orders: { some: { shopId } }` |
| Select | — | `id`, `name`, `email`, `_count.orders` (where shopId) |

### 25.9 ⚠️ Known Issues

- **Backend only returns 3 fields** (`name`, `email`, `orderCount`) — frontend renders 5 columns + 3 KPI cards. `totalSpent`, `lastOrderAt`, `newThisMonth`, and `repeat` are never populated.

---

## Phase 6 Summary Table

| # | Section | Function | Storage | Backend Routes | Inline onclick? |
|---|---------|----------|---------|----------------|:---:|
| 22 | Staff | `renderSmStaff` | `prisma.user` | GET /:id/staff | none (read-only) |
| 23 | Roles | `renderSmRoles` | `prisma.role` | GET /:id/roles (unused), calls Api.usRoles() | none (read-only) |
| 24 | Drivers | `renderSmDrivers` | `prisma.order` + `prisma.user` | GET /:id/drivers | none (read-only) |
| 25 | Customers | `renderSmCustomers` | `prisma.user` + `prisma.order` | GET /:id/customers | none (read-only) |

**Critical Bugs:**
- **🐛 Drivers crash** — `driverIds.map(Number)` fails on cuid strings (`Number('clx...')` = NaN). Returns empty array silently.
- **🐛 Drivers display** — Frontend renders `vehicleType`, `driverState`, `rating`, `deliveries` but backend only selects `name`, `email`, `phone`, `isActive`. All drive-specific columns show `—` or `0`.
- **🐛 Customers gap** — Backend returns only `name`, `email`, `orderCount`. Frontend expects `totalSpent`, `lastOrderAt`, `newThisMonth`, `repeat` for KPI cards and table columns.
- **🐛 Staff role column** — `s.role` rendered but not selected in Prisma query. Always shows `—`.
- **🔶 Roles ignores shop context** — Calls global `Api.usRoles()` instead of a shop-specific endpoint.

---

# Phase 7 — Governance

---

## Section 26: Documents

### 26.1 Purpose

List uploaded documents for a shop (licenses, certificates, agreements) with verify/revoke toggle.

### 26.2 Function Name

```javascript
renderSmDocuments(shopId, container)
```

### 26.3 Required Permissions

MASTER_ADMIN, COMPLIANCE_ADMIN

### 26.4 API Integration

**Endpoints:**

| Method | URL | API Client |
|--------|-----|------------|
| GET | `/api/admin/shop-mgmt/{id}/documents` | `smDocuments(id)` |
| PUT | `/api/admin/shop-mgmt/{id}/documents/{docId}/verify` | `smVerifyDoc(id, docId)` |

**PUT body:** `{ isVerified: Boolean }` (frontend toggles; backend sets to the opposite of current)

**GET response:**
```json
{
  "data": [{ "id": Number, "type": String, "url": String, "name": String, "isVerified": Boolean, "createdAt": Date }]
}
```

### 26.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📄 Documents (3)                                              │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────┬──────────┬─────────────┬──────────────────┐     │
│ │ Type     │ Status   │ Uploaded    │ Actions          │     │
│ ├──────────┼──────────┼─────────────┼──────────────────┤     │
│ │ License  │ 🟢 Verif │ 10-Jul-2026 │ [Revoke]         │     │
│ │ FSSAI    │ 🟡 Pend  │ 05-Jul-2026 │ [Verify]         │     │
│ └──────────┴──────────┴─────────────┴──────────────────┘     │
└──────────────────────────────────────────────────────────────┘
```

### 26.6 Data Table

| Column | Data | Format |
|--------|------|--------|
| Type | `doc.type` | Plain (fallback `—`) |
| Status | `doc.isVerified` | Verified → `badge-success`, else → `badge-warning` |
| Uploaded | `doc.createdAt` | `toLocaleDateString()` (fallback `—`) |
| Actions | Verify/Revoke button | Toggles `isVerified` → re-renders into `#smContent` |

### 26.7 Event Handling

⚠️ **CSP:** Verify/Revoke button uses inline `onclick`. Calls `Api.smVerifyDoc().then(function(){renderSmDocuments(id, document.getElementById('smContent'))})`. ShopId embedded as literal number; docId as escaped string.

### 26.8 Database

- **Model:** `prisma.shopDocument`
- **List:** `findMany` where shopId, orderBy createdAt desc
- **Verify:** `update` where id, set `isVerified` to boolean

---

## Section 27: Support

### 27.1 Purpose

Display support tickets for the shop — read-only list with status and priority badges.

### 27.2 Function Name

```javascript
renderSmSupport(shopId, container)
```

### 27.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN

### 27.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/support`

**API Client:**
```javascript
smSupport: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/support'),
```

**Response:**
```json
{
  "data": [{ "id": Number, "subject": String, "status": String, "priority": String, "createdAt": Date }]
}
```

### 27.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📨 Support Tickets (5)                                        │
├──────────────────────────────────────────────────────────────┤
│ ┌──────┬─────────────┬──────────┬──────────┬──────────┐     │
│ │ #    │ Subject     │ Status   │ Priority │ Created  │     │
│ ├──────┼─────────────┼──────────┼──────────┼──────────┤     │
│ │ 101  │ Late deliv  │ 🔴 OPEN  │ 🔴 HIGH  │ 15-Jul   │     │
│ │ 102  │ Wrong item  │ 🟢 RESOL │ 🟡 MEDIUM│ 12-Jul   │     │
│ └──────┴─────────────┴──────────┴──────────┴──────────┘     │
└──────────────────────────────────────────────────────────────┘
```

### 27.6 Data Table

5-column table:

| Column | Data | Format |
|--------|------|--------|
| # | `c.id` | Plain (fallback `—`) |
| Subject | `c.subject` | Plain (fallback `—`) |
| Status | `c.status` | OPEN → `badge-danger`, RESOLVED → `badge-success`, else → `badge-info` |
| Priority | `c.priority` | HIGH → `badge-danger`, MEDIUM → `badge-warning`, else → `badge-info` |
| Created | `c.createdAt` | `toLocaleDateString()` (fallback `—`) |

### 27.7 Database

- **Model:** `prisma.supportCase`
- **Filter:** `where: { customerId: id }` — ⚠️ Uses `customerId` not `shopId` (incorrect — will likely return empty or wrong data)
- **Sort:** `createdAt desc`, limit 20
- **Error handling:** Silently returns `{ data: [] }` on exception

---

## Section 28: Risk

### 28.1 Purpose

Display a risk score (based on cancellation rate) and a list of risk events for the shop.

### 28.2 Function Name

```javascript
renderSmRisk(shopId, container)
```

### 28.3 Required Permissions

MASTER_ADMIN, COMPLIANCE_ADMIN

### 28.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/risk`

**API Client:**
```javascript
smRisk: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/risk'),
```

**Response:**
```json
{
  "riskScore": Number,
  "totalOrders": Number,
  "cancelledOrders": Number,
  "revenue": Number,
  "data": [{ "status": String, "totalPrice": Number }]
}
```

### 28.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🕋 Risk & Fraud                                               │
├──────────────────────────────────────────────────────────────┤
│ ┌───────────────┬──────────────┐                              │
│ │ Risk Score    │ Events       │                              │
│ │     15%       │     342      │                              │
│ └───────────────┴──────────────┘                              │
│ ┌──────────┬──────────┬────────────────┬──────────┐          │
│ │ Type     │ Severity │ Description    │ Date     │          │
│ ├──────────┼──────────┼────────────────┼──────────┤          │
│ │ CANCELLED│ 🔴 HIGH  │ Order #123     │ 15-Jul   │          │
│ └──────────┴──────────┴────────────────┴──────────┘          │
└──────────────────────────────────────────────────────────────┘
```

### 28.6 KPI Stat Cards

| Label | Data Source | Format |
|-------|-------------|--------|
| Risk Score | `d.riskScore` | Number (0-100) |
| Events | `events.length` | Plain number |

### 28.7 Data Table

4-column table:

| Column | Data | Format |
|--------|------|--------|
| Type | `e.eventType` | Plain (fallback `—`) |
| Severity | `e.severity` | CRITICAL → `badge-danger`, HIGH → `badge-warning`, else → `badge-info` |
| Description | `e.description` | Plain (fallback `—`) |
| Date | `e.createdAt` | `toLocaleDateString()` (fallback `—`) |

### 28.8 Database

- **Risk score computed in backend:** `Math.round((cancelled / total) * 100)` from `prisma.order`
- **Event data:** Returns raw orders (not risk events) as `data` array — the `eventType`/`severity`/`description` columns display the order's `status` and `totalPrice` fields mapped generically.

---

## Section 29: Audit

### 29.1 Purpose

View paginated audit logs showing all actions performed on the shop (who did what and when).

### 29.2 Function Name

```javascript
renderSmAudit(shopId, container)
```

### 29.3 Required Permissions

MASTER_ADMIN, COMPLIANCE_ADMIN, AUDIT_ADMIN

### 29.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/audit?page=1`

**API Client:**
```javascript
smAudit: (id, p=1) => request('GET', '/api/admin/shop-mgmt/' + id + '/audit?page=' + (p || 1)),
```

**Response:**
```json
{
  "data": [{ "id": Number, "action": String, "actor": { "name": String }, "details": String, "createdAt": Date }],
  "total": Number, "page": Number, "totalPages": Number
}
```

### 29.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ← Back                                                       │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────┬──────────┬──────────────────┬──────────────────┐│
│ │ Action   │ Actor    │ Details          │ Date             ││
│ ├──────────┼──────────┼──────────────────┼──────────────────┤│
│ │ PRODUCT_U│ Rajesh   │ Product #45 crea │ 15-Jul-2026 10:30││
│ │ ORDER_CA │ System   │ Order #1002 canc │ 14-Jul-2026 14:15││
│ └──────────┴──────────┴──────────────────┴──────────────────┘│
│ Page 1 of 8                    [◀ Prev] [Next ▶]            │
└──────────────────────────────────────────────────────────────┘
```

### 29.6 Data Table

4-column table:

| Column | Data | Format |
|--------|------|--------|
| Action | `log.action` | `badge-info` escaped |
| Actor | `log.actor?.name` | Escaped, falls back to `System` |
| Details | `log.details` | Small gray text, escaped |
| Date | `log.createdAt` | `toLocaleString()`, small gray |

### 29.7 State Variables

| Variable | Scope | Default |
|----------|-------|---------|
| `window.p` | window | 1 |
| `window.loadPage` | window | Function |

### 29.8 Event Handling

⚠️ **CSP:** Prev/Next buttons use inline `onclick` with `p--`/`p++` and `loadPage()`.

### 29.9 Database

- **Model:** `prisma.shopActivityLog`
- **Include:** `{ actor: { select: { name: true } } }`
- **Sort:** `createdAt desc`
- **Pagination:** skip/take with page/limit (default 50, max 100)

---

## Section 30: Settings

### 30.1 Purpose

Display read-only shop settings — opening/closing hours, delivery radius, min order value, and order approval mode.

### 30.2 Function Name

```javascript
renderSmSettings(shopId, container)
```

### 30.3 Required Permissions

MASTER_ADMIN, SENIOR_ADMIN

### 30.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/settings`

**API Client:**
```javascript
smSettings: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/settings'),
```

**Response:**
```json
{
  "openingTime": String | null,
  "closingTime": String | null,
  "deliveryRadius": Number | null,
  "minOrderValue": Number,
  "orderApprovalMode": "auto" | "manual"
}
```

### 30.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ ⚙ Shop Settings                                              │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────────────┬────────────────────────────┐        │
│ │ Opening Time         │ 08:00 AM                   │        │
│ │ Closing Time         │ 10:00 PM                   │        │
│ │ Delivery Radius (km) │ 5                          │        │
│ │ Min Order Value      │ ₹100                       │        │
│ │ Order Approval Mode  │ auto                       │        │
│ └──────────────────────┴────────────────────────────┘        │
└──────────────────────────────────────────────────────────────┘
```

### 30.6 Fields Displayed

| Label | Data Source | Fallback |
|-------|-------------|----------|
| Opening Time | `d.openingTime` | `—` |
| Closing Time | `d.closingTime` | `—` |
| Delivery Radius (km) | `d.deliveryRadius` | `—` |
| Min Order Value | `d.minOrderValue` | `0` |
| Order Approval Mode | `d.orderApprovalMode` | `auto` |

### 30.7 Database

| Table | Model | Purpose |
|-------|-------|---------|
| Shop settings | `prisma.shopSetting` | `findUnique` by shopId (openingTime, closingTime, deliveryRadius, minOrderValue) |
| Shop | `prisma.shop` | `findUnique` select `orderApprovalMode` |

---

## Section 31: Operations

### 31.1 Purpose

Operations center stat cards — pending approvals, low stock items, delayed orders, and SLA breaches.

### 31.2 Function Name

```javascript
renderSmOperations(shopId, container)
```

### 31.3 Required Permissions

MASTER_ADMIN, OPERATIONS_ADMIN

### 31.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/ops`

**API Client:**
```javascript
smOps: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/ops'),
```

**Response:**
```json
{
  "pendingApprovals": Number,
  "lowStock": Number,
  "delayedOrders": Number,
  "slaBreaches": Number
}
```

### 31.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🔧 Operations Center                                          │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────┬──────────┬──────────────┬──────────────┐    │
│ │ Pending      │ Low      │ Delayed      │ SLA          │    │
│ │ Approvals    │ Stock    │ Orders       │ Breaches     │    │
│ │     5        │    12    │      2       │      0       │    │
│ └──────────────┴──────────┴──────────────┴──────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

### 31.6 KPI Stat Cards

4 cards in CSS grid:

| Label | Data Source | Query |
|-------|-------------|-------|
| Pending Approvals | `d.pendingApprovals` | `prisma.product.count` where `isActive = false` |
| Low Stock | `d.lowStock` | `prisma.product.count` where `stock <= 5` |
| Delayed Orders | `d.delayedOrders` | `prisma.order.count` where `status = 'PREPARING'` and `createdAt < 1hr ago` |
| SLA Breaches | `d.slaBreaches` | Always `0` (hardcoded) |

---

## Section 32: Reports

### 32.1 Purpose

Reports & analytics stat cards — total sales, orders, average order value, and refund rate.

### 32.2 Function Name

```javascript
renderSmReports(shopId, container)
```

### 32.3 Required Permissions

MASTER_ADMIN, FINANCE_ADMIN

### 32.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/reports`

**API Client:**
```javascript
smReports: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/reports'),
```

**Response:**
```json
{
  "totalSales": Number,
  "totalOrders": Number,
  "avgOrderValue": Number,
  "refundRate": Number
}
```

### 32.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📊 Reports & Analytics                                        │
├──────────────────────────────────────────────────────────────┤
│ ┌────────────┬─────────┬────────────────┬──────────────┐    │
│ │ Total      │ Orders  │ Avg Order      │ Refund       │    │
│ │ Sales      │         │ Value          │ Rate         │    │
│ │ ₹12,34,567 │   500   │  ₹2,469       │     2%       │    │
│ └────────────┴─────────┴────────────────┴──────────────┘    │
└──────────────────────────────────────────────────────────────┘
```

### 32.6 KPI Stat Cards

| Label | Data Source | Computation |
|-------|-------------|-------------|
| Total Sales | `d.totalSales` | `prisma.order.aggregate._sum.totalPrice` |
| Orders | `d.totalOrders` | `prisma.order.aggregate._count.id` |
| Avg Order Value | `d.avgOrderValue` | `totalSales / totalOrders` (rounded) |
| Refund Rate | `d.refundRate + '%'` | `(refundCount / totalOrders) * 100` (rounded) |

### 32.7 Database

| Query | Model | Details |
|-------|-------|---------|
| `aggregate` | `prisma.order` | `_sum.totalPrice`, `_count.id` where `shopId` |
| `count` | `prisma.refundRequest` | `status = 'COMPLETED'`, linked via `order.shopId` |

---

## Section 33: Notifications

### 33.1 Purpose

Display notifications sent to the shop owner — title, type, read status, and sent date.

### 33.2 Function Name

```javascript
renderSmNotifications(shopId, container)
```

### 33.3 Required Permissions

MASTER_ADMIN

### 33.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/notifications`

**API Client:**
```javascript
smNotifs: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/notifications'),
```

**Response:**
```json
{
  "data": [{ "title": String, "type": String, "isRead": Boolean, "createdAt": Date }]
}
```

### 33.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📬 Notification Center                                        │
├──────────────────────────────────────────────────────────────┤
│ ┌─────────────────┬─────────┬──────────┬──────────┐         │
│ │ Title           │ Type    │ Status   │ Sent     │         │
│ ├─────────────────┼─────────┼──────────┼──────────┤         │
│ │ New order #1005 │ ORDER   │ 🟢 Read  │ 15-Jul   │         │
│ │ Low stock alert │ INVENT  │ 🟡 Unread│ 14-Jul   │         │
│ └─────────────────┴─────────┴──────────┴──────────┘         │
└──────────────────────────────────────────────────────────────┘
```

### 33.6 Data Table

| Column | Data | Format |
|--------|------|--------|
| Title | `n.title` | Plain (fallback `—`) |
| Type | `n.type` | `badge-info` (fallback `—`) |
| Status | `n.isRead` | Read → `badge-success`, Unread → `badge-warning` |
| Sent | `n.createdAt` | `toLocaleDateString()` (fallback `—`) |

### 33.7 Database

- **Model:** `prisma.notification`
- **Filter:** Resolved `shop.ownerId` → `userId = ownerId`
- **Sort:** `createdAt desc`, limit 30

---

## Section 34: Timeline

### 34.1 Purpose

Activity timeline merging `ShopEvent` and `ShopActivityLog` records into a unified chronological list.

### 34.2 Function Name

```javascript
renderSmTimeline(shopId, container)
```

### 34.3 Required Permissions

MASTER_ADMIN

### 34.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/timeline`

**API Client:**
```javascript
smTimeline: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/timeline'),
```

**Response:**
```json
{
  "data": [{ "action": String, "createdAt": Date, "actor": String }]
}
```

### 34.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 📅 Activity Timeline                                          │
├──────────────────────────────────────────────────────────────┤
│ │ PRODUCT_CREATED                                            │
│ │ 15-Jul-2026 10:30 — Rajesh                                 │
│ │───────────────────────────────────────────────────────────│
│ │ ORDER_CANCELLED                                            │
│ │ 14-Jul-2026 14:15 — system                                 │
│ │───────────────────────────────────────────────────────────│
│ │ (empty if no events)                                       │
└──────────────────────────────────────────────────────────────┘
```

### 34.6 Timeline Items

Each event rendered as a timeline item with:
- **Left border:** 3px solid `var(--primary)`
- **Action:** Bold (`e.action` or `—`)
- **Detail line:** `createdAt` (toLocaleString) + ` — ` + `actor` (fallback `system`)

### 34.7 Database

Two parallel queries merged and sorted:

| Query | Model | Include |
|-------|-------|---------|
| `findMany` | `prisma.shopEvent` | `{ actor: { select: { name: true } } }` — ⚠️ **CRASH BUG** |
| `findMany` | `prisma.shopActivityLog` | None |

Merge: `concat → sort(createdAt desc) → slice(0, 30)`

### 34.8 ⚠️ **CRASH BUG**

**Line:** `admin.shop-mgmt.routes.js:923`
```javascript
e.actor?.name
```

**Problem:** `ShopEvent` has no `actor` relation (only `actorId` scalar). `prisma.shopEvent.findMany({ include: { actor: { select: { name: true } } } })` will throw a Prisma error at runtime.

**Fix:** Remove `include: { actor }` from the `ShopEvent` query. Use `actorId` directly instead of `e.actor?.name`.

---

## Section 35: Integrations

### 35.1 Purpose

Display API integrations and payment gateway configurations for the shop.

### 35.2 Function Name

```javascript
renderSmIntegrations(shopId, container)
```

### 35.3 Required Permissions

MASTER_ADMIN

### 35.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/integrations`

**API Client:**
```javascript
smIntegrations: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/integrations'),
```

**Response:**
```json
{
  "data": [{ "name": String, "isActive": Boolean, "lastSyncAt": Date | null }]
}
```

### 35.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🔗 API & Integrations                                         │
├──────────────────────────────────────────────────────────────┤
│ ┌────────────────┬──────────┬──────────────┐                 │
│ │ Name           │ Status   │ Last Sync    │                 │
│ ├────────────────┼──────────┼──────────────┤                 │
│ │ Razorpay       │ 🟢 Active│ —            │                 │
│ │ Cashfree       │ 🟢 Active│ —            │                 │
│ │ Custom API Key │ 🟢 Active│ —            │                 │
│ └────────────────┴──────────┴──────────────┘                 │
└──────────────────────────────────────────────────────────────┘
```

### 35.6 Data Table

| Column | Data | Format |
|--------|------|--------|
| Name | `i.name` | Plain (fallback `—`) |
| Status | `i.isActive` | Active → `badge-success`, Inactive → `badge-gray` |
| Last Sync | `i.lastSyncAt` | `toLocaleDateString()` (fallback `—`) |

### 35.7 Database

Two data sources merged:

| Source | Data | Notes |
|--------|------|-------|
| `prisma.paymentGatewayConfig.findMany()` | All gateway configs | `name = g.gateway`, `isActive = true`, `lastSyncAt = null` |
| `_kv.findMany({ key startsWith 'api_key_' + id })` | Custom API keys | `name = k.name || k` — ⚠️ `_kv` results don't have a `.name` field (value is JSON string), so `k.name || k` will evaluate to the `_kv` object's `name` property (which doesn't exist), falling back to the raw `_kv` object `k` |

---

## Section 36: Health

### 36.1 Purpose

Health monitor for the shop — overall health score, profile completeness, KYC status, and order success rate.

### 36.2 Function Name

```javascript
renderSmHealth(shopId, container)
```

### 36.3 Required Permissions

MASTER_ADMIN

### 36.4 API Integration

**Endpoint:** `GET /api/admin/shop-mgmt/{id}/health`

**API Client:**
```javascript
smHealth: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/health'),
```

**Response:**
```json
{
  "healthScore": Number,
  "profileCompleteness": Number,
  "kycStatus": String,
  "orderSuccessRate": Number
}
```

### 36.5 UI Layout

```
┌──────────────────────────────────────────────────────────────┐
│ 🥽 Health Monitor                                             │
├──────────────────────────────────────────────────────────────┤
│ ┌──────────────┬────────────────┬──────────┬────────────────┐│
│ │ Overall      │ Profile        │ KYC      │ Order Success  ││
│ │ Health       │ Completeness   │ Status   │ Rate           ││
│ │    80%       │     80%        │ VERIFIED │     95%        ││
│ └──────────────┴────────────────┴──────────┴────────────────┘│
└──────────────────────────────────────────────────────────────┘
```

### 36.6 KPI Stat Cards

| Label | Data Source | Format |
|-------|-------------|--------|
| Overall Health | `d.healthScore` | `X%` |
| Profile | `d.profileCompleteness` | `X%` |
| KYC | `d.kycStatus` | Plain value (fallback `—`) |
| Order Success | `d.orderSuccessRate` | `X%` |

### 36.7 Profile Completeness Algorithm

5 criteria, 20 points each (max 100):

| Criteria | Points | Condition |
|----------|--------|-----------|
| Name | 20 | `shop.name` is set |
| Owner | 20 | `shop.ownerId` is set |
| Schedule | 20 | `shop.setting.openingTime` is set |
| Products | 20 | `shop._count.products > 0` |
| Orders | 20 | `shop._count.orders > 0` |

### 36.8 Database

| Query | Model | Details |
|-------|-------|---------|
| `findUnique` | `prisma.shop` | Include `setting`, `_count.products`, `_count.orders` |
| `count` | `prisma.order` | `status = 'DELIVERED'` for order success rate |

### 36.9 ⚠️ Known Issue

`shop.verificationStatus` — rendered as `kycStatus` — doesn't exist as a field on the `Shop` model. Returns `undefined` → falls back to `'PENDING'`.

---

## Phase 7 Summary Table

| # | Section | Function | Storage | Backend Routes | Inline onclick? |
|---|---------|----------|---------|----------------|:---:|
| 26 | Documents | `renderSmDocuments` | `prisma.shopDocument` | GET /:id/documents, PUT /:id/documents/:docId/verify | ✅ (verify/revoke) |
| 27 | Support | `renderSmSupport` | `prisma.supportCase` | GET /:id/support | none (read-only) |
| 28 | Risk | `renderSmRisk` | `prisma.order` | GET /:id/risk | none (read-only) |
| 29 | Audit | `renderSmAudit` | `prisma.shopActivityLog` | GET /:id/audit | ✅ (pagination) |
| 30 | Settings | `renderSmSettings` | `prisma.shopSetting` + `prisma.shop` | GET /:id/settings | none (read-only) |
| 31 | Operations | `renderSmOperations` | `prisma.product` + `prisma.order` | GET /:id/ops | none (read-only) |
| 32 | Reports | `renderSmReports` | `prisma.order` + `prisma.refundRequest` | GET /:id/reports | none (read-only) |
| 33 | Notifications | `renderSmNotifications` | `prisma.notification` | GET /:id/notifications | none (read-only) |
| 34 | Timeline | `renderSmTimeline` | `prisma.shopEvent` + `prisma.shopActivityLog` | GET /:id/timeline | none (read-only) |
| 35 | Integrations | `renderSmIntegrations` | `prisma.paymentGatewayConfig` + `_kv` | GET /:id/integrations | none (read-only) |
| 36 | Health | `renderSmHealth` | `prisma.shop` + `prisma.order` | GET /:id/health | none (read-only) |

**Critical Bugs:**
- **🐛 Timeline crash** — `ShopEvent` query uses `include: { actor: { select: { name: true } } }` but `ShopEvent` has no `actor` relation (same bug as Phase 15's `ShopActivityLog.actor` fix). Will throw Prisma error at runtime.
- **🔶 Support filter** — queries `where: { customerId: id }` instead of `where: { shopId: id }`. Will return empty or wrong data.
- **🔶 Integrations name** — `k.name || k` where `_kv` entries have no `.name` property. Renders the raw `_kv` object as string.
- **🔶 Health KYC** — `shop.verificationStatus` doesn't exist as a `Shop` field. Always shows `PENDING`.
- **🔶 Risk events** — Returns raw orders (not risk events) as `data`. Columns labeled "Type", "Severity", "Description" display order status, price, and date — semantically incorrect.

---

# Complete SRS — Summary

## 30 Sections Completed Across 7 Phases

| Phase | Theme | Sections | Line Count |
|-------|-------|----------|-----------|
| 1 | Foundation | Dashboard, Shops, Workspace, General | ~1033 |
| 2 | Compliance | KYC, Branches, Hours, Zones, GST, Licenses | ~400 |
| 3 | Product Ops | Catalog, Approval, Inventory | ~350 |
| 4 | Order & Finance | Orders, Wallet, Settlements, Finance | ~370 |
| 5 | Marketing & Performance | Promotions, Reviews, Performance, Violations | ~270 |
| 6 | Organization | Staff, Roles, Drivers, Customers | ~170 |
| 7 | Governance | Documents, Support, Risk, Audit, Settings, Operations, Reports, Notifications, Timeline, Integrations, Health | ~420 |

## Total Bugs Found: 14

| # | Section | Severity | Bug |
|---|---------|----------|-----|
| 1 | Hours (6) | 🔶 | Time picker selects text, not values |
| 2 | KYC (5) | 🔶 | `verificationStatus`/`verifiedAt` don't exist on Shop model |
| 3 | GST (9) | 🔶 | No model persistence — data saved only as audit log, lost on reload |
| 4 | Licenses (10) | 🔶 | Same persistence issue as GST |
| 5 | Finance (17) | 🔶 | Backend missing `totalPayout`, `commissionRate`, `periods` fields |
| 6 | Wallet (15) | 🔶 | `pageSize` parameter name mismatch |
| 7 | Promotions (18) | 🔶 | ShopId inlined as literal number in onclick |
| 8 | Drivers (24) | 🐛 | `driverIds.map(Number)` crashes on cuid strings |
| 9 | Drivers (24) | 🔶 | Frontend renders fields backend doesn't select |
| 10 | Customers (25) | 🔶 | Frontend renders fields backend doesn't return |
| 11 | Staff (22) | 🔶 | `s.role` not selected in Prisma query |
| 12 | Timeline (34) | 🐛 | `ShopEvent.actor` relation doesn't exist — Prisma crash |
| 13 | Support (27) | 🔶 | Uses `customerId` filter instead of `shopId` |
| 14 | Integrations (35) | 🔶 | `k.name` doesn't exist on `_kv` results |

## Rendering Pattern Summary

| Pattern | Count | Sections |
|---------|-------|----------|
| Paginated tables with CSP onclick | 5 | Orders, Wallet, Reviews, Audit, Performance? |
| Stat cards only (no tables) | 7 | Dashboard, Operations, Reports, Risk, Performance?, Finance?, Health? |
| Single-page tables (no pagination) | 12 | Catalog, KYC, Branches, Hours, Zones, GST, Licenses, Inventory, Staff, Roles, Drivers, Customers, Documents, Support, Notifications, Integrations |
| Form + table with CSP onclick | 3 | Promotions, Violations, Settlements |
| Read-only profile / settings | 5 | General, Settings, Timeline |
| 3-column workspace layout | 1 | Workspace (360° View) |
