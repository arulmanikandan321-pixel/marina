---
name: delivery-test-engineer
description: >-
  Complete testing reference for the Delivery App — 60 E2E scenarios, soak
  tests, chaos tests, 42 unit test files (902 tests), 1 Flutter integration
  test, 26 Flutter test files (172 tests), agents, models, helpers, patterns,
  and all known quirks.
---

# Delivery Test Engineer

## Overview

Complete reference for testing the Delivery App backend and frontend. Covers:

- **60 E2E scenarios** — test-scenario-1..50 + chatbot, agent-driven, concurrent-cancellation, and more (all with real assertions)
- **Soak harness** — 3 modes (smoke/accelerated/full)
- **Chaos harness** — 5 scenarios (V3-A through V3-E)
- **42 unit test files** — 902 tests via Mocha + Chai (spec glob incl. 7 integration files)
- **26 Flutter test files** — 172 tests
- **1 Flutter integration test** — single launch smoke test (`integration_test/app_launch_test.dart`)

## Quick Start

```bash
# Prerequisites: running backend on port 3006 + seeded DB
node lib/backend/seed.js
# Start backend on port 3006 (set PORT=3006 in .env)
npm run dev

# Run a single E2E scenario
node lib/backend/tests/e2e/test-scenario-1-single.js

# Run all 60 E2E scenarios sequentially (with cleanup between each)
node lib/backend/tests/e2e/run-all-tests.js

# Run backend unit tests (Mocha + Chai)
npm run test:backend:unit

# Run Flutter tests
flutter test

# Run Flutter integration tests (single launch smoke test)
flutter test integration_test -d windows
```

## Test Architecture

### Two Modes for E2E

| Mode | Backend | Socket | When to Use |
|------|---------|--------|-------------|
| **Real** | Live on loopback-host:3006 | Real socket.io-client (auto-fallback to mock if unavailable) | Integration / full-stack flows |
| **Mock** | In-memory `MockDeliveryAPI` | `MockSocketClient` + `MockSocketServer` | Unit-level logic, resilience, no dependencies |

### Test Types Overview

| Type | Runner | Count | Location |
|------|--------|-------|----------|
| E2E (standalone) | `node` directly | 58 | `lib/backend/tests/e2e/test-scenario-*.js` |
| Unit | Mocha (`.mocharc.yml` spec glob: `tests/unit/**` + `tests/integration/**`) | 902 | `lib/backend/tests/**/*.test.js` |
| Integration | Mocha | 7 | `lib/backend/tests/integration/*.test.js` |
| Flutter widget | `flutter test` | 172 | `test/*.dart` |
| Flutter integration | `flutter test integration_test -d windows` | 1 | `integration_test/app_launch_test.dart` |
| Soak | `node --expose-gc` | 3 modes | `lib/backend/tests/e2e/soak_harness.js` |
| Chaos | `node` (requires Docker) | 5 scenarios | `lib/backend/tests/e2e/chaos_harness.js` |

### Mocha Configuration (`.mocharc.yml`)

Path: `lib/backend/.mocharc.yml`

```yaml
spec:
  - tests/unit/**/*.test.js
timeout: 5000
ui: bdd
```

- Pattern: `tests/unit/**/*.test.js` — covers both `tests/unit/` and `tests/integration/`
- Timeout: 5s per test
- Interface: BDD (describe/it)
- Run with: `npx mocha` from `lib/backend/`, or `npm run test:backend:unit` from root

### File Structure

```
tests/e2e/
├── run-all-tests.js              # Sequential runner (execSync, 300s timeout, _cleanup between)
├── _runner.js                     # Spawns server + runs all tests + kills server
├── _cleanup.js                    # DB state cleanup (assignments, delivery requests, driver state)
├── test-scenario-{N}-*.js        # 58 standalone E2E scenarios
├── helpers/
│   ├── auth.js                   # HTTP client + login + cleanup + mockAuth + ensureStock
│   ├── socket_client.js          # Real + mock socket classes
│   ├── wait_for.js               # Polling utilities
│   ├── assertions.js             # 18 assertion functions
│   ├── fault_injector.js         # Fault injection singleton
│   ├── mock_api.js               # MockDeliveryAPI in-memory backend
│   └── config.js                 # Centralised credentials + DB cleanup
├── agents/                       # Agent-based test framework (for agent-driven scenario)
│   ├── index.js                  # Exports all agents + createConnector + connectSocket
│   ├── agent.js                  # Base Agent class
│   ├── user_agent.js             # UserAgent (customer)
│   ├── shop_agent.js             # ShopAgent (shop_owner)
│   ├── driver_agent.js           # DriverAgent (driver)
│   └── connector_agent.js        # ConnectorAgent orchestrates agents
├── models/                       # Fact-emitting models (for parallel scenarios)
│   ├── index.js                  # createParallelModels + exports
│   ├── base_model.js             # BaseModel with get/post/patch
│   ├── user_model.js             # UserModel — 40+ fact methods
│   ├── shop_model.js             # ShopModel — order lifecycle facts
│   ├── driver_model.js           # DriverModel — delivery lifecycle facts
│   └── connector_model.js        # ConnectorModel — event bus + fact coordination
├── fixtures/                     # Empty — no fixtures exist
tests/unit/                       # 42 Mocha unit test files
tests/integration/                # 7 Mocha integration test files
```

## Helper API Reference

### `auth.js` — HTTP Client + Auth + Cleanup

