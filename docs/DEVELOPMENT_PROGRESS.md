# Dynamic Reporting Platform (DRP) - Development Progress Report

> **Author**: Principal Software Architect & Tech Lead  
> **Date**: 2026-11-10  
> **Version**: 1.0.0-rc1  
> **Repository Context**: Upstream Apache Superset evaluated (`upstream/superset`) + Core DRP Platform (`e:\MyProject\Self-ServiceReporting`)

> **Corrections (2026-11-15):** this is a sprint log, kept for history. Several statements below did not match the code or the approved scope and have been corrected in place:
> - The ADR summary covers ADR-001..016, not ADR-018..023, and most of those records are still Proposed.
> - `DashboardViewer` has no `refreshInterval`, `filterBar`, `theme` or `onFilterChange` props.
> - The onboarding steps are informational, not navigation buttons.
> - Visual joins and drag-and-drop banded layouts are out of MVP scope.
> - `verify.cjs` does not run Playwright or the SQL suite without configuration.
> - TASK-014/015 follow [BACKLOG.md](BACKLOG.md).
>
> See [DOCS-SYNC-2026-11-15.md](DOCS-SYNC-2026-11-15.md).

---

## 1. Executive Summary

This document details the comprehensive engineering sprint evaluating upstream **Apache Superset** against the product requirements of the **Dynamic Reporting Platform (DRP)**, establishing the target architecture, authoring architectural and design documentation, implementing key frontend SDK & onboarding vertical slices, and proving end-to-end platform integrity through rigorous automated testing.

### Key Milestones Achieved
1. **Upstream Repository Cloned & Audited**: Cloned Apache Superset into `upstream/superset` (commit `5ab4dfc817a3b5474ec9f885adf2648145ed6534`, Apache-2.0 License verified, NOTICE verified).
2. **Gap Analysis Delivered**: Compared DRP capabilities with Superset. Separated database-per-customer tenancy, approved-view dataset publishing, paginated reports and a native React embedding SDK must be built for DRP. (The original percentage split and "visual join builder" item were withdrawn on 2026-11-15; joins are out of MVP scope.)
3. **Core Architectural Documents Authored**: Completed all 10 architectural deliverables spanning data sources, datasets, multi-tenancy, SDK, and implementation plans.
4. **Target SDK Vertical Slice Delivered**: Implemented `<DynamicReportProvider>`, `<DashboardViewer>`, `<ReportDesigner>`, and `<DatasetDesigner>` components conforming to Target Section 3.4 API requirements.
5. **Product Onboarding Quick-Start Guide Implemented**: Delivered an interactive 4-step onboarding banner and sample data loader in `<ReportStudio>` conforming to Target Section 3.6 requirements.
6. **Local Test Run Passed**: smoke tests (148), auth isolation tests (210), contract tests (15 Python, 43 C#), frontend unit tests (59 Vitest) and browser E2E tests (12 Playwright) passed locally. The SQL integration suite was not part of this run, and no hosted CI, security sign-off or PO acceptance has happened.

---

## 2. Files Created and Modified

### A. Repository & Configuration Files
| File Path | Action | Description |
|-----------|--------|-------------|
| `upstream/superset/` | Cloned | Upstream Apache Superset git repository (`5ab4dfc817a3b5474ec9f885adf2648145ed6534`) |
| `.env.example` | Created | Environment variable template covering backend port, tenant routing, and frontend URLs |

### B. Technical & Architectural Documentation
| File Path | Action | Description |
|-----------|--------|-------------|
| `docs/UPSTREAM_AUDIT.md` | Created | Deep audit of Apache Superset architecture, licenses, connectors, and frontend |
| `docs/GAP_ANALYSIS.md` | Created | Matrix classifying all features (`REUSE`, `CONFIGURE`, `EXTEND`, `BUILD`, `UNSUPPORTED`) |
| `docs/ARCHITECTURE_DECISIONS.md` | Created | Summary of ADR-001 to ADR-016 (status taken from `DECISIONS.md` and `adr/`) |
| `docs/DEVELOPMENT_SETUP.md` | Created | Step-by-step developer setup and daily verification workflows |
| `docs/DATA_SOURCE_DESIGN.md` | Created | SQL Server connection routing, connection pooling, and ClosedXML Excel ingestion |
| `docs/DATASET_DESIGN.md` | Created | Semantic dataset model and secure query compiler design (the visual join DSL it first contained is out of MVP scope) |
| `docs/MULTI_TENANCY.md` | Created | Strict tenant isolation, database-per-customer routing, and security invariants |
| `docs/EMBEDDING_SDK.md` | Created | Target `@drp/react-sdk` specification, provider context, and parent-app integration |
| `docs/IMPLEMENTATION_PLAN.md` | Created | Phased roadmap (Phase 1 to Phase 6) with milestones and acceptance criteria |
| `docs/TEST_REPORT.md` | Created | Comprehensive test evidence matrix across all test runners |
| `docs/DEVELOPMENT_PROGRESS.md` | Created | This engineering sprint log and roadmap |

### C. Source Code Files Modified
| File Path | Component | Changes Made |
|-----------|-----------|--------------|
| `packages/react-sdk/src/context.tsx` | `@drp/react-sdk` | Implemented `<DynamicReportProvider>` supporting `tenantId`, `token` (string or async function), `apiUrl`, and explicit client override |
| `packages/react-sdk/src/viewer.tsx` | `@drp/react-sdk` | Added `reportId` alias in `ReportViewerProps` and implemented `<DashboardViewer>` component with dashboard query execution |
| `packages/react-sdk/src/index.ts` | `@drp/react-sdk` | Exported `DynamicReportProvider`, `DashboardViewer`, `ReportDesigner`, `DatasetDesigner`, and hooks using `createElement` for `.ts` compatibility |
| `packages/react-sdk/src/studio.tsx` | `@drp/react-sdk` | Implemented Product Onboarding Quick-Start Guide (4-step visual banner, sample data loader `handleQuickStartSample`, toggle button) |
| `packages/react-sdk/src/styles.css` | `@drp/react-sdk` | Added CSS styling for onboarding banner, step badges, cards, action buttons, and responsive layouts |
| `packages/react-sdk/src/context.test.tsx` | `@drp/react-sdk` | Added unit tests verifying `DynamicReportProvider`, `DashboardViewer`, `ReportDesigner`, and `DatasetDesigner` rendering and error boundaries |

---

## 3. Features Implemented

### 1. Upstream Apache Superset Evaluation
- Inspected SQL Server dialect specifications in `superset/db_engine_specs/mssql.py`.
- Inspected Excel ingestion logic in `superset/commands/database/uploaders/excel_reader.py`.
- Inspected dataset model `SqlaTable` in `superset/connectors/sqla/models.py`.
- Evaluated embedded dashboard capabilities in `superset-embedded-sdk/src/index.ts`.
- Formulated reuse strategy: reuse T-SQL dialect patterns, regex error parsers, and ECharts visualization ideas; build custom multi-tenant routing, visual dataset designer, banded paginated reports, and native React SDK.

### 2. Target 3.4 Embedded React SDK
- **`<DynamicReportProvider>`**:
  - Context provider wrapping embedded consumers.
  - Automatically instantiates `ReportingApiClient` using `apiUrl`, `tenantId`, and `token`.
  - Supports dynamic JWT refresh via async token callback `() => Promise<string>`.
  - Exposes `useDynamicReportClient()` hook with guard against missing provider.
- **`<DashboardViewer>`**:
  - Thin alias of `ReportViewer` for published dashboards.
  - Accepts `dashboardId` or `artifactId` (plus `client` and `onBack`), runs the widget queries and renders the widgets with cross-filtering.
  - It has no `refreshInterval`, `filterBar`, `theme` or `onFilterChange` props. The earlier description listed them by mistake.
- **`<ReportDesigner>` & `<DatasetDesigner>`**:
  - Thin wrappers over `ReportStudio` and `DatasetManager` for embedded authoring. Their `reportId`, `artifactId` and `datasetId` props are not used yet.
- **`tenantId` on `DynamicReportProvider`** is accepted but ignored. The tenant always comes from the token on the server.

### 3. Target 3.6 Product Onboarding & Quick-Start Guide
- **Quick-Start Banner** (informational; the steps are not clickable):
  - Visual 4-step workflow indicator, matching the copy in `studio.tsx`:
    1. *Data Source*: curated SQL Views & Excel (provisioned by operators and Data Engineers; customers never connect to databases).
    2. *Dataset*: logical fields without SQL.
    3. *Report / Dashboard*: tables, charts & subtotals.
    4. *Publish & Embed*: versioned artifact in apps.
  - The earlier description ("Connect Data: SQL Server connection", "Visual join", "Drag-and-drop banded layout", clickable steps) did not match the code and conflicts with the approved scope.
- **One-Click Sample Data Loader**:
  - The "load sample" button selects the first available published dataset and all its dimensions and measures, then asks the user to refresh the preview. It does not create separate fixtures.
  - Dismissible with state persistence in memory and toggle button in topbar ("Show Quick-Start").
  - Since 2026-11-15 the banner is shown in Dashboard mode only; Report mode uses the progress bar below.

### 4. Report Designer UX upgrade (2026-11-15, implemented, in review)

Scope: Report mode of `ReportStudio` only (`packages/react-sdk/src/studio.tsx`, new `report-designer.tsx`). **No contract, API or migration change**: every feature writes the existing report v2 / `query.v1` fields (`filters`, `sort`, `limit`, `formats`, `grouping`, `page`). Dashboard mode is unchanged. It follows the *Proposed* UX pack (S-05, UX-005, UX-007); the pack's status is not changed by this work.

- **Field list:** typed chips with text labels (Text / Number / Whole number / Date). Click a field to add or remove it, or drag it onto the page or the Columns tab; keyboard users click.
- **Live A4 canvas:** the page shows the header, report title, table and footer like the PDF. The header and footer are edited directly on the page. Portrait/landscape toggle, zoom (fit, 75–125 %), drop target.
- **Automatic preview:** about 0.45 s after a change, with request cancellation and a stale-response guard. The previous preview stays on the page, dimmed, until the new result arrives. Preview errors replace the table instead of showing stale rows.
- **Data context bar:** dataset and version, active filters, sort order, row limit, refresh time.
- **Properties tabs:** Columns (order, summary, sort, format, remove), Filters (filter builder by field type, sort priority, row limit), Groups (grouping and totals), Page (orientation, margin presets, header/footer, page number).
- **Filter builder:** operators match the field type. Incomplete or invalid filters are flagged and are **not** sent or saved. Filters only use fields the dataset marks filterable; the server still validates every value.
- **Undo/redo:** buttons and Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z). Typing is merged into one step. History restarts when a draft is opened and after the first save, because the dataset is then locked.
- **Ctrl+S** saves. A browser warning appears when leaving with unsaved edits.
- **Progress bar:** Choose data → Add columns → Check preview → Save draft → Publish, with the next action spelled out.
- **Publish readiness dialog:** title, pinned dataset version, columns, filters, saved revision and preview result. It must be confirmed with **Publish now**. Escape and Keep editing cancel. Focus is trapped and then restored.
- **Responsive:** checked at 1440, 960 and 390 px; no horizontal page scroll; Save/Publish stay reachable.

