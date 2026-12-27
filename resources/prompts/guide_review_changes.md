---
name: guide_review_changes
description: Review a diff or set of changes for correctness, security, reliability, tests and rollout risk.
argument: task | Changes, files or PR/commit range to review
argument: focus | Optional risk area to prioritize
---
Review the requested changes. Focus on real bugs and risks, not style nitpicks.

Changes: {{task}}
Focus: {{focus}}

Check:
- Requirements and edge cases (empty/null/error/timeout).
- AuthN/AuthZ, validation, secrets and injection/path issues.
- Concurrency, retries, idempotency and partial failure.
- Test coverage and determinism.
- Backward compatibility, migrations, config and rollout risk.
Return prioritized findings with file/line references and concrete fix suggestions; list what was verified vs assumed.