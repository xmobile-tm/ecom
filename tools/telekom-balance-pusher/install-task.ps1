<#
.SYNOPSIS
  Registers the daily Task Scheduler job that runs push-balance.ps1.

.DESCRIPTION
  Run once, as the Windows user that will own the job (no admin rights needed).
  The task runs while that user is logged on, daily at -Time (laptop local
  time), and runs as soon as possible if the laptop was off or asleep then.
  Run it again to change the time. The server alerts if no balance arrives for
  36 hours, so keep the laptop on a network most days.

.PARAMETER Time
  Daily start time, HH:mm, laptop local time. The server job runs at 09:00
  Asia/Ashgabat, so keep this earlier. Default 08:00.

.PARAMETER RunNow
  Also run the task once right after registering it.

.PARAMETER Uninstall
  Remove the task.
#>
[CmdletBinding()]
param(
    [string]$Time = '08:00',
    [switch]$RunNow,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskName = 'XmobileTelekomBalancePush'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Script = Join-Path $Here 'push-balance.ps1'
$Config = Join-Path $Here 'config.psd1'

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed task $TaskName."
    exit 0
}

if (-not (Test-Path $Config)) {
    throw "config.psd1 not found. Copy config.example.psd1 to config.psd1 and fill it in first."
}
if ((Get-Content -Raw $Config) -match 'CHANGE_ME') {
    throw "config.psd1 still has CHANGE_ME values."
}
$at = [datetime]::ParseExact($Time, 'HH:mm', [Globalization.CultureInfo]::InvariantCulture)

# The file holds the Telekom password: leave access to this user only.
$me = "$env:USERDOMAIN\$env:USERNAME"
& icacls.exe $Config /inheritance:r /grant:r "${me}:(R,W)" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Could not restrict access to config.psd1.' }

$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Script`"" `
    -WorkingDirectory $Here
$trigger = New-ScheduledTaskTrigger -Daily -At $at
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 10) `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force | Out-Null
Write-Host "Task $TaskName registered: daily at $Time (this laptop's local time), as $me."

if ($RunNow) {
    Start-ScheduledTask -TaskName $TaskName
    Write-Host 'Started once. See push-balance.log in a few seconds.'
}
