# Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
# SPDX-License-Identifier: MIT
<#
.SYNOPSIS
    Installs and configures the OpenPit Windows Rig Agent (openpit-agent.exe).

.DESCRIPTION
    Supports both offline LAN installs (via -BinaryPath from USB/NAS) and optional
    online downloads (via -DownloadUrl or GitHub Releases with SHA-256 verification).

    Stores rig credentials securely in %ProgramData%\OpenPit\rig.env with restricted
    ACLs (instead of passing tokens on the Scheduled Task command line), installs
    a logon Scheduled Task ("OpenPitRigAgent") for interactive desktop / sim access,
    and runs --check-only to verify server connectivity.

.EXAMPLE
    # Offline LAN install from USB/NAS:
    .\install-rig-agent.ps1 -ServerUrl http://192.168.1.50:4100 -RigId rig-1 -BinaryPath .\openpit-agent-windows-amd64.exe

.EXAMPLE
    # Online install from a GitHub Release with SHA-256 verification and kiosk browser:
    .\install-rig-agent.ps1 -ServerUrl http://192.168.1.50:4100 -RigId rig-1 -Version v0.1.0 -ExpectedSha256 <sha256> -EnableKiosk
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^https?://[^/\s]+')]
    [string]$ServerUrl,

    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[a-zA-Z0-9._-]{1,64}$')]
    [string]$RigId,

    [Parameter(Mandatory = $false)]
    [string]$RigToken = "",

    [Parameter(Mandatory = $false)]
    [ValidateSet("ac", "acc", "iracing", "ams2", "rf2", "lmu", "ac-evo")]
    [string]$Sim = "ac",

    [Parameter(Mandatory = $false)]
    [ValidateRange(1, 60)]
    [int]$Hz = 10,

    [Parameter(Mandatory = $false)]
    [string]$AcDir = "",

    [Parameter(Mandatory = $false)]
    [string]$KioskUrl = "",

    [switch]$EnableKiosk,

    [Parameter(Mandatory = $false)]
    [string]$BinaryPath = "",

    [Parameter(Mandatory = $false)]
    [string]$DownloadUrl = "",

    [Parameter(Mandatory = $false)]
    [string]$Repo = "JBC-SOFTWARE-DEVELOPMENT/openpit",

    [Parameter(Mandatory = $false)]
    [string]$Version = "",

    [Parameter(Mandatory = $false)]
    [string]$ExpectedSha256 = "",

    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "$env:ProgramFiles\OpenPit",

    [Parameter(Mandatory = $false)]
    [string]$ConfigDir = "$env:ProgramData\OpenPit",

    [switch]$NoAutoStart,
    [switch]$StartNow
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Write-Info([string]$Message) {
    Write-Host "[OpenPit] $Message" -ForegroundColor Cyan
}

function Write-Warn([string]$Message) {
    Write-Host "[OpenPit] WARNING: $Message" -ForegroundColor Yellow
}

function Test-IsAdmin {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Protect-FileAcl([string]$Path) {
    $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    # Remove inherited permissions and grant only SYSTEM, Administrators, and current user.
    & icacls.exe $Path /inheritance:r /grant:r "NT AUTHORITY\SYSTEM:(F)" "BUILTIN\Administrators:(F)" "${currentUser}:(F)" | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to restrict ACL on $Path (icacls exit code $LASTEXITCODE)"
    }
}

$normalizedServer = $ServerUrl.TrimEnd("/")

if ([string]::IsNullOrWhiteSpace($RigToken)) {
    $secureToken = Read-Host -Prompt "Enter Rig Token for $RigId (from OpenPit Admin -> Control Room)" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try {
        $RigToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
}
if ([string]::IsNullOrWhiteSpace($RigToken)) {
    throw "RigToken is required. Generate one in OpenPit Admin -> Control Room -> Add Rig."
}
if ($RigToken -match '[\r\n]') {
    throw "RigToken must not contain newline characters."
}

if ([string]::IsNullOrWhiteSpace($AcDir)) {
    $defaultAcDir = Join-Path ([Environment]::GetFolderPath("MyDocuments")) "Assetto Corsa"
    if (Test-Path -LiteralPath $defaultAcDir) {
        $AcDir = $defaultAcDir
        Write-Info "Auto-detected Assetto Corsa documents folder: $AcDir"
    }
}

if ($EnableKiosk -and [string]::IsNullOrWhiteSpace($KioskUrl)) {
    $KioskUrl = "$normalizedServer/rig/$RigId"
}
if (-not [string]::IsNullOrWhiteSpace($KioskUrl) -and ($KioskUrl -notmatch '^https?://')) {
    throw "KioskUrl must start with http:// or https://"
}

Write-Info "Installing OpenPit Rig Agent into $InstallDir ..."
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null

$targetExe = Join-Path $InstallDir "openpit-agent.exe"
$stagingExe = Join-Path $InstallDir "openpit-agent.exe.staging"

if (-not [string]::IsNullOrWhiteSpace($BinaryPath)) {
    if (-not (Test-Path -LiteralPath $BinaryPath)) {
        throw "BinaryPath not found: $BinaryPath"
    }
    Write-Info "Copying local binary from $BinaryPath (offline mode)..."
    Copy-Item -LiteralPath $BinaryPath -Destination $stagingExe -Force
} else {
    $resolvedDownloadUrl = $DownloadUrl
    if ([string]::IsNullOrWhiteSpace($resolvedDownloadUrl)) {
        if ([string]::IsNullOrWhiteSpace($Version)) {
            $resolvedDownloadUrl = "https://github.com/$Repo/releases/latest/download/openpit-agent-windows-amd64.exe"
        } else {
            $resolvedDownloadUrl = "https://github.com/$Repo/releases/download/$Version/openpit-agent-windows-amd64.exe"
        }
    }
    if ($resolvedDownloadUrl -notmatch '^https://') {
        throw "DownloadUrl must use https:// (or pass -BinaryPath for local LAN installs)."
    }
    Write-Info "Downloading openpit-agent from $resolvedDownloadUrl ..."
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $resolvedDownloadUrl -OutFile $stagingExe -UseBasicParsing
}

if (-not [string]::IsNullOrWhiteSpace($ExpectedSha256)) {
    $actualHash = (Get-FileHash -LiteralPath $stagingExe -Algorithm SHA256).Hash.ToLowerInvariant()
    $expectedHash = $ExpectedSha256.Trim().ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        Remove-Item -LiteralPath $stagingExe -Force -ErrorAction SilentlyContinue
        throw "SHA-256 mismatch! Expected $expectedHash, got $actualHash"
    }
    Write-Info "Verified SHA-256 checksum ($actualHash)."
}

