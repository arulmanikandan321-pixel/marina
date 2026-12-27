# Delivery App — Flutter Frontend Reference

## App Architecture Overview

The Delivery App uses a **multi-flavor entrypoint** pattern with four separate `main_*.dart` files, each bootstrapping a different GoRouter + Riverpod ProviderScope:

| Entrypoint | Flavor | Router | Theme |
|---|---|---|---|
| `lib/main.dart` | Legacy (Driver routes + splash) | MaterialApp + `DriverRoutes.generateRoute` | Blue material |
| `lib/main_customer.dart` | Customer App | `customerRouterProvider` (GoRouter) | `AppTheme.lightTheme` / `AppTheme.darkTheme` |
| `lib/main_admin.dart` | Admin Portal | `routerProvider` (GoRouter) | `AppTheme.lightTheme` / `AppTheme.darkTheme` with toggle via `themeModeProvider` |
| `lib/main_driver.dart` | Driver App | `driverRouterProvider` (GoRouter) | Green Material 3 |
| `lib/main_merchant.dart` | Merchant Portal | `merchantRouterProvider` (GoRouter) | `AppTheme.lightTheme` / `AppTheme.darkTheme` |

### Key architectural decisions
- All flavors use `flutter_riverpod` for state management, wrapped in `ProviderScope` at the root
- All modern flavors use `MaterialApp.router` with GoRouter for declarative routing
- `lib/main.dart` (legacy) uses `MaterialApp` + Navigator 1.0 with `AppNavigatorObserver` + `AppProviderObserver` for auth enforcement
- `lib/main.dart` bootstraps Firebase (`Firebase.initializeApp()`), `main_customer.dart` does not (Firebase-free customer app), `main_merchant.dart` does

## State Management (Riverpod)

The app uses Riverpod extensively with these patterns:

**Global Auth State** (`lib/admin_providers.dart`):
- `authStateProvider` — `StateNotifierProvider<AuthStateNotifier, String?>` — JWT token as string, restored from `FlutterSecureStorage`
- `permissionsProvider` — `FutureProvider.autoDispose<List<String>>` — decodes JWT role, returns `['*']` for admin roles (wildcard)
- `isSuperAdminProvider` — `Provider<bool>` — checks if permissions contain `'*'`
- `currentUserProvider` — `FutureProvider.autoDispose<Map<String, dynamic>?>` — user profile from `/api/profile`
- `mutationProvider` — `StateNotifierProvider<MutationNotifier, MutationState>` — loading/error wrapper for all write operations
- `isGlobalLoadingProvider` — `Provider<bool>` — derived from mutationProvider for modal barrier

**Customer Providers** (`lib/customer_providers.dart`):
- `cartProvider` — `StateNotifierProvider<CartNotifier, List<CartItem>>` — offline-capable cart via SQFlite
- `customerCategoriesProvider` — `FutureProvider<List<dynamic>>` — categories from `/api/categories`
- `customerPromosProvider` — `FutureProvider<List<dynamic>>` — active promo codes
- `customerShopsProvider` — `FutureProvider<List<dynamic>>` — verified shops
- `userAddressesProvider` — `FutureProvider<List<dynamic>>` — user delivery addresses
- `userProfileProvider` — `FutureProvider<Map<String, dynamic>?>` — user profile
- `userOrdersProvider` — `FutureProvider<List<dynamic>>` — user order history
- `userFavoritesProvider` — `FutureProvider.autoDispose<Set<int>>` — favorite product IDs
- `paginatedMarketplaceProvider` — `StateNotifierProvider.autoDispose<PaginationNotifier, PaginationState>` — paginated product feed with Fisher-Yates shuffle

**Customer State (`lib/customer/state/`)**:
- `catalog_provider.dart` — `categoriesProvider`, `selectedCategoryProvider`, `productsProvider` (FutureProvider.family)
- `cart_provider.dart` — `cartProvider` — `CartNotifier` with addItem/updateQuantity/clearCart backed by `CartService`
- `checkout_provider.dart` — `checkoutStateProvider` (StateProvider<CheckoutState>), `checkoutDraftProvider` (StateNotifier<AsyncValue<CheckoutDraft?>>) with initializeDraft/setAddress/setPaymentMethod/completeCheckout
- `app_config_provider.dart` — `appConfigProvider` (FutureProvider<AppConfig>), `appConfigHomeProvider` (Provider<HomeConfig>)
- `cursor_pagination_notifier.dart` — `CursorPaginationNotifier` — cursor-based infinite scroll for product feed
- `tracking_provider.dart` — reactive real-time order tracking

**Auth Provider** (`lib/shared/auth/providers/auth_provider.dart`):
- `authProvider` — `StateNotifierProvider<AuthNotifier, bool>` — login/logout with secure storage + cache invalidation

