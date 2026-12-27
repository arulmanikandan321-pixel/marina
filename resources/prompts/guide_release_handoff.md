---
name: guide_release_handoff
description: Prepare a release or handoff summary covering changes, verification, rollout and rollback.
argument: task | Release, change set or handoff to summarize
argument: constraints | Optional deployment/platform requirements
---
Prepare a release/handoff summary.

Release: {{task}}
Constraints: {{constraints}}

Include only high-signal items:
- What changed and why (user impact).
- Exact tests/checks run and their results.
- Config/env/migration/deployment steps.
- Backward compatibility, monitoring and rollback plan.
- Known limitations and follow-ups.
Keep commands copy-pastable and never include secrets.