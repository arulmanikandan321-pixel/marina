---
name: marina-database-sql
description: "Marina clean-room database/SQL skill. Use for schema changes, queries, migrations, indexes, transactions, and data integrity."
---

# Database & SQL (Marina)

## Queries
- Parameterize all inputs.
- Select needed columns; paginate large reads.
- Avoid N+1; use joins/batching deliberately.
- Measure slow queries before adding indexes.

## Schema/Migrations
- Backward-compatible migrations when possible (add nullable/default, backfill, then constrain).
- Index foreign keys and hot filters.
- Use transactions for multi-step invariants.

## Safety
- Backup/rollback plan for destructive changes.
- Test migration up/down or rollout plan in staging.