---
name: timeout-recovery-resume
description: Recovering from "The operation timed out." errors mid-task — verifying what actually completed before the timeout, resuming from the last verified state instead of restarting or repeating identical calls, checkpointing long multi-step operations so any interruption can continue, and recognizing tool-specific timeout behaviors (bash 120s kill, MCP op timeouts). Use whenever any tool call times out mid-process, an agent run stops unexpectedly, or you must continue prior work after an interruption.
license: MIT
metadata:
  category: workflow
  related: avoid-loops, backend-restart-await
---

# Timeout Recovery & Resume-from-Last-State

## The rule

A timeout means **the tool call was abandoned** — not that the work failed or
rolled back. Side effects up to the timeout point usually persist (files
written, DB rows committed, memories saved). The correct response is:

1. **Verify current state** (what finished?)
2. **Resume from the last completed step**
3. **Never re-run the identical call on a loop**

## Step 1 — Assess before acting

| Question | How to check |
|----------|-------------|
| Which files were written? | `git status`, `Test-Path` / Glob for expected outputs |
| Did the DB change? | Query the rows the task would have created |
| Did the server start? | Health endpoint poll (bounded) — see backend-restart-await |
| Did the memory/registration save? | List memories / read the catalog entry |
| How far did the batch get? | Count artifacts against the plan's checklist |

Only the steps that did NOT complete are pending. Completed steps are done —
do not redo them (redoing risks duplicate rows, clobbered files, double seeds).

## Step 2 — Resume patterns by task type

### Batch creation (skills, files, migrations)
Re-list the target directory; create only missing items. If item N was half-
written (truncated file), overwrite just that one.

### Long commands (builds, test suites, installs)
- Bash tool default timeout = **120s**; pass a larger explicit `timeout` for
  known-long operations (mocha ~60s+, flutter analyze/test ~2-5min).
- A timed-out command's **process tree is killed** — a dev server started inside
  it dies too (that's why backend-restart-await runs server + tests in ONE
  command and kills the listener at the end so the command returns).
- Re-running is safe for idempotent gates (analyze, mocha); for non-idempotent
  scripts check their side effects first.

### MCP tool timeouts (e.g., serena_write_memory, graph builds)
Retry once. If it times out again, fall back to the plain equivalent (Write tool
for files, bash for queries) rather than hammering the same MCP call — record
in the final summary which path was used.

### Agent/multi-step runs
Keep a running todo list (`todowrite`) and update statuses as steps complete.
On resume after ANY interruption, the todo list + filesystem/db state IS the
checkpoint — announce "resuming at step N" and continue from N+1.

## Step 3 — Checkpoint proactively (prevention)

For any multi-step operation where a step could plausibly time out:

1. Write each durable artifact **immediately when created** (file, commit,
   memory) — never hold a batch in context only.
2. After each milestone, append a one-line progress note to a Serena memory or
   the task notes: `done: 1-5 of 10; next: 6`.
3. Prefer many small tool calls over one giant one (e.g., write 8 SKILL.md files
   individually, not as one mega-command).
4. Before a risky long call, ensure everything needed to resume is already on
   disk/git.

## Anti-patterns

- ❌ Repeating the exact same timed-out call 3+ times (see avoid-loops skill)
- ❌ Restarting the whole batch "to be safe" (duplicates/corruption risk)
- ❌ Assuming a timeout = rollback (it isn't)
- ❌ Starting a long-lived server inside a command you expect to return without
  the kill-at-end pattern (guaranteed 120s timeout)
- ❌ Losing the plan because it lived only in the dead conversation turn — the
  todo list/memory must carry it

## Verification after resume

Once all steps report complete, run the same verification gate the original
task planned (analyzer/tests/syntax checks/listing) and summarize:
`resumed after timeout at step N; completed M..K; gates green`.
