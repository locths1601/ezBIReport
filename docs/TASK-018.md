# TASK-018 — Power BI-style dashboard editor (step A)

**Status:** Implemented 2026-11-15, in review (approved by the owner/PO on 2026-11-15). Evidence in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) §3.6.
**Dependencies:** TASK-011, TASK-012, dashboard visuals phase 1 ([ADR-017](adr/ADR-017-dashboard-chart-library.md)).
**Interface owner:** Frontend SDK. **Contract or migration impact:** none. The layout uses the existing `widgetLayout` (`x`, `y`, `w`, `h`) of `artifact.v1`.

## Purpose

The dashboard mode of `ReportStudio` looks like a form with a small canvas in the middle. Users who know Power BI expect a large canvas, panes on the right, and visuals they can place and size freely. This ticket changes the editor layout and the canvas. It does not add visual types or query features (TASK-019, TASK-020).

## Scope

1. **Editor layout (dashboard mode only; report mode is unchanged).**
   - A ribbon above the canvas: insert visual buttons, undo/redo, refresh, and "Full screen".
   - The canvas takes the remaining width.
   - Three panes on the right, in Power BI order: **Filters**, **Visualizations** (type gallery, Build and Format tabs), **Data** (dataset and field list). Each pane can be collapsed to a narrow strip and expanded again.
   - "Full screen" covers the browser window with the editor and hides the quick-start banner and report library. Escape or the same button leaves it.
2. **Grid canvas.**
   - 12 columns, fixed row height. Each visual is placed at its stored `x`, `y`, `w`, `h`.
   - Drag a visual by its handle to move it. Drag the corner handle to resize it. Other visuals move down out of the way; the layout then closes empty rows above (vertical compaction).
   - Keyboard: on the move handle, arrow keys move by one cell; Shift+arrow keys resize. A live region announces the new position and size.
   - Overlapping or out-of-range layouts from older drafts are repaired when loaded, in reading order.
   - The chart fills the card height.
   - Under 720 px wide, visuals stack in one column in reading order.
3. **Published dashboards** (`DashboardViewer`) use the same grid placement, so they look like the editor.
4. **Editing.**
   - Undo/redo for dashboard edits (Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z), up to 100 steps.
   - A "More options" menu on each visual: Duplicate, Show as table / chart, Focus mode, Remove.
   - Shortcuts on a selected visual: Delete removes it, Ctrl+D duplicates it.
   - Removing a visual is undoable, so it needs no confirmation dialog.

## Non-goals

- New visual types, legend/series field, visual titles (TASK-019).
- Pages, filters pane levels, drill-down, time grain, Top N (TASK-020).
- Free-form pixel positioning (the grid is kept so layouts stay responsive).

## Acceptance criteria

- [x] In dashboard mode no left column is shown. At 1440 px the canvas is about 850 px (59 %) in full screen and about 600 px next to the app sidebar (was about 500 px). The 60 % target is met only with the Data pane collapsed.
- [x] Filters, Visualizations and Data panes are on the right. Each collapses and expands. Collapsed panes keep an accessible name.
- [x] Moving a visual with the mouse or keyboard changes its `x`/`y`. Resizing changes its `w`/`h`. Saved drafts keep the new layout.
- [x] No two visuals overlap after any move, resize, add, duplicate, remove or load.
- [x] Published dashboards place visuals at the same grid positions as the editor.
- [x] Undo and redo restore widget layout, fields, type and options.
- [x] Duplicate creates a copy below the original with a new id. It refuses past 20 visuals with a message.
- [x] Full screen hides page chrome and returns focus to the toggle on exit.
- [x] No horizontal scroll at 390 px wide.
- [x] Existing Vitest, Playwright, smoke and contract suites pass.

## Test plan

- Vitest for the pure layout functions: collision, compaction, move, resize, repair of legacy layouts, bounds.
- Studio tests: pane collapse, keyboard move/resize, undo/redo, duplicate, delete shortcut.
- Viewer test: grid placement from `layout`.
- Playwright: drag a visual by mouse, resize it, undo, save, reopen; screenshots at desktop and mobile widths.