```js
const { login, request, cleanupTestState, mockAuth, getMockUser, cleanup, ensureStock, createDeliveryAddress } = require('./helpers/auth');

// Real backend — login returns JWT token
const token = await login('customer@test.com', 'test123');

// HTTP request wrapper — 5th param = idempotency key
const res = await request('GET', '/api/products', null, token);
const res2 = await request('POST', '/api/orders', { items: [...] }, token);
const res3 = await request('POST', '/api/orders', payload, token, idemKey);

// Mock mode — mockAuth is an OBJECT with methods
mockAuth.createUser('test@test.com', 'Test', 'CUSTOMER');   // returns {id, email, name, role}
mockAuth.createShop(ownerId, 'Test Shop', {lat, lng});      // returns {id, ownerId, name, ...}
mockAuth.createDriver(userId, 'CAR');                        // returns {id, userId, vehicleType, driverState}
mockAuth.generateToken(userId, role);                        // returns JWT string
mockAuth.verifyToken(token);                                 // returns decoded payload or null
getMockUser('customer@test.com');                            // returns user or undefined
cleanup();                                                    // clears mock users map

// REAL DB cleanup — cleanupTestState() deletes test orders, carts, assignments
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
await cleanupTestState(prisma);

// Utility helpers
await ensureStock(prisma, productId, 50);                     // Ensures product has minimum stock
const addrId = await createDeliveryAddress(token);            // Creates address, returns its id
```

**Key details:**
- `request()` forwards idempotency key as `Idempotency-Key` header (5th param)
- `cleanupTestState()` does REAL DB cleanup — deletes orders, carts, delivery requests, assignments for test user emails
- `createDeliveryAddress()` dynamically creates an address and returns its ID (no more hardcoded `deliveryAddressId: 1`); calls `req.setTimeout(10000)` internally for long-running address creation
- `ensureStock()` is exported and available

### `socket_client.js` — Three Classes

```js
const { SocketClient, MockSocketClient, MockSocketServer } = require('./helpers/socket_client');

// REAL MODE — connects to server
const socket = new SocketClient('http://loopback-host:3006', jwtToken);
await socket.connect();
socket.joinRoom('shop_owner', shopId);          // emits 'join'
socket.joinOrderRoom(orderId);                  // joins order_{id}
socket.listen('event_name', (data) => {});      // register listener
socket.getEvents('event_name');                 // get event log
socket.disconnect();
socket.cleanup();                                   // clears all listeners and intervals

// MOCK MODE — in-process EventEmitter
const socketServer = new MockSocketServer(authService);
const client = new MockSocketClient(authService);
socketServer.registerClient(client);
await client.connect(token);
client.simulateIncoming('event_name', data);   // inject event — WORKS in MockSocketClient
client.getEvents('event_name');                // read logged events
socketServer.broadcast(event, data, roomFilter); // emit to all or specific room
socketServer.emitToRoom(room, event, data);    // room-specific emit
```

**Socket mock fallback behavior:** If `socket.io-client` npm package is not installed, `SocketClient.connect()` resolves with `connected=true` but no real connection or events arrive. A warning is logged. The `simulateIncoming()` method is available on `MockSocketClient`.

### `wait_for.js` — Polling

```js
const { waitFor, waitForCondition, waitForOrderStatus, waitForDeliveryRequest, waitForSocketEvent, wait } = require('./helpers/wait_for');

// Generic poll — condition function called every interval until truthy or timeout
await waitFor(() => someCondition, 5000, 200);   // timeout=5s, interval=200ms

// With options object (trueVal/falseVal semantics)
await waitForCondition(() => result, { timeout: 5000, interval: 200, trueVal: 'ok' });

// Domain-specific
await waitForOrderStatus(api, orderId, 'DELIVERED', 10000);
await waitForDeliveryRequest(api, orderId, 10000);
await waitForSocketEvent(socketClient, 'driver_offer_window', 5000);

// Simple delay
await wait(1000);
```

All throw on timeout with descriptive errors.

### `assertions.js` — 18 Assertion Functions

All print `✅ PASS:` / `❌ FAIL:` markers. All throw on failure — including the 5 previously-silent functions now hardened to throw.

```js
const {
  assertEqual(actual, expected, msg),                // strictEqual (===)
  assertExists(value, msg),                           // not null/undefined
  assertIncludes(actual, expected, msg),              // JSON.stringify includes
  assertGreaterThan(actual, expected, msg),           // >
  assertTrue(value, msg),
  assertFalse(value, msg),                            // now performs proper falsy check and THROWS
  assertDeepEqual(actual, expected, msg),             // deepStrictEqual
  assertPricingSnapshotImmutability(snapshot),         // 6 required fields: itemTotal, estimatedDelivery, platformFee, packageFee, gstFee, pricingVersion
  assertOrderGroupInvariant(orderGroup, state),        // status match check — now THROWS instead of silent pass
  assertDeliveryRequestValid(request),                 // has id, driverId, orderIds, PENDING — now THROWS
  assertPRE_MATCHState(orderGroup),                    // deliveryEstimateConfidence check — now THROWS
  assertREGIONState(deliveryRequest),                  // region state validation
  assertADMIN_QUEUEState(recovery, trigger?),          // recovery record + trigger check (TIMEOUT or REJECTED)
  assertInvoiceExists(invoice),                        // has id, warns if PENDING — now THROWS instead of warn-only
  assertSettlementValid(settlement),                   // has orderId
  assertNoDuplicateAssignments(orderId, requests),     // max 1 match
  assertDriverCompensationCorrect(order, expectedFee), // ±0.01 tolerance
  assertRouteWithinThreshold(distance, km),            // distance <= threshold
} = require('./helpers/assertions');
```

### `mock_api.js` — MockDeliveryAPI

Complete in-memory delivery simulation. Tracks `orderGroups`, `orders`, `deliveryRequests`, `invoices`, `settlements`, `shops`, `products`, `users`.

```js
const { MockDeliveryAPI } = require('./helpers/mock_api');
const api = new MockDeliveryAPI();

// Wire socket events
api.setBroadcastCallback((event, data) => {
  // 'order_created' => emits 'new_shop_order' etc.
  socketServer.broadcast(event, data);
});

// Core operations
const { orderGroup, orders } = await api.createOrder(customerId, items, paymentMethod, address);
const updated = await api.updateOrderStatus(orderId, 'PREPARING');
const { request, orders, invoice, settlement } = await api.acceptDeliveryRequest(requestId, driverId);
const deliveryReq = api.getDeliveryRequest(orderId);
const route = await api.calculateRoute(orders);  // Haversine-based

// Cleanup
api.cleanup();  // Clears all maps
```

