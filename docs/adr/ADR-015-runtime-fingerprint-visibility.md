# ADR-015 — Runtime visibility for metadata permission fingerprints

- Status: Proposed technical implementation — human security review pending
- Owner: Architect / Backend
- Scope: TASK-006; no public wire contract change

## Context

The metadata startup check fingerprints permissions granted to both
`drp_runtime` and `drp_dataset_author`. SQL Server limits catalog visibility for
the runtime database principal, so it could not see the author-role permission
rows and computed an incomplete fingerprint. Omitting author permissions from
the check would weaken integrity verification; adding the runtime user to the
author role would grant metadata writes.

## Decision

Add migration 003, which grants database-level `VIEW DEFINITION` to
`drp_runtime` in the dedicated DRP metadata database. Keep the complete
permission fingerprint and the existing explicit data grants. The migration is
reversible with `REVOKE VIEW DEFINITION`.

## Security impact and alternatives

`VIEW DEFINITION` does not grant table data access, writes, schema changes or
execution. It does make database object definitions visible to the runtime
principal. The metadata database must remain dedicated to DRP; the migration
runner already rejects unrelated application objects during initial install.
The SQL integration test must prove both complete fingerprint visibility and
absence of runtime write/DDL permission.

Alternatives were to ignore author-role grants in runtime verification (rejected
because it weakens drift detection), grant runtime membership in the author
role (rejected because it grants writes), or add a narrowly signed module for
fingerprint reads (deferred as a more complex alternative if database-wide
definition visibility is not acceptable).

Human security approval is required before production migration/deployment.
