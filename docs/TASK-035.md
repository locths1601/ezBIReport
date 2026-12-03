# TASK-035 — Edit and remove approved source objects

- **Decision:** [ADR-035](adr/ADR-035-managing-approved-source-objects.md), accepted by the owner 2026-11-29: remove is refused while a dataset uses the object; edit covers the display name always and procedure parameter defaults while unused.
- **Priority / status:** P1, **In progress** (2026-11-29). Size: M. Owner: Backend + Frontend.
- **Depends on:** migration 017 (TASK-034), applied on both metadata databases.

## Goal & user impact

As a **data engineer**, I can rename an approved view, table or procedure, correct a procedure's default parameter values before anything is built on it, and remove a mistaken or duplicate approval — from Studio, without SQL.

## In scope / Out of scope

**In:**

- **Migration 018:** `GRANT DELETE ON drp.ApprovedViews TO drp_dataset_author`, with a down script.
- **Server:**
  - `PUT /v1/admin/sources/{alias}/views/{id}`;
  - `DELETE /v1/admin/sources/{alias}/views/{id}`;
  - `GET /v1/admin/sources/{alias}/views/{id}/dependants`;
  - the same authorization as approving, rechecked on every call;
  - a parameter change re-runs the procedure result capture;
  - one `drp.DataSourceAdminAudit` row per change.
- **Contracts in the four mirrors** plus client methods — additive.
- **Studio:** Edit and Remove on each approved object of the source screen; an edit dialog (name; parameters when allowed, otherwise locked with the reason); a remove confirmation that names the datasets in the way. Catalog strings in English and Vietnamese.

**Out:** retargeting an approval to another object; enabling or disabling a single object; cascade removal.

## Acceptance Criteria (Given / When / Then)

- [ ] **AC-01:** Given an object no dataset uses, when I remove it and confirm, then it disappears from the source and from the dataset picker, and a second remove returns 404.
- [ ] **AC-02 (refusal):** Given an object a dataset draft, a published dataset or an Excel snapshot uses, when I remove it, then 409 `approved_view_in_use`, the dependants route names those datasets, and nothing changes.
- [ ] **AC-03 (rename):** Given any object, including one behind a published dataset, when I rename it, then the new name shows everywhere and nothing else changes.
- [ ] **AC-04 (parameters):** Given an unused procedure, when I change a default value, then the result shape is captured again and stored. Given a used one, the parameters are locked and a change is refused with 409.
- [ ] **AC-05 (security):** A person without approval rights on that source, or in another workspace, gets 403 or 404, and no row changes.
- [ ] **AC-06 (audit):** Every successful rename, parameter change and removal writes one `DataSourceAdminAudit` row; a refused one writes none.
- [ ] **AC-07 (UI):** Edit and Remove are keyboard-reachable, the confirmation names the object and what blocks it, and both screens work at 390 and 1440 px in both languages.

## Interfaces & impact

- **Migration:** 018, grant only. Like 017, it must be applied to both metadata databases together with the new build.
- **Contracts:** additive.
- **Rollback:** 018 down revokes the grant; the routes then fail closed.

## Test plan / evidence

- SQL suite: AC-01..06 against the real triggers, two workspaces for AC-05.
- Contract tests for the new shapes.
- Vitest: edit dialog (locked and unlocked parameters), remove confirmation (free and blocked), both languages.
- `node scripts/verify.cjs`.

## Outcome

- Result:
- Human acceptance:
