---
name: delivery-backend-core
description: >-
  Deep architecture reference for the Delivery App backend — event system,
  service layer, domain model, outbox pattern, driver assignment, billing,
  capacity, and security/risk engines. Cross-references unit tests and E2E scenarios.
---

# Delivery Backend Core

## Overview

Deep architectural reference for the Node.js/Express backend at `lib/backend/`. Covers the outbox event system, all service modules, Prisma domain model (151 models), driver assignment engine (3 tiers), billing/capacity engines, finance sub-services, chat bot subsystem, and security/risk infrastructure.

## Recent Architecture Changes (Phase 19+)

- **State machine consolidation** — `lifecycle/state-machine.service.js` now delegates ALL transitions to `services/order/order-lifecycle.engine.js`. Eliminates dual state machine issue, duplicate event emissions, and missing outbox events.
- **Webhook → Lifecycle integration** — `payment/payment-gateway.service.js:handlePaymentSuccess` now calls `lifecycle.transition()` instead of raw `tx.order.update()`. Ensures ORDER_ACCEPTED event fires, inventory reserves, timeline/audit created.
- **DLQ replay mechanism** — Added `POST /events/dlq/replay` and `GET /events/dlq` endpoints to `admin.system.routes.js` for operations recovery.
- **Request payload validation** — Added `middleware/validate.middleware.js` with 9 Zod schemas (pagination, resource IDs, date ranges, status updates, shop/user creation, wallet adjustments).
- **GST penny-split fixed** across ALL 4 engines: `settlement.engine.js`, `gst-allocation.engine.js`, `checkout-pricing.engine.js`, `fee-distribution.engine.js` — all use paise-based integer split (`Math.floor(totalPaise/2)` + ceil).
- **Penalty WalletTransaction** — Shop cancellation penalty now creates a WalletTransaction with `SHOP_CANCEL_PENALTY` reference type and credits platform wallet.
- **Rollback fix** — `cancellation.service.js` rollback now INCREMENTS shop (to restore) and DECREMENTS platform (to claw back).
- **Block cascade** — Blocking a user now also suspends their shops (`Shop.status = SUSPENDED`) and driver profile (`driverState = SUSPENDED`). Unblock restores both.

## Directory Structure

```
lib/backend/
├── api/                    # CQRS routers, admin routes, universal gateway
├── billing/                # ReconciliationEngine, MeteringEngine, InvoiceEngine
├── capacity/               # CapacityResolver, AttributionEngine
├── config/                 # App config service, admin config
├── controllers/            # Route handlers (auth/, chat/, finance/, logistics/, merchant/, order/, support/, assets/)
├── dispatch/               # PolicyEngine (driver matching)
├── events/                 # Outbox publisher, consumer engine, event consumers
├── finance/                # Batch closer, settlement service
├── lifecycle/              # Order materializer, state machine, archive/restore engines
├── logistics/              # Route planner, driver fraud, driver documents
├── payment/                # Payment gateway, driver payout, invoice service
├── release/                # Release engine
├── runtime/                # Circuit manager, SLO evaluator, replication, tenant, promotion
├── routes/                 # Legacy route files (cancellation, payment, payout, razorpay, etc.)
├── services/               # Core services (auth, finance, chat, cancellation, asset, etc.)
├── telemetry/              # Metrics, logging facade
├── tests/                  # Unit + integration tests (42 files, 902 tests) + E2E scenarios (60)
├── utils/                  # Cache (in-memory), geo utils, safeParseInt
├── web-admin/              # Web admin console (cookie-based auth)
├── workers/                # Background workers
├── analyzers/              # Risk analyzers (geoAnalyzer, deviceAnalyzer, behaviorAnalyzer)
├── server.js               # Entry point — mounts all middleware + routes
├── auth.middleware.js      # JWT auth (authenticateToken, optionalAuthenticateToken)
├── rbac.middleware.js      # RBAC authorization (authorize, requirePermission, requireRole)
├── bot.middleware.js       # Bot detection (honeypot + math challenge)
├── session.middleware.js   # Session enforcement (JWT + UserSession validation)
├── idempotency.middleware.js # Idempotency key middleware
├── risk.middleware.js      # Risk policy enforcement
├── circuit_breaker.js      # Overload protection (event loop lag + memory)
├── prisma.ownership.js     # Domain ownership enforcement (Prisma extension)
├── permissions.js          # RBAC roles, hierarchy, permissions map
├── prisma.js               # Shared Prisma singleton
├── schema.prisma           # Complete database schema (2385 lines, 151 models)
```

## Complete Prisma Model Reference

All 151 models defined in `schema.prisma`:

### Core Platform
| Model | Key Fields | Domain | Unit Tests |
|-------|-----------|--------|------------|
| **User** | id, walletBalance, email, password, name, phone, roleName, isBlocked, isSuspended, referralCode, latitude, longitude | auth_schema | — |
| **Role** | name (id), description, hierarchyLevel, isSystem | security_schema | permissions.test.js |
| **Permission** | action (id), category | security_schema | permissions.test.js |
| **RolePermission** | roleName, permissionAction (composite PK) | security_schema | permissions.test.js |
| **Address** | id, userId, title, fullAddress, latitude, longitude, isDefault | auth_schema | — |
| **UserSession** | id, userId, sessionId (unique), refreshTokenHash, refreshFamilyId, rotatedFromSessionId, revokedAt, expiresAt, platform, deviceName, deviceId, ipHash | security_schema | — |
| **UserLoginHistory** | id, userId, email, status (SUCCESS/FAILED/LOGOUT/FAILED_BLOCKED), ipAddress, device | auth_schema | — |
| **MediaAsset** | id, ownerId, belongsToType/Id, assetStatus, storageProvider, bucket, objectKey, checksum | auth_schema | — |

### Catalog Hierarchy (Commerce)
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **MasterGroup** | id, name (unique) | commerce_schema |
| **SellingType** | id, name, masterGroupId, isActive | commerce_schema |
| **SellingTypeTemplateSetting** | id, sellingTypeId (unique), allowCreation, requireApproval, autoPublish | commerce_schema |
| **TemplateSetting** | id, sellingTypeId, settingKey, settingValue | commerce_schema |
| **Category** | id, name, sellingTypeId, parentCategoryId, isActive — `@@unique([name, sellingTypeId])` | commerce_schema |
| **MajorIngredient** | id, name, categoryId | commerce_schema |
| **ProductTemplate** | id, name, name_en, basePrice, gstRate, hsnCode, status (PENDING/APPROVED/REJECTED), categoryId, majorIngredientId, createdById, specifications, variantDefinitions, attributeValues | commerce_schema |
| **Product** | id, name, description, price, stock, categoryId, shopId, templateId, isActive, averageRating, reviewCount | commerce_schema |
| **ProductImage** | id, productId, url, publicId, isPrimary | commerce_schema |
| **ProductVariant** | id, productId, name, sku, price, stock, isActive | commerce_schema |
| **Favorite** | id, userId, productId — `@@unique([userId, productId])` | auth_schema |
| **Cart** | id, userId (unique) | auth_schema |
| **CartItem** | id, cartId, productId, quantity, price, originalPrice, appliedDiscount | auth_schema |
| **AttributeGroup** | id, name, description, sortOrder | commerce_schema |
| **Attribute** | id, groupId, name, type, unitId, validationId, required, searchable, filterable, isVariant | commerce_schema |
| **AttributeOption** | id, attributeId, value, displayOrder | commerce_schema |
| **MeasurementUnit** | id, name, symbol, category, precision | commerce_schema |
| **ValidationRule** | id, name, regex, min, max, allowedValues | commerce_schema |
| **TemplateAttribute** | templateId, attributeId (composite PK), required, defaultValue | commerce_schema |
| **TemplateApprovalHistory** | id, templateId, reviewerId, previousStatus, newStatus, comments | commerce_schema |
| **TemplateRequest** | id, templateId, shopId, requestType, status, requestedData, previousData | commerce_schema |
| **TemplateVersion** | id, templateId, version, data, changedBy | commerce_schema |

