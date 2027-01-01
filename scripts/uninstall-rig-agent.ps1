# Copyright (c) 2026 JBC Software Development LLC & OpenPit Contributors
# SPDX-License-Identifier: MIT
<#
.SYNOPSIS
    Uninstalls the OpenPit Windows Rig Agent and removes its Scheduled Task.

.EXAMPLE
    .\uninstall-rig-agent.ps1

.EXAMPLE
    .\uninstall-rig-agent.ps1 -PurgeConfig
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "$env:ProgramFiles\OpenPit",

    [Parameter(Mandatory = $false)]
    [string]$ConfigDir = "$env:ProgramData\OpenPit",

    [switch]$PurgeConfig
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$taskName = "OpenPitRigAgent"

Write-Host "[OpenPit] Stopping running openpit-agent processes..." -ForegroundColor Cyan
Get-Process -Name "openpit-agent" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    Write-Host "[OpenPit] Removing Scheduled Task '$taskName'..." -ForegroundColor Cyan
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}

if (Test-Path -LiteralPath $InstallDir) {
    Write-Host "[OpenPit] Removing install directory $InstallDir..." -ForegroundColor Cyan
    Remove-Item -LiteralPath $InstallDir -Recurse -Force
}

if ($PurgeConfig -and (Test-Path -LiteralPath $ConfigDir)) {
    Write-Host "[OpenPit] Purging rig configuration directory $ConfigDir..." -ForegroundColor Cyan
    Remove-Item -LiteralPath $ConfigDir -Recurse -Force
} elseif (Test-Path -LiteralPath $ConfigDir) {
    Write-Host "[OpenPit] Preserved $ConfigDir (pass -PurgeConfig to remove rig.env)." -ForegroundColor Yellow
}

Write-Host "[OpenPit] Uninstall complete." -ForegroundColor Green
