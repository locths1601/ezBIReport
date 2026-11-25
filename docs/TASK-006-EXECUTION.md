# TASK-006 — Query service execution evidence

## Findings

The existing v1 query endpoint previously used the in-memory reporting store.
SQL mode therefore had no SQL compiler/executor. The implementation uses the
published dataset definition and server-side source metadata; it never compiles
browser-provided SQL or tenant/source/connection values.

An earlier SQL attempt showed that the runtime principal saw fewer permission
fingerprint rows than the database owner (290 vs 299). Migration 003 now grants
database-level `VIEW DEFINITION` on the dedicated metadata database without
granting author writes. The final integration run confirms that runtime and
owner both see all 300 fingerprint rows and calculate the same hash. It also
found and fixed: the API startup validator still required migration v2; a
`SequentialAccess` reader reused a string column after streaming it; API DI did
not pass through the already validated development transport setting; and
several SQL fixture assumptions were stale after adding tenant-B and query
coverage.

## Implementation

- Added typed DSL checks for dimensions, aggregations, filters, null handling
  and sort outputs.
- Added SQL compilation from approved server metadata, with quoted identifiers
  and typed parameters.
- Added a tenant-scoped SQL executor that reauthorizes grants, checks immutable
  publish/schema evidence, honors cancellation and bounds timeout, concurrency,
  rows, cell size and total result size. String cells are read incrementally
  under `SequentialAccess` so oversized data is rejected before materializing
  an unbounded value.
- Wired SQL mode to the executor; Development Demo mode remains unchanged.
- Added isolated SQL query checks to the SQL suite and wired them after authoring
  fixtures are created.
- Added compiler regressions to the backend smoke suite.
- Updated API startup schema validation to require and verify migration v3;
  SQL-mode HTTP wiring passes only the validated development transport setting.
- Added additive/reversible migration 003 and updated migration operations,
  architecture, backlog and task documentation.
- Public wire contracts are unchanged.

## Files changed

- `backend/Reporting.Core/MetadataPorts.cs`
- `backend/Reporting.Core/Validation.cs`
- `backend/Reporting.Infrastructure/SqlServer/SqlDatasetSchemaInspector.cs`
- `backend/Reporting.Infrastructure/SqlServer/SqlQueryCompiler.cs`
- `backend/Reporting.Infrastructure/SqlServer/SqlQueryExecutor.cs`
- `backend/Reporting.Infrastructure/SqlServer/SqlMetadataRepository.cs`
- `backend/Reporting.Infrastructure/SqlServer/SqlDatasetAuthoringService.cs`
- `backend/Reporting.Infrastructure/DemoStore.cs`
- `backend/Reporting.Api/Program.cs`
- `backend/Reporting.Infrastructure/Reporting.Infrastructure.csproj`
- `backend/Reporting.Infrastructure/SqlServer/SqlMetadataRepository.cs`
- `backend/Reporting.SmokeTests/Program.cs`
- `backend/Reporting.SqlTests/AuthoringChecks.cs`
- `backend/Reporting.SqlTests/HttpChecks.cs`
- `backend/Reporting.SqlTests/MigrationChecks.cs`
- `backend/Reporting.SqlTests/QueryChecks.cs`
- `backend/Reporting.SqlTests/SqlSuite.cs`
- `backend/Reporting.Migrations/MetadataMigrator.cs`
- `backend/Reporting.Migrations/Reporting.Migrations.csproj`
- `database/migrations/003_runtime_fingerprint_visibility.sql`
- `database/migrations/003_runtime_fingerprint_visibility.down.sql`
- `docs/METADATA.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`,
  `docs/BACKLOG.md`, `docs/UX-IMPLEMENTATION.md`, `README.md`,
  `docs/TASK-006.md`, `docs/TASK-006-EXECUTION.md`, and ADR-015.

## Verification

The SQL suite used a process-scoped Windows Integrated Authentication connection
to the local SQL Server; its harness created and cleaned only its unique
run-owned test databases:

```powershell
$env:DRP_SQL_TEST_ADMIN_CONNECTION='Server=localhost;Initial Catalog=master;Integrated Security=True;Encrypt=False;TrustServerCertificate=True;Connect Timeout=5'
dotnet backend\Reporting.SqlTests\.local\task006-final-build\Debug\net10.0\Reporting.SqlTests.dll
```

| Command | Result |
|---|---|
| `dotnet build DynamicReporting.slnx --no-restore -p:BaseOutputPath=.local\task006-final-build\` | PASS — 0 warnings, 0 errors |
| `dotnet backend\Reporting.SmokeTests\.local\task006-final-build\Debug\net10.0\Reporting.SmokeTests.dll` | PASS — 105 checks, including four direct SQL compiler checks |
| `dotnet backend\Reporting.AuthTests\.local\task006-final-build\Debug\net10.0\Reporting.AuthTests.dll` | PASS — 210 checks |
| `dotnet tests\contracts\Reporting.ContractTests\.local\task006-final-build\Debug\net10.0\Reporting.ContractTests.dll` | PASS — 43 C# contract checks |
| `npm test` | PASS — 26 tests in 4 files |
| `python -m pip install -r requirements-dev.txt` | PASS — installed the repository-pinned Python test dependencies after the first contract-test attempt reported missing `jsonschema` |
| `npm run test:contracts` | PASS — 12 JSON Schema/OpenAPI tests |
| `npm run typecheck` | PASS |
| `npm run build` | PASS — contracts, client, SDK, Studio and host demo |
| SQL test runner above | PASS — migration, routing, authoring, query and HTTP integration; 238 checks; exact run-owned test databases cleaned |

SQL query coverage passed for grouped/typed aggregates, date and integer
filters, SQL-injection-shaped parameter values, `IN`, tenant A/B routing,
revoked grants, legacy datasets without evidence, view-definition drift and
cancellation. SQL HTTP checks also passed for tenant-specific results,
authorization revocation, safe structured errors and parallel A/B requests.

## UI, security and limitations

- No UI component changed. Demo-mode HTTP query behavior passed the backend
  smoke suite; no SQL-mode browser journey was possible or claimed.
- SQL compiler regressions verify filter values remain parameters, identifiers
  are quoted, `limit + 1` is used and integer sums return decimal metadata.
- SQL tenant isolation and complete runtime permission-fingerprint behavior
  passed in isolated, newly created test databases. No customer database was
  contacted or migrated.
- Migration 003 exposes metadata definitions to the runtime principal in the
  dedicated DRP metadata database. It gives no table-data access or writes, but
  the broader metadata visibility is security-sensitive and awaits human review.
- No production migration/deployment, hosted CI, or Git commit/PR is implied.

## Next

Configure `DRP_SQL_TEST_ADMIN_CONNECTION` for a dedicated SQL test server and
run the isolated SQL suite; resolve any integration failures before marking this
ticket Review/Verified. Then proceed with dependency-ready TASK-007 or TASK-008.