### Shop Management
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **Shop** | id, walletBalance, name, ownerId, status, verificationStatus, orderApprovalMode, averageRating, reviewCount, version, suspensionReason | commerce_schema |
| **ShopDocument** | id, shopId, type, url, isVerified | commerce_schema |
| **ShopSetting** | id, shopId (unique), openingTime, closingTime, deliveryRadius, minOrderValue | commerce_schema |
| **ShopGallery** | id, shopId, imageUrl | commerce_schema |
| **ShopActivityLog** | id, shopId, actorId, action, details | commerce_schema |
| **ShopEvent** | id, shopId, actorId, action, previousStatus, nextStatus, notes, correlationId | commerce_schema |
| **ShopFollow** | id, userId, shopId, notifyNewProducts, notifyPromotions, notifyRestocked — `@@unique([userId, shopId])` | commerce_schema |
| **ShopInventory** | id, templateId, shopId, sku, barcode, stock, reservedStock, price, offerPrice, discount | commerce_schema |
| **StockHistory** | id, inventoryId, changeType, quantity, previousStock, newStock | commerce_schema |
| **MarketplaceListing** | id, inventoryId, shopId, templateId, status, isVisible, isFeatured, region | commerce_schema |
| **ShopCancellationPolicy** | id, shopId (unique), rules | commerce_schema |

### Orders & Operations
| Model | Key Fields | Domain | Unit Tests |
|-------|-----------|--------|------------|
| **Order** | id, orderNumber, userId, shopId, subtotal, tax, deliveryFee, discount, promoDiscount, commission, totalPrice, status, paymentMethod, deliveryPersonId, otpCode, otpExpiry, failedOtpAttempts, otpLockedUntil, version, orderGroupId, pricingSnapshot, metadata | operations_schema | order-state-machine.test.js (23 tests) |
| **OrderGroup** | id, orderNumber, customerId, totalPrice, paymentMethod, pricingSnapshot, isMultiShopOptimized, estimatedRouteDistance | operations_schema | order-state-machine.test.js |
| **OrderItem** | id, orderId, productId, quantity, price, productName, productImage, gstRate, hsnCode, isCancelled, cancelledQty | operations_schema | — |
| **OrderTimeline** | id (cuid), orderId, status, previousStatus, nextStatus, actorId, actorType, duration, correlationId | operations_schema | — |
| **OrderCharges** | id, orderId (unique), subtotal, deliveryFee, tax, platformFee, packageFee, multiShopFee, waitRiskFee, promoDiscount, commission, totalPrice, version | operations_schema | pricing.test.js (21 tests) |
| **DeliveryAssignment** | id, orderId (unique), driverId, status, assignedAt, acceptedAt, rejectedAt, completedAt, totalDistance, metadata | operations_schema | — |
| **DeliveryRequest** | id (cuid), driverId, orderIds (comma-separated), status (PENDING/ACCEPTED/REJECTED/EXPIRED), isBatched, expiresAt | operations_schema | — |
| **AssignmentCase** | id, orderId, active, status (PENDING/IN_PROGRESS/TIMEOUT/RESOLVED) | operations_schema | — |
| **AssignmentRecovery** | id, orderId, trigger (TIMEOUT/NO_CASE/REJECTED), source (CRON/DRIVER_APP/SYSTEM), resolved | operations_schema | — |
| **DeliveryAssignmentEvent** | id, orderId (unique), actorId, action, previousDriverId, notes, correlationId | operations_schema | — |

### Delivery / Driver
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **DeliveryProfile** | id (cuid), userId (unique), vehicleType, vehicleNumber, driverState (OFFLINE/AVAILABLE/RESERVED/ON_DELIVERY/SUSPENDED), currentLatitude, currentLongitude, version, maxConcurrentDeliveries | operations_schema |
| **DriverKyc** | id (cuid), driverId (unique, 1:1 with DeliveryProfile), status (PENDING/UNDER_REVIEW/VERIFIED/REJECTED/NOT_SUBMITTED), notes, verifiedAt | operations_schema |
| **DriverServiceZone** | id, deliveryProfileId, zoneName | operations_schema |
| **DriverZone** | id, driverId, zoneId, isPrimary | operations_schema |
| **DriverCashAccount** | id, driverId (unique), cashCollected, cashRemitted, outstandingCash | operations_schema |
| **DeliveryPhoto** | id, assignmentId, photoType (SIGNATURE/DELIVERY/DAMAGE/PACKAGE), url, capturedAt, latitude, longitude | operations_schema |