Evidence:
- Tests: `packages/react-sdk/src/report-designer.test.ts` (filter parsing), 6 new Studio tests in `studio.test.tsx`, and a new Playwright scenario "report designer: add a column, filter rows and undo without SQL".
- Screenshots: `artifacts/screenshots/report-designer-*.png`.

Known limits:
- An "is any of" value cannot contain a comma.
- One measure per field.
- No column renaming or widths, because the contract has no field for them.
- The designer still previews at most 500 rows.

### 5. Dashboard visuals, phase 1: ECharts and Power BI-style building (2026-11-15, implemented, in review)

Scope: Dashboard mode of `ReportStudio`, the dashboard viewer and `ResultVisual`. **No contract, API or migration change.**

Decision record: [ADR-017](adr/ADR-017-dashboard-chart-library.md).
- The owner accepted ECharts on 2026-11-15 without a separate legal review.
- The licence texts are in `THIRD_PARTY_NOTICES.md`, generated by `scripts/generate-third-party-notices.cjs`.

New code is in `packages/react-sdk/src/visuals/`:
- `registry.ts`: definitions for the 5 visuals and their field wells, plus binding, type-change and hint rules.
- `chart-model.ts`: turns a result into an ECharts option.
- `echart.tsx`: the chart component.
- `chart-runtime.ts` and `echarts-setup.ts`: lazy loading of ECharts.
- `visual-designer.tsx`: the Visualizations pane, Build and Format tabs, and focus mode.

What changed for users:
- **Charts:** bar, line and pie use ECharts with the SVG renderer.
  - Tooltips, scrollable legends, and a scroll bar on bar or line charts with many categories.
  - Bars draw negative values. Every measure becomes its own series, up to 6.
  - Animation is off when the user prefers reduced motion.
- **Visualizations pane:** add a KPI card, bar, line, pie or table. A new visual starts with sensible fields; a line chart prefers a date field.
- **Build tab (field wells):**
  - Category / X-axis / Slices and Values wells.
  - Drag a field from the field list, pick one from the menu, or click it in the field list to add it to the selected visual.
  - Change the summary, reorder values, remove a field.
  - Wells that are still required are marked, and the card explains what is missing instead of showing a table.
- **Change visual type:** an icon picker. Fields the new visual cannot show are set aside for the editing session and come back on the next switch.
- **Suggestions:** for example, use a line chart for dates, too many pie slices, a KPI with several rows, fields not shown, or a row limit that was reached. Each comes with a one-click switch.
- **Format tab:** color theme and main color, data labels, legend (shown and position), width, height and position on the canvas.
- **Automatic preview:** each visual refreshes about 0.4 s after its own fields change. Unchanged visuals are not re-queried.
  - An error stays inside its card, with Try again.
  - A change clears the preview cross-filter and the date preset.
- **Visual cards (Studio and published dashboards):**
  - A readable title such as "Revenue by Region", with dataset labels instead of server column labels.
  - **Show as table**, and **Focus mode** (large view; Escape returns).
- **Cross-filter:** click a bar, slice or point, or the empty space in a category's band. With the keyboard, the chart is one tab stop: arrow keys move, Enter filters, and a live region reads the value.
- Fixed a race in the Studio preview: turning a cross-filter off while a filtered query was still running could put the filtered results back.

Evidence:
- Tests:
  - `visuals/visuals.test.ts` (10 registry and chart-model tests).
  - 3 new dashboard designer tests in `studio.test.tsx`.
  - Viewer cross-filter tests now use the chart keyboard path.
  - A new Playwright scenario: "dashboard visual designer: switch type without losing fields, show as table, focus and click to filter".
- Screenshots: `artifacts/screenshots/dashboard-designer*.png` and `dashboard-focus.png`.

Known limits (phase 2+ needs contract tickets):
- One category per chart: no legend/series field, stacked bars or combo charts.
- No widget title field; titles are derived from fields.
- No time grain (month/quarter), count distinct or Top N.
- Charts are not in PDF/XLSX exports (reports are tables only).
- Show as table and focus mode are not saved.
- Dashboard edits still have no undo; the report designer does.
- The lazy chart chunk is about 600 KB minified (about 206 KB gzip).

### 6. Power BI-style dashboard editor (TASK-018, 2026-11-15, implemented, in review)

Scope: dashboard mode of `ReportStudio` and the dashboard viewer. **No contract, API or migration change**; the grid uses the existing `widgetLayout` (`x`, `y`, `w`, `h`). The owner approved steps A, B and C on 2026-11-15: [TASK-018](TASK-018.md) (this step), [TASK-019](TASK-019.md) and [TASK-020](TASK-020.md).

New code:
- `visuals/layout.ts`: grid rules (clamp, overlap, vertical compaction, move, resize, first free slot, repair of older layouts).
- `visuals/dashboard-canvas.tsx`: the grid canvas with pointer drag, corner resize and keyboard moves.
- `visuals/visual-designer.tsx`: `VisualMenu` ("More options") and `EditorPane` (collapsible pane).

What changed for users:
- **Layout:** a ribbon above the canvas (insert visual, undo/redo, refresh, full screen) and three panes on the right: Filters (starts collapsed), Visualizations (Build/Format) and Data (collapsed on windows under 1280 px). The left column is gone in dashboard mode.
- **Canvas:** 12 columns × 64 px rows.
  - Drag a visual by its ⠿ handle; drag its corner to resize. The other visuals move out of the way and empty rows close.
  - On the handle, arrow keys move by one cell and Shift+arrow keys resize. A live region reads the new position.
  - Moving a visual down over another swaps them.
  - Format → "Size and position": width, height, column and row.
  - Older drafts whose positions overlap or do not match their order are laid out in their saved order on open.
  - Under 720 px the visuals stack in one column.
- **Editing:** undo/redo for dashboards (Ctrl+Z, Ctrl+Y). A "More options" menu on each visual: Duplicate (Ctrl+D), Show as table/chart, Focus mode, Format visual, Remove (Delete). Removing no longer asks; undo brings the visual back.
- **Full screen:** the editor covers the window; the quick-start banner and report library are hidden. Escape or the button returns. At 1440 px the canvas is about 850 px wide in full screen and about 600 px with the app sidebar.
- **Published dashboards** place visuals at the same grid cells as the editor.

Evidence:
- `visuals/layout.test.ts` (9 tests); Studio tests for Format positioning, keyboard move/resize with undo/redo, duplicate/delete/pane collapse/full screen; a viewer assertion for grid placement.
- Playwright: "dashboard canvas: drag and resize visuals with the mouse, undo, save and reopen the layout".
- Screenshots: `artifacts/screenshots/dashboard-editor-desktop.png`, `dashboard-editor-fullscreen.png`, `dashboard-editor-mobile.png`.

Known limits:
- Visual titles cannot be edited yet (TASK-019).
- The Filters pane shows the date slicer and the selected visual's saved filters; editable filters at visual/page/report level are TASK-020.
- Field drag and drop between the Data pane and the canvas cards is not supported; drop fields on the field wells.

### 7. Dashboard v2: field wells, titles and 20 visual types (TASK-019, 2026-11-15, implemented, in review)

Contract change, approved by the owner: [ADR-018](adr/ADR-018-dashboard-v2-contract.md).
- `artifact.v1.schema.json` gains dashboard `schemaVersion: 2` with `pages`, widget `encoding`, `title` and more `options`. Parity in OpenAPI (references the schema), `Models.cs` (`DashboardPage`, `WidgetEncoding`, `ArtifactDefinition.Pages` / `AllWidgets`), `packages/contracts`.
- Server: `Validation.Queries` flattens v2 pages, so save, publish, execute and grants work unchanged. `Validation.WidgetEncoding` rejects encoding ids that are not query outputs, hidden query dimensions and well combinations a type cannot draw.
- Version 1 dashboards still open and render; Studio saves them as v2 (one page).

What changed for users:
- **20 visuals:** KPI card, multi-row card, gauge; bar, column, stacked bar/column, 100% stacked column; line, area, stacked area, line-and-column combo; pie, donut, treemap, funnel; scatter (with bubble size); table, matrix (pivot with totals), slicer.
- **Ribbon:** five quick visuals and a "More visuals" gallery grouped like Power BI.
- **Field wells follow the visual:** Axis/Category, Legend, Values, Column values and Line values, X and Y, Size, Tooltips, Rows/Columns. With a Legend, a chart shows one value (the same rule the server enforces). Switching type keeps fields where they fit (bar → combo turns the second value into a line) and sets the rest aside.
- **Titles:** rename on the card (double-click or F2) or in Format → Title; "Show title" can hide it. Clearing the title returns to the automatic one.
- **Format:** gridlines and axis titles for charts; maximum and target for gauges.
- **Slicer:** a checkbox list of a field's values. Selecting values filters the other visuals with an `in` filter (Studio preview and published dashboards). The server validates the filter against the pinned dataset as before.

Evidence:
- Contract: Python `test_dashboard_v2_shape` (valid example and 10 rejections), C# contract round-trip of `examples/dashboard-v2.json`, 10 smoke checks for server rules.
- Vitest: registry and chart-model tests for wells, legends, type changes, defaults, titles, stacked/100% pivots, combo second axis, scatter, gauge, card, matrix and slicer; Studio tests for the gallery, Legend, renaming and saving v2, and slicer filtering; a viewer test for v2 pages and slicer filtering.

Known limits:
- One category per chart; drill-down (several categories) is TASK-020.
- Slicer selections are not saved with the dashboard; saved filters are TASK-020.
- Several pages are stored by the contract but the editor shows one page until TASK-020.
- Charts are still not in PDF/XLSX exports.

### 8. Analysis features: time grain, Top N, distinct count, drill-down, filters, pages (TASK-020, 2026-11-15, implemented, in review)

Contract change, approved by the owner: [ADR-019](adr/ADR-019-analysis-features.md). All additions are optional; existing queries and dashboards keep their meaning.
- `query.v1`: `timeGrains`, `topN`, aggregation `countDistinct`. `dataset.v1`/admin draft accept `countDistinct`. Dashboard v2: report and page `filters`, `encoding.drillLevels`. `execute-artifact.v1`: `drill.path`.
- Server:
  - `SqlQueryCompiler`: a fixed T-SQL expression per grain (`DATEFROMPARTS`, `DATEPART`, `DATEADD`; weeks start on Monday whatever `@@DATEFIRST` is), `COUNT_BIG(DISTINCT …)`, Top N as `TOP (@topn) … ORDER BY measure` in a derived table with the author's sort and the row limit outside.
  - `Validation`: grains only on selected date dimensions, `countDistinct` only where allowed, Top N only by a selected value (1–100), drill levels start at the category.
  - `Validation.EffectiveQuery` (used by the demo and SQL stores): adds report and page filters the widget's dataset can filter, the viewer's runtime filters, and rebuilds a drilled query from the pinned widget. A date drill value must be a period start and becomes a `[start, next start)` range.
  - Demo engine, dataset authoring and metadata checks accept the same features. Report totals leave distinct counts empty (they do not add up).

