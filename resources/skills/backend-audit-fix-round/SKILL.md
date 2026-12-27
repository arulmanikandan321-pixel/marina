# Backend Audit-Fix Round Playbook (Delivery App)

Use this skill whenever you're resolving a backend security/production audit findings
table (e.g. `CHAT-1..N`, `FIN-1..N`, `ZONE-1..N`, `NOTIF-1..N`) so you don't stall or
misapply edits. It captures the exact workflow, verification commands, and the traps
that cause "stuck" states.

## The standard round (do these in order)

1. **Verify EVERY finding against source before editing.** Read the exact lines the audit
   cites. Audits are sometimes stale or partially applied — a finding may say "patched"
   when only one of several call sites got the fix. `node --check` is NOT verification of
   logic; read the code.
2. **Fix in the smallest scope that closes the gap**, mirroring an existing pattern in the
   codebase (row locks, `maybeNotifyLimiter`, `stripHtml`, whitelists). Do NOT redesign.
3. **Add content-assertion regression tests** in `lib/backend/tests/unit/admin-auth.test.js`
   (the established style): `fs.readFileSync` + `expect(content).to.include('...')`. This
   locks the fix in source cheaply.
4. **Verify:** `npx mocha --timeout 60000` from `lib/backend` (expect ~758-760 passing),
   `flutter analyze`, `flutter test` (172). `node --check` each modified file.
5. **Commit** (lefthook auto-runs backend-lint + gitleaks + flutter-analyze; timeout 300000).
   Message: `fix(<domain>): resolve <audit> findings <IDs>` with a per-finding table.
6. **Append an anchored summary** to `AGENTS.md` (same format as all prior phases) and commit
   it separately as `docs(AGENTS): anchored summary for ...`.

## Traps that cause "stuck" / regressions

### Edit tool matches a generic oldString in the WRONG function
The `edit` tool does exact string replacement and errors on multiple matches — BUT if the
oldString appears in two sibling functions (e.g. two `parseFloat(lat)` blocks in
`resolveCustomerZone` and `resolveCustomerZoneWithShops`), it can be applied to a different
location than you intended, or create a duplicate `try {` / unbalanced block.
**Prevention:** include the enclosing function signature in `oldString`
(`const resolveCustomerZoneWithShops = async (req, res) => {` ... `if (isNaN...)`) so the
match is unique. After every multi-function edit, `node --check` the file AND grep for
duplicate `try {`/`catch` in the region.

### "Already patched" findings are only partially patched
An audit can say "ZONE-1 patched" when only `resolveCustomerZone` got the range check while
`resolveCustomerZoneWithShops` (the twin endpoint) still only NaN-checks. When a scan lists a
coordinate/param validation across sibling endpoints, always diff each endpoint separately.

### Terminal truncates long identifiers
Some identifiers render as `ln` / `n` in bash output (e.g. `maybeNotifyLimiter` shows as
`ln`, `verificationStatus` as `ln`). `rg` output can look corrupted — trust the file content
via `Read`/`grep` tool, not the terminal echo. When grepping for an identifier that shows
truncated, use the `grep` tool (not bash `rg`) for clean output.

### Working tree may already be corrupted before you start
A prior partial patch may have left an unbalanced `try {`/`catch` or duplicated block. If
`node --check` fails with `Missing catch or finally after try`, run
`git diff <file>` to see exactly what's uncommitted, compare to `git show HEAD:<file>`,
and repair the working tree (remove the stray duplicate block) before touching anything else.

### Rate-limit helper location
`maybeNotifyLimiter` lives in `lib/backend/middleware/rate-limit.middleware.js` (shared).
Do NOT re-declare a local `express-rate-limit` limiter in another route file — import the
shared one. E2E mode is a no-op unless `X-E2E-RateLimit-Enabled: 1` is sent.

## Verification commands (run from repo root unless noted)

```powershell
node --check lib/backend/<file>.js                # syntax per file
cd lib/backend; npx mocha --timeout 60000         # full backend unit suite (758-760)
cd lib/backend; npx mocha tests/unit/admin-auth.test.js --timeout 60000
flutter analyze
flutter test
git add ... && git commit -m "..."                # timeout 300000 (lefthook gates)
```

## When to defer a finding

Findings rated LOW with MEDIUM regression risk (e.g. ZONE-4 GPS velocity check) or that
require schema changes (schema.prisma is FROZEN) should be **documented as deferred** in the
commit message + AGENTS.md summary, with the rationale (impact already bounded elsewhere,
schema frozen, risk of rejecting legit users). Do not force a risky fix to "clear" a table.

## Key conventions
- Backend (`lib/backend/`) is frozen except these audit-fix passes; docs/, infra/,
  schema.prisma, docker-compose.yml are always frozen.
- `admin-auth.test.js` content-assertion style is the project's cheap regression mechanism
  for source-level security fixes.
- Every fix round appends an AGENTS.md anchored summary + docs commit.
- lefthook pre-commit runs backend-lint, gitleaks, flutter-analyze, format — all must pass.