### Finance & Wallets
| Model | Key Fields | Domain | Unit Tests |
|-------|-----------|--------|------------|
| **WalletTransaction** | id, userId, shopId, amount, type (CREDIT/DEBIT/LIABILITY), referenceType, referenceId — `@@unique([userId, referenceId, referenceType, type])` | finance_schema | finance.test.js (13 tests) |
| **WithdrawalRequest** | id, userId, shopId, amount, status (REQUESTED/UNDER_REVIEW/APPROVED/PROCESSING/PAID/FAILED/REJECTED) | finance_schema | — |
| **RefundRequest** | id, orderId, userId, amount, reason, status (REQUESTED/UNDER_REVIEW/APPROVED/EXECUTING/COMPLETED/FAILED/REJECTED), paymentId, refundMethod, gatewayRefundId | finance_schema | — |
| **OrderSettlement** | id, orderId (unique), settlementStatus (PENDING/PROCESSING/SETTLED/FAILED/REFUNDED), shopSettlementStatus, driverSettlementStatus | finance_schema | — |
| **PayoutQueue** | id, shopId, amount, status, referenceId | finance_schema | — |
| **ShopBalanceLog** | id, shopId, previousBalance, newBalance, change, reason, referenceId | finance_schema | shop-balance.test.js (15 tests) |
| **CancellationSettlement** | id, orderId, totalRefund, platformKept, driverKept, shopPenalty, reason | finance_schema | cancellation.test.js (20 tests) |
| **ShopCancellationSettlement** | id, orderId, shopId, totalRefund, platformKept, driverKept, shopPenalty, reason | finance_schema | shop-cancellation.test.js (19 tests) |
| **PartialCancellationSettlement** | id, orderId, originalSubtotal, adjustedSubtotal, adjustedDeliveryFee, keptCommission | finance_schema | partial-cancellation.test.js (7 tests) |
| **MerchantSettlementBatch** | id, shopId, batchReference (unique), periodStart, periodEnd, totalOrderValue, totalCommission, netPayable, status | finance_schema | — |
| **MerchantSettlementItem** | batchId, orderId (composite PK + unique on orderId), orderValue, commission, deliveryFee, netAmount | finance_schema | — |
| **MerchantLedgerEntry** | id, batchId, shopId, orderId, amount, entryType, category, referenceType, balanceBefore, balanceAfter | finance_schema | — |
| **Payment** | id, userId, orderGroupId, provider, providerOrderId, providerPaymentId, amount, currency, status, method | finance_schema | — |
| **PaymentGatewayConfig** | id, gateway (unique), config (Json) | finance_schema | — |
| **Wallet** | id, userId (unique), balance, currency, status (ACTIVE/FROZEN/CLOSED), holdBalance, version | finance_schema | — |
| **CancelWalletTransaction** | id, walletId, amount, type, referenceType, referenceId | finance_schema | — |
| **DisputeRule** | id, name, priority, conditions, actions, isActive | finance_schema | — |
| **DisputeLog** | id, disputeId, status, amount, userName, reason | finance_schema | — |
| **Invoice** (via InvoiceEngine) | Generated from metering data | finance_schema | — |

### Cancellation Matrix
Three settlement models handle cancellations at different stages:
| Settlement Type | When | Creator | Wallet Impact |
|----------------|------|---------|---------------|
| **CancellationSettlement** | Customer cancels before acceptance | `cancellation.service.js` | User refund, platform keeps GST/commission, driver kept if assigned |
| **ShopCancellationSettlement** | Shop cancels after acceptance | `shop-cancellation.service.js` | User full refund, shop penalized from Shop.walletBalance |
| **PartialCancellationSettlement** | Partial item cancellation | `partial-cancellation.service.js` | Shop refund obligation debited from Shop.walletBalance, lost commission credited to platform |

All three tested by: cancellation.test.js (20), shop-cancellation.test.js (19), partial-cancellation.test.js (7).

### Support
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **SupportCase** | id (cuid), caseNumber (unique), customerId, orderId, assignedAdminId, status (OPEN/TRIAGED/INVESTIGATING/WAITING_EXTERNAL/RESOLVED/CLOSED), priority (LOW/MEDIUM/HIGH/CRITICAL), escalationLevel, category | support_schema |
| **SupportCaseEvent** | id, caseId, actorId, previousState, nextState, action, notes, correlationId | support_schema |

### Notifications & Reviews
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **Notification** | id, userId, title, body, type (ORDER/SYSTEM/PROMO), isRead | support_schema |
| **NotificationPreference** | id, userId (unique), email, push, sms, orderUpdates, promotions, fcmToken | support_schema |
| **NotificationLog** | id, userId, type, status (SUCCESS/FAILED), errorMessage | support_schema |
| **Review** | id, userId, shopId, productId, rating, comment | support_schema |
| **ReviewReply** | id, reviewId, userId, comment | support_schema |

### Promotions & Loyalty
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **PromoCode** | id, code (unique), discountType (PERCENTAGE/FIXED), discountValue, minOrderValue, validFrom, validUntil, isGlobal, shopId | analytics_schema |
| **PromoCodeUsage** | id, promoId, userId, orderId, discount — `@@unique([promoId, userId, orderId])` | analytics_schema |
| **LoyaltyTier** | name (id), minPoints, multiplier | — |
| **LoyaltyPoints** | id, userId (unique), balance, totalEarned, totalRedeemed, tierName | — |
| **LoyaltyTransaction** | id, pointsId, amount, type, description | — |
| **Banner** | id, title, imageUrl, linkType, linkValue, badge, audience (ALL/GUEST/USER), sortOrder | — |
| **ProductRecommendation** | id, productId, score, type (PERSONALIZED) | — |

### Subscription
| Model | Key Fields |
|-------|-----------|
| **SubscriptionPlan** | id, name (unique), price, billingCycle (MONTHLY), features |
| **UserSubscription** | id, userId (unique), planId, status (ACTIVE), currentPeriodEnd |
| **SubscriptionInvoice** | id, subscriptionId, amount, status, dueDate |
| **Achievement** | id, name (unique), requirementType, requirementValue, rewardPoints |
| **UserAchievement** | id, userId, achievementId, progress, completed, claimed — `@@unique([userId, achievementId])` |

### Chat / Bot
| Model | Key Fields |
|-------|-----------|
| **BotSession** | id, userId, status (ACTIVE), currentState (IDLE), context, lastIntent, lastAction, expiresAt |
| **BotMessage** | id, sessionId, userId, sender (user/bot), type (TEXT), message, intent, clientMessageId, metadata, sanitized, actions, orderSnapshot |
| **BotEscalation** | id, sessionId, userId, status (OPEN), priority (NORMAL), slaMinutes, category, assignedTo |
| **BotCommand** | id, command (unique), intent, enabled, minRole, cooldownSec |
| **BotRateLimit** | userId, windowStart (composite PK), msgCount, cmdCount |
| **BotMetrics** | id, metricKey (unique), metricValue, sampleCount |
| **BotBroadcast** | id, title, message, audience (ALL), status (DRAFT), scheduledAt |
| **ChatLock** | id, lockKey (unique), ownerToken, version, expiresAt |

### Email
| Model | Key Fields |
|-------|-----------|
| **EmailTemplate** | id, name, subject, body, variables |
| **EmailCampaign** | id, name, templateId, status (DRAFT), recipients, scheduledAt |
| **EmailBlacklist** | id, email (unique), reason |

