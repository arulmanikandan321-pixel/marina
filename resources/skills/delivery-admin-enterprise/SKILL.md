# Delivery App — Admin Enterprise Module Builder

## Purpose

Build complete, end-to-end wired admin panel sections. Every feature MUST be fully connected across all 4 layers before marking complete. No half-built chains.

## The 4-Layer Chain Rule

Every admin feature requires ALL 4 layers:

```
Frontend (admin.js) → API Client (api.js) → Backend Route → Database (Prisma)
```

**NEVER proceed to the next feature until ALL 4 layers are verified for the current one.**

## Layer 1: Frontend Render Function (`admin.js`)

### Pattern
```javascript
async function renderXxxView(container) {        // Dashboard (no shopId)
async function renderXxxTab(shopId, container) {  // Shop-specific tab
  container.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
  try {
    var d = await Api.smXxx(shopId);              // MUST call Api.sm*()
    container.innerHTML = '...html with data...';
    // Wire event listeners via addEventListener (NOT inline onclick)
  } catch (err) { container.innerHTML = '<div class="error-state"><p>Error: ' + err.message + '</p></div>'; }
}
```

### Requirements
- Function MUST be in the IIFE closure
- Function MUST be added to `_export` array
- MUST use `escapeHtml()` for user-provided values
- MUST use `addEventListener` (CSP-safe), not inline `onclick`
- MUST handle errors with catch block showing error state

## Layer 2: API Client Method (`api.js`)

### Pattern
```javascript
smXxx: (id) => request('GET', '/api/admin/shop-mgmt/' + id + '/xxx'),
smXxxUpdate: (id, data) => request('PUT', '/api/admin/shop-mgmt/' + id + '/xxx', data),
```

### Requirements
- Method name MUST exactly match the `Api.smXxx()` call in admin.js
- URL path MUST match the backend route
- Use `request('GET', ...)` for reads, `request('PUT', ...)` for updates
- Add params as query string for pagination/filters

## Layer 3: Backend Express Route

### Pattern (in `admin.shop-mgmt.routes.js`)
```javascript
router.get('/:id/xxx', async (req, res, next) => {
  try {
    var id = parseInt(req.params.id, 10);
    var data = await prisma.model.findMany({ where: { shopId: id } });
    res.json({ data });
  } catch (err) { next(err); }
});
```

### Requirements
- Route path MUST match what api.js sends
- MUST use `parseInt(req.params.id, 10)` with radix
- MUST wrap in try/catch with `next(err)`
- MUST return JSON response
- For aggregate data, use `prisma.model.aggregate()` or `prisma.model.groupBy()`

## Layer 4: Database (Prisma Schema)

### Requirements
- All queries MUST use real Prisma models from `schema.prisma`
- Verify model name exists: `Select-String -Pattern "^model ModelName" schema.prisma`
- For missing models, use the `_kv` in-memory store (NOT prisma calls to non-existent models)
- Reference models: Shop, Order, Product, Review, ShopDocument, ShopEvent, ShopSetting, etc.

## Navigation & Tab Registration

### Add a new tab to an existing section:

1. Add tab key to the `sub-nav` array in the section's view function
2. Add icon/label to the icon map
3. Add `case 'tabname':` to the `renderSmTabContent` switch statement
4. Add render function
5. Add render function to `_export` array

### Navigate between tabs:
```javascript
smTab = 'tabname';
smCurrentShopId = shopId;  // if shop-specific
renderShopMgmtView(document.getElementById('contentArea'));
```

## Verification Checklist

Before marking a feature complete:

- [ ] `node --check admin.js` — syntax OK
- [ ] `node --check api.js` — syntax OK
- [ ] `node --check routes.js` — syntax OK
- [ ] All `Api.sm*()` calls in admin.js exist in api.js
- [ ] All backend routes exist for the API methods
- [ ] Prisma model names verified against schema.prisma
- [ ] Error handling in all 3 layers
- [ ] `_export` array updated for new render functions
- [ ] `npx mocha` (lib/backend, spec glob incl. integration) — 902/902 passing

## Critical Rule: Check First, Use Existing

**NEVER create a function without first checking if it already exists.**

When the user brings in ideas from another AI or source:
1. **Search existing code** — before creating any function, grep for it in admin.js, api.js, and route files
2. **Use the existing name** — if `renderSmStaff` already exists, use `renderSmStaff`. Do NOT create `renderSmStaffManagement` or any other variant
3. **Only create if absent** — only write new code for functions that genuinely don't exist yet
4. **Map ideas to reality** — if the user says "add a Staff Management tab" and `renderSmStaff` exists with the correct case in the switch, just ensure it's wired — don't rename it
5. **Verify before building** — always run `Select-String -Pattern "functionName"` on the relevant files before writing new code

### Why
- Avoids duplicate functions
- Prevents broken references
- Keeps the `_export` array consistent
- Respects existing CSP delegation and event wiring

## Common Mistakes to Avoid

| Mistake | Fix |
|---------|-----|
| Calling API methods that don't exist | Check `api.js` before writing render function |
| Referencing Prisma models not in schema | Check `schema.prisma` first |
| Hardcoding `revenue: 0` instead of querying | Use `prisma.order.groupBy()` for real data |
| Missing `escapeHtml()` on user data | Wrap all `${userInput}` in `escapeHtml()` |
| Conditional Clear button rendering | Always render it, don't hide when filters are empty |
| Enter key handler not updating `window.*` vars | Sync local vars AND `window.*` vars |
| Missing `_export` entry for new render function | Add to `_export` array before `window.X = X` assignments |

