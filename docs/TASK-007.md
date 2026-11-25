# TASK-007 — Import Excel snapshot

- Status: In Review — implementation and parser/frontend checks are present;
  isolated SQL execution and human security/PO acceptance are still required.
- Priority: P0; Depends on: TASK-004, TASK-003.
- Story: US-DSET-02.
- Decision: an operator-managed writer secret is separate from the query/read
  secret; see [ADR-016](adr/ADR-016-excel-import-writer-credential.md).

## Implementation

1. Data Engineers choose an already approved tenant source, upload an `.xlsx`,
   inspect workbook sheets, choose a header row, preview at most ten sample rows,
   and review or change each field type before confirming.
2. The API validates the ZIP/OOXML package, requires actual XLSX workbook content,
   rejects macros, external relationships and formulas, and enforces configurable
   upload, expanded-package, row, column, cell and text limits. Formula cells are
   never evaluated. Preview and confirmation use the server-computed SHA-256;
   confirmation rejects a changed file.
3. Confirmation requires a distinct `DRP_IMPORT_*` secret reference, verifies its
   server/database against trusted source metadata, and creates a typed table and
   schema-bound view under the pre-provisioned `reporting_import` schema. DDL and
   bulk copy run in one tenant-database transaction. The query reader receives
   `SELECT` and `VIEW DEFINITION` for that imported view only.
4. The central metadata database stores only snapshot lineage and reviewed
   schema metadata, not imported business rows or the original workbook. If
   lineage registration fails, the service compensates by dropping the new
   table/view; cleanup failure is returned explicitly for operator intervention.
5. The resulting immutable approved view enters the existing DatasetManager
   draft/validate/publish workflow. No dataset grant is created by import or
   publication.

## Limits and operations

Default configurable limits are 5 MiB upload, 32 MiB expanded XLSX package,
5,000 nonempty rows, 50 columns, 4,000 characters per cell, and 16 MiB total
cell text. The service caps configured rows × columns at 250,000 cells. These are
conservative implementation defaults, **not PO-approved pilot quotas**.

Migration 004 is additive to the central metadata database. It adds
`ImportSecretReference` and immutable `ExcelImportSnapshots` lineage; it does not
migrate customer databases. Before enabling imports, an operator must provision
`reporting_import` and `drp_query_reader` in each tenant database, grant the
dedicated writer only `CREATE TABLE`, `CREATE VIEW`, and `ALTER` on that schema,
plus `INSERT` and `REFERENCES` scoped to it, add the read-only source login to
`drp_query_reader`, and configure a distinct `env:DRP_IMPORT_*` reference in
trusted metadata. Never use a browser-supplied
connection string. The API does not expose a source-credential management route.

Migration review found that v4's filtered unique index predicate was omitted
from the structural fingerprint, so predicate drift could escape detection.
TASK-008 migration 005 preserves the v1-v4 fingerprint behavior for existing
ledgers and introduces a new fingerprint that includes filtered-index
predicates. The static finding has a SQL regression test, but SQL execution
still requires the isolated test connection described below.

Uploaded files are processed in memory/request buffering and are not retained.
Tenant snapshots are immutable and no retention/purge workflow is implemented;
the PO must approve retention and pilot quotas before production use.

## Verification

- [x] XLSX parser smoke checks cover typed preview, type overrides, formula
  rejection across standard and nonstandard worksheet targets, external
  relationships, macros, invalid sheet selection, and row/column/upload limits.
- [x] Frontend tests cover multipart upload, sheet/schema review, field type
  editing and selecting the resulting snapshot for draft authoring.
- [x] Contract tests cover OpenAPI references and JSON Schema validity.
- [x] SQL integration tests are implemented for tenant routing, metadata lineage,
  typed rows, reader grants, immutability and cleanup after metadata failure.
- [ ] Execute the isolated SQL integration suite with
  `DRP_SQL_TEST_ADMIN_CONNECTION`; no customer database is an acceptable test
  target.
- [ ] Human security review of migration 004/writer permissions and PO approval
  of quotas, retention, and user acceptance.

The ticket is not Done until the SQL integration suite and required human reviews
pass.