### System / Config
| Model | Key Fields |
|-------|-----------|
| **SystemSetting** | id (default 1), commissionPercent, baseDeliveryFee, minOrderValue, multiShopDeliveryMode, autoDriverAssign, orderOtpEnabled, codEnabled, otpExpiryMinutes, adminLoginSecurityMode, chatbotEnabled |
| **SystemHealth** | id, apiLatency, errorRate, activeConnections, dbLoad |
| **OutboxEvent** | id (cuid), eventId (unique uuid), eventType, aggregateId, aggregateType, payload (Json), status (PENDING/PROCESSING/RETRY_WAIT/DLQ/SENT), attemptCount, ownerDomain, correlationId, criticality, expectedConsumers, consumerPlanHash |
| **ProcessedEvent** | id, eventId, consumerName, status (PROCESSING/COMPLETED), leaseOwner, leaseExpiresAt, attemptCount — `@@unique([eventId, consumerName])` |
| **AsyncOperation** | (ephemeral, in-memory async.store) |
| **IdempotencyRecord** | id, idempotencyKey (unique), method, path, requestHash, status (PROCESSING/COMPLETED/FAILED), responseCode, responseBody |
| **EventRegistry** | id, eventType, handler, active |
| **CancellationPolicy** | id, name (unique), rules (Json) |
| **AnalyticsDaily** | date (id), totalOrders, totalRevenue, totalUsers, totalDriversActive, totalShopsActive |
| **AnalyticsShop** | shopId, date (composite PK), totalOrders, revenue, cancellationRate |
| **AnalyticsDriver** | driverId, date (composite PK), deliveriesCompleted, totalEarnings |
| **AnalyticsCustomer** | userId, date (composite PK), totalOrders, totalSpent |

### Zones & Geography
| Model | Key Fields |
|-------|-----------|
| **ServiceZone** | id, name, code (unique), type (DELIVERY), parentZoneId, polygon (Json), centerLat, centerLng, radius, status (ACTIVE), country, state, district |
| **ZonePricing** | id, zoneId, deliveryCharge, platformFee, minimumOrder, surgeMultiplier |
| **ZoneCapacity** | id, zoneId, maxDrivers, maxOrders, currentOrders, currentDrivers, capacityPct |
| **ZoneException** | id, zoneId, reason, startTime, endTime, status |
| **ShopZone** | id, shopId, zoneId, maxDeliveryDistance, maxOrdersPerHour |
| **CustomerZone** | id, customerId, zoneId |
| **LocationHierarchyCache** | id, hierarchyKey (unique), data |

### Geo Reference Hierarchy (Country → State → City)
| Model | Key Fields |
|-------|-----------|
| **Country** | id, name, iso2 (unique), iso3, numericCode, phoneCode, capital, currency, region, latitude, longitude — root of the geo hierarchy |
| **State** | id, countryId, name — `@@unique([countryId, name])`, iso2, iso3166_2, latitude, longitude |
| **City** | id, stateId, countryId, name — `@@unique([stateId, name])`, stateCode, latitude, longitude, population |

### Security
| Model | Key Fields | Domain |
|-------|-----------|--------|
| **UserBehaviorProfile** | id, userId (unique), usualIps, usualDevices, avgSessionMins, baseRiskScore | security_schema |
| **SecurityEventLog** | id, userId, eventType, riskScore, ipAddress, device, details | security_schema |
| **DeviceFingerprint** | id, userId, fingerprint, isTrusted, lastUsedAt | security_schema |
| **RiskEventLog** | id, userId, actionType, riskScore, riskLevel, decision, ipAddress, deviceFingerprint, reasonList | security_schema |
| **AuditLog** | eventId (cuid), actorId, action, resourceType, resourceId, previousState, nextState, decisionReason, actorIp, userAgent | security_schema |
| **Territory** | id, name (unique), bounds, isActive | system_schema |
| **AdminTerritory** | id, adminId, territoryId — `@@unique([adminId, territoryId])` | security_schema |

### Inventory
| Model | Key Fields |
|-------|-----------|
| **InventoryReservation** | id, orderId, shopInventoryId, quantity, status (ACTIVE/CONSUMED/EXPIRED/RELEASED), expiresAt |
| **InventoryLog** | id, productId, shopId, quantity, reason, referenceId |
| **ReturnRequest** | id, orderId, items, reason, status, returnType, photoUrls |

### Tax
| Model | Key Fields |
|-------|-----------|
| **TaxRule** | id, name, gstRate, cgstRate, sgstRate, igstRate, cessRate, hsnCode, taxType (GST), isExempt, isZeroRated, version |
| **TaxProfile** | id, name, taxRuleId, isActive |
| **TaxAssignment** | id, profileId, entityType, entityId, priority |

### Other
| Model | Key Fields |
|-------|-----------|
| **OrderNote** | id, orderId, note, noteType (INTERNAL/CUSTOMER/DRIVER), createdById |

### Enums
`SuspensionReason` (COMPLIANCE/FRAUD/MANUAL_REVIEW/PAYMENT_RISK/CUSTOMER_HARM/POLICY/OTHER), `OrderStatus` (PLACED/PENDING/ACCEPTED/PREPARING/READY_FOR_PICKUP/ASSIGNED/DRIVER_ASSIGNED/OUT_FOR_DELIVERY/ON_THE_WAY/DELIVERED/DELIVERY_FAILED/CANCELLED/RETURNED/REFUNDED/PARTIALLY_CANCELLED/ARCHIVED), `RefundStatus`, `WithdrawalStatus`, `SupportCaseStatus`, `SupportPriority`, `AssetStatus`, `EventProcessStatus`.

## Service Layer

### Core Services (`lib/backend/services/`)

| Service | Path | Key Responsibility | Unit Tests |
|---------|------|-------------------|------------|
| AuthService | `services/auth/auth.service.js` | register, login, createSession/refreshSession/revokeSession, OTP generation/verification, password change, OTP rate limiting (3 fail lockout, dynamic expiry by Haversine) | — |
| MerchantService | `services/merchant/merchant.service.js` | Shop registration, verification, suspension | — |
| LogisticsService | `services/logistics/logistics.service.js` | Fleet management, dispatch | — |
| FinanceService | `services/finance/finance.service.js` | Financial operations, payouts, settlements | finance.test.js (13) |
| ShopBalanceService | `services/finance/shop-balance.service.js` | Shop wallet management, balance operations | shop-balance.test.js (15) |
| SupportService | `services/support/support.service.js` | Support case lifecycle | — |
| AssetService | `services/asset/asset.service.js` | Image upload, S3 storage, malware scanning | — |
| NotificationService | `services/notification.service.js` | In-app notification storage | — |
| AuditService | `services/audit.service.js` | `auditLog()` — writes AuditLog records | — |

### Business Logic Services (`lib/backend/`)

