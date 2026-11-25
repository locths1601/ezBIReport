---
name: drp-metadata-migration
description: Add or change a DRP SQL Server metadata migration (database/migrations, drp.* schema, drp_runtime grants). Use when a feature needs a new table, column, index, trigger or permission in DRP_Metadata.
---

# DRP metadata migration

Migrations are explicit, transactional, embedded in the build and checksum-ledgered in `drp.SchemaMigrations`. Applied scripts are immutable: a change to an existing `NNN_*.sql` breaks every installed database's checksum. Changes always go into a new number.

## Wiring a new migration NNN

1. `database/migrations/NNN_<snake_name>.sql` and `NNN_<snake_name>.down.sql`. The down script fully reverses the up script. The runner wraps each script in one transaction under an app lock, so write plain DDL without your own transaction handling.
2. Grants: runtime code connects as `drp_runtime` (authoring/import also `drp_dataset_author`). Grant the least privilege the new code needs; append-only audit tables get a trigger that refuses UPDATE/DELETE (see 011's `drp.AuthAudit`, error 51040).
3. Embed both files in `backend/Reporting.Migrations/Reporting.Migrations.csproj` (`LogicalName="DRP.Metadata.NNN.sql"` / `.down.sql`) and the up file in `backend/Reporting.Infrastructure/Reporting.Infrastructure.csproj`.
4. Bump the version constant in both places: `MetadataMigrator.Version` and `SqlMetadataRepository.SchemaVersion`. The API refuses to start unless the database is exactly at that version.
5. If the change alters structure the fingerprint inspects (`database/schema-fingerprint.v2.sql`), confirm the fingerprint still covers it.
6. SQL checks in `backend/Reporting.SqlTests/MigrationChecks.cs` (apply, ledger row, grants, triggers, rollback to NNN-1) plus feature checks in the matching `*Checks.cs`.
7. Document the tables and rollback in `docs/METADATA.md`; bump the "001–NNN" range in `docs/DEVELOPMENT_SETUP.md` and `README.md`.

## Running

- `npm run test:sql` needs `DRP_SQL_TEST_ADMIN_CONNECTION` (a disposable server); it creates and drops its own `DRP_Task004_*` databases. Without it, report SQL as NOT RUN.
- The owner's dev server setup is in auto-memory (`sql-dev-environment`). Apply there only when the owner asks: `dotnet run --project backend/Reporting.Migrations -- apply` with `DRP_METADATA_CONNECTION_STRING`.
- Customer tenant databases are never migrated by DRP.

Done when steps 1–7 are all in the diff and the SQL suite result is stated truthfully.
