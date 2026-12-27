# Delivery App — Infrastructure Skill

Complete reference for Docker, CI/CD, Kubernetes, Terraform, monitoring, scripts, and environment configuration of the Delivery App.

## Recent Infrastructure Updates (Phase 19+)

### Kubernetes (`infra/kubernetes/`)
- **base/** — 7 production manifests: Deployment (rolling update, maxUnavailable=0), Service (ClusterIP), ConfigMap (ENFORCE mode), HPA (CPU 70%/mem 80%, 2-10 pods), PDB (minAvailable=1), NetworkPolicy (ingress port 3005), Ingress (cert-manager TLS)
- **overlays/** — dev (1 replica, OBSERVE), staging (2 replicas, WARN), prod (4 replicas, ENFORCE)

### Terraform (`infra/terraform/`) — 805 lines across 6 modules
- **foundation/** — IAM roles (backend task, GitHub Actions OIDC), S3 backend with DynamoDB locking
- **networking/** — VPC, 3x public/private subnets, IGW, NAT Gateway, security groups (backend/DB/Redis)
- **kubernetes/** — ECS Fargate cluster, task definition with secrets, service with ALB, circuit breaker
- **observability/** — CloudWatch log groups, CPU/memory/5xx alarms → SNS → email, Prometheus workspace
- **secrets/** — Secrets Manager (DB/JWT/Redis/webhook secrets), SSM Parameter Store
- **disaster_recovery/** — RDS PostgreSQL 15 with replicas, ElastiCache Redis Multi-AZ, S3 backup bucket

### Release Automation (`infra/release/`)
- `build.sh` — Docker image build + push
- `deploy.sh` — Kustomize apply + rollout status
- `rollback.sh` — Kubectl rollout undo
- `Makefile` — build/deploy/rollback/db-backup/db-restore

### CI/CD (`.github/workflows/ci.yml`) — 8 jobs
- `docker-build` — builds backend image on main
- `deploy-staging` — auto-deploys via ECS on main push
- `deploy-production` — manual dispatch only

### Observability (`observability/prometheus-rules.yml`)
- 8 alerting rules: HighErrorRate (>5%), HighLatency (p95 >2s), CircuitBreakerOpen, HighMemoryUsage (>400MB), EventQueueBacklog (>100), HighDbPoolUsage (>80%), RepeatedLoginFailures

---

## 1. Docker Setup

### docker-compose.yml (`docker-compose.yml`)

Three services:

| Service | Image | Port | Purpose |
|---------|-------|------|---------|
| `db` | `postgres:15` | 5432 | Primary database (user: `admin`, password: `adminpassword`, db: `delivery_app_db`) |
| `redis` | `redis:alpine` | 6379 | Session cache, rate limiting, OTP challenges |
| `backend` | Build from `lib/backend/Dockerfile` | 3005 | Express API server |

Backend depends on db + redis (condition: `service_started`). Has a healthcheck: `GET /health` returning 200.

Environment variables passed to backend: `DATABASE_URL`, `PORT`, `JWT_SECRET`, `REFRESH_SECRET`, `NODE_ENV`.

### Backend Dockerfile (`lib/backend/Dockerfile`)

- Base: `node:20-slim`
- Installs `openssl` (required by Prisma)
- Runs `npm ci --omit=dev` (production deps only)
- Copies all source, runs `npx prisma generate`
- Exposes port 3005
- Runs as `USER node` (non-root)
- HEALTHCHECK via `/health` endpoint
- CMD: `npx prisma migrate deploy && node server.js`

---

## 2. Database

### PostgreSQL 15 Configuration

- Host: `loopback-host:5432` (default), configured via `DATABASE_URL` env var
- Connection string format: `postgresql://user:password@host:port/database`
- Managed via Prisma ORM (`@prisma/client` ^6.19.3, `prisma` ^6.19.3 devDep)
- Schema file: `schema.prisma` (frozen — do not modify)
- Migration tool: `npx prisma migrate deploy` (production), `npx prisma migrate dev --name init` (development)

### Prisma Commands

| Command | Action |
|---------|--------|
| `npm run prisma:generate` | Generate Prisma client |
| `npm run prisma:push` | Push schema to DB (dev) |
| `npm run prisma:migrate` | Create & apply migration |
| `npx prisma migrate deploy` | Apply pending migrations (production) |

### Seed Scripts

| Script | What it does |
|--------|-------------|
| `node lib/backend/seed.js` | Creates 20 roles + test users |
| `node lib/backend/seed_full.js` | Full seed with all test data |
| `node lib/backend/seed_admin_users.js` | Adds user for every admin role |
| `scripts/seed_15_shops.js` | Seeds 15 test shops |
| `scripts/seed_test_addresses.js` | Seeds test addresses |

### Key Prisma Models (139 total)

Key models: Role, Permission, User, Shop, Order, OrderGroup, OrderItem, DeliveryProfile, Payment, WalletTransaction, CancellationSettlement, ShopCancellationSettlement, PartialCancellationSettlement, RefundRequest, WithdrawalRequest, PayoutQueue, FinancialPolicy, ShopFinancialPolicy, TaxRule, TaxProfile, TaxAssignment, TaxLedger, OutboxEvent, ProcessedEvent, IdempotencyRecord, AuditLog, BotSession, BotMessage, PromoCode, Banner, Product, Category, SellingType, MasterGroup, and many more.

Models that do NOT exist in schema and use FinancialPolicy as substitute (47 known): assignmentToken, driverLedgerEntry, merchantSettlementPolicy, merchantReserveHold, merchantSettlementEligibility, archiveBatch, archiveToken, archiveManifest, retentionHold, restoreSession, runtimeCircuit, ownership, capture, runtimeDecisionRecord, regionOutboxCursor, replicatedEvent, regionReplicationCheckpoint, runtimeSLO, runtimeSLOWindow, runtimeIncident, recoveryPolicy, session, execution_token, intervention, region, releaseBundle, releaseManifest, productionReadinessReview, environmentPromotion, runtimePolicyVersion, runtimePolicy, billingCycle, usageLedgerEntry, invoiceLineItem, invoiceSeal, resourceLedgerEntry, pricingPolicyVersion, reconciliationSnapshot, creditAdjustment, pricingSnapshot, routePlanVersion, assignmentGroup, routeStop, routePlanPointer, and more.

---

## 3. Redis

- Image: `redis:alpine`, port 6379
- Production URL: `REDIS_URL=redis://loopback-host:6379`
- Socket.io uses `@socket.io/redis-adapter` for horizontal scaling
- **Usage**: Session caching, rate limiting counters (login, refresh, API), OTP challenge storage, bot detection counters, idempotency locks (distributed), circuit breaker state
- Redis is optional in dev (falls back to in-memory), required in production

---

## 4. CI/CD

### GitHub Actions Workflow (`.github/workflows/ci.yml`)

Triggers: push to `main`/`develop`, PR to `main`.

Five jobs run in parallel:

| Job | Runner | Steps |
|-----|--------|-------|
| `backend-lint` | ubuntu-latest | checkout, setup-node 18, `npm ci`, `npm run lint` (optional) |
| `backend-tests` | ubuntu-latest | checkout, setup-node 18, `npm ci`, `npm run test:backend:unit`, integration tests (optional) |
| `flutter-analyze` | ubuntu-latest | checkout, Flutter 3.22.x via subosito action, `flutter pub get`, `flutter analyze --no-pub` |
| `flutter-tests` | ubuntu-latest | checkout, Flutter 3.22.x, `flutter pub get`, `flutter test` |
| `security-audit` | ubuntu-latest | checkout, setup-node 18, `npm ci` (backend), `npm audit --audit-level=high` (continue-on-error) |

---

## 5. Kubernetes

### Structure (`infra/kubernetes/`)

```
infra/kubernetes/
  base/
    kustomization.yaml          # Base kustomization (apiVersion: kustomize.config.k8s.io/v1beta1, kind: Kustomization)
  overlays/
    dev/kustomization.yaml      # Dev overlay (stub)
    staging/kustomization.yaml  # Staging overlay (stub)
    prod/kustomization.yaml     # Production overlay (stub)
```

The kustomization files are currently stubs (only apiVersion + kind). Real manifests (Deployment, Service, ConfigMap, Secret, Ingress) would be added under `base/` with environment-specific overrides in `overlays/`.

---

## 6. Terraform

### Structure (`infra/terraform/`)

```
infra/terraform/
  foundation/main.tf        # Foundation resources (stub: "# Terraform configuration module")
  networking/main.tf        # Networking (stub)
  secrets/main.tf           # Secrets management (stub)
  observability/main.tf     # Monitoring stack (stub)
  kubernetes/main.tf        # GKE/EKS provisioning (stub)
  disaster_recovery/main.tf # DR configuration (stub)
```

All Terraform modules are currently stubs, awaiting real infrastructure provisioning.

---

## 7. Observability

### Observability Docs (`observability/`)

| File | Contents |
|------|----------|
| `01_slos.md` | 10 SLOs with targets, measurement methodology, violation responses |
| `02_error_budget.md` | Error budgets per SLO, burn rate alerts, recovery actions |
| `03_alert_matrix.md` | P0/P1/P2 alerts, conditions, routing, silencing rules |
| `04_dashboard_spec.md` | 4 dashboard specs (Outbox Pipeline, Consumer Reliability, Financial Integrity, Governance Runtime) |
| `observation-triggers.md` | Additional observation triggers |
| `weekly-report-01.md` | Sample weekly observability report |
| `runbooks/` | 5 runbooks: publisher-stuck, consumer-retry-storm, dlq-growth, governance-failure, settlement-delay |

### Metrics

- Prometheus metrics endpoint: `GET /metrics`
- Requires `METRICS_SCRAPER_KEY` bearer token (or no auth if env var is empty — guarded in Phase 5b)
- Default metric types: rate counters for outbox events, consumer completion, wallet transactions, settlements, governance actions

### Logging

- Winston logger with daily rotate file (`winston-daily-rotate-file`)
- Morgan HTTP request logging
- Console.log statements (checked for sensitive data by scrutiny script)
- Logs are unstructured text by default

---

## 8. Scripts

### release_gate.sh (`scripts/release_gate.sh`)

Runs in order (all with `|| true` — non-failing):
1. `flutter analyze` → `artifacts/flutter-analyze.log`
2. `flutter test --coverage` → `artifacts/flutter-test.log`
3. `flutter test integration_test -d windows` → `artifacts/integration.log`
4. `npm run test` → `artifacts/backend-unit.log`
5. `npm run e2e` → `artifacts/e2e.log`
6. `scripts/collect_artifacts.sh`
7. `scripts/verify_no_feature_changes.sh`
8. Exports `RC_STATUS` (PASS/FAIL)

### production_scrutiny.js (`scripts/production_scrutiny.js`)

11 modules, 149 possible points, A-F grade (90%+ = Production Ready):

| Module | What it checks | Points |
|--------|---------------|--------|
| A | Project metadata, package.json, Docker assets, Prisma schema | 10 |
| B | Every `prisma.XXX`/`tx.XXX` ref vs 139 real models + 47 known substitutes | 2 (critical) |
| C | Rate limiters, auth middleware, Helmet, body limits, JWT algo, webhooks, password policy | 18 |
| D | parseInt isNaN guards, body size limits, param validation | 4 |
| E | Sensitive data logging, System A wallet pattern, async store usage | 5 |
| F | Frozen zone git diff check, commit log | 2 |
| G | CORS, PORT config, error handler, 404, graceful shutdown, upload security | 10 |
| H | Cancellation System A usage, settlement fields, FinancialPolicy coverage | 5 |
| I | Flutter analyze (if SDK available), debug print detection | 2 |
| J | Test file inventory, optional test runner (`--run-tests`) | 6 |
| K | Final scoring (A-F grade) | — |

Usage:
- `node scripts/production_scrutiny.js` — full audit (~1s)
- `node scripts/production_scrutiny.js --run-tests` — also runs tests (~2min)
- `node scripts/production_scrutiny.js --quick` — skip static analysis

### b6_certification (`scripts/b6_certification/`)

7 scripts for MS-PR5 B6 certification gate:
| Script | Scenario |
|--------|----------|
| `1_crash_injection.js` | Crash during event processing |
| `2_concurrent_replay.js` | Concurrent replay handling |
| `3_long_running_consumer.js` | Long-running consumer stability |
| `4_financial_conservation.js` | Financial invariant preservation |
| `5_deployment_safety.js` | Safe deployment verification |
| `6_schema_evolution_replay.js` | Schema evolution replay |
| `run_all.js` | Runs all B6 certification scenarios |

Run via: `npm run certify:b6` (requires `.env` + running backend)

### Other Scripts

| Script | Purpose |
|--------|---------|
| `scripts/collect_artifacts.sh` | Collects build artifacts for release gate |
| `scripts/verify_no_feature_changes.sh` | Ensures no unintended feature changes |
| `scripts/check_addresses.sql` | SQL check for addresses |
| `scripts/check_products.sql` | SQL check for products |
| `scripts/count_active_shops.sql` | Count active shops |
| `scripts/count_by_shop.sql` | Count by shop |
| `scripts/shop_locations.sql` | Shop location data |
| `scripts/user_addresses.sql` | User address data |
| `scripts/verify.sql` | General data verification |

---

## 9. Environment Configuration

### Required Env Vars (fails on startup if missing)

| Variable | Description |
|----------|-------------|
| `JWT_SECRET` | 64-char hex string for JWT signing (`openssl rand -hex 64`) |
| `REFRESH_SECRET` | Different 64-char hex string for refresh tokens |
| `DATABASE_URL` | PostgreSQL connection string |

### Optional/Optional-Required Env Vars

| Variable | Default | Purpose |
|----------|---------|---------|
| `PORT` | 3006 (dev) / 3005 (docker) | Server port |
| `ALLOWED_ORIGINS` | `http://loopback-host:3000,http://loopback-host:3005` | CORS origins (comma-separated) |
| `LOGIN_RATE_LIMIT` | From `rate-limit-settings.json` loginMax | Login attempts/hr/IP |
| `UPLOAD_DIR` | `./uploads` | Local upload directory |
| `CDN_BASE_URL` | `https://cdn.delivery-app.local` | CDN base URL for production |
| `LOCAL_UPLOADS_URL` | `http://loopback-host:3000` | Dev upload fallback URL |
| `OWNERSHIP_ENFORCEMENT_MODE` | `OBSERVE` | `OBSERVE` (log) or `ENFORCE` (block) |
| `SENDGRID_API_KEY` | — | SendGrid email API key |
| `FROM_EMAIL` | `noreply@delivery-app.local` | Sender email |
| `FIREBASE_SERVICE_ACCOUNT_PATH` | — | Firebase admin SDK path |
| `RAZORPAY_KEY_ID` | — | Razorpay API key |
| `RAZORPAY_KEY_SECRET` | — | Razorpay API secret |
| `RAZORPAY_WEBHOOK_SECRET` | — | Razorpay webhook HMAC secret |
| `CASHFREE_WEBHOOK_SECRET` | — | Cashfree webhook HMAC secret |
| `STRIPE_SECRET_KEY` | — | Stripe API key (optional) |
| `AWS_ACCESS_KEY_ID` | — | AWS S3 access key |
| `AWS_SECRET_ACCESS_KEY` | — | AWS S3 secret key |
| `AWS_REGION` | `us-east-1` | AWS region |
| `AWS_S3_BUCKET` | `delivery-app-uploads` | S3 bucket name |
| `REDIS_URL` | `redis://loopback-host:6379` | Redis connection (production) |
| `METRICS_SCRAPER_KEY` | — | Bearer token for /metrics |
| `SMTP_HOST` | `smtp.delivery-app.local` | SMTP server |
| `SMTP_PORT` | 587 | SMTP port |
| `SMTP_USER` | — | SMTP user |
| `SMTP_PASS` | — | SMTP password |
| `APP_URL` | `https://your-domain.com` | App URL for links |
| `MINIO_ENDPOINT` | `loopback-host` | MinIO/S3-compatible endpoint |
| `MINIO_PORT` | 9000 | MinIO port |
| `MINIO_ACCESS_KEY` | `minioadmin` | MinIO access key |
| `MINIO_SECRET_KEY` | `minioadmin` | MinIO secret key |

---

## 10. Security Infrastructure

### Gitleaks (`.gitleaks.toml`)

Configuration for secrets scanning with 8 custom rules:

| Rule ID | What it detects |
|---------|----------------|
| `delivery-app-jwt-secret` | Hardcoded JWT_SECRET/REFRESH_SECRET |
| `delivery-app-db-connection-string` | PostgreSQL credentials in source |
| `delivery-app-minio-credentials` | MinIO credentials |
| `delivery-app-firebase-api-key` | Firebase API keys (`AIzaSy...`) |
| `delivery-app-payment-webhook-secret` | Cashfree/Razorpay webhook secrets |
| `delivery-app-keystore-password` | Android keystore passwords |
| `delivery-app-sendgrid-key` | SendGrid API keys (`SG.xxx`) |
| `delivery-app-aws-key` | AWS access keys (`AKIA`/`ASIA`) |

Allowlist excludes: test/spec files, docs/security, .env.example, node_modules, build output, .git, reports.

Usage: `gitleaks detect --source . --config .gitleaks.toml -v`

### npm Audit

| Command | Action |
|---------|--------|
| `npm run security:audit` | Runs `npm audit` on root + `lib/backend` |
| `npm run security:sbom` | Generates CycloneDX SBOM to `reports/sbom/bom.json` |

### Frozen Zones

The following files/directories must NEVER be modified (enforced by scrutiny script):
- `docs/`
- `lib/backend/`
- `infra/`
- `schema.prisma`
- `docker-compose.yml`

---

## 11. Upload Infrastructure

- Local upload directory: `UPLOAD_DIR=./uploads` (empty dir, configurable)
- Production: AWS S3 (`@aws-sdk/client-s3`, `multer-s3` for streaming uploads)
- Dev fallback: MinIO (S3-compatible, configurable via `MINIO_*` env vars)
- CDN: `CDN_BASE_URL` for production cloud storage
- Local fallback URL: `LOCAL_UPLOADS_URL`
- Multer middleware for file upload handling
- Media stored in `MediaAsset` Prisma model

---

## 12. Public Assets

### Web Directory (`web/`)

```
web/
  favicon.png
  icons/
    Icon-192.png
    Icon-512.png
    Icon-maskable-192.png
    Icon-maskable-512.png
  index.html
  manifest.json
```

`index.html`: Flutter web entry point with iOS meta tags, apple-touch-icon, favicon, manifest link. Loads `flutter_bootstrap.js`.

`manifest.json`: PWA manifest with standalone display, portrait-primary orientation, 4 icon sizes (192/512 regular + maskable).

---

## 13. Cross-Reference: E2E Infrastructure Tests

E2E scenarios that test infrastructure components:

| E2E Scenario Tag | What it tests |
|-----------------|---------------|
| `INFRASTRUCTURE` | Health check at `/health`, port binding, server start |
| `DATABASE` | DB connectivity via Prisma, basic CRUD operations |
| `RATE_LIMIT` | Rate limiter behavior (login, refresh, API) |
| `CIRCUIT_BREAKER` | Circuit breaker open/close/half-open states |
| `IDEMPOTENCY` | Idempotency middleware with idempotency key |
| `PAYMENT_GATEWAY` | Webhook signature verification |
| `SEEDING` | Seed scripts produce expected data |

---

## 14. Release Process

### B6 Certification Gate

`npm run certify:b6` runs `scripts/b6_certification/run_all.js` which executes 6 scenarios (crash injection, concurrent replay, long-running consumer, financial conservation, deployment safety, schema evolution). Requires running backend + seeded data.

### Scrutiny Checks

Before release, run:
- `npm run scrutiny` — structural audit (132/149 = Grade B typical)
- `npm run scrutiny:full` — includes test runner
- Must pass flutter analyze (0 errors, 0 warnings)
- Must pass flutter test (172/172)
- Must pass backend unit tests (902/902)
- Must pass E2E (60/60)

### Release Gate

`scripts/release_gate.sh` runs all checks (non-failing), collects artifacts, verifies no feature changes, and sets `RC_STATUS=PASS` or `FAIL`.

---

## 15. Key Infrastructure Dependencies

| Package | Version | Purpose |
|---------|---------|---------|
| `pg` | ^8.21.0 | PostgreSQL driver |
| `@prisma/client` | ^6.19.3 | ORM |
| `prisma` | ^6.19.3 | Schema management (devDep) |
| `ioredis` | ^5.11.1 | Redis client |
| `@socket.io/redis-adapter` | ^8.3.0 | Socket.io Redis scaling |
| `express-rate-limit` | ^8.5.2 | Rate limiting middleware |
| `helmet` | (via express) | Security headers |
| `morgan` | ^1.10.0 | HTTP request logging |
| `winston` | ^3.19.0 | Structured logging |
| `multer` | ^1.4.5-lts.2 | File upload handling |
| `multer-s3` | ^3.0.1 | S3 streaming uploads |
| `@aws-sdk/client-s3` | ^3.1064.0 | AWS S3 SDK |
| `dotenv` | ^16.6.1 | Environment variable loading |
| `cors` | ^2.8.6 | CORS middleware |
| `nodemailer` | ^9.0.1 | SMTP email sending |
| `@sendgrid/mail` | ^8.1.6 | SendGrid email API |