## Pattern: Backend Batch Queries (Promise.all Chunking)

**Don't** put 25+ items in a single Promise.all — it's unreadable and hard to debug.

**Do** split into logical batches:

```javascript
// ── Shop Statistics ──
const [total, byStatus, byVerification, newToday] = await Promise.all([
  prisma.shop.count(),
  prisma.shop.groupBy({ by: ['status'], _count: { id: true } }),
  prisma.shop.groupBy({ by: ['verificationStatus'], _count: { id: true } }),
  prisma.shop.count({ where: { createdAt: { gte: todayStart } } }),
]);

// ── Order KPIs ──
const [totalOrders, ordersByStatus, todaysOrders] = await Promise.all([
  prisma.order.count({ where: { shopId: { not: null } } }),
  prisma.order.groupBy({ by: ['status'], where: { shopId: { not: null } }, _count: { id: true } }),
  prisma.order.count({ where: { createdAt: { gte: todayStart }, shopId: { not: null } } }),
]);

// ── Revenue KPIs ──
const [totalRevenue, todaysRevenue, totalCommission] = await Promise.all([
  prisma.order.aggregate({ where: { shopId: { not: null } }, _sum: { totalPrice: true, commission: true } }),
  prisma.order.aggregate({ where: { createdAt: { gte: todayStart }, shopId: { not: null } }, _sum: { totalPrice: true } }),
  prisma.order.aggregate({ where: { shopId: { not: null } }, _sum: { commission: true } }),
]);
```

## Pattern: 30-Day Trends (Date Bucketing in JS)

Prisma's `groupBy` can't truncate dates to days. Fetch raw data and bucket in JS:

```javascript
const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);

// Fetch raw data
const shops30d = await prisma.shop.findMany({
  where: { createdAt: { gte: thirtyDaysAgo } },
  select: { createdAt: true }
});

// Initialize buckets (last 30 days)
const trend = {};
for (var i = 0; i < 30; i++) {
  var d = new Date(Date.now() - i * 86400000);
  trend[d.toISOString().slice(0, 10)] = 0;
}

// Count into buckets
shops30d.forEach(function(s) {
  var key = s.createdAt.toISOString().slice(0, 10);
  if (trend[key] !== undefined) trend[key]++;
});

// Convert to sorted array for JSON response
var result = Object.keys(trend).sort().map(function(k) {
  return { date: k, count: trend[k] };
});
```

## Pattern: Mini Bar Charts (Pure CSS, CSP-Safe)

Avoid charting libraries — use flex-end aligned divs for inline trend bars:

```html
<div style="display:flex;align-items:end;gap:2px;height:80px">
  {{data.map(function(t) {
    var h = Math.max(2, Math.round((t.count / maxCount) * 60));
    return '<div title="' + t.date + ': ' + t.count + '" style="flex:1;background:var(--primary);height:' + h + 'px;min-width:3px;border-radius:2px 2px 0 0"></div>';
  }).join('')}}
</div>
```

## Pattern: CSV Export (Client-Side)

For CSP-compliant CSV download without external libraries:

```javascript
var csv = 'Metric,Value\n';
csv += 'Total Shops,' + d.total + '\n';
var blob = new Blob([csv], { type: 'text/csv' });
var a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = 'report-' + new Date().toISOString().slice(0, 10) + '.csv';
a.click();
```

## Pattern: CSP-Safe Approve/Reject Buttons

Instead of inline `onclick="Api.smUpdateStatus(...)"`, use data attributes + addEventListener:

```javascript
// In HTML: <button class="btn btn-xs btn-success sm-dash-approve-btn" data-shopid="{{s.id}}">Approve</button>

// In event wiring:
document.querySelectorAll('.sm-dash-approve-btn').forEach(function(btn) {
  btn.addEventListener('click', function() {
    var shopId = this.getAttribute('data-shopid');
    if (shopId) {
      Api.smUpdateStatus(parseInt(shopId, 10), { status: 'Active' }).then(function() {
        renderSmDashboard(container);  // re-render after action
      });
    }
  });
});
```

## Available CSS Classes (Admin Design System)

| Class | Usage |
|-------|-------|
| `.kpi-card` | Metric card — auto grid column styling |
| `.kpi-card.success` | Green accent (good metric) |
| `.kpi-card.warning` | Yellow/amber accent (attention needed) |
| `.kpi-card.danger` | Red accent (critical) |
| `.kpi-card.info` | Blue accent (informational) |
| `.kpi-label` | Metric label text |
| `.kpi-value` | Metric value text |
| `.badge-success` | Green badge |
| `.badge-warning` | Yellow badge |
| `.badge-danger` | Red badge |
| `.badge-info` | Blue badge |
| `.badge-gray` | Neutral badge |
| `.card` | Container card with border/shadow |
| `.card-header` | Card title bar |
| `.btn`, `.btn-sm`, `.btn-xs` | Button sizes |
| `.btn-success`, `.btn-warning`, `.btn-danger`, `.btn-outline` | Button colors |
| `.empty-state` | Empty data placeholder |
| `.error-state` | Error message container |
| `.spinner` | Loading indicator |
| CSS vars: `--primary`, `--success`, `--warning`, `--danger`, `--info`, `--gray-100/200/300/500`, `--card-bg` | Color tokens |

## Pattern: Security & Auth Guards

### JWT Verify with Algorithm Whitelist
```javascript
jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
// NEVER omit algorithms — defaults to allowing 'none' algorithm
```

### timingSafeEqual for ALL String Comparisons
```javascript
// BAD: if (generated !== expected) — vulnerable to timing attack
// GOOD:
crypto.timingSafeEqual(Buffer.from(generated), Buffer.from(expected));
```