# Stop existing agent process if upgrading in place
Get-Process -Name "openpit-agent" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Move-Item -LiteralPath $stagingExe -Destination $targetExe -Force

# Write locked-down configuration file (avoids leaking OPENPIT_RIG_TOKEN in task command-line args)
$envFile = Join-Path $ConfigDir "rig.env"
$envLines = @(
    "OPENPIT_SERVER_URL=$normalizedServer"
    "OPENPIT_RIG_ID=$RigId"
    "OPENPIT_RIG_TOKEN=$RigToken"
    "OPENPIT_SIM=$Sim"
    "OPENPIT_HZ=$Hz"
    "OPENPIT_AC_DIR=$AcDir"
    "OPENPIT_KIOSK_URL=$KioskUrl"
)
Set-Content -LiteralPath $envFile -Value $envLines -Encoding UTF8
Protect-FileAcl -Path $envFile
Write-Info "Saved restricted rig config to $envFile"

# Write launcher wrapper script that loads rig.env into process environment
$launcherScript = Join-Path $InstallDir "start-openpit-agent.ps1"
$wrapperContent = @'
# Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
# SPDX-License-Identifier: MIT
Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$configPath = '__OPENPIT_CONFIG_PATH__'
if (-not (Test-Path -LiteralPath $configPath)) {
    throw "OpenPit rig config not found at $configPath"
}

$cfg = @{}
foreach ($line in Get-Content -LiteralPath $configPath) {
    $trimmed = $line.Trim()
    if ($trimmed.Length -eq 0 -or $trimmed.StartsWith("#")) { continue }
    $idx = $trimmed.IndexOf("=")
    if ($idx -gt 0) {
        $key = $trimmed.Substring(0, $idx).Trim()
        $val = $trimmed.Substring($idx + 1).Trim()
        $cfg[$key] = $val
    }
}

$env:OPENPIT_RIG_ID = $cfg["OPENPIT_RIG_ID"]
$env:OPENPIT_RIG_TOKEN = $cfg["OPENPIT_RIG_TOKEN"]

$exePath = Join-Path $PSScriptRoot "openpit-agent.exe"
$argsList = @(
    "--server", $cfg["OPENPIT_SERVER_URL"],
    "--sim", $cfg["OPENPIT_SIM"],
    "--hz", $cfg["OPENPIT_HZ"]
)
if ($cfg["OPENPIT_AC_DIR"]) {
    $argsList += @("--ac-dir", $cfg["OPENPIT_AC_DIR"])
}
if ($cfg["OPENPIT_KIOSK_URL"]) {
    $argsList += @("--kiosk-url", $cfg["OPENPIT_KIOSK_URL"])
}

& $exePath @argsList
'@
$wrapperContent = $wrapperContent.Replace('__OPENPIT_CONFIG_PATH__', $envFile.Replace("'", "''"))
Set-Content -LiteralPath $launcherScript -Value $wrapperContent -Encoding UTF8

# Run pre-flight health check against the venue server
Write-Info "Running pre-flight rig check (--check-only)..."
$checkArgs = @("--check-only", "--server", $normalizedServer, "--rig-id", $RigId)
if (-not [string]::IsNullOrWhiteSpace($AcDir)) {
    $checkArgs += @("--ac-dir", $AcDir)
}
& $targetExe @checkArgs
if ($LASTEXITCODE -ne 0) {
    Write-Warn "Pre-flight check exited with code $LASTEXITCODE. Review warnings above before racing."
} else {
    Write-Info "Pre-flight check passed!"
}

if (-not $NoAutoStart) {
    $taskName = "OpenPitRigAgent"
    Write-Info "Registering Windows logon Scheduled Task '$taskName'..."
    $action = New-ScheduledTaskAction `
        -Execute "powershell.exe" `
        -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$launcherScript`""
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -RestartCount 999 `
        -RestartInterval (New-TimeSpan -Minutes 1) `
        -ExecutionTimeLimit ([TimeSpan]::Zero)

    $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $principal = New-ScheduledTaskPrincipal -UserId $currentUser -LogonType Interactive -RunLevel Limited
    if (Test-IsAdmin) {
        Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    } else {
        Write-Warn "Running without Administrator privileges; registering logon task for current user."
        Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
    }
    Write-Info "Scheduled Task '$taskName' registered."

    if ($StartNow) {
        Start-ScheduledTask -TaskName $taskName
        Write-Info "Started '$taskName'."
    }
}

Write-Info "Installation complete! Binary: $targetExe"
if ($EnableKiosk -and -not [string]::IsNullOrWhiteSpace($KioskUrl)) {
    Write-Info "Tip: To open the authenticated cockpit launcher automatically, pair/open $KioskUrl?token=<rigToken> once in the kiosk browser (the token is saved in localStorage and scrubbed from the URL)."
}
