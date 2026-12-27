---
name: guide_write_tests
description: Design and write effective tests for a change: choose the right level, cover edge cases, and keep tests deterministic.
argument: task | Behavior or code to test
argument: constraints | Optional framework, commands or scope limits
---
Write focused tests for the requested behavior.

Target: {{task}}
Constraints: {{constraints}}

Guidance:
1. Choose the smallest useful level (unit/integration/E2E).
2. Cover happy path plus edge and error cases.
3. Assert observable behavior, not implementation details.
4. Keep tests deterministic and isolated; avoid unnecessary sleeps/mocks.
5. Run the targeted tests and report what passed and any remaining gaps.