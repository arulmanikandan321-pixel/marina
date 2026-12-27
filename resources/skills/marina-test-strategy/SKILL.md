---
name: marina-test-strategy
description: "Marina clean-room testing skill. Use to choose and write effective tests (unit/integration/e2e), reproduce bugs with tests, and verify fixes without slow full-suite habits."
---

# Test Strategy (Marina)

## Pick the Right Level
- **Unit**: pure logic, fast, edge cases.
- **Integration**: DB/API/module boundaries, real wiring.
- **E2E/UI**: critical user flows only; keep stable/selectors semantic.

## Workflow
1. Start with the failing/targeted test for the changed behavior.
2. Cover happy path + key edge/error cases.
3. Assert behavior/output, not implementation details.
4. Run full relevant suite once at the end.

## Good Tests
- Deterministic, isolated, readable names.
- Minimal fixtures; explicit arrange/act/assert.
- No sleeps when polling/waits with conditions are possible.

## Bug Fix
- Add a regression test that fails before fix, passes after.