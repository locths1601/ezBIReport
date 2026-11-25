# This checks source availability only. It does not build or validate the product.
[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$requiredFiles = @(
    'package.json',
    'backend/Reporting.Api/Reporting.Api.csproj',
    'backend/Reporting.Api/Program.cs',
    'backend/Reporting.Contracts/Models.cs',
    'packages/contracts/src/index.ts',
    'contracts/dataset.v1.schema.json',
    'contracts/query.v1.schema.json',
    'contracts/artifact.v1.schema.json',
    'contracts/openapi.v1.yaml',
    'tests/contracts/test_contracts.py',
    'tests/contracts/Reporting.ContractTests/Reporting.ContractTests.csproj'
)
$requiredDirectories = @(
    'apps/studio', 'apps/host-demo', 'packages/client', 'packages/react-sdk',
    'backend/Reporting.Core', 'backend/Reporting.Infrastructure',
    'backend/Reporting.SmokeTests'
)
$missing = @(
    foreach ($relativePath in $requiredFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $repoRoot $relativePath) -PathType Leaf)) {
            "file: $relativePath"
        }
    }
    foreach ($relativePath in $requiredDirectories) {
        if (-not (Test-Path -LiteralPath (Join-Path $repoRoot $relativePath) -PathType Container)) {
            "directory: $relativePath"
        }
    }
)

if ($missing.Count -gt 0) {
    Write-Output 'BLOCKED: documented technical starter is incomplete or absent.'
    $missing | ForEach-Object { Write-Output "Missing $_" }
    Write-Output 'Check the source checkout against the initial greenfield baseline (ADR-013).'
    Write-Output 'If the original layout differs, review and update this inventory against the source.'
    exit 1
}

Write-Output 'Source inventory available. Build, contract, security and demo checks still required.'
exit 0
