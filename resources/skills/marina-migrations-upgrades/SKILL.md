---
name: marina-migrations-upgrades
description: "Marina clean-room migration/upgrade skill. Use for framework/library/runtime upgrades, schema/data migrations, and deprecations."
---

# Migrations & Upgrades (Marina)

## Plan
- Inventory breaking changes and affected code.
- Upgrade in small steps; keep rollback path.
- Run tests/lint/build after each step.

## Data/Schema
- Expand/contract pattern for live systems.
- Backfill safely; verify counts/checksums.
- Keep old+new code compatible during rollout.

## Risk Controls
- Feature flag/canary when possible.
- Monitor errors/latency after deploy.