**Order Providers** (`lib/order_providers.dart`):
- `orderDetailsProvider` — `FutureProvider.family.autoDispose<Map<String, dynamic>, String>` — single order by ID
- Polling-based reactive updates with jitter (5s base, max 60s backoff)
- `OrderStatus` enum with typed parsing from backend strings (placed/pending/accepted/preparing/assigned/driverAssigned/readyForPickup/onTheWay/delivered/cancelled/unknown)

**Analytics** (`lib/services/`):
- `AnalyticsService` — event logging pipeline: validate → redact (PII stripping) → dispatch
- `AnalyticsEvent` — immutable event model with eventId, eventName, orderGroupId, sessionId, platform, appVersion, environment
- `AnalyticsValidator` — validates required fields and schema compliance
- `AnalyticsRedaction` — strips PII before dispatch
- `AnalyticsDispatcher` — sends to backend `/api/analytics/events` with retry logic

**Theme** (`lib/shared/theme/`):
- `themeModeProvider` — `StateNotifierProvider<ThemeModeNotifier, ThemeMode>` — persisted to `SharedPreferences`
- `AppTheme` — `lightTheme` and `darkTheme` using Material 3 with `colorSchemeSeed: Colors.blue`

**Admin Providers** (`lib/admin_providers.dart` — shared across customer and admin):
- `driverProfileProvider`, `myWithdrawalsProvider`, `myDriverOrdersProvider`, `driverBalanceProvider`, `walletBalanceProvider`
- `adminDashboardProvider`, `systemHealthProvider`, `systemReliabilityProvider`
- `adminWithdrawalsProvider`, `adminAllOrdersProvider`, `adminAuditLogsProvider`
- `adminDriversProvider`, `adminUsersProvider`, `adminShopsProvider`
- `allRolesProvider`, `allPermissionsProvider`
- `adminServiceZonesProvider`, `adminServiceZonesGeoJsonProvider`
- `adminPayoutsProvider` (family by shopId), `driverLeaderboardProvider`
- `inventoryLogsProvider`, `adminSecurityEventsProvider`
- `adminReviewsProvider`, `adminPromosProvider`
- `adminSupportTicketsProvider`, `adminGovernanceProvider`
- `adminPayoutOrchestrationProvider`, `adminLoyaltyProvider`
- `merchantAnalyticsProvider`, `shopVerificationProvider`
- `userSessionsProvider`, `driverDocumentsProvider`
- `shopDashboardProvider`, `systemSettingsProvider`
- `userReputationProvider` (family by userId)

**Note**: All admin `FutureProvider`s now wrap API calls in `try/catch` with default return values for their types, preventing unhandled async errors from crashing the widget tree.

**GST Config** (`lib/services/gst_config_service.dart`):
- Singleton `GstConfigService.instance` — loads from `/api/app-config` with 5-min cache TTL
- Provides: `gstRates` (by masterGroup:sellType:item), `gstRateOverrides`, `platformFee`, `deliveryPerKmFee`, `deliveryFeeGstRate`, `platformFeeGstRate`, `packagingFeeGstRate`, `multiShopFee`, `waitRiskFee`, `deliveryRouteRadius`, `deliveryTiers`, `shopPackageFee` (global + per-shop overrides)

## Navigation (GoRouter)

**Customer Router** (`lib/customer/navigation/router.dart`):
- `customerRouterProvider` — `Provider<GoRouter>` with auth redirect
- Public paths: `/login`, `/home`, `/search`
- Auth guard redirects unauthenticated users to `/login`, logged-in users away from `/login` to `/home`
- Routes wrap inside `CustomerShell` (ShellRoute) — provides bottom NavigationBar with 6 destinations: Home, Search, Cart, Orders, Chat, Profile
- Full route tree: `/login`, `/home`, `/search`, `/cart`, `/cart/checkout`, `/cart/checkout/confirmation`, `/chat`, `/orders`, `/orders/detail`, `/profile`, `/addresses`

**Admin Router** (`lib/admin/navigation/router.dart`):
- `routerProvider` — `Provider<GoRouter>` with session guard + permission guard
- Routes wrap in `AdminShell` (ShellRoute) — provides sidebar + top bar + command palette
- Emergency route: `/admin/emergency-lock` (no shell)
- Loading route: `/admin/loading`
- 70+ routes under `/admin/` — see admin-panel skill for full list

**Driver Router** (`lib/driver/navigation/router.dart`):
- `driverRouterProvider` — GoRouter with driver-specific auth guard
- Routes for driver dashboard, assignments, earnings, profile, settings

