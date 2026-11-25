# TASK-021 — Data sources screen: connections, approved views and datasets per source

**Status:** Implemented 2026-11-19, in review (requested by the owner on 2026-11-19). Decision: [ADR-021](adr/ADR-021-data-source-catalog-ui.md). Evidence in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) §3.10.
**Dependencies:** TASK-005 (approved views), TASK-007 (Excel import), UX-002.
**Interface owner:** Architect (contracts, migration 008) + Backend + Frontend.
**Contract impact:** additive admin endpoints and schemas; migration 008 (additive, with down script).

## Purpose

A Data Engineer manages data source connections and sees the datasets of each source on screen, instead of operator SQL scripts, JSON fixtures or hard-coded values.

## Scope

- Data sources menu in the Studio app: list (search, status, credential state, view and dataset counts), details (approved views with their drafts and published datasets), test connection, enable/disable.
- Register a connection: alias + a secret reference assigned to the tenant; server and database are read on the server.
- Register an approved view from the schema-bound views of a source.
- "New dataset from this view" opens the Data Engineer workspace with the view selected.

## Acceptance criteria

- [x] No credential, connection string or secret value in any request, response, log or fixture; the register request has no server or database field (contract tests reject them).
- [x] Tenant isolation: a tenant sees only its own sources and only the secret references assigned to it; an unknown or foreign alias returns 404 (smoke suite).
- [x] Manage actions need `CanManageSources`; read actions need `CanDiscover`.
- [x] Loading, empty, error and "not available in the demo" states in the UI (Vitest).
- [x] Contract parity across JSON Schema, OpenAPI, C#, TypeScript.
- [ ] SQL suite checks for migration 008 and `SqlDataSourceAdminService` on a disposable SQL Server — **not run** (needs `DRP_SQL_TEST_ADMIN_CONNECTION`).

## Non-goals

Typing credentials in the browser, Key Vault, deleting or retargeting sources, table browsing, scheduled health checks.
