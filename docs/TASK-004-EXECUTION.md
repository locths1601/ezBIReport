# TASK-004 execution report

Date: 2026-11-03 (Asia/Bangkok). Status: **Review** — implementation and local
acceptance checks pass; human acceptance and production approval are not implied.

## Scope, ownership and actual environment

Owner requested SQL Server metadata repository, tenant routing and migration.
No TASK-004 file existed, so docs/TASK-004.md defines the bounded ticket and AC
from BACKLOG/PRD before code changes. Public C#/TS/JSON Schema wire shapes were
kept unchanged. Query compiler, DE publishing endpoints, artifact persistence,
Excel ingestion and exports remain separate tickets.

Architect owned SQL schema/migrator/ADR; Backend owned SQL infrastructure adapters;
QA owned isolated SQL tests; Orchestrator owned Core ports, API composition,
verification/CI, final fixes and operations evidence. Sub-agents reached a host
usage limit after landing code; the Orchestrator completed execution, the collation
fix, review and regressions sequentially. No overlapping contract/migration edit
ownership was used. No remote or Git history is configured in this workspace;
changes remain local with no branch/commit/PR/deployment claimed.

SQL Server local probe returned 15.0.2000.5 and CREATE ANY DATABASE permission.
Only newly generated DRP_Task004_<random>_{Metadata,A,B,Empty} test DBs were created,
seeded and dropped. Existing customer/project DBs were not migrated or modified.
Tests guard both a strict name pattern and the exact run-owned name set, clean up
with no forced disconnect and never use the configured catalog as a DDL target.

## Changes and implemented behavior

- `backend/Reporting.Core/MetadataPorts.cs`: asynchronous catalog, SQL membership,
  internal dataset binding, secret provider and caller-owned DbConnection ports.
- `backend/Reporting.Infrastructure/SqlServer/`: bounded, parameterized SQL
  membership/catalog/source adapters, strict stored JSON validation, certificate/
  target safeguards, environment-reference provider and per-operation routing.
- `backend/Reporting.Infrastructure/Reporting.Infrastructure.csproj`: official
  SqlClient 7.1.0, security dependency override and embedded schema resources.
- `backend/Reporting.Api/Program.cs`, `MetadataAdapters.cs`: explicit SqlServer
  composition, JWT-only SQL identity, SQL context resolution, asynchronous catalog
  endpoints and startup schema validation. No migration at API startup. Demo
  remains opt-in and fails outside Development. No fallback between modes.
- `database/migrations/001_metadata.sql`, `001_metadata.down.sql`,
  `database/schema-fingerprint.sql`: additive metadata DDL, composite tenant keys,
  immutability triggers, read-only role and structural integrity fingerprint.
- `backend/Reporting.Migrations/`: explicit apply/rollback-empty runner, embedded
  fixed scripts, transaction-owned application lock, bounded commands, exact
  version/script/schema checksums, rollback guard and safe CLI errors.
- `backend/Reporting.SqlTests/`: real SQL migration/repository/routing/JWT HTTP
  integration harness with same logical dataset IDs across two tenant databases.
- Solution, `.gitattributes`, package scripts, `scripts/Verify.ps1`, Playwright
  config, `.github/workflows/verify.yml`, CI SQL bootstrap/cleanup scripts, README,
  AUTH/ARCHITECTURE/DECISIONS/BACKLOG/ticket docs and ADR-014/metadata operations.

The metadata schema stores tenants/apps/enrollment, issuer/subject memberships,
dataset read/query grants, datasets, dataset versions and datasource references.
No credential values or business rows are stored in metadata. DefinitionJson is
the public dataset DTO; source/schema/object/column mappings stay internal.

Catalog SQL joins all enabled tenant/app/enrollment/membership/source/grant rows
on every operation, selecting the latest Published version rather than a newer
Draft. A stale RequestContext or forged in-memory grant list cannot bypass the
current database policy. Identity bounds and exact data lengths prevent parameter
truncation/padded SQL string comparison from selecting another identity.

Tenant connection routing uses authorized dataset/version -> tenant-owned source
metadata -> allowed `env:DRP_SOURCE_*` reference -> server-held connection string.
Expected server/database must match; system/metadata/default DBs, attachment,
failover override, missing secret and mismatched target fail closed. Connections
are opened independently and disposed by callers; no cross-tenant connection state.
ReadOnly application intent is a hint: production credentials must separately
receive SELECT only on approved views. This ticket does not provision logins.