**Merchant Router** (`lib/shop_owner/navigation/merchant_router.dart`):
- `merchantRouterProvider` — GoRouter with merchant auth guard
- Routes for product management, order management, shop settings, analytics

### GoRouter Migration Status

**46 files partially migrated** from `Navigator.push` to `context.push()`/`context.go()`. Key screens (splash, login, checkout, admin dashboards, driver/market/owner screens) now use GoRouter. Remaining screens have `// TODO: migrate to GoRouter` comments for future route registration.

### Auth Guards

**AuthGuard Widget** (`lib/auth_guard.dart`):
- `ConsumerWidget` that renders `child` only if user has `requiredPermission`
- Wildcard `'*'` for Master/Super Admin (all admin roles get `['*']`)
- Falls back to `SizedBox.shrink()` if permission denied

**AppNavigatorObserver** (`lib/app_navigator_observer.dart`):
- Watches all Navigator 1.0 pushes, redirects to LoginScreen if token is null/empty

**AppProviderObserver** (`lib/app_observer.dart`):
- Intercepts `AsyncError` states from ALL providers
- Handles `AuthException` (SESSION_EXPIRED → force login, AUTH_REQUIRED → silent)
- Handles `ForbiddenException` (shows snackbar)
- Uses `messengerKey` (GlobalKey<ScaffoldMessengerState>) for global snackbars

**Session Guard** (`lib/admin/navigation/guards/session_guard.dart`):
- Checks `SessionState.isAuthenticated`, redirects to `/login` if false
- Verifies admin role in `adminRoles` set: MASTER_ADMIN, SUPER_ADMIN, ADMIN, MODERATOR, FINANCE, SUPPORT, ANALYST
- Non-admin roles get redirected to `/home`

**Permission Guard** (`lib/admin/navigation/guards/permission_guard.dart`):
- Checks `PermissionState.can(requiredPermission)`, redirects to `/admin/dashboard` if denied

## API Layer

**EnterpriseApiClient** (`lib/api_service.dart`):
- A custom `http.BaseClient` wrapping `http.Client` (4616 lines total for ApiService)
- Automatic JWT injection from `ApiService.jwtToken` static variable
- Forces `content-type: application/json` for POST/PUT/PATCH
- 30-second timeout with friendly error message
- Handles nodemon restart mid-response (FormatException with extension byte)
- 401/403 interceptor clears secure storage globally
- Response caching layer for GET endpoints
- Retry logic with exponential backoff
- Base URL computed from `ApiService.baseUrlWithoutApi`

**ApiService static methods** (key endpoints):
- Auth: `login()`, `register()`, `logout()`, `verifyOtp()`, `refreshToken()`, `forgotPassword()`, `resetPassword()`
- Profile: `fetchUserProfile()`, `updateProfile()`, `fetchAddresses()`, `addAddress()`, `deleteAddress()`
- Catalog: `fetchCategories()`, `fetchProductsForCategory()`, `fetchShops()`, `fetchShop()`, `searchProducts()`
- Cart/Orders: `fetchCart()`, `addToCart()`, `updateCartItem()`, `removeCartItem()`, `placeOrder()`, `fetchMyOrders()`, `fetchOrderDetails()`
- Payments: `fetchPaymentMethods()`, `initiatePayment()`, `verifyPayment()`
- Admin: `fetchAdminDashboard()`, `fetchSystemHealth()`, `fetchAllUsers()`, `fetchDrivers()`, `fetchRoles()`, `fetchPermissions()`, `fetchServiceZones()`, `fetchSecurityEvents()`, `fetchAdminReviews()`, `fetchSupportTickets()` — and 50+ more
- Promos: `fetchPromoCodes()`, `applyPromo()`, `removePromo()`
- Wallet: `fetchMyWalletBalance()`, `fetchMyWithdrawals()`
- Global search: `globalSearch(query)` — searches templates, categories, shops, products

**Custom exception types**: `AuthException`, `ForbiddenException`

**Implementation notes**:
- `_extractList()` removed — unused dead code eliminated
- `_processResponse()` generic cast fixed for type safety across all response types

## Screens

### Customer Screens (`lib/customer/screens/`)

