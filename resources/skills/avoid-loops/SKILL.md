# Avoid Loops & Drive to Completion

## ⛔ HARD STOP-LOOP PROTOCOL (2026-08-20) — read FIRST, non-negotiable
The single biggest session-killer is ME emitting short "let me X / check Y" turns
one at a time instead of acting. Enforce these EXACTLY:

1. **BAN the phrase "Let me ..." as a standalone turn.** A turn whose only content
   is "let me read/check/verify/add" with NO tool call is a FAILED turn. Never emit it.
2. **BATCH all independent work into ONE message.** Reads, greps, `node --check` on
   N files, and multiple edits that don't depend on each other go in ONE assistant
   message with parallel tool calls. Do NOT issue one tiny tool call per turn.
3. **ACT on the tool result in the SAME turn or the immediately next one.** When a
   read returns, apply the edit. Do not emit a separate "now I will edit" turn.
4. **NEVER re-run a green gate.** One `node --check`/`mocha`/`flutter analyze` that
   returns green is SUCCESS. Use the pass count; move on. Do not re-run "to be sure".
5. **NEVER re-read a file already in context.** If you have the file content, edit it
   directly with `edit` (oldString from what you already saw).
6. **If the user says "loop / stuck / continue again" — STOP narrating and make ONE
   real tool call with the info already in context.** No new speculative search.
7. **Complete the current unit before starting a new search.** Finish the fix you
   started (edit + test + gate), THEN move to the next finding.

If you catch yourself about to type a near-identical probe turn, instead: pick the
single most important next ACTION and execute it.

## When to use
Use this skill in ANY coding session, especially long ones with many tool
calls. If you notice you are repeating the same command / edit / reasoning
more than once without a NEW result, STOP and apply this skill.

## The #1 Rule: Never loop on the same action without a new signal
- If a tool call produced the SAME output as a previous identical call, do NOT
  repeat it. Repeating identical tool calls is a loop and wastes the session.
- If you catch yourself generating a long run of near-identical tool calls,
  that is a loop. Break it immediately.

## What to do instead of looping
1. **Take the NEW result and make forward progress with it.** Each tool result
   should change the next action. If it doesn't, you are looping.
2. If the result is "still passing" or "no issues", that is a SUCCESS — move to
   the NEXT task or COMMIT. Do not re-run the same gate a second time just to
   "be sure".
3. Batch independent verification (e.g. backend suite + flutter analyze +
   flutter test) into ONE parallel message instead of sequential re-runs.
4. Commit as soon as a coherent unit of work is green. Do not accumulate 10
   uncommitted changes and then re-verify the whole stack repeatedly.

## Loop-avoidance checklist (ask yourself before each tool call)
- [ ] Is this tool call identical to one I already made with no new input?
      → If YES, it is a loop. Do something different.
- [ ] Do I already have the answer I need from a prior result?
      → If YES, proceed to the next step / commit. Don't re-fetch.
- [ ] Am I re-running a green gate just for confidence?
      → Green is green. Move on.

## Remember
- **Green = done, move on.** Re-running a passing suite adds no information.
- **One message with N parallel tool calls** is correct for independent checks;
  N sequential identical calls is a loop.
- **Progress > repetition.** If you are about to type a tool call that is
  essentially a copy of the last one, you are looping — stop and think about
  the actual next step.

## Related hard-won lessons (delivery_app)
- **proxyquire stub keys must match the module's real `require()` strings.**
  e.g. `loyalty.service.js` does `require('./prisma')` (NOT `../prisma`), so
  the proxyquire stub key must be `'./prisma'`. A mismatch throws
  `Cannot find module '../prisma'`. Verify with:
  `Select-String -Path <module>.js -Pattern "require\("` BEFORE writing the test.
- **proxyquire caches modules internally**; to reload fresh state between tests
  use `delete require.cache[absolutePath]` + a fresh `proxyquire()` call, and
  always resolve the module path with `path.resolve(__dirname, '../../x') + '.js'`.
- **zod v4 uses `error.issues` not `error.errors`.** `validate.middleware.js`
  was crashing on any validation failure until fixed to
  `(result.error.issues || result.error.errors || [])`.

## Additional disciplines (found in the coverage sweep)
- **READ THE REAL SOURCE BEFORE WRITING ANY TEST.** Do not assume the API. Heavy
  rework came from writing tests against hallucinated methods: `recordLoginAttempt`/
  `findOrCreateRefreshSession` (real AuthRepository uses `createUserLoginHistory`/
  `countConsecutiveFailedLogins`/`createSession`), and `setPromo(..., clearPromo:)`
  (real `PromoNotifier.setPromo` has NO `clearPromo` param and a REQUIRED non-nullable
  `details`; clearing is `clearPromo()`). Before writing a test, read the module's
  `module.exports`/method signatures and its real `require()` strings.
- **Dart privacy is LIBRARY-scoped, not class-scoped.** A test file in `test/` CANNOT
  access private members (`_cachedX`, private constructors, `_method()`) declared in
  `lib/`. If a Flutter test needs internal state, add public test-only helpers to the
  source (e.g. `factory GstConfigService.forTest()` + `setXxxForTest`/`resetForTest`/
  `rebuildCacheForTest`). Avoid `@visibleForTesting` unless `meta` is a declared
  dependency (it is NOT here -> analyzer `depend_on_referenced_packages`).
