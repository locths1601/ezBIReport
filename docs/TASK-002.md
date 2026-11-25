# TASK-002 — Contract integrity and immutable dataset version pinning

- **Epic:** Contracts · **Priority:** P0 · **Size:** M
- **Owner Agent:** Architect · **Reviewer:** Backend Lead + Frontend Lead
- **Depends on:** TASK-001 baseline audit
- **PRD links:** US-DSET-01, US-QUERY-01, US-REPORT-02
- **Status:** Review — initial v1 schemas/DTOs/OpenAPI, parity checks and pinning ADR implemented; human ADR approval pending. See [Sprint evidence](SPRINT-0-EXECUTION.md).

## Problem

Starter JSON Schema v1 supports dataset `version` but QueryRequest uses only `datasetId`, and published artifact schema does not pin dataset versions. DTOs in TS/C#/OpenAPI may drift. Need an explicit decision to keep published reports reproducible.

## Scope

1. Compare JSON Schema, C# DTOs, TS types, OpenAPI, examples and existing API behavior; produce parity matrix.
2. Propose ADR for version resolution: current-version for draft preview vs immutable pins for published artifact execution, plus migration/retention rules.
3. Choose whether pins live in server-only ArtifactVersion dependency table (preferred default) or new contract v2; document backwards compatibility.
4. Add schema example validation, invalid payload tests, response parity checks; don't silently edit v1 wire shape.
5. Define `DatasetDefinition` metadata `grain` and publication validation roadmap if needed, with ADR first.

## Acceptance criteria

- [ ] All existing example JSONs validate against appropriate v1 schemas.
- [ ] Catalog/query/artifact DTO parity report has zero unresolved P0 mismatches OR explicit migration tickets.
- [ ] Immutable artifact dependency/pinning design approved and has at least one contract/integration test specification.
- [ ] Example attack payloads (`sql`, `connectionString`, tenant override, unsupported operation) rejected at schema or semantic validation.
- [ ] Source binding is not exposed in customer public dataset response; server-only/internal DTO documented.

## Non-goals

- Implement production SQL repositories, design a full semantic-model graph, add arbitrary formula DSL.

## Handoff

Deliver: ADR, updated schema tests/examples/docs, diff, migration implications, unblock list for TASK-004/TASK-008.
