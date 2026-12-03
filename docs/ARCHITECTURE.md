# ARCHITECTURE — Dynamic Reporting Platform

**Status:** Target architecture v1.0; existing starter v0.1 implements a subset only.  
**Decision precedence:** `PROJECT.md` / `DECISIONS.md` → contracts in repo → implementation.

**2026-11-03 baseline correction:** no starter source was supplied. The owner
authorized a new implementation. Historical starter wire descriptions below are
context only; actual initial contracts are in `contracts/` and ADR-013. Public
dataset DTOs exclude physical source/column/accessPolicy. Published execution
requires `componentId` and `expectedPublishedVersion`; changed publication returns
409. TASK-004 added SQL Server metadata for persisted identity/catalog data and
tenant routing, with asynchronous Core ports; since ADR-027 (2026-11-25) it is the
only runtime mode (SQL metadata + JWT, no Demo fixtures). TASK-006 adds the validated SQL query compiler and tenant-scoped executor.
SQL artifact persistence and pinned execution are implemented by TASK-008.
Published history and dataset pins are server-side metadata; current grants are
rechecked for every read and execution. See METADATA.md and ADR-014/ADR-015 for
the installed schema and runtime permission boundary.

## 1. Context & deployment topology

```mermaid
flowchart TD
  HOST[ERP / CRM / HRM Host] --> SDK[React Reporting SDK]
  STUDIO[Standalone Reporting Studio] --> SDK
  SDK --> GW[HTTPS / Reverse proxy]
  GW --> API[ASP.NET Core Modular Monolith]
  API --> ID[Identity & Tenant Context]
  API --> CATALOG[Dataset & Artifact Catalog]
  API --> QE[Query Validation & Compiler]
  API --> EXPORT[Export Job API]
  CATALOG --> M[(Central SQL Server Metadata DB)]
  QE --> RESOLVER[Trusted tenant source resolver]
  RESOLVER --> TA[(Tenant A SQL DB)]
  RESOLVER --> TB[(Tenant B SQL DB)]
  EXPORT --> WORKER[Isolated PDF/XLSX Worker]
  WORKER --> OBJ[(Private Export Storage)]
  DE[Data Engineer Portal] --> CATALOG
  DE --> IMP[Excel Import Worker]
  IMP --> RESOLVER
```

**Deployment recommendation:** start with single API executable + separately isolated worker (export/import jobs) + centralized SQL Server metadata DB. Each customer has its own business SQL DB; optionally separate SQL instances. Avoid microservices complexity in MVP.

## 2. Source modules and allowed dependencies

```text
backend/
  Reporting.Api                -> application composition / HTTP only
  Reporting.Contracts          -> request/response models only
  Reporting.Core               -> domain, access policy, query DSL/compiler ports
  Reporting.Infrastructure     -> SQL repositories, tenant resolver, secret-reference adapter,
                                  Excel ingest + staging materialization (implemented here, TASK-007)
  Reporting.Rendering          -> report layout / file writers (implemented, TASK-010)
  Reporting.Migrations         -> explicit metadata migration CLI
  [planned] Reporting.Worker   -> isolated export/import processing, no untrusted network egress
packages/
  contracts/                   -> TS mirror generated/checked from schemas
  client/                      -> typed HTTP client
  react-sdk/                   -> Studio, Viewer, field picker, designer adapters
apps/
  studio/                      -> standalone integration shell
  host-demo/                   -> embedded reference host
contracts/                     -> versioned JSON Schema + OpenAPI
```

Dependency rule: **Core never imports Infrastructure/API/UI**. Infrastructure implements Core ports. API orchestrates use cases and enforces authenticated request context. UI cannot depend on DB modules or private source models.

### Boundary contracts (target)

| Boundary | Input | Output | Invariants |
|---|---|---|---|
| Identity → Catalog | `RequestContext(userId, tenantId, appId, grants)` | authorized resource context | Trust only validated token + server-side membership |
| Catalog → Query | `PublishedDatasetVersion`, `FieldPolicy` | immutable source metadata | Hide internal source binding from client DTO |
| UI → Query API | `QueryRequest` JSON DSL | Typed `QueryResult` | No SQL/connection string/tenant override |
| Query → Tenant Resolver | `tenantId + trustedSourceAlias` | DB connection factory | Fail closed, no cross-tenant fallback |
| Artifact → Renderer | `PublishedArtifactVersion + effective permission context` | page model/widget results | Reauthorize at execution/export time |
| Excel Import → Catalog | reviewed schema + snapshotRef | new draft/published dataset version | Immutable snapshot + lineage |

## 3. Data storage & ownership

