# Sprint 0 contract baseline

Initial greenfield contracts are defined in `contracts/*.v1.schema.json`, `contracts/openapi.v1.yaml`, `backend/Reporting.Contracts/Models.cs`, and `packages/contracts/src/index.ts`. See ADR-013 for the explicit initial-baseline decision. No previous starter contract was available for compatibility comparison.

## Parity and ownership

- Catalog: DatasetDefinition/DatasetField match dataset schema and TypeScript. Customer DTOs include grain and approved fields, exclude all physical bindings.
- Query: QueryRequest/QueryMeasure/QueryFilter/QuerySort match query schema and TypeScript. JsonElement? represents optional scalar/array filter value in C#; schema and runtime semantic validation enforce operators and field types. `isNull` omits value. SQL, tenant selectors and unknown nested properties are forbidden.
- Query response: QueryResult/QueryColumn match result schema. Row keys are dynamic logical column IDs, with JSON scalar values only. Runtime values must preserve decimal/date correctness; date output uses ISO date strings.
- Artifact: TypeScript and JSON Schema discriminate report/dashboard; C# optional Page/Components/Widgets/Pages require runtime semantic discrimination. Null optional union fields must be omitted. ArtifactResponse includes nullable publishedVersion and revision.
- Dashboard v2 (2026-11-15, [ADR-018](adr/ADR-018-dashboard-v2-contract.md)): `schemaVersion: 2` adds `pages` (1–10, each with 1–20 widgets, at most 60 in total; widget ids unique across pages). A v2 widget requires `encoding` (field wells: `category`, `series`, `values`, `secondaryValues`, `tooltips`, `size`, all query output ids), and may have `title` and the extra `options` (`showTitle`, `showGridlines`, `xAxisTitle`, `yAxisTitle`, `gaugeMax`, `gaugeTarget`). `type` has 20 values. The server (`Validation.WidgetEncoding`) checks that encoding ids are query outputs, that every query dimension is shown, and the per-type well rules. Version 1 stays valid; Studio saves v2. Example: `examples/dashboard-v2.json`.
- Analysis features (2026-11-15, [ADR-019](adr/ADR-019-analysis-features.md)), all optional and additive:
  - `query.v1`: `timeGrains` (date dimension id → `year|quarter|month|week|day`; values are period starts), `topN` (`{ by, n 1–100, direction top|bottom }`), aggregation `countDistinct` (only where the dataset field allows it; result `integer`). `dataset.v1` and the admin draft accept `countDistinct` in `allowedAggregations`.
  - Dashboard v2: `filters` on the definition (all pages) and on each page (≤ 20, `query.v1` filter shape), applied server-side where the widget's dataset can filter the field; `encoding.drillLevels` (2–4 `{ field, timeGrain? }`, level 0 = the category and its grain).
  - `execute-artifact.v1`: `drill: { path }` (1–3 values). The server rebuilds the drilled query from the pinned widget (`Validation.EffectiveQuery`).
- Mutations: create accepts definition; save accepts expectedRevision and definition; publish accepts expectedRevision; published query execution accepts componentId and required expectedPublishedVersion. No public dataset version selector or physical source binding exists.
- Errors: ApiError uses code, safe message and correlationId. Authentication/authorization failures must not disclose resource membership or source details.
- All schemas prohibit unknown properties recursively except logical query row keys. All C# DTO records disallow unmapped members. API composition must also set required-constructor enforcement, nullable annotations and case-sensitive camelCase using the ContractJson settings.

## Endpoint inventory

All endpoints require validated bearer identity. GET `/v1/datasets` and `/v1/artifacts` return arrays. GET detail routes return single DTOs. POST `/v1/query` accepts QueryRequest. POST `/v1/artifacts` creates, PUT `/v1/artifacts/{id}` saves, POST `/v1/artifacts/{id}/publish` publishes, GET `/v1/artifacts/{id}/published` reads immutable publication, and POST `/v1/artifacts/{id}/query` executes a server-pinned component. Customer identities never choose tenant databases.

## Data source catalog (ADR-021, TASK-021)

Eight additive schemas: `admin-data-source-summary`, `admin-data-source-details`, `admin-source-secret-reference`, `admin-register-data-source`, `admin-update-data-source`, `admin-data-source-test`, `admin-view-candidate`, `admin-register-view`. They match `DataSource*`, `SourceSecretReference`, `Register*Request`, `UpdateDataSourceRequest` and `ViewCandidate` in AdminModels.cs and `admin.ts`, with examples `admin-data-source-details.json` and `admin-register-data-source.json`.

- Routes: GET/POST `/v1/admin/sources`, GET/PUT `/v1/admin/sources/{alias}`, POST `/{alias}/test`, GET `/{alias}/view-candidates`, POST `/{alias}/views`, GET `/v1/admin/source-secrets`.
- `admin-register-data-source` accepts only `alias` (`^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`), `secretReference` (`env:DRP_SOURCE_*`) and optional `importSecretReference` (`env:DRP_IMPORT_*`). Server and database names are never client input; the server reads them from the referenced connection.
- Responses never contain secret values, connection strings or secret reference names, except `admin-source-secret-reference`, which lists the names the operator assigned to the caller's tenant.
- In the Development demo the read routes serve the fixture source; write routes and `/source-secrets` return 501.
- **ADR-023 (additive):**
  - `admin-view-candidate` requires `objectType` (`view`, `table` or `procedure`). For procedures it also has `parameters` (`name` such as `@FromDate`, `dataType`).
  - `admin-register-view` accepts an optional `objectType` (default `view`) and `parameters` (`name`, `value` as text, at most 20).
  - Views in `admin-data-source-details` carry `objectType`.
  - Example: `admin-register-view.json` (procedure).
  - The route paths keep the word "view" for compatibility.
