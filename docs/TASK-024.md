# TASK-024 — Procedure parameters chosen by report viewers

- Decision: [ADR-024](adr/ADR-024-runtime-procedure-parameters.md). Priority P0. Owner: Architect + Backend + Frontend.
- Depends on: TASK-023 (procedure sources, amendment 2 batching).

## Purpose

Let viewers of a report or dashboard built on a stored procedure pick parameter values, such as a period, and refresh the data with them. The procedure runs at query time with those values.

## Scope

- **Contracts (additive):**
  - `dataset.v1.parameters`, `query.v1.parameters` and `execute-artifact.v1.parameters`.
  - `admin-draft-write.v1.parameters` and `admin-approved-view-details.v1.parameters`.
  - Matching C# and TypeScript types.
- **Server:**
  - Validation of names, types and counts.
  - Effective values over the approved defaults.
  - Batching key includes the values.
  - Evidence checked with the defaults.
  - Artifacts cannot store values.
  - Published definitions list the chosen parameters, with labels and defaults.
- **Data Engineer:** the "Parameters viewers can change" section, with a checkbox and a label per procedure parameter.
- **Studio and published viewer:**
  - One parameter bar with typed inputs, Apply and Reset.
  - Every visual re-runs with the chosen values.
  - Cross-filters and drill-downs keep them.
- **Library:** published reports and dashboards get an **Edit** button. Before this, a published artifact could not be reopened to republish it on a newer dataset version.

## Acceptance criteria

- [x] Values for undeclared parameters, duplicates, more than 20 values, wrong types and control characters are rejected with 400 (smoke, contract tests).
- [x] Values are bound as typed SQL parameters, never inlined (smoke).
- [x] Definitions and drafts without parameters serialize exactly as before, so existing hashes are unchanged (smoke).
- [x] Published dataset evidence still matches when parameters are declared (smoke on draft reconstruction; verified on the owner's SQL Server).
- [x] Saved artifacts cannot store parameter values (smoke).
- [x] UI: parameter bar defaults, Apply/Reset, invalid values block Apply, client sends values only when chosen (Vitest).
- [x] On the owner's SQL Server:
  - Dataset `hr.turnover` v3 publishes with "Từ năm" and "Đến năm".
  - In Studio, 2026–2026 shows 263 leavers.
  - In the published viewer, 2025–2025 shows 4 leavers.
  - 5 visuals ran the procedure once (DMV).
- [ ] SQL suite check for a runtime value on a procedure dataset: **not written yet**.

## Non-goals

Saved values per dashboard or per user, lists of allowed values, parameters on views or tables, and passing values to exports (ADR-025).
