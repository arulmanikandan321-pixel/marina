---
name: marina-dependency-management
description: "Marina clean-room dependency skill. Use when adding/upgrading/removing packages. Focus on necessity, security, licenses, lockfiles, and minimal impact."
---

# Dependency Management (Marina)

## Before Adding
- Prefer stdlib/existing dep. Add only for clear value.
- Check maintenance, license, size, transitive risk.

## Upgrade/Remove
- Read changelog/breaking changes.
- Update lockfile consistently.
- Run tests/build/lint relevant to usage.

## Checks
- Pin/constraints appropriate.
- No vulnerable/abandoned critical dep when avoidable.
- Avoid duplicate packages solving same problem.