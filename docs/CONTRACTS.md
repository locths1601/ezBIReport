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
- Report paper sizes (2026-12-03, [ADR-036](adr/ADR-036-report-paper-sizes.md)), additive to report v2: `page.size` is `A3|A4|A5|Letter|Legal|custom`; `page.widthMm` / `page.heightMm` (integers 100–600, portrait sense, landscape swaps them) are required for `custom` and forbidden otherwise. Report v1 stays A4. PDF uses the size; Excel sets the matching paper (none for custom).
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
- `admin-data-source-summary` `kind` is only `sqlServer` and `credential` is `configured` or `missing`. The former `developmentFixture` kind and `notRequired` credential were removed with Demo mode (ADR-027, 2026-11-25); every admin route always exists and never returns 501 `capability_unavailable`.
- **ADR-023 (additive):**
  - `admin-view-candidate` requires `objectType` (`view`, `table` or `procedure`). For procedures it also has `parameters` (`name` such as `@FromDate`, `dataType`).
  - `admin-register-view` accepts an optional `objectType` (default `view`) and `parameters` (`name`, `value` as text, at most 20).
  - Views in `admin-data-source-details` carry `objectType`.
  - Example: `admin-register-view.json` (procedure).
  - The route paths keep the word "view" for compatibility.
- **Source object search (additive, 2026-12-03):**
  - POST `/v1/admin/sources/{alias}/view-candidates/search` takes `admin-view-candidate-search` (`objectType` required, optional `search` of at most 128 characters, part of `schema.object`) and returns `admin-view-candidate[]`, at most 100.
  - It is a POST because `/v1` refuses every query string. The server filters first and describes only the matching procedures, so a search stays fast on sources with thousands of procedures.
  - Studio's approve panel reads nothing until the user searches; the GET `/view-candidates` still lists everything for existing callers.
  - Example: `admin-view-candidate-search.json`.
- **ADR-037 procedure result cache (additive, 2026-12-04):**
  - `query.v1.sourceCache` (optional): `"use"` answers a stored-procedure dataset from a result cached for up to 10 minutes in the source database, or builds one; `"refresh"` always builds a new one. Omitted, the query runs live as before. Honoured by `POST /v1/query` only; artifact execution, viewers and exports ignore it, and saved reports and dashboards refuse it (400, like `parameters`).
  - `query-result.v1.dataAsOf` (optional, date-time): when the procedure ran, on a result answered from or built into the cache. Absent on live results.
  - Mirrors: both JSON Schemas, the `/v1/query` description in OpenAPI, `QueryRequest.SourceCache` / `QueryResult.DataAsOf` in `Models.cs`, `QueryRequest.sourceCache` / `SourceCacheMode` / `QueryResult.dataAsOf` in `@drp/contracts`. Examples unchanged (both fields optional); tests in `test_contracts.py` (`test_procedure_result_cache`) and the smoke suite.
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

Column cap (2026-12-02, owner request, relaxing only): a source object, a captured
procedure result, `dataset.v1.fields`, `admin-draft-write.v1.fields` and
`admin-approved-view-details.v1.fields` accept up to 200 entries (was 100). The
server constant is `SqlDatasetSchemaInspector.MaxColumns`; payloads valid before stay valid.

Examples now cover all eight admin contracts and are roundtripped by C# and
validated by JSON Schema. Draft/Validated/Published are admin dataset states;
validation failure is a structured error, without falsely persisting a successful
state. Archived datasets/access-provisioning APIs are separate backlog work.

## Embed links (ADR-028, TASK-027)

Additive. New schemas `embed-token-request.v1` (artifact, up to 10 `eq`/`in` locked filters, up to 20 locked parameters,
`allowExport` default true, `lifetimeMinutes` 5–720 default 120, `viewerLabel`), `embed-token-response.v1`
(`embedToken`, `tokenType`, `expiresAt`, `embedUrl` = `/embed/{id}`, `allowExport`) and `embed-settings.v1`
(`enabled`, `allowedOrigins`, default and maximum lifetime). Routes: `POST /v1/embed/tokens` (API clients with
`embed:issue`, `artifacts:read`, `artifacts:execute`, `datasets:read`, plus `export` for export links) and `GET /v1/embed/settings`
(people only). The API client scope enum and the OAuth `scope` pattern gain `embed:issue` (admin API client schemas
`maxItems` 5 → 6). No request carries a tenant, app or token. New error codes: `embed_scope`, `embed_disabled`,
`embed_version_changed`, `embed_filter_locked`, `embed_filter_invalid`, `embed_parameter_invalid`,
`embed_export_not_granted`, `embed_token_too_large`, `embed_parameter_locked`, `embed_client_expiring`. Mirrors: C# `IdentityModels.cs`, TS `identity.ts`,
`ReportingClient.getDataset` / `getEmbedSettings`, examples `embed-*.json`, `test_embed_contracts` and the C# parity checks.

## Public links (ADR-029, TASK-028)

