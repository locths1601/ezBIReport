# Dedicated ephemeral GitHub-hosted runner only. No production credentials.
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or [string]::IsNullOrWhiteSpace($env:GITHUB_ENV)) {
    throw 'This bootstrap runs only in the dedicated GitHub SQL integration job.'
}
$containerName = "drp-task004-$($env:GITHUB_RUN_ID)-$($env:GITHUB_RUN_ATTEMPT)"
if ($containerName -notmatch '^drp-task004-[0-9]+-[0-9]+$') { throw 'Invalid CI container identity.' }
$testPassword = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)) + 'aA1!'
Write-Output "::add-mask::$testPassword"
$env:MSSQL_SA_PASSWORD = $testPassword
$env:SQLCMDPASSWORD = $testPassword
try {
    & docker run --detach --name $containerName --label "drp.ci.owner=$containerName" --env ACCEPT_EULA=Y --env MSSQL_PID=Developer --env MSSQL_SA_PASSWORD --publish 127.0.0.1:1433:1433 mcr.microsoft.com/mssql/server:2022-latest
    if ($LASTEXITCODE -ne 0) { throw 'Could not start the isolated SQL test container.' }
    "DRP_SQL_CI_CONTAINER=$containerName" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        & docker exec --env SQLCMDPASSWORD $containerName /opt/mssql-tools18/bin/sqlcmd -S localhost -U sa -C -l 2 -b -Q 'SET NOCOUNT ON; SELECT 1;' *> $null
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        Start-Sleep -Seconds 2
    }
    if (-not $ready) { throw 'SQL test container did not become ready within the bounded startup window.' }
    "DRP_SQL_TEST_ADMIN_CONNECTION=Server=127.0.0.1,1433;Initial Catalog=master;User ID=sa;Password=$testPassword;Encrypt=True;TrustServerCertificate=True;Connect Timeout=5" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
    Write-Output 'Ephemeral SQL test server ready; generated credential is masked and stored only in runner environment.'
} finally {
    Remove-Item Env:MSSQL_SA_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:SQLCMDPASSWORD -ErrorAction SilentlyContinue
    $testPassword = $null
}
