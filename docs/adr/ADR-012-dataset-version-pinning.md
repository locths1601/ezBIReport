# ADR-012 — Immutable dataset dependencies at publication

- Status: Proposed — pending Product Owner review
- Date: 2026-11-03 (Asia/Bangkok)
- Owner: Architect Agent

## Context

Query v1 carries datasetId without a version. Published reports must remain reproducible when a new dataset version is published. Version pinning does not grant access permanently.

## Proposed decision

Draft previews resolve the latest authorized published dataset version. Publication validates every query, component identity and grant, then atomically writes the immutable ArtifactVersion definition and its ArtifactVersionDependencies. Each dependency identifies tenant, artifact version, component/widget ID, dataset ID and exact dataset version. All keys/foreign keys must prevent cross-tenant references. No published execution resolves "latest".

Execution resolves the requested published version and its dependencies entirely on the server, then rechecks current tenant/application enrollment, artifact permissions, dataset/field grants and current policy. Query overrides are not accepted by the published-execution endpoint; its body contains componentId and expectedPublishedVersion, a required precondition checked atomically with component/pin resolution. A stale publication precondition returns 409 without data. A removed grant denies execution even for an existing pin. Missing, incompatible or retired dependencies block execution; no fallback version is permitted. Concurrency publication requires expectedRevision; a failed dependency write must leave no partially published artifact.

Retention must preserve a referenced dataset version and underlying approved view/snapshot semantics. Deprecation hides versions from new designs while existing pins may remain executable under current permissions. Retirement with dependencies must be explicitly reviewed and either rejected or place dependent artifacts into a blocked state with a controlled error. Source changes cannot mutate the physical meaning of a published dataset version. Do not connect production data before retention and source-change controls are defined.

## Alternatives

Adding datasetVersion to v1 would silently change the baseline; introducing v2 is unnecessary for internal execution pins. Client-supplied versions are also insufficient for authorization and server-owned reproducibility. Server dependency metadata is preferred, with v2 reserved for future user-facing version-selection requirements.

## Migration and test specification

TASK-004/008 must create non-destructive dependency storage and unique keys in a reviewed migration with rollback strategy. In-memory Sprint 0 storage demonstrates behavior but is not durable metadata storage. Legacy unpinned publications must be explicitly migrated with reviewed version resolution or blocked, never inferred at read time.

Required regression: publish a report against dataset v1; publish dataset v2 with changed data; draft preview sees v2 while existing published execution still uses v1. Revoke v1 dataset grant and execution fails. Delete/retire v1 and execution fails closed. Tenant A cannot execute B's publication or component. Publish with stale revision returns conflict. Concurrent publication must not mix dependency versions. Add a fault-injection integration test proving rollback on dependency persistence failure when SQL storage is implemented.

Approval is not implied by implementation. PO/security review and SQL integration evidence are outstanding.
