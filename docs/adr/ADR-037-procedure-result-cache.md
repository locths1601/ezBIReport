# ADR-037 — Procedure result cache for designing (`reporting_cache`)

- Status: **Accepted by the owner, 2026-12-04** ("thực hiện ADR-037", with the recommended answer to every open question). Implemented in [TASK-037](../TASK-037.md) (Ready for review). Not yet done: the data source screen does not yet show whether the cache is available (D6, last bullet); the speed target is not yet measured on `BIReport_EmployeeMasterDataset`.
- Owner's request (2026-12-04): designing on a large stored-procedure dataset "render lâu, thao tác giật lag". The owner chose to fix the client first (done: memoized visuals and windowed tables), then asked for this cache, chose **one table per result** rather than one shared table, and chose a **new schema** rather than `reporting_import`.
- Related: [ADR-016](ADR-016-excel-import-writer-credential.md) (writer credential, `reporting_import`), [ADR-023](ADR-023-source-object-types.md) (procedures, rollback, amendment 2 batching), [ADR-024](ADR-024-runtime-procedure-parameters.md) (runtime parameters).

## Context

Measured on 2026-12-03/04 on the owner's SQL Server, dataset `BIReport_EmployeeMasterDataset` (stored procedure, about 50 columns):

- Every `POST /v1/query` took **7.5–8.5 s** and returned 0–28 KB. The time is the procedure run (`INSERT … EXEC` into `#drp_source`), not the transfer or the browser.
- ADR-023 amendment 2 shares one run between queries that arrive together, but **nothing is kept after the batch**. While designing, every field change, sort or filter runs the procedure again, so each change costs 7–8 s.
- The 500-row preview limit does not help: the procedure always runs in full.

## Decision

### D1. One cache table per result, in a dedicated schema