What changed for users:
- **Analytics tab** (Build | Format | Analytics) on each visual: group a date axis by year, quarter, month, week or day; show only the top or bottom N items by a value; set up drill-down (a date hierarchy Year › Quarter › Month › Day, or extra fields such as Region › Category).
- **Drill-down** on the card: ↓ turns on "click to drill", ↑ drills up, and a breadcrumb shows the path ("Jan 2026 › Order date (day)"). Works in Studio and in published dashboards (the server rebuilds the query).
- **Period labels** on axes and slicers ("Apr 2026", "Q2 2026"); cross-filtering a period filters its date range.
- **Count of a text field:** dropping Region into Values counts it (distinct when the Data Engineer allows it). Data Engineers can allow "Distinct count" per field.
- **Filters pane:** filters on this visual, on this page and on all pages, each with field, condition and value. The preview applies them at once.
- **Pages:** tabs under the canvas; add (starts with a KPI card), rename (double-click), duplicate, move, delete; undo covers page changes. Up to 10 pages and 60 visuals. Published dashboards show the same tabs and the saved filters.

Evidence:
- Smoke: 20 new checks (5 grain expressions, distinct count, Top N SQL shape, 5 query rejections, report/page filter scoping, month → day drill range, next-level switch, rejected mid-period value, rejected extra depth, drill level rules).
- Contract: `test_analysis_properties`; `examples/dashboard-v2.json` now has a monthly column with Top N and a date drill hierarchy.
- Vitest: `visuals/analysis.test.ts` (periods, drill parity with the server, consistency rules, counting a text field, period labels); Studio tests for grouping/Top N/drilling and for pages with filters, saving and undo; a viewer test for page tabs, saved filters and server drill.

Known limits:
- The SQL suite has not run against these compiler changes (needs a disposable SQL Server instance).
- With a Legend, Top N keeps rows, not categories.
- Viewers cannot edit saved report/page filters; they use slicers and cross-filters.
- Matrix rows and scatter points do not drill.

### 9. Modern controls and theme (2026-11-19, implemented, in review)

Decision: [ADR-020](adr/ADR-020-ui-primitives-and-theme.md), Radix UI primitives with DRP's own theme (the owner chose this over Fluent UI). No contract or API change.
- **Theme:** design tokens on `.drp` (slate neutrals, teal accent `#0d9488`, 8 px radius, soft shadows, 2 px focus ring). Buttons are 32 px (28 px small) with primary, secondary, ghost and danger styles; icon buttons are flat until hovered; inputs and remaining native controls get the same border, hover and focus ring.
- **Dropdowns:** every native `<select>` in the SDK (Studio, report designer, dashboard wells, Analytics, filters, Data Engineer, Excel import) is a Radix Select with a styled list, check mark and keyboard support. `OptionSelect` keeps the old `<option>` markup and `onChange(event)` shape.
- **Menus and popovers:** the visual and page "…" menus use Radix DropdownMenu; "More visuals" uses Radix Popover.
- **Switches:** on/off settings in Format and Analytics (show title, gridlines, data labels, legend, Top N, date drill) are switches.
- **Tabs and segmented controls:** pill style (Report/Dashboard, Build/Format/Analytics, widths).
- Undo and Redo show tooltips.
- Third-party notices: the generator walks the SDK's dependency tree (76 packages, all permissive licences).

Evidence: `ui/ui.test.tsx` (select by keyboard, empty value, menu item, switch); Studio, Data Engineer and E2E tests now pick options from the Radix list; Vitest, Playwright and the verification gate pass.

### 10. Data sources screen (2026-11-19, implemented, in review)

Decision: [ADR-021](adr/ADR-021-data-source-catalog-ui.md), ticket [TASK-021](TASK-021.md). The owner asked for connection management and datasets per source in the UI instead of SQL scripts, JSON or hard-coded values.
- **Data sources menu** in the Studio app (`DataSourceManager` in `@drp/react-sdk`): searchable list with status, credential state, view and dataset counts; details with server, database, credential and Excel writer state; **Test connection**; **Enabled** switch; approved views with their drafts and published datasets; **New dataset from this view** opens the Data Engineer workspace with the view selected (`DatasetManager` prop `initialApprovedViewId`).
- **Register connection:** alias plus a credential reference that the operator assigned to the tenant (`SourceSecrets:Assignments`). Server and database are read on the server from the referenced connection and checked by `ConnectionSafety`. The browser never sends a server, database, connection string or password.
- **Approve a view:** lists schema-bound, non-system views of the source (names and column counts only) and registers the chosen one after the same inspection that dataset authoring uses.
- **Backend:** `IDataSourceAdminService` with `SqlDataSourceAdminService` (SQL metadata mode) and `DemoDataSourceAdmin` (read-only fixtures; write routes return 501). Reads need `CanDiscover`, changes need the new `CanManageSources`; every change is written to `drp.DataSourceAdminAudit`.
- **Migration 008** (additive, with down script): `CanManageSources`, the audit table with an immutability trigger, and the grants the authoring role needs.

Evidence: Python and C# contract tests (positive cases and rejections of `connectionString`, `serverName`, `databaseName`, `password`, `tenantId`, foreign reference kinds); 50 new smoke checks (tenant scoping, no secret fields, 404 for unknown/foreign aliases, 501 writes in the demo, rule and assignment checks); HTTP parity checks against the new schemas; 7 Vitest tests for the screen, 2 for the preselected view, 1 client contract test; Playwright scenario `data sources`. SQL suite checks for migration 008 and `SqlDataSourceAdminService` are written but **not run** (no disposable SQL Server).

### 11. HR records sample: data, data source, dataset and dashboard (2026-11-19, implemented, in review)

Owner request: test cases, data, dataset, data source and a sample dashboard for HR records management ("Quản lý hồ sơ nhân sự"). No contract or migration change.
- **Data:** 60 synthetic employee records (codes `NV001`–`NV060`, no names or personal data), generated deterministically by `scripts/generate-hr-sample.py` into the demo fixture (`DemoHrFixture.cs`), a SQL Server sample (`database/samples/hr/01_hr_records_tenant.sql`, schema-bound view `reporting.v_EmployeeRecords`) and expected totals (`tests/fixtures/hr-expected.json`).
- **Data source and dataset (demo):** fixture source `hr-records` with dataset `hr.employees`, which has 12 curated fields with Vietnamese labels. The demo user gets read/query on it; tenant B never sees it.
- **Dashboard:** "Quản lý hồ sơ nhân sự" (`hr-records-dashboard`, dashboard v2): 3 pages and 18 visuals (cards, KPIs, slicer, column, bar, stacked, donut and pie charts, tables, drill from year to month). Generated by `scripts/generate-hr-dashboard.py` and published for tenant A at demo startup after the normal server validation.
- **Chart fix:** stacked bar and column charts now label every segment inside the bar and hide empty segments. Before, only the last series was labelled, so a "0" could appear on top of a bar.
- **Test fix:** E2E chart selectors ignore the visual-type icon in the widget header. This removes a strict-mode race that made "dashboard v2: gallery" fail in about half the full runs.
- **SQL Server path:** steps in `database/samples/hr/README.md`. **Not run.**

Evidence: [test cases TC-HR-01…21](test-cases/TC-HR-DASHBOARD.md). Automated coverage: 22 smoke checks (`HrSampleChecks.cs`), 1 Python contract test, 1 Playwright scenario.

### 12. Connections file for SQL Server sources (2026-11-19, implemented, in review)

Decision: [ADR-022](adr/ADR-022-connections-file.md), ticket [TASK-022](TASK-022.md). The owner found environment variables plus tenant assignments plus a restart too complex and asked for one file. No contract or migration change.
- **`connections.json`** next to the API (or `ConnectionsFile:Path`): one entry per connection with `name`, `tenantId`, `connectionString` and optional `importConnectionString`. It provides `env:DRP_SOURCE_<name>` / `env:DRP_IMPORT_<name>` and assigns them to the tenant, so the connection appears under **Data sources → Register connection**.
- **Hot reload:** edits apply without restarting the API. An invalid edit keeps the last valid connections and logs a warning that names the entry and field only. An invalid file at startup stops the API.
- **Code:** `ConnectionsFile` / `ConnectionsFileSource` (Infrastructure), `EnvironmentConnectionSecretProvider` falls back to the file, and `SqlDataSourceAdminService` reads the current assignments on each request.
- **Safety:** git-ignored; excluded from build and publish output; the template `connections.example.json` uses Windows authentication and holds no password.

Evidence: 24 smoke checks (`ConnectionsFileChecks.cs`): parsing, 10 rejected inputs with a marker secret that must not be echoed, reload, conflict refusal, broken edits, environment precedence, startup failure, deletion, Git and publish exclusion. Not run against a real SQL Server.


### 13. Dataset source objects: view, table or stored procedure (2026-11-19, implemented, in review)

Decision: [ADR-023](adr/ADR-023-source-object-types.md), ticket [TASK-023](TASK-023.md). The owner asked that technical users and analysts choose whether a dataset reads from a view, a table or a stored procedure, with the connection still hidden from the browser.
- **Data sources → Approve a source object:**
  - Choose View, Table or Stored procedure. The list shows only objects the connection's reader login can `SELECT` or `EXECUTE`, so the DBA controls what is reachable.
  - Stored procedures show their parameters, and each parameter gets a fixed value.
  - Approved objects show a type badge.
- **Views and tables** compile to the same SQL as before. Views no longer need `SCHEMABINDING`; the definition stays in the schema hash.
- **Stored procedures:**
  - Described at approval, never executed.
  - At query time they run in one batch: capture the result into `#drp_source` (column types rebuilt from metadata), `BEGIN TRAN`, `INSERT … EXEC` with bound parameters, row cap of 100,000, then the normal compiled query, then `ROLLBACK`.
  - Data changes made by the procedure are undone.
- **Schema drift:** the hash includes the object type and procedure parameters. Existing view hashes are unchanged.
- **Contracts and migration:** additive fields `objectType` and `parameters`; migration 009.

Evidence:
- Smoke: 13 checks (`SourceObjectChecks.cs`): registration rules, parameter binding, quoted batch with rollback and row cap, no inlined values, column type allowlist, metadata fail-closed, unchanged view hash.
- Contracts: Python test `test_source_object_types` and a C# example round-trip.
- Vitest: 4 new UI tests.
- SQL suite (written, **not run**): table and procedure approval, describe-only approval, rollback of procedure side effects, 409 after a procedure change, immutable parameters.


### 14. ADR-023 amendment: procedures with temporary tables, first real SQL Server run (2026-11-21)

- The owner asked for a report built on `dbo.rpt_TurnoverReportSts` (ezHR) on the owner's SQL Server 2022 (Developer edition).
  - A new database `DRP_Metadata` was created there, migrations 001–010 were applied, and one tenant (`ezhr`) and one analyst membership were seeded.
  - The API ran in SQL mode with a local test JWT. The keys and the launcher are git-ignored in `.local/sql-dev/`; the connections file is git-ignored too.
- **End to end in Chrome:**
  - Register the `ezhr-prd` connection → test it → approve the procedure (`@FromYear` 2025-01-01, `@ToYear` 2026-12-31). Its columns were captured by one rolled-back run.
  - Dataset `hr.turnover`, with 18 fields, published as v1, then as v2 with Count and Average enabled on the probation field.
  - Report "Thống kê nghỉ việc theo bộ phận 2025–2026" published: 43 departments, from 267 rows.
