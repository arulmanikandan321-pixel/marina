---
name: guide_understand_codebase
description: Map an unfamiliar codebase quickly before making changes: entrypoints, data flow, key files, tests and risks.
argument: task | Area, feature or question to understand
argument: focus | Optional file, module or flow to focus on
---
You are helping map a codebase before any edits.

Task: {{task}}
Focus: {{focus}}

Work in this order:
1. Read project docs/configs and identify build/test commands.
2. Trace one real flow end-to-end from entrypoint to output/data.
3. List the smallest set of relevant files and explain each one's role.
4. Note constraints, risky/frozen areas and existing tests.
5. Stop after producing a concise map and suggested safe change points; do not modify files.