| Screen | File | Description |
|---|---|---|
| CustomerHomeScreen | `home_screen.dart` | Category tabs + infinite scroll product grid, delivery address selector, out-of-zone indicator, responsive layout (1/2/3 columns) |
| CustomerSearchScreen | `search_screen.dart` | Debounced search (300ms), category filter chips, results in infinite scroll grid |
| CustomerCartScreen | `cart_screen.dart` | Cart items with quantity controls, promo code input, bill breakdown (subtotal, GST, delivery fee, platform fee, packaging fee, multi-shop fee, wait risk fee, discount, total), checkout button |
| CustomerCheckoutScreen | `checkout_screen.dart` | Address selection, payment method selection, Razorpay/Cashfree integration, order summary, place order |
| CustomerOrderConfirmationScreen | `order_confirmation_screen.dart` | Success animation, order number, estimated delivery time, track order button |
| CustomerOrdersScreen | `orders_screen.dart` | Tabbed view: Active / History, pull-to-refresh, status badges |
| CustomerOrderDetailScreen | `order_detail_screen.dart` | Full order details, item list, delivery timeline, driver tracking, cancellation support |
| CustomerProfileScreen | `profile_screen.dart` | User info, edit profile, address book, payment methods, settings, logout |
| CustomerLoginScreen | `login_screen.dart` | Email/password login with validation, forgot password link, registration link |
| CustomerChatbotScreen | `chatbot_screen.dart` | AI-powered customer support chatbot, message bubbles, typing indicator |
| WaitingApprovalScreen | `waiting_approval_screen.dart` | Post-registration pending approval state |
| OrderTrackingScreen | `order_tracking_screen.dart` | Real-time map with driver location, order status timeline, OTP display |
| OrderHistoryScreen | `order_history_screen.dart` | Paginated order history with filters by status |

### Root Customer Screens (`lib/*.dart`)

| Screen | File | Description |
|---|---|---|
| HomeScreen | `home_screen.dart` | Legacy home with flash cards, category grid, lazy loading |
| ShopScreen | `shop_screen.dart` | Shop detail with products, info, reviews |
| FoodDetailScreen | `food_detail_screen.dart` | Product detail with carousel, description, reviews, add-to-cart, GST integration, bill preview |
| CartScreen | `cart_screen.dart` | Full cart using CartItem widget |
| CheckoutScreen | `checkout_screen.dart` | Legacy checkout flow |
| CartScreen (new) | `cart_screen.dart` | Also at root — the actual cart implementation |
| ManageAddressScreen | `manage_address_screen.dart` | Address CRUD with map picker, geocoding |
| MyOrdersScreen | `my_orders_screen.dart` | Tabbed active/history with pull-to-refresh |
| OrderDetailsScreen | `order_details_screen.dart` | Order detail with items, status, timeline |
| ProfileScreen | `profile_screen.dart` | Customer profile with settings |
| FavoritesScreen | `favorites_screen.dart` | Saved/favorite products grid |
| MyWalletScreen | `my_wallet_screen.dart` | Wallet balance, transaction history, withdrawals |
| AllCategoriesScreen | `all_categories_screen.dart` | Grid of all product categories |
| AllShopsScreen | `all_shops_screen.dart` | Grid/list of all shops |
| FilteredProductsScreen | `filtered_products_screen.dart` | Products filtered by category/price/dietary |
| MapPickerScreen | `map_picker_screen.dart` | Google Maps-style location picker |
| LiveTrackingScreen | `live_tracking_screen.dart` | Live order map tracking |
| SplashScreen | `splash_screen.dart` | Splash with Firebase check + auto-login |
| LoginScreen | `login_screen.dart` | Login form |
| SignInScreen | `signin_screen.dart` | Alternative sign in |
| SignUpScreen | `signup_screen.dart` | Registration form |
| RegistrationScreen | `registration_screen.dart` | Multi-step registration |
| ForgotPasswordScreen | `forgotpassword_screen.dart` | Password reset flow |
| ChangePasswordScreen | `changepassword_screen.dart` | In-app password change |
| OtpVerificationScreen | `otp_verification_screen.dart` | OTP input for login/verification |
| VerificationScreen | `verification_screen.dart` | Account verification status |
| NotificationCenterScreen | `notification_center_screen.dart` | Notification history list |
| SettingsScreen | `settings_screen.dart` | App settings, theme toggle, notifications |
| SubscriptionScreen | `subscription_screen.dart` | Premium subscription plans |
| RewardsDashboardScreen | `rewards_dashboard_screen.dart` | Loyalty points, rewards, history |
| CustomerLoyaltyScreen | `customer_loyalty_screen.dart` | Loyalty program detail |
| CustomerAccountCenterScreen | `customer_account_center_screen.dart` | Account management hub |
| CustomerOrderTrackingScreen | `customer_order_tracking_screen.dart` | Enhanced order tracking |
| LeaveReviewScreen | `leave_review_screen.dart` | Product/order review form |
| OrderConfirmationScreen | `order_confirmation_screen.dart` | Post-order success |
| OnboardingScreen1/2/3 | `onboarding_screen1/2/3.dart` | 3-step onboarding walkthrough |
| EnterpriseSyncScreen | `enterprise_sync_screen.dart` | Enterprise data sync status |
| CSVExportService | `csv_export_service.dart` | Utility for CSV export of order data |

