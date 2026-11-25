# GAP ANALYSIS — Apache Superset vs. Dynamic Reporting Platform (DRP)

**Baseline Upstream:** Apache Superset (`5ab4dfc817a3b5474ec9f885adf2648145ed6534`)
**Target Product:** Dynamic Reporting Platform (DRP)
**Standard Status Taxonomy:**
- `REUSE`: Existing code or component used as-is.
- `CONFIGURE`: Native capability enabled or adjusted through configuration/settings.
- `EXTEND`: Upstream code or plugin adapted, subclassed, or wrapped.
- `BUILD`: Completely custom component or service required.
- `UNSUPPORTED`: Explicitly out-of-scope or incompatible with design principles.

> **Scope note (synchronized 2026-11-15):** this is a comparison with Superset, not a scope decision. [PROJECT.md](PROJECT.md) §3–4 and [PRD.md](PRD.md) decide what is in the MVP. "Implemented" below means code exists and is in review; no ticket is Done without human acceptance ([BACKLOG.md](BACKLOG.md)). Superset was used as a reference only; no Superset source code is copied into DRP, so in practice every DRP row is `BUILD`.

---

## 1. Feature Matrix & Evaluation

### 3.1. DataSource Management

| Feature | Upstream Superset Capability | Status | Implementation Strategy |
|---|---|---|---|
| **SQL Server Connector** | Supported via SQLAlchemy dialect `mssql+pymssql` / `mssql+pyodbc` (`superset/db_engine_specs/mssql.py`). | `BUILD` (ideas reused) | `Microsoft.Data.SqlClient` with T-SQL bracket quoting and SQL Server → DRP type mapping, modelled on the Superset dialect. |
| **SQL Server Auth (SQL Login)** | Supported in connection string via password field. | `BUILD` | Connection strings come from server-side secret references only; encryption is required outside Development. |
| **Microsoft Entra / Azure AD Auth** | Feasible via pyodbc connection string tokens. | Not implemented | Could be enabled through server-side connection strings later; not tested. |
| **Tenant-based DataSource Isolation** | NOT supported. Superset metadata `dbs` table is global; credentials stored in single database. | `BUILD` | Implemented via `ITenantConnectionFactory` / `SqlTenantConnectionFactory`. Tenant DB connection strings are resolved server-side from `env:DRP_SOURCE_*` secret references; vault adapters are not built yet. |
| **Test Connection API** | Exists as `/api/v1/database/test_connection`. | Not implemented | Sources are provisioned by operators. A future tenant-scoped health check must never accept credentials from the client (see UX-002). |
| **Schema & Table Explorer** | Exists as `/api/v1/database/<pk>/schemas/` and `/tables/`. | `BUILD` (restricted) | No free schema/table browsing. Data Engineers list operator-registered approved views (`GET /v1/admin/views`) and inspect their live columns. |
| **Column Explorer & Type Detection** | Supported in `fetch_metadata` / DB engine specs. | `BUILD` | Live inspection of schema-bound views through `sys.columns`, mapped to DRP logical types (`string`, `integer`, `decimal`, `date`). |
| **Data Preview with Limits** | Supported in SQL Lab. | `BUILD` | Preview goes through the same Query DSL: at most 500 rows plus `hasMore`, command timeout (default 10 s) and cancellation. |
| **Excel Upload (.xlsx)** | Handled via `ExcelReader` (`uploaders/excel_reader.py`) using pandas. | `BUILD` | Implemented with a ClosedXML-based bounded parser (`ExcelWorkbookReader`): only `.xlsx`, no formulas, macros, external links or embedded objects. |
| **Excel Sheet Selection & Preview** | Returns sheet names and row preview in upload metadata. | `BUILD` (idea reused) | Preview returns sheets, header row, detected column types and sample rows; the Data Engineer confirms types before import. |
| **Excel Staging in Tenant Tables** | NOT supported; Superset writes directly to user-chosen table in target DB. | `BUILD` | Implemented: rows go into `reporting_import.t_<guid>` plus a schema-bound view `v_<guid>` in the tenant DB. Immutable lineage is stored in `drp.ExcelImportSnapshots` and the view is registered as an approved view. The Data Engineer then publishes a dataset from it. |

