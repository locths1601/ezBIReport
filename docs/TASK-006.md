# TASK-006 — Validated SQL query service

- Status: Review — implementation and local SQL integration pass; human security
  review and PO acceptance remain pending.
- Priority: P0; Depends on: TASK-002, TASK-003, TASK-004.
- Story: US-QUERY-01, US-QUERY-02.
- Scope: compile the existing v1 query DSL against published SQL datasets without
  changing public contracts or accepting browser-supplied SQL, identifiers,
  tenant IDs or connection details.

## Plan and acceptance

1. Apply shared semantic validation to fields, dimensions, measures, filters,
   sort outputs, types, operators, nulls and limits.
2. Compile only server-approved object/column metadata; quote identifiers and
   bind filter values with SQL parameters of the corresponding types.
3. Before execution, re-resolve the current dataset query grant, tenant-owned
   source and published approval/schema evidence. Reject missing or changed
   evidence without falling back to Demo data.
4. Execute against the server-resolved tenant database with cancellation,
   command timeout, concurrency limits, capped rows/cell/result size and typed
   output. Preserve Demo-mode behavior.
5. Add compiler, SQL integration and HTTP regressions; document migration and
   verification boundaries.

- [x] Query DSL has bounded semantic validation and typed filter values.
- [x] SQL compiler uses metadata-only identifiers, quoted names and parameters.
- [x] SQL executor rechecks query authorization and published schema evidence.
- [x] SQL-mode `/v1/query` is wired without changing the public request/response
      contract or Demo-mode execution.
- [x] Smoke tests cover parameterization, quoting, limit+1, typed values and
      integer aggregate result typing.
- [x] Run the isolated SQL integration suite, including A/B tenant execution,
      source drift and runtime fingerprint visibility.
- [ ] Human security review of migration 003 and PO acceptance.

## Limits and migration

Query DSL limit is 500 rows; execution requests one extra row to set `hasMore`.
SQL command timeout is 1–30 seconds (default 10); concurrency defaults to four
running queries per tenant. Returned string cells are limited to 16,384
characters and the result to 4 MiB. No result cache or arbitrary SQL is added.

Migration 003 is an additive, reversible metadata-database permission change.
It grants `drp_runtime` database-level `VIEW DEFINITION` so API startup can
verify the complete fingerprint, including permissions assigned to
`drp_dataset_author`. It grants neither table-data access nor writes. This
permission exposes object definitions and requires human security review; see
[ADR-015](adr/ADR-015-runtime-fingerprint-visibility.md). No tenant/customer
database is migrated by this ticket.

No public JSON Schema, OpenAPI, C# DTO or TypeScript contract changes.

## Verification

Exact commands and outcomes, including the SQL integration blocker, are recorded
in [TASK-006-EXECUTION.md](TASK-006-EXECUTION.md). The ticket is not Verified or
Done until the real SQL suite and required human reviews pass.