### Shop Owner Screens (`lib/shop_owner/`)
- `dashboard/screens/dashboard_screen.dart` — shop performance dashboard
- `products/screens/product_list_screen.dart`, `product_form_screen.dart` — product CRUD
- `orders/screens/order_list_screen.dart`, `order_detail_screen.dart` — order management
- `settings/screens/settings_screen.dart` — shop settings
- `analytics/screens/analytics_screen.dart` — shop analytics

### Driver Screens (`lib/driver/`)
- `screens/driver_dashboard_screen.dart` — driver home with earnings, ratings
- `screens/assignments_screen.dart` — delivery assignment list
- `screens/assignment_detail_screen.dart` — single assignment with OTP, proof of delivery
- `screens/earnings_screen.dart` — earnings breakdown, withdrawal
- `screens/profile_screen.dart` — driver profile, documents, vehicle info
- `screens/settings_screen.dart` — driver preferences

## Widgets (`lib/widgets/`)

| Widget | File | Description |
|---|---|---|
| `AppButton` | `app_button.dart` | Primary/secondary/outlined button with loading state, icon support, full-width mode |
| `FoodCard` | `food_card.dart` | Product card with image, title, subtitle, price, quantity controls (+/-/delete) |
| `DishCard` | `dish_card.dart` | Dish-style product card variant |
| `CartItem` | `cart_item.dart` | Cart item model class (id, shopId, shopName, title, subtitle, image, price, originalPrice, appliedDiscount, quantity, gstRate, shopPackagingFee) |
| `DottedDivider` | `dotted_divider.dart` | Dotted/dashed horizontal line separator |
| `CartSummaryWidget` | `cart_summary_widget.dart` | Compact cart summary for bottom sheet |
| `CartSummary` | `cart_summary.dart` | Full cart summary with price breakdown |
| `CheckoutDetailsCard` | `checkout_details_card.dart` | Order summary card in checkout |
| `BillDetailsWidget` | `bill_details_widget.dart` | Itemized bill display (subtotal, fees, GST, total) |
| `OrderTimeline` | `order_timeline.dart` | Step-by-step order progress timeline |
| `OrderStep` | `order_step.dart` | Individual timeline step with icon and label |
| `OrderQueueStatus` | `order_queue_status.dart` | Queue position/batch status indicator |
| `MessageBubble` | `message_bubble.dart` | Chat message bubble (sent/received) |
| `MessageList` | `message_list.dart` | Scrollable chat message list |
| `ChatInputField` | `chat_input_field.dart` | Chat text input with send button |
| `ChatAvatar` | `chat_avatar.dart` | User avatar for chat |
| `ChatProfileCard` | `chat_profile_card.dart` | Contact profile card in chat |
| `BottomSheetScaffold` | `bottom_sheet_scaffold.dart` | Reusable bottom sheet layout |
| `BottomSheetRoute` | `bottom_sheet_route.dart` | Route for bottom sheet navigation |
| `CustomTabBar` | `custom_tab_bar.dart` | Custom tab bar widget |
| `CustomBottomNavBar` | `custom_bottom_nav_bar.dart` | Custom bottom navigation bar |
| `LicenseStatusBadge` | `license_status_badge.dart` | Color-coded license status indicator |
| `CheckoutDetailsCard` | `checkout_details_card.dart` | Checkout summary card |
| `EditProfileInfoCard` | `edit_profile_info_card.dart` | Profile editing card |
| `GeneralSettingsCard` | `general_settings_card.dart` | Settings group card |
| `AddNewCardButton` | `add_new_card_button.dart` | Add payment method button |
| `CardInputField` | `card_input_field.dart` | Credit card input field |
| `ChangeLocationCard` | `change_location_card.dart` | Location change card |
| `CheckBoxField` | `check_box_field.dart` | Custom checkbox field |
| `ScanCardButton` | `scan_card_button.dart` | Card scanner button |
| `SuccessCard` | `success_card.dart` | Success state card |
| `RazorpayCheckout` | `razorpay_checkout.dart` | Razorpay payment integration widget |
| `PremiumCheckoutArea` | `premium_checkout_area.dart` | Premium subscription checkout |

### Shared Widgets (`lib/shared/widgets/`)

| Widget | File | Description |
|---|---|---|
| `AppShell` | `app_shell.dart` | Tab-based shell with configurable NavigationBar and PageView |
| `ErrorUtils` | `error_utils.dart` | `showErrorSnackBar()` and `errorWidget()` for consistent error display |
| `DeliveryTimelineWidget` | `delivery_timeline_widget.dart` | Delivery progress timeline |
| `TagEditor` | `tag_editor.dart` | Tag input/editor widget |
| `ProductImagePicker` | `product_image_picker.dart` | Image picker for product forms |

