# TASK-011 — BI Dashboard builder & visual registry

**Status:** In Review (Implementation and full regression suite complete; pending PO/UX signoff).  
**Dependencies:** TASK-006, TASK-008.  
**Scope:** Interactive Dashboard Builder in Studio, Widget Registry (KPI, Table, Bar, Line, Pie), 12-column Grid Layout editor and persistence, Dashboard draft lifecycle (saving, reopening from Library, optimistic revision checks, publishing), and multi-widget Viewer rendering.

## 1. Acceptance Criteria (from PRD US-BI-01)

- [x] **Visual Registry (All 5 Visual Types):**
  - `kpi`: Single metric display with label, value, and dataset subtitle.
  - `table`: Tabular view with headers, typed cell alignment, row rendering, and preview truncation note.
  - `bar`: SVG bar chart (horizontal/vertical) with scale, value indicators, and negative number safeguard.
  - `line`: SVG line / area trend chart over temporal or categorical dimensions with data points and axis labels.
  - `pie`: SVG donut / pie chart with proportional slices, percentage calculations, legend, and zero/negative handling.
  - All visuals handle empty, single-row, multi-row, null, zero, negative, and error states gracefully.

- [x] **Dashboard Builder in Studio:**
  - Toggle between Report Designer and Dashboard Designer.
  - Add new widgets: Creator selects visual type (`kpi`, `table`, `bar`, `line`, `pie`), target dataset, dimensions, measures (with aggregation), filters, and sort.
  - Remove widget.
  - Edit existing widgets (change visual type, field bindings, title/id, query settings).
  - 12-column grid layout editor: Creator can change coordinates (`x`, `y`) and size (`w` from 1 to 12, `h`).
  - Persist widget definitions and layouts in `ArtifactDefinition` (`schemaVersion: 1`, `kind: "dashboard"`, `widgets: DashboardWidget[]`).

- [x] **Dashboard Draft Lifecycle & Persistence:**
  - Save dashboard drafts with optimistic revision tracking.
  - Open and reload saved dashboard drafts from `ArtifactLibrary` (allowing creators to resume editing drafts or published dashboards).
  - Publish dashboard artifacts, locking pinned dataset versions server-side.

- [x] **Dashboard Viewer:**
  - Render published dashboards in Studio Viewer and Embedded Host with 12-column responsive CSS grid layout matching widget coordinates.
  - Multi-widget parallel execution using `executeArtifact` / `query` endpoints with tenant isolation.

- [x] **Verification & Tests:**
  - Unit tests for visual components (KPI, Table, Bar, Line, Pie) covering positive, edge-case, and empty states (`packages/react-sdk/src/studio.test.tsx`).
  - Unit tests for Dashboard Editor actions (add, edit, remove, resize, layout persistence, draft resume).
  - E2E Playwright test covering end-to-end dashboard creation, editing, layout manipulation, saving, publishing, and host rendering (`tests/e2e/baseline.spec.ts`).

## 2. Implementation Summary

1. **Visual Registry Components (`packages/react-sdk/src/shared.tsx`):**
   - Added pure-SVG zero-dependency Line chart (`LineChartVisual`) with point markers, category axes, and hover tooltips.
   - Added pure-SVG donut/pie chart (`PieChartVisual`) with computed arc paths, segment hover titles, and an accessible percentage legend.
   - Enhanced Bar chart (`BarChartVisual`) with value labels, dimension keys, and negative-number fallback to table view to avoid radial/bar scale inversion.
   - Enhanced Table visual with scroll overflow, alignment, and formatting.
   - Enhanced KPI metric card with dataset origin subtitle.

2. **Dashboard Designer Canvas (`packages/react-sdk/src/studio.tsx`):**
   - Added widget explorer with direct visual type buttons (`+ KPI`, `+ Bar`, `+ Line`, `+ Pie`, `+ Table`).
   - Widget editor panel supports visual type selection, title customization, query fields (dimensions, measures, filters, sort), and 12-column grid coordinates (`layout.x`, `layout.y`, `layout.w`, `layout.h`).
   - Dynamic canvas grid rendering matching widget spans `gridColumn: span ${w}`.
   - Enabled dashboard draft loading, optimistic revision tracking, and publishing workflows directly from the Studio.

3. **Dashboard Viewer (`packages/react-sdk/src/viewer.tsx`):**
   - Renders 12-column responsive CSS grid matching `widget.layout.w` and `widget.layout.h`.
   - Executes parallel widget queries against `/api/query` and handles errors per widget card.

4. **Library Integration (`packages/react-sdk/src/library.tsx`):**
   - Enables opening both report drafts and dashboard drafts into the designer canvas.

5. **Test Coverage & Verification:**
   - 42 Vitest tests passing in `@drp/react-sdk`.
   - Multi-widget dashboard E2E test passing in Playwright.
   - 100% full verification script passing (`npm run verify` across Python contracts, .NET, TypeScript, and SQL integration).