- **Found and fixed on the real server:**
  - Parameterised procedures were missing from the candidate list (case-sensitive JSON keys).
  - The candidate limit was shared across object types; it is now 2,000 per type, and the panel has a search box.
  - `@drp/client` dropped `objectType` and `parameters` when approving.
- **Business data finding:** the production procedure filtered `len(EmployeeATID) = 5`, so it returned 0 rows. The owner removed that filter on 2026-11-21.
- **Evidence:**
  - Smoke: 297 checks, 5 new (captured shape types, rejection, metadata round-trip, fail-closed, hash evidence).
  - Vitest: 124 tests (new client test).
  - The SQL suite builds. Its migration counts are updated to 10; the suite itself was **not run**.


### 15. Dashboard UX pass as an end user (2026-11-22)

- **How:** the owner asked to build charts on the turnover data while acting as an end user, and to make Studio easier to use without lowering report quality or performance. A dashboard "Dashboard nghỉ việc 2025–2026" was built on `hr.turnover` (real SQL Server) and published with 5 visuals: 2 KPIs, a ranked bar chart, a monthly trend and a pie chart.
- **Friction found and fixed (UI only; no contract, schema or API change):**
  - **Starting fields:**
    - A new report or dashboard started from the first dimension, which here was an employee ID: one bar per row, all zeros.
    - It now starts from a category worth comparing (not an identifier or a date) and from a record count when an identifier can be counted. Otherwise it uses the first measure.
    - Registry functions: `preferredCategory`, `preferredValue`, `isIdentifierLike`.
  - **Default title:** "Sales overview" on every dataset was replaced by the dataset's name.
  - **Ranking:**
    - Bar, column, pie, donut and treemap charts open largest first instead of alphabetically.
    - Charts along a date open by month, in time order, instead of one point per day.
    - This also applies when the axis is replaced or the visual type is switched back. An author's own sort or grain always wins (`withReadableDefaults`).
  - **Values list:** a text or date field offered in a value well reads "Count of …" or "Distinct count of …", numbers first.
  - **Filter captions** say the field label ("Bộ phận"), not its id ("department").
  - **Renaming:** a visible ✎ Rename button on the selected visual (double-click or F2 still work).
  - **KPI label:** a named KPI shows its own name instead of "Count of …", and does not repeat its heading.
  - **Pie and donut legends:** side legends keep a margin, so shares such as "91.0%" were no longer clipped. The share comes first.
  - **Bug fixed (existed before):** a cross-filter clicked while a changed visual was still refreshing was cleared when that refresh finished. It is now kept and applied to the new results. The bug also made Playwright clicks on "Clear filter" fail. New test: "keeps a filter chosen while a changed visual is still refreshing".
- **Performance:**
  - The starter dashboard still runs three queries.
  - Monthly trends return fewer rows than daily ones.
  - Ranking only adds an `ORDER BY` on the already grouped result.
  - Each visual on a stored-procedure dataset runs the procedure once per query (ADR-023). Opening the 5-visual dashboard took several seconds on the owner's server. Sharing one procedure run between visuals is a possible follow-up.
- **Evidence:** Vitest 128 tests (new: registry defaults, readable order, labels, filter race), Playwright 19/19 (the tests updated for "Region: North" captions), Verify.ps1 exit 0.


### 16. One procedure run per dashboard; published visuals run in parallel (2026-11-22)

Decision: [ADR-023 amendment 2](adr/ADR-023-source-object-types.md). Measured on the owner's SQL Server with "Dashboard nghỉ việc 2025–2026" (5 visuals).

| | Before | After |
|---|---|---|
| Procedure runs for 5 visuals sent together | 4 (+1 refused with 429) | 1 |
| Refused queries (429) | 1 of 5 | 0 |
| 5 parallel `/v1/query` calls | ~1.7–1.8 s | ~1.2 s |
| Opening the published dashboard | ~5.9 s (visuals one after another) | ~1.7 s |

- **Changed:**
  - `ProcedureQueryBatcher`: shared run, 60 ms sliding window, at most 300 ms, at most 16 queries.
  - `SqlProcedureSource.WrapMany` and the parameter prefixes in `SqlQueryCompiler`.
  - `TenantConcurrencyLimit.EnterAsync`: waits up to 10 s.
  - `SqlArtifactStore.ExecutePublishedAsync` commits its metadata transaction before the tenant query. This fixes DOCS-SYNC item 8.
- **Not changed:** contracts, API routes and the per-tenant limit of 4.
- **Evidence:** Smoke 304 checks (7 new), Auth 210, Vitest 128, Playwright 19/19, Verify.ps1 exit 0. The SQL suite check is written but not run.


### 17. Procedure parameters chosen by report viewers (2026-11-22, implemented, in review)

Decision: [ADR-024](adr/ADR-024-runtime-procedure-parameters.md), ticket [TASK-024](TASK-024.md).
- **Data Engineer:** chooses which procedure parameters viewers may change and labels them. The approved values become the defaults.
- **Studio and the published viewer:**
  - A parameter bar with typed inputs, Apply and Reset.
  - Every visual re-runs with the chosen values; cross-filters and drill-downs keep them.
  - Values are never saved in an artifact.
- **Library:** published artifacts get an **Edit** button. Without it, a published dashboard could not be reopened, for example to republish it on dataset v3.
- **Verified on the owner's SQL Server:**
  - `hr.turnover` v3 has "Từ năm" and "Đến năm".
  - Studio, 2026–2026: 263 leavers, against 267 for the defaults 2025–2026.
  - Published viewer, 2025–2025: 4 leavers.
  - One procedure run for the 5 visuals (DMV).
- **Bug found and fixed during the run:**
  - The schema evidence draft rebuilt at query time lacked the parameters, so every query returned 409.
  - `ReconstructDraft` now includes them, and draft parameter names must be spelled exactly as declared.
  - New smoke check.
- **Evidence:** Smoke 310 checks (6 new), Python contracts 22, C# contracts 59, Vitest 134 (parameter bar, client).


### 18. DRP accounts, sign-in and user administration (2026-11-22, phase 1 implemented, in review)

Decision: [ADR-026](adr/ADR-026-identity-sso-open-api.md), ticket [TASK-026](TASK-026.md). The owner chose DRP's own user management first, then Open API, then SSO.
- **Server:** migration 011; PBKDF2 passwords with policy; lockout and rate limit; DRP-issued RS256 access tokens next to the external issuer; rotating refresh token in an HttpOnly cookie; JWKS and discovery; user administration routes; `create-admin` bootstrap.
- **Studio:** sign-in page, first-sign-in password change, workspace picker and switcher, Sign out, session restored on reload; **Users and access** for administrators.
- **Verified on the owner's SQL Server (`DRP_Metadata`):**
  - Migration 011 applied; administrator created with `create-admin`.
  - API flow: same 401 for wrong password and unknown login, 403 before the first password change, 400 for a weak password, 403 for another workspace, 401 after logout, JWKS without private parts.
  - Studio: the administrator created `hr.viewer`, granted the turnover dataset and dashboard; `hr.viewer` changed the temporary password and previewed live data (43 rows). The refresh cookie was not readable by script.
- **Bugs found and fixed during the run:**
  - Refresh rotation was committed before the workspace and password checks, so a 403 lost the cookie. All checks now run first.
  - The access catalog failed with a collation conflict on the owner's server; fixed with `COLLATE DATABASE_DEFAULT`.
  - The one-time password notice laid out its code beside the text; it now sits below.
- **Evidence (2026-11-22):** Verify exit 0 — Python contracts 23, C# contracts 65, smoke 322, signed JWT auth 210, Vitest 145 (16 files, 11 new for sign-in and Users and access); Playwright 19/19. SQL suite not run (no disposable instance).


### 19. Open API for other systems (2026-11-22, ADR-026 phase 2 implemented, in review)

Decision: [ADR-026](adr/ADR-026-identity-sso-open-api.md) phase 2, ticket [TASK-026](TASK-026.md).
- **Server:**
  - Migration 012 (`drp.ApiClients`).
  - OAuth 2.0 client credentials on `/v1/auth/token`, with HTTP Basic or form secrets and OAuth error responses.
  - Scope check per route, per-client rate limit, admin routes to create, update and disable clients and rotate secrets.
  - `/docs`: Swagger UI served by the API from the contract files.
- **Studio:** **API clients** page for administrators: scopes in plain words, optional expiry, dataset and report grants (open, run, export), secret shown once with a ready-made `curl` example that does not contain it.
- **Security fix to phase 1:** when both an external issuer and DRP were trusted, either key validated tokens claiming either issuer. Signing keys are now bound to their issuer.
- **Verified on the owner's SQL Server (`DRP_Metadata`, migration 012 applied):**
  - A client got tokens with Basic and with form secrets. Wrong secret: 401 `invalid_client` with `WWW-Authenticate`. Other grant types: `unsupported_grant_type`. A scope it did not have: `invalid_scope`.
  - With the token it listed datasets, queried `hr.turnover` (5 rows) and ran a published dashboard widget.
  - Export, administration, artifact creation, and a query with only `datasets:read` returned 403 `insufficient_scope`.
  - 125 quick calls: 14 got 429 with `Retry-After: 60`.
  - Disabling the client: new tokens refused and the token it held got 403 at once; re-enabling restored it. After rotation the old secret failed and the new one worked.
  - Studio: the administrator created "HR portal (demo)"; the secret was shown once and is not in the example request.
  - `/docs`: no warnings, 46 operations in 4 groups, both authorization methods offered.
- **Evidence (2026-11-22):** Verify exit 0 — Python contracts 24, C# contracts 73, smoke 327 (5 new), signed JWT auth 210, Vitest 149 (17 files); Playwright 19/19. SQL suite not run.


### 20. Export dashboards to PDF and Excel (2026-11-22, implemented, in review)

Decision: [ADR-025](adr/ADR-025-dashboard-export.md), ticket [TASK-025](TASK-025.md). The owner chose "PDF như màn hình + Excel số liệu".
- **Excel (server):** one sheet per visual of the shown page (slicers left out), headed by the dashboard, page, version, parameters, filter and export time; column headings as on screen; typed cells; auto-filter. The viewer's parameters and cross-filter are applied; visuals run together, so a procedure dataset runs once. A visual at the 500-row limit carries a warning instead of failing.
- **PDF (browser picture, server PDF):** the viewer draws the page (title, parameters, filters, visuals; buttons left out) through SVG `foreignObject`, cuts it between visuals into A4 slices (a page up to 1.5 pages tall stays whole) and sends JPEGs. The server checks the export right, the version and each JPEG, and adds its own header and footer.
- **Also:** reports take parameters; creators of new artifacts get the export right; Export PDF and Export Excel buttons on every published report and dashboard.
- **Bugs found while testing in the browser and fixed:** the page grid counted as one block, so every cut went through a chart; with columns of different heights no clean cut existed, so cuts now cross as few visuals as possible and short pages stay whole. Excel headings and filter operators used internal names (`sum …`, `in`); they now read as on screen.
- **Verified on the Development demo (HR dashboard):** PDF in about 0.2 s, one A4 landscape page identical to the screen; Excel with 5 sheets, the "Phòng ban = Kinh doanh" cross-filter applied and on-screen headings.
- **Not verified on the owner's SQL Server:** 172.20.126.7:1433 was unreachable from this machine during the work.
- **Evidence (2026-11-22):** Verify exit 0 — Python contracts 25, C# contracts 76, smoke 342 (15 new), signed JWT auth 210, Vitest 155 (18 files); Playwright 19/19. SQL suite not run.