### `fault_injector.js` — Singleton

⚠️ **In-process only** — does NOT actually communicate with the backend. Sets internal flags that the test code reads.

```js
const { faultInjector } = require('./helpers/fault_injector');

faultInjector.disconnectSocket(socketClient);        // calls .disconnect()
faultInjector.killWorker();                           // sets flag
faultInjector.injectLatency('operation', 500);        // records injection
faultInjector.dropRequest('operation');
faultInjector.rejectRequest('operation', 500);
faultInjector.simulateNetworkPartition(3000);
faultInjector.enableDuplicateRequests(0.1);
faultInjector.delaySocket(2000);
faultInjector.injectTimeout('operation', 5000);
faultInjector.injectErrorRate(0.1);
faultInjector.corruptPayload('operation');
faultInjector.delayWebhook(1000);
faultInjector.dropTelemetry();

faultInjector.shouldInjectFault('operation');         // returns type or null
faultInjector.getFaultFor('operation');               // returns injection object
faultInjector.isActive('networkPartition');            // boolean
faultInjector.isNetworkPartitioned();                  // checks time window
faultInjector.hasInjection('operation');
faultInjector.clearInjection('operation');
faultInjector.resume();                                // clears ALL faults
```

FaultInjector extends EventEmitter — listen for `'fault_injected'` and `'faults_cleared'` events.

### `config.js` — Centralised Configuration

```js
const { CREDENTIALS, getAdminToken, cleanupDB, disconnectDB, DB } = require('./helpers/config');

CREDENTIALS.user    // { email: 'customer@test.com', password: 'test123' }
CREDENTIALS.shop    // { email: 'shop@test.com', password: 'test123' }
CREDENTIALS.driver  // { email: 'driver@test.com', password: 'test123' }
CREDENTIALS.admin   // { email: 'admin@delivery.com', password: 'admin123' }

const adminToken = await getAdminToken();     // Cached — only logs in once
await cleanupDB();                             // Full DB cleanup (risk profiles, sessions, orders)
await disconnectDB();
```

## Agent Framework

The agents/ directory provides a coroutine-based framework for agent-driven tests.

### Agent Classes

```js
const { ConnectorAgent, UserAgent, ShopAgent, DriverAgent, createConnector, connectSocket } = require('./agents/index');

// Create the connector
const connector = createConnector();     // registers user, shop, driver agents

// Authenticate all agents
await connector.authenticateAll();

// Access individual agents
connector.user()    // UserAgent instance
connector.shop()    // ShopAgent instance
connector.driver()  // DriverAgent instance

// Signal-driven pattern — agent waits for signal, performs action, reports fact
const connector = createConnector();
connector.user().authenticate('customer@test.com', 'test123');
connector.shop().authenticate('shop@test.com', 'test123');

// Agent coroutines run in Promise.all
// Connector sends signals, agents await signals, report facts back
await connector.signalAndWait('user', 'BROWSE', 'ADDRESS_CREATED');

// Wait for facts
await connector.awaitFact('ORDER_PLACED', 15000);

// Assert facts
connector.assertFact('ORDER_PLACED', f => f.payload.orderId, 'Order was placed');

// Print timeline of all facts
connector.printTimeline();

// Print errors
connector.printErrors();
```

### Agent Methods

| Agent | Methods |
|-------|---------|
| **UserAgent** | `authenticate(email, pw)`, `createAddress()`, `browseProducts()`, `pickProduct(condition?)`, `syncCart(items?)`, `createOrder(payload?)`, `getOrderGroup(id?)`, `getOrder(id?)`, `regenerateOtp(orderId?)` |
| **ShopAgent** | `authenticate(email, pw)`, `getProfile()`, `acceptOrder(orderId)`, `prepareOrder(orderId)`, `markReady(orderId)`, `rejectOrder(orderId)`, `getDashboard()`, `getProducts()`, `listenForOrder(socket?)` |
| **DriverAgent** | `authenticate(email, pw)`, `getProfile()`, `setAvailability(bool)`, `updateLocation(lat, lng)`, `acceptOffer(deliveryRequestId)`, `goOutForDelivery(orderId)`, `verifyOtp(orderId, otp)`, `getEarnings()`, `getOrders()`, `listenForOffer(socket?)` |
| **ConnectorAgent** | `register(name, agent)`, `user()`, `driver()`, `shop()`, `onFact(fn)`, `awaitFact(type, timeoutMs)`, `signalAndWait(agent, signal, fact?, payload?, timeoutMs)`, `authenticateAll(creds?)`, `adminAssign(orderId, driverId)`, `adminCancel(orderId)`, `factsByAgent(name)`, `factsByType(type)`, `lastFact(type)`, `printTimeline()`, `printErrors()`, `assertFact(type, condition, label)` |

### Base Agent (agent.js)

```js
class Agent {
  constructor(role, label)   // role + label for identification
  async authenticate(email, password)  // login, store token
  async get(path) / post(path, body) / patch(path, body)  // HTTP helpers
  signal(type, payload)      // called by connector
  async waitForSignal(timeoutMs)  // blocks until signal arrives
  onFact(fn)                 // register fact listener
  _reportFact(type, payload) // emit fact to connector
}
```

## Model Framework

The models/ directory provides fact-emitting page-object-style models for parallel coordinated scenarios.

### Model Classes

```js
const { createParallelModels, UserModel, ShopModel, DriverModel, ConnectorModel } = require('./models/index');

// Create the connector model
const connector = createParallelModels();   // registers user, shop, driver models

// Authenticate all
await connector.authenticateAll();

// Run full comprehensive flows
await connector.user().runAllFacts();        // 40+ facts
await connector.shop().runAllFacts();        // 13 facts
await connector.driver().runAllFacts(token); // 15 facts

// Access fact log
connector.facts();                           // all facts
connector.lastFact('ORDER_PLACED');          // last fact of type
connector.factsByAgent('user');             // filter by agent
connector.factsByType('ORDER_PLACED');      // filter by type
await connector.awaitFact('SHOP_ALL_FACTS_DONE', 45000);  // wait for fact
```