| Service | Key Functions | Unit Tests |
|---------|---------------|------------|
| `driver_assignment.service.js` | `autoAssignDriver(groupId, io)` — NEAREST tier matching, `handleDriverAcceptance(requestId, io)`, `sweepUnassignedOrders(io)`, `preMatchDriver(orderGroup, orders, io, tier)`, `promoteQueueForRequest(id, io)`, `trackDriverReject(profileId, io)`, `updateDriverLocation(profileId, lat, lng, state)`, `getHeatMapData()` | — |
| `pricing.service.js` | `generateSnapshot()` — creates immutable pricing snapshots with itemTotal, estimatedDelivery, platformFee, packageFee, gstFee, pricingVersion | pricing.test.js (21) |
| `route-planner.service.js` (`logistics/`) | `generateInitialPlanProjection()` — multi-shop route calculation | route-planner.test.js (9) |
| `order-materializer.service.js` (`lifecycle/`) | `generateOrderProjections()` — order group materialization | — |
| `order-state-machine.service.js` (`lifecycle/`) | State machine for order status transitions | order-state-machine.test.js (23) |
| `cancellation.service.js` | Customer-initiated order cancellation + financial rollback (System A wallet) | cancellation.test.js (20) |
| `shop-cancellation.service.js` | Shop-initiated cancellation | shop-cancellation.test.js (19) |
| `shop-owner-cancellation.service.js` | Shop owner cancellation (System A wallet) | — |
| `partial-cancellation.service.js` | Partial item cancellation (System A wallet) | partial-cancellation.test.js (7) |
| `invoice.service.js` (`routes/invoice.routes.js`) | Invoice generation for orders | — |
| `wallet.service.js` (`lib/backend/`) | Orphaned System B wallet functions (ensureWallet, reserve, release, credit, debit, transfer, getBalance) — no production callers | — |
| `shop-balance.service.js` (`lib/backend/`) | Shop wallet balance management | — |
| `fcm.service.js` | Firebase push notifications: `sendPushNotification()`, `notifyAdmins()`, `notifyDrivers()` | — |
| `email.service.js` | Email sending via SendGrid/Nodemailer | — |
| `analytics.service.js` | Dashboard aggregation (admin, shop, driver, customer) | — |
| `loyalty.service.js` | Loyalty points and redemption | — |
| `search.controller.js` | Full-text product/search | — |

### Wallet System A Architecture

All wallet operations now flow through a single system:
- **Storage:** `User.walletBalance` (platform + customers + drivers), `Shop.walletBalance` (shops)
- **Audit trail:** `WalletTransaction` table with `userId`, `shopId`, `amount`, `type`, `referenceType`, `referenceId`
- **Platform user ID:** `1` (MASTER_ADMIN) — used for all platform revenue credits/debits
- **All money movement uses:** `tx.user.update({walletBalance: {increment/decrement}})` + `tx.walletTransaction.create()`
- **Atomic updates within Prisma `$transaction`** — no orphaned legs

### Cancellation Service Matrix

| Service | Initiator | When | Wallet Impact |
|---------|-----------|------|---------------|
| `cancellation.service.js` | Customer | Before acceptance | platformKept includes gstKeptByPlatform; proportional capping when totalDistributed > totalPrice |
| `shop-cancellation.service.js` | Shop | After acceptance | totalRefund, platformKept, driverKept, shopPenalty; status/stage packed into reason JSON |
| `shop-owner-cancellation.service.js` | Shop Owner | After acceptance | Penalty credited to platform (userId 1) and debited from Shop.walletBalance |
| `partial-cancellation.service.js` | Customer | After delivery | shopRefundObligation debited from Shop.walletBalance; lostCommission credited to platform |

### Chat Bot Subsystem (`services/chat/`)

Complete chatbot subsystem with 14 files:

| Service | Function |
|---------|----------|
| `state.machine.js` | BotStateMachine — manages conversation state (IDLE, AWAITING_INTENT, PROCESSING, etc.) |
| `session.cleanup.js` | SessionCleanup — expires stale bot sessions |
| `intent.engine.js` | IntentEngine — NLP intent classification from user messages |
| `bot.engine.js` | BotEngine — main orchestration engine |
| `escalation.service.js` | EscalationService — handles human agent escalation |
| `delivery.service.js` | DeliveryService — message delivery with retry (15s interval worker) |
| `metrics.service.js` | MetricsService — bot performance metrics |
| `rate.limit.js` | RateLimit — per-user message rate limiting |
| `lock.service.js` | LockService — distributed lock for chat operations |
| `event.consumer.js` | EventConsumer — listens for ORDER_CREATED and other domain events to trigger bot messages |
| `audit.service.js` | AuditService — bot audit logging |
| `action.handlers.js` | ActionHandlers — executes bot actions (track order, contact driver, etc.) |
| `knowledge.service.js` | KnowledgeService — FAISS-like vector search for FAQ knowledge base |
| `response.formatter.js` | ResponseFormatter — formats bot messages with rich cards (Track Order, Contact Driver buttons) |

### Finance Sub-Services (`finance/` and `services/finance/`)

| Service | Path | Function |
|---------|------|----------|
| BatchCloserService | `finance/batch.closer.service.js` | Settlement batch closing |
| SettlementService | `finance/settlement.service.js` | `reconcilePostAssignment()` — post-delivery settlement reconciliation |
| FinanceService | `services/finance/finance.service.js` | Payout processing, refund execution |
| ShopBalanceService | `services/finance/shop-balance.service.js` | Shop wallet management, balance history |

### Payment Services (`payment/`)

| Service | Path | Function | Unit Tests |
|---------|------|----------|------------|
| PaymentGatewayService | `payment/payment-gateway.service.js` | `createPaymentIntent()`, `handleWebhook()` (HMAC verification), `processRefund()` | payment-gateway.test.js |
| DriverPayoutService | `payment/driver.payout.service.js` | Driver payout calculation and execution |
| InvoiceService | `payment/invoice.service.js` | Invoice generation for payments |

### Infrastructure Services (`utils/`)

| Service | Path | Purpose |
|---------|------|---------|
| Cache | `utils/cache.js` | In-memory caches: `dashboardCache` (5min), `rbacCache` (1min), `metricsCache` (30s) |
| S3 Storage | `s3.storage.js` | AWS S3 operations (upload, delete, list) |
| Storage Provider | `storage.provider.js` | Storage abstraction (local/S3) |
| Geo Utils | `utils/geo.utils.js` | Haversine distance calculation |
| Pagination | `pagination.helper.js` | Cursor-based pagination |
| Scope Utils | `scope.utils.js` | Permission scope resolution |
| SafeParseInt | `utils/safeParseInt.js` | Safe integer parsing with NaN guard |

### Risk Analyzers (`analyzers/`)

| Service | Function |
|---------|----------|
| `geoAnalyzer.js` | Geo-location anomaly detection (impossible travel, GPS spoofing) |
| `deviceAnalyzer.js` | Device fingerprint analysis (new device detection, known device matching) |
| `behaviorAnalyzer.js` | User behavior profiling (session patterns, unusual actions) |

## Event System

### Outbox Pattern

All state changes emit domain events via the **outbox pattern**. Events are written to an `OutboxEvent` table in the same Prisma transaction as the state change, then asynchronously published by `events/outbox.publisher.js`.

**Outbox Publisher** (`events/outbox.publisher.js`):
- Connects to PostgreSQL via `LISTEN new_outbox_event` for real-time notification
- 30-second secondary poller for recovery mode
- Processes events in batches of `OUTBOX_CONCURRENCY=5`
- **Aggregate blocking:** If an aggregate has a PROCESSING/DLQ event, subsequent events for that aggregate are blocked (ensures ordering)
- **Stale recovery:** PROCESSING events with expired lease (>60s) are retried
- **Capacity-aware:** Each event evaluated by `CapacityResolver` before dispatch (EXECUTE/DEFER/RESCHEDULE/DROP_NON_CRITICAL)
- Retry schedule: 10s → 60s → 5m → 30m → DLQ