### Env Var Guard (prevent undefined === undefined)
```javascript
if (!process.env.WEBHOOK_SECRET) {
  return res.status(500).json({ error: 'Webhook secret not configured' });
}
```

### typeof Guard Before HMAC
```javascript
if (typeof rawBody !== 'string') {
  return res.status(400).json({ error: 'Invalid body' });
}
```

### Helmet CSP — CDN URLs Must Be in scriptSrc
```javascript
app.use(helmet({ contentSecurityPolicy: {
  directives: {
    scriptSrc: ["'self'", "https://cdn.socket.io", "https://checkout.razorpay.com"],
    scriptSrcAttr: ["'unsafe-inline'"],  // needed for delegation onclick workaround
  }
}}));
```

### Never Use Fallback Defaults for Secrets
```javascript
// BAD: const secret = process.env.JWT_SECRET || 'fallback-dev-key';
// GOOD: const secret = process.env.JWT_SECRET;  // server exits at startup if missing
```

## Pattern: Prisma Field & Relation Verification

**Always verify field names against schema.prisma before writing queries.**

```powershell
# Check a field exists
Select-String -Pattern "^\s+occurredAt" lib/backend/schema.prisma

# Check a relation exists on a model
Select-String -Pattern "actor" lib/backend/schema.prisma | Select-String -Pattern "ShopActivityLog" -Context 0,5
```

### Common Prisma Field Traps

| Trap | Example | Fix |
|------|---------|-----|
| Model uses `occurredAt` not `createdAt` | `AuditLog`, `ShopEvent` | Use `orderBy: { occurredAt: 'desc' }` |
| Field is non-nullable — can't use `not: null` | `Order.userId` is `Int` not `Int?` | Remove `{ not: null }` condition |
| Relation doesn't exist on schema | `ShopActivityLog` has `actorId` but no `actor` relation | Remove `include: { actor: ... }` — store is scalar only |
| Wrong relation name | `cancelTxns` vs `cancelTransactions` | Check schema for exact relation name |
| Composite key doesn't exist | `ownerType_ownerId` on Wallet (schema: `userId`) | Use actual field names from schema |

### Derived Fields When Schema Lacks Direct Field

When the Prisma schema has no `isVerified`/`kycStatus` on `DeliveryProfile`, derive from existing fields:

```javascript
// Schema has: driverState (OFFLINE, AVAILABLE, ON_DELIVERY, SUSPENDED)
// Derive instead of querying non-existent fields:
isDriverVerified: dp ? dp.driverState !== 'OFFLINE' : false,
kycStatus: dp ? (dp.driverState === 'OFFLINE' ? 'PENDING' : 'VERIFIED') : 'N/A',
```

## Pattern: Promise.all Destructure Alignment

**Count of destructured variables MUST equal count of awaited promises.** Mismatch causes silent undefined.

```javascript
// BAD — 11 awaits but wrong destructure count or order:
const [total, newToday, orders7d, roleStats] = await Promise.all([...11 items]);

// GOOD — count variables == count awaits, aligned by semantic group:
const [total, newToday, new7d, new30d, new90d, activeToday, active7d, active30d, dau, orders7d, roleStats] = await Promise.all([
  prisma.user.count(),
  prisma.user.count({ where: { createdAt: { gte: todayStart } } }),
  prisma.user.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
  ...
]);
```

### Chunking by Domain (Alternative)

For routes with 15+ queries, chunk into named groups to prevent destructure errors:

```javascript
const shopStats = await Promise.all([
  prisma.shop.count(),
  prisma.shop.groupBy({ by: ['status'], _count: true }),
]);
const orderStats = await Promise.all([
  prisma.order.count(),
  prisma.order.groupBy({ by: ['status'], _count: true }),
]);
const total = shopStats[0];
const byStatus = shopStats[1];
```

## Pattern: Data Integrity — Penny-Split GST

**Root cause:** `Math.round(totalGst / 2 * 100) / 100` for both CGST and SGST rounds BOTH halves up when totalGst is an odd number of paise, creating ₹5.50 ≠ ₹5.49.

**Fix:** Paise-based integer split (floor + ceiling):

```javascript
const totalPaise = Math.round(totalGst * 100);
const halfPaise = Math.floor(totalPaise / 2);   // floor = smaller half
cgst = halfPaise / 100;
sgst = (totalPaise - halfPaise) / 100;           // ceiling half
// Now CGST + SGST === totalGst always
```

### Atomic Wallet Operations (Single-Wallet System A)

All money movement MUST be atomic within a Prisma $transaction:

```javascript
// DO — atomic within $transaction:
await prisma.$transaction(async (tx) => {
  await tx.user.update({ where: { id: 1 }, data: { walletBalance: { increment: amount } } });
  await tx.walletTransaction.create({ data: { userId: 1, amount, type: 'CREDIT', referenceType, referenceId } });
});

// DON'T — cross-domain writes (settlement engine can't write wallet):
// CrossDomainWriteException — delegate to finance consumer instead

// DON'T — upsert without @@unique (Prisma requires unique constraint):
// Use findFirst + create/update instead:
var existing = await tx.model.findFirst({ where: { orderId } });
if (existing) { await tx.model.update({ where: { id: existing.id }, data: { ... } }); }
else { await tx.model.create({ data: { orderId, ... } }); }
```

### Platform User ID Convention
```javascript
const PLATFORM_USER_ID = 1;  // MASTER_ADMIN — used for all platform revenue credits/debits
```

## Pattern: IIFE Closure → window.* Exports (CSP Delegation)