### UserModel Facts (40+)

| Method | Fact Type | Description |
|--------|-----------|-------------|
| `login(email, pw)` | AUTHENTICATED | Login with credentials |
| `fetchProfile()` | PROFILE | Get user profile |
| `createAddress()` | ADDRESS_CREATED | Create delivery address |
| `browseAndPick()` | PRODUCT_PICKED | Browse and pick a product |
| `searchProducts(query?)` | SEARCH_DONE | Search products |
| `fetchCategories()` | CATEGORIES | Get categories |
| `fetchRecommendations()` | RECOMMENDATIONS | Get recommendations |
| `syncCart()` | CART_SYNCED | Sync cart |
| `fetchPromos()` | PROMOS | Get promos |
| `rejectEmptyOrder()` | EMPTY_ORDER_REJECTED | Empty order rejected |
| `rejectInvalidProduct()` | INVALID_PRODUCT_REJECTED | Invalid product rejected |
| `placeOrder()` | ORDER_PLACED | Place order |
| `waitForFulfillment()` | FULFILLED | Wait for order acceptance |
| `waitForDriver()` | DRIVER_DONE_RECEIVED | Wait for driver |
| `waitForDelivery()` | DELIVERED | Wait for delivery |
| `cancelOrder()` | ORDER_CANCELLED | Cancel order |
| `checkOtp()` | OTP_CHECKED | Check OTP exists |
| `regenerateOtp()` | OTP_REGENERATED | Regenerate OTP |
| `rejectWrongOtp()` | WRONG_OTP_REJECTED | Wrong OTP rejected |
| `verifySnapshot()` | SNAPSHOT | Check pricing snapshot |
| `fetchMyOrders()` | MY_ORDERS | Get my orders |
| `exportOrders()` | ORDERS_EXPORTED | Export orders CSV |
| `rejectNoToken()` | NO_TOKEN_REJECTED | No-token request rejected |
| `rejectFakeToken()` | FAKE_TOKEN_REJECTED | Fake token rejected |
| `checkRbacDriverEndpoint()` | RBAC_DRIVER_BLOCKED | Driver RBAC check |
| `checkRbacAdminEndpoint()` | RBAC_ADMIN_BLOCKED | Admin RBAC check |
| `toggleFavorite()` | FAVORITE_ADDED | Toggle favorite |
| `fetchNotifications()` | NOTIFICATIONS | Get notifications |
| `fetchWallet()` | WALLET | Get wallet balance |
| `runAllFacts()` | USER_ALL_FACTS_DONE | Run all user facts |

### ShopModel Facts (13)

| Method | Fact Type | Description |
|--------|-----------|-------------|
| `login(email, pw)` | AUTHENTICATED | Login |
| `fetchProfile()` | SHOP_PROFILE | Get shop profile |
| `fetchProducts()` | SHOP_PRODUCTS | Get products |
| `waitForOrder()` | ORDER_DETECTED | Detect USER's order |
| `acceptOrder()` | ORDER_ACCEPTED | Accept order |
| `prepareOrder()` | ORDER_PREPARING | Prepare order |
| `markReady()` | ORDER_READY | Mark ready |
| `rejectOrder()` | ORDER_REJECTED | Reject order (expects 422 at ready stage) |
| `fetchDashboard()` | SHOP_DASHBOARD | Get shop dashboard |
| `fetchDeliveryRules()` | DELIVERY_RULES | Get delivery rules |
| `runAllFacts()` | SHOP_ALL_FACTS_DONE | Run all shop facts |

### DriverModel Facts (15)

| Method | Fact Type | Description |
|--------|-----------|-------------|
| `login(email, pw)` | AUTHENTICATED | Login |
| `fetchProfile()` | DRIVER_PROFILE | Get driver profile |
| `setAvailable()` | AVAILABLE | Set available |
| `setOffline()` | AVAILABILITY_OFFLINE | Set offline |
| `updateLocation(lat, lng)` | LOCATION_UPDATED | Update location |
| `waitForReadyOrder()` | ORDER_READY_DETECTED | Wait for shop ready |
| `waitForAdminAssign(token)` | ADMIN_ASSIGNED | Admin-assign driver |
| `goOutForDelivery()` | OUT_FOR_DELIVERY | Go out for delivery |
| `fetchOtp()` | OTP_FETCHED | Fetch delivery OTP |
| `rejectWrongOtp()` | WRONG_OTP_REJECTED | Wrong OTP rejected |
| `verifyOtp()` | OTP_VERIFIED | Verify OTP |
| `fetchEarnings()` | EARNINGS | Get earnings |
| `fetchMyOrders()` | DRIVER_ORDERS | Get my orders |
| `runAllFacts(token)` | DRIVER_ALL_FACTS_DONE | Run all driver facts |

## Scenario Patterns

### Real Backend Pattern (most scenarios)

```js
require('dotenv').config();
const { login, request, cleanupTestState, createDeliveryAddress } = require('./helpers/auth');
const { SocketClient } = require('./helpers/socket_client');
const { waitFor } = require('./helpers/wait_for');
const { assertEqual, assertExists } = require('./helpers/assertions');

const BASE_URL = 'http://loopback-host:3006';

async function runE2E() {
  try {
    const { PrismaClient } = require('@prisma/client');
    const prisma = new PrismaClient();
    await cleanupTestState(prisma);
    await prisma.$disconnect();

    const customerToken = await login('customer@test.com', 'test123');
    const shopToken = await login('shop@test.com', 'test123');
    const driverToken = await login('driver@test.com', 'test123');
    const adminToken = await login('admin@delivery.com', 'admin123');

    const deliveryAddrId = await createDeliveryAddress(customerToken);

    const productsRes = await request('GET', '/api/products', null, customerToken);
    const productId = productsRes.data[0].id;
    const shopId = productsRes.data[0].shopId;

    const socket = new SocketClient(BASE_URL, shopToken);
    await socket.connect();
    socket.joinRoom('shop_owner', shopId);

    const order = await request('POST', '/api/orders', {
      shopId, items: [{ productId, quantity: 1, shopId }],
      deliveryAddressId: deliveryAddrId,
      paymentMethod: 'COD'
    }, customerToken);
    await waitFor(() => socket.getEvents('new_shop_order').length > 0, 5000);

    assertExists(order.orderGroup.id, "Order group created");
    process.exit(0);
  } catch (error) {
    console.error("FAILED", error);
    process.exit(1);
  }
}
runE2E();
```

