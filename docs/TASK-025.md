# TASK-025 — Export dashboards to PDF and Excel

- Decision: [ADR-025](adr/ADR-025-dashboard-export.md). Priority P0. Owner: Backend + Frontend.
- Depends on: TASK-008 (export right), TASK-020 (dashboard pages and filters), TASK-024 (parameters).

## Purpose

Viewers of a published dashboard download what they are looking at: a PDF that looks like the screen, and an Excel file with the numbers behind each visual, both with the parameters and filters they chose.

## Scope

- **Contract:** optional `parameters`, `filters`, `pageId`, `snapshot` on `export-artifact.v1`; C# and TypeScript; OpenAPI notes.
- **Server:** dashboard XLSX (sheet per visual), dashboard PDF from browser snapshots with server header and footer, parameters for reports, 12 MB body limit on the export route only, creator gets `CanExport`.
- **Viewer:** Export PDF and Export Excel buttons on published dashboards and reports (shown to every viewer; the server refuses those without the export right); progress and errors; the capture cuts pages between visuals.

## Acceptance criteria

- [x] Excel: one sheet per visual of the page, with dashboard, page, parameters, filters and export time above typed data (smoke; demo HR dashboard in the browser).
- [x] Excel uses the viewer's parameters and cross-filter, each visual only its own dataset's parameters, and the visuals run together (smoke; cross-filter in the browser). One procedure run per export follows from ADR-023 amendment 2 but was not measured.
- [x] PDF: the pages show the dashboard as on screen, with the server's header and footer (demo HR dashboard in the browser; smoke for the PDF structure).
- [x] Malformed, oversized or too many images are refused with 400 or 413 before rendering; the 12 MB limit applies to the export route only (smoke over HTTP).
- [x] Reports keep their PDF and XLSX (existing smoke checks). Report exports now pass the viewer's parameters too; no test covers that path yet.
- [ ] Without `CanExport` the export is refused as before (unchanged code path, not re-run); the creator of a new artifact gets `CanExport` (code change, not exercised against SQL Server).
- [ ] Verified on the owner's SQL Server with the turnover dashboard: **not done**, the server was unreachable.

## Non-goals

Drill-down state in exports, vector PDF charts, scheduled or emailed exports, exports by API clients without a browser (they can use Excel; PDF needs a snapshot).
