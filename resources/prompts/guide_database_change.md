---
name: guide_database_change
description: Plan safe database/schema changes: query performance, indexes, migrations, transactions and rollback.
argument: task | Schema/data/query change to design or review
argument: constraints | Optional downtime, data size or compatibility limits
---
Plan or review the database change.

Change: {{task}}
Constraints: {{constraints}}

Check:
- Parameterized queries and efficient access patterns (avoid N+1/full scans).
- Migration safety: add nullable/default, backfill, then constrain; rollback plan.
- Indexes for hot filters/joins; measure before/after where possible.
- Transactions/locks for invariants and concurrency safety.
- Data validation, backups and verification queries.
Return a step-by-step plan with risks.