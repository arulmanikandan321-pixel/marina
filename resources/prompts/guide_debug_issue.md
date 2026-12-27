---
name: guide_debug_issue
description: Debug a bug or failing test systematically: reproduce, localize, find root cause, apply a minimal fix, and verify.
argument: task | Bug description, error message or failing test
argument: focus | Optional file, function or command to inspect first
---
Debug this issue using evidence rather than guesses.

Issue: {{task}}
Focus: {{focus}}

Steps:
1. Reproduce with the smallest command/input and capture the exact failure.
2. Localize the failure by tracing the code path and state/data involved.
3. State the root cause and supporting evidence.
4. Apply the smallest safe fix.
5. Re-run the repro and the nearest relevant test suite; add a regression test if practical.
Report root cause, fix, verification and any residual risk.