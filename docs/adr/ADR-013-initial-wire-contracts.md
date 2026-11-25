# ADR-013 — Initial greenfield v1 wire contracts

- Status: Proposed technical baseline, implemented for Sprint 0 review
- Date: 2026-11-03 (Asia/Bangkok)
- Owner: Architect Agent

## Context

The supplied workspace contained documentation only, with no starter source, DTOs, schemas, examples or migrations. The Product Owner subsequently authorized building new code. These contracts establish the initial baseline; they do not assert compatibility with an unavailable starter v0.1.

## Decision

Use numeric `schemaVersion: 1`, camelCase JSON, strict unknown-property rejection, and an OpenAPI 3.1 description backed by Draft 2020-12 schemas. Customer dataset responses contain only approved logical field metadata, description and grain. Physical source aliases, schema/object names, SQL columns, credentials, policy objects and tenant routing belong to internal server models. Browser requests carry no tenant, SQL or connection string.

Artifacts use report/dashboard discrimination. A report has A4 page settings and table components; a dashboard has typed widgets and integer grid layout. Version pinning is internal as proposed in ADR-012. Definitions contain query DSL, never executable expressions. Initial bounds: query limit 1–500, at most 50 dimensions/measures/filters/sorts, at most 100 values per IN filter and at most 20 components/widgets. Backend semantic validation must enforce the same constraints and field/type permissions.

## Tradeoffs and review

C# uses a unified ArtifactDefinition record; server validators enforce the same union as JSON Schema/TypeScript. Enum wire values use strings with semantic validation. System.Text.Json must reject unmapped properties and missing required constructor arguments, respect nullable annotations, and use case-sensitive camelCase properties. This avoids C# enum default handling silently accepting unknown values. Contract parity tests cover fixtures; HTTP semantic tests remain required.

No existing migration or compatibility data is present. There is no destructive migration. Existing documentation descriptions of the unavailable starter are historical context; this initial customer DTO intentionally excludes the described internal `source`/`column` fields. Future breaking changes require a new schema version and migration ADR. This baseline requires human technical/security review before acceptance.

## Unpublished baseline refinement — publication precondition

On 2026-11-03 the Orchestrator authorized a narrow refinement after review found a metadata/component execution race during concurrent republish. ExecuteArtifactRequest changed from `{componentId}` to required `{componentId, expectedPublishedVersion}` with an integer publication number of at least 1. No released consumers exist. JSON Schema, C# DTO, TypeScript, examples, API, SDK and tests must change together; the shape change is documented explicitly here instead of introducing a misleading v2 of an unreleased baseline.

The server must compare the expected publication with its latest publication under the same lock/transaction as component/pin resolution and execution. Mismatch returns 409 publication_conflict with no rows. SDK viewers pass the version read from metadata, and discard the entire result snapshot if any widget execution conflicts. This is optimistic publication consistency; it does not implement retained immutable history or selecting prior publications. TASK-008 still owns that persistence. Query caps remain at most 50 dimensions/measures/filters/sorts and 500 result rows.