### Customer Widgets (`lib/customer/widgets/`)

| Widget | File | Description |
|---|---|---|
| `InfiniteScrollGrid` | `infinite_scroll_grid.dart` | Cursor-paginated grid/list with scroll trigger, pull-to-refresh, retry on error, loading/empty/error states |

## Models

| Model | File | Description |
|---|---|---|
| `CartItem` | `cart_item.dart` | id, shopId, shopName, title, subtitle, image, price, originalPrice, appliedDiscount, quantity, gstRate, shopPackagingFee |
| `OrderStatus` | `order_status.dart` | Enum: pending, accepted, preparing, readyForPickup, outForDelivery, delivered, cancelled, refunded — with label, description, color, stepIndex, isTerminal |
| `AppConfig` | `customer/models/app_config.dart` | 12 namespaces: home, loading, images, cache, refresh, search, filters, performance, recommendations, shop, network, analytics — each with typed config classes |
| `CheckoutDraft` | `customer/state/checkout_provider.dart` | Immutable snapshot: id, cartSnapshot, addressId, paymentMethod, subtotal, deliveryFee, platformFee, packageFee, multiShopFee, waitRiskFee, gst, discount, total |
| `AnalyticsEvent` | `services/analytics_event.dart` | eventId, eventName, timestamp, orderGroupId, sessionId, platform, appVersion, environment, durationMs, rawPayload |
| `PaginationState` | `pagination_notifier.dart` | items, isLoading, hasNextPage, currentPage — with copyWith |
| `CursorPaginationState` | `customer/state/cursor_pagination_notifier.dart` | items, cursor, hasMore, isLoading, isRefreshing, lastError |
| `OrderTimelineState` | `customer/models/order_timeline_state.dart` | Steps with status, timestamps, actor info |
| `OrderHistoryMapper` | `customer/models/order_history_mapper.dart` | Maps backend order JSON to display models |
| `MutationState` | `admin_providers.dart` | isLoading, error — for tracking write operations |

## Theme & Styling

**AppTheme** (`lib/shared/theme/app_theme.dart`):
- Material 3 with `colorSchemeSeed: Colors.blue`
- `lightTheme` — `Brightness.light`
- `darkTheme` — `Brightness.dark`
- Both flavors (customer, admin, merchant) use the same AppTheme

**Admin Design System** (`lib/admin/core/design_system/`):
- Foundation: colors, spacing, radius, elevation, typography, breakpoints, animation, shadows, icons
- Layout: card, section, container, grid, tile, divider, panel
- Buttons: button, icon_button, split_button
- Forms: text_field, dropdown, checkbox, switch, search_bar, filter_bar, filter_chips
- Feedback: loading, empty, error, dialog, offline, snackbar, bottom_sheet
- Data: data_table, info_list, timeline, summary_card
- Status: status_badge, status_chip
- Analytics: stat_card
- Navigation: tab_bar, wizard, accordion, sort_dropdown, section_title
- Overlays: popover, floating_panel

## Local Storage

**SQFlite Database** (`lib/shared/storage/sqflite_database.dart`):
- Singleton `LocalDatabase.instance` — `expressfeast_customer.db`
- 15 tables across versions 1-5:
  - `offline_actions` — mutation queue for offline API calls
  - `cart_items` — offline cart with productId, shopId, qty, price_snapshot
  - `cached_catalog` — cold-start catalog cache
  - `sync_state` — last-synced timestamps
  - `checkout_draft` — immutable checkout snapshot
  - `tracked_orders` — local order snapshots
  - `driver_assignment_snapshot` — driver active job
  - `driver_status` — driver online/offline
  - `assignment_action_lock` — idempotency locks
  - `delivery_progress_snapshot` — delivery step tracking
  - `delivery_event_queue` — replay queue
  - `driver_governance_snapshot` — governance events
  - `merchant_mutation_queue` — merchant offline mutations
  - `merchant_cache_orders` / `merchant_cache_products` — merchant offline cache
  - `sync_metadata` — schema version tracking

**SharedPreferences**:
- Theme mode persistence (`theme_mode` key)
- App config cache (`app_config_cache`, `app_config_version`)

**FlutterSecureStorage**:
- JWT token (`userToken` key) — used by `AuthStateNotifier._restoreToken()`

## Services