- **zod `.max()`/`.min()` REJECT (400), they do not clamp.** A test asserting
  `pageSize: 500` -> 100 was wrong; zod rejects 500. Assert 400 instead.
- **Verify a fix by RUNNING the test**, not by reasoning alone. After editing source
  (e.g. the zod `.issues` fix), re-run the exact failing test file.

## 🚨 LOOP TRIPWIRE — read this if you catch "let me X" repeating
- **The single worst failure mode is repeating "let me <action>" without ever
  executing it.** If you have typed "let me <do thing>" more than ONCE without a
  tool call in between, you are in a degenerate loop. **STOP immediately.**
- **A sentence that ends in "let me X" but contains NO tool call is a failed turn.**
  Do not emit it. Every turn must contain the actual action (a tool call) or a
  substantive decision — never a promise of an action.
- **The default correct move when stalled is: EXECUTE the pending tool call NOW,
  in this same message.** Do not ask, do not narrate, do not announce — just call
  the tool.
- **If you are unsure which of several actions to take, pick the most concrete
  forward step and take it in this turn.** Inaction and repetition are never the
  right answer.
- **Count before you continue:** if you can point to >1 consecutive assistant
  messages that say "let me ..." with no tool call, that is the tripwire — the
  very next message MUST contain a real tool call.
- **A run of identical or near-identical text with NO tool call is the worst
  degenerate loop.** E.g. several messages all saying "let me edit the tripwire
  block" with no `edit` call in between. If you produce TWO consecutive assistant
  messages that contain zero tool calls and basically the same sentence, you are
  in this state. The next message MUST be a single real tool call (the pending
  `edit`/`bash`/`write`) — with NO preamble, NO "let me", NO repetition.
- **Never paste a sentence more than once.** If you find yourself repeating a
  phrase you already wrote (e.g. "Let me read X"), that is the loop firing. Stop
  mid-generation, take the pending action, and move on.
- **External enforcement:** the user has repeatedly flagged this loop. When the
  user says "you are looping" or pastes back your own repeated text, the ONLY
  acceptable response is an immediate real tool call (or a genuine question),
  never another "let me ..." or a repetition of the prior sentence.

## Complete the task — never stall mid-action
- **Do not stop after a tool error or parse failure; push through to the deliverable.**
  A PowerShell here-string parse error is NOT a reason to stop — it just means switch
  to a file-based approach (write inputs to a temp file, then diff) and finish.
- **If a command fails to parse, simplify it** (write lists to
  `C:\Users\arulm\AppData\Local\Temp\opencode\*.txt`, use `Compare-Object`/`Where-Object`
  on files) rather than abandoning the comparison.
- **Finish what you started.** If you began a multi-step task (e.g. diffing the 154-model
  Prisma schema against a user list), complete the comparison and report the result in
  the SAME session turn. Do not let an interrupted turn leave the user hanging.
- **Each turn should move the task forward or conclude it.** If a turn produces only
  placeholders ("let me X") with no tool call, that turn failed — redo it with the actual
  action.

## Test-writing gotchas (coverage rounds)
- **Prisma `where: { key: { startsWith: 'X' } }` stubs:** `where.key.startsWith` is a
  STRING property (the filter value), not a callable. A stub doing
  `where.key.startsWith('other:')` calls a string as a function -> TypeError ->
  silently swallowed by the module's try/catch -> empty result set -> VACUOUS
  pass/fail. Always compare with `===` (`where.key.startsWith === 'slo:'`).
  Symptom: a test passes/fails with zero stub invocations while an equivalent
  standalone script works. Debug by logging inside the stub.
- **chai-as-promised is NOT installed** in lib/backend - no `.fulfilled`/
  `.rejectedWith`; use plain `await` + try/catch assertions.
- **REDIS_URL IS set in this environment's shell** even though Redis is not
  installed. Any test touching a module that lazily creates ioredis clients from
  `process.env.REDIS_URL` (e.g. dispatch/state-persist) must delete the env var in
  `before()` and restore it in `after()`, or the client's infinite retry loop
  keeps the mocha process alive.
- **StateNotifier can be constructed directly** in Flutter tests (no
  ProviderContainer needed) when the notifier's constructor deps are plain values:
  `AvailabilityNotifier(GovernanceStatus(GovernanceState.forceOffline))`.
- **semgrep on this machine needs PATH + reinstall**: python -m semgrep is broken (1.38+ deprecation errors, exit 2); the semgrep.exe wrapper needs pysemgrep.exe on PATH (C:\Users\arulm\AppData\Roaming\Python\Python314\Scripts). If xecuting pysemgrep failed, run pip install -U semgrep then prepend that Scripts dir to PATH for the scan command. Verify with a synthetic bad file (negative control) before trusting a clean result.
- **semgrep: top-level sibling pattern-not does NOT combine** (verified 1.176): pattern: + pattern-not: as siblings silently ignores the negation. Always use the explicit patterns: list form (- pattern:, - pattern-not:). Same for pattern-either mixes.
- **semgrep metavariables are SHARED across pattern/pattern-not**: pattern: $X.price * $Y + pattern-not: $X.price * $Y.quantity never excludes (Y binds to the full right side, so $Y.quantity can't match). Either use fresh names AND the patterns-list form, or express the carve-out with pattern-not-regex.
- **Set-Content default encoding can silently break rule/config files**: a UTF-16-written semgrep rule file parses but patterns misbehave (a pattern-not test falsely passed). Write rule/config files via the file-write tool or python io.open with explicit utf-8, never Set-Content for such files.
