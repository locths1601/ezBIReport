# ADR-036 — Report paper sizes and page setup

- Status: **Accepted by the owner on 2026-12-03** (scope "Khổ giấy + tùy chỉnh": preset sizes plus a custom size).
- Owner's request (2026-12-03): "cho phép người dùng cấu hình được page setup tại 'Report'", with an SSRS *Report Properties → Page Setup* screenshot (units, paper size, width/height, orientation, margins).
- Related: report v2 page settings (`reportPageV2`: orientation, margins, header, footer, page number); PDF writer `TrueTypePdfWriter`, Excel renderer `ReportFileRenderer`.

## Context

Report v2 fixed `page.size` to the constant `"A4"`. Orientation and margins were already editable in the inspector's Page tab. Authors who print on Letter, Legal, A3 or a pre-printed form could not match the paper, and the PDF export was always A4.

## Decision

### D1. Contract (report v2 only, additive)

- `page.size` is one of `A3`, `A4`, `A5`, `Letter`, `Legal`, `custom`.
- `page.widthMm` and `page.heightMm` (integers, 100–600 mm) are **required** when `size` is `custom` and **forbidden** otherwise.
- Custom dimensions are in the portrait sense; `orientation: landscape` swaps them, the same as for preset sizes. Preset sizes: A3 297 × 420, A4 210 × 297, A5 148 × 210, Letter 215.9 × 279.4, Legal 215.9 × 355.6 mm.
- Margins keep their 5–40 mm range. The smallest custom side (100 mm) still leaves 20 mm of content with the widest margins.
- Report v1 stays A4 only. Every existing v2 report is still valid (A4, no dimensions), so no migration is needed and `schemaVersion` stays 2.

Mirrors: `contracts/artifact.v1.schema.json` (`reportPageV2`, `if/then/else`), `backend/Reporting.Contracts/Models.cs` (`ReportPage.WidthMm`, `HeightMm`), `packages/contracts/src/index.ts` (`ReportPaperSize`, `ReportPageV2`). OpenAPI references the schema file, so it needs no change. Server rules: `Validation.Queries` with `ReportPageGeometry.IsValidSize`.

### D2. Exports

- **PDF** pages use the report's size and orientation (`ReportPageGeometry.Dimensions`). A4 output is byte-for-byte the same as before (the golden file did not change).
- **Excel** sets the matching paper (`A3Paper`, `A4Paper`, `A5Paper`, `LetterPaper`, `LegalPaper`). Excel has no custom paper size, so a custom page leaves the printer's default paper; the page setup screen says so when a custom size is chosen.

### D3. Designer

- A **Page setup** dialog opens from the Report toolbar (the paper button, e.g. "▤ A4 · Portrait") and from the tools palette. It edits a copy and applies on **OK**; **Cancel** or Escape discards it; focus returns to the button.
- The same fields show in the inspector's Page tab, applied as they change: units, paper size, width and height (read-only for preset sizes), orientation, margin presets and the four margins.
- **Units** (millimetres or inches) are a display preference kept in the browser (`localStorage`, key `drp:report-page-unit`); the report always stores whole millimetres, so an inch value is rounded to the nearest millimetre.
- The design canvas draws the page at its real size and orientation.

## Consequences

- An older SDK build that reads a report with a non-A4 size still shows it (it only drew A4), but draws it as A4. Studio and the API ship together, so this only affects a host app pinned to an older SDK.
- The published viewer is not page-accurate today (it shows a page-like card); unchanged by this ADR.
