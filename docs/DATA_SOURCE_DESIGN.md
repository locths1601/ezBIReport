# DATA SOURCE DESIGN — Microsoft SQL Server & Excel Ingestion

**Product:** Dynamic Reporting Platform (DRP)
**Primary Data Sources:** Microsoft SQL Server approved views & Microsoft Excel (`.xlsx` only) snapshots
**Target Personas:** Data Engineer (Curation & Ingestion), Platform Operator (Infrastructure)
**Last synchronized:** 2026-11-15 against the code and migrations 001–006. Exact schema: [METADATA.md](METADATA.md).

---

## 1. Architectural Overview & Security Invariants

In DRP, data sources are managed only on the server side, under tenant boundary controls.

### Mandatory Security Invariants:
1. **Zero Credential Exposure:** database credentials, secrets and connection strings are never sent to or returned by the API.
2. **Tenant Scoping:** every data source has an alias scoped to one `TenantId` in `drp.TenantDataSources` (primary key `TenantId, Alias`).
3. **No Cross-Tenant Resolving:** tenant A can never resolve tenant B's alias, even if the alias name is the same.
4. **Constrained Query Execution:** queries run on a read-intent connection with a command timeout (configurable 1–30 s, default 10 s), at most 500 result rows per query (plus `hasMore`) and a per-tenant concurrency limit (default 4).
5. **Excel Isolation:** workbooks are parsed in memory within fixed limits; formulas, VBA macros, external relationships and embedded objects are rejected.

---

## 2. Microsoft SQL Server Integration

### 2.1 Connection Model & Secrets Management
- The central metadata DB registers data sources in `drp.TenantDataSources` (migration 001, plus `ImportSecretReference` from migration 004):
  ```sql
  CREATE TABLE drp.TenantDataSources (
      TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
      Alias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
      SecretReference nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
      ServerName nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
      DatabaseName nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
      IsEnabled bit NOT NULL,
      -- ... constraints; see database/migrations/001_metadata.sql
  );
  -- 004: ImportSecretReference (nullable) for the separate Excel writer credential
  ```
- **Runtime resolution:** `SqlTenantConnectionFactory` (`ITenantConnectionFactory`) resolves `SecretReference` into a connection string. Only `env:DRP_SOURCE_*` (reader) and `env:DRP_IMPORT_*` (Excel writer) references are supported today. They resolve from the process environment, then from the server-local `connections.json` ([ADR-022](adr/ADR-022-connections-file.md)). Key Vault or other secret-manager adapters are not implemented.
- **Connection checks:** the opened connection must match the registered `ServerName`, uses `ApplicationIntent=ReadOnly`, and checks `DB_NAME()` against `DatabaseName`. `ConnectionSafety` rejects system databases, `AttachDBFilename`, user instances and failover partners. It also rejects unencrypted or trust-server-certificate connections unless the Development-only insecure flag is set.
- **Type mapping** (from live view inspection):
  - `tinyint`, `smallint`, `int`, `bigint` → `integer`
  - `decimal`, `numeric`, `money`, `smallmoney` → `decimal`
  - `char`, `varchar`, `nchar`, `nvarchar` → `string`
  - `date` → `date`

  Columns of other types cannot be used as fields.

### 2.2 Approved View Discovery Flow (implemented, TASK-005)
1. **Provisioning (updated by [ADR-021](adr/ADR-021-data-source-catalog-ui.md), 2026-11-19):** the platform operator adds the connection to `connections.json` on the API server (one entry with name, tenant and connection strings; [ADR-022](adr/ADR-022-connections-file.md)), or places `DRP_SOURCE_*` / `DRP_IMPORT_*` variables and assigns them in `SourceSecrets:Assignments`. A Data Engineer with `CanManageSources` then registers the alias, tests the connection, enables or disables it and approves source objects on the **Data sources** screen: views, tables or stored procedures ([ADR-023](adr/ADR-023-source-object-types.md)). Only non-system objects that the reader login can already `SELECT` or `EXECUTE` are listed (names, column counts and parameter names). Stored procedures get fixed parameter values at approval. The operator still grants author permissions in `drp.DatasetAuthorPermissions`.
2. **List approved views:** `GET /v1/admin/views`.
3. **Inspect columns:** `GET /v1/admin/views/{id}` inspects the live view (`sys.views`, `sys.sql_modules`, `sys.columns`; it must be schema-bound, at most 200 columns).
4. **Preview:** after publishing, previews go through the normal Query DSL (`POST /v1/query`), bounded as in §1.

---

## 3. Microsoft Excel Ingestion Pipeline (implemented, TASK-007)

Uploaded files are never queried directly at report runtime. DRP uses a staging pipeline:

```
[Data Engineer uploads .xlsx]   (POST /v1/admin/excel-imports/preview)
         │
         ▼
[Package & content checks] ──> reject formulas / macros / external links / oversize
         │
         ▼
[Preview & sheet selection] ──> sheets, header row, detected types, sample rows, file SHA-256
         │
         ▼
[Confirm import] ──> POST /v1/admin/excel-imports/import (bound to the preview SHA-256)
         │
         ▼
[Tenant materialization] ──> reporting_import.t_<guid> + schema-bound view v_<guid>
         │
         ▼
[Lineage] ──> drp.ExcelImportSnapshots (immutable) + registered approved view
         │
         ▼
[Dataset draft → validate → publish]  (same flow as SQL views)
```

### 3.1 Security & Parsing Constraints
- **Format:** `.xlsx` only. Legacy `.xls` and macro-enabled `.xlsm` are rejected.
- **Limits** (configuration keys under `ExcelImport:`; startup rejects values outside the allowed range):
  - File size: default 5 MB, maximum 50 MB.
  - Rows: default 5,000, maximum 100,000.
  - Columns: default 50, maximum 50.
  - Rows × columns must not exceed 250,000.
  - Expanded package size, cell length and total character limits also apply.
- **Concurrency:** one import per tenant and four imports in total at a time.
- **Formula evaluation:** formulas are **not evaluated**. Values must be static.

### 3.2 Tenant Staging
- Data is written to the tenant's own database, into the pre-provisioned `reporting_import` schema:
  - Table `[reporting_import].[t_<snapshotGuid>]`.
  - Schema-bound view `[reporting_import].[v_<snapshotGuid>]`, with `SELECT` granted to the reader role (`ExcelImport:ReaderRole`, default `drp_query_reader`).
- The writer uses the separate `ImportSecretReference` credential, which must differ from the reader secret but target the same server and database (ADR-016).
- Metadata is recorded in `drp.ExcelImportSnapshots`:
  - `SnapshotId` and `SnapshotVersion`
  - `FileSha256`: hash of the original file
  - `SchemaHash`: hash of the normalized columns
  - `[RowCount]`, `SheetName`, `HeaderRow`, `ImportedBy`
  - `FieldsJson`: detected column metadata
- `drp.TR_ExcelImportSnapshots_Immutable` forbids updates and deletions of snapshot lineage.
- **Known gaps:** there is no retention/purge policy for snapshots yet (DECISIONS open question 1). A crash between committing the tenant table and registering it in metadata can leave orphaned tenant objects.
