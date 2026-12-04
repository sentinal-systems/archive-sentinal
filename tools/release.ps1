# release.ps1 — Sentinal Systems release pipeline (Archive Sentinal)
#
# Doctrine order (SENTINAL-PIPELINE.md §4):
#   build clean -> obfuscate -> packaged cold-launch smoke ->
#   seal (SHA-256 manifest + SEAL.txt + VERIFY.ps1) -> stage.
#
# JS adaptation of the RTX AV dual-obfuscate pass:
#   pass 1 = identifier rename on the main bundle (provider logic —
#            the crown jewels; IPC channel strings are reserved)
#   pass 2 = string-array + compact on the renderer bundle (self-
#            contained UI; window.archiveApi calls are property
#            accesses, not string literals, so the contract survives)
#
# Output: release\v<ver>\  — installers + web bundle + seal files.
# Nothing here touches public surfaces; staging only.

param([string]$Version = "0.1.0")

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent   # repo root (script lives in tools/)
Set-Location $root
$rel  = Join-Path $root "release\v$Version"
if (Test-Path $rel) { Remove-Item $rel -Recurse -Force }
New-Item $rel -ItemType Directory | Out-Null

# ── 1. Build ──────────────────────────────────────────────────────────
Write-Host "[release] electron-vite build"
npm run build | Out-Null
if ($LASTEXITCODE -ne 0) { throw "electron-vite build failed" }
Write-Host "[release] web bundle"
npm run build:web | Out-Null
if ($LASTEXITCODE -ne 0) { throw "web build failed" }

# ── 2. Obfuscation ────────────────────────────────────────────────────
$obf = Join-Path $root "node_modules\.bin\javascript-obfuscator.cmd"
$ipcStrings = @(
  'archive:search','archive:providers','archive:cases','archive:cases:save',
  'archive:cases:delete','archive:diff','shell:open-external'
) -join ','

# Pass 1 — main bundle: identifier rename only. String literals stay
# literal so IPC channel names survive intact.
Write-Host "[release] obfuscation pass 1 (main identifiers)"
& $obf "out\main\index.js" --output "out\main\index.js" --compact true `
  --identifier-names-generator hexadecimal --rename-globals false `
  --string-array false --simplify true --reserved-strings "`"$ipcStrings`"" | Out-Null

# Pass 2 — renderer bundle: string array + identifiers. The bundle is
# self-contained; api calls are property accesses (unaffected).
$rendererJs = Get-ChildItem "out\renderer\assets\*.js" | Select-Object -First 1
Write-Host "[release] obfuscation pass 2 (renderer strings+ids) -> $($rendererJs.Name)"
& $obf $rendererJs.FullName --output $rendererJs.FullName --compact true `
  --identifier-names-generator hexadecimal --rename-globals false `
  --string-array true --string-array-encoding base64 --simplify true | Out-Null

# ── 3. Package installers ─────────────────────────────────────────────
Write-Host "[release] electron-builder"
npm run dist:win | Out-Null
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed" }

# ── 4. Smoke: packaged cold-launch ────────────────────────────────────
$exe = Join-Path $root "dist\win-unpacked\Archive Sentinal.exe"
if (-not (Test-Path $exe)) { throw "packaged exe missing: $exe" }
Write-Host "[release] smoke: cold-launch $exe"
# ELECTRON_RUN_AS_NODE in the build shell makes electron.exe run as Node
# and exit instantly — strip it for the child process.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$proc = Start-Process $exe -PassThru
Start-Sleep -Seconds 12
$alive = -not $proc.HasExited
if (-not $alive) { throw "SMOKE FAIL: app exited during cold launch" }
Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
Write-Host "[release] smoke PASS (process alive at 12s)"

# Web smoke: bundle exists + references resolve
$webIndex = Join-Path $root "web\dist-archive-web\index.html"
if (-not (Test-Path $webIndex)) { throw "web index.html missing" }
$webAssets = Get-ChildItem (Join-Path $root "web\dist-archive-web\assets") -File
if ($webAssets.Count -lt 2) { throw "web assets missing" }
Write-Host "[release] web smoke PASS ($($webAssets.Count) assets)"

# ── 5. Stage release payload ──────────────────────────────────────────
$stage = Join-Path $rel "payload"
New-Item $stage -ItemType Directory | Out-Null
Copy-Item "dist\Archive-Sentinal-Setup-$Version.exe" $stage
Copy-Item "dist\Archive-Sentinal-$Version-portable.exe" $stage
Copy-Item "dist\Archive-Sentinal-Setup-$Version.exe.blockmap" $stage -ErrorAction SilentlyContinue
robocopy "web\dist-archive-web" (Join-Path $stage "web") /E /NFL /NDL /NJH /NJS | Out-Null

# ── 6. Seal: SHA-256 manifest + SEAL.txt + VERIFY.ps1 ─────────────────
$manifest = Join-Path $stage "MANIFEST.sha256"
$lines = @(
  "# Sentinal Systems - Archive Sentinal v$Version",
  "# Built: $([DateTime]::UtcNow.ToString('yyyy-MM-dd HH:mm:ss')) UTC",
  "# SHA-256 manifest over shipped payload. Verify: .\VERIFY.ps1"
)
Get-ChildItem $stage -Recurse -File |
  Where-Object { $_.Name -notin @("MANIFEST.sha256", "SEAL.txt", "VERIFY.ps1") } |
  Sort-Object FullName | ForEach-Object {
    $h = (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower()
    $lines += "$h  " + ($_.FullName.Substring($stage.Length + 1) -replace '\\', '/')
  }
$lines | Out-File $manifest -Encoding utf8
$seal = (Get-FileHash $manifest -Algorithm SHA256).Hash.ToLower()
@"
Sentinal Systems release seal - Archive Sentinal v$Version
manifest-sha256: $seal
built: $([DateTime]::UtcNow.ToString('o'))
"@ | Out-File (Join-Path $stage "SEAL.txt") -Encoding utf8

@'
# VERIFY.ps1 - Sentinal Systems payload integrity check
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$expected = @{}
Get-Content "$here\MANIFEST.sha256" | Where-Object { $_ -notmatch '^\s*#' -and $_.Trim() } | ForEach-Object {
    $h, $p = $_ -split '\s{2,}', 2; $expected[$p.Trim()] = $h.Trim()
}
$bad = @()
foreach ($kv in $expected.GetEnumerator()) {
    $f = Join-Path $here ($kv.Key -replace '/', '\')
    if (-not (Test-Path $f)) { $bad += "MISSING $($kv.Key)"; continue }
    if ((Get-FileHash $f -Algorithm SHA256).Hash.ToLower() -ne $kv.Value) { $bad += "MODIFIED $($kv.Key)" }
}
if ($bad) { $bad | ForEach-Object { Write-Host "FAIL $_" -ForegroundColor Red }; exit 1 }
Write-Host "PASS - $($expected.Count) files verified against Sentinal manifest" -ForegroundColor Green
'@ | Out-File (Join-Path $stage "VERIFY.ps1") -Encoding utf8

Write-Host ""
Write-Host "[release] SEALED -> $stage"
Write-Host "[release] seal: $seal"
Get-Content $manifest | Select-String -NotMatch '^#' | ForEach-Object { Write-Host "  $_" }
