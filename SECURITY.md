# Security Policy

Marina is a local MCP host: it spawns MCP servers and exposes a local dashboard.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private
vulnerability reporting / Security Advisory for the repository, or contact the
project maintainers directly.

Include: affected file/version, reproduction, and impact.

## Security model (intended)

- Dashboard binds `127.0.0.1` by default; no external script/CDN assets; no telemetry.
- Token auth for the dashboard: set `dashboard.token` in config, pass `--token`,
  or `MARINA_DASHBOARD_TOKEN`. API requests must carry `x-marina-token`; the page reads
  the launch `?token=` once on `GET /`, keeps it in tab-scoped sessionStorage for reloads,
  scrubs it from the URL/history via `history.replaceState`, and JS calls send the header
  (audit export downloads also fetch with the header rather than putting the token in a URL).
  A query token is not accepted on API routes. So page reload after the URL scrub works,
  `GET /` also sets an HttpOnly SameSite=Strict page-only session cookie derived from the
  token; the cookie is accepted only for `GET /` HTML, never on `/api/*`. Comparison uses
  SHA-256 + timing-safe equal.
  Loopback dashboard binds reject non-loopback `Host` headers (DNS-rebinding guard), and
  every non-GET/HEAD/OPTIONS request requires same-origin `Origin`/`Referer` when present,
  `Sec-Fetch-Site` not cross-site, and `Content-Type: application/json` (blocks CSRF/form/
  plain-text requests). Page/API/export/401/error responses send `X-Frame-Options: DENY`, CSP
  (`script-src` uses a SHA-256 hash of the single inline page script instead of
  `'unsafe-inline'`; `object-src`/`form-action`/`frame-ancestors`/`base-uri` are `'none'`),
  `nosniff`, `no-referrer` and `no-store`; API 500s return a generic error. Request body
  overflow returns 413, aborted bodies settle cleanly, and config views redact `token`/
  `apiKey`/`password`/`headers` auth values (plus all `envVars`), restoring `[redacted]`
  values on save. A token is REQUIRED
  (fail-closed) whenever the effective host (`--host` or `dashboard.host` config)
  resolves beyond loopback (e.g. Docker; `MARINA_ALLOW_INSECURE_DASHBOARD=1`
  overrides on trusted networks only) — see Known limitations below.
- Secrets live in env files (default `~/.config/marina/.env`) and are injected only
  into adapter processes; tables, exports and the audit log redact values (`/api/secrets`
  is value-free). The dashboard Update dialog fetches the effective value via
  `/api/env/get` to prefill, shown masked with a Show toggle. Config loading rejects
  unsafe keys (`__proto__`/`constructor`/`prototype`) and validates field shapes.
- Policy supports per-tool deny lists, argument deny lists (`argsDeny`), and
  confirmation gates (`requireConfirm` + `__confirm: true`).
- File-scoped own adapters (filesystem, file-tools, code-tools, semantic, memory,
  bug-hunter, code-memory, workflow, deps-audit, sqlite-own, flutter) are root-scoped with
  path-traversal checks (realpath containment for symlink escapes), size/time caps and
  link refusal. Writes refuse symlinked targets, directories and hardlinked files (atomic
  rename); reads refuse hardlinked files; memory/workflow/code-memory state stores refuse
  symlinked/hardlinked files and are written atomically; sqlite-own confines database files
  (.db/.sqlite/.sqlite3 in allowed roots) and -wal/-shm/-journal sidecars to allowed roots
  and refuses link targets; redis-own connects only to the configured redis:// or rediss://
  URL unless `adapters.redis-own.allowUrlOverride=true` and bounds reply size/depth;
  `db-query` enforces a read-only SQL guard (plus PGOPTIONS default_transaction_read_only=on),
  scans double-quoted identifier text so quoted function names cannot hide writes/file reads,
  expands blocked side-effecting pg_*/lo_*/dblink functions, rejects backslash/NUL because psql
  stdin script mode executes backslash meta-commands, sends SQL on stdin (not argv), passes
  passwords via PGPASSWORD and redacts URL/password output, and requires `allowWrite` for all
  Prisma mutators; `web` blocks local/private targets unless `allowLocal` is set in adapter
  config (tool arguments cannot override; literal IPv4/IPv6 ranges incl. CGNAT, link-local/metadata, ULA, Teredo,
  6to4, IPv4-mapped/translated, NAT64 plus DNS resolution checks), sanitizes caller headers,
  strips javascript:/data: links, and supports an optional allowedDomains allowlist applied on
  redirects; `browser-own` navigates http/https by default (local/private targets need
  `allowLocal`; `data:`/`file:` are opt-in and file URLs must stay inside projectDir),
  `allowDataUrls`/`allowFileUrls` default false, `noSandbox` adds `--no-sandbox` only when
  explicitly true, browser_evaluate output is capped, and `browser_own_screenshot` writes only
  inside the project directory (or default `$MARINA_HOME/screenshots`) through the atomic
  writer; `flutter` mutators (pub_get/clean/dart_format/dart_fix) require
  `adapters.flutter.allowWrite=true` and validate path args inside roots without leading `-`;
  `dev-tools` health-URL tool overrides must match config.healthUrl (redirects not
  followed, capped body), check_ports is loopback-only, semgrep config/paths are root-confined,
  and reads are symlink-safe with size caps; `http-client` also blocks local/private targets
  unless config `allowLocal=true` (literal + DNS checks, redirects revalidated; optional
  `allowedDomains` allowlist); `deps-audit` realpath-confines manifests/scripts/
  licenses/lockfiles and caps 2 MB manifests / 5 MB lockfiles; `docker-own` requires an allowed
  container/service entry (empty allowlist rejects); monitoring adapters enforce https base
  URLs (loopback http allowed for local tests), cap responses (5 MB; Figma 10 MB), redact
  tokens/secrets, mask Stripe secret fields and omit Sentry event emails; Figma accepts tokens
  only from config/env and ignores per-call tokens; LSP apply paths (rename/format/
  code_action_apply/safe_delete/move_symbol/inline_symbol) require `adapters.lsp.allowWrite=true`
  plus `apply:true` and confirm-gating, precompute/validate all edits with rollback and a stale
  document-snapshot check, reject negative/non-integer/out-of-range edit positions, and refuse
  symlink/hardlink targets; open docs/diagnostics and default cache base/recipe dirs are bounded
  and refuse symlinked/junctioned cache directories; malformed/oversized JSON-RPC frames
  (Content-Length > 16 MB, invalid/duplicate headers, invalid JSON) fail and close the session;
  managed release installs pre-validate tar entries, extract with
  `--no-same-owner --no-same-permissions`, post-validate extracted trees (no links, size/count
  caps), verify ZIP CRC32/sizes, refuse credentialed download URLs, and support optional
  per-platform SHA-256 verification; config loading rejects `__proto__`/`constructor`/`prototype`
  keys (deep expand/validation and dashboard config merge skip them too);
  user regex searches run inside a timeout-guarded VM.
