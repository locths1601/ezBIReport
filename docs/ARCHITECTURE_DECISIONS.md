# ARCHITECTURE DECISIONS — Dynamic Reporting Platform (DRP)

**Status:** Reference summary only. It does not approve anything.
**Authoritative status:** [DECISIONS.md](DECISIONS.md) and the individual records in [adr/](adr/). If this summary disagrees with them, they win.
**Audience:** Technical Leadership, Architects, Software Engineers, AI Agents
**Last synchronized:** 2026-11-15 (the first version, dated 2026-11-10, marked Proposed records as Accepted. That is corrected below.)

---

## 1. Decision Records Summary

| ADR ID | Decision Title | Status (from DECISIONS.md / adr/) | Primary Driver |
|---|---|---|---|
| **ADR-001** | Curated Data Sources: SQL Server & Excel | Accepted | Focus the MVP on the two dominant enterprise sources without unbounded connector maintenance. |
| **ADR-002** | No Raw SQL from Customer UI | Accepted | Security and usability: customers are business report designers, not database authors. |
| **ADR-003** | Separated Tenant Database Model | Accepted | Hard customer data isolation: each tenant has an independent SQL database. |
| **ADR-004** | Dual Integration: Standalone Studio & Embedded React SDK | Accepted | Reuse across company software (ERP, CRM, HRM) and standalone use. |
| **ADR-005** | Balanced MVP: Paginated Reports & Interactive Dashboards | Accepted | Printable operational reports and KPI dashboards are both release gates. |
| **ADR-006** | Native DRP JSON definitions over SSRS/Power BI parity | Accepted | No RDL/PBIX/DAX compatibility guarantee; versioned JSON schemas instead. |
| **ADR-007** | Modular monolith on ASP.NET Core, workers for import/export | Proposed | Easier deployment and testing at MVP scale. The isolated export/import worker is not built yet. |
| **ADR-008** | React/TypeScript SDK; UI library choice deferred | Proposed | Native React embedding with a host token callback and an error boundary. |
| **ADR-009** | Central SQL Server metadata; Excel snapshots stored in each tenant SQL DB | Proposed | Fewer database technologies; business data stays in tenant databases. |
| **ADR-010** | Apache-2.0 licence for DRP, pending corporate/legal review | Proposed | Apache Superset was evaluated as a reference only (see [UPSTREAM_AUDIT.md](UPSTREAM_AUDIT.md)). No Superset source code is copied into DRP. Packages remain private and unlicensed until the licence decision is made. |
| **ADR-011** | OIDC/JWT host token plus server-side tenant/app enrollment | Proposed | Fail-closed tenant context. The SDK never writes tokens to browser storage. |
| **ADR-012** | Immutable dataset versions and server-side pinning at artifact publication | Proposed, pending PO review ([adr/ADR-012](adr/ADR-012-dataset-version-pinning.md)) | Published reports and dashboards are not changed by later dataset versions. |
| **ADR-013** | Initial v1 wire contracts and concurrency preconditions | Proposed technical baseline ([adr/ADR-013](adr/ADR-013-initial-wire-contracts.md)) | Parity across JSON Schema, OpenAPI, C# DTOs and TypeScript. Optimistic revisions. |
| **ADR-014** | SQL metadata and tenant routing, explicit transactional migrations with rollback | Proposed, human review pending ([adr/ADR-014](adr/ADR-014-sql-metadata-routing.md)) | No implicit ORM migrations. Rollback refuses populated metadata. |
| **ADR-015** | Approved SQL View discovery, validation and publication | Proposed, human review pending ([adr/ADR-015-dataset-authoring](adr/ADR-015-dataset-authoring.md)) | Data Engineers publish only server-approved, schema-bound views. |
| **ADR-015** (duplicate number) | Runtime database-level VIEW DEFINITION for permission fingerprints | Proposed, human security review pending ([adr/ADR-015-runtime-fingerprint-visibility](adr/ADR-015-runtime-fingerprint-visibility.md)) | Runtime can verify the role-permission fingerprint without table read or write access. |
| **ADR-021** | Data source catalog in the UI: aliases bound to tenant-assigned secret references, approved views and datasets per source | Accepted by owner 2026-11-19 ([adr/ADR-021](adr/ADR-021-data-source-catalog-ui.md)) | Additive admin endpoints and schemas; migration 008 (`CanManageSources`, `DataSourceAdminAudit`). No credential or connection string in the browser. |
| **ADR-022** | Server-local `connections.json`: one entry per SQL Server connection (name, tenant, connection strings), applied without restart | Accepted by owner 2026-11-19 ([adr/ADR-022](adr/ADR-022-connections-file.md)) | No wire contract change; the file feeds the existing `env:DRP_SOURCE_*` / `env:DRP_IMPORT_*` references and tenant assignments. File is git-ignored and must be readable by the API account only. |
| **ADR-023** | Dataset source objects: view, table or stored procedure (fixed parameter values; result captured in a rolled-back transaction) | Accepted by owner 2026-11-19 ([adr/ADR-023](adr/ADR-023-source-object-types.md)) | Additive contract fields `objectType`/`parameters`; migration 009 (`ObjectKind`, `ProcedureParametersJson`). Views no longer need SCHEMABINDING. DBA controls reach through SELECT/EXECUTE grants to the reader login. |
| **ADR-024** | Procedure parameters chosen by report viewers (parameter bar, values bound at run time) | Accepted by owner 2026-11-22 ([adr/ADR-024](adr/ADR-024-runtime-procedure-parameters.md)) | Additive `parameters` on dataset, query, execute-artifact, draft write and approved-view details. Values are never stored in artifacts; one procedure run per refresh (ADR-023 amendment 2). |
| **ADR-025** | Dashboard export: Excel with the numbers of each visual (server) and PDF as on screen (browser picture, server-assembled) | Accepted by owner 2026-11-22; implemented ([adr/ADR-025](adr/ADR-025-dashboard-export.md)) | Additive `export-artifact.v1` fields `parameters`, `filters`, `pageId`, `snapshot`; 12 MB body limit on the export route only; creators get `CanExport`. |
| **ADR-026** | DRP accounts and sign-in, then Open API for other systems, then SSO from other systems' identity providers | Accepted by owner 2026-11-22; phases 1–2 implemented ([adr/ADR-026](adr/ADR-026-identity-sso-open-api.md)) | Migration 011 (users, refresh-token hashes, sign-in audit, `CanManageUsers`). DRP issues RS256 access tokens next to the external issuer; refresh token only in an HttpOnly cookie. Additive `auth-*` and `admin-*user*` contracts. Phase 2: migration 012 (`ApiClients`), OAuth client credentials at `/v1/auth/token`, scopes, per-client rate limit, `/docs`. |
| **ADR-020** | Radix UI primitives (`radix-ui` 1.8.1, MIT) and a DRP design-token theme for SDK controls | Accepted by owner 2026-11-19 ([adr/ADR-020](adr/ADR-020-ui-primitives-and-theme.md)); primitive choice superseded by ADR-038 (2026-12-05) | No contract change. Dropdowns, menus, popovers, switches and tooltips use Radix; the look is DRP's own CSS. |
| **ADR-038** | React Aria Components 1.23.0 (Apache-2.0) replace the Radix primitives behind the ADR-020 wrappers; theme, tokens and embedding contract unchanged | Accepted by owner 2026-12-05 ([adr/ADR-038](adr/ADR-038-react-aria-components.md)) | No contract change. Wrapper APIs stay; styles.css state selectors move to React Aria data attributes. |
| **ADR-019** | Time grain, Top N, distinct count (`query.v1`), report/page filters, drill levels, `execute-artifact` drill path, pages | Accepted by owner 2026-11-15; implemented with TASK-020 ([adr/ADR-019](adr/ADR-019-analysis-features.md)) | Additive. SQL comes from fixed expressions per grain; drill queries are rebuilt from the pinned widget. SQL suite not run (needs a disposable SQL Server). |
| **ADR-018** | Dashboard definition v2: pages, field-well `encoding`, titles, 20 visual types | Accepted by owner 2026-11-15; implemented with TASK-019 ([adr/ADR-018](adr/ADR-018-dashboard-v2-contract.md)) | Additive: v1 stays valid; Studio writes v2. Server validates encoding against query outputs and per-type rules. Execution unchanged. |
| **ADR-017** | Apache ECharts 6 (SVG renderer, loaded lazily) for dashboard visuals | Accepted by owner 2026-11-15, without separate legal review; phase 1 implemented ([adr/ADR-017](adr/ADR-017-dashboard-chart-library.md)) | No contract change in phase 1. Ship `THIRD_PARTY_NOTICES.md` with distributions. New chart types, time grain and chart exports need contract tickets. |
| **ADR-016** | Separate operator-managed Excel import writer credential | Accepted by owner for TASK-007; production permission review pending ([adr/ADR-016](adr/ADR-016-excel-import-writer-credential.md)) | Query credentials stay read-only; the tenant target comes from metadata. |