### Mock API Pattern (a few scenarios)

```js
const { MockDeliveryAPI } = require('./helpers/mock_api');
const { MockSocketClient, MockSocketServer } = require('./helpers/socket_client');
const { waitFor, waitForOrderStatus } = require('./helpers/wait_for');
const { assertEqual } = require('./helpers/assertions');

const authService = require('./helpers/auth').mockAuth;

async function runE2E() {
  const api = new MockDeliveryAPI();
  const socketServer = new MockSocketServer(authService);
  api.setBroadcastCallback((event, data) => socketServer.broadcast(event, data));

  const socket = new MockSocketClient(authService);
  socketServer.registerClient(socket);
  await socket.connect('mock-token');
  socket.joinRoom('driver', 1);

  const { orderGroup, orders } = await api.createOrder('cust-1', [{...}]);
  let updated = await api.updateOrderStatus(orders[0].id, 'PREPARING');
  updated = await api.updateOrderStatus(orders[0].id, 'READY_FOR_PICKUP');
  const request = await api.getDeliveryRequest(orders[0].id);
  const result = await api.acceptDeliveryRequest(request.id, 'driver-1');

  assertEqual(result.orders[0].status, 'ASSIGNED');
  api.cleanup();
  process.exit(0);
}
runE2E();
```

### Agent-Driven Pattern (test-scenario-agent-driven.js)

```js
const { createConnector, connectSocket } = require('./agents/index');

async function runE2E() {
  const connector = createConnector();
  await connector.authenticateAll();

  // User coroutine
  async function userLoop(agent) {
    while (true) {
      const signal = await agent.waitForSignal();
      switch (signal.type) {
        case 'BROWSE':
          await agent.createAddress();
          await agent.browseProducts();
          await agent.pickProduct();
          break;
        case 'ORDER':
          await agent.createOrder();
          break;
        // ... more signals
      }
    }
  }

  // Run all coroutines in parallel
  await Promise.all([
    userLoop(connector.user()),
    shopLoop(connector.shop()),
    driverLoop(connector.driver())
  ]);
}
```

## Test Data

### Seeded Users (created by `node lib/backend/seed.js`)

| Email | Password | Role |
|-------|----------|------|
| `admin@delivery.com` | `admin123` | MASTER_ADMIN (level 100) |
| `customer@test.com` | `test123` | CUSTOMER |
| `shop@test.com` | `test123` | SHOP_OWNER |
| `driver@test.com` | `test123` | DELIVERY |

### Additional Test Emails Used Across Scenarios

Scenarios also use dynamically created emails (`e2e-{timestamp}@test.com`) for registration flows in scenarios 14, 25, and edge cases.

### Geolocation Assumptions

- Shop: ~`(10.01, 10.01)`
- Customer address: ~`(10.05, 10.05)`
- Driver proximity: updated to `(10.01, 10.01)` via Prisma before tests

## Scenario Catalog — All 60 E2E Scenarios

