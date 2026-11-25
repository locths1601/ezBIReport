# ADR-025 — Export dashboards to PDF (as on screen) and Excel (data)

- Status: **Accepted by the owner on 2026-11-22** ("PDF như màn hình + Excel số liệu"; the creator of an artifact gets the export right by default). Implemented with [TASK-025](../TASK-025.md).
- Related: ADR-019 (dashboard execution), ADR-024 (runtime parameters), TASK-008 (artifact grants, `CanExport`).

## Context

- `POST /v1/artifacts/{id}/export` renders **table reports** only, on the server: paginated PDF (TrueType font, Vietnamese text) and XLSX. Dashboards return 422 `export_not_supported`.
- Viewers now change procedure parameters (ADR-024) and click charts to cross-filter. An export should match what they are looking at.
- Exports need `CanExport` on the artifact. Creators did not get it, so nobody could export without an operator's SQL; administrators can now grant it (ADR-026).

## Decision

1. **Excel (data) is built on the server.**
   - One sheet per visual of the chosen dashboard page (all pages when no page is given). Slicers and visuals without data are skipped.
   - Each sheet starts with the dashboard, page and visual names, the parameters, the filters and the export time, then the data with column labels and typed cells.
   - The server runs each visual's published query exactly as the viewer does: report and page filters, the viewer's **parameters** and the active **cross-filter** (applied where the visual's dataset has that field). Drill-down levels are not exported.
   - Visuals run together, so a procedure dataset still runs once per export (ADR-023 amendment 2).
   - A visual that reached the 500-row limit is exported with a warning line instead of failing, because that is what the viewer sees.
2. **PDF (as on screen) is captured in the browser and assembled on the server.**
   - The browser draws the visible dashboard (title, parameters, filters, visuals) into JPEG images, cut between visuals into at most 10 page slices, and sends them with the export request.
   - The server checks the export right and the published version, validates each image (real baseline or progressive JPEG, 8-bit, gray or RGB, at most 6000 px per side and 4 MB), and writes an A4 PDF: one slice per page, fitted to the page, with the server's own header (dashboard name, version) and footer (export time, page number).
   - Charts keep the exact look of the screen; text inside the images is not selectable. Fonts that the browser cannot embed fall back to system fonts.
   - The image is what the viewer's browser shows. Someone could alter it before sending; the server only vouches for the header and footer. This is no weaker than a screenshot, and the export right still controls the button and the endpoint.
3. **Reports** keep the existing server PDF and XLSX, and now also take the viewer's parameters.
4. **The creator of an artifact gets `CanExport`** together with the other owner rights. Existing artifacts are not changed; administrators grant export on the Users and access page.
5. **Contract (additive):** `export-artifact.v1` gains optional `parameters` (as in `query.v1`), `filters` (the active cross-filter), `pageId` and `snapshot` (`[{ image: base64 JPEG, width, height }]`, dashboards and PDF only). The export route accepts bodies up to 12 MB; every other route keeps its limit.

## Consequences

- No new dependency: ClosedXML and the existing PDF writer are reused; the browser capture uses SVG `foreignObject`, which Chrome, Edge and Firefox support.
- PDF output of dashboards is raster at about 1.5× screen resolution, large enough to print A4 sharply. A vector PDF of every visual type would need a server-side chart renderer; not planned.
- Drill-down state and per-visual sorting changed in the viewer are not part of the Excel file.
- Exports remain synchronous with the existing limits (2 at a time, 60 seconds, 5000 rows for reports). Scheduled or emailed exports are out of scope.