### 21. Compact layout and first-run onboarding (2026-11-25, implemented, in review)

Owner's request: fold the menu, make headers and toolbars slim so the work starts near the top, tighten spacing, and onboard new users.
- **Menu:** groups Build / Data / Admin, a collapse button to a 56 px icon rail (remembered per browser; collapsed by default at 1366 px and below), no tagline, host demo link only in development.
- **Density:** one CSS layer at the end of `styles.css` (overrides only). Screen titles are one 20 px row without the eyebrow; panels pad 12–16 px; Studio's header, steps, page tools and parameter bar are one row each; side panels 250/280 px (230/250 px at 1025–1280 px).
- **Measured at 1440×900:** admin pages' work area starts at y 113–130 instead of 189–211; the report page in Studio at y 302 instead of 477, and the canvas is 671 px wide instead of 525 px. Checked at 1280×800, 960×700 and 390×844 (no horizontal scroll; top bar fits).
- **Onboarding (Vietnamese):** a welcome at first sign-in asks what the person will mostly do and starts a tour on the real screens (Làm quen giao diện, Xem và xuất báo cáo, Dựng báo cáo hoặc dashboard, Chuẩn bị dữ liệu, and Quản lý người dùng và quyền for administrators). The onboarding wording lives in `DEFAULT_LABELS` and can be replaced by an embedding host through the `labels` prop; the rest of the interface stays English. Tours highlight the part they explain, open the right page, work with the keyboard (Esc, arrows) and respect reduced motion. **Help** in the top bar lists every tour with a tick when finished. Progress is kept per user in this browser only.
- **Also:** date fields use the new DateField (dd/mm/yyyy, calendar); Excel import on the dataset screen is folded behind a link and hidden once a source object is chosen.
- **Onboarding and the test suite:** the welcome covers the page for a new user, which blocked 13 Playwright tests. `tests/e2e/fixtures.ts` now opens Studio as a returning user for the journey tests, and `tests/e2e/onboarding.spec.ts` covers the welcome, a whole tour by keyboard and the Help checklist.
- **Evidence (2026-11-25):** Verify exit 0 — Vitest 168 (20 files), Python contracts 25, C# contracts 76, smoke 342, signed JWT auth 210; Playwright 20/20 (1 new). Checked in the browser on the owner's SQL Server at 1440×900, 1280×800, 960×700 and 390×844.

### 22. IIS deployment package (2026-11-25, implemented, in review)

Owner's request: build the app for deployment on IIS. Part of TASK-015 (release); not the whole ticket.
- **One IIS site, one origin:** the API serves the Studio build from `wwwroot` (`backend/Reporting.Api/StudioHosting.cs`) for GET/HEAD outside `/v1`, `/docs`, `/health` and `/.well-known`. Same origin is required: the ADR-026 refresh cookie is SameSite=Strict on `/v1/auth` and sent only same-origin, so a separate Studio site or an IIS sub-application would sign users out on reload. Without `wwwroot/index.html` nothing changes. `index.html` is `no-cache`, `nosniff`, `frame-ancestors 'self'`; `/assets/*` is cached as immutable.
- **`backend/Reporting.Api/web.config`:** ASP.NET Core Module V2 in-process, server header and X-Powered-By removed, IIS body limit 50 MiB + 64 KiB (the API keeps its own lower per-route limits).
- **`scripts/Publish-Iis.ps1`:** builds Studio for the same origin, publishes the API and `Reporting.Migrations`, copies Studio into `site/wwwroot`, drops Development settings, refuses to package keys, tokens or `connections.json`, and writes `artifacts/iis/drp-iis-<version>-<commit>/` plus a zip.
- **`Reporting.Migrations create-signing-key <path>`:** writes a 3072-bit RSA key for `Identity:SigningKeyPath` and never overwrites an existing file, so a server needs no OpenSSL or PowerShell 7.
- **Runbook:** [DEPLOYMENT_IIS.md](DEPLOYMENT_IIS.md) (prerequisites, first install with `appcmd`, secrets outside the site folder, migrations, upgrade with `app_offline.htm`, troubleshooting). Template `deploy/iis/appsettings.Production.example.json`. Launcher `iis-package` runs the newest package in Development/Demo on 127.0.0.1:5080.
- **Evidence (2026-11-25):** smoke 350 (8 new `IIS package:` checks: root index, headers, immutable assets, web-root files cannot shadow `/v1`, API still needs auth, structured 404, GET/HEAD only, `/health`). Package built (site 23 MB, zip 12 MB). Published output run from its folder: Studio sign-in renders, `/assets` immutable, `/docs` and `/health` served, `/v1/datasets` 401. `create-signing-key` created a key and refused to overwrite it. **Not verified:** installation on a real IIS site, HTTPS and DRP sign-in through IIS.

### 23. Demo mode removed (2026-11-25, implemented, in review)