SQL mode returns safe 501 for query execution/artifact features not yet implemented;
query authorization/DSL validation still occur before the capability error. It
never runs Demo rows or silently returns an empty success for missing features.

## Migration and rollback evidence

The up migration creates only a separately provisioned metadata schema. The
explicit runner performs a Serializable transaction with XACT_ABORT and an
exclusive transaction-owned sp_getapplock. Unknown preexisting schema, checksum
drift, disabled triggers and unexpected runtime write grants fail verification.
Published definitions/source targets cannot be rewritten. Runtime role receives
SELECT plus schema VIEW DEFINITION for integrity checks, without data/DDL mutation.

Empty rollback verifies ledger/schema ownership and table emptiness under locks,
then removes only its metadata objects/role/schema. Populated rollback refuses.
The down resource repeats transaction/empty checks. No migration drops a database.
No migration is applied automatically by API startup.

## Actual commands and failures

- `sqlcmd -S localhost -E -d master -l 5 -b -Q "SET NOCOUNT ON; SELECT CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(32)) AS ProductVersion, HAS_PERMS_BY_NAME(NULL, NULL, 'CREATE ANY DATABASE') AS CanCreateTestDatabase;"`:
  exit 0; version 15.0.2000.5, permission 1. Read-only capability probe.
- Initial restore with SqlClient 7.1.0: failed NU1902/NU1903 for its transitive
  Pkcs 9.0.18 vulnerability. Explicit Pkcs 10.0.14 pin in Infrastructure/Migrations
  resolved this with audit and warnings-as-errors retained. Subsequent restore
  succeeded; no vulnerability warning was suppressed.
- Initial `dotnet build backend/Reporting.SqlTests/Reporting.SqlTests.csproj --no-restore --verbosity minimal -m:1 -nr:false`:
  failed NETSDK1004 because this new project's assets had not been restored.
- `dotnet restore backend/Reporting.SqlTests/Reporting.SqlTests.csproj --disable-parallel`:
  exit 0. The same build then passed with zero warnings/errors.
- SQL test in sandbox: failed provider error 5 before creating a DB. Approved
  rerun used integrated authentication on localhost, with explicit Development
  self-signed certificate exception; no production secret was configured.
- First actual migration/test run: SQL error 451 during schema fingerprint due
  to mixed system/application collations. Transaction rolled back; exact test
  databases were cleaned. Fixed the fingerprint result collation explicitly.
- A retry still ran the previous binary because an API process held default
  output DLLs; recorded the same failure, not a successful fix. Default-output
  builds separately reported MSB3021/MSB3027 file-lock errors.
- `dotnet build backend/Reporting.SqlTests/Reporting.SqlTests.csproj --no-restore --verbosity minimal -m:1 -nr:false -p:BaseOutputPath=E:/MyProject/Self-ServiceReporting/.local/task004-build/`:
  exit 0, zero warnings/errors; isolates builds from a running developer API.
- With `DRP_SQL_TEST_ADMIN_CONNECTION` set to the local integrated-auth test
  server, `dotnet .local/task004-build/Debug/net10.0/Reporting.SqlTests.dll`:
  **exit 0, 155 checks**, followed by confirmed exact run-owned DB cleanup.
- `dotnet format whitespace DynamicReporting.slnx --no-restore --verbosity minimal`:
  exit 0. `dotnet restore DynamicReporting.slnx --disable-parallel`: exit 0.
- CI PowerShell scripts and workflow YAML parse: exit 0. Docker/hosted GitHub
  execution is not available locally and is not claimed as passing.

Verification now builds into `.local/verify-build/` and executes that solution's
test DLLs. It does not stop or overwrite a running developer API. Playwright
prefers this verified binary when it starts its own demo API.

## Real SQL checks passed (158 assertions)

Clean apply/reapply, exact ledger, checksum/schema drift, transaction rollback on
late DDL failure, preexisting role preservation, empty rollback and unknown-schema
refusal. Initial installation also refuses unrelated application tables and
preserves their rows without creating a partial metadata schema. Populated
rollback preservation, tenant-composite FK constraints,
immutable published content/source, disabled trigger detection, unexpected runtime
write-grant detection, and least-privilege read/fingerprint capability.

