# ADR-015 — Approved SQL View discovery, validation and publication

- Status: Proposed technical implementation; human review pending
- Date: 2026-11-03 (Asia/Bangkok)
- Scope: TASK-005; additive admin API and metadata migration 002
- Owners: Architect (contracts/migration), Backend (authoring service), Orchestrator (ports/API), Frontend (admin UI)

## Context

The Product Owner explicitly requested the next dataset-authoring slice. TASK-004 establishes trusted catalog/membership/source routing, but customer reporting must remain no-SQL. Data Engineers need permission-scoped discovery and publication against operator-approved views without transmitting physical source bindings from the browser.

## Admin contracts and API

The new v1 admin paths are additive; customer catalog/query/artifact contracts do not change. GET `/v1/admin/views` returns approved view summaries; GET `/v1/admin/views/{id}` returns display metadata and supported discovered fields. View IDs are opaque GUIDs. Source fields are opaque `c{column_id}` identifiers; schema/object/column bindings and datasource aliases never appear in draft requests. Discovered type/nullability are server inferred and cannot be supplied by a draft author.

GET/POST `/v1/admin/datasets`, GET/PUT `/v1/admin/datasets/{id}` and POST `.../{id}/validate` / `.../{id}/publish` implement list/create/read/save/validate/publish. Create returns 201; other successful operations return 200. Draft mutations use expectedRevision, with stale state returning 409. Draft statuses are capitalized Draft/Validated/Published (distinct from customer artifact lowercase statuses). Drafts may have an empty grain during editing; successful validation/publication requires DE-approved nonempty grain, legal unique fields/aggregations and supported schema. Fields never contain user SQL, physical names, connection strings, tenant overrides or arbitrary expressions.

Contracts are synchronized in AdminModels.cs, TypeScript admin.ts, eight strict Draft 2020-12 schemas and additive OpenAPI paths. All fields are required except that publishedVersion is explicitly nullable; unknown nested fields and client-supplied types/source binding are rejected. DatasetDraftWrite contains datasetId, approvedViewId, display name/description/grain and DraftFieldInput entries; every input field binds a sourceFieldId to a logical field definition.

Incomplete drafts may also have an empty name and no selected fields; validation
requires a nonempty trimmed name, grain and legal field selections. Individual
field entries must already obey the wire shape (column token, nonempty ID/label,
role and unique aggregation enum values). This clarifies the initial unreleased
admin contract; existing customer contracts are unchanged.

Publication records schema evidence at validation/publication time; it does not
freeze business rows or prevent a database operator altering a view later.
TASK-006 must verify approved source compatibility before executing queries.

## Metadata migration 002

Five additive tables preserve tenant/application-scoped foreign keys: DatasetAuthorPermissions (per-member discover/manage/publish capabilities), ApprovedViews (operator-registered source target), DatasetDrafts (revision/state/private validation hash), PublishedDatasetValidations (immutable published schema evidence) and DatasetAdminAudit (metadata-only actor/action/revision timestamps). Registry/permission writes remain operator-controlled; no API accepts source aliases or SQL identifiers to create approvals.

The drp_dataset_author database role can read metadata and insert/update drafts, insert dataset headers/versions, insert published validation evidence and append audit entries. It cannot change memberships, grants, approvals, published definitions or audit rows. The runtime read role gains SELECT for the five new tables. Roles require metadata visibility for schema integrity checks; they receive no arbitrary SQL execution privilege. Application authorization must still check the authenticated membership's current author capability on every operation; database roles do not replace tenant/app policy.

Published validation records reject update/delete. An approved target referenced by published evidence cannot be changed or deleted; disabling remains available for revoke. DatasetVersion immutability from 001 remains intact. Physical source/schema changes are detected by validation hashes at publication; publication must recheck approval, permission, revision, live discovered schema and exact draft definition under a transaction, and publish the dataset version, validation evidence, draft revision/state and audit atomically. A new version does not mutate prior published definitions. Full artifact dependency retention remains TASK-008/ADR-012.

Audit entries contain tenant/app, subject identifier, action, draft/dataset IDs, revision and timestamp only. They must not include customer rows, raw SQL, column values, tokens, connection strings or secret references. SQL discovery is limited to metadata on the approved server-controlled view; unsupported types, missing views, source failures and schema drift fail closed with safe structured errors.

## Upgrade, checksums and rollback

Migration 001 bytes and prior ledger row remain unchanged. The runner defaults ApplyAsync to latest version 2; ApplyToVersionAsync can explicitly provision a version-1 test fixture for upgrade evidence. It verifies the exact existing script hashes and the installed version's structural fingerprint before applying 002. A frozen version-1 fingerprint query preserves the prior algorithm. Latest fingerprint extends only with entries for the new author role/permissions when present, so running the old schema produces identical fingerprint lines.

The ledger is contiguous (1,2); each row retains its own embedded script hash and post-migration structural hash. Current API startup requires both known scripts and compares current schema against the latest row. It never applies migrations. Partial upgrades, unknown versions, modified scripts and structural/permission drift refuse. Upgrade must preserve existing tenant/enrollment/grant/dataset data.

`rollback-empty` remains deliberately strict: all thirteen data tables must be empty, then rollback 002 and verify restoration of the original version-1 structure before rolling back 001, within one transaction. No force or database-drop option exists. A populated production metadata database requires a reviewed forward correction/recovery plan. Test databases and tenant fixtures are newly created ticket-owned resources; no existing customer migration is authorized.

## Verification and remaining gates

Contract tests must reject injected SQL/source/tenant/type fields and missing or stale revisions, while roundtripping valid draft/discovery/publication responses. SQL/API tests must cover capability matrix, tenant/app ID guessing, source schema change between validation/publication, immutable old version, atomic rollback, audit content and v1→v2 upgrade with data preservation. Run real browser coverage for approved view→draft→validate→publish→customer catalog.

This ADR records the implementation boundary and review requirements, not PO approval or production certification. Excel import, freeform SQL, source registration UI, query compilation, arbitrary joins/formulas, artifact migration and production deployment remain out of scope.