When CSP blocks inline `onclick`, the delegation workaround at `admin.js:687` reads `onclick` attribute text and evaluates it via `_evalExpr`/`_execStmts`. But IIFE-local variables are **trapped in closure scope** and invisible to the evaluator.

### Fix: Promote State to window

```javascript
// BEFORE — broken under CSP delegation (IIFE-local):
async function renderSmList(container) {
  var p = 1, filter = '';
  async function loadPage() { ... }
  // onclick="loadPage()" fails — loadPage not in window scope
}

// AFTER — works under CSP delegation:
async function renderSmList(container) {
  window.p = 1; window.filter = '';
  window.loadPage = async function() { ... };
  // onclick="loadPage()" ✓ — on window
}
```

### Variables That MUST Be on window

```javascript
// Pagination state
window.p = 1; window.filter = ''; window.statusFilter = '';
window.catFilter = ''; window.ratingFilter = '';

// Navigation state
window.smTab = 'dashboard'; window.smCurrentShopId = null;
window.dfTab = 'list'; window.dfCurrentDriverId = null;
window.mmTab = 'list'; window.mmCurrentShopId = null;
window.umRolePerms = [];

// Load function (re-render with current state)
window.loadPage = loadPage;

// Container resolution
window._containerRef = el.closest('#smContent, #dfContent, #umContent, #mmContent');
```

### The _export Array Cascade Failure

Every render function MUST be added to the `_export` array at the bottom of admin.js. **If even one function name is wrong or missing, ALL window exports fail** (ReferenceError cascade).

```javascript
// BAD — missing renderDpGeofence kills ALL exports:
var _export = [renderSmDashboard, renderDpGeofence, renderSmWorkspace];  // ❌

// GOOD — verify every name exists:
var _export = [renderSmDashboard, renderSmWorkspace, renderSmShopList];  // ✓
```

**Debug:** If ALL admin panels are blank/loading with no console error, the `_export` array has a broken reference. Use `node --check admin.js` — if it passes, grep the _export array for typos.

## Pattern: `window.*` Qualification in IIFE Scope

**Within an IIFE, `window.foo = val` and bare `foo` are NOT the same reference.** Setting a property on `window` does NOT create a variable binding in the IIFE's scope chain. Reading `foo` without declaration looks through local → enclosing → global scope, but `window.foo` is a property of the global object, not a variable binding.

```javascript
const App = (() => {
  // BAD — sets window property but reads bare variable:
  window.shopId = 42;
  function render() {
    console.log(shopId);    // ReferenceError! shopId not in scope chain
    console.log(window.shopId); // 42 ✓
  }

  // GOOD — always qualify with window.:
  window.shopId = 42;
  function render() {
    var id = window.shopId; // 42 ✓
    window.shopId = null;   // works ✓
  }
})();
```

### Rules
- When a variable is created with `window.x = val`, **always read it as `window.x`**
- When assigning, use `window.x = val` (bare `x = val` creates an implicit global in sloppy mode, but is unreliable)
- When referencing in event handlers (addEventListener callbacks), always use `window.varName`
- Exception: `var` declarations at IIFE top level ARE accessible without `window.` within the IIFE

### Common offenders in admin.js
```javascript
// These are set with window.* prefix but often read bare:
window.smTab            // → use window.smTab everywhere
window.smCurrentShopId  // → use window.smCurrentShopId everywhere
window.p                // → use window.p everywhere
window.filter           // → use window.filter everywhere
window.loadPage         // → use window.loadPage() everywhere
window.smFilter         // → use window.smFilter everywhere
window.smStatusFilter   // → use window.smStatusFilter everywhere
```

## Pattern: Entity-Specific Nav Tab Preserves Selection

When a nav tab shows a single entity's details (workspace, profile, etc.), clicking that tab should NOT reset the selected entity ID. Only entity-list tabs (shops, drivers, users) should reset it.

```javascript
// Nav tab click handler:
document.querySelectorAll('[data-smtab]').forEach(function(btn) {
  btn.addEventListener('click', function() {
    window.smTab = this.dataset.smtab;
    // Only reset shopId for list tabs, preserve for detail tabs:
    if (window.smTab !== 'workspace' && window.smTab !== 'general') {
      window.smCurrentShopId = null;
    }
    renderShopMgmtView(el);
  });
});
```

**Tabs that SHOULD preserve selection:** `workspace`, `general`, `kyc`, `branches`, `staff`, `catalog`, `orders`, `wallet` — any tab showing data for a specific entity.

**Tabs that SHOULD reset:** `dashboard`, `shops` — list/dashboard views without a specific entity context.

**The HTML element ID MUST exactly match every `document.getElementById()` call in JS.**

```javascript
// In HTML: <div id="sectionContent">  ← WRONG
// In JS:   document.getElementById('contentArea')  ← returns null!
// FIX:     <div id="contentArea">
```

When adding new sections, always verify the container ID used in `addEventListener` callbacks matches the actual DOM. Use `querySelector` fallbacks as safety net:

```javascript
// In _evalExpr: fallback when getElementById returns null
var el = document.getElementById(id);
if (!el && window[id]) return window[id];  // fallback to window var
```

## Pattern: Flutter — Row+Spacer → Wrap for Unbounded Width

When a `Row` with `baseline` alignment and `Spacer()` is placed inside a horizontally-scrollable or unbounded-width parent, it throws a layout crash.

```dart
// BAD — crashes in unbounded width:
Row(crossAxisAlignment: CrossAxisAlignment.baseline, children: [
  Text('...'), Spacer(), Text('...'),
])

// GOOD — Wrap adapts to available width:
Wrap(crossAxisAlignment: WrapCrossAlignment.baseline, children: [
  Text('...'), Text('...'),
])
```