- A **result** is the output of one procedure dataset version for one set of effective parameter values. Its key is the ADR-023 batching key plus the effective parameter values: tenant, app, data source, dataset version, published schema hash, and every parameter value after defaults (ADR-024). Two viewers with different values get different results.
- Each result is stored in its own table `reporting_cache.t_<guid>` in the **tenant source database**, with real typed columns (the dataset's columns, same types as `#drp_source`). *(Implemented as a heap without a `row_id` key: a procedure may itself return a column of that name, every query scans the whole copy anyway, and a heap with `TABLOCK` loads fastest.)* One shared table was rejected: procedures return different columns, so it would need key/value or JSON rows, lose SQL aggregation and indexes, need a new query compiler, and concentrate inserts and deletes from many users on one table (lock and deadlock risk).
- `reporting_cache` is separate from `reporting_import`. Excel snapshots are permanent lineage; cache tables are disposable and may be dropped at any time.

### D2. Building a result keeps ADR-023's guarantees

1. The procedure still runs on the **read-only query connection**, exactly as today: captured into `#drp_source` with the 100,000-row limit and the query timeout, inside a transaction that is **rolled back**. Any data the procedure changes is still undone.
2. Before the rollback, the rows of `#drp_source` are streamed with `SqlBulkCopy` over a second connection that uses the source's **writer credential** into a new `reporting_cache.t_<guid>`. The writer never executes the procedure; the reader never writes outside `#drp_source`.
3. The table is registered in metadata as `ready` only after the copy completes. A failed or cancelled build drops the table (compensation as in ADR-016) and the query is answered from the live run, as today.
4. Queries that arrive while a result is being built wait for it (the batcher groups those arriving together; later ones in the same API process wait for the build in progress) instead of starting a second build. Across API instances, the unique registry index refuses a second build of the same key, and that query runs live.
5. Every cache failure (no writer, no schema, no permission, copy failed, table dropped meanwhile) means "no cache": the query is answered live, never failed. A source whose cache is unusable is not retried for 5 minutes.

### D3. Answering queries from the cache

- A query on a procedure dataset whose key has a `ready`, unexpired result is compiled against `reporting_cache.t_<guid>` with the same `SqlQueryCompiler` used for tables and views, on the read-only connection. Filters, grouping, sorting, the row limit and the 4 MB result limit are unchanged.
- **Scope of this ADR: design-time queries only** (`POST /v1/query`, used by Studio's preview). Published artifacts (`/v1/artifacts/{id}/query`), the viewer and exports keep running the procedure live, so what viewers see is never older than before. Extending the cache to viewers is a separate decision (see open questions).
- The cache is **opt-in per request**: a `/v1/query` call uses it only when it sends `sourceCache: "use"` (answer from a ready result, or build one) or `sourceCache: "refresh"` (build a new result and replace the old one). Without the field the query runs live exactly as before, so host applications and the partner API that call `/v1/query` directly never get older data than they asked for. Studio's design preview sends `"use"`. *(Refined at acceptance: the proposal had a `refreshSource` boolean with the cache on by default.)*
- The query result gains an optional `dataAsOf` (UTC time the procedure ran) when it was answered from, or built into, the cache. Studio shows "Data as of 10:32 · Refresh data". **Refresh data** sends the queries of the next 2 seconds (the ones it triggers, which leave together) with `sourceCache: "refresh"`; the server batches them into one build. `"refresh"` never reuses a ready result.

### D4. Lifetime and limits

- A result expires **10 minutes after it was built** (fixed, not sliding), so design data is never more than 10 minutes old.
- At most **100,000 rows** per result (the existing capture limit) and at most **20 ready results per data source**; building a 21st drops the oldest first.
- A background job in the API, every minute, drops expired tables and their metadata rows. At start-up it also drops `reporting_cache.t_*` tables that have no metadata row and are older than one hour (left by a crash). It drops only names matching `t_` + 32 hex digits.

### D5. Metadata (DRP_Metadata)

- Migration `019_procedure_cache` (with `.down.sql`) adds one shared registry table `drp.ProcedureResultCache`: `CacheId` (the table name is `t_` + its 32 hex digits), `TenantId`, `AppId`, `SourceAlias`, `DatasetId`, `DatasetVersion`, `KeyHash` (SHA-256 of the key in D1), `Status` (`building`, `ready`, `dropping`), `RowCount`, `CreatedUtc`, `BuiltUtc`, `ExpiresUtc`; no foreign keys, so it never blocks removing a dataset, source or workspace; unique on (`TenantId`, `DataSourceId`, `KeyHash`) for `building`/`ready` rows. Granted to `drp_runtime` as the other tables are.
- Lookups always filter on the tenant and app resolved from the validated token, never on a client value.

### D6. Tenant database setup (per source database, by the DBA)

- A script `database/tenant/reporting_cache.sql` (and `reporting_cache.down.sql`) creates the schema and grants:
  - a login-less user `drp_cache_owner` and `CREATE SCHEMA reporting_cache AUTHORIZATION drp_cache_owner` (not `dbo`: no object in the schema can reach `dbo` tables through an ownership chain);
  - writer principal: `CREATE TABLE` in the database, `ALTER`, `INSERT`, `SELECT`, `REFERENCES` and `VIEW DEFINITION` on `SCHEMA::reporting_cache`; the script refuses `dbo` or a db_owner member as the writer;
  - reader role (the one Excel import already uses, `ExcelImport__ReaderRole`, default `drp_query_reader`): `SELECT` on `SCHEMA::reporting_cache`.
- No tenant-database script exists in the repository today (the `reporting_import` setup is described in `DEVELOPMENT_SETUP.md`); `database/tenant/` is new.
- The down script drops every table in the schema, then the schema and `drp_cache_owner`. Nothing outside `reporting_cache` is touched (the writer's CREATE TABLE is kept unless `@KeepCreateTable = 0`, since Excel import needs it).
- `reporting_cache` joins the reserved schemas: its tables are never listed or accepted as source objects, so a copy can only be read through its procedure dataset's grants.
- The cache uses the source's existing **writer credential** (`ImportSecretReference`, `env:DRP_IMPORT_*`, ADR-016), widened from `reporting_import` to `reporting_cache`.
- A source **without** a writer credential or **without** the schema keeps today's behaviour (live run every time). The data source screen says whether the cache is available, and why not.

### D7. Contracts (additive)

- `query-result.v1`: optional `dataAsOf` (date-time).
- `query.v1`: optional `sourceCache` (`"use"` or `"refresh"`). Ignored for datasets that are not procedures, for sources without a cache, and outside `POST /v1/query`. Saved reports and dashboards cannot store it (refused like `parameters`).
- Mirrors per `drp-contract-change`: JSON Schema, OpenAPI, C# `Models.cs`, TypeScript contracts and client, examples, contract tests, `docs/CONTRACTS.md`.

## Consequences

- **Speed:** after the first run (7–8 s, as today), each design change on the same dataset and parameters is a query on an indexed local table, expected 0.1–0.3 s. To be measured on `BIReport_EmployeeMasterDataset` before the ADR is marked done.
- **Freshness:** Studio previews may show data up to 10 minutes old, always labelled with "Data as of" and refreshable. Viewers and exports are unchanged.
- **Customer database:** the API now writes to the tenant database outside `reporting_import`. Space is bounded by D4 (20 × 100,000 rows per source). The DBA must run D6 and provide a writer login; until then nothing changes for that source.
- **Security:** the writer credential gains a second schema; it still cannot execute procedures or read outside its schemas. Cache tables contain the same rows the procedure already returns to authorized designers; they are read only through dataset authorization and the tenant/app from the token. Table names are generated, never client input. Production use needs the same human security review as ADR-016.
- **Operations:** a crash can leave tables behind; the start-up sweep removes them. Dropping the schema with the down script is always safe because the cache can be rebuilt.
- **Not in scope:** scheduled refresh, caching for viewers and exports, caching views or tables (they are already fast), and incremental refresh.

## Open questions — answered 2026-12-04 (recommended answer taken for each)

1. **Lifetime:** 10 minutes fixed (recommended) / 30 minutes / until "Refresh data" only.
2. **Who benefits:** Studio design only (recommended for the first step) / also published viewers and exports (faster for everyone, but viewers could see data up to the lifetime old).
3. **Credential:** reuse the Excel import writer (recommended: no new secret type) / a separate `env:DRP_CACHE_*` writer limited to `reporting_cache`.
4. **Limits:** 20 results × 100,000 rows per source (recommended) / other numbers.
5. **First source:** `ezhr-prd` (`ezHRPRD_New`) has no writer credential today ("Excel import: Not configured"). Testing needs the DBA to run D6 there and an `env:DRP_IMPORT_*` writer login; otherwise the cache is built and tested only on the local test instance `.\SQLEXPRESS02`.

**Answers:** 1 — 10 minutes, fixed. 2 — Studio design only. 3 — reuse the Excel import writer (`ImportSecretReference`). 4 — 20 results × 100,000 rows per source. 5 — build and test on `.\SQLEXPRESS02`; `ezhr-prd` keeps live runs until the DBA runs D6 and a writer login is configured.
