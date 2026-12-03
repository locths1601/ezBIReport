# ADR-035 — Editing and removing approved source objects

- Status: **Accepted by the owner on 2026-11-29** (both recommended answers, recorded in [Owner's answers](#owners-answers-2026-11-29)). Ticket: [TASK-035](../TASK-035.md).
- Owner's request (2026-11-29): "sao user không có quyền xóa đối tượng ra khỏi Datasource" — then "thêm tính năng đó đi, xóa, edit nó".
- Related:
  - [ADR-015](ADR-015-dataset-authoring.md): approved views; datasets are written by `drp_dataset_author`.
  - [ADR-023](ADR-023-source-object-types.md) and [ADR-024](ADR-024-runtime-procedure-parameters.md): tables and procedures, and a procedure's default parameter values.
  - [ADR-034](ADR-034-deleting-reports-and-datasets.md) D8: approved objects were left out of the delete feature; this ADR closes that gap.

## Context

### Observed in code (2026-11-29)

- **Approving is one-way.** The API has `POST /v1/admin/sources/{alias}/views` and nothing else for an approved object: no route to rename it, change it or remove it, and no UI for either. A mistaken or duplicate approval stays for good (the dev workspace had `rpt_DateOfBirthList` approved twice).
- **The database already draws the line.** `TR_ApprovedViews_ImmutableTarget` (migrations 002, 009, 010) refuses, for an object that backs a **published** dataset (a row in `drp.PublishedDatasetValidations`):
  - a `DELETE`;
  - an `UPDATE` of its source, schema, object name, kind, procedure parameters or captured procedure result.

  It allows changing the display **name** and `IsEnabled`. `TR_ExcelImportSnapshots_ApprovedViewTarget` does the same for an object an Excel snapshot was imported into.
- **What points at an approved object** (all `NO_ACTION`): `drp.DatasetDrafts`, `drp.PublishedDatasetValidations`, `drp.ExcelImportSnapshots`.
- **Grants:** `drp_dataset_author` may `INSERT` and `UPDATE` `drp.ApprovedViews`, but not `DELETE`.

## Decision (proposed)

### D1. Edit

- **The display name** can always be changed. It is a label people read; nothing is computed from it, and the trigger already allows it.
- **A procedure's default parameter values** can be changed **only while no dataset uses the object** (no draft, no validation, no snapshot). Changing them re-runs the same result capture that approval runs, so the stored result shape stays true. Once a dataset uses the object they are locked, and the screen says why.
- **The target itself** (source, schema, object name, kind) is not editable. Pointing an approval at a different object is a different approval: remove it and approve the other one.

### D2. Remove

- **An object no dataset uses** is deleted outright, after a confirmation naming it.
- **An object a dataset uses** is refused with `409 approved_view_in_use`. The confirmation asks the dependants route first and names the datasets (and counts the Excel snapshots) to delete first, so the refusal is never a surprise. "In use" means any row in `drp.DatasetDrafts`, `drp.PublishedDatasetValidations` or `drp.ExcelImportSnapshots` that points at the object.

### D3. Who

The same people who may approve an object on that source may edit or remove it. The server rechecks every call.

### D4. Audit

Every rename, parameter change and removal writes one `drp.DataSourceAdminAudit` row (the table that already records approvals), with the actor, the source and the object.

### D5. Migration 018

`GRANT DELETE ON drp.ApprovedViews TO drp_dataset_author`, with a down script. Nothing else: an object that is in use is refused, so no child row is ever deleted, and no table or trigger changes.

### D6. Contracts

- `PUT /v1/admin/sources/{alias}/views/{id}` — `{ name, parameters? }`;
- `DELETE /v1/admin/sources/{alias}/views/{id}`;
- `GET /v1/admin/sources/{alias}/views/{id}/dependants` — which datasets use it.

All additive, in the four mirrors.

## Consequences

- Duplicate and mistaken approvals can be cleaned up from Studio, without SQL.
- Like migration 017, migration 018 must be applied to **both** metadata databases (the dev one on 172.20.126.7 and the ONEHR one on WIN-OI6T8GJEGQ6) together with the new build, because the API refuses to start on a schema it does not expect.

## Questions for the owner

1. **Removing an object a dataset uses:**
   - (a) refuse, naming the datasets to delete first;
   - (b) cascade: delete those datasets too, and therefore the reports built on them and their public links (ADR-034 D3).

   *Recommended: (a).* The dataset delete already cascades and shows its consequence on its own screen. Chaining it from here would delete datasets **and** reports from one click on a source page.
2. **Edit scope:** display name plus procedure parameter defaults while unused (D1)? Or display name only? *Recommended: D1 as written.*

## Owner's answers (2026-11-29)

1. **Removing an object a dataset uses: refuse and name the datasets** — (a), as recommended.
2. **Edit scope:** display name always; procedure parameter defaults while no dataset uses the object — D1, as recommended.
