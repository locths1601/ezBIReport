# DATASET DESIGN & SEMANTIC LAYER

**Product:** Dynamic Reporting Platform (DRP)
**Target Personas:** Data Engineer (Publishing), Customer Report Creator (Consumption)
**Primary Principle:** Business users never write raw SQL. Datasets are curated semantic abstractions.
**Precedence:** [PROJECT.md](PROJECT.md) and [PRD.md](PRD.md) decide scope. This document describes the design, not approval.
**Last synchronized:** 2026-11-15 (the 2026-11-10 version described a visual join builder as the MVP design. That conflicts with PROJECT §4 and PRD §4 and has been moved to §4 below as an unapproved idea.)

---

## 1. MVP Dataset Model: one approved source per dataset

In the MVP, each dataset version is bound to exactly **one** server-approved source object:

- an approved SQL Server **view, table or stored procedure** in the tenant database (registered in `drp.ApprovedViews`, kind in `ObjectKind`; [ADR-023](adr/ADR-023-source-object-types.md)). A stored procedure runs with fixed parameter values, and its result is aggregated in a temporary table inside a transaction that is always rolled back. Or:
- the schema-bound view created by an Excel snapshot import (`reporting_import.v_<guid>` in the tenant database).

Customers and Data Engineers **cannot create joins** in DRP. If a dataset needs data from several tables, the join belongs inside the approved view, where the Data Engineer has documented its grain (PRD §4: "`SUM(revenue)` on a join without guaranteed grain → no customer joins in MVP").

The public dataset contract (`contracts/dataset.v1.schema.json`) exposes only logical fields. It never contains the physical schema, object, column names or source binding:

```json
{
  "schemaVersion": 1,
  "id": "sales.orders",
  "version": 1,
  "name": "Sales Orders",
  "description": "Approved sample order revenue",
  "grain": "One row per order",
  "fields": [
    { "id": "region", "label": "Region", "dataType": "string", "role": "dimension", "allowedAggregations": ["count"], "filterable": true, "sortable": true },
    { "id": "revenue", "label": "Revenue", "dataType": "decimal", "role": "measure", "allowedAggregations": ["sum", "avg", "min", "max", "count"], "filterable": true, "sortable": true }
  ]
}
```

This is `examples/dataset.json`. The mapping from field ID to physical column is stored server-side only (`drp.DatasetVersions.ColumnMappingsJson`).

---

## 2. Server-Side Semantic Validation (implemented)

To prevent injection and integrity violations:
1. **Identifier verification:** fields must belong to the published dataset version and the caller's grant. Physical column names come only from that version's server-side column mappings. Unknown or client-invented identifiers are rejected with `400`.
2. **Type and role safety:** dimensions must have the dimension role. Aggregations must be in the field's allowed list; anything other than `count` needs a numeric field.
3. **Filter operators** (the same for all types; values are checked against the field type):
   - `eq`, `ne`, `gt`, `gte`, `lt`, `lte`
   - `in` with 1–100 values
   - `isNull` with no value
   - Date values use `yyyy-MM-dd`. Strings are limited to 256 characters.
   - There is no `contains`, `starts_with`, `between`, `before` or `after` in v1.
4. **No user-controlled SQL text:** identifiers are bracket-quoted (`[schema].[view]`, `[column]`) from server metadata, and every filter value is an ADO.NET parameter (`@p0`, `@p1`, ...).

---

## 3. Dataset Lifecycle & Immutable Versioning (implemented, TASK-005)

```
[Draft Created] ──> [Field Curation] ──> [Validate]
                                              │
                                              ▼
[Published vN+1] <── [Re-inspect & compare hash] <── [Publish]
       │
       └──> Artifacts published earlier stay pinned to their version;
            new publications pin the latest version.
```

1. **Draft:** the Data Engineer picks an approved view (or an Excel snapshot view), curates field IDs, labels, roles, allowed aggregations, filterable/sortable flags and the grain, and saves draft revisions (`drp.DatasetDrafts`, optimistic revision).
2. **Validate:** the server inspects the live object (at most 200 columns; procedures are described with `sys.dm_exec_describe_first_result_set_for_object`, not executed), checks the curated fields against it and computes a SHA-256 `SchemaHash`.
3. **Publish:** the server re-inspects the view, compares the hash, writes an immutable `drp.DatasetVersions` row with the next version number plus validation evidence (`drp.PublishedDatasetValidations`) and an audit row. Published versions cannot be edited or deleted (database triggers).
4. **Artifact pinning:** pins are recorded when an **artifact is published**, not when it is created (`drp.ArtifactVersionDatasetPins`). A later dataset version does not change the published artifact.
5. **Grants:** publishing does not create `drp.DatasetGrants`. Grants are currently provisioned by an operator.

---

## 4. Not in MVP: visual join builder (idea only, not approved)

An earlier draft proposed a declarative join DSL (`baseTable`, `joins[{type, table, on[...]}]`). It is **out of MVP scope** (PROJECT §4: "Customer tự tạo joins SQL" and "Multi-dataset joins" are P1/P2) and is **not implemented**.

Reconsidering it requires a PO decision, an ADR, a grain/fan-out policy for aggregates and a new contract version. Related backlog item: TASK-017 (P1, advanced semantic layer).
