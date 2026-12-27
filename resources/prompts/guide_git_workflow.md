---
name: guide_git_workflow
description: Prepare a clean Git change: inspect status/diff, stage intended files, write clear commits and prep a PR summary.
argument: task | Work to commit or summarize
argument: constraints | Optional branch/commit/PR requirements
---
Help prepare clean Git changes.

Work: {{task}}
Constraints: {{constraints}}

Steps:
1. Inspect status and diffs; separate intended changes from unrelated edits.
2. Stage only intended files and propose concise commit message(s).
3. Never rewrite shared history, force-push or discard user work without explicit approval.
4. Prepare a short PR summary: what changed, why, tests run, risks.
If action is needed, explain the exact commands first.