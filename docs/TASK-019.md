# TASK-019 — Dashboard v2 contract: encoding, titles and more visual types (step B)

**Status:** Implemented 2026-11-15, in review (approved by the owner/PO on 2026-11-15). Decision: [ADR-018](adr/ADR-018-dashboard-v2-contract.md). Evidence in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) §3.7.
**Dependencies:** TASK-018.
**Interface owner:** Architect (contracts). One contract owner at a time: `contracts/artifact.v1.schema.json`, `contracts/openapi.v1.yaml`, `backend/Reporting.Contracts/Models.cs`, `packages/contracts/src/index.ts`.
**Contract impact:** additive. A new dashboard definition `schemaVersion: 2` is added next to version 1. Version 1 stays valid and readable; Studio saves new and edited dashboards as version 2. No SQL migration (artifacts are stored as JSON).

## Purpose

Phase 1 can only show one category and one or more measures, so it cannot draw stacked or clustered columns, combo charts, scatter plots or matrices. Widgets also have no title. Power BI users expect named field wells (Axis, Legend, Values, Secondary values, Tooltips) and about a dozen common visuals.

## Contract design (to be finalised in an ADR before code)

- `dashboard` definition `schemaVersion: 2`:
  - `pages`: 1–10 pages, each `{ id, name, widgets }` (the editor for several pages is TASK-020; in this ticket Studio writes one page).
  - Each widget adds:
    - `title` (optional, max 200 chars) and `showTitle`.
    - `encoding`: field ids per well — `category` (ordered list, used by drill-down in TASK-020), `series`, `values`, `secondaryValues`, `tooltips`, `size`. Ids refer to the widget's `query` outputs: dimensions by field id, measures by output id.
    - `type` enum adds: `column`, `stackedBar`, `stackedColumn`, `percentStackedColumn`, `area`, `stackedArea`, `combo`, `donut`, `scatter`, `treemap`, `funnel`, `gauge`, `card` (multi-row), `matrix`, `slicer`.
    - `options` adds: `showTitle`, `showGridlines`, `xAxisTitle`, `yAxisTitle`, `gaugeMax`, `gaugeTarget` (as decided in ADR-018; label position and number formats are not in this version).
- Server validation (C#): every `encoding` id must exist in the widget query outputs; type-specific well rules (for example `scatter` needs two values, `gauge` needs one value) are enforced on save and publish. Unknown fields fail closed with 400.
- Execution is unchanged: the server still runs `query` only. `encoding` is presentation.
- The slicer visual sets filters on other visuals on the page. It runs a distinct-values query through the same Query DSL (dimension only, no measure) and never accepts free text into SQL.

## Acceptance criteria

- [x] JSON Schema, OpenAPI, C# and TypeScript agree; contract tests cover valid and invalid v2 examples and confirm v1 still validates.
- [x] Version 1 dashboards open in Studio and the viewer unchanged; saving one writes version 2 with the same visuals.
- [x] Field wells in the Build tab follow `encoding`; dragging a dimension to Legend splits series.
- [x] Each new visual type renders through ECharts (or a table component for `matrix`), has an accessible name, a keyboard path for cross-filter where it applies, and Show as table. Matrix rows do not cross-filter yet.
- [x] Widget titles are editable on the card and in Format; empty title falls back to the derived title.
- [x] Server rejects encoding ids that are not query outputs, and well combinations a type cannot draw.
- [x] Vitest, Playwright, smoke and contract suites pass; a screenshot of a page with the new visual types.

## Non-goals

Time grain, Top N, count distinct, drill-down, filters pane levels and page navigation (TASK-020). Charts in PDF/XLSX exports.