Also: Use `?.` null-safe navigation on iterable items instead of `!.`:

```dart
// BAD: cartItems.forEach((i) => print(i!.id));  // crashes on null entry
// GOOD: cartItems.forEach((i) => print(i?.id));  // safe
```

## Pattern: Riverpod — Never Use DateTime.now() as FutureProvider Key

`FutureProvider.family` with `DateTime.now()` as the key causes **infinite rebuilds** because every render generates a new key.

```dart
// BAD — infinite loop:
final dashboardProvider = FutureProvider.family<Data, DateTime>((ref, _) async {
  return fetchData();
});
// Usage: ref.watch(dashboardProvider(DateTime.now()))  ← new key every frame!

// GOOD — plain FutureProvider:
final dashboardProvider = FutureProvider<Data>((ref) async {
  return fetchData();
});
// Usage: ref.watch(dashboardProvider)  ← stable
```

## Pattern: Derive Permissions from Role, Not JWT

The JWT payload has only `{id, role, sessionId}` — no `permissions` field. Derive permissions server-side:

```dart
// In Flutter admin provider:
final permissionsProvider = Provider<List<String>>((ref) {
  final role = ref.watch(authProvider).role;
  // Admin roles return wildcard:
  if (['MASTER_ADMIN', 'SUPER_ADMIN', 'PLATFORM_ADMIN'].contains(role)) {
    return ['*'];  // full access
  }
  return rolePermissions[role] ?? [];
});
```

## Pattern: Test-Driven Gap Discovery

When writing unit tests for existing code, tests often reveal **missing dependencies** that production hasn't hit yet:

1. Tests import a module → it fails to load → reveals missing analyzer/service file
2. Tests call a function → it references an undefined variable → reveals config gap
3. Tests verify a permission → it's missing from PERMISSIONS map → reveals ROLES/PERMISSIONS inconsistency

### Common Gaps Found via Testing

```javascript
// Gap: ROLES defines GOVERNANCE_ADMIN but PERMISSIONS map lacks it
// Fix: Add to permissions.js
'GOVERNANCE_ADMIN': { permissions: ['system.view', 'policies.view'] },
'INFRASTRUCTURE_ADMIN': { permissions: ['system.view', 'infra.manage'] },

// Gap: Risk engine imports analyzers that don't exist
// Fix: Create lib/backend/analyzers/geoAnalyzer.js, deviceAnalyzer.js, behaviorAnalyzer.js
```

## Pattern: parseInt isNaN Guard

**Every** `parseInt()` MUST be followed by an `isNaN` check:

```javascript
var id = parseInt(req.params.id, 10);
if (isNaN(id)) return res.status(400).json({ error: 'Invalid ID' });

var page = parseInt(req.query.page, 10) || 1;
// No isNaN needed when || default is provided
```

## Pattern: Synchronous Consumer Dispatch (Bypass Outbox Poll)

When an action must trigger an event **immediately** (not wait 30s for outbox poll):

```javascript
// Instead of relying on outbox publisher polling:
// 1. Fire event directly via consumerEngine
await consumerEngine.dispatch(eventName, payload);

// 2. For cross-domain safety: delegate wallet writes to consumer
// (settlement engine can't write wallet directly — CrossDomainWriteException)
```

## Pattern: Delivery Profile ID Resolution

`Order.deliveryPersonId` is a `String` (cuid) referencing `DeliveryProfile.id`, but wallet/user operations need `userId` (Int):

```javascript
var dp = await prisma.deliveryProfile.findUnique({
  where: { id: order.deliveryPersonId },
  select: { userId: true }
});
var driverUserId = dp?.userId;
// Now use driverUserId for wallet operations
```

## Quick Reference: Model Verification in PowerShell

```powershell
# Check model exists in schema
Select-String -Pattern "^model Shop" lib/backend/schema.prisma

# Check field exists on a model
Select-String -Pattern "^\s+walletBalance" lib/backend/schema.prisma

# List all models
Select-String -Pattern "^model \w+" lib/backend/schema.prisma

# Check relation exists
Select-String -Pattern "actor" lib/backend/schema.prisma | Select-String -Pattern "ShopActivityLog" -Context 0,5
```

## Quick Reference: Common Prisma Queries

