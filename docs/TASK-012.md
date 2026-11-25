# TASK-012 — BI Interaction / cross-filter

**Status:** In Review (Implementation and full regression suite complete; pending PO/UX signoff).  
**Dependencies:** TASK-011.  
**Scope:** Interactive dimension selection across dashboard visuals (Bar, Pie, Table, Line), cross-filter context propagation to compatible widgets, server-side filter validation (reject unknown/unauthorized fields), reset on clear, visual selection state & dimming, loading indicators, and stale response prevention via request abort controllers and generation counters.

## 1. Acceptance Criteria (from PRD US-BI-02)

- [x] **Interactive Visual Dimension Selection:**
  - Clicking a dimension on a Bar chart, Pie chart slice/legend, Table dimension cell, or Line data point creates an active filter context `{ field, op: 'eq', value }`.
  - Re-clicking the selected dimension value or clicking an explicit "Clear filter" button/badge resets the filter context to `null`.
  - Selected elements display a clear selected visual state (`.drp-interactive-selected`), while unselected sibling elements dim (`.drp-interactive-dimmed`).
  - Accessible keyboard interaction (Enter / Space) and ARIA attributes for interactive visual elements.

- [x] **Cross-Filter Propagation to Compatible Widgets:**
  - When an active filter is set, it propagates only to widgets with compatible dimensions (widgets sharing the same dataset or declaring the filtered dimension).
  - Widgets that do NOT support or contain the filtered dimension do NOT receive the filter, preventing invalid queries.
  - Resetting or clearing the filter restores all dashboard widgets to their baseline queries without reloading the page.

- [x] **Server-Side Validation & Security (Fail-Closed):**
  - Updated `executeArtifact` contract to accept optional `filters: QueryFilter[]`.
  - Backend `ExecutePublished` / `ExecutePublishedAsync` merges and validates filters against the pinned dataset schema using `Validation.Query`.
  - Fails closed on invalid fields, unknown columns, or unauthorized access; client never synthesizes raw SQL.

- [x] **Stale Response & Concurrency Prevention:**
  - Rapid filter changes abort in-flight requests using `AbortController`.
  - Generation counters ensure responses from earlier superseded queries are discarded if received out of order.
  - Clear loading indicator (`Filtering…` / `(Updating…)`) while filter queries resolve.

- [x] **Verification & Tests:**
  - Python contract tests verifying `execute-artifact.v1.schema.json` with and without filters (`tests/contracts/test_contracts.py`).
  - C# unit/smoke tests verifying `ExecuteArtifactRequest` with additional filters and invalid filter rejection (`Reporting.SmokeTests`).
  - React SDK unit tests in `viewer.test.tsx` and `studio.test.tsx` verifying click-to-filter, propagation, dimming, clear action, and stale response rejection (`packages/react-sdk/src/viewer.test.tsx`).
  - Playwright browser E2E test verifying end-to-end cross-filter interaction in published dashboard viewer (`tests/e2e/baseline.spec.ts`).

## 2. Implementation Summary

1. **Contract Parity & Server-Side Filter Execution:**
   - Updated `contracts/execute-artifact.v1.schema.json` to allow optional `filters: QueryFilter[]` conforming to JSON Schema Draft 2020-12.
   - Updated `packages/contracts/src/index.ts` and `backend/Reporting.Contracts/Models.cs` with `ExecuteArtifactRequest(..., IReadOnlyList<QueryFilter>? Filters = null)`.
   - Updated `SqlArtifactStore.cs` and `DemoStore.cs` to merge additional runtime filters into pinned queries and validate via `Validation.Query`, failing closed if unknown or unauthorized columns are referenced.
   - Added smoke test assertions verifying valid cross-filters return filtered rows and invalid fields return HTTP 400.

2. **Client Overload & Backwards Compatibility (`packages/client/src/index.ts`):**
   - Enhanced `ReportingClient.executeArtifact` to accept either `(id, compId, version, signal)` or `(id, compId, version, filters, signal)`.

3. **Visual Interactive Registry & Dimming (`packages/react-sdk/src/shared.tsx` & `styles.css`):**
   - Added `ActiveFilter` interface and passed `activeFilter` / `onSelectDimension` to `ResultBar`, `ResultPie`, `ResultTable`, and `ResultLine`.
   - Added keyboard handlers (`Enter` / `Space`) and ARIA roles for accessible interaction.
   - Applied `.drp-interactive-selected` to highlight selected items and `.drp-interactive-dimmed` (opacity: 0.38) to unselected siblings.

4. **Dashboard Viewer Cross-Filter Engine (`packages/react-sdk/src/viewer.tsx`):**
   - Added active filter state and banner with clear filter button.
   - Implemented compatibility check against dataset schema (`dataset.fields.some(f => f.id === activeFilter.field && f.filterable)`).
   - Incompatible widgets retain baseline results, avoiding query errors.
   - Implemented `AbortController` cancellation and `filterGeneration.current` counter to drop stale out-of-order responses.

5. **Studio Preview Cross-Filter Engine (`packages/react-sdk/src/studio.tsx`):**
   - Implemented click-to-filter dimension selection in Studio preview canvas with banner and clear filter button.

6. **Full Regression & E2E Coverage:**
   - 15 Python contract tests passing.
   - 43 C# contract tests passing.
   - 148 smoke tests passing.
   - 210 auth tests passing.
   - 294 SQL tests passing against local SQL Server.
   - 46 Vitest frontend tests across 6 test files passing.
   - 10 Playwright browser E2E tests passing.
   - Full `npm run verify` passing.
