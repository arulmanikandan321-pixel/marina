---
name: marina-codebase-understanding
description: "Marina clean-room skill for quickly understanding an unfamiliar codebase before changing it. Use for onboarding, impact analysis, tracing flows, and finding the right files."
---

# Codebase Understanding (Marina)

## Fast Map
1. Read README/AGENTS/configs/entrypoints.
2. Identify runtime: language, package manager, build/test commands.
3. Trace one real flow end-to-end (request/UI event -> logic -> data -> output).
4. Locate boundaries: API, domain, data, infra, tests.

## Questions to Answer
- Where does this behavior start?
- What owns the data/state?
- What tests cover it?
- What are risky/frozen areas?

## Output
- Short map: key files, flow, constraints, safe change points.