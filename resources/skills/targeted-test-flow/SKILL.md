# Targeted Test Flow — Verify Only What You Touched

Use this skill on EVERY modification so you never run the full test suite
unnecessarily. The rule: **after a change, run ONLY the tests that correspond to the
files you modified — plus `node --check` / `flutter analyze` on the touched files.**
Run the full suite ONCE after the whole round of fixes is complete, to confirm no
regressions. Full-suite-first is a waste; full-suite-never is unsafe.

This is the Delivery App flavor of the "testing discipline" in AGENTS.md — it is the
operational flow, with exact commands and a decision table.

## The flow (in order, every time)

1. **Touch the file.** Make the edit(s). Batch independent edits into one message.
2. **Syntax / static gate on the touched files only:**
   - JS: `node --check <file1> <file2> ...` (one command, all touched files)
   - Dart: `flutter analyze` (whole-project analyzer — it only flags what changed is wrong; this is the targeted-equivalent for Dart)
3. **Pick the mapping from the table below** — find the row that matches what you edited.
4. **Run the targeted test(s).** One mocha file, or one flutter test file. Not the suite.
5. **If green → continue.** Do NOT re-run to "be sure" (see avoid-loops).
6. **End of the round** (all related fixes done): run the full suite ONCE
   (`npx mocha --timeout 60000` from `lib/backend`, and `flutter test`) + `flutter analyze`
   if Dart touched. Confirm counts match the known baseline (e.g. 1523) before committing.

## Decision table — "what did I modify?" → "what do I run?"

| Modified | Targeted test | Static gate | Skip unless |
|----------|---------------|-------------|-------------|
| Backend route/controller/service `.js` (e.g. `api/*.routes.js`, `controllers/*`, `services/*`, `events/*.consumer.js`) | `cd lib/backend; npx mocha tests/unit/<file>.test.js --timeout 60000` matching the domain; if none exists, the content-assertion home `tests/unit/admin-auth.test.js` (grep the PIM/CHAT/FIN ID) | `node --check <file>` | Backend restart needed? Use `.opencode/skills/backend-restart-await` ONE-command pattern. |
| Backend config defaults (`config/admin-*.service.js`) | `npx mocha tests/unit/admin-auth.test.js --grep <ID>` (content-assertions read these files) | `node --check <file>` | — |
| Web Admin `public/js/admin.js` | Content assertions in `admin-auth.test.js` (grep the relevant PIM/DOC/FIN ID); if a render changed, ALSO a Playwright live smoke | `node --check admin.js` | Runtime render must be verified (syntax-clean ≠ runtime-green) — Playwright for UI render functions. |
| Web Admin `public/js/api.js` | `admin-auth.test.js` content assertions + the consumer of that api method | `node --check api.js` | — |
| Console JS (`shop-console.js` / `driver-console.js`) | `node --check` + Playwright smoke of the tab | `node --check <file>` | — |
| Backend test file (added/edited `.test.js`) | Run JUST that file | — | — |
| Flutter `lib/**/*.dart` | `flutter test test/<file>_test.dart` for the touched widget/provider/model; add a new `_test.dart` if a new unit exists | `flutter analyze` | — |
| Flutter test file `test/*_test.dart` | `flutter test test/<file>_test.dart` | `flutter analyze` | — |
| Seed / one-off script (`seed_*.js`, `scripts/*.js`) | `node --check <file>` + run the script idempotently | — | — |

## Rules

1. **`node --check` is syntax-only, never verification of logic.** If you changed a
   render function or a route's behavior, prove it at runtime (Playwright for UI,
   targeted mocha for logic, backend-restart-await smoke for live API).
2. **One mocha file / one flutter test file per iteration.** Do not chain unrelated
   test files together — run the single file that maps to your change.
3. **Never run the full backend suite or `flutter test` after every edit.** It is a
   50s+ mocha run + a full widget run; doing it per-edit is the #1 time sink. Full
   suite once, at the end of the round.
4. **The full-suite gate at round end is non-negotiable** if you're about to commit or
   hand off. "Targeted passed" alone is not a release signal — regressions hide in the
   untouched 1000+ tests.
5. **Known baseline counts** (for the end-of-round confirmation): backend unit
   `npx mocha --timeout 60000` ≈ **1523 passing** (count grows as tests are added);
   `flutter test` ≈ 380+; `flutter analyze` 0 issues. If your round adds tests, expect
   baseline + new.
6. **E2E (`node lib/backend/tests/e2e/run-all-tests.js`) is only for end-to-end flows**
   that cross backend + DB + webhooks — never for a single route/UI change. Restart the
   backend first (`.opencode/skills/backend-restart-await`).
7. **Batch gates into one message.** When a round ends, run `node --check` on all
   touched JS + the targeted mocha + `flutter analyze` in parallel where independent.

## PowerShell / Windows gotchas
- `head` is not a command → use `Select-Object -First N`.
- Run mocha from `lib/backend` via `workdir`, never `cd` inside the command.
- Backend unit suite command: `npx mocha --timeout 60000` (workdir `lib/backend`).
- Single file: `npx mocha tests/unit/<file>.test.js --timeout 60000` (workdir `lib/backend`).
- Flutter test single file: `flutter test test/<file>_test.dart` (repo root).

## Cross-references
- Full test control/known issues: `~/.opencode/skills/delivery-test-control`
- Never repeat green gates: `.opencode/skills/avoid-loops`
- Restart + smoke in ONE command: `.opencode/skills/backend-restart-await`
- Coverage sweep playbook: `.opencode/skills/coverage-fix-all`
- Capability index: `.opencode/skills/engineering-capability-matrix`