Additive. Schemas `admin-public-link.v1` (never the secret), `admin-create-public-link.v1` (artifact, optional title,
`allowExport` default false, expiry, locks), `admin-created-public-link.v1` (link + `url` `/p/drpl_…`, returned once),
`public-session-request.v1` (`secret`) and `public-session.v1` (15-minute `embedToken`, `artifactId`, `title`);
`embed-settings.v1` gains required `publicLinksEnabled`. Routes `GET/POST /v1/admin/public-links`,
`POST /v1/admin/public-links/{id}/revoke` and anonymous `POST /v1/public/session`. New error codes
`public_link_unavailable`, `public_link_limit_reached`. Mirrors: C# `IdentityModels.cs`, TS `identity.ts`,
`ReportingClient.listPublicLinks/createPublicLink/revokePublicLink`, `openPublicSession`, examples, `test_public_link_contracts`.

## Data source management (ADR-031, TASK-029)

Additive. `admin-data-source-summary.v1` gains required `displayName`, `description`, `lastTest` (`{status, testedAt}`
or null) and `yourAccess` (`use` | `manage` | `all`). `admin-update-data-source.v1` keeps `enabled` and adds optional
`displayName`, `description` (empty string clears), `secretReference`, `importSecretReference`; at least one field;
never an alias, server or database. `admin-register-data-source.v1` adds optional `displayName` and `description`.
New: `admin-data-source-access.v1` (`grants` with `access` `use` | `manage`, `allSources`, `candidates`; people are
DRP users of the workspace), `admin-data-source-access-write.v1` (replaces the list, ≤ 500, each user once) and
`admin-data-source-activity.v1` (≤ 100 entries, action, actor display name, field-name detail; never secret values).
Routes: `PUT /v1/admin/sources/{alias}` now edits; `GET`/`PUT /v1/admin/sources/{alias}/access` ("All data sources"
only); `GET /v1/admin/sources/{alias}/activity` (Manage). New error code `source_target_changed` (409). Mirrors: C#
`AdminModels.cs`, TS `admin.ts`, `ReportingClient.updateDataSource/getDataSourceAccess/setDataSourceAccess/
listDataSourceActivity`, examples, `test_data_source_edit_access_and_activity`.

## Groups and preset roles (ADR-031, TASK-030)

Additive. Roles are `viewer`, `reportCreator`, `dataEngineer`, `admin`. `admin-user.v1` gains required `role` (a
preset or `custom` for older flag combinations), `groups` (`id`, `name`, `role`, `enabled`) and read-only `effective`
(`isAdmin`, `canCreateReports`, `author`, `datasets`, `artifacts`: own ∪ enabled groups). `admin-update-user.v1`
accepts optional `role`, which sets the flags from the preset (`author.manageSources` kept for `dataEngineer`).
New `admin-group.v1` (`id`, `name`, `description`, `role`, `enabled`, `members`, `datasets`, `artifacts`, `sources`)
and `admin-group-write.v1` (`memberIds` of DRP users, grants, `sources` with `use` | `manage`).
`admin-access-catalog.v1` gains `sources` (`alias`, `name`); `admin-data-source-access.v1` gains read-only `groups`.
Routes `GET`/`POST /v1/admin/groups`, `PUT`/`DELETE /v1/admin/groups/{id}` (administrators, people only).
Error codes `group_name_taken`, `group_limit_reached`; `cannot_lock_out_self` now also covers groups.
Mirrors: C# `IdentityModels.cs`, `AdminModels.cs`, TS `identity.ts`, `admin.ts`, `ReportingClient.listGroups/
createGroup/updateGroup/deleteGroup` and `updateUser` (`role`), examples, `test_groups_and_roles`.

## Shared accounts (ADR-032 D4, TASK-031)

- `admin-user.v1`: new required `accountShared` (boolean). It is true when the account also has an enabled membership in another tenant/app. Which workspace is never disclosed.
- `PUT /v1/admin/users/{id}`, `POST …/reset-password` and `POST …/unlock` return 409 `account_shared` for such an account when the call would change its password, lock, display name or e-mail. Role, groups, grants and "enabled in this workspace" still work.
- The operator resets any account with `Reporting.Migrations reset-password <loginName>`.

## Platform administration (ADR-032, TASK-032)

- **Session:** `auth-session.v1` gains required `isPlatformAdmin`. `POST /v1/auth/platform-token` → `auth-platform-token.v1` (no workspace).
- **Platform routes (tag `platform`):**
  - `platform-workspace-list.v1` / `platform-workspace.v1`, which carry counts only;
  - `platform-create-workspace.v1` → `platform-created-workspace.v1` (temporary password once, only for a new account);
  - `platform-update-workspace.v1`, `platform-workspace-admin.v1`, `platform-account.v1` and `platform-update-account.v1`.
- **Exact login name:** `login-name-request.v1` is used for adding an administrator or an existing account, and for looking up an account.
- **Existing accounts:** `POST /v1/admin/users/existing` adds an existing account to the caller's workspace.
- **Rules:** additive changes only. Requests reject unknown fields, so a tenant, connection string or password cannot be sent.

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
