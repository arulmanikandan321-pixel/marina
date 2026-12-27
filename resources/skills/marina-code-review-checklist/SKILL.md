---
name: marina-code-review-checklist
description: "Marina clean-room code review skill. Use to review diffs for correctness, security, tests, readability, and rollout risk."
---

# Code Review Checklist (Marina)

## Review For
- **Correctness**: requirements met, edge cases, null/empty/error paths.
- **Security**: authz, input validation, secrets, injection/path issues.
- **Reliability**: timeouts, retries, idempotency, concurrency.
- **Maintainability**: clear names, small functions, matches codebase patterns.
- **Tests**: meaningful coverage, deterministic, regression added.
- **Ops**: logs/metrics, migration/rollback, config/docs updated.

## Feedback Style
- Prioritize bugs/risks first.
- Give concrete fix suggestion.
- Note what was verified vs assumed.