**Consumer Engine** (`events/consumer.engine.js`):
- `register(eventType, consumerName, handler)` — register consumers
- `dispatch(envelope)` — transactional dispatch with idempotent locks via `ProcessedEvent` table
- Uses `SELECT ... FOR UPDATE` row-level locking for consumer idempotency
- Crash points for testing: `before_lock`, `after_lock`, `after_handler`, `before_tx_commit`, `after_tx_commit`, `before_dlq`

### Complete Event Catalog

| Event | Consumer | What It Does |
|-------|----------|-------------|
| `ORDER_COMPLETED` | `finance_settlement_processor` (finance.consumer.js) | Calculates shop settlement, driver fee, COD liability; updates wallets; creates WalletTransactions; marks OrderSettlement as SETTLED |
| `REFUND_APPROVED` | `refund_finance` (refund.finance.consumer.js) | Claws back shop wallet (or creates RECEIVABLE), reverses COD liability, emits REFUND_SETTLED/REFUND_FAILED |
| `REFUND_SETTLED` | `refund_support` (refund.support.consumer.js) | Updates RefundCase status to SETTLED |
| `REFUND_FAILED` | `refund_support` (refund.support.consumer.js) | Updates RefundCase status to FAILED with failureCode |
| `DELIVERY_COMPLETED` | `workforce_earning` (earning.workforce.consumer.js) | Calls `executeCreateDriverEarning` → creates DriverEarningCase |
| `DRIVER_EARNING_APPROVED` | `finance_earning` (earning.finance.consumer.js) | Appends DriverLedgerEntry, updates User.walletBalance, emits DRIVER_EARNING_SETTLED |
| `DRIVER_EARNING_SETTLED` | `settlement_earning` (earning.settlement.consumer.js) | Updates DriverEarningCase status to SETTLED |
| `DRIVER_EARNING_FAILED` | `settlement_earning` (earning.settlement.consumer.js) | Updates DriverEarningCase status to FAILED |
| `INTERVENTION_APPROVED` | `intervention_operations` (intervention.operations.consumer.js) | Validates execution token, dispatches command, emits INTERVENTION_EXECUTED/FAILED |
| `INTERVENTION_EXECUTED` | `intervention_support` (intervention.support.consumer.js) | Updates InterventionCase to EXECUTED |
| `INTERVENTION_FAILED` | `intervention_support` (intervention.support.consumer.js) | Updates InterventionCase to FAILED |
| `ORDER_READY_FOR_ASSIGNMENT` | `assignment_operations` (assignment.operations.consumer.js) | Creates AssignmentCase, evaluates PolicyEngine, handles candidates |
| `ASSIGNMENT_ACCEPTED` | `assignment_operations` (assignment.operations.consumer.js) | Validates AssignmentToken, routes via CommandExecutor for ASSIGN_DRIVER |
| `ORDER_REVENUE_REALIZED` | `merchant_settlement` (settlement.merchant.consumer.js) | Creates MerchantLedgerEntry, updates Shop.walletBalance, manages MerchantSettlementBatch + MerchantReserveHold |
| `ORDER_REVENUE_REALIZED` | `platform_settlement` (settlement.platform.consumer.js) | Platform-side revenue recognition |
| `RUNTIME_POLICY_CHANGED` | `runtime_governance` (runtime.governance.consumer.js) | Invalidates runtime policy cache |
| `SLO_INCIDENT_CREATED` | `runtime_governance` (runtime.governance.consumer.js) | Triggers auto-rollback for CRITICAL severity |

### Chat Bot Events

| Event | Action |
|-------|--------|
| `ORDER_CREATED` | Push bot message with greeting |
| `ORDER_ACCEPTED` | Bot: Track Order / Contact Shop buttons |
| `ORDER_PREPARING` | Bot: tracking card |
| `ORDER_READY_FOR_PICKUP` | Bot: order card |
| `DRIVER_ASSIGNED` | Bot: tracking with Track / Contact Driver |
| `DRIVER_ARRIVED` | Bot: tracking card |
| `OUT_FOR_DELIVERY` | Bot: live track |
| `DELIVERED` | Bot: Rate / Reorder buttons |
| `ORDER_CANCELLED` | Bot: system message |
| `REFUND_COMPLETED` | Bot: system message |
| `BOT_ESCALATION_CREATED` | Admin notification |

### Consumer Registration (in `server.js`)

All consumers are registered at startup:
```js
require('./events/finance.consumer');
require('./events/refund.finance.consumer');
require('./events/refund.support.consumer');
require('./events/earning.workforce.consumer');
require('./events/earning.finance.consumer');
require('./events/earning.settlement.consumer');
require('./events/intervention.operations.consumer');
require('./events/intervention.support.consumer');
require('./events/assignment.operations.consumer');
require('./events/settlement.merchant.consumer');
require('./events/settlement.platform.consumer');
require('./events/runtime.governance.consumer');
```

## Driver Assignment Engine

### Flow

1. **Trigger:** Shop marks all orders in a group as `READY_FOR_PICKUP`
2. **Event:** `ORDER_READY_FOR_ASSIGNMENT` emitted
3. **Consumer:** `assignment.operations.consumer.js` creates `AssignmentCase`, evaluates `PolicyEngine`
4. **PolicyEngine** (`dispatch/policy.engine.js`): `evaluate(orderId)` generates candidates — finds available drivers within tier range
5. **Tiers:**
   - **NEAREST** (5km radius) — `preMatchDriver()` with `tier='NEAREST'`, creates `DeliveryRequest`
   - **REGION** (wider zone-based) — fallback if NEAREST has no takers
   - **ADMIN_QUEUE** (manual dispatch) — last resort, admin assigns via `/api/admin/logistics/orders/:id/assign`
6. **Assignment:** `preMatchDriver()` creates `DeliveryRequest` with `orderIds`, `expiresAt`, tier info
7. **Accept/Reject:**
   - Driver sees pending requests via `GET /api/drivers/requests/pending`
   - `POST /api/drivers/requests/:id/accept` — calls `handleDriverAcceptance()`, updates order statuses, creates `DeliveryAssignmentEvent`, emits `ASSIGNMENT_ACCEPTED`
   - `POST /api/drivers/requests/:id/reject` — creates `DeliveryAssignmentEvent` with reason, creates `AssignmentRecovery`, calls `sweepUnassignedOrders()` to re-queue, `promoteQueueForRequest()` to try next candidate, `trackDriverReject()` for auto-suspension
8. **Recovery:** If no driver accepts within expiry, `AssignmentRecovery` triggers escalation
9. **Cron:** Continuous auto-assignment cron (`cron.service.js`) sweeps unassigned orders

### Valid Reject Reasons
`DRIVER_BUSY`, `TOO_FAR`, `VEHICLE_ISSUE`, `BREAK`, `OTHER`

