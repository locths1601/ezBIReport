# ADR-017 — Apache ECharts for dashboard visuals

- Status: **Accepted by the owner on 2026-11-15.** The owner decided to adopt
  ECharts without a separate legal review. Phase 1 is implemented.
- Date: 2026-11-15.
- Context: Dashboard widgets (KPI, bar, line, pie, table) were drawn by hand
  with SVG and CSS in `packages/react-sdk/src/shared.tsx`. Adding the chart types
  people expect from BI tools (stacked and clustered columns, combo, area,
  scatter, treemap, funnel, waterfall, gauge, maps) by hand would be slow and hard
  to make accessible. A later phase also needs charts inside PDF exports.
- Options considered:
  1. Keep drawing charts by hand.
  2. Apache ECharts 6 (Apache-2.0).
  3. Recharts / Victory (React-only, SVG; fewer chart types, no server rendering
     path).
  4. Chart.js (canvas only; weak for print/PDF and screen-reader text).
- Decision: use **Apache ECharts 6.1.0** with the **SVG renderer**, imported
  module by module (bar, line, pie; grid, tooltip, legend, data zoom). It is
  loaded **lazily** (`visuals/chart-runtime.ts` → `visuals/echarts-setup.ts`), so
  hosts that never show a chart do not download it. Charts are built from a pure
  function (`visuals/chart-model.ts`) that turns a query result into an ECharts
  option, which keeps them testable without a browser.
- Phase 1 scope: no contract change. Field wells are a view over the existing
  `query.v1` fields: `dimensions[0]` is the category and each measure is a series.
  Widget options stay the existing `colorTheme`, `primaryColor`, `showLegend`,
  `legendPosition` and `showDataLabels`.
- Consequences:
  - Dependencies: `echarts` 6.1.0 (Apache-2.0), `zrender` 6.1.0
    (BSD-3-Clause) and `tslib` 2.3.0 (0BSD). All are free to use, including
    commercially, and do not require DRP's own source to be published.
  - Obligations when DRP is distributed:
    - Ship `THIRD_PARTY_NOTICES.md` with every distribution of DRP. It holds the
      licence and NOTICE texts.
    - Regenerate it with `node scripts/generate-third-party-notices.cjs` after
      upgrading these packages.
    - Do not modify ECharts files without marking the change.
    - Do not use the Apache or ECharts names to endorse DRP.
  - This decision does not settle DRP's own licence, which ADR-010 still covers.
  - Bundle: the lazy chart chunk is about 600 KB minified (about 206 KB gzip) in
    the Studio build. The main bundle is unchanged. Vite warns about chunks over
    500 KB; the warning is expected for this chunk.
  - Behaviour changes for existing dashboards:
    - Bar charts now draw negative values from a zero baseline instead of
      switching to a table. Pie charts still switch to a table.
    - Bar and line widgets with several measures now draw every measure, up to
      6 series. Before, only the first measure was drawn.
    - Clicking a category, or the empty space in its band, cross-filters as before.
  - Accessibility: each chart is a single tab stop. Arrow keys move between
    categories, Enter or Space filters, and a live region announces the focused
    value. Every visual can be switched to a table (Show as table).
  - Tests run ECharts under jsdom with an approximate text-measurement fallback.
- Follow-ups (need contract tickets and PO approval):
  - Phase 2: `encoding` field wells (axis / legend / values / tooltips) and new
    widget types.
  - Phase 3: time grain, count distinct and Top N in `query.v1`.
  - Phase 4: charts in PDF/XLSX exports.