| # | File | Name | Mode | Focus |
|---|------|------|------|-------|
| 1 | `test-scenario-1-single.js` | Single shop + driver | Real | Full happy path |
| 2 | `test-scenario-2-multishop.js` | Multi-shop + single driver | Mock | Batch assignment |
| 3 | `test-scenario-3-multidriver.js` | Multi-driver | Mock | Split across drivers |
| 3b | `test-scenario-3b-route-threshold.js` | Route threshold | Mock | Distance validation |
| 4 | `test-scenario-4-fallback.js` | Fallback | Mock | NEAREST → REGION → ADMIN_QUEUE |
| 5 | `test-scenario-5-shop-rejects.js` | Shop rejects | Real | Rejection flows |
| 6 | `test-scenario-6-recovery.js` | Recovery | Both | Socket disconnect, worker crash, poll recovery |
| 6a | `test-scenario-6a-shop-preparing.js` | Shop preparing | Real | Preparation flow |
| 7 | `test-scenario-7-duplicate-checkout.js` | Duplicate checkout | Mock | Idempotency |
| 7a | `test-scenario-7a-shop-delay.js` | Shop delay | Mock | Timing |
| 7b | `test-scenario-7b-duplicate-driver.js` | Duplicate driver | Mock | Concurrency safety |
| 8 | `test-scenario-8-driver-waiting.js` | Driver waiting | Real | Driver idle state |
| 8b | `test-scenario-8b-driver-timeout.js` | Driver timeout | Mock | Timeout handling |
| 9 | `test-scenario-9-driver-rejects.js` | Driver rejects | Real | Re-queue after reject |
| 10 | `test-scenario-10-delivery-exceptions.js` | Delivery exceptions | Real | Edge cases |
| 11 | `test-scenario-11-otp-edge-cases.js` | OTP edge cases | Real | OTP lifecycle |
| 12 | `test-scenario-12-driver-availability.js` | Driver availability | Real | Toggle + auto-assign |
| 13 | `test-scenario-13-customer-cancellation.js` | Customer cancellation | Real | Full cancel flow |
| 14 | `test-scenario-14-auth-lifecycle.js` | Auth lifecycle | Real | Register→Login→Refresh→Logout |
| 15 | `test-scenario-15-order-edge-cases.js` | Order edge cases | Real | Various stock/status |
| 16 | `test-scenario-16-user-profile-address.js` | User profile + address | Real | CRUD addresses |
| 17 | `test-scenario-17-driver-earnings-ratings.js` | Driver earnings/ratings | Real | Financial |
| 18 | `test-scenario-18-shop-catalog-admin.js` | Shop catalog admin | Real | Admin catalog |
| 19 | `test-scenario-19-security-rbac.js` | Security/RBAC | Real | Permission enforcement |
| 20 | `test-scenario-20-concurrency-idempotency.js` | Concurrency/idempotency | Real | Idempotency keys |
| 21 | `test-scenario-21-data-integrity-snapshots.js` | Data integrity snapshots | Real | Pricing snapshot verification |
| 22 | `test-scenario-22-search-discovery.js` | Search discovery | Real | Text search |
| 23 | `test-scenario-23-socket-advanced.js` | Socket advanced | Real | Reconnection |
| 24 | `test-scenario-24-promo-loyalty-rewards.js` | Promo/loyalty/rewards | Real | Full promo flow |
| 25 | `test-scenario-25-comprehensive-flow.js` | Comprehensive flow | Real | 10-phase mega test |
| 26 | `test-scenario-26-finance-and-charges.js` | Finance and charges | Real | 10-phase financial deep-dive |
| 27 | `test-scenario-27-subscription-lifecycle.js` | Subscription lifecycle | Real | Subscription CRUD |
| 28 | `test-scenario-28-loyalty-redeem-promo.js` | Loyalty redeem/promo | Real | Loyalty + promo |
| 29 | `test-scenario-29-admin-security-rbac.js` | Admin security/RBAC | Real | Admin security |
| 30 | `test-scenario-30-catalog-admin-templates.js` | Catalog admin templates | Real | Enterprise catalog |
| 31 | `test-scenario-31-email-campaigns.js` | Email campaigns | Real | Email system |
| 32 | `test-scenario-32-admin-finance.js` | Admin finance | Real | Refund/withdrawal/settlement/analytics — 7 flows |
| 33 | `test-scenario-33-admin-shop-mgmt.js` | Admin shop management | Real | Shop listing/detail/management |
| 34 | `test-scenario-34-favorites-reviews-wallet.js` | Favorites, reviews & wallet | Real | Social + financial |
| 35 | `test-scenario-35-comprehensive-finance.js` | Comprehensive finance | Real | GST/Fees/Cancellation/Invoice/Reconciliation |
| 36 | `test-scenario-36-comprehensive-finance-flow.js` | Comprehensive finance flow | Real | 5 products/8 phases/wallet reconciliation |
| 37 | `test-scenario-37-admin-wallet.js` | Admin wallet | Real | Wallet admin operations |
| 38 | `test-scenario-38-admin-inventory.js` | Admin inventory | Real | Inventory management |
| 39 | `test-scenario-39-admin-driver-ops.js` | Admin driver ops | Real | Driver operations (slow — many admin calls) |
| 40 | `test-scenario-40-admin-crm.js` | Admin CRM | Real | CRM flows (slow) |
| 41 | `test-scenario-41-admin-notifications.js` | Admin notifications | Real | Notification flows (slow) |
| 41c | `test-scenario-41-concurrent-cancellation.js` | Concurrent cancellation | Real | Race-condition cancellation |
| 42 | `test-scenario-42-multi-shop-partial-refund.js` | Multi-shop partial refund | Real | Multi-shop geofence + refunds |
| 43 | `test-scenario-43-concurrent-inventory-reserve.js` | Concurrent inventory reserve | Real | Inventory race atomicity |
| 44 | `test-scenario-44-refresh-token-rotation.js` | Refresh token rotation | Real | Rotation + replay detection |
| 45 | `test-scenario-45-admin-otp-login.js` | Admin OTP login | Real | Admin 2FA OTP |
| 46 | `test-scenario-46-shop-balance-threshold.js` | Shop balance threshold | Real | Negative threshold + deduction |
| 47 | `test-scenario-47-pagination-shape.js` | Pagination shape | Real | Response shape contract |
| 48 | `test-scenario-48-rate-limiter-walls.js` | Rate limiter walls | Real | 200/hr login limit + admin OTP |
| 49 | `test-scenario-49-wallet-reconciliation.js` | Wallet reconciliation | Real | Order+wallet+settlement numbers |
| 50 | `test-scenario-50-zones.js` | Zones | Real | Zone CRUD + geo-resolution + pricing |
| — | `test-scenario-chatbot.js` | Chatbot | Real | Support chatbot (551 lines) |
| — | `test-scenario-agent-driven.js` | Agent-driven | Real | Signal-based agent coroutines (283 lines) |

## Soak Tests

Three modes, specified as CLI arg:

```bash
cd lib/backend
node --expose-gc tests/e2e/soak_harness.js smoke           # 30 min, 10 req/s
node --expose-gc tests/e2e/soak_harness.js accelerated     # 4 hr, 50 req/s
node --expose-gc tests/e2e/soak_harness.js full            # 24 hr, 20 req/s
```

### Traffic Mix (weighted)

| % | Type |
|---|------|
| 35 | Health check (customer tracking) |
| 25 | Health check (driver heartbeat) |
| 15 | Admin observability |
| 15 | Order creation |
| 10 | Driver pending requests |

### Auto-Abort Thresholds

| Metric | Threshold |
|--------|-----------|
| RSS memory drift | >25% |
| Event loop lag | >500ms |
| DB wait time | >2s |
| 5xx error rate | >2% |

Reports written to `reports/load/soak_{mode}.json` and `soak_summary_{mode}.md`.

## Chaos Tests

Requires Docker socket access. Uses `DockerInjector` + `LatencyInjector`.

```bash
cd lib/backend
node tests/chaos_harness.js          # Runs all 5 scenarios
```

### Chaos Scenarios

| ID | Name | Method |
|----|------|--------|
| V3-A | JWT Revocation | Token verification |
| V3-B | Postgres Disconnect | Docker network disconnect/reconnect |
| V3-C | Node Restart | SIGTERM + readiness poll |
| V3-D | Combined Fault | Node restart + DB disconnect sequence |
| V3-E | Slow Database | Toxiproxy 2000ms+500ms jitter or `tc qdisc` |

Reports written to `tests/reports/chaos_results_{ts}.json` etc.

## Unit Tests — 42 Files, 902 Tests

