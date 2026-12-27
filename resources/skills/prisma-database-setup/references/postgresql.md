# PostgreSQL Setup (delivery_app)

Configure Prisma with PostgreSQL in this project.

## Prerequisites

- PostgreSQL database (docker-compose `db` on 5432, or dev instance on 5433)
- `DATABASE_URL` in `.env`

## Schema Configuration

`schema.prisma` (repo root) — classic Prisma 6.x, `prisma-client-js`:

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

## Environment Variable

```env
DATABASE_URL="postgresql://USER:PASSWORD@HOST:PORT/DATABASE?schema=public"
```

### Connection String Format

```
postgresql://USER:PASSWORD@HOST:PORT/DATABASE?schema=SCHEMA
```

- **USER**: database user
- **PASSWORD**: URL-encoded if special chars
- **HOST**: loopback-host / IP / domain
- **PORT**: 5432 (docker) or 5433 (dev `.env`)
- **DATABASE**: database name (dev: `delivery_db`)
- **SCHEMA**: default `public`

## Generate / Migrate

```bash
npm run prisma:generate   # npx prisma generate
npm run prisma:migrate    # npx prisma migrate dev
npm run prisma:push       # npx prisma db push (dev-only)
```

## Shared Client

Use the singleton — do not `new PrismaClient()` in controllers:

```js
const prisma = require('./prisma'); // lib/backend/prisma.js
```

`lib/backend/prisma.js` appends `connection_limit=25&pool_timeout=10` to
`DATABASE_URL`, applies ownership enforcement, and wires DB latency telemetry.

## Common Issues

### "Can't reach database server"
- Check host/port; ensure the DB is running (`docker compose up -d db redis`).
- The WSL IP probe in `server.js` adjusts `DATABASE_URL` for cross-WSL access.

### "Authentication failed"
- Check user/password; URL-encode special characters.

### "Schema does not exist"
- Ensure `?schema=public` (or intended schema) is in the URL.
