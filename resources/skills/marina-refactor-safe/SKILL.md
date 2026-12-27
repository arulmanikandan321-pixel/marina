---
name: marina-refactor-safe
description: "Marina clean-room refactoring skill. Use when improving code structure without changing behavior. Emphasizes behavior preservation, small steps, tests, and clear naming."
---

# Safe Refactor (Marina)

## Guardrails
- No behavior change unless requested. Keep public APIs stable.
- Work in small steps; keep diff reviewable.
- Have tests before risky refactors; add characterization tests if missing.

## Moves
- Rename for clarity; extract functions/modules; remove duplication.
- Simplify conditionals; isolate side effects; reduce nesting.
- Replace magic values with named constants/types.
- Delete dead code only when proven unused.

## Avoid
- Big-bang rewrites, mixed refactor+feature, speculative abstractions.
- Changing formatting/lint-wide files unrelated to task.

## Verify
- Run targeted tests after each step; full relevant suite at end.
- Compare before/after behavior for edge cases.