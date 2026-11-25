# TASK-023 — Dataset source objects: view, table or stored procedure

**Status:** Implemented 2026-11-19, in review (requested by the owner on 2026-11-19). Decision: [ADR-023](adr/ADR-023-source-object-types.md). Evidence in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) §3.13.
**Dependencies:** TASK-021, TASK-022.
**Interface owner:** Architect (contracts, migration 009) + Backend + Frontend.
**Contract impact:** additive fields in `admin-view-candidate`, `admin-register-view` and `admin-data-source-details`; migration 009 (additive, with down script).

## Purpose

Technical users and data analysts choose whether a dataset reads from a view, a table or a stored procedure. The connection itself stays hidden in the browser.

## Scope

- Data sources → **Approve a source object**: choose View, Table or Stored procedure. The list shows objects the reader login can use. For a stored procedure, enter a fixed value for each parameter.
- The source details show the object type of each approved object.
- Query execution for tables (same as views) and stored procedures (temporary table, transaction always rolled back, row cap).
- Schema-drift evidence includes the object type and procedure parameters.

## Acceptance criteria

- [x] No connection data in any request or response (unchanged contract rules; new fields are object names, types and parameter values only).
- [x] Register requests reject unknown object types, parameters on views or tables, bad parameter names, duplicates and more than 20 parameters (smoke, contract tests).
- [x] Generated SQL for procedures uses typed parameters and integer-derived column types only; identifiers are quoted; the batch always ends in `ROLLBACK` (smoke on the compiler).
- [x] Existing view datasets keep the same schema hash (smoke).
- [x] UI: object type choice, parameter inputs, type badge; loading, empty and error states (Vitest).
- [ ] SQL suite: approve and query a table and a procedure; a procedure that inserts a row leaves no row behind; a changed procedure returns 409 — written, **not run** (needs a disposable SQL Server).
- [x] Amendment 1 (2026-11-21): a procedure that uses temporary tables is approved by one rolled-back run, its shape is stored (migration 010) and reused (smoke on shape capture and storage). Verified by hand against the owner's SQL Server 2022 in Chrome: approval, dataset publish and a published report on `dbo.rpt_TurnoverReportSts`.
- [ ] SQL suite check for amendment 1 (capture from a `#temp` procedure, immutable `ProcedureResultJson`): **not written yet**.
- [x] Amendment 2 (2026-11-22): queries arriving together share one procedure run; the published viewer no longer serializes visuals. Measured on the owner's server: 1 run instead of 4–5, dashboard open ~1.7 s instead of ~5.9 s (smoke checks; SQL suite check written, not run).

## Non-goals

Runtime parameters chosen by report users, multiple result sets, joins, table-valued functions, writing to sources.
