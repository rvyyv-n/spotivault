[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

function Find-SpicetifyBinary {
    $cmd = Get-Command spicetify -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "spicetify\spicetify.exe"),
        (Join-Path $env:USERPROFILE "scoop\shims\spicetify.exe"),
        (Join-Path $env:USERPROFILE ".spicetify\spicetify.exe")
    )
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) {
            return $c
        }
    }
    return $null
}

function Remove-DestinationSafely {
    param([string]$TargetPath)
    if (-not (Test-Path -LiteralPath $TargetPath)) {
        return
    }
    $item = Get-Item -LiteralPath $TargetPath -Force
    if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        if ($item.PSIsContainer) {
            [System.IO.Directory]::Delete($TargetPath, $false)
        } else {
            [System.IO.File]::Delete($TargetPath)
        }
    } else {
        Remove-Item -LiteralPath $TargetPath -Recurse -Force
    }
}

$SpicetifyBin = Find-SpicetifyBinary
if (-not $SpicetifyBin) {
    Write-Error "Error: spicetify.exe not found."
    exit 1
}

$ConfigIni = $null
try {
    $cfgOut = (& $SpicetifyBin -c 2>$null | Out-String).Trim()
    if ($cfgOut) {
        $ConfigIni = $cfgOut.Split("`n")[0].Trim()
    }
} catch {}

if (-not $ConfigIni) {
    $ConfigIni = Join-Path $env:APPDATA "spicetify\config-xpui.ini"
}
$SpicetifyDir = Split-Path -Parent $ConfigIni

Write-Host "==> Stopping & removing SpotiVault companion background service (if installed)..."
$TaskName = "SpicetifyLocalVaultCompanion"
try {
    $existingTask = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existingTask) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
        Write-Host "    Removed Scheduled Task: $TaskName"
    }
} catch {}

$startupVbs = Join-Path ([Environment]::GetFolderPath("Startup")) "SpicetifyLocalVaultCompanion.vbs"
if (Test-Path -LiteralPath $startupVbs) {
    Remove-Item -LiteralPath $startupVbs -Force -ErrorAction SilentlyContinue
    Write-Host "    Removed Startup launcher: $startupVbs"
}

# Terminate only processes running local-vault-companion\server.py
try {
    $procs = Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
        if ($p.CommandLine -and ($p.CommandLine -like "*local-vault-companion*server.py*")) {
            Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
            Write-Host "    Stopped companion process (PID $($p.ProcessId))"
        }
    }
} catch {}

Write-Host "==> Removing SpotiVault files (leaving your active theme untouched)..."
Remove-DestinationSafely -TargetPath (Join-Path $SpicetifyDir "CustomApps\local-vault")
Remove-DestinationSafely -TargetPath (Join-Path $SpicetifyDir "Extensions\local-vault-quickdrop.js")

Write-Host "==> Un-registering SpotiVault from Spicetify..."
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& $SpicetifyBin config custom_apps local-vault-
& $SpicetifyBin config extensions local-vault-quickdrop.js-
$ErrorActionPreference = $prevEap

Write-Host "==> Re-applying Spicetify..."
$prevEapApply = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& $SpicetifyBin apply
$applyExit = $LASTEXITCODE
$ErrorActionPreference = $prevEapApply

if ($applyExit -ne 0) {
    Write-Host "Error: Spicetify apply failed with exit code $applyExit." -ForegroundColor Red
    exit $applyExit
}

Write-Host ""
Write-Host "Removed SpotiVault! Your Spicetify theme, other apps, and extensions remain untouched." -ForegroundColor Green
Write-Host "(Any audio files you downloaded remain untouched in your Local Files folder.)"
