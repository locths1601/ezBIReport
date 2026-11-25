# TASK-008 — Persisted, versioned artifacts

- Status: Implementation and focused checks are in progress; isolated SQL
  integration and human acceptance are still required.
- Priority: P0; Depends on: TASK-002, TASK-004, TASK-006.
- Scope: SQL-mode artifact drafts, optimistic revisions, immutable publication
  history, dataset-version pins, and execution under current authorization.
- Contract decision: retain artifact v1 wire shapes; dataset pins are persisted
  server-side as described by ADR-012. ADR-012 remains subject to human approval.

## Implementation

1. SQL metadata migration 005 adds tenant/app-scoped `Artifacts`,
   `ArtifactGrants`, immutable `ArtifactVersions`, and immutable
   `ArtifactVersionDatasetPins`.
2. The owner membership receives read/edit/publish/execute access when creating
   an artifact. Additional access is only honored through an enabled server-side
   `ArtifactGrants` row. There is no browser grant-management endpoint in this
   ticket; an operator must provision additional grants.
3. Every create/save/publish resolves the active membership and rechecks dataset
   query grants. Saves compare the expected revision under a serializable
   transaction. Publication validates every query against current authorized
   dataset metadata, inserts the immutable definition and version pins, and
   advances the draft revision atomically.
4. Execution requires the expected published version, an active artifact
   execute grant, current dataset query grants, and the exact pinned dataset
   version/hash. A stale publication returns 409. It never silently rebinds to
   the latest dataset version.
5. SQL catalog lookup for a pin may resolve an older `Deprecated` version, but
   normal catalog discovery continues to expose only the latest `Published`
   version. Retired, disabled, missing, or incompatible dependencies fail
   closed.
6. API v1 request/response shapes are unchanged. Development mode continues to
   use its explicitly non-durable fixture store.

## Migration fingerprint correction

The v4 filtered unique index on `TenantDataSources.ImportSecretReference` was
not fingerprinting `sys.indexes.filter_definition`. Consequently, an altered
index predicate could evade schema-drift detection. Migration 005 retains the
old fingerprint for installed versions 1–4, validates the required v4 predicate
before upgrading, and switches the v5 fingerprint to
`schema-fingerprint.v2.sql`, which includes index predicates. SQL regression
tests cover both upgrade refusal and post-upgrade drift. The diagnosis is
source-verified; it is not yet executed against SQL Server in this environment.

## Verification gates

- [x] Build API and SQL test projects (0 warnings, 0 errors).
- [ ] Run artifact SQL integration checks for persistence, revision conflict,
  immutable history, exact dataset pin, current grants, and tenant boundaries.
- [ ] Run migration upgrade, rollback-empty, checksum and filtered-index drift
  checks against a dedicated isolated SQL Server.
- [x] Run existing Development smoke/auth suites, contract tests, TypeScript
  typecheck, and frontend unit tests.
- [ ] Human security and ADR-012 review; operator procedure for grant provisioning.

No SQL migration should be run against a customer or shared application database.