```javascript
// Count shops by status
prisma.shop.groupBy({ by: ['status'], _count: { id: true } })

// Top shops by order count
prisma.shop.findMany({ where: { orders: { some: {} } }, orderBy: { orders: { _count: 'desc' } }, take: 5 })

// Revenue per shop
prisma.order.groupBy({ by: ['shopId'], where: { shopId: { in: ids } }, _sum: { totalPrice: true } })

// Recent activity
prisma.shopEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 10, include: { shop: { select: { name: true } } } })

// Pending items
prisma.product.count({ where: { shopId: id, isActive: false } })
prisma.shop.count({ where: { status: 'Pending' } })

// Orders by status distribution
prisma.order.groupBy({ by: ['status'], where: { shopId: { not: null } }, _count: { id: true } })

// Aggregate with multiple sums
prisma.order.aggregate({ where: { shopId: { not: null } }, _sum: { totalPrice: true, commission: true } })

// Low stock shops (shops with low-stock products)
prisma.shop.count({ where: { products: { some: { stock: { lte: 5 }, isActive: true } } } })

// Compliance: shops without verified GST document
prisma.shop.count({ where: { documents: { none: { type: { contains: 'gst', mode: 'insensitive' }, isVerified: true } } } })

// Negative wallet balance
prisma.shop.findMany({ where: { walletBalance: { lt: 0 } }, select: { id: true, name: true, walletBalance: true } })

// Shops with violations (activity log)
prisma.shopActivityLog.findMany({ where: { action: { contains: 'VIOLATION', mode: 'insensitive' } }, orderBy: { createdAt: 'desc' }, take: 5 })

// Quick view (lightweight shop summary for side panel)
prisma.shop.findUnique({ where: { id }, select: { id: true, name: true, status: true, verificationStatus: true, walletBalance: true, averageRating: true, reviewCount: true, logoUrl: true, createdAt: true, owner: { select: { name: true, email: true, phone: true } } } })

// Bulk update multiple shops
prisma.shop.updateMany({ where: { id: { in: ids } }, data: { status: 'Active' } })

// Bulk create activity events
prisma.shopEvent.createMany({ data: ids.map(id => ({ shopId: id, actorId: userId, action: 'BULK_STATUS_Active' })) })

// CSV export (findMany with no pagination, ordered by createdAt)
prisma.shop.findMany({ where, include: { owner: { select: { name: true, email: true, phone: true } }, _count: { select: { products: true, orders: true } } }, orderBy: { createdAt: 'desc' } })

## Pattern: Clickable KPI Filter Cards

Turn KPI cards into interactive filters using `data-filter` attributes. Clicking a card sets `window.*` filter vars and re-renders the list.

```javascript
// In HTML (card with data-filter attribute):
'<div class="kpi-card warning sm-kpi-filter" data-filter="status=Pending" style="cursor:pointer">' +
  '<div class="kpi-label">Pending</div><div class="kpi-value">' + count + '</div></div>'

// In event wiring (one handler for all KPI cards):
document.querySelectorAll('.sm-kpi-filter').forEach(function(el) {
  el.addEventListener('click', function() {
    var f = this.getAttribute('data-filter') || '';
    if (f.indexOf('status=') === 0) {
      window.smStatusFilter = f.split('=')[1];
      window.smComplianceFilter = '';  // reset other filters
    } else if (f.indexOf('compliance=') === 0) {
      window.smComplianceFilter = f.split('=')[1];
      window.smStatusFilter = '';
    }
    window.smPage = 1;
    loadPage();  // re-fetch with new filter
  });
});
```

**Key points:**
- Always reset conflicting filters when a KPI is clicked
- Use `window.*` vars so filter state persists across re-renders
- The KPI value shows total count; clicking drills into filtered subset

## Pattern: Bulk Selection with Checkbox Column

Enterprise tables need bulk select with a checkbox column, Select All, and an action bar.

### HTML Structure
```javascript
// Header checkbox:
'<th style="width:30px"><input type="checkbox" id="smSelectAll"></th>' +

// Row checkbox:
'<td><input type="checkbox" class="sm-select-row" value="' + s.id + '"></td>' +

// Bulk action bar (hidden by default, shown when selections exist):
'<div id="smBulkBar" style="display:none;padding:6px 8px;background:var(--primary);color:#fff;border-radius:5px;font-size:11px;display:flex;align-items:center">' +
  '<span id="smBulkCount">0 selected</span>' +
  '<button class="btn btn-xs" id="smBulkApprove">Approve</button>' +
  '<button class="btn btn-xs" id="smBulkSuspend">Suspend</button>' +
  '<button class="btn btn-xs" id="smBulkClear">Clear</button></div>'
```

### State Management
```javascript
var selectedIds = [];  // closure variable

// Select All:
document.getElementById('smSelectAll').addEventListener('change', function() {
  selectedIds = this.checked ? allShopIds : [];
  updateBulkBar();
});

// Individual checkbox:
document.querySelectorAll('.sm-select-row').forEach(function(cb) {
  cb.addEventListener('change', function() {
    var id = parseInt(this.value, 10);
    if (this.checked && selectedIds.indexOf(id) < 0) selectedIds.push(id);
    else selectedIds = selectedIds.filter(function(si) { return si !== id; });
    updateBulkBar();
  });
});

// Update bulk bar visibility + count:
function updateBulkBar() {
  var bar = document.getElementById('smBulkBar');
  var count = document.getElementById('smBulkCount');
  if (bar) bar.style.display = selectedIds.length ? 'flex' : 'none';
  if (count) count.textContent = selectedIds.length + ' selected';
}
```

### Bulk Action Execution
```javascript
document.getElementById('smBulkApprove').addEventListener('click', function() {
  if (selectedIds.length && confirm('Approve ' + selectedIds.length + ' shops?')) {
    Api.smBulkStatus({ shopIds: selectedIds, status: 'Active' }).then(function() {
      selectedIds = [];
      loadPage();  // re-render
    });
  }
});
```

## Pattern: Quick View Side Panel

A fixed-position side drawer that lazily loads shop data when clicked.

```javascript
// HTML: hidden side panel (inserted once in the page):
'<div id="smQuickViewPanel" style="display:none;position:fixed;top:60px;right:10px;width:340px;max-height:80vh;overflow-y:auto;background:#fff;border:1px solid var(--gray-300);border-radius:8px;box-shadow:0 4px 20px rgba(0,0,0,0.15);z-index:1000;padding:14px"></div>'

