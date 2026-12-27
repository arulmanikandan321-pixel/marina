---
name: marina-implementation-workflow
description: "Marina clean-room implementation skill. Use when building or changing features safely: plan, smallest diff, tests, and verification."
---

# Implementation Workflow (Marina)

## Steps
1. Confirm requirement + acceptance criteria.
2. Find existing pattern; follow local conventions.
3. Plan smallest safe change.
4. Implement in small increments.
5. Run targeted tests/checks; fix regressions.
6. Summarize changes, tests, risks.

## Rules
- Prefer simple over clever.
- No unrelated refactors.
- Handle errors/edge cases at boundaries.
- Keep APIs/backward compat unless asked.