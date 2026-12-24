<#
.SYNOPSIS
  Reads the Telekom balance and pushes it to the xmobile server.

.DESCRIPTION
  The Telekom API refuses the xmobile VM's IP, so this runs on a laptop inside
  Turkmenistan. It logs in to Telekom, reads the balance and POSTs it to the
  server. Run it once a day through Task Scheduler (see install-task.ps1).
  Works on the Windows PowerShell 5.1 that ships with Windows.

.PARAMETER DryRun
  Read the balance from Telekom and print it, but do not push. Use this first
  to check the Telekom credentials.
#>
[CmdletBinding()]
param([switch]$DryRun)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# Windows PowerShell 5.1 defaults to old TLS versions.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# Connect directly, ignoring any Windows/VPN proxy: Telekom needs a local IP.
[Net.WebRequest]::DefaultWebProxy = $null

$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$LogFile = Join-Path $Here 'push-balance.log'
$MaxAttempts = 3
$RetryDelaysSec = @(20, 60)
$RequestTimeoutSec = 30

function Write-Log([string]$Message) {
    $line = '{0:yyyy-MM-dd HH:mm:ss} {1}' -f (Get-Date), $Message
    Write-Host $line
    Add-Content -Path $LogFile -Value $line -Encoding UTF8
}

function Limit-Log {
    # Keep the last 500 lines so the file never grows without bound.
    if (Test-Path $LogFile) {
        $lines = @(Get-Content -Path $LogFile -Encoding UTF8)
        if ($lines.Count -gt 500) {
            $lines | Select-Object -Last 500 | Set-Content -Path $LogFile -Encoding UTF8
        }
    }
}

# Never include the response body or the request body: they hold secrets.
function Get-ErrorText($ErrorRecord) {
    $ex = $ErrorRecord.Exception
    $status = $null
    if ($ex.Response -and $ex.Response.StatusCode) { $status = [int]$ex.Response.StatusCode }
    if ($status) { return "HTTP $status" }
    return $ex.Message
}

function Get-Config {
    $path = Join-Path $Here 'config.psd1'
    if (-not (Test-Path $path)) {
        throw "config.psd1 not found. Copy config.example.psd1 to config.psd1 and fill it in."
    }
    $c = Import-PowerShellDataFile -Path $path
    foreach ($key in 'TelekomUsername', 'TelekomPassword', 'PushSecret', 'LoginUrl', 'ClientUrl', 'PushUrl') {
        if (-not $c[$key] -or $c[$key] -eq 'CHANGE_ME') { throw "config.psd1: '$key' is not set." }
    }
    return $c
}

function Get-TelekomBalance($Config) {
    $loginBody = @{ username = $Config.TelekomUsername; password = $Config.TelekomPassword } | ConvertTo-Json -Compress
    $login = Invoke-RestMethod -Method Post -Uri $Config.LoginUrl -ContentType 'application/json' `
        -Body $loginBody -TimeoutSec $RequestTimeoutSec
    $token = $login.result.accessToken
    if (-not $token) { throw 'No access token in the Telekom login response.' }

    $self = Invoke-RestMethod -Method Get -Uri $Config.ClientUrl `
        -Headers @{ Authorization = "Bearer $token" } -TimeoutSec $RequestTimeoutSec
    $balance = $self.result.client.balance
    if ($null -eq $balance -or $balance -isnot [ValueType]) { throw 'No numeric balance in the Telekom client response.' }
    return [double]$balance
}

function Send-Balance($Config, [double]$Balance) {
    # Build the JSON by hand: the number must use a dot whatever the Windows locale.
    $json = '{"balance":' + $Balance.ToString([Globalization.CultureInfo]::InvariantCulture) + '}'
    Invoke-RestMethod -Method Post -Uri $Config.PushUrl -ContentType 'application/json' `
        -Headers @{ Authorization = "Bearer $($Config.PushSecret)" } -Body $json `
        -TimeoutSec $RequestTimeoutSec | Out-Null
}

try {
    $config = Get-Config
} catch {
    Write-Log "FAILED: $($_.Exception.Message)"
    exit 1
}

for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
    $step = 'reading the Telekom balance'
    try {
        $balance = Get-TelekomBalance $config
        $shown = $balance.ToString('0.00', [Globalization.CultureInfo]::InvariantCulture)
        if ($DryRun) {
            Write-Log "DRY RUN: Telekom balance is $shown TMT (not pushed)."
            exit 0
        }
        $step = 'pushing the balance to the server'
        Send-Balance $config $balance
        Write-Log "OK: pushed $shown TMT."
        Limit-Log
        exit 0
    } catch {
        Write-Log "Attempt $attempt/$MaxAttempts failed while ${step}: $(Get-ErrorText $_)"
        if ($attempt -lt $MaxAttempts) { Start-Sleep -Seconds $RetryDelaysSec[$attempt - 1] }
    }
}

Write-Log "FAILED after $MaxAttempts attempts."
Limit-Log
exit 1
