[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    function Invoke-Check([string] $program, [string[]] $commandArguments) {
        Write-Host "Running: $program $($commandArguments -join ' ')"
        & $program @commandArguments
        if ($LASTEXITCODE -ne 0) {
            throw "Check failed with exit ${LASTEXITCODE}: $program"
        }
    }
    $pythonPath = if (Test-Path '.venv/Scripts/python.exe') { '.venv/Scripts/python.exe' }
        elseif (Test-Path '.venv/bin/python') { '.venv/bin/python' }
        else { 'python' }
    $psPath = if (Get-Command 'pwsh' -ErrorAction SilentlyContinue) { 'pwsh' } else { 'powershell' }
    Invoke-Check $psPath @('-NoProfile', '-File', './scripts/Test-StarterAvailability.ps1')
    Invoke-Check $pythonPath @('-m', 'unittest', 'discover', '-s', 'tests/contracts', '-v')
    # A running developer API locks its DLLs on Windows. Build verification
    # artifacts separately instead of stopping or overwriting that process.
    $backendOutput = Join-Path $repoRoot '.local/verify-build'
    Invoke-Check 'dotnet' @('build', 'DynamicReporting.slnx', '--verbosity', 'minimal', '-m:1', '-nr:false', "-p:BaseOutputPath=$backendOutput/")
    $backendBinaries = Join-Path $backendOutput 'Debug/net10.0'
    Invoke-Check 'dotnet' @((Join-Path $backendBinaries 'Reporting.ContractTests.dll'))
    Invoke-Check 'dotnet' @((Join-Path $backendBinaries 'Reporting.SmokeTests.dll'))
    if (-not [string]::IsNullOrWhiteSpace($env:DRP_SQL_TEST_ADMIN_CONNECTION)) {
        Invoke-Check 'dotnet' @((Join-Path $backendBinaries 'Reporting.SqlTests.dll'))
    } else {
        Write-Host 'NOT RUN: real SQL integration requires DRP_SQL_TEST_ADMIN_CONNECTION. CI runs a required SQL job separately.'
    }
    # ADR-033: fails on UI text outside the message catalogs.
    Invoke-Check 'node' @('scripts/check-i18n.cjs', '--strict')
    Invoke-Check 'npm' @('run', 'typecheck')
    Invoke-Check 'npm' @('run', 'build')
    Invoke-Check 'npm' @('test')
} finally {
    Pop-Location
}
