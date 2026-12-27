---
name: marina-debugging-playbook
description: "Marina clean-room debugging skill. Use for bugs, failing tests, regressions, crashes, and unexpected behavior. Focuses on reproduction, evidence, root cause, minimal fix, and verification."
---

# Debugging Playbook (Marina)

## Process
1. **Reproduce**: exact command/input/stack trace/environment. If not reproducible, gather logs and narrow conditions.
2. **Localize**: smallest failing case; bisect by component/file/commit when possible.
3. **Observe**: read errors first, then code path, then state/data. Add temporary instrumentation only if needed.
4. **Root cause**: explain why it fails (not just where). Confirm with evidence.
5. **Fix minimally**: smallest safe change; avoid unrelated refactors.
6. **Verify**: rerun repro, add/adjust targeted test, run nearest suite.

## Checklist
- Inputs/outputs/types/nulls/timezones/encoding.
- State mutation, race/async ordering, retries/timeouts.
- Permissions/auth/config/env differences.
- Off-by-one, boundary/empty cases, stale cache.

## Report
- Root cause, fix, tests run, remaining risk.