Run via `npm run test:backend:unit` or `npx mocha` from `lib/backend/`.

| File | Tests | Covers |
|------|-------|--------|
| `auth.middleware.test.js` | 8 | JWT verify, authenticateToken, optionalAuthenticateToken, algorithm whitelist, missing header, expired tokens |
| `cancellation.test.js` | 23 | Customer cancellation matrix, proportional capping, status transitions, wallet updates |
| `circuit_breaker.test.js` | 9 | Open/closed/half-open states, threshold-based tripping, recovery timeout, priority classification, memory pressure, event loop lag |
| `finance.test.js` | 13 | Fee calculation, GST breakdown, platform fee, delivery fee, settlement accuracy |
| `idempotency.test.js` | 5 | Idempotency-Key header handling, duplicate detection, response caching |
| `knowledge-chunking.test.js` | 5 | Text splitting, chunk size limits, overlap handling |
| `order-state-machine.test.js` | 23 | Status transition validation, invalid transitions, stage-specific rules |
| `partial-cancellation.test.js` | 7 | Per-item cancellation, shop refund obligation, lost commission, stock restoration |
| `payment-gateway.test.js` | 14 | Cashfree/Razorpay webhook verification, HMAC-SHA256, signature validation, rawBody type safety |
| `permissions.test.js` | 20 | ROLES constants (22), HIERARCHY levels (0-100), PERMISSIONS map, can() function, wildcard `['*']` check |
| `pricing.test.js` | 21 | Pricing snapshot generation, 6 required fields, price locking, item total, GST calculation |
| `risk.middleware.test.js` | 8 | ALLOW/BLOCK decisions, error propagation, guest user handling, IP-based rate limiting, device fingerprint, velocity checks |
| `route-planner.test.js` | 9 | Haversine distance, NEAREST/REGION thresholds, multi-stop route optimization |
| `shop-balance.test.js` | 15 | Shop.walletBalance operations, hold/release, balance reconciliation |
| `shop-cancellation.test.js` | 19 | Shop-initiated cancellation, shop penalty calculation, driver compensation clawback |
| `zone.test.js` | 47 | Zone geometry (haversine, pointInPolygon, GeoJSON), CRUD, shop/driver assignment, customer geo-resolution, pricing/capacity CRUD, exception lifecycle, stats/analytics |
| `distributed-lock.test.js` | 11 | Lock acquire/release, Redis fail-closed, concurrent lock |
| `inventory-reservation.test.js` | 9 | Reserve/release, atomicity, rollback |
| `auth-refresh-rotation.test.js` | 13 | Concurrent refresh, replay, token lifecycle |
| `fee-distribution.test.js` | 18 | Penny-split, grossAmount, per-product GST |
| `financial-policy-store.test.js` | 10 | Kv-store CRUD, transaction scoping |
| `cancellation-matrix.test.js` | 22 | Per-stage refunds, idempotent settlements |
| `auth-otp.test.js` | 11 | OTP lifecycle, expiry, lockout |
| `auth.test.js`, `admin-route-coverage.test.js`, `kv-store.test.js`, `wallet.test.js` + more | — | Auth flows, admin route coverage, KV store, wallet (remaining files) |

### Cross-Reference: Which Unit Test Covers Which Service

| Service / Module | Unit Test File |
|-----------------|---------------|
| `middleware/auth.middleware.js` | `auth.middleware.test.js` |
| `services/cancellation.service.js` | `cancellation.test.js` |
| `utils/circuit_breaker.js` | `circuit_breaker.test.js` |
| `services/finance.service.js` | `finance.test.js` |
| `middleware/idempotency.middleware.js` | `idempotency.test.js` |
| `services/knowledge-chunking.service.js` | `knowledge-chunking.test.js` |
| `services/order-state-machine.service.js` | `order-state-machine.test.js` |
| `services/partial-cancellation.service.js` | `partial-cancellation.test.js` |
| `services/payment-gateway.service.js` | `payment-gateway.test.js` |
| `config/permissions.js` | `permissions.test.js` |
| `services/pricing.service.js` | `pricing.test.js` |
| `middleware/risk.middleware.js` | `risk.middleware.test.js` |
| `services/route-planner.service.js` | `route-planner.test.js` |
| `services/shop-balance.service.js` | `shop-balance.test.js` |
| `services/shop-cancellation.service.js` | `shop-cancellation.test.js` |

## Integration Tests — 4 Files

Run with `npx mocha tests/integration/*.test.js` from `lib/backend/`.

| File | Lines | Focus |
|------|-------|-------|
| `auth-rbac.test.js` | 206 | JWT validation, token expiry, algorithm whitelist, role hierarchy, permission chains, password policy validation using production regex from auth controller |
| `inventory-reservation.test.js` | — | Concurrent stock reservation, oversell prevention, rollback |
| `order-lifecycle.test.js` | — | Full order lifecycle through Prisma, status transitions, event emission |
| `revenue-forecast.test.js` | — | Revenue projection calculations, trend analysis |

## Flutter Tests — 26 Files, 172 Tests

Run via `flutter test`.

| File | Tests | Focus |
|------|-------|-------|
| `cart_item_model_test.dart` | 6 | CartItem model serialization/deserialization, toJson/fromJson |
| `app_button_widget_test.dart` | 5 | AppButton widget rendering, tap callback, disabled state |
| `dotted_divider_widget_test.dart` | 2 | DottedDivider widget rendering |
| `license_status_badge_test.dart` | 5 | LicenseStatusBadge widget color/icon based on status |
| `analytics_test.dart` | 5 | Analytics event tracking, event properties |
| `state_views_test.dart` | 21 | All 11 state widgets |
| `zone_screens_test.dart` | 11 | ZoneListScreen + ZoneDashboardScreen (loading/empty/data/error) |
| `admin_new_screens_test.dart` | — | Admin new screens |
| `admin_screens_test.dart` | — | Admin screens |
| `admin_orders_test.dart` | — | Admin orders screen |
| `customer_cart_screen_test.dart` | — | Customer cart screen |
| `delivery_kms_screen_test.dart` | — | Delivery KMS screen |
| `driver_active_delivery_pure_test.dart` | — | Driver active delivery pure logic |
| `driver_delivery_coordinator_test.dart` | — | Driver delivery coordinator |
| `driver_dispatch_coordinator_test.dart` | — | Driver dispatch coordinator |
| `driver_dispatch_poll_test.dart` | — | Driver dispatch poll |
| `driver_documents_screen_test.dart` | — | Driver documents screen |
| `driver_home_screen_test.dart` | — | Driver home screen |
| `driver_registration_screen_test.dart` | — | Driver registration screen |
| `enterprise_design_system_test.dart` | — | Enterprise design system components |
| `shop_promotions_screen_test.dart` | — | Shop promotions screen |
| `shop_registration_screen_test.dart` | — | Shop registration screen |
| `state_machine_test.dart` | — | State machine transitions |
| `widget_test.dart` | — | Basic widget smoke test |