- **ADR-024 (additive):**
  - `dataset.v1` may list `parameters` (`name`, `label`, `dataType`, `defaultValue`) that viewers can change.
  - `query.v1` and `execute-artifact.v1` accept `parameters` (`name`, `value`, at most 20). The server checks them against the dataset version.
  - `admin-draft-write.v1.parameters` (`name`, `label`) chooses which parameters viewers can change.
  - `admin-approved-view-details.v1.parameters` lists a procedure's parameters with their fixed values.
  - Artifact definitions must not carry parameter values. The server rejects them even though the embedded query schema allows them.
- **ADR-025 (additive):**
  - `export-artifact.v1` accepts `parameters` (as in `query.v1`), `filters` (the viewer's cross-filter, at most 10), `pageId` and, for dashboard PDF only, `snapshot`: 1–10 `{ image, width, height }` with a base64 JPEG of at most 4 MB and 6000 px per side.
  - Dashboards now export: XLSX on the server, PDF from the snapshot. Reports keep their server PDF and XLSX and take `parameters`; `snapshot`, `pageId` and `filters` are refused for reports.
  - C# `ExportArtifactRequest` and `ExportSnapshotPage`; TypeScript `ExportOptions`, `ExportSnapshotPage`; `ReportingClient.exportArtifact(id, format, version, signal, options)`.
- **ADR-026 (additive):**
  - `auth-login`, `auth-session`, `auth-token-request`, `auth-token`, `auth-change-password` for `/v1/auth/*`. No schema carries a refresh token; it lives only in the `drp_refresh` HttpOnly cookie.
  - `admin-user`, `admin-create-user`, `admin-update-user`, `admin-created-user`, `admin-temporary-password`, `admin-access-catalog` for `/v1/admin/users*` and `/v1/admin/access-catalog`.
  - Temporary passwords appear only in `admin-created-user` and `admin-temporary-password`, once.
- **ADR-026 phase 2 (additive):**
  - `admin-api-client`, `admin-create-api-client`, `admin-update-api-client`, `admin-created-api-client`, `admin-api-client-secret` for `/v1/admin/api-clients*`. The client secret appears only in the two one-time responses.
  - `oauth-token` and `oauth-error` for the client credentials grant at `/v1/auth/token` (form body). Their property names follow RFC 6749 (`access_token`, `expires_in`, `error_description`), unlike the camelCase DRP contracts.
  - OpenAPI: `clientCredentials` OAuth2 security scheme with the five scopes; each data route lists the scope it needs; every other route is for people only. Operations are tagged `data`, `reports`, `identity` and `administration`.
  - C# `IdentityModels.cs`, TypeScript `identity.ts`; OpenAPI also documents `/.well-known/jwks.json` and `/.well-known/openid-configuration`.

## Dataset administration (TASK-005)

Eight additive `admin-*.v1.schema.json` contracts match AdminModels.cs and
TypeScript admin.ts. GET `/v1/admin/views` and `/views/{id}` expose only registered
view IDs/display fields. GET/POST `/v1/admin/datasets`, GET/PUT `/{id}` and POST
`/{id}/validate` / `/{id}/publish` handle drafts. Mutations after create require
expectedRevision; publication returns the allocated immutable version. These
routes require current SQL author permissions in addition to validated JWT.

Incomplete drafts permit empty name/grain/fields. Individual field entries must
already have a `cN` source token, nonempty logical ID/label, legal role and unique
aggregation values. Validation requires complete business metadata, logical IDs
up to 50 characters, unique bindings/labels, compatible inferred types and grain.
The 50-character semantic limit leaves space for generated aggregate aliases
within the existing Query DSL limit. No physical identifier, client data type,
SQL, tenant selector or connection string is accepted.

Examples now cover all eight admin contracts and are roundtripped by C# and
validated by JSON Schema. Draft/Validated/Published are admin dataset states;
validation failure is a structured error, without falsely persisting a successful
state. Archived datasets/access-provisioning APIs are separate backlog work.

## Verification

Run `python -m unittest discover -s tests/contracts -v` with jsonschema 4.x installed. Fixtures in examples/ cover dataset, query, both artifact kinds, mutation wrappers, result and error. examples/attacks/ contain invalid SQL, connection string, tenant override, unsupported operation, nested SQL and excess limits. Backend HTTP tests must additionally verify runtime enforcement, serialized response parity and immutable dependency behavior; schema tests alone do not prove these.

ADR-012 remains Proposed pending human approval. TASK-008 implements its
server-side pin/history semantics without changing the v1 wire contract.
Publication requires authorized compatible dataset fields and legal query
aggregations; these constraints are validated server-side rather than claiming
JSON Schema proves dataset correctness.

## Initial unpublished refinement: publication precondition

On 2026-11-03, review identified a race between GET published metadata and later component executions if another creator republishes. The initial, unreleased v1 baseline was refined openly: ExecuteArtifactRequest now requires `{componentId, expectedPublishedVersion}`. The viewer passes the publication number returned by GET. The server compares that number under the same store transaction/lock used to resolve the published definition and pins. A mismatch returns 409 `publication_conflict`; it never executes a newer publication silently. HTTP/API and client tests must cover this behavior. This changes the initial request shape before release; it is not a claim of released backward compatibility or a schema v2 migration.

Concurrency test specification: fetch publication 1, republish publication 2,
execute a component with expectedPublishedVersion 1 and receive 409 without
result rows. Execution expecting 2 succeeds with version-2 definition/pins. For
multiple widgets, a republish between calls must cause at least one conflict and
the viewer must discard the whole pending snapshot, rather than showing partial
mixed results. Reopening refreshes metadata. TASK-008 retains immutable
publication history and dataset pins; prior published definitions are internal
history, not a new public version-selection endpoint.
