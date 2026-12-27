---
name: prisma-database-setup
description: Guides for configuring Prisma with PostgreSQL in this project (Prisma 6.x classic setup with prisma-client-js, JavaScript). Use when setting up a new environment, changing the DATABASE_URL, troubleshooting connection issues, running migrations, or regenerating the client. Triggers on "configure postgres", "prisma generate", "prisma migrate", "database connection", "DATABASE_URL".
license: MIT
metadata:
  author: prisma (adapted for delivery_app)
  version: "1.0.0"
---

# Prisma Database Setup (delivery_app)

Project-specific Prisma guidance. This project uses the **classic Prisma 6.x** setup:
- Schema at repo root: `schema.prisma` (146 models, PostgreSQL provider)
- Generator: `provider = "prisma-client-js"` (NOT the Prisma 7 `prisma-client` + driver-adapter model)
- JavaScript (not TypeScript); no `prisma.config.ts`
- Shared client singleton: `lib/backend/prisma.js` (import this everywhere, never `new PrismaClient()`)

## When to Apply

- Setting up a new dev/prod environment
- Changing `DATABASE_URL`
- Running `prisma generate` / `prisma migrate` / `prisma db push`
- Troubleshooting database connection issues
- Adding or modifying models in `schema.prisma`

## Quick Reference

### 1. Schema

`schema.prisma` (repo root):

```prisma
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider      = "prisma-client-js"
  binaryTargets = ["native", "debian-openssl-3.0.x"]
}
```

### 2. Environment Variable

In `.env` (gitignored):

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:PORT/DATABASE?schema=public"
```

- Dev uses port **5433** (per AGENTS.md); docker-compose Postgres uses **5432**.
- Special characters in the password must be URL-encoded.

### 3. Generate / Migrate (run from repo root)

```bash
npm run prisma:generate   # npx prisma generate
npm run prisma:migrate    # npx prisma migrate dev
```

Re-run `prisma generate` after every `schema.prisma` change. The client is generated
into `node_modules/@prisma/client` (classic layout) — no explicit `output` needed.

### 4. Instantiate the client

Never `new PrismaClient()` in a controller. Use the singleton:

```js
// lib/backend/prisma.js — shared pool + ownership enforcement + telemetry
const prisma = require('./prisma');
```

## Migrations Baseline (2026-08-01)

The dev DB (`delivery_db` @127.0.0.2:5433) was baselined with a single migration
`migrations/20260801000000_initial_schema_baseline/migration.sql` (146 tables,
8 enums) marked applied. `npm run prisma:migrate` now works incrementally; the
prod Dockerfile runs `npx prisma migrate deploy` (no-op on the baselined DB).

> NOTE: `.gitignore` line 101 ignores `*.sql` — stage the baseline migration with
> `git add -f` if it is ever recreated.

## Common Issues

### "Can't reach database server"
- Confirm the DB is up: `docker compose up -d db redis` (port 5432) or the dev
  instance (port 5433).
- Verify `DATABASE_URL` host/port match the running instance.

### "Authentication failed"
- Check user/password in `DATABASE_URL`; URL-encode special characters.

### "Schema does not exist"
- Ensure `?schema=public` (or the intended schema) is present in the URL.

### "Unknown field/argument" at runtime
- The schema changed but the client is stale. Run `npm run prisma:generate` and
  restart the backend.

### P2012 (missing required field on create)
- `WalletTransaction.userId` and other non-nullable fields are required. Shop-only
  wallet txns must still supply the shop's `ownerId` as `userId`.

## Reference Files

- `references/postgresql.md` — PostgreSQL connection details
- `references/prisma-client-setup.md` — client generation + singleton guidance