// Wire button to load data:
document.querySelectorAll('.sm-quickview-btn').forEach(function(btn) {
  btn.addEventListener('click', function() {
    var shopId = this.closest('[data-shopid]').dataset.shopid;
    var panel = document.getElementById('smQuickViewPanel');
    panel.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    panel.style.display = 'block';
    Api.smQuickView(shopId).then(function(qv) {
      panel.innerHTML = renderQuickViewHtml(qv);
      // Wire close + action buttons inside the panel
    });
  });
});
```

**Pattern requirements:**
- Close button (×) at top-right of panel
- Action buttons inside panel that navigate to workspace or change status
- Panel hides on close; re-opens with fresh data on next click

## Pattern: Distinct Count via Prisma

Prisma has no `countDistinct`. Use `findMany({distinct})` + `.length`:

```javascript
// Unique customers who ordered from a shop:
const customerCount = await prisma.order.findMany({
  where: { shopId: id },
  select: { userId: true },
  distinct: ['userId']
}).then(r => r.length);

// Unique shops with orders:
const shopCount = await prisma.order.findMany({
  select: { shopId: true },
  distinct: ['shopId']
}).then(r => r.length);
```

## Pattern: Enterprise 360° Workspace Layout

The canonical 3-column workspace layout with sidebar tabs, main content, and right-side widgets:

```javascript
// ── Layout Structure ──
'<div style="display:flex;gap:16px">' +
  // Left sidebar (160px, tab navigation)
  '<div style="width:160px;flex-shrink:0">' +
    '<div class="sm-ws-tab" data-tab="overview">&#128202; Overview</div>' +
    '<div class="sm-ws-tab" data-tab="orders">&#128722; Orders</div>' +
    // ... more tabs
  '</div>' +
  // Main content (flex:1)
  '<div class="card" style="flex:1;min-width:0" id="smWsMain">' +
    '<div class="card-header" id="smWsMainTitle">Overview</div>' +
    '<div id="smWsMainBody"></div>' +
  '</div>' +
  // Right sidebar (200px, widget cards)
  '<div style="width:200px;flex-shrink:0">' +
    '<div class="card"><!-- Health Score --></div>' +
    '<div class="card"><!-- Compliance --></div>' +
    '<div class="card"><!-- Financial --></div>' +
    '<div class="card"><!-- Risk --></div>' +
  '</div>' +
'</div>'
```

### Tab State Management
```javascript
window._smWorkspaceTab = 'overview';  // persist across re-renders

// Wire sidebar tabs:
document.querySelectorAll('.sm-ws-tab').forEach(function(el) {
  el.addEventListener('click', function() {
    window._smWorkspaceTab = this.getAttribute('data-tab');
    renderSmWorkspace(shopId, container);  // full re-render with new tab
  });
});

// Dispatch to tab renderers:
var body = document.getElementById('smWsMainBody');
if (tab === 'overview') renderWsOverview(body, data, shopId);
else if (tab === 'orders') renderWsOrders(body, data, shopId);
// ... etc
```

### Tab Renderer Pattern
Each tab is a separate function receiving the pre-fetched workspace data:

```javascript
function renderWsOverview(body, w, shopId) {
  // Access w.shop, w.orderStats, w.recentOrders, etc.
  // Render KPI grids, tables, info panels
  body.innerHTML = '...html...';
  // Wire any buttons inside the tab
}

function renderWsOrders(body, w, shopId) {
  // Full table with Order#, Customer, Items, Total, Status, Date
  body.innerHTML = '...';
}

function renderWsActivity(body, w, shopId, container) {
  // Timeline with color-coded left borders, icons, details
  body.innerHTML =
    (logs.length ? logs.map(function(l) {
      var icon = '<span style="color:var(--danger)">&#9888;</span>';
      var color = l.action.includes('VIOLATION') ? 'var(--danger)' : 'var(--primary)';
      return '<div style="border-left:3px solid ' + color + ';padding:5px 8px;margin-bottom:4px">' +
        '<div><span>' + icon + '</span> <strong>' + escapeHtml(l.action) + '</strong></div>' +
        (l.details ? '<div style="font-size:10px;color:#666">' + escapeHtml(typeof l.details === 'string' ? l.details.slice(0, 100) : '') + '</div>' : '') +
      '</div>';
    }).join('') : 'No activity yet');
}
```

### Enterprise Header (Gradient Banner)
```javascript
'<div style="display:flex;gap:12px;align-items:center;margin-bottom:16px;padding:12px 16px;' +
  'background:linear-gradient(135deg,var(--primary),var(--primary-dark));color:#fff;border-radius:8px">' +
  // Logo initial (circle with first letter)
  '<div style="width:48px;height:48px;border-radius:50%;background:rgba(255,255,255,0.2);' +
    'display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:700">' + logoLetter + '</div>' +
  // Name + subtitle
  '<div style="flex:1">' +
    '<div style="font-size:18px;font-weight:700">' + escapeHtml(name) + '</div>' +
    '<div style="font-size:11px;opacity:0.85">ID: ' + id + ' &middot; ' + ownerName + '</div>' +
  '</div>' +
  // Status badges (semi-transparent)
  '<div style="display:flex;gap:4px">' +
    '<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff">Active</span>' +
    '<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff">Approved</span>' +
  '</div>' +
  // Inline status change (CSP-safe dropdown + apply button)
  '<div style="display:flex;gap:4px">' +
    '<select id="smWsStatusSelect"><option>Active</option><option>Suspended</option></select>' +
    '<button id="smWsStatusApplyBtn">Apply</button>' +
  '</div>' +