### Anti-Fraud
`logistics/driver.fraud.service.js` — `checkFraud(profileId, lat, lng, orderIds)` — detects GPS spoofing, fake delivery attempts. Triggered by Socket.io `driver_location_update`.

## Billing Engines

### ReconciliationEngine (`billing/reconciliation.engine.js`)
Financial reconciliation between expected and actual settlements. Cross-references pricing snapshots with actual settlement amounts.

### MeteringEngine (`billing/metering.engine.js`)
Usage metering for billing calculations. Tracks order volume, delivery distance, platform usage metrics.

### InvoiceEngine (`billing/invoice.engine.js`)
Invoice generation from metered data. Produces per-order and per-shop invoices with itemized charges (delivery, platform fee, package fee, GST).

## Capacity Engine

### CapacityResolver (`capacity/capacity.resolver.js`)
Admission control for outbox events — prevents overload during high traffic. Called by `outbox.publisher.js` for each event before dispatch. Returns EXECUTE, DEFER (retry later), RESCHEDULE, or DROP_NON_CRITICAL decisions. Records decisions via `recordAdmissionDecision()`.

### AttributionEngine (`capacity/attribution.engine.js`)
PCU (peak concurrent users) attribution and resource allocation. Tracks zone-level capacity via `ZoneCapacity` model.

## Security/Risk Infrastructure

### Risk Engine (`riskEngine.service.js`)
```js
evaluateRequestRisk({ user, ipAddress, deviceAgent, actionType, io })
```
Evaluates request risk based on:
- User behavior profile (geoAnalyzer — impossible travel detection)
- Device fingerprint (deviceAnalyzer — new device, known device)
- User behavior (behaviorAnalyzer — session patterns, unusual actions)
- Action type sensitivity
- Returns `{ decision: 'BLOCK'|'ALLOW'|'CHALLENGE', riskScore, reasons }`

Integrated with `SecurityEventLog`, `RiskEventLog`, and Socket.io admin alerts.

Tested by: risk.middleware.test.js (8 tests — covers middleware shape, ALLOW/BLOCK decisions, error propagation, guest user scenarios, action-type differentiation)

### Security Service (`security.service.js`)
```js
analyzeLoginRisk(user, ipAddress, deviceAgent, failedAttempts)
```
Login-specific risk analysis. Accounts lock after 10 consecutive failed logins. OTP-based verification for high-risk logins.

### Bot Middleware (`bot.middleware.js`)
- Honeypot field (`website_field`) — bots fill hidden fields
- Math challenge (`challengeId` + `challengeAnswer`) — Redis-backed, 5min TTL, in-memory `Map` fallback
- Applied to register + login endpoints
- Challenge generation at `GET /api/auth/challenge`

### Circuit Breaker (`circuit_breaker.js`)
Overload protection middleware based on:
- Event loop lag (>250ms via `toobusy-js`)
- Memory pressure (>85% of 900MB RSS)
- Request priority: low-priority (dashboard, audit, observability) are rejected first
- High-priority (auth, checkout, admin) pass through unless catastrophic

Tested by: circuit_breaker.test.js (9 tests — covers healthy path, priority classification, event loop lag, memory pressure, low-priority 503)

### Webhook Security

**Razorpay HMAC-SHA256:**
- `razorpay.routes.js:57-62` — `crypto.createHmac('sha256', apiSecret).update(order_id + '|' + payment_id).digest('hex')`
- Compared with `crypto.timingSafeEqual`
- `RAZORPAY_WEBHOOK_SECRET` env var required

**Cashfree HMAC-SHA256:**
- `payment-gateway.service.js` — verifies `x-webhook-signature` header
- `CASHFREE_WEBHOOK_SECRET` env var required
- Both throw if secret not configured (no silent fallback)

### Session Management
- JWT-based with `sessionId` in payload + HS256 algorithm whitelist
- `UserSession` table for revocation + tracking (refreshFamilyId for replay detection)
- Session refresh with token rotation (old refresh tokens invalidated)
- Admin session management (list, revoke single via DELETE `/api/admin/security/sessions/:sessionId`, revoke all via POST `/api/admin/security/sessions/revoke-all`)
- Web admin uses httpOnly `wa_jwt` cookie (24h expiry)

### Web Admin Security
- **Admin login rate limiter:** 15 requests per 15-minute window per IP (separate from API rate limiters)
- **CSRF origin check middleware:** All web admin state-mutating endpoints validate `Origin` header against `ALLOWED_ORIGINS`; rejects cross-origin requests (prevents CSRF on cookie-based auth)
- CSP configured via Helmet (`script-src-attr 'none'`) — inline onclick handlers are evaluated via delegation subsystem (`admin.js`)
- Cookie-based auth (`wa_jwt`) with HttpOnly + SameSite=Strict flags

## Middleware Chain (Execution Order)

```
 1. Request ID (x-request-id / crypto.randomUUID)
 2. Helmet (CSP, security headers)
 3. CORS (ALLOWED_ORIGINS)
 4. HPP (parameter pollution protection)
 5. Cookie parser (wa_jwt bridge)
 6. JSON parsing (1mb limit)
 7. URL encoding (1mb limit)
 8. Compression (gzip)
 9. Response time (X-Response-Time)
10. Static files (public/, /uploads)
11. Universal API Gateway (header enrichment, contract resolution)
12. CQRS Routers (/commands, /queries)
13. Circuit Breaker (overload protection)
14. Request logging + Prometheus metrics (latency, error count)
15. Web Admin cookie-to-Bearer bridge
16. Session Enforcement (JWT + UserSession validation)
17. Rate Limiting (slow-down 500/15min, cap 3000/15min)
18. Socket.IO setup (JWT auth in handshake.auth.token, Redis adapter)
19. Cron Jobs (auto-assignment)
20. Outbox Publisher (LISTEN for NOTIFY)
21. Chat Delivery Retry Worker (15s interval)
22. Analytics Worker + Event Collector
23. Consumer Registration (12 event consumers)
24. Execution Domain resolution (path-based fallback)
25. REST routes (orders, auth, catalog, shops, admin.*, etc.)
26. Driver inline routes (self-service)
27. Swagger / OpenAPI docs
28. Kubernetes health endpoints (/health, /ready, /live)
29. /api/health
30. /metrics (Prometheus, protected by METRICS_SCRAPER_KEY or auth)
31. Global Error Handler (production-safe)
```

## Key Architectural Patterns

