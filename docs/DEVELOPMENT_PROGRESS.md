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