'</div>'
```

Wire inline status change:
```javascript
document.getElementById('smWsStatusApplyBtn').addEventListener('click', function() {
  var newStatus = document.getElementById('smWsStatusSelect').value;
  Api.smUpdateStatus(shopId, { status: newStatus })
    .then(function() { renderSmWorkspace(shopId, container); });
});
```

### Right Sidebar Widget Cards
4 fixed-widget cards in the right column for at-a-glance metrics:

**Health Score** (weighted algorithm):
```javascript
var healthScore = Math.min(100, Math.round(
  (activeProducts / Math.max(1, totalProducts) * 30) +  // product activity (30pts)
  (totalOrders > 0 ? 20 : 0) +                           // has orders (20pts)
  (verifiedDocs > 0 ? 20 : 0) +                           // has verified docs (20pts)
  (status === 'Active' ? 30 : 0)                          // active status (30pts)
));
```

**Compliance Card**: Verified docs count, pending docs count, verification status badge
**Financial Card**: Wallet balance, total revenue, commission earned, refunds total (red)
**Risk Card**: Low stock (danger/warning/success badge), pending products, avg order value

### KPI Grid Sections (Overview Tab)
Organize 20+ metrics into labeled sections with mini grid layouts:

```javascript
'<div style="margin-bottom:12px">' +
  '<div style="font-size:12px;font-weight:600;color:#555;margin-bottom:6px">&#128202; Orders</div>' +
  '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(100px,1fr));gap:6px">' +
    '<div class="kpi-card"><div class="kpi-label">Total</div><div class="kpi-value">' + total + '</div></div>' +
    '<div class="kpi-card"><div class="kpi-label">Today</div><div class="kpi-value">' + today + '</div></div>' +
    '<div class="kpi-card"><div class="kpi-label">This Week</div><div class="kpi-value">' + week + '</div></div>' +
    '<div class="kpi-card"><div class="kpi-label">This Month</div><div class="kpi-value">' + month + '</div></div>' +
    '<div class="kpi-card"><div class="kpi-label">Avg Order</div><div class="kpi-value">&#8377;' + avg + '</div></div>' +
  '</div></div>'
```

Repeat for Revenue, Products, Wallet & People, Documents sections.

## Pattern: Workspace Tab Cross-Reference (Navigate to Main Section)

When a workspace tab has a "go to full section" link, use `window.smTab` + `renderShopMgmtView`:

```javascript
// In tab renderer:
'<span class="badge badge-info" id="smWsGotoCatalog">&#8594; Go to Catalog</span>'

// Wire (use setTimeout to ensure DOM exists):
setTimeout(function() {
  var el = document.getElementById('smWsGotoCatalog');
  if (el) el.addEventListener('click', function() {
    window.smTab = 'catalog';
    window.smCurrentShopId = shopId;
    renderShopMgmtView(document.getElementById('contentArea'));
  });
}, 10);
```

## Pattern: Server-Side CSV Export

For large datasets, let the backend generate and stream CSV. Frontend opens in new tab.

**Backend:**
```javascript
router.get('/export', async (req, res, next) => {
  const where = buildWhereFromQuery(req.query);
  const shops = await prisma.shop.findMany({ where, include: { owner: true, _count: { select: { products: true, orders: true } } } });
  const header = 'ID,Name,Owner,Status,Products,Orders,Created\n';
  const rows = shops.map(s =>
    s.id + ',"' + (s.name||'').replace(/"/g,'""') + '","' + (s.owner?.name||'').replace(/"/g,'""') + '",' +
    s.status + ',' + (s._count?.products||0) + ',' + (s._count?.orders||0) + ',' + (s.createdAt?.toISOString()||'')
  ).join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename=shops.csv');
  res.send(header + rows);
});
```

**Frontend:**
```javascript
// Simplest approach — open in new tab (inherits auth cookies/session):
var url = '/api/admin/shop-mgmt/export?status=' + encodeURIComponent(statusFilter);
window.open(url, '_blank');
```

## Pattern: Row Color Coding by Status

Apply background colors to table rows based on entity status for visual scan:

```javascript
function getRowColor(status) {
  return status === 'Active' ? ''
       : status === 'Pending' ? 'background:#fffbe6'   // pale yellow
       : status === 'Suspended' ? 'background:#fff0f0'  // pale red
       : status === 'Closed' ? 'background:#f5f5f5'     // pale grey
       : '';
}
// Usage: '<tr style="' + getRowColor(s.status) + '">'
```

## Pattern: Collapsible Advanced Filters Panel

Toggle additional filters with a button, preserving filter state in `window.*` vars.

```javascript
// State:
var showFilters = false;

// HTML toggle button:
'<button class="btn btn-sm btn-outline" id="smAdvFilterBtn">&#9881; Filters</button>'

// Conditional HTML (rendered only when showFilters is true):
if (showFilters) {
  html += '<div class="adv-filter-panel" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:5px;padding:8px;background:var(--gray-100);border-radius:6px">' +
    '<label>Wallet Min: <input type="number" id="smWalletMin" value="' + walletMin + '"></label>' +
    '<label>Wallet Max: <input type="number" id="smWalletMax" value="' + walletMax + '"></label>' +
    '<button class="btn btn-xs" id="smApplyAdvFilter">Apply</button></div>';
}

// Toggle handler:
document.getElementById('smAdvFilterBtn').addEventListener('click', function() {
  showFilters = !showFilters;
  window.smShowFilters = showFilters ? 'true' : '';
  loadPage();  // re-render with/without filter panel
});
```

## Pattern: Document Badges Inline in Table

Show verification status badges inline in table cells for at-a-glance compliance:

```javascript
// If shop has verified documents, render mini badges:
var docBadges = '';
(s.documents || []).forEach(function(d) {
  docBadges += '<span class="badge badge-success" style="font-size:8px;padding:1px 4px">' +
    d.type.slice(0, 6) + '</span> ';
});
// Insert docBadges into the verification cell alongside the main badge
```
```