---

### 3.2. Dataset Designer

| Feature | Upstream Superset Capability | Status | Implementation Strategy |
|---|---|---|---|
| **No-SQL Table & Column Selection** | Superset requires single table selection (`SqlaTable`) or SQL Lab query. | `BUILD` | Implemented `DatasetManager`: pick an approved view, curate fields, roles (dimension/measure), allowed aggregations and grain. |
| **Visual JOIN Builder** | NOT supported. Superset requires writing raw SQL in SQL Lab (`SELECT ... FROM a JOIN b ...`). | `UNSUPPORTED` in MVP | Out of scope (PROJECT §4, PRD §4 grain rule). Joins live inside the approved view authored by the Data Engineer. See [DATASET_DESIGN.md](DATASET_DESIGN.md) §4. |
| **Constrained Query DSL** | Superset uses complex internal JSON payload translated to SQLAlchemy ORM query. | `BUILD` | Implemented strict JSON Schema (`contracts/query.v1.schema.json`) with dimensions, measures, filters, sort, and limits. |
| **Calculated Fields / Metrics** | Superset allows arbitrary SQL snippets in `sql_expression`. | Not in MVP | MVP supports only the approved aggregations `sum`, `avg`, `min`, `max`, `count`. Calculated measures are TASK-017 (P1). Arbitrary code is never accepted. |
| **Dataset Validation & Versioning** | Superset mutates existing `SqlaTable` in place. | `BUILD` | Implemented immutable dataset versions (1, 2, ...); published artifacts pin specific versions on the server. |

---

### 3.3. Report Designer & Visualizations

| Feature | Upstream Superset Capability | Status | Implementation Strategy |
|---|---|---|---|
| **Chart Visualizations (KPI, Table, Bar, Line, Pie)** | Rich support in `plugin-chart-echarts` and ECharts plugins. | `BUILD` | Implemented in `@drp/react-sdk` with Apache ECharts 6 (SVG renderer, loaded lazily; [ADR-017](adr/ADR-017-dashboard-chart-library.md)). More types (stacked, combo, area, scatter, treemap, matrix, slicer) are TASK-019. |
| **Interactive Dashboard Grid** | Rich 12-column drag-and-drop grid in `superset-frontend/src/dashboard/`. | `BUILD` | Implemented 12-column grid (TASK-018): visuals sit at their stored `x`/`y`/`w`/`h`, move and resize by mouse or keyboard, and the others reflow. The viewer uses the same placement. |
| **Cross-Filtering** | Supported in Superset Dashboard cross-filters. | `BUILD` | Implemented: a dimension click creates an `eq` filter that the server re-validates; incompatible widgets keep their state. |
| **Paginated Tabular Report Designer** | NOT supported. Superset has no concept of page breaks, A4 paper, margins, or banded layout. | `BUILD` | Implemented Report Designer v2: one table, 1-level grouping, subtotal and grand total rows, number/currency/date formats, A4 page settings. |
| **Server-side PDF Export** | Superset requires headless browser (Puppeteer) screenshot capture. Heavy and unpaginated. | `BUILD` | Implemented deterministic PDF writer (`TrueTypePdfWriter`) embedding a TrueType font, A4 portrait/landscape, headers/footers. Runs synchronously in the API process; the isolated worker is not built. |
| **Server-side XLSX Export** | Supported for single chart CSV/XLSX dump. | `BUILD` | Implemented formatted XLSX generator with typed number/date cells and golden totals (`ReportFileRenderer`). |

---

### 3.4. Embedded Reporting SDK

