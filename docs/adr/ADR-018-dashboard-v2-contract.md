# ADR-018 — Dashboard definition v2: pages, field-well encoding, titles, more visual types

- Status: **Accepted by the owner on 2026-11-15** (steps B and C approved; ticket [TASK-019](../TASK-019.md)).
- Date: 2026-11-15.
- Context: Dashboard definition v1 has one list of widgets with 5 types. A widget's role for each field is implied: `dimensions[0]` is the category and every measure is a series. That cannot express stacked or clustered charts (which dimension is the legend?), combo charts (which measures are lines?), scatter plots (which measure is X?) or tooltip-only values. Widgets have no title, and there are no pages. TASK-020 adds pages and filters at three levels, so the container must exist before then to avoid a v3.
- Decision: add `schemaVersion: 2` for `kind: "dashboard"` in `artifact.v1.schema.json`, next to version 1.
  - `pages`: 1–10 pages `{ id, name, widgets }`; 1–20 widgets per page; at most 60 widgets in total. Widget ids are unique across the whole definition, because `execute-artifact.v1` addresses a widget by `componentId`.
  - Widget v2 = v1 widget plus:
    - `title` (optional, 1–200 characters). Without it, clients derive a title from the fields.
    - `encoding` (required): which query output goes to which well.
      - `category` (0–4 dimension ids; more than one is a drill hierarchy, used by TASK-020), `series` (one dimension id), `values`, `secondaryValues`, `tooltips` (measure output ids, up to 10 each), `size` (one measure output id).
      - Every id must be a query output: a dimension field id, or a measure output id (`alias`, else `${aggregation}_${field}`). Every query dimension must appear in `category` or `series`, so the grouping a reader sees matches the query.
    - `type` adds `card`, `matrix`, `column`, `stackedBar`, `stackedColumn`, `percentStackedColumn`, `area`, `stackedArea`, `combo`, `donut`, `scatter`, `treemap`, `funnel`, `gauge`, `slicer` (20 types in total).
    - `options` adds `showTitle`, `showGridlines`, `xAxisTitle`, `yAxisTitle` (up to 100 characters), `gaugeMax`, `gaugeTarget` (numbers).
  - Type rules (server-enforced, and mirrored by the Studio registry):

    | Type | Category | Series | Values | Other |
    |---|---|---|---|---|
    | `kpi`, `gauge` | none | none | exactly 1 | |
    | `card` | none | none | 1–10 | |
    | `table` | any | none | any | at least one field |
    | `matrix` | ≥ 1 (rows) | optional (columns) | ≥ 1 | |
    | `bar`, `column`, `line`, `area` | 1–4 | optional | ≥ 1; exactly 1 with a series | |
    | `stackedBar`, `stackedColumn`, `percentStackedColumn`, `stackedArea` | 1–4 | optional | exactly 1 with a series, else ≥ 2 | |
    | `combo` | 1–4 | none | ≥ 1 (columns) | `secondaryValues` ≥ 1 (lines) |
    | `pie`, `donut`, `treemap`, `funnel` | 1–4 | none | exactly 1 | |
    | `scatter` | 1 (points) | optional | exactly 2 (X, Y) | `size` optional |
    | `slicer` | exactly 1 | none | none | query has no measures |

- Execution is unchanged: the server runs each widget's pinned `query` only; `encoding`, `title` and `options` are presentation. A slicer runs a dimension-only query (distinct values) through the same Query DSL. Its selection becomes an `in` filter sent with `execute-artifact.v1` `filters`, which the server already validates against the pinned dataset.
- Compatibility:
  - Version 1 stays valid and readable everywhere. Studio opens a v1 dashboard and saves it as v2 (one page named "Page 1", encoding derived from the old implicit rule).
  - The viewer renders both versions.
  - Readers older than this change cannot render v2 dashboards; SDK and API ship together, so this is acceptable.
- Consequences: contract parity across JSON Schema, OpenAPI (which references the schema files), C# records and TypeScript types; contract tests for valid and invalid v2 examples; server validation of encoding and type rules.