## Flutter Integration Tests — 1 File (Launch Smoke Test)

Run via `flutter test integration_test -d windows`.

> **IMPORTANT:** Only ONE integration test file exists (`integration_test/app_launch_test.dart`), and this is deliberate. Running multiple integration_test files sequentially on Windows desktop triggers a Flutter tool bug — tests 2+ fail to load with `Unable to start the app on the device` / `log reader stopped unexpectedly`, even though each passes individually. A single-file smoke test avoids relaunching the app binary multiple times per invocation.

| File | Focus |
|------|-------|
| `app_launch_test.dart` | Verifies the app builds, launches, and renders its startup (Splash) screen. Bounded 20×250ms pump loop (NOT `pumpAndSettle` — the Splash spinner never settles). Assert `find.byType(MaterialApp)` |

## Runners

### run-all-tests.js

Sequential runner for all 60 E2E scenarios:

```js
node lib/backend/tests/e2e/run-all-tests.js
```

Features:
- Filters files by `test-scenario-*.js` pattern
- Runs each with `execSync` (300s timeout per scenario)
- Calls `_cleanup.js` between every scenario for full state reset
- Reports pass/fail/total summary
- Exits code 1 if any scenario fails

### _runner.js

Full-stack runner that spawns server + runs tests + kills server:

```js
node lib/backend/tests/e2e/_runner.js
```

Features:
- Spawns server on E2E_PORT (default 3006)
- Waits for "running on port" log
- Pre-runs cleanup of assignments/delivery requests/driver state
- Runs all test-scenario-*.js files with JWT_SECRET/REFRESH_SECRET set
- Cleans DB between each test
- Kills server and reports summary

### _cleanup.js

Quick DB state reset (used between scenarios):

```js
node lib/backend/tests/e2e/_cleanup.js
```

Resets:
- All `AssignmentCase` records deleted
- All `DeliveryRequest` records deleted
- All `DeliveryAssignment` records deleted
- All drivers set to `AVAILABLE` with fresh `lastSeenAt`
- Stuck orders (DRIVER_ASSIGNED/ASSIGNED/ON_THE_WAY/OUT_FOR_DELIVERY) reset to PREPARING with null deliveryPersonId

## Known Implementation Details

### `cleanupTestState()` — Now Functional

`cleanupTestState(prisma)` is NOT a no-op. It performs real DB cleanup:

1. Resets delivery state (deletes delivery requests, assignments, assignment cases)
2. Resets driver state to AVAILABLE
3. Resets stuck orders to PREPARING
4. Cleans up test user data: deletes assignmentRecovery, deliveryAssignmentEvent, deliveryRequest, orderTimeline, orderItem, order, orderGroup, cartItem, cart for known test emails

### `mockAuth` — Now an Object with Methods

```js
mockAuth.createUser(email, name, role)     // returns {id, email, name, role}
mockAuth.createShop(ownerId, name, location) // returns {id, ownerId, name, ...}
mockAuth.createDriver(userId, vehicleType)   // returns {id, userId, vehicleType, driverState}
mockAuth.generateToken(userId, role)         // returns JWT
mockAuth.verifyToken(token)                  // returns decoded or null
```

### `request()` — Forwards Idempotency-Key

5th parameter is forwarded as the `Idempotency-Key` HTTP header.

### `SocketClient` — simulateIncoming Fallback

`MockSocketClient` has `simulateIncoming(event, data)` method that emits events to listeners and logs to events array. Real `SocketClient` silently falls to mock mode if `socket.io-client` is not installed (logs warning, events never arrive).

### `ensureStock` and `createDeliveryAddress`

Both are exported from `auth.js` and used across scenarios:
- `ensureStock(prisma, productId, minStock)` — sets product stock to at least minStock
- `createDeliveryAddress(token)` — dynamically creates an address, returns its ID

### Scenario 32 — Now Has Real Assertions

`test-scenario-32-admin-finance.js` is NO LONGER a stub. Contains 7 flows (A-G):
- Flow A: Create and deliver an order for refund testing
- Flow B: Refund list (admin)
- Flow C: Withdrawal queue (admin)
- Flow D: Settlement dashboard (admin)
- Flow E: Admin finance transactions
- Flow F: Admin dashboard
- Flow G: Analytics endpoints (admin, shop, driver)

Each flow has real assertions and error handling.

## Common Mistakes

- Running tests without seeding DB first (`node lib/backend/seed.js`)
- Forgetting `--expose-gc` for soak tests
- Running chaos tests without Docker access
- Expecting socket events without `socket.io-client` installed (real mode only)
- Hardcoded assumption `products.data[0]` exists and has valid `shopId`
- Not calling `cleanupTestState()` before tests (data accumulates across runs)
- Port mismatch: backend defaults to 3005, E2E hardcode 3006

## Quirks

- No fixtures in `fixtures/` directory (empty)
- `faultInjector` is **in-process only** — doesn't actually inject into the backend, just sets flags
- Port mismatch: backend defaults to 3005 but E2E tests hardcode 3006 (use `E2E_PORT` env var)
- Tests preserve DB state between runs unless `cleanupTestState()` or `_cleanup.js` is called