| Feature | Upstream Superset Capability | Status | Implementation Strategy |
|---|---|---|---|
| **Embedded Dashboard Viewer** | Supported via `superset-embedded-sdk` with iframe and Guest Token. | `BUILD` | Native `<DashboardViewer>`; no iframe or guest token. The host supplies its own JWT through a callback. |
| **Native React Component Embedding** | NOT supported; Superset only exports iframe mounting helper. | `BUILD` | Implemented `@drp/react-sdk`: `<ReportStudio>`, `<ReportViewer>`, `<DashboardViewer>`, `<ArtifactLibrary>`, `<DatasetManager>` and the thin `<ReportDesigner>` / `<DatasetDesigner>` wrappers. |
| **Dynamic Host Token Callback** | Upstream supports `fetchGuestToken: () => Promise<string>`. | `BUILD` (same idea) | Implemented `getAccessToken: () => string \| Promise<string>`, called per request; zero tokens written to browser storage. |
| **Error Containment Boundary** | NOT provided in upstream SDK. | `BUILD` | Implemented `ReportingErrorBoundary` so embedded reporting failures do not crash the host application. |
| **Theme & Style Customization** | Upstream iframe prevents CSS custom properties propagation. | `BUILD` | Native DOM rendering lets hosts override the SDK CSS variables (`--drp-ink`, `--drp-muted`, `--drp-teal`, `--drp-line`, `--drp-bg`). |

---

### 3.5. Multi-Tenant Architecture

| Feature | Upstream Superset Capability | Status | Implementation Strategy |
|---|---|---|---|
| **Separated Database-Per-Tenant** | NOT supported. Superset uses a single global metadata database. | `BUILD` | Implemented central metadata DB (`drp` schema) routing to isolated tenant business databases via server-side mapping. |
| **Tenant Identity Binding** | Superset uses Flask session or single JWT subject. | `BUILD` | Implemented signed JWT context resolving `tenant_id` + `app_id` against server-side membership; fail-closed on tampered or cross-tenant tokens. |
| **No Cross-Tenant Leaks** | RLS in Superset relies on user-written Jinja templates. | `BUILD` | Server-side enforcement: other tenants' resources return 404/403 without data. Row-level policy is not implemented (DECISIONS open question 3). |
| **Export Grant Isolation** | Superset permissions do not separate view vs export cleanly. | `BUILD` | Implemented: `CanExecute` and `CanExport` (migration 006) are re-checked on every export. No API manages these grants yet; operators provision them. |

---

### 3.6. UI/UX & Onboarding

| Feature | Upstream Superset Capability | Status | Implementation Strategy |
|---|---|---|---|
| **Non-Technical User Experience** | Superset UI is tailored for technical data engineers and BI analysts. | `BUILD` | Simplified controls, zero SQL exposure, status badges. UX acceptance (UX-008) is pending. |
| **Product Onboarding & Wizard** | Superset has documentation but no interactive guided onboarding in UI. | `BUILD` (partial) | Implemented a dismissible quick-start banner showing four steps (Data Source → Dataset → Report/Dashboard → Publish & Embed) and a "load sample" action. The role-specific first-run guide in UX-006 is not built yet. |
| **Empty / Loading / Error States** | Present in Superset frontend. | `BUILD` | Structured error messages with correlation ID, loading and empty states in SDK components. |

---

## 2. Gap Summary

The 2026-11-10 percentage split (22% REUSE/CONFIGURE, 28% EXTEND, 50% BUILD) is withdrawn. It counted a visual join designer that is out of scope, and DRP reuses Superset only as a source of ideas, not code.

- **Ideas taken from Superset:** T-SQL bracket quoting and type mapping, sheet/header preview for Excel, cross-filter interaction, host token callback.
- **Built for DRP:** separated-database tenant routing, approved-view dataset publishing, Excel snapshot pipeline, Query DSL compiler, paginated report engine, PDF/XLSX renderers, native React SDK, quick-start banner.
- **UNSUPPORTED:** raw SQL from the customer browser, customer-created joins, connection strings from the frontend, client-side tenant override.
