# Visualization Toolbox & Contextual Guidance

## Core interaction model

The visualization toolbox appears in **Designer**, not as a substitute for dataset preparation. A customer first selects a **published, granted** dataset. All visual bindings use stable field IDs and published dataset version, never raw SQL identifiers from the client.

### Dashboard palette (MVP P0)

| Visual | Required field bindings | Validation | Short tooltip (English baseline) |
|---|---|---|---|
| KPI | 1 numeric measure with valid aggregation | Numeric measure exists; aggregation approved | **KPI** — Show one important total or average. Choose a numeric measure, such as Revenue. |
| Table | ≥1 visible field | Field published/granted | **Table** — Show records or grouped values in rows and columns. |
| Bar | 1 categorical dimension + 1 aggregated numeric measure | Cardinality limit; categories bounded | **Bar chart** — Compare a measure across categories, such as Revenue by Region. |
| Line | 1 date/time dimension + 1 aggregated numeric measure | Date type and time grain valid | **Line chart** — See how a measure changes over time. |
| Pie | 1 categorical dimension + 1 aggregated numeric measure | Category limit; nonnegative values if required by visual | **Pie chart** — Show the share of a whole across a small number of categories. |

### Paginated Report palette (MVP P0)

| Tool | Required properties | Tooltip |
|---|---|---|
| Table | At least one field | **Table** — Add a printable table. Choose columns from the field list. |
| Text / Title | Text (plain/safe templated fields only if supported) | **Text** — Add a report heading or explanatory label. |
| Group | 1 approved groupable field | **Group rows** — Organize rows by Region, Customer, or another groupable field. |
| Subtotal | Numeric measure + compatible group | **Subtotal** — Show an approved aggregate for each group. |
| Page settings | Paper size / orientation / margins | **Page setup** — Control A4 orientation, margins and page headers. |

**Not P0 by default:** full SSRS Matrix/Tablix, report charts, script expression editor, arbitrary joins, custom HTML/JS visual plugins. Scope change requires PO sign-off.

## Toolbox behavior

1. Display visual name **beside** icon where space allows; never use icon-only as the only discoverability path.
2. Tooltip available on pointer hover **and keyboard focus**; accessible name/description for screen readers.
3. Disabled visual shows **why** (e.g. `Requires a numeric measure`) and an action `Choose a measure`, not a silent grey button.
4. Click-to-add is the primary accessible path; drag-and-drop is an accelerator and has a keyboard alternative.
5. On adding a visual, open **field binding** panel with required slots and sample hints.
6. Preview uses real authorized Query API or clearly labeled demo fixtures; request cancellation/stale-response guards required.
7. Each visual can be moved/reordered/resized (dashboard) or configured in document flow (report) as relevant.

## Binding panel (example)

```text
Bar chart — Revenue by Region
[Category]      Region             [Change]
[Value]         SUM(Revenue)       [Change]
[Sort]          Revenue descending
[Max categories] 12
[Format]        Currency (VND)
[Info]          All data is filtered by selected date range.
[Preview]       [Apply]
```

Show field type icons, readable display names, and metadata description on hover/focus. Warn if aggregations would misrepresent grain, missing fields, or type coercion.

## Contextual tooltip content standard

- **What** it does (one sentence, ≤18 words in English).
- **When to use** (optional one simple scenario).
- **What it needs** (required field type / aggregate).
- **Why disabled** when applicable, specific next action.
- No SQL syntax in customer copy. No claim that any dataset is suitable for a KPI until its fields are inspected.
- Avoid tooltips for information essential to task completion; required labels must stay visible.

## Data trust cues

- Field chips: `Dimension`, `Measure`, `Date`, `Numeric` with textual labels, not color only.
- Preview indicates actual dataset, **pinned version**, active filters, row/aggregate scope, time of refresh, and demo/live status.
- For zero data, distinguish `No rows in dataset` from `No results match filters`.
- For chart errors display the visual ID/title, readable recovery and correlation ID; do not show a blank white box.