Published-only catalog/current grants, same ID with distinct A/B definitions,
draft/private/retired IDs denied, missing grant/membership/app and padded identity
denied. Disabled tenant/app/enrollment/member/source/dataset/grant and revoked query
permission immediately affect old contexts. Public DTO has no physical binding.

20 parallel real A/B connections assert both DB_NAME() and distinct business
sentinels located only in tenant databases. Unsafe/missing/default/system/metadata
targets, attachment, user instance, failover override, missing environment secret,
cross-tenant credential substitution and unavailable metadata all fail closed.
Cancellation propagates; errors/ToString omit credentials and sensitive targets.

Actual signed JWT + SQL HTTP verifies context isolation, catalog privacy,
anonymous/malformed/demo-token rejection, SQL membership over deliberately
configured fallback identity, cross-tenant IDs, context overrides, grant revocation
with the same token, explicit 501 gates and captured logs free of tokens/secrets.

## Final regression / acceptance

- `pwsh -NoProfile -File scripts/Verify.ps1`: **exit 0**. Solution build 0 warnings/
  errors; 8 Python schema tests, 30 C# contract checks, 97 smoke checks, 210 signed
  authentication checks, all five TS typecheck/build workspaces and 12 frontend
  tests pass. This invocation had no SQL admin environment and explicitly printed
  NOT RUN for SQL; SQL results come from the separate actual run below.
- Added a final safety guard against initial migration into a database with
  unrelated application objects, with three regression assertions. Then
  `dotnet build backend/Reporting.SqlTests/Reporting.SqlTests.csproj --no-restore --verbosity quiet -m:1 -nr:false -p:BaseOutputPath=E:/MyProject/Self-ServiceReporting/.local/verify-build/`:
  **exit 0**, zero warnings/errors.
- With the same local integrated-auth test environment,
  `dotnet .local/verify-build/Debug/net10.0/Reporting.SqlTests.dll`: **exit 0**, final
  **158 assertions** pass; exact run-owned test databases cleaned up. The previous
  155 result preceded only this extra migration guard and tests.
- `npm run test:e2e`: **exit 0**, 3 Chrome scenarios, including 133 HTTP schema/
  status/behavior checks. This browser regression reused the running Development
  demo shells/API on the standard ports. SQL-mode HTTP tests above run the fresh
  compiled API on an isolated ephemeral port, with real SQL membership/catalog.
- `dotnet list DynamicReporting.slnx package --vulnerable --include-transitive --no-restore`:
  initial sandbox run failed DNS; approved rerun **exit 0**, no known vulnerable
  packages reported for any of the nine solution projects with current sources.
- Final read-only SQL probe counted **0 remaining DRP_Task004_* databases** after
  test cleanup. No orphan test DB was removed by pattern matching.

Local AC in TASK-004.md are checked against these results. Status remains Review;
human sign-off, hosted GitHub SQL-container job and production operation remain
unverified. Counts are assertions/test cases as labeled, not one summed coverage
metric. No P0/P1 finding remains from the completed self-review/tests. Independent
agent implementation review was interrupted by host usage limits; a final human
security/migration review is still required before merge or production use.

## Known limitations and next task

SQL mode is catalog/routing foundation only. No SQL query compiler, DE publish API,
artifact dependency/history persistence, Excel import, renderer or export exists.
Those capabilities are not replaced with demo adapters. Source references use
server environment injection; external vault integration is a future adapter.

Local SQL tests used an administrative test principal for provisioning, and
EXECUTE AS verified metadata read-role permissions. Live least-privilege logins,
production TLS certificates, live OIDC discovery/rotation, HA/failover, remote
network policies and backup/restore disaster recovery remain deployment gates.
Server alias canonicalization requires operator review; different aliases can
represent one physical server. Expected target checks do not authenticate a
malicious DBA, and database owners/sysadmins can bypass database-level controls.

No hosted CI run, production deployment or migration of an existing customer DB
was performed. ADR-014 technical review/human acceptance remain outstanding.
Next recommended ticket: TASK-005 DE dataset draft/validate/publish and approved
view discovery on top of this repository, preserving published immutability.
