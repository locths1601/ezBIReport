# Screen Blueprints (text wireframes, not mock implementation)

## S-01 — Workspace Home / First run

```text
[Workspace ▾] / Overview                         [? Help] [Profile]
Hello, what would you like to build?
[Create report] [Create dashboard] [Browse datasets]

Getting started [0/3]  (dismissable / revisit from Help)
1 Discover an approved dataset [Browse]
2 Choose a report or dashboard [Open designer]
3 Preview, save and publish [Learn how]

Recent reports                 Recommended datasets
...                            ...
```

Empty catalog CTA differs by role. Do not show inaccessible buttons. Display sample route only when demo fixtures are explicitly enabled.

## S-02 — Data Sources (DE only)

```text
Data Engineering / Data Sources             [+ Register alias] [Import Excel]
Search sources    [Status filter]    [Tenant/workspace if permitted]
Alias          Type        Health       Used by       Last check    Actions
Sales Primary  SQL Server  Healthy      4 datasets    today         View/Test
Excel Orders   Excel       Imported     1 dataset     yesterday     View lineage

[Alias details]  Display name / source type / tenant scope / status
                 Secrets configured? YES/NO (never show value)
                 Connection test logs and correlation ID
```

**MVP rule:** connection details/credentials are provisioned by privileged server-side flow; do not design a browser form that asks a customer for connection string. Separate SQL alias registration from Excel file import. Provide restricted error details, not raw SQL credentials.

## S-03 — Dataset Management (DE only)

```text
Data Engineering / Datasets                        [+ New dataset]
[All] [Draft] [Validated] [Published] [Deprecated] (status proposal)
Search dataset | Source | Owner | Published version | Access | Action

New dataset wizard:
Step 1 Source (approved SQL View OR imported Excel snapshot)
Step 2 Fields (friendly names, types, role, aggregations, grain)
Step 3 Bounded preview & validation (row count/quality flags)
Step 4 Grants & publish review
[Back] [Save draft] [Publish version]
```

Fields and source names are not automatically publishable; DE must validate grain/type. Report consumers see only a published version, not draft changes.

## S-04 — Dataset Catalog (customer)

```text
Datasets                                          [Search] [Categories]
[Sales Orders]  Owner Data Team  12 fields  Updated ...
Description ...  [Explore fields] [Create report] [Create dashboard]

[Dataset details]
  What each row represents (grain)
  Fields: Order Date (date), Region (category), Revenue (currency)
  Approved measures and filters
  Version / last updated / access status
```

Never show raw SQL, connection secrets or physical table names to customer.

## S-05 — Report Designer

```text
[< Reports] Report name [Draft • Unsaved]  [Preview] [Save] [Publish]
Dataset: Sales Orders v1     [Change dataset]    [? Help] [Tutorial]
+-------------------+----------------------------------+----------------+
| Dataset Fields    | Design Canvas (A4 / zoom)        | Properties     |
| Search fields     | Header                           | Selected Table |
| Dimensions        | [Title]                          | columns        |
| Measures          | [Table]  + add group             | group          |
| Calculated        | Footer / page number             | subtotal       |
|-------------------|----------------------------------| format         |
| Report Tools      | Preview section (tab/collapsible)| validation     |
| [Table] [Text]    | Empty/data/error distinct        |                |
+-------------------+----------------------------------+----------------+
```

MVP report tools: **Table, Text/Title, Group, Subtotal, Page Header/Footer** and a properties panel; a full Matrix and embedded report charts may be P1 unless accepted explicitly. Drag/drop must have click-to-add and keyboard alternative.

## S-06 — BI Dashboard Designer

```text
[< Dashboards] Dashboard name [Draft • Unsaved] [Preview] [Save] [Publish]
Dataset: Sales Orders v1      [Filters ▾] [Help]
+-------------------+----------------------------------+----------------+
| Fields            | Dashboard Grid                   | Visual config  |
| Search, types     | [KPI: Revenue] [Bar: Region]     | Visual type    |
|-------------------| [Table: Top regions]             | X dimension    |
| Add visualization |                                  | Y measure      |
| KPI / Table       | [Add visual empty slot]          | Sort / Limit   |
| Bar / Line / Pie  |                                  | Labels / Units |
+-------------------+----------------------------------+----------------+
```

Add visualization workflow: choose type → choose required field roles → preview → configure → save. If incompatible, show field-role guidance. Cross-filter must expose active filter chips and Clear all. Do not imply server-side aggregated values are known until query succeeds.

## S-07 — Artifact Viewer & Publish

Draft and Published must be visually distinct. Publish opens readiness dialog: dataset pinned version, missing fields, blocked query, current permissions, output summary. Publishing creates immutable version; unsaved changes warning appears when navigating away. Viewer shows refresh/filter context and export permissions.

## Responsive / embedded composition

- ≥1280px: Fields | Canvas | Properties three-panel layout.
- 768–1279px: Collapsible Fields and Properties, center canvas priority; persist selected tab.
- Narrow embedded container: one main surface at a time with accessible tabs/drawers; no inaccessible offscreen Publish/Save.
- For paginated canvas preserve zoom/pan; do not shrink body text below readable size to fit entire A4.
