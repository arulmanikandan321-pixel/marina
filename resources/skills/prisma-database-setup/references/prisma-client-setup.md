# Prisma Client Setup (delivery_app)

Generate and instantiate the Prisma client for the classic Prisma 6.x workflow
(`prisma-client-js`), JavaScript.

## 1. Install dependencies

Already installed in `lib/backend/package.json`:
- `prisma` (devDependency, ^6.19.3)
- `@prisma/client` (dependency, ^6.19.3)

## 2. Generator block

`schema.prisma` (repo root):

```prisma
generator client {
  provider      = "prisma-client-js"
  binaryTargets = ["native", "debian-openssl-3.0.x"]
}
```

The classic generator emits into `node_modules/@prisma/client` — no explicit
`output` path (unlike Prisma 7's `prisma-client` provider).

## 3. Generate

```bash
npm run prisma:generate   # from repo root: npx prisma generate
```

Re-run after every `schema.prisma` change. The backend reads the generated client
via `@prisma/client` in `lib/backend/prisma.js`.

## 4. Instantiate — single shared instance

Never create a new `PrismaClient` per module. Use the project singleton:

```js
// lib/backend/prisma.js
const prisma = require('./prisma');
```

This gives you:
- one connection pool (`connection_limit=25&pool_timeout=10`)
- ownership-enforcement extension (`prisma.ownership.js`)
- DB latency telemetry (`telemetry/metrics`)
- request capture (`api/prisma.capture`)

## 5. Migrations

Incremental migrations live in `migrations/` (baselined to the current schema on
2026-08-01). Use `npm run prisma:migrate` for dev. Prod Dockerfile runs
`npx prisma migrate deploy`.