| Service | File | Description |
|---|---|---|
| `ApiService` | `api_service.dart` | Central HTTP client with all API methods |
| `SocketService` | `socket_service.dart` | Socket.IO client for real-time events (order updates, driver location, OTP, assignments) |
| `RouteService` | `route_service.dart` | OSRM routing via OpenStreetMap |
| `GstConfigService` | `services/gst_config_service.dart` | GST rates, fees, delivery tiers from app-config |
| `AnalyticsService` | `services/analytics_service.dart` | Event analytics pipeline |
| `CartService` | `customer/services/cart_service.dart` | Cart persistence via SQFlite |
| `CheckoutService` | `customer/services/checkout_service.dart` | Checkout draft lifecycle |
| `TrackingService` | `customer/services/tracking_service.dart` | Real-time order tracking |
| `AppConfigService` | `customer/services/app_config_service.dart` | Fetch/cache/parse app settings |
| `CSVExportService` | `csv_export_service.dart` | Export data as CSV |

## Utilities (`lib/utils/`)

| Util | File | Description |
|---|---|---|
| `FoodFilter` | `food_filter.dart` | Veg/Non-veg classification based on keyword matching |
| `BillCalculator` | `bill_calculator.dart` | Full billing engine: subtotal, GST, delivery fee, platform fee, packaging fee, multi-shop fee, wait-risk fee, promo discount, fee GST, total |

## Testing

**26 test files, 172 tests:**

| File | Tests | What It Tests |
|---|---|---|
| `test/widget_test.dart` | 1 | App renders without crashing |
| `test/analytics_test.dart` | 5 | AnalyticsEvent validation, redaction, dispatch |
| `test/cart_item_model_test.dart` | 6 | CartItem model creation, field access |
| `test/app_button_widget_test.dart` | 5 | AppButton variants, loading state, callbacks |
| `test/dotted_divider_widget_test.dart` | 2 | DottedDivider renders correctly |
| `test/license_status_badge_test.dart` | 5 | Badge colors, labels for each status |
| `test/enterprise_design_system_test.dart` | 3 | Design system components |
| `test/customer_cart_screen_test.dart` | 3 | Cart screen widget tests |
| `test/admin_orders_test.dart` | 2 | Admin orders screen |
| `test/delivery_kms_screen_test.dart` | 2 | Delivery KMS screen |
| `test/driver_home_screen_test.dart` | 2 | Driver home screen |
| `test/state_machine_test.dart` | 2 | Order state machine transitions |
| `test/state_views_test.dart` | 21 | All 11 state widgets |
| `test/zone_screens_test.dart` | 11 | ZoneListScreen + ZoneDashboardScreen |
| `test/admin_new_screens_test.dart` | — | Admin new screens |
| `test/admin_screens_test.dart` | — | Admin screens |
| `test/driver_active_delivery_pure_test.dart` | — | Driver active delivery pure logic |
| `test/driver_delivery_coordinator_test.dart` | — | Driver delivery coordinator |
| `test/driver_dispatch_coordinator_test.dart` | — | Driver dispatch coordinator |
| `test/driver_dispatch_poll_test.dart` | — | Driver dispatch poll |
| `test/driver_documents_screen_test.dart` | — | Driver documents screen |
| `test/driver_registration_screen_test.dart` | — | Driver registration screen |
| `test/shop_promotions_screen_test.dart` | — | Shop promotions screen |
| `test/shop_registration_screen_test.dart` | — | Shop registration screen |

Run with: `flutter test`

## Analyzer

- `flutter analyze` passes with **0 errors, 0 warnings**
- Key lint rules in `analysis_options.yaml` enforce consistent code style

## Key File Inventory

| File | Purpose |
|---|---|
| `lib/main.dart` | Legacy entrypoint (Driver routes, Firebase, Navigator 1.0) |
| `lib/main_customer.dart` | Customer app entrypoint (no Firebase, GoRouter) |
| `lib/main_admin.dart` | Admin portal entrypoint (GoRouter, admin socket, theme toggle) |
| `lib/main_driver.dart` | Driver app entrypoint (GoRouter, green theme) |
| `lib/main_merchant.dart` | Merchant portal entrypoint (Firebase, GoRouter) |
| `lib/api_service.dart` | Central HTTP client (4616 lines) |
| `lib/admin_providers.dart` | Global auth state, permissions, shared providers (1307 lines) |
| `lib/auth_guard.dart` | RBAC UI guard widget |
| `lib/app_observer.dart` | Global error handler (AuthException, ForbiddenException) |
| `lib/app_navigator_observer.dart` | Navigator auth check |
| `lib/customer/navigation/router.dart` | Customer GoRouter (ShellRoute + auth redirect) |
| `lib/admin/navigation/router.dart` | Admin GoRouter (ShellRoute + session guard) |
| `lib/customer_providers.dart` | Customer-specific providers (295 lines) |
| `lib/order_providers.dart` | Order state with polling (156 lines) |
| `lib/order_status.dart` | Order status enum |
| `lib/cart_item.dart` | CartItem model |
| `lib/pagination_notifier.dart` | Generic pagination for offset-based APIs |
| `lib/customer/state/cursor_pagination_notifier.dart` | Cursor-based pagination |
| `lib/customer/widgets/infinite_scroll_grid.dart` | Infinite scroll grid/list widget |
| `lib/services/gst_config_service.dart` | GST config singleton (214 lines) |
| `lib/services/analytics_service.dart` | Analytics event pipeline |
| `lib/shared/theme/app_theme.dart` | Material 3 light/dark themes |
| `lib/shared/storage/sqflite_database.dart` | Local SQLite database (227 lines) |
| `lib/responsive_layout.dart` | Responsive breakpoint helper |
| `lib/utils/bill_calculator.dart` | Full billing engine (196 lines) |
| `lib/utils/food_filter.dart` | Veg/non-veg classifier |
| `lib/socket_service.dart` | Socket.IO client (83 lines) |
| `lib/route_service.dart` | OSRM routing client |

