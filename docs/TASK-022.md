# TASK-022 — Server-local connections file for SQL Server sources

**Status:** Implemented 2026-11-19, in review (requested by the owner on 2026-11-19). Decision: [ADR-022](adr/ADR-022-connections-file.md). Evidence in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) §3.12.
**Dependencies:** TASK-021 (Data sources screen).
**Interface owner:** Backend.
**Contract impact:** none. Wire schemas, OpenAPI, C# and TypeScript contracts are unchanged; the file feeds the existing `env:DRP_SOURCE_*` / `env:DRP_IMPORT_*` references.

## Purpose

An operator adds a SQL Server connection by adding one entry to `connections.json` on the API server, instead of setting environment variables and tenant assignments and restarting the API.

## Scope

- `connections.json` in the API content root, or the path in `ConnectionsFile:Path` (SQL Server store mode only).
- Each entry has `name`, `tenantId`, `connectionString` and optional `importConnectionString`. It provides the references `env:DRP_SOURCE_<name>` / `env:DRP_IMPORT_<name>` and assigns them to its tenant.
- Edits are applied without a restart. An invalid edit keeps the last valid connections and logs a warning without content.
- `connections.example.json` template; `.gitignore` entry; excluded from build and publish output.

## Acceptance criteria

- [x] A new entry appears in **Register connection** for its tenant without restarting the API (smoke: reload check).
- [x] An entry cannot be assigned to two tenants. An edit that conflicts with `SourceSecrets:Assignments` is refused (smoke).
- [x] Validation errors and warnings never contain a connection string or password (smoke, with a marker secret).
- [x] Unknown or missing references still fail closed with `503 source_unavailable` (smoke).
- [x] An environment variable wins over a file entry; existing environment-based deployments work unchanged (smoke).
- [x] The file is git-ignored and not copied to build or publish output; the checked-in example holds no password (smoke).
- [ ] End-to-end through a real SQL Server — **not run** (needs a disposable instance).

## Non-goals

Encrypting the file, Key Vault adapters, typing connections in the browser, removing registered sources when an entry is deleted.
