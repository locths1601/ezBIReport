# ADR-021 — Data source catalog in the UI (aliases, approved views, datasets per source)

- Superseded in part by ADR-027 ([DECISIONS.md](../DECISIONS.md), 2026-11-25): the Development demo catalog (Decision 6) no longer exists.
- Status: **Accepted by the owner on 2026-11-19** ("Anh cần thêm một menu quản lý kết nối datasource và danh sách các dataset theo datasource ngay trên UI, chứ không phải dưới các file code, json hay hard code").
- Date: 2026-11-19. Ticket: [TASK-021](../TASK-021.md). Screen: [UX-002](../ux/UX-002_DATASOURCE_MANAGEMENT.md), blueprint S-02.
- Context:
  - Before this ADR, a platform operator registered tenant data sources (`drp.TenantDataSources`) and approved views (`drp.ApprovedViews`) with SQL scripts. A Data Engineer could not see which connection a dataset uses, whether that connection works, or which datasets each source feeds.
  - The hard rules stay in force: no connection string or credential in the browser, API, logs or fixtures (AGENTS.md §3, PRD: "không nhập/tải credential từ browser"). A source must never be bindable by another tenant.

## Decision

1. **A Data sources screen** in the Studio app (`DataSourceManager` in `@drp/react-sdk`) for Data Engineers. It lists the tenant's sources and shows, for each source, its approved views and the datasets (drafts and published versions) built on each view.
2. **Credentials stay server-side.** A connection is registered by **alias** plus a **secret reference** (for example `env:DRP_SOURCE_SALES`) that the operator has placed on the server **and assigned to this tenant** in configuration (`SourceSecrets:Assignments`). The UI shows only the references assigned to the caller's tenant, never their values. The server reads the server and database names from the referenced connection, validates it with `ConnectionSafety`, and stores the binding. The browser never sends a server name, database name, connection string or password.
3. **New admin endpoints** (all under `/v1/admin`, tenant and app taken from the validated token):

   | Method | Path | Purpose | Permission |
   |---|---|---|---|
   | GET | `/sources` | List the tenant's sources with status and counts | `CanDiscover` |
   | GET | `/sources/{alias}` | One source, its approved views and their datasets | `CanDiscover` |
   | POST | `/sources/{alias}/test` | Open the read connection and check the database; sanitized result | `CanDiscover` |
   | GET | `/source-secrets` | Secret references assigned to this tenant, with "in use" flags | `CanManageSources` |
   | POST | `/sources` | Register an alias bound to an assigned reference | `CanManageSources` |
   | PUT | `/sources/{alias}` | Enable or disable a source | `CanManageSources` |
   | GET | `/sources/{alias}/view-candidates` | Schema-bound views in the source database (name and column count only) | `CanManageSources` |
   | POST | `/sources/{alias}/views` | Register one schema-bound view as an approved view | `CanManageSources` |

4. **Permission:** migration 008 adds `CanManageSources` (default 0) to `drp.DatasetAuthorPermissions`, a `drp.DataSourceAdminAudit` table, and grants the authoring role `INSERT` on `drp.TenantDataSources`, `UPDATE(IsEnabled)` on it, and `INSERT` on the audit table. Existing bindings stay immutable once a published dataset uses them (trigger from migration 001), so the UI offers enable/disable but never retargeting.
5. **Schema browsing is limited:** only non-system, schema-bound views are listed (not tables, not `sys`, `INFORMATION_SCHEMA` or `reporting_import`), at most 500, with no row data. Registering a view runs the existing inspector, so unsupported column types are rejected exactly as in dataset authoring. Excel snapshots keep their own import flow.
6. **Development demo:** the catalog is read-only over the in-memory fixtures (one fixture source per tenant, kind `developmentFixture`, credential `notRequired`). Write endpoints return `501 capability_unavailable` because the demo never opens SQL connections.

## Consequences

- Contracts: new schemas `admin-data-source-summary`, `admin-data-source-details`, `admin-source-secret-reference`, `admin-register-data-source`, `admin-update-data-source`, `admin-data-source-test`, `admin-view-candidate`, `admin-register-view`; OpenAPI paths above; C# records in `AdminModels.cs`; TypeScript types in `@drp/contracts`; client methods in `@drp/client`. Purely additive, no existing payload changes.
- The operator step that remains outside the UI is placing a secret on the server and assigning it to a tenant. That is deliberate: a secret value must never pass through the browser, and the tenant assignment prevents one tenant from claiming another tenant's credential.
- Server and database names are shown to Data Engineers (they are not secrets); `secretReference` names are shown only on the register form of the owning tenant.
- The SQL implementation (`SqlDataSourceAdminService`) and migration 008 are covered by SQL suite checks that need a disposable SQL Server (`DRP_SQL_TEST_ADMIN_CONNECTION`); they are **not run** until that environment is available.
- Not in scope: Key Vault adapters, deleting sources, editing a binding, per-source dataset grants, scheduled health checks.