**Central Metadata SQL Server** (implemented, migrations 001–006; see METADATA.md):
- Identity and enrollment: `Tenants`, `Applications`, `ApplicationTenants`, `Memberships`.
- Data sources: `TenantDataSources`.
- Datasets: `Datasets`, `DatasetVersions`, `DatasetGrants`.
- Dataset authoring: `DatasetAuthorPermissions`, `ApprovedViews`, `DatasetDrafts`, `PublishedDatasetValidations`, `DatasetAdminAudit`.
- Excel lineage: `ExcelImportSnapshots`.
- Artifacts: `Artifacts`, `ArtifactGrants`, `ArtifactVersions`, `ArtifactVersionDatasetPins`.
- Migration ledger: `SchemaMigrations`.

Planned, not yet created: `Workspaces`, `ExecutionJobs`, general `AuditEvents`. Add access-policy tables when implementing field-level and row-level rules.

**Tenant Customer DB:** Approved business SQL Views in `reporting` schema; imported Excel snapshot tables under a controlled `reporting_import` (or configured) schema. Read-only query user for views; separately scoped writer for import. Business databases may be different schemas but expose a stable logical dataset field contract.

**File storage:** Original Excel uploads and generated exports in private object storage or secured filesystem; objects namespaced by tenant, with expiry and server-authorized downloads. Never expose internal object paths to unauthenticated client.

### Logical relations

```mermaid
 erDiagram
    TENANTS ||--o{ APPLICATION_TENANTS : enrolled
    APPLICATIONS ||--o{ APPLICATION_TENANTS : contains
    TENANTS ||--o{ TENANT_DATA_SOURCES : owns
    TENANTS ||--o{ DATASETS : owns
    DATASETS ||--o{ DATASET_VERSIONS : versioned
    DATASETS ||--o{ DATASET_GRANTS : grants
    TENANTS ||--o{ ARTIFACTS : owns
    ARTIFACTS ||--o{ ARTIFACT_VERSIONS : versioned
    ARTIFACTS ||--o{ ARTIFACT_GRANTS : grants
    TENANTS ||--o{ EXCEL_IMPORTS : imports
    TENANTS ||--o{ EXECUTION_JOBS : executes
```

## 4. Contract versions and DSL rules

**Source of truth for current starter:** `contracts/dataset.v1.schema.json`, `contracts/query.v1.schema.json`, `contracts/artifact.v1.schema.json`, `contracts/openapi.v1.yaml` (in technical starter). Do not silently rename existing keys.

- Dataset contract v1: `schemaVersion`, `id`, `version`, `name`, `source {kind,alias,schema,object}`, `fields {id,column,label,dataType,role,allowedAggregations,filterable,sortable,hidden}`, `accessPolicy`.
- Query contract v1: `schemaVersion`, `datasetId`, `dimensions[]`, `measures[{field,aggregation,alias?}]`, `filters[{field,op,value}]`, `sort[]`, `limit`.
- Artifact contract v1: `kind: report|dashboard`. Report uses `page` + `components`; dashboard uses `widgets[]` with `query`/`layout`.

**IMPORTANT CONTRACT GAP / TASK:** current example query references `datasetId` but not immutable dataset version; published artifact must persist version pins in **server metadata** (or evolve contract with schemaVersion 2 following ADR). MVP coding agent must not quietly claim v1 contract implements immutable pinning. Add regression tests and migration plan.

### Validated query pipeline

```mermaid
flowchart LR
  R[Signed request] --> T[Verify tenant/app/grants]
  T --> S[Validate JSON Schema]
  S --> M[Resolve published dataset version]
  M --> P[Apply field/row policies]
  P --> C[Compile allowlisted SELECT with parameters]
  C --> E[Execute tenant-scoped read-only query]
  E --> Q[Enforce quotas / typed result]
  Q --> U[Report / BI visualization]
```

**Compiler rules:** values parameterized; SQL identifiers obtained only from approved server-side metadata and correctly quoted; reject unsupported operators/types/aggregations; use `CommandTimeout`, row limits and cancellation; cache key must include all effective permissions if cache is introduced. Source object allowlist must not be client-modifiable.

## 5. Dataset lifecycle

`Draft → Validated → Published(version N, immutable) → Deprecated → Retired`.

Customer artifacts can bind published versions only. New source schema update creates version N+1. Never overwrite published version in place. `Retired` datasets require approved retention/compatibility policy for existing published artifacts.

### Excel ingestion

1. Upload via DE-only authenticated endpoint; bounded request processing does not
   retain the original workbook.
2. Check format/size/zip bomb, workbook sheets/formulas/external links; enforce quotas.
3. Infer types and preview; DE confirms.
4. Materialize typed rows and a schema-bound view into the pre-provisioned,
   tenant-specific `reporting_import` schema in one SQL transaction, using a
   separate operator-managed writer secret.
5. Record immutable lineage/hash in central metadata; the dataset is still a
   draft until the Data Engineer validates and publishes it.
