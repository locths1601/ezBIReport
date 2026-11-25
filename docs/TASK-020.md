# TASK-020 — Analysis features: time grain, Top N, count distinct, drill-down, filters pane, pages (step C)

**Status:** Implemented 2026-11-15, in review (approved by the owner/PO on 2026-11-15). Decision: [ADR-019](adr/ADR-019-analysis-features.md). Evidence in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) §3.8.
**Dependencies:** TASK-019 (dashboard v2 with `pages` and `encoding.category`).
**Interface owner:** Architect (contracts) + Backend (query compiler).
**Contract impact:** additive changes to `query.v1` (new optional properties, so existing queries keep their meaning) and use of `pages` / filters in dashboard v2. Compiler change in `Reporting.Query` with typed SQL only. No SQL migration.

## Purpose

Power BI users group dates by year, quarter, month or day, show the top 10 items, count distinct customers, drill from year to month, and filter a visual, a page or the whole report from a Filters pane. DRP cannot do any of these today.

## Contract design (to be finalised in an ADR before code)

- `query.v1` additions (optional, so `schemaVersion` stays 1 and old queries are unchanged):
  - `timeGrains`: a map from a selected `date` dimension to `year | quarter | month | week | day` (decided in ADR-019 instead of object dimensions, so `dimensions` stays a list of field ids). The output column keeps the field id; values are period starts.
  - Aggregation `countDistinct`, allowed only when the dataset field lists it in `allowedAggregations` (Data Engineer opt-in).
  - `topN`: `{ by: <measure output id>, n: 1..100, direction: 'top' | 'bottom' }`, applied after aggregation.
- Compiler: time grain compiles to fixed T-SQL expressions chosen by enum (`DATEFROMPARTS(YEAR(x), …)`), never string concatenation of user input. Top N compiles to `TOP (@n)` with ordering by the measure. `countDistinct` compiles to `COUNT(DISTINCT col)`.
- `dataset.v1`: `allowedAggregations` may contain `countDistinct`. (Per-field allowed grains were dropped in ADR-019: every date dimension accepts every grain.)
- Dashboard v2:
  - Filters at three levels: `filters` on the definition (all pages), on each page, and on each widget. Each filter uses the `query.v1` filter shape and is validated against the pinned dataset on publish and execute.
  - `execute-artifact.v1` gains `drill`: `{ path }` with one value per level above the requested one (ADR-019). The level fields come from the pinned `encoding.drillLevels`, so clients cannot send fields or dimensions. The server rebuilds the widget query (next level + equality or date-range filters on the path).

## UI scope

- Build tab: per-date-field grain picker and a date hierarchy in the Data pane (Year › Quarter › Month › Day).
- Visual header: drill up, drill down (click a point), expand to next level; breadcrumb of the drill path.
- Format/Build: Top N and sort by.
- Filters pane: "Filters on this visual", "Filters on this page", "Filters on all pages" with field, condition and value. (Viewer editing of saved filters and author locks are not in this ticket.)
- Page tabs under the canvas: add, rename, duplicate, reorder, delete; the viewer shows the same tabs.

## Acceptance criteria

- [x] Contract parity across JSON Schema, OpenAPI, C#, TypeScript; contract tests for every new property, including rejections (grain on a non-date field, `countDistinct` not allowed by the dataset, Top N on an unknown output).
- [x] Compiler golden tests for each grain, Top N and count distinct. **Not done:** SQL suite tests on a disposable SQL Server instance (needs `DRP_SQL_TEST_ADMIN_CONNECTION`).
- [x] Drill requests are rebuilt on the server; a client cannot add a dimension or field that is not in the widget's category list.
- [x] Tenant isolation and dataset grants are unchanged (existing auth and smoke suites pass; execution still goes through the same grant checks).
- [x] Studio and viewer: drill up/down by mouse and keyboard, page tabs. Filters pane at three levels in Studio; the viewer shows the saved report/page filters read-only (viewers change them through slicers and cross-filters).
- [x] Vitest, Playwright, smoke, auth, contract suites pass.

## Non-goals

Calculated measures / DAX-like expressions (TASK-017), bookmarks, report-page tooltips, maps, charts in PDF/XLSX exports.
