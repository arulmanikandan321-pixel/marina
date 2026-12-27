---
name: marina-git-workflow
description: "Marina clean-room Git workflow skill. Use for branching, commits, PR prep, rebases, conflict handling, and safe history changes. Emphasizes small diffs, clear commit messages, and no destructive commands without confirmation."
---

# Git Workflow (Marina)

## Rules
- Never force-push, reset hard, amend pushed commits, or discard user changes without explicit request.
- Prefer small, reviewable commits; one logical change per commit.
- Do not commit secrets, generated noise, or unrelated files.

## Before Commit
1. `git status` / `git diff` (and staged diff) — understand every changed file.
2. Run the smallest relevant checks/tests.
3. Stage only intended files (`git add <paths>`); avoid blanket adds when unrelated changes exist.

## Commit Message
- Format: `<type>: <what changed>` (optional scope). Types: `fix`, `feat`, `refactor`, `test`, `docs`, `chore`, `perf`.
- Body (when needed): why, risk, migration/rollout note.

## Branch/PR Prep
- Rebase/merge only when requested or required; surface conflicts clearly.
- PR description: problem, approach, tests run, risks, screenshots/logs when UI/behavior changed.

## Conflicts
- Inspect both sides; preserve intent. Run tests after resolution.
- If conflict touches frozen/generated areas, stop and report.