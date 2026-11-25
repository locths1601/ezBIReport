# UI ↔ Backend / Dataset Contracts — Proposed Gaps

**WARNING:** This is a design proposal. The starter currently has `/v1/datasets`, `/v1/query` and artifact routes; inspect actual current checkout before adding endpoints. Any API/DTO/DB change requires Contract Owner, ADR and tests.

## Resource concepts

| Entity | Purpose | Required properties (conceptual) |
|---|---|---|
| DataSourceAlias | Server-side tenant-scoped reference to approved SQL connection OR Excel ingestion source | `id`, `tenantScope`, `type`, `displayName`, `status`, `secretRef` **server-only** |
| Dataset | Business-friendly published/draft dataset definition | `id`, `displayName`, `description`, `sourceAliasId`, `grain`, `state`, `versions` |
| DatasetVersion | Immutable publish snapshot of metadata and source binding | `datasetId`, `version`, `fields`, `publishedAt`, `validation` |
| DatasetGrant | Permission for workspace/user/group to browse/query | scope, subject, resource, rights |
| Artifact | Report/dashboard definitions | `id`, `kind`, `draftVersion`, `publishedVersion`, `datasetVersionBindings` |

## Suggested endpoints (do not implement blindly)

| Method | Proposed path | Role | Notes |
|---|---|---|---|
| GET | `/v1/data-sources` | DE | Aliases only, **not** secrets; paginated |
| POST | `/v1/data-sources` | privileged DE/operator | Only server-approved alias descriptors; no arbitrary customer SQL |
| POST | `/v1/data-sources/{id}/test` | DE/operator | Sanitized result, rate limit, correlation ID |
| GET | `/v1/datasets` | creator/viewer/DE | Return **published + granted** by default for customers |
| GET | `/v1/datasets/{id}` | granted | Field metadata and published version |
| POST | `/v1/datasets/drafts` | DE | Draft with approved view/snapshot binding |
| POST | `/v1/datasets/{id}/validate` | DE | Field types, grain, permitted agg, row limits |
| POST | `/v1/datasets/{id}/publish` | DE | Immutable version + concurrency guard |
| POST | `/v1/excel-imports` | DE | Upload session / validate file limits / tenant-controlled staging |
| POST | `/v1/excel-imports/{id}/commit` | DE | Materialize typed SQL snapshot; async job if large |
| POST | `/v1/query` | granted customer | Existing query DSL, no raw SQL |
| GET/POST | `/v1/artifacts` | granted | Preserve existing API and versioning |

## Backend prerequisites for UI

1. **Tenant resolution:** server derives effective tenant/app from validated auth & enrollment; client does not select arbitrary customer DB or bypass grants.
2. **SQL source:** approved views only; metadata inspection is server-side and bounded; queries run on least-privilege read-only account.
3. **Excel:** upload to quarantined/staging path; validate content, types, quotas and malicious external-link/formula risks; publish a typed tenant SQL snapshot. No browser-side Excel query engine.
4. **Dataset version:** published version immutable; artifact publishes pin dataset version. Drift/missing field must surface as repair action.
5. **Observability:** correlation IDs and sanitized error taxonomy support UI recovery without leaking internals.
6. **Demo:** development mock catalog is explicit and never acts as production fallback.

## Dependency sequencing

- UX-001 generic request incident can be worked independently once failing request identified.
- UX-002 source management depends on `TASK-003` auth and `TASK-004/005` dataset/metadata API.
- UX-003 dataset catalog depends on `TASK-004/005` and grants.
- UX-004/005 toolbox + field binding can use contract fixtures in parallel, but real query/preview depends on `TASK-006`.
- UX-006 onboarding can begin with client-side demo flows but cannot mark P0 complete without real role/permitted data states.

## Open product decisions (do not invent)

- Who creates source aliases: Data Engineer or platform operator? Default: DE can view/test; privileged operator provisions credentials.
- Excel file limits, max sheets/rows and snapshot retention are policy values to be approved (not guessed).
- Language/locale: current UI English; determine whether Vietnamese should be default or an i18n option.
- Whether source alias creation is part of MVP for self-hosting or pre-provisioned config. Keep backend policy flexible and visible to DE.
