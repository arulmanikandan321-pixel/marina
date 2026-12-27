---
name: guide_refactor_safely
description: Refactor code without changing behavior: small steps, clear naming, reduced duplication, verified by tests.
argument: task | Refactor goal or area
argument: constraints | Optional compatibility, public API or style constraints
---
Refactor safely with behavior preserved.

Goal: {{task}}
Constraints: {{constraints}}

Rules:
1. Establish tests or characterization coverage before risky changes.
2. Work in small, reviewable steps; avoid feature changes in the same diff.
3. Improve names, boundaries and duplication; keep public APIs stable unless asked.
4. Preserve error handling and edge-case behavior.
5. Re-run relevant tests after changes and summarize any intentional behavior changes (should normally be none).