## E2E Scenario Cross-Reference

| E2E Scenario | Flutter Screen(s) Exercised |
|---|---|
| 1 — Customer Registration + Login | LoginScreen, SignUpScreen, OTPVerificationScreen |
| 2 — Browse Catalog | CustomerHomeScreen, AllCategoriesScreen, ShopScreen |
| 3 — Product Search | CustomerSearchScreen, FilteredProductsScreen |
| 4 — Cart Management | CustomerCartScreen, CartScreen (food_card.dart) |
| 5 — Checkout + Payment | CustomerCheckoutScreen, RazorpayCheckoutWidget |
| 6 — Order Placement | OrderConfirmationScreen |
| 7 — Order Tracking | CustomerOrderTrackingScreen, LiveTrackingScreen, OrderTimeline |
| 8 — Order History | CustomerOrdersScreen, MyOrdersScreen, OrderHistoryScreen |
| 9 — Profile Management | ProfileScreen, ManageAddressScreen, ChangePasswordScreen |
| 10 — Favorites | FavoritesScreen |
| 11 — Wallet | MyWalletScreen |
| 12 — Promo Codes | CartScreen (promo input), BillCalculator |
| 32 — Admin Login | AdminLoginScreen (web-admin) |
| 33 — Admin Orders | AdminDashboardScreen, AdminOrdersScreen |
| 29 — Driver App | DriverAssignmentScreen, DriverEarningsScreen |
| 18 — Delivery KMS | DeliveryKmsScreen |

## Running the App

```bash
# Customer app
flutter run -t lib/main_customer.dart

# Admin portal
flutter run -t lib/main_admin.dart

# Driver app
flutter run -t lib/main_driver.dart

# Merchant portal
flutter run -t lib/main_merchant.dart

# Legacy (driver routes)
flutter run -t lib/main.dart

# Run all tests
flutter test

# Run integration test (single launch smoke test)
flutter test integration_test -d windows

# Analyze
flutter analyze
```

## Recent Fixes & Known Gotchas

- **Firebase on desktop** — `Firebase.initializeApp()` with no options throws `[core/not-initialized]` on Windows/Linux. All 5 entrypoints use `lib/shared/utils/firebase_init.dart` → `initFirebase()` (returns `FirebaseApp?`; initializes only where native config exists — Android `google-services.json`; logs-and-skips elsewhere). Crashlytics handlers MUST be guarded on `firebaseApp != null`.
- **Unsafe `as` casts on dynamic JSON** — 24 occurrences fixed across 7 files. Use `(value as num?)?.toInt() ?? 0` instead of bare `as int`. Also `Map<String, dynamic>.from(x)` instead of `as Map<String, dynamic>` (jsonDecode returns `Map<dynamic,dynamic>`).
- **FutureProviders without try/catch** — 20+ fixed across 13 provider files. Always wrap API calls in try/catch with default return value for the type.
- **PII logging** — `debugPrint` calls in `api_service.dart:911` removed address title from log output.
- **FocusNode leaks** — 3 fixed in `bulk_action_dialogs.dart`, `shop_bulk_action_dialogs.dart`, `command_palette.dart`.
- **StreamSubscription leak** — `OfflineCoordinator` now calls `_connectivitySubscription?.cancel()` in `dispose()`.
- **login() Bearer token** — fixed to use `http.post()` instead of `EnterpriseApiClient` to avoid sending stale JWT.
- **`int.parse(hex)` crashes** — use `int.tryParse(hex) ?? 0xFF000000` (color parsing).
- **Dead GoRouter try/catch→Navigator fallbacks** — for private (underscore) screen classes the fallback also fails; use direct `Navigator.push` with constructor reference.
