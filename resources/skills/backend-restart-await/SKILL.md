---
name: backend-restart-await
description: "Deterministic pattern for starting the Delivery App backend server and running dependent tests in ONE bash command (the server dies between separate tool invocations), with a bounded /api/health poll, fresh-token re-login, and kill-at-end so the command returns instead of timing out. Use whenever a backend change needs a restart + API tests, or when a spawned node server appears to hang/strike."
---

# Backend Server Restart & Await Pattern (Delivery App)

When a backend change needs a server restart, use this deterministic pattern. It NEVER
hangs or "strikes" — it spawns the process, then polls `/api/health` with a bounded loop
and a hard timeout, then moves on.

## Rule: the server dies between SEPARATE bash tool invocations

The bash tool kills the node process tree it spawned when the **launching command
returns**. So a server started in command A is usually DEAD by command B. The reliable
pattern is:

> **Start the server AND run all dependent operations (login + API calls + assertions)
> inside the SAME single command invocation.**

```powershell
# ONE command: kill listeners -> start -> health-poll -> login -> test
Get-NetTCPConnection -LocalPort 3006 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 1200
$proc = Start-Process -FilePath node -ArgumentList 'lib/backend/server.js' -WorkingDirectory 'C:\Users\arulm\Downloads\delivery_app' -RedirectStandardOutput 'C:\Users\arulm\Downloads\delivery_app\server_e2e_out.log' -RedirectStandardError 'C:\Users\arulm\Downloads\delivery_app\server_e2e_err.log' -PassThru
Set-Content -Path '.server_pid' -Value $proc.Id
$up=$false; for($i=0;$i -lt 40;$i++){ Start-Sleep -Milliseconds 700; try { $r = Invoke-WebRequest -Uri http://loopback-host:3006/api/health -UseBasicParsing -TimeoutSec 3; $body = $r.Content | ConvertFrom-Json; if ($body.status -eq 'ok') { $up=$true; break } } catch {} }
if(-not $up){ "DOWN"; Get-Content server_e2e_err.log -Tail 8; exit 1 }
"server up pid=$($proc.Id)"
# ... login + all API tests in this same command ...
```

If a command reports "No connection ... actively refused" right after an UP, the server
died when the previous command returned — re-run start+ops in one command. If the log
shows `EADDRINUSE`, a stale listener held the port; kill by listener PID (not `node`).

## Why the "server + tests in one command" still times out (looks stuck)

Even with everything in one command, the bash tool shows `shell tool terminated ... after
exceeding timeout` when the tests finish: the background `node server.js` process keeps
the redirected stdout/stderr handles open, so the shell never sees EOF and the tool waits
until its hard timeout. The work is DONE — but the command reports a timeout.

**Fix: kill the server at the END of the single command, so the shell handle closes and
the command returns promptly.**

```powershell
# ... start server, poll health, login, run tests, print results ...
# THEN:
$listener = Get-NetTCPConnection -LocalPort 3006 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) { Stop-Process -Id $listener.OwningProcess -Force -ErrorAction SilentlyContinue }
"done (server stopped)"
```

Only start the server and leave it running when the NEXT step needs it AND you intend to
keep it alive across commands — but remember a server started by one bash invocation is
typically killed when that invocation returns anyway, so prefer the one-shot pattern.

## Rule: kill ALL node listeners on 3006 first

Stale listeners (old PIDs, drifted `.server_pid`) cause "No connection ... actively
refused" or a stale process answering. Always clear first:

```powershell
Get-NetTCPConnection -LocalPort 3006 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
Get-Process node -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 1000
```

## Start + bounded health poll (single command, no hang)

```powershell
$proc = Start-Process -FilePath node -ArgumentList 'lib/backend/server.js' -WorkingDirectory 'C:\Users\arulm\Downloads\delivery_app' -RedirectStandardOutput 'C:\Users\arulm\Downloads\delivery_app\server_e2e_out.log' -RedirectStandardError 'C:\Users\arulm\Downloads\delivery_app\server_e2e_err.log' -PassThru
Set-Content -Path '.server_pid' -Value $proc.Id
# Bounded poll — max ~25s total, checks every 700ms; if up, print UP and BREAK.
$up = $false
for ($i = 0; $i -lt 35; $i++) {
  Start-Sleep -Milliseconds 700
  try {
    $r = Invoke-WebRequest -Uri http://loopback-host:3006/api/health -UseBasicParsing -TimeoutSec 3
    $body = $r.Content | ConvertFrom-Json
    if ($body.status -eq 'ok') { $up = $true; "UP PID=$($proc.Id)"; break }
  } catch {}
}
if (-not $up) { "DOWN — check server_e2e_err.log:"; Get-Content server_e2e_err.log -Tail 15 }
```

## After UP — always re-login for a fresh token (token expires)

```powershell
$body = @{ email='admin@delivery.com'; password='admin123' } | ConvertTo-Json
$r = Invoke-WebRequest -Uri http://loopback-host:3006/api/auth/login -Method Post -Body $body -ContentType 'application/json' -UseBasicParsing -TimeoutSec 10
$token = ($r.Content | ConvertFrom-Json).token
$h = @{ Authorization = "Bearer $token" }
```

## Verify listener matches .server_pid (avoid stale-server confusion)

```powershell
$conn = Get-NetTCPConnection -LocalPort 3006 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
"LISTENER=$($conn.OwningProcess) PIDFILE=$(Get-Content .server_pid)"
```

## Key facts
- Port 3006, admin `admin@delivery.com` / `admin123`.
- `_kv` (data/_kv.json) is cached in memory by the server — direct KV edits (seed scripts)
  require a restart to take effect.
- Logs: `server_e2e_out.log` (stdout), `server_e2e_err.log` (stderr). Normal boot prints 3
  Redis-down lines (CACHE / SERVER Redis adapter / BotDetect) — not an error.
- If the health poll says DOWN but the process is alive, the server may still be warming
  up (Prisma init); wait 3–4s and retry once before assuming a crash.

## Anti-Loop: never repeat identical verification commands
- If 
ode --check / a test command was already run once and passed, do NOT re-run it in a loop of identical tool calls. Run it ONCE, note the result, and move on.
- To batch-verify N modified files, run them in ONE command (e.g. 
ode --check a.js; echo x; node --check b.js).
- If you find yourself issuing the same tool call 3+ times in a row, STOP — you are looping. Combine into one call and proceed.


## Update (2026-09-07): bash-tool hang even with Start-Process

`Start-Process node -RedirectStandardOutput/-RedirectStandardError` now HANGS the
bash tool even with no sleep/poll after it - the tool waits on the redirected
file handles, not just the process. Workaround that reliably returns:

    cmd /c "set E2E_TESTING=true&& start /b "" node lib\backend\server.js 1>server_ds.log 2>server_ds_err.log"

`cmd start /b` fully detaches (no inherited handles). Then run the health-poll +
API tests + KILL in a SEPARATE command (kill the port owner at the end so that
command returns promptly). Two-command pattern: LAUNCH (returns instantly) ->
TEST+KILL (bounded poll, login, assertions, Stop-Process).
