<#
.SYNOPSIS
  Builds the DRP IIS deployment package: the API with Studio in wwwroot (one site, one origin) and the migration tool.

.DESCRIPTION
  Output: artifacts/iis/drp-iis-<version>-<commit>/ and a .zip next to it (artifacts/ is git-ignored).
    site/        IIS site root: Reporting.Api (in-process, ASP.NET Core Module V2) + Studio in wwwroot
    migrations/  Reporting.Migrations CLI (apply, create-admin, create-signing-key)
    appsettings.Production.example.json, connections.example.json, DEPLOYMENT_IIS.md, BUILD-INFO.txt
  The package never contains connections.json, keys, tokens or Development settings; the script fails if it does.
  Steps on the server: docs/DEPLOYMENT_IIS.md.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Publish-Iis.ps1
#>
[CmdletBinding()]
param(
  [string]$OutputRoot = 'artifacts/iis',
  [switch]$NoZip
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot

function Invoke-Step([string]$Title, [scriptblock]$Command) {
  Write-Host "==> $Title" -ForegroundColor Cyan
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Title failed (exit code $LASTEXITCODE)." }
}

Push-Location $repo
try {
  $version = (Get-Content package.json -Raw | ConvertFrom-Json).version
  $commit = 'nogit'; $dirty = $false
  if (Get-Command git -ErrorAction SilentlyContinue) {
    $sha = git rev-parse --short HEAD 2>$null
    if ($LASTEXITCODE -eq 0 -and $sha) { $commit = $sha.Trim(); $dirty = [bool](git status --porcelain) }
  }
  $name = "drp-iis-$version-$commit" + $(if ($dirty) { '-dirty' } else { '' })
  $outRoot = Join-Path $repo $OutputRoot
  $out = Join-Path $outRoot $name
  if (Test-Path $out) { Remove-Item $out -Recurse -Force }
  New-Item -ItemType Directory -Force $out | Out-Null

  # 1. Studio: production build, same-origin API (the refresh cookie is SameSite=Strict on /v1/auth).
  if (-not (Test-Path node_modules)) { Invoke-Step 'npm ci' { npm ci } }
  $env:VITE_DRP_API_BASE_URL = ''
  foreach ($workspace in '@drp/contracts', '@drp/client', '@drp/react-sdk', '@drp/studio') {
    Invoke-Step "npm run build ($workspace)" { npm run build --workspace=$workspace }
  }

  # 2. API and migration tool (framework-dependent; the server needs the .NET 10 Hosting Bundle).
  $site = Join-Path $out 'site'
  Invoke-Step 'dotnet publish Reporting.Api' { dotnet publish backend/Reporting.Api -c Release -o $site --nologo -v minimal }
  Invoke-Step 'dotnet publish Reporting.Migrations' { dotnet publish backend/Reporting.Migrations -c Release -o (Join-Path $out 'migrations') --nologo -v minimal }

  # 3. Studio into the site's web root.
  $wwwroot = Join-Path $site 'wwwroot'
  if (Test-Path $wwwroot) { Remove-Item $wwwroot -Recurse -Force }
  Copy-Item apps/studio/dist $wwwroot -Recurse
  if (-not (Test-Path (Join-Path $wwwroot 'index.html'))) { throw 'Studio build has no index.html.' }

  # 4. Development-only settings never ship; production settings are placed by the operator.
  Get-ChildItem $site -Filter 'appsettings.*.json' | Where-Object Name -ne 'appsettings.json' | Remove-Item -Force
  New-Item -ItemType Directory -Force (Join-Path $site 'logs') | Out-Null

  # 5. Templates and the runbook.
  Copy-Item deploy/iis/appsettings.Production.example.json $out
  Copy-Item backend/Reporting.Api/connections.example.json $out
  Copy-Item docs/DEPLOYMENT_IIS.md $out

  # 6. Guard: no secrets in the package.
  $forbidden = Get-ChildItem $out -Recurse -File | Where-Object {
    $_.Name -in @('connections.json', 'token.txt', 'test-accounts.txt', '.env') -or $_.Extension -in @('.pem', '.key', '.pfx') -or $_.Name -like 'appsettings.Production.json'
  }
  if ($forbidden) { throw "Package contains files that must stay on the server: $($forbidden.FullName -join ', ')" }
  $webConfig = Get-Content (Join-Path $site 'web.config') -Raw
  if ($webConfig -notmatch 'AspNetCoreModuleV2' -or $webConfig -notmatch 'Reporting\.Api\.dll') { throw 'web.config was not produced for Reporting.Api.' }

  # The newest numbered up-migration is the schema version the API requires (MetadataMigrator.Version).
  $schema = [int](Get-ChildItem (Join-Path $repo 'database/migrations') -Filter '*.sql' |
    Where-Object { $_.Name -notlike '*.down.sql' -and $_.Name -match '^(\d{3})_' } |
    ForEach-Object { [int]$Matches[1] } | Measure-Object -Maximum).Maximum
  @(
    "DRP IIS package $name"
    "Version:    $version"
    "Commit:     $commit$(if ($dirty) { ' (working tree had uncommitted changes)' })"
    "Built:      $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss zzz'))"
    "Runtime:    .NET 10 (framework-dependent). Install the ASP.NET Core 10 Hosting Bundle on the server."
    "Migrations: database/migrations 001-$('{0:D3}' -f $schema); the API starts only when DRP_Metadata is at schema version $schema."
  ) | Set-Content (Join-Path $out 'BUILD-INFO.txt') -Encoding utf8

  if (-not $NoZip) {
    $zip = "$out.zip"
    if (Test-Path $zip) { Remove-Item $zip -Force }
    Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
    Write-Host "Package: $zip" -ForegroundColor Green
  }
  Write-Host "Folder:  $out" -ForegroundColor Green
}
finally {
  Pop-Location
}