- **CQRS:** Commands at `/commands` (state mutations via `async` operations returning `operationId`), queries at `/queries` (reads). Unified gateway supports MIRROR (shadow traffic) and CQRS (hard cutover) modes.
- **Outbox + Consumer Engine:** Events written transactionally, consumed async with retry + DLQ. Aggregate blocking ensures ordered processing per aggregate.
- **Domain-Driven Ownership:** Each Prisma model belongs to a domain. Cross-domain writes blocked/SOFT_BLOCK depending on enforcement mode. Ownership violations logged as SecurityEventLog.
- **Async Operations:** Long-running commands return `operationId`; client polls `/queries/operations/:id` (in-memory `async.store.js`).
- **Idempotency:** State-mutating endpoints require `Idempotency-Key` header. Uses `IdempotencyRecord` table with SHA-256 request hashing.
- **RBAC:** Role hierarchy (100→0) with granular per-action permissions. 19 seeded roles (MODERATOR removed). Master Admin (100) bypasses all checks.
- **Single Wallet (System A):** `User.walletBalance` and `Shop.walletBalance` with `WalletTransaction` audit trail. System B (`Wallet` table) is orphaned.
- **Three Cancellation Tiers:** Customer-initiated, shop-initiated, partial — each with separate settlement model and wallet impact logic.
- **Capacity-Aware Event Processing:** `CapacityResolver` gates outbox event dispatch. Events can be EXECUTED, DEFERed, RESCHEDULED, or DROPPED based on system load.

## Runtime Services (`runtime/`)

| Service | Path | Function |
|---------|------|----------|
| CircuitManager | `runtime/circuit.manager.js` | Circuit breaker management for downstream services |
| PromotionController | `runtime/promotion.controller.service.js` | Runtime promotion/release management |
| RegionPrisma | `runtime/region.prisma.js` | Multi-region database routing |
| RegionResolver | `runtime/region.resolver.js` | Region resolution from request context |
| ReleaseGates | `runtime/release.gates.js` | Release gate evaluation (shadow parity, consumer lag, DLQ count, contract breakage) |
| ReplayContext | `runtime/replay.context.js` | Event replay context provider |
| ReplicationWorker | `runtime/replication.worker.js` | Cross-region replication |
| Resolver | `runtime/resolver.js` | General runtime resolution |
| SLOEvaluator | `runtime/slo.evaluator.service.js` | Service Level Objective evaluation |
| TenantContext | `runtime/tenant.context.js` | Multi-tenant context provider |
| TenantPrisma | `runtime/tenant.prisma.js` | Tenant-aware Prisma client |
| TenantResolver | `runtime/tenant.resolver.js` | Tenant resolution |

## Release Engine (`release/`)

| Service | Function |
|---------|----------|
| `release.engine.js` | Manages runtime policy promotions, gate evaluation, and rollback |

## Lifecycle Services (`lifecycle/`)

| Service | Function |
|---------|----------|
| `order-materializer.service.js` | `generateOrderProjections()` — materializes order aggregates with pricing, route, and delivery projections |
| `order-state-machine.service.js` | Enforces valid order status transitions (PLACED→ACCEPTED→PREPARING→READY_FOR_PICKUP→ASSIGNED→OUT_FOR_DELIVERY→DELIVERED, etc.) |
| `archive.engine.js` | Order archiving for data retention |
| `restore.engine.js` | Order restoration from archive |
| `state-machine.service.js` | Generic state machine engine |

## Unit Test Coverage (902 tests, 42 unit + 7 integration files)

| Test File | Tests | What It Covers |
|-----------|-------|----------------|
| `permissions.test.js` | 20 | RBAC permission matrix, hierarchy, can() function, 19 seeded roles |
| `cancellation.test.js` | 23 | Customer cancellation, settlement calculation, proportional capping |
| `circuit_breaker.test.js` | 9 | Circuit breaker overload protection logic, priority classification |
| `idempotency.test.js` | 5 | Idempotency key middleware, duplicate detection, stale recovery |
| `auth.middleware.test.js` | 8 | JWT verification, role normalization, algorithm whitelist |
| `risk.middleware.test.js` | 8 | Risk policy enforcement, ALLOW/BLOCK decisions, error propagation, guest actions |
| `order-state-machine.test.js` | 23 | All valid/invalid order status transitions |
| `pricing.test.js` | 21 | Pricing snapshot generation, fee calculation, GST |
| `finance.test.js` | 13 | Wallet transactions, financial operations |
| `payment-gateway.test.js` | 14 | Razorpay/Cashfree HMAC verification, webhook handling, rawBody type safety |
| `partial-cancellation.test.js` | 7 | Partial item cancellation, settlement adjustment |
| `shop-cancellation.test.js` | 19 | Shop-initiated cancellation, penalty calculation |
| `shop-balance.test.js` | 15 | Shop wallet operations, balance history |
| `route-planner.test.js` | 9 | Multi-shop route calculation, distance estimation |
| `knowledge-chunking.test.js` | (included) | Knowledge base text chunking |
| `zone.test.js` | 47 | Zone geometry (haversine, pointInPolygon, GeoJSON), CRUD, shop/driver assignment, geo-resolution, pricing/capacity CRUD, exception lifecycle, stats |
| `distributed-lock.test.js` | 11 | Lock acquire/release, Redis fail-closed, concurrent lock |
| `inventory-reservation.test.js` | 9 | Reserve/release, atomicity, rollback |
| `auth-refresh-rotation.test.js` | 13 | Concurrent refresh, replay, token lifecycle |
| `fee-distribution.test.js` | 18 | Penny-split, grossAmount, per-product GST |
| `financial-policy-store.test.js` | 10 | Kv-store CRUD, transaction scoping |
| `cancellation-matrix.test.js` | 22 | Per-stage refunds, idempotent settlements |
| `auth-otp.test.js` | 11 | OTP lifecycle, expiry, lockout |

**Running:** `cd lib/backend && npx mocha` or `npm run test:backend:unit` from root — spec pattern `tests/unit/**/*.test.js`, timeout 5000ms, BDD UI.

## E2E Scenario Coverage (60 scenarios)

60 test scenario files in `lib/backend/tests/e2e/`. Run via `node lib/backend/tests/e2e/run-all-tests.js` (port 3006 required, DB must be seeded; 25-30 min). Full state cleanup (`_cleanup.js`) runs between scenarios — this does REAL Prisma cleanup, not a no-op. Restart the backend first (clears in-memory rate limiter) and clear risk-engine state for test users (see `mem:delivery-app/backend-test-runbook`).

## Common Mistakes

- Direct Prisma mutations bypass the Ownership Engine — always go through the domain's command handlers
- Forgetting to emit events after state changes — consumers depend on the outbox
- Writing to `User.walletBalance` directly without a `WalletTransaction` audit trail
- Assuming a single-shop model — the system supports multi-shop order groups with `OrderGroup`
- Not handling `DeliveryRequest` expiry — drivers must accept within the window
- Bypassing the ConsumerEngine for event dispatch — the outbox pattern is required for ordering guarantees
- Calling the old System B Wallet table (`prisma.wallet`) — this is orphaned; use `User.walletBalance` / `Shop.walletBalance`
- Forgetting to clean up `UserBehaviorProfile`, `UserLoginHistory`, and `SecurityEventLog` between E2E test runs — risk profiles persist and cause OTP blocks
- Using port 3005 when E2E tests expect 3006
- Not restarting the backend between E2E runs — in-memory rate limiter and IP login limits accumulate