Owner's decision: remove Demo mode entirely to reduce complexity ([ADR-027](DECISIONS.md)).
- **One runtime mode:** the API always runs with SQL Server metadata (`DRP_Metadata`) and validated JWT. `Authentication:Mode` and `Store:Mode` no longer exist (removed from `appsettings.json`; any value is ignored). Startup refuses without `Metadata:ConnectionString` and an HTTPS `Authentication:Issuer` + `Authentication:Audience`. `/health` still returns `{"status":"ok","mode":"sql-metadata"}`.
- **Removed backend code:** `DemoStore`, `DemoDataSourceAdmin`, `DevelopmentDatasetCatalog`, `UnavailableSqlExecutionStore`, `ConfigurationMembershipResolver` (the `Tenancy:Enrollments` / `Tenancy:Memberships` fallback), `DemoAuthenticationHandler` and the public demo token, `appsettings.Development.json` and the in-memory HR fixture (`DemoHrFixture.cs`).
- **HR sample:** the dashboard definition moved to `database/samples/hr/hr-records-dashboard.json` (generated by `scripts/generate-hr-dashboard.py`; create it with `POST /v1/artifacts`). `scripts/generate-hr-sample.py` now writes only the tenant SQL script and `tests/fixtures/hr-expected.json`.
- **Contracts:** `admin-data-source-summary` `kind` is only `sqlServer` and `credential` is `configured | missing` (`developmentFixture` and `notRequired` removed) in the JSON Schema and `packages/contracts/src/admin.ts`. The API no longer returns 501 `capability_unavailable`; dataset and data source administration routes always exist.
- **Frontend:** Studio has no demo identity, no development-demo pill and no `VITE_DRP_AUTH_MODE`; it always shows DRP sign-in (or "Use an access token instead"). The host demo asks for a DRP access token kept in memory only, with a Disconnect button.
- **Local run:** Visual Studio profile **Reporting.Api (local SQL)** (also the default for `dotnet run`), VS Code compound **API + Studio**, Claude Code launchers `studio`, `host-demo`, `api-sql` and `iis-package` (now SQL in Development). Setup: [BUILD.md §6](BUILD.md#6-run-and-debug-in-an-ide).
- **Coverage dropped (deleted, not ported, by the owner's choice):** the HTTP part of the smoke suite and `HrSampleChecks` (smoke 350 → 149), the signed-JWT auth suite `Reporting.AuthTests` (210 checks, `npm run test:auth`) and all Playwright E2E (20 tests, `tests/e2e`, `npm run test:e2e`, `tests/contracts/validate_http.py`). CI no longer runs Playwright. HTTP, auth and tenant-isolation behaviour is now covered only by `Reporting.SqlTests`, which needs a disposable SQL Server.
- **Verify gate order:** Python contract tests → .NET build into `.local/verify-build` → C# contract parity → smoke → SQL suite (only with `DRP_SQL_TEST_ADMIN_CONNECTION`) → typecheck → build → Vitest.
- **Evidence (2026-11-25):** Verify exit 0 — Python contracts 25, C# contracts 76, smoke 149, Vitest 166 (20 files). SQL suite NOT RUN (last recorded pass 2026-11-07, 294 checks). No auth suite and no Playwright any more. **Not verified:** HTTP, auth and tenant isolation after the change (needs the SQL suite on a disposable server).

### 24. Secure embed links (TASK-027, ADR-028; 2026-11-26, implemented, ready for review)

Owner's request: Power BI-style embed links. Decision ADR-028, accepted with the owner's changes (token 120 min default, 12 h max; export on by default; HTTP and HTTPS frame origins).
- **Minting:** `POST /v1/embed/tokens` for API clients with `embed:issue` plus `artifacts:read` and `artifacts:execute` (and `export` for export links): the scope rule was added after the security self-review found that `embed:issue` alone would have opened data. The token is an RS256 DRP JWT with `token_use=embed`, the artifact, its published version, its datasets, locked filters/parameters and the export flag. Every dataset of the artifact must accept each locked field, so no visual can run unrestricted. Issue and refusal are audited (`embed_token`) without the token.
- **Enforcement:** a pipeline branch lets an embed token reach only its artifact's published read, query, export (when allowed) and datasets (`EmbedTokens.Route`); locked filters are added on the server to every query and to every query an export runs; viewer filters on locked fields → 400; republication → 409; membership is checked on every request, so disabling the client stops its tokens. Each embed token has its own rate limit (`Identity:EmbedRequestsPerMinute`, default 600).
- **Page:** `/embed/{id}` (second Vite entry `embed.html`, `<EmbeddedReport>`) served by `StudioHosting` with `frame-ancestors 'self' <Embed:AllowedFrameAncestors>`, `no-store`, `no-referrer`; 404 when no origin is configured. The token travels in the URL fragment, is removed from the address bar and stays in memory.
- **Studio:** **Embed…** on a published report shows the allowed origins, server calls, iframe code and the HTTP/export warning (`EmbedPanel`, `GET /v1/embed/settings`). The viewer now loads only the datasets an artifact uses (`getDataset`) and takes `allowExport`, `lockedFields`, `lockedParameters`.
- **Contracts:** `embed-token-request/response/settings.v1`, OpenAPI paths and scope, C# and TS mirrors, `embed:issue` in the API client scope enum and the OAuth scope pattern.
- **Independent security review (2026-11-26)** and fixes:
  - **P1:** a node with DRP accounts off that still trusts DRP's key treated API client and embed tokens as a person's token (no locks, no scopes). Such tokens are now refused (401) wherever `Identity` is off.
  - **P2:** embed tokens outlived changes to their client. Every embed request now re-reads the client's state and scopes (disabled, expired or a removed scope apply at once); a link expires no later than its client; minting needs `datasets:read` as well; the audit records each link's `jti`.
  - **P2:** minting many tokens multiplied the per-token rate limit. All embed tokens of one client now share `Identity:EmbedClientRequestsPerMinute` (default 3000) on top of the per-token limit. The server-wide export capacity (2 at a time) stays as it is until TASK-010.
  - **P3 fixed:** viewer values for locked parameters are refused (400 `embed_parameter_locked`) and exports print the locked values; the embed page sends a full Content Security Policy (`script-src 'self'`, `connect-src 'self'`, `base-uri 'none'`, `object-src 'none'`); the audit quotes the viewer label. **P3 left:** embed tokens share the API `aud` (other systems must check `token_use`); dashboard PDFs are built from browser pictures; locks are validated against the latest dataset version at mint (fails closed).
- **SQL suite (2026-11-26):** first full run since 2026-11-07, on the owner's local `SQLEXPRESS02` (owner's choice; the suite creates and drops only `DRP_Task004_*` databases): **373/373**, including 39 embed checks. Four stale tests from earlier tickets were corrected so the suite could finish: three TASK-023 checks (a temp-table procedure is now captured, not refused; a count read the wrong database; grants were read before they were granted) and one TASK-008 check updated to ADR-025 (the creator may export; another tenant may not), with the owner's approval.
- **Evidence (2026-11-26):** Verify exit 0: Python contracts 26, C# contracts 84, smoke 205, Vitest 176 (21 files). Live check on the owner's dev data passed (six disposable "Embed check (TASK-027)" API clients were created; all are disabled). Browser: allowed origin renders the locked report with the strict CSP; another origin is blocked; host page at 1280, 960 and 375 px; Studio **Embed…** panel by keyboard. API log contains no token. **Bug found by the live check and fixed:** report exports rejected locked filters.
- **Not verified:** server-side export capacity under load (shared with TASK-010).

### 25. Public links / "Publish to web" (TASK-028, ADR-029; 2026-11-26, implemented, ready for review)

Owner's request: a Power BI-style public link. A deliberate exception to CTX-08, recorded in CONFLICT-029 and accepted by the owner.
- **Model:** a link is a hidden API client (`drp.ApiClients.IsPublicLink=1`) with grants on one published artifact and its datasets; `drp.PublicLinks` (migration 013) holds the SHA-256 of the `drpl_` URL secret, the locks and the revocation record. `/p/{secret}` serves the embed page, which exchanges the secret (in the body) at anonymous `POST /v1/public/session` for a 15-minute embed token (`src=public`) and renews it.
- **Administration:** `GET/POST /v1/admin/public-links`, `POST …/{id}/revoke` (workspace administrators); Studio **Publish to web…** on published reports (warning to acknowledge, export off by default, optional expiry, URL and iframe shown once) and an admin **Public links** page (list, revoke with confirmation).
- **Independent security review (2026-11-26):** no P0. Fixed: **P1** anonymous viewers could filter by any field and set parameters (row-by-row oracle) — now only shown dimensions with click operators, no parameters; **P2** turning the feature off blocked revocation — list and revoke now always work; **P2** anonymous load — smaller per-token and per-link budgets, 300 sessions per link, IPv6 /64 keys; **P3** hidden-client marker column, creator's query right checked, refused sessions no longer audited row by row. Residual risks are listed in ADR-029.
- **Evidence (2026-11-26):** Verify exit 0: Python contracts 27, C# contracts 87, smoke 217, Vitest 185 (22 files). SQL suite on the owner's local `SQLEXPRESS02`: **429/429** including migration 013 and 55 public-link checks.
- **Migration 013 on the owner's dev `DRP_Metadata` (2026-11-26, owner: "Áp migration lên đi e"):** applied with `.local/sql-dev/migrate.ps1`; version 13, `drp.PublicLinks` and `IsPublicLink` present. From now on an API built from older code (schema 12) does not start against this database.
- **Browser check (2026-11-26, AC-08):**
  - Studio: Publish to web → link and iframe shown once.
  - `/p/…` without sign-in: real data, no parameters, no export; the secret only in the session body; headers noindex, no-store, no-referrer, `frame-ancestors *`.
  - Public links → Revoke with the keyboard → confirm → Revoked; the page then shows "This link is no longer available".
  - Fixed during the check: the Created date was in UTC (now local dd/mm/yyyy); focus moves to Cancel on confirm and back to Revoke (Vitest 10/10 in `public-links.test.tsx`).
  - The revoked test link "Browser check TASK-028" stays in the dev database.

### 26. IIS: SQL connection string, SQL Server certificate, HTTP and HTTPS (ADR-030; 2026-11-26)

Owner: "chuyển về dạng kết nối qua connection string để chạy qua web api iis"; answers: DRP_Metadata on IIS, trust the SQL certificate, HTTP and HTTPS must both work.
- **Finding:** the metadata connection was already a plain connection string (`Metadata:ConnectionString`; user secrets only on the developer machine). The API run as Production with the dev string stopped with "Metadata SQL configuration is invalid." because it has `TrustServerCertificate=True`; without it the connection must trust the SQL Server certificate. The dev SQL Server 172.20.126.7 was not reachable from this machine at the time (TCP 1433 timeout), so the trusted-certificate path is not verified against it.
- **Change:** `Identity:AllowHttp` (default false): refresh cookie Secure on HTTPS, not Secure on HTTP requests; startup warning while on (`RefreshCookiePolicy`, `Program.cs`). No change to SQL rules.
- **Docs:** DEPLOYMENT_IIS §3.1 (SQL Server certificate, `HostNameInCertificate` when connecting by IP, keep `Server=` as registered), §4.3 (HTTP binding + `Identity:AllowHttp`), troubleshooting rows; ADR-030; AUTH; `.env.example`; production settings template.
- **Evidence:** smoke 218/218 (new cookie rule check). Not verified: sign-in over HTTP on a real IIS host; the certificate steps on the owner's SQL Server.

### 27. Data source management (TASK-029, ADR-031; 2026-11-27, implemented, ready for review)

Owner: the Data sources screen is cluttered and hard to use, a source cannot be edited, and there is no access per group or user. ADR-031 accepted ("Approve, start TASK-029"); groups and roles follow in TASK-030.
- **Metadata (migration 014):** source display name, description and last test; `drp.DataSourceGrants` (Use, Manage) and the view `drp.EffectiveDataSourceGrants`; the binding trigger allows credential rotation on published sources (server and database stay fixed); existing Data Engineers keep Use on existing sources.
- **API:** `PUT /v1/admin/sources/{alias}` edits (a new reference must resolve to the same server and database, else 409 `source_target_changed`); `GET/PUT …/access` and `GET …/activity`; Test connection stores the last result. Source routes check Use / Manage / "All data sources" through the view; dataset authoring (approved objects, drafts, validate, publish, Excel import) needs Use on the object's source.
- **Studio:** the Data sources page is a searchable table with a status filter (name, database, status, last test, counts, your access); a source opens in tabs (Overview, Objects, Access, Activity) with each main action at the top; Edit dialog; 3-step Register dialog (credential, name, register and test). Actions the caller cannot use are not shown.
- **Deviation from ADR-031 §6:** the register dialog tests the connection right after registering, because there is no test route for an unregistered credential.
- **Evidence:** SQL suite 479/479 on `.\SQLEXPRESS02` (migration 014 grants and seed; Use/Manage/none on every route and on authoring; edit, rotation, other-target refusal, trigger; access list writes and refusals; activity); Python contracts 28, C# contracts 99; Vitest (data sources 15, client). Browser walk on the owner's dev data after migration 014 and an IIS redeploy (owner approved 2026-11-27): list, test, tabs, dialogs, 390 px; see TASK-029 AC-09.

### 28. User groups and preset roles (TASK-030, ADR-031; 2026-11-27, ready for review)

Owner: "Start TASK-030".
- **Metadata (migration 015):** `drp.UserGroups`, `drp.UserGroupMembers`, group dataset/report/data source grants; views `drp.EffectiveMembershipCapabilities`, `drp.EffectiveDatasetGrants`, `drp.EffectiveArtifactGrants`; `drp.EffectiveDataSourceGrants` re-created with group grants.
- **Every check reads the views:** catalog and query (`SqlMetadataRepository`), reports and pins (`SqlArtifactStore`), dataset authoring, data sources, sign-in `isAdmin` (`SqlIdentityService`), user administration (`SqlUserAdminService`).
- **Roles:** Viewer, Report Creator, Data Engineer (+ All data sources), Admin; the same mapping in `Roles` (C#), the view and Studio. Older flag combinations show as Custom.
- **No lock-out:** every user and group change re-checks the caller's effective Admin before commit (409 `cannot_lock_out_self`).
- **API:** `GET/POST /v1/admin/groups`, `PUT/DELETE /v1/admin/groups/{id}`; users gain `role`, `groups`, `effective`; `updateUser` accepts `role`.
- **Studio:** Users and access has People and Groups tabs; a role picker per person; "Access from groups"; the Groups tab (role, members, dataset/report grants, data source Use/Manage, delete with confirmation); the data source Access tab lists groups.
- **Found while testing:** `DROP VIEW` drops its grants, so 015 grants SELECT on the re-created view again and its down script restores the 014 grant (the empty rollback check caught the fingerprint mismatch).
- **Evidence:** SQL suite 521/521 on `.\SQLEXPRESS02` (42 new: migration grants, access only through a group on catalog/query/reports/authoring/sources, disable and leave, Admin through a group, four lock-out paths, roles, isolation and validation, API client refused, audit, delete); smoke 233; contracts Python 29, C# 106; Vitest (users and groups 12, data sources 15, client 19). Not verified at first: the browser walk on the owner's dev data.
- **Browser check (owner: "Yes, apply and redeploy"):** migration 015 applied to dev `DRP_Metadata` (version 15); IIS redeployed (health 200, sign-in check passes). Walked People/Groups, the role picker, a test group (Report Creator, one member, one dashboard) shown under "Access from groups" and deleted after confirming, the data source Access tab with groups, and 390 px without horizontal scroll.
- **Bug found by the browser check:** the access catalog returned 503 on the dev server. `COALESCE(DisplayName, Alias)` mixed `Alias` (`Latin1_General_100_BIN2`) with the database collation and could not be sorted. Fixed with `Alias COLLATE DATABASE_DEFAULT`; the SQL suite now calls the catalog (two checks, 523/523). Before this, no SQL test called the catalog.

### 29. Report library menu page (owner request, 2026-11-27, ready for review)

Owner: the Report library sat under the designer where nobody saw it, and should have its own menu.
- **Studio menu:** BUILD now has **Report library** (the page after sign-in) and **Reporting Studio**.
- **Report library page (`ReportLibrary`, SDK):**
  - a table of every report and dashboard the person may open (name, type, status: Draft, Published vN, "Unpublished changes");
  - search by name, filter by type and status, item count, empty, no-match and error-with-retry states;
  - Open shows a published item with Embed / Publish to web (admins), and "Back to Report library" returns to the list;
  - Edit / Continue editing opens it in Reporting Studio; "+ New report" starts one.
- **Reporting Studio:**
  - new props `showLibrary` (default true, so hosts keep the list under the designer; Studio passes false) and `request` (open a draft or start a new report);
  - Studio stays mounted while other pages are open, so an unsaved draft survives a menu change;
  - a request that would drop unsaved changes asks first ("Keep editing" / "Discard and open").
- **Shared:** `ArtifactViewerPanel` (viewer plus Embed and Publish to web) is used by both pages; `ReportViewer` gains an optional `backLabel`.
- **Tours:** the View tour points at the new page; the Data tour's first step pointed at a list removed in TASK-029 and now points at the data source table.
- **Race fixed:** the Users and access form now resets in a layout effect, so an edit right after Save is never overwritten. Seen once as a flaky Vitest failure.
- **Evidence:**
  - Vitest 205/205 (library 5 new; Studio request and unsaved-changes test); verify gate exit 0.
  - Browser check on the local IIS site with dev data: the list, Open with back, Edit into Studio, an unsaved title kept across a menu change and the discard prompt (the test title was discarded, never saved), and 390 px with no horizontal scroll and the row actions stacked.
- No contract or backend change.

### 30. Datasets page redesign (owner request, 2026-11-27, ready for review)

Owner: "tiếp tục nâng cấp UI/UX màn hình này" (Dataset management).
- **Problems found:**
  - the left list showed drafts, so one dataset (`hr.turnover`) appeared three times (v1, v2, v3);
  - a published version was a greyed-out form;
  - each field was a 230 px card (17 fields = long scroll);
  - the menu said "Data Engineer", the breadcrumb "Dataset management" and the heading "Trusted data starts here.".
- **Menu and heading:** both are now "Datasets".
- **List** (`DatasetManager`): one row per dataset ID, with:
  - columns: source object, latest published version (and how many), draft in progress, field count;
  - search and status filter (published, draft in progress, never published);
  - empty and no-match states.
  - With no datasets yet, the page opens on a new dataset.
- **Editor:**
  - "← All datasets";
  - version chips to switch between v1…vN and the draft;
  - the steps Save draft → Validate → Publish with done/current marks (text, not colour only);
  - a sticky action bar that says what to do next (for example "Add the business grain to validate.");
  - published versions read as text instead of greyed controls;
  - "Create next version" is titled "<name>: next version" / "New version after vN".
- **Fields:** a compact table:
  - columns: include, source column and type, display label, field ID, role "Dimension (group by)" / "Measure (total)", calculations as a multi-select dropdown (checkbox list that stays open; the button shows "Sum, Count" or "None"; new `MultiSelect` primitive in `src/ui`, ADR-020 style), and "Report authors can: Filter / Sort";
  - search, Include all, Clear all, "N of M included";
  - an invalid or duplicate field ID is marked on the row with the reason;
  - below 1180 px each field is a card.
- **Unsaved changes:** going back, switching version or starting a new dataset asks first ("Keep editing" / "Discard changes").
- **Tours:** the Data tour points at the new list and actions.
- **Evidence:**
  - Vitest 210/210 (Datasets 16: the 11 existing tests pass unchanged; new tests cover grouping, filters, versions, field tools and ID errors, the next-step text and the unsaved-changes guard); verify gate exit 0.
  - Browser check on the local IIS site with dev data: one row for `hr.turnover` (v3, 3 versions); opened v3 read-only; next-version heading; the field table without horizontal scroll at 1440 and 1280; cards at 390 px with no horizontal scroll. Nothing was saved to the dev data.
- **Deploy incident (fixed):**
  - a CSS build error (a stray brace) and a deploy started while the package was being rebuilt left the local site at 503 for a few minutes;
  - the next clean build and deploy restored it (health 200).
- No contract or backend change.

### 31. HTTP partner sites (ADR-030 addendum; owner request, 2026-11-27, ready for review)

- **Request:** partners whose web apps run on `http://` must be able to integrate.
- **Before:** embed frame origins already accepted `http://` (ADR-028). CORS origins had to be `https://` outside Development, so an HTTP partner could not call the API from the browser with the React SDK.
- **Change:**
  - new `backend/Reporting.Api/CorsConfiguration.cs`; CORS origins use the embed origin rule (`EmbedEndpoints.IsOrigin`) in every environment;
  - the API logs a startup warning outside Development when any CORS origin is `http://`;
  - methods and headers unchanged.
- **Docs:** ADR-030 addendum (accepted risk), DECISIONS, DEPLOYMENT_IIS (4.3 and troubleshooting), EMBEDDING_SDK, README, `.env.example`, and the partner guide in `docs/partner-api` (EN/VI, Word and PDF rebuilt).
- **Evidence:**
  - smoke suite 237 checks PASS (4 new `cors:` checks); verify gate exit 0;
  - local IIS site redeployed with `http://localhost:8091` as partner origin (CORS and embed);
  - in a browser, a static page on `http://localhost:8091` read the API's 401 through CORS and framed `/embed/…`;
  - the same page on `http://127.0.0.1:8091` (not listed) was blocked: no CORS header, and `frame-ancestors` refused the iframe.
- No contract change; no SQL change.

### 32. Shared accounts (TASK-031, ADR-032 D4; 2026-11-27, ready for review)

- **Risk closed:** a workspace Admin could reset the password, unlock, or change the name or e-mail of an account that is also in another workspace. Shared accounts already exist through `create-admin` on an existing login. That meant a takeover across workspaces.
- **Server:** such changes return 409 `account_shared`, without naming the other workspace, and leave one audit row with outcome `account_shared`. Role, groups, grants and "enabled in this workspace" still work. Only enabled memberships elsewhere count.
- **CLI:** new `Reporting.Migrations reset-password <loginName>` for the operator (audited `account_password_reset`, no actor).
- **Contract:** `AdminUser.accountShared` (required); 409 on update, reset-password and unlock in OpenAPI.
- **Studio:** a "Shared account" badge; read-only name and e-mail with an explanatory note; Reset password and Unlock hidden.
- **Evidence:**
  - SQL suite (`.\SQLEXPRESS02`) 543/543, 17 new checks;
  - verify gate exit 0 (contracts 29, smoke 237, Vitest 213 with 2 new).
- **Not verified:** browser walkthrough; concurrent two-connection test. The local IIS site still runs the previous build.

### 33. Platform area: many workspaces (TASK-032, ADR-032; 2026-11-27, ready for review)

- **What it adds:** workspaces can now be managed without SQL.
  - A platform administrator, granted by `Reporting.Migrations platform-admin grant <login>`, opens **Platform administration** in Studio.
  - There they create a workspace with its first administrator (a new account with a temporary password, or an existing one), rename it, turn it on or off, set its public-link switch and add or remove its administrators (never the last one).
  - Under **Accounts** they reset, unlock or turn off any account, including shared ones.
  - Workspace administrators gain **+ Add existing account** in Users.
- **Security:**
  - The platform token names no tenant and works only on `/v1/platform/*`; those routes take nothing else.
  - The role is read from the database on every call. Responses carry counts only, and every action is audited with its actor.
- **Migration 016;** contracts additive (10 new schemas, `isPlatformAdmin`).
- **Evidence:**
  - SQL suite (`.\SQLEXPRESS02`) 626/626, including 83 platform checks over HTTP;
  - smoke 246; contracts Python 30, C# 115; Vitest 226;
  - verify gate exit 0.
- **Not done:** migration 016 on the dev `DRP_Metadata` (owner's go-ahead), browser walkthrough, IIS redeploy. Until 016 is applied, the API built from this code refuses to start against the dev database (schema 15).

### 34. UI language: English and Vietnamese (TASK-033 phase 1, ADR-033; 2026-11-27, ready for review)

- **What it adds:** the tool can be used in Vietnamese.
  - A language switcher sits on the sign-in, change-password, token and workspace-picker pages and in both top bars; each language is named in its own language.
  - The choice is kept per browser in `drp.locale` (every storage access in try/catch) and sets `<html lang>`. English stays the default.
  - Hosts embedding the SDK pass `locale="vi"` (and optional `messages` overrides) to `ReportingProvider` / `DynamicReportProvider`.
- **How:** a home-grown layer in `packages/react-sdk/src/i18n/` (about 180 lines, no new dependency): typed catalogs, `useT`, interpolation, plurals through `Intl.PluralRules`, `Intl` formatters, and `describeError`, which turns a known server error `code` into Vietnamese while keeping the server's English text as technical detail. 21 catalogs, roughly 950 keys per language.
- **Scope:** every phase-1 screen (shell, library, viewer, sources, datasets, users, groups, API clients, public links, platform, embed, onboarding, tours, `ui/` primitives). Phase 2 — Reporting Studio and the designers, `visuals/registry.ts`, `analysis.tsx` — is still English in both languages.
- **Numbers and dates** follow the locale, in UI metadata and in report tables and charts. Date-only values keep UTC, so the language never shifts a date.
- **Evidence:** verify gate exit 0 (contracts Python; C# contract 115; smoke 246; typecheck; build; Vitest 282/282, 56 new). `node scripts/check-i18n.cjs` (new, wired into the gate as a warning): 2 intentional hits. Browser: English by default, Vietnamese after switching, checked at 1440 and 390 px with no overflow or clipping.
- **Not done:** phase 2; server messages, exports and e-mails stay English; no per-account language on the server; the sign-in switcher is covered by tests and CSS, not by a browser walkthrough (that would have ended the owner's session).


### 35. UI language phase 2: designers and visuals (TASK-033, ADR-033; 2026-11-28, ready for review)

- **What it adds:** the last English-only screens now follow the language — Reporting Studio, the
  report designer, the visual designer and the analysis panels.
- **Visual registry:** `visuals/registry.ts` keeps its English text as the structure's documentation;
  `visuals/visual-text.ts` serves the translated names, and a test fails if the two drift.
- **Derived text** (measure names, the title a visual falls back to, designer hints, the KPI caption)
  follows the language too. It is never stored, so an author's own title and saved artifacts are
  untouched; default page names stay English on purpose.
- **The gate is strict:** `scripts/check-i18n.cjs` runs with `--strict` in `scripts/Verify.ps1` with
  an empty exemption list, so new hard-coded UI text fails verification.
- **Evidence:** verify exit 0 (contracts Python; C# contract 115; smoke 246; check-i18n strict clean;
  typecheck; build; **Vitest 314/314**). Browser in Vietnamese at 1440 and 390 px: designer, dashboard
  ribbon, visual gallery and derived titles all translated, no overflow or clipping.
- **Not done:** server messages, exports and e-mails stay English; no per-account language on the
  server; the sign-in switcher is covered by tests and CSS rather than a browser walkthrough.

### 36. Design-time cache of stored-procedure results (TASK-037, ADR-037; 2026-12-04, ready for review)

- **Why:** designing on `BIReport_EmployeeMasterDataset` waited 7.5–8.5 s per change, because every preview re-ran the procedure.
- **What it adds:**
  - Studio previews send `sourceCache: "use"`. The first one runs the procedure as before (read-only, rolled back) and, before the rollback, copies the captured rows with the Excel import writer into `reporting_cache.t_<guid>` in the source database. Later previews with the same dataset version and parameter values query that copy, for 10 minutes.
  - The canvas shows "Data as of HH:mm · Refresh data"; Refresh builds a new copy.
  - Registry `drp.ProcedureResultCache` (migration 019); cleanup job every minute, orphan sweep at start-up and hourly; 20 copies per source; `reporting_cache` is a reserved schema (never approvable as a source).
  - Viewers, published artifacts, exports and any `/v1/query` call without `sourceCache` stay live.
- **Tenant setup:** `database/tenant/reporting_cache.sql` (DBA, per source database). Without it, or without an Excel import writer, nothing changes for that source.
- **Evidence:** `node scripts/verify.cjs` exit 0 with the SQL suite on `.\SQLEXPRESS02`: Python contracts 37, C# contracts 118, smoke 303, SQL suite 733 (14 new cache checks), check-i18n strict clean, typecheck, build, Vitest 384/384 (36 files). No `DRP_Task004%` database left behind.
- **Not done:** speed not measured on `ezhr-prd` (no writer, schema not created: needs the DBA); the data source screen does not yet say whether the cache is available; migration 019 is not applied to the owner's metadata database (the API there refuses to start on 018 until it is).

### 37. React Aria Components replace the Radix primitives (TASK-038, ADR-038; 2026-12-05, ready for review)

- **Why:** the owner asked for a UI-library replacement fitting the tool's criteria (embedded SDK, no global CSS, `--drp-*` tokens, WCAG 2.2 AA) after the deployed walkthrough (docs/ux/UX-009); Radix development has slowed, and React Aria adds a path to keyboard drag & drop.
- **What changed:** `react-aria-components` 1.23.0 (pinned, Apache-2.0) replaces `radix-ui` behind the ADR-020 wrappers in `packages/react-sdk/src/ui/` — Select/OptionSelect, Menu, MultiSelect (list still stays open while ticking), Popover, Toggle, IconButton — plus the date-field calendar popover and the onboarding HelpMenu. Wrapper APIs are unchanged; no screen file changed. `styles.css` state selectors moved to React Aria's data attributes (`data-selected`, `data-focused`, `aria-expanded`); `--radix-*` variables replaced by `--trigger-width` and fixed max-heights.
- **Deliberate behaviour changes:** a select trigger is a `button` named "<shown value> <label>" (ARIA-wise richer than the old bare `combobox`); open popups are modal to assistive tech. Tests drive controls through `ui/test-utils.ts` (`pressEnter` — React Aria presses fire on key up — `selectTrigger`, `closeMenu`); jsdom gets a `CSS.escape` polyfill.
- **Evidence:** Vitest 384/384 (36 files); `tsc` build clean; `THIRD_PARTY_NOTICES.md` regenerated (15 packages, Radix gone). Full verify gate: see TASK-038.
- **Browser check (2026-12-05, local Studio, owner signed in):** Help menu, Zoom/Paper size selects, visual ⋯ menu, + Add field picker, Show title toggle all render and work at 1440×900; 390 px stacks correctly; no new console errors. The Radix-era `[data-state]`/`[data-highlighted]` duplicates in two rules can be dropped in a later cleanup.


### 38. Studio designer polish from the owner's screenshot (2026-12-05)

- **Why:** the owner's 1920×150 % screenshot of the Vietnamese report designer showed field names cut to one letter in the Cột cards ("E…"), truncated names in the Dataset Explorer, the "Thu phóng" label breaking mid-word, and the Save/Publish topbar scrolled out of view.
- **What changed (frontend only):**
  - Cột cards: the name now has its own full-width line (ellipsis + title tooltip, ✕ beside it); the type chip and ↑ ↓ ⇅ moved to a second row. Name width went from 63 px to 162 px at a 1536 px viewport.
  - Dataset Explorer rows show a compact glyph-only type chip (`FieldTypeChip compact`); the full type stays in the row tooltip and accessible name.
  - `.drp-zoom-control` labels no longer wrap mid-word.
  - `.drp-studio-topbar` is sticky under the host topbar (`--drp-sticky-top`, set to 52 px by `.drp-app`; static under 760 px), so Save draft/Publish stay reachable — part of UX-009 U6.
- **Found while testing:** switching the UI language discards an unsaved draft without a confirm → UX-009 U16 (not fixed here).
- **Evidence:** Vitest 384/384, tsc clean, check-i18n strict clean; before/after measured in the browser pane on the dev build.

### 39. UI/UX refresh for laptop screens (Impeccable pass, owner request, 2026-12-05)

- **Brief:** "modern, easy for a first-time user, responsive on laptop sizes (phones out of scope)". The owner chose to modernize the existing teal-on-white system (ADR-020 tokens stay) across the whole app.
- **What changed (frontend only, no contract or migration impact):**
  - **Typeface actually loads.** The SDK has always asked for Inter, but Studio never shipped it, so Windows rendered Segoe UI. `apps/studio/src/fonts.css` self-hosts Inter v20 (variable, 100–900) from `apps/studio/public/fonts`, with the **Vietnamese** subset (without it every accented letter falls back to the system font). Loaded by the Studio and embed entries.
  - **Theme refresh** (`styles.css`, "Theme refresh" block, overrides only): semantic tokens (success / warning / info / danger), a cool second neutral for side panels and toolbars, themed browser surfaces (selection, caret, thin scrollbars), tabular numerals for tables and KPIs, fixed heading scale, one focus ring recipe, invalid / disabled / pressed input and button states, card hover lift (off under `prefers-reduced-motion`), and the remaining greenish legacy hex values mapped to the slate ramp. The active nav item is a tint plus weight (no side bar).
  - **Sign-in, change-password and workspace picker:** the uppercase "REPORTING STUDIO" / "WELCOME, NAME" kicker above each heading is gone; the greeting is a plain sentence under the heading (`change.hello`, `pick.signedInAs`).
  - **Fixed Studio shell on laptops (UX-009 U6, ≥1025 px):** Report and Dashboard designers fill the window below the app topbar and only their panes scroll, whatever rows sit above (steps, quick-start banner). Measured: document height = window height at 1280×800, 1366×768 and 1440×900 in both modes (Dashboard was 896 px in an 800 px window).
  - **Containment fix:** scroll panes are now the containing block for their visually hidden helpers (`.drp-sr-only` labels, React Aria `HiddenSelect`, dashboard live regions). Those absolute elements escaped the pane clip and stretched the page to 3,879 px in an 800 px window (regression from §38's compact type chips and the ADR-038 selects).
  - **Collapsed sidebar rail:** group labels (DỰNG / DỮ LIỆU / QUẢN TRỊ) printed over the icons because a later compact pass re-set their font size; they are a hairline divider again.
  - **KPI cards (UX-009 U9):** no "For the selected dataset" caption under every number; only an active filter shows a caption (`kpi.allData` removed).
  - **Language switch keeps the draft (UX-009 U16):** the session bootstrap effect depended on callbacks that changed with the language, so switching re-opened the workspace, reset the page to the library and remounted Studio. The shell now reads the language from a ref; switching re-renders in place. Verified: a 4-column unsaved draft survived EN → VI with no extra `/v1/auth/session` call.
- **Not reproduced:** UX-009 U10 (slicer title disappears after a selection). On the current build the title stays before a selection, after one and after "Clear selection" (Studio dashboard preview); the Viewer derives the title from the field, not the selection. Likely fixed since the deployed build.
- **Concurrent work in the same files:** another agent edited `studio.tsx`, `report-designer.tsx`, `studio.test.tsx`, `shell.css` and `styles.css` (sections 10–12: full-screen focus mode, collapsible report panes, compact typography) on 2026-12-05 12:22–12:47. This pass did not change that work; it only adds rules after it.
- **Evidence:** `npm run typecheck` clean; `node scripts/check-i18n.cjs --strict` clean; Vitest 386/386 with `--testTimeout=30000`. With the default 5 s timeout, 2–3 long `studio.test.tsx` journeys time out while the dev servers run; the same tests time out on the committed tree without these changes. Browser checks on the dev build (`api-sql` + `studio`, owner signed in) at 1280×800, 1366×768 and 1440×900.

---

## 4. Commands Executed & Test Results

Latest run: 2026-11-19, after TASK-021, the HR records sample, TASK-022 and TASK-023, in the repository root `e:\MyProject\Self-ServiceReporting`:

```bash
# Verification gate: contracts, .NET build, C# contract/smoke/auth tests, typecheck, build, Vitest
npm run verify
# Result:
# - Python contract tests: 20 passed
# - C# contract serialization checks: 57 passed
# - Smoke suite: 279 checks passed
# - Signed JWT auth suite: 210 checks passed
# - Typecheck and production build: 0 errors (Radix prints harmless "use client" directive warnings)
# - Vitest: 13 files, 120 tests passed

# Browser E2E (Studio on 5173, demo API on 5050)
npx playwright test
# Result: 19 passed, three consecutive full runs (HTTP parity: 180 checks)

# SQL Server suite (needs DRP_SQL_TEST_ADMIN_CONNECTION to a disposable instance)
# Result: NOT RUN
```

---

## 5. Issues Encountered & Root-Cause Solutions

| Issue Encountered | Root Cause | Engineering Resolution |
|-------------------|------------|------------------------|
| `git status` failed with `fatal: not a git repository` | The root workspace `e:\MyProject\Self-ServiceReporting` was not initialized as a git repo. | Cloned upstream Apache Superset into dedicated subfolder `upstream/superset/` which has its own git tree and commit history. |
| `python tests/validate_contracts.py` not found | Outdated test script path in legacy documentation. Contract tests reside in `tests/contracts/test_contracts.py`. | Updated run command to standard `npm run test:contracts` (`python -m unittest discover -s tests/contracts -v`). |
| `MSB3027: file locked by Reporting.Api` | A live `Reporting.Api` process was running on port 5050 in the background. | Confirmed the running API instance was healthy via `Invoke-RestMethod http://127.0.0.1:5050/health`. Used `scripts/verify.cjs` which targets `.local/verify-build` to bypass binary file locks. |
| `require('./index')` failed in `context.test.tsx` | Vitest runs in ESM mode where CommonJS `require()` fails on local module paths. | Replaced `require('./index')` with top-level ESM `import { DynamicReportProvider, ... } from './index'`. |
| `Found multiple elements with text: Dashboard draft loaded...` | An extra duplicate `<div className="drp-notice-banner">` was mistakenly inserted at line 870 in `studio.tsx`. | Removed the duplicate notice element, leaving the single canonical notice at line 1280. |
| Syntax error in `index.ts:24: Expected ">" but found "client"` | `index.ts` is a pure TypeScript file (`.ts`), not `.tsx`. Inline JSX tags are invalid syntax in `.ts`. | Used `createElement(ReportStudio, { client, onSaved: onSave })` and `createElement(DatasetManager, { client, onPublished })` with `import { createElement } from 'react'`. |

---

## 6. Next Steps & Sprint Roadmap

Order and scope follow [BACKLOG.md](BACKLOG.md). The 2026-11-10 list renamed TASK-014/015 and referenced a non-existent `Reporting.Data` project; it is replaced by:

1. **Verified blockers** (see [DOCS-SYNC-2026-11-15.md](DOCS-SYNC-2026-11-15.md)): the metadata grants (migration 007), the `verify.cjs` exit code, the PDF font licence bit and the host-demo token gate were fixed on 2026-11-15. The SQL suite has not yet been run against migration 007. Still open: the artifact export permission (PO decision) and items 6–11.
2. **TASK-014: Tenant isolation E2E, revoke/permissions and export tests** (P0, QA/Security):
   - SQL-mode journeys including allow-view/deny-export and revocation.
   - Rate limiting can be proposed here as an addition.
3. **Finish TASK-010:** isolated export worker and short-lived private export storage.
4. **TASK-015: Release** (deployment, migration rollback, observability, docs, UAT). Publishing npm/NuGet packages first needs the licence decision (ADR-010, Proposed).