6. Query runs against snapshot SQL view/table using same DSL.

## 6. Artifact lifecycle & publication

`Draft` editable with `expectedRevision` → `Published vN` immutable; update creates next version and publish transaction pins required dataset versions. View/export authorizes current user + tenant + artifact + all referenced datasets at execution time. Rollback restores prior artifact definition without modifying old version.

## 7. Security model

- Identity: OIDC/JWT signature, expiry, issuer/audience, `tenantId` and `appId` authorized server-side; do not trust arbitrary `X-Tenant-Id`.
- Authorization: tenant membership + app enrollment + dataset grants + artifact grants + optional row policies. Use `404` when hiding resource existence is required.
- Connections: secret refs stored in metadata; connection secrets kept in vault/env secret store, never returned via API.
- DB access: query worker read-only on approved views; Excel ingest has separate writer identity; disable multi-statement and dynamic SQL from user.
- Export: reauthorize on job enqueue and worker execution, tenant-scoped temporary files/URLs, secure cleanup.
- Audit: who/when/tenant/app/artifact/dataset/result, without actual business rows or credentials.
- Startup MUST fail without a metadata connection string or an HTTPS issuer and audience; there is no unauthenticated or demo fallback.

## 8. React SDK public surface (target)

```tsx
const client = new ReportingClient({
  baseUrl: '/reporting-api',
  getAccessToken: () => hostAuth.getAccessToken()
});

<ReportStudio client={client} onSaved={(artifactId) => {/* route */}} />
<ReportViewer client={client} artifactId="..." />
```

Standalone Studio and host-demo import the **same** SDK package. Host owns navigation and token lifecycle. SDK owns report/BI editor state, rendering of authorized metadata and API error handling. Do not put customer database connection in SDK options.

## 9. Target REST endpoints (versioned)

| Verb | Route | Role |
|---|---|---|
| GET | `/v1/datasets` | Authorized curated catalog |
| GET | `/v1/datasets/{id}` | Published dataset metadata |
| POST | `/v1/query` | Validated DSL results |
| GET/POST | `/v1/artifacts` | Artifact list / create |
| GET/PUT | `/v1/artifacts/{id}` | Read / optimistic-concurrency save |
| POST | `/v1/artifacts/{id}/publish` | Publish and pin versions |
| POST | `/v1/artifacts/{id}/export` | Synchronously render and return a published report (implemented by TASK-010; reauthorizes each component) |
| GET | `/v1/artifacts/{id}/published` | Published definition (implemented) |
| POST | `/v1/artifacts/{id}/query` | Execute one published component with pins and `expectedPublishedVersion` (implemented) |
| POST | `/v1/exports` | Queue export job (planned) |
| GET | `/v1/exports/{id}` | Job status and authorized download (planned) |
| GET | `/v1/admin/views`, `/v1/admin/views/{id}` | DE only: approved views and live column inspection (implemented, TASK-005) |
| GET/POST/PUT | `/v1/admin/datasets[/{id}]`, `.../validate`, `.../publish` | DE only: dataset draft/validate/publish (implemented, TASK-005) |
| POST | `/v1/admin/excel-imports/preview`, `/v1/admin/excel-imports/import` | DE only: Excel snapshot import (implemented, TASK-007) |

Admin routes always exist (the API always runs on SQL metadata). There are no delete, sharing or grant-management endpoints yet.

Production endpoints return structured error `{code,message,correlationId}`; contract version evolution requires tests and changelog. The implementation status is tracked in `docs/TASK-*.md`; `/v1/query` is implemented by TASK-006, SQL-mode artifact persistence/pinning by TASK-008, and synchronous report file responses by TASK-010. Durable export jobs remain separate work.

## 10. Test architecture

- **Contract tests:** JSON Schema examples, OpenAPI/DTO parity, SDK type generation or parity check.
- **Unit:** DSL validation, SQL parameterization, decimal/date edge cases, artifact version transitions.
- **Integration:** SQL Server metadata migration, tenant DB routing, Excel snapshots, worker export; use ephemeral test DBs where possible.
- **E2E:** DE publish → creator design → publish → viewer from host, 2-tenant negative checks.
- **Golden:** report totals, PDF page layout and XLSX typed cells.
- **Performance:** realistic dataset fixtures and read-only query explain plans before pilot.

## 11. Non-implemented areas in starter v0.1

The following remain **design targets**, not delivered features: integration with a live production IdP, isolated export/import job workers, private expiring export storage, grant-management APIs, row-level policies, telemetry/ops. (Signed JWT validation, SQL tenant repository, report grouping and BI cross-filter are implemented and in review.) TASK-010 implements bounded synchronous PDF/XLSX generation; it does not satisfy the planned worker/storage deployment target. Agent work must explicitly mark incomplete adapters.
