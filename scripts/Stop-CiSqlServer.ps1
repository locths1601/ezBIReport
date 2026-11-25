[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'CI container cleanup is GitHub-only.' }
$containerName = $env:DRP_SQL_CI_CONTAINER
if ([string]::IsNullOrWhiteSpace($containerName)) { return }
$expectedName = "drp-task004-$($env:GITHUB_RUN_ID)-$($env:GITHUB_RUN_ATTEMPT)"
if ($containerName -ne $expectedName -or $containerName -notmatch '^drp-task004-[0-9]+-[0-9]+$') {
    throw 'Refusing cleanup outside this exact CI run.'
}
$owner = & docker inspect --format '{{ index .Config.Labels "drp.ci.owner" }}' $containerName
if ($LASTEXITCODE -ne 0 -or $owner -ne $expectedName) { throw 'Container ownership check failed.' }
& docker rm --force $containerName
if ($LASTEXITCODE -ne 0) { throw 'Owned CI container cleanup failed.' }
