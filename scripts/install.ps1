# Marina installer (Windows / PowerShell)
# Usage: powershell -ExecutionPolicy Bypass -File scripts\install.ps1 [-Link] [-SkipAdapters] [-IncludeGpl] [-ForceAdapters]
param(
  [switch]$Link,
  [switch]$SkipAdapters,
  [switch]$IncludeGpl,
  [switch]$ForceAdapters
)

$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Write-Error 'Node.js >= 20 is required: https://nodejs.org'; exit 1 }
$major = [int]((node --version).TrimStart('v').Split('.')[0])
if ($major -lt 20) { Write-Error "Node.js >= 20 required (found $(node --version))"; exit 1 }

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$prevSkip = $env:MARINA_SKIP_ADAPTERS
if ($SkipAdapters) { $env:MARINA_SKIP_ADAPTERS = '1' }
try {
  if ($Link) {
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    npm link
    $linkExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEAP
    if ($linkExit -ne 0) { Write-Error "npm link failed (exit $linkExit)"; exit $linkExit }
  } else {
    $prevEAP = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    $tgz = npm pack --silent | Select-Object -Last 1
    $packExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEAP
    if ($packExit -ne 0 -or -not $tgz) { Write-Error 'npm pack failed'; exit 1 }
    $ErrorActionPreference = 'Continue'
    npm install -g $tgz
    $installExit = $LASTEXITCODE
    $ErrorActionPreference = $prevEAP
    Remove-Item $tgz -ErrorAction SilentlyContinue
    if ($installExit -ne 0) { Write-Error "npm install -g failed (exit $installExit)"; exit $installExit }
  }
} finally {
  if ($null -eq $prevSkip) { Remove-Item Env:MARINA_SKIP_ADAPTERS -ErrorAction SilentlyContinue } else { $env:MARINA_SKIP_ADAPTERS = $prevSkip }
}

if (-not $SkipAdapters) {
  Write-Host ''
  Write-Host 'Installing MCP adapter dependencies into $MARINA_HOME/adapters...'
  $adapterArgs = @((Join-Path $root 'bin\marina.js'), 'install-adapters', '--best-effort')
  if ($IncludeGpl) { $adapterArgs += '--include-gpl' }
  if ($ForceAdapters) { $adapterArgs += '--force' }
  & node @adapterArgs
  if ($LASTEXITCODE -ne 0) {
    Write-Warning 'Some adapter dependencies could not be installed. Retry later with: marina install-adapters'
  } else {
    Write-Host 'Adapter dependencies installed (permissive external adapters; GPL remains opt-in).'
  }
} else {
  Write-Host ''
  Write-Host 'Skipped adapter dependency installation (-SkipAdapters). Run: marina install-adapters'
}

Write-Host ''
Write-Host 'Marina installed.'
Write-Host '  marina init      # create marina.config.json in your project'
Write-Host '  marina start     # local dashboard http://127.0.0.1:4310'
Write-Host '  marina doctor    # check prerequisites + adapters'
Write-Host '  marina install-adapters --dry-run   # preview adapter dependencies'