> **Numbering conflict:** two different records both use the number ADR-015. Renumbering would break existing links, so the PO or Architect should decide which one keeps the number.

---

## 2. Key Architectural Decisions Deep-Dive

### ADR-002: Constrained Query DSL & Compiled Parameterized SQL

#### Context
Traditional BI tools (including Superset's SQL Lab) expose SQL authoring to end users. In a multi-tenant environment, arbitrary SQL from customers creates serious risks: SQL injection, cross-database scanning, denial-of-service queries and exposure of internal database structure.

#### Decision
DRP never accepts raw SQL from the frontend. Queries use the constrained JSON DSL defined by `contracts/query.v1.schema.json`:
```json
{
  "schemaVersion": 1,
  "datasetId": "sales.orders",
  "dimensions": ["region"],
  "measures": [
    { "field": "revenue", "aggregation": "sum", "alias": "drp_m_0" }
  ],
  "filters": [
    { "field": "orderDate", "op": "gte", "value": "2026-01-01" }
  ],
  "sort": [
    { "field": "drp_m_0", "direction": "desc" }
  ],
  "limit": 500
}
```
Supported filter operators are `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` and `isNull`. `limit` is 1–500.

The backend (`Validation` and `SqlQueryCompiler`):
1. Validates fields, roles, aggregations and filter value types against the published dataset version and the caller's grants.
2. Takes column names only from the published version's server-side column mappings, and bracket-quotes every identifier as `[...]`.
3. Binds every filter value as a typed SQL parameter (`@p0`, `@p1`, ...).
4. Selects `TOP (limit + 1)` rows to set `hasMore` without unbounded memory use.
5. Applies a command timeout (configurable 1–30 s, default 10 s) and a per-tenant concurrency limit (default 4).

---

### ADR-003 & ADR-011: Separated Database Multi-Tenancy & Tenant Routing

#### Context
Customers require complete isolation of their business data. Storing several customers in one database with tenant columns creates serious risk if an application filter has a bug.

#### Decision
1. **Central metadata DB (`drp` schema):** tenants, applications and enrollment (`drp.Tenants`, `drp.Applications`, `drp.ApplicationTenants`, `drp.Memberships`), data source aliases (`drp.TenantDataSources`), approved views (`drp.ApprovedViews`), datasets (`drp.Datasets`, `drp.DatasetVersions`, `drp.DatasetGrants`), artifacts (`drp.Artifacts`, `drp.ArtifactVersions`, `drp.ArtifactGrants`, `drp.ArtifactVersionDatasetPins`) and Excel lineage (`drp.ExcelImportSnapshots`). See [METADATA.md](METADATA.md).
2. **Customer business DBs:** each tenant has its own SQL Server database.
3. **Identity:** the request carries a JWT. The server validates `iss`, `aud`, an RS256 signature and expiry, and requires exactly one `iss`, `sub`, `tenant_id` and `app_id` claim. Tenant and app are then resolved against server-side enrollment and membership on every request.
4. **Resolution:** the server maps `(TenantId, SourceAlias)` to a secret reference (currently `env:DRP_SOURCE_*` or `env:DRP_IMPORT_*`) and reads the connection string from the server environment. The browser never supplies or sees connection strings.

---

### ADR-004 & ADR-008: Native React SDK Architecture vs. Iframe Embedding

#### Context
Superset's `superset-embedded-sdk` embeds dashboards only, through an iframe. Iframes make it hard to style components with the host design system and impossible to embed editor components into host forms.

#### Decision
DRP provides `@drp/react-sdk` with native React components. What is implemented today:
- `<ReportingProvider>` / `<DynamicReportProvider>` and `useReportingClient()`: share one `ReportingClient` (API base URL and an async token callback). Tenant always comes from the token on the server; `DynamicReportProvider` accepts a `tenantId` prop but ignores it.
- `<ReportStudio>`: report and dashboard designer. Fields are picked from the dataset field list; dashboard widgets can be reordered and resized by column width.
- `<ReportViewer>` / `<DashboardViewer>`: render published reports and dashboards, with PDF/XLSX export for reports and cross-filtering for dashboards.
- `<ArtifactLibrary>`: lists artifacts the caller may open.
- `<DatasetManager>`: Data Engineer dataset draft, validate and publish, plus Excel snapshot import.
- `<ReportDesigner>` / `<DatasetDesigner>`: thin wrappers over `ReportStudio` and `DatasetManager`. Their `reportId`, `artifactId` and `datasetId` props are not used yet.
- `<ReportingErrorBoundary>`: stops reporting failures from crashing the host application.

See [EMBEDDING_SDK.md](EMBEDDING_SDK.md) and [packages/react-sdk/README.md](../packages/react-sdk/README.md).

---

### ADR-012: Immutable Dataset Versioning & Publication Version Pinning (Proposed)

#### Context
Underlying database views may change. If a report references a dataset that has added or dropped columns, historical reports may fail or produce different totals.

#### Proposed decision
1. Datasets are versioned monotonically: `v1`, `v2`, etc. Published versions are immutable.
2. When a report or dashboard is published, the server pins the exact dataset version and definition hash active at publication time (`drp.ArtifactVersionDatasetPins`). The public v1 contract has no pin field.
3. Published execution requires `expectedPublishedVersion` and verifies the pins. A newer dataset version does not change an existing published artifact until it is republished.
4. Draft saves use optimistic revisions (`409 Conflict` on a stale revision).