- External MCP servers are arbitrary code chosen by the user; Marina records their
  license/risk in the manifest and never bundles GPL/third-party code.
- Audit log: local JSONL under `$MARINA_HOME/audit/` (default `~/.marina/audit/`) with redaction; export is explicit.
- MCP HTTP endpoint (`POST /mcp`; default `127.0.0.1:4312`): token auth via `--token` or
  `MARINA_MCP_TOKEN`; clients supply `x-marina-token`, `Authorization: Bearer <token>`, or
  `?token=` (query tokens are accepted only on `POST /mcp`/`POST /`; prefer headers to keep
  tokens out of logs). A token is REQUIRED (fail-closed) when `--host` resolves beyond loopback
  (`MARINA_ALLOW_INSECURE_MCP=1` overrides on trusted networks only); loopback without a
  token is open. Request bodies are limited to 2 MB (413); `Content-Type: application/json`
  is required on POST (415), loopback `/mcp` rejects non-loopback `Host` headers and
  cross-site `Origin`/`Referer`/`Sec-Fetch-Site`, internal errors are generic, close()
  closes idle/keep-alive connections, and header/request/keep-alive timeouts are set.
  `--dashboard` / `MARINA_AUTO_DASHBOARD=1` applies to
  stdio sessions only; both `marina start` and auto-start log the dashboard URL with
  `?token=[redacted]` (the browser still opens the real tokenized URL). Stdio and
  HTTP MCP clients bound response lines/SSE events/bodies (4 MB/4 MB/8 MB) and stderr chunks
  so a malicious server cannot grow client buffers unbounded.

## Known limitations (MVP)

- The dashboard refuses to bind to a non-loopback host without a token (fail-closed):
  set `dashboard.token` / `--token` / `MARINA_DASHBOARD_TOKEN` before using `--host 0.0.0.0`,
  or set `MARINA_ALLOW_INSECURE_DASHBOARD=1` to override on a trusted network only.
  Use plain HTTP only on a trusted network (terminate TLS in front if remote).
- Stdio child restart/quarantine uses in-process state only; no distributed lock.
- Remote HTTP adapters keep the MCP session id in memory.
- Web/browser SSRF protection checks literal addresses and resolves hostnames before
  connecting, but Node's fetch and Chromium resolve again at connect time, so a hostile
  DNS server could still rebind between checks. Keep `allowLocal` false and use
  `allowedDomains` to narrow web targets; treat browser navigation to untrusted hosts as
  running untrusted page code (it is not a sandbox).
- Prisma `run_prisma_generate` runs schema-defined generators, which is effectively
  code execution from the repository's Prisma schema; treat it like running a project
  build script.
- Browser navigation checks apply to the requested URL, not to later HTTP redirects or
  page-initiated requests (Chromium follows those itself); only navigate to sites you
  trust, and keep `allowLocal` false.
- Upstream API error bodies (Stripe/Sentry/PostHog/Figma) are returned as capped, token-
  redacted text; Marina does not HTML-escape third-party error content, so render tool
  output as plain text.
- LSP release installs download official upstream release assets over HTTPS with Marina's
  own archive hardening, but release specifications do not yet pin SHA-256 hashes (and a
  few use mutable `latest`/snapshot URLs). Treat installed language-server binaries as
  untrusted downloads from their upstream publishers, exactly like any other installer.
- New state/config/audit files are created owner-only (`0600`) on POSIX; files that
  already exist keep their previous mode on rewrite. On Windows, default user-profile
  ACLs apply.
