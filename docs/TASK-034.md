# TASK-034 — Delete reports, dashboards and datasets

- **Decision:** [ADR-034](adr/ADR-034-deleting-reports-and-datasets.md), accepted by the owner 2026-11-28: **permanent delete**, dependants **deleted with it**, owner plus workspace administrators.
- **Priority / status:** P1, **In progress** (2026-11-28). Size: L. Owner: Backend + Frontend.
- **Depends on:** nothing. Migration 016 (TASK-032) must already be applied, as it is on the dev database.
- **Definition of Ready:** scope, dependencies, schema and permissions checked against the running database.

## Goal & user impact

As a **report author**, I can delete a report or dashboard I no longer need, from the library, without asking an operator to run SQL.

As a **dataset author or workspace administrator**, I can delete a dataset that is not in use.

## In scope / Out of scope

**In:**

- **Migration 017:** the `DELETE` grants listed in ADR-034 D6, with a down script.
- **Server:**
  - `IArtifactStore.DeleteAsync` and `IDatasetCatalog`-side dataset delete, each removing children in order in one transaction;
  - `DELETE /v1/artifacts/{id}` and `DELETE /v1/datasets/{id}`;
  - authorization per ADR-034 D2, rechecked server-side;
  - `GET /v1/artifacts/{id}/dependants` and `GET /v1/datasets/{id}/dependants`, so the confirmation can name what will go;
  - cascade: deleting a dataset deletes the reports that use it and their public links; deleting a report deletes its public links and their hidden clients;
  - one `drp.AuthAudit` row per delete (`artifact_delete`, `dataset_delete`).
- **Contracts in all four mirrors** (JSON Schema, OpenAPI, C#, TypeScript) plus the client methods — additive only.
- **SDK/Studio:**
  - a delete action in the report library and on the dataset screen;
  - a confirmation that states the concrete consequence (ADR-034 D4), keyboard-safe;
  - the dependants named in the confirmation, with the count on the confirm button.
- **Catalog strings** in English and Vietnamese.

**Out:**

- soft delete, a recycle bin or restore;
- deleting approved source objects, data sources, API clients, users, groups, workspaces;
- deleting a single dataset draft on its own;
- bulk delete.

## Context & Evidence

| Claim | Source | Status |
|---|---|---|
| No delete exists at any layer. | `backend/Reporting.Core/Ports.cs`, `contracts/openapi.v1.yaml`, `packages/client/src/index.ts` | Observed |
| Every FK to `Artifacts` / `Datasets` is `NO_ACTION`. | `sys.foreign_keys` on the running database | Observed |
| `drp_runtime` has no `DELETE` on `Artifacts`, `ArtifactVersions`, `ArtifactVersionDatasetPins`, `PublicLinks`; `drp_dataset_author` has none at all. | `sys.database_permissions` | Observed |
| A published artifact version pins a dataset version. | `drp.ArtifactVersionDatasetPins`, ADR-012 | Observed |
| A public link holds a hidden API client for one artifact. | ADR-029 D4, `drp.PublicLinks` | Observed |

## Acceptance Criteria (Given / When / Then)

- [x] **AC-01:** Given a draft report I own, when I delete it and confirm, then it disappears from the library, a second delete returns 404, and no orphan rows remain in `ArtifactVersions`, `ArtifactGrants` or `GroupArtifactGrants`.
- [x] **AC-02 (security):** Given a report in another workspace, or one I only have read access to, when I call delete, then 403 or 404, and the row is untouched. A person without the capability is refused even if the UI offered the button.
- [x] **AC-03 (cascade):** Given a dataset used by two reports, one of them published, when I delete it, then both reports, their versions, their dataset pins and their public links go with it in one transaction — and the dependants call listed every one of them beforehand.
- [x] **AC-04 (cascade):** Given an artifact with an active public link, when I delete it, then the link, its hidden API client and its grants are gone and its membership is disabled (kept, so its audit trail survives), and opening that URL afterwards shows the normal "not available" page.
- [x] **AC-05:** Given a published report, when I delete it, then the confirmation says viewers lose access at once; after deleting, an embed or public view of it stops with the normal "not available" page, not a server error.
- [x] **AC-06 (audit):** Every successful delete writes an `AuthAudit` row naming the actor and **every** id removed, including the ones that went by cascade. A refused delete writes none.
- [x] **AC-07 (transaction):** Given a failure partway (for example a grant row that cannot be removed), then nothing is deleted.
- [ ] **AC-08 (UI):** The confirmation names the item, says it cannot be undone, focuses Cancel first, closes on Escape, and the list updates with a toast. Checked at 390 and 1440 px in both languages. *Vitest covers the dialog, focus, Escape, the counted button and both languages; the browser walk is still to do after deploy.*

## Interfaces & impact

- **Files owned:** `database/migrations/017_delete_grants(.down).sql`; `backend/Reporting.Core/Ports.cs`; the SQL artifact and dataset stores; `ArtifactEndpoints` / dataset endpoints; `contracts/*`; `packages/client`; `packages/react-sdk/src/library.tsx`, `dataset-manager.tsx`, their catalogs; tests.
- **Contracts/DB migrations:** OpenAPI + schemas (additive), migration 017 (grants only, no schema change).
- **Reversible assumptions:** cascade. Turning it back into a refusal is a new decision, not a code tweak.
- **Rollback:** revoke the grants (017 down) and remove the routes; no data shape changes.
- **Deploy order (important):** the API refuses to start unless `DRP_Metadata` is *exactly* at the version the code expects, and this ticket moves it from 16 to 17. So migration 017 must be applied **inside the deployment window**, with the site offline: take the site down, copy the new build, run `Reporting.Migrations.dll apply`, then bring it back. Applying 017 against the old build stops the running API, and deploying the new build without 017 stops the new one.
  - *Checked on the dev database 2026-11-28:* 017 and its down script both execute against the live schema inside a transaction that was then rolled back; the database is still at 16.

## Test plan / evidence

- **Unit / smoke:** authorization, and the dependants call naming what a delete would take.
- **SQL suite** (`.\SQLEXPRESS02`): AC-01, AC-03, AC-04, AC-06, AC-07, two tenants for AC-02, migration 017 apply and rollback.
- **Contract tests:** the new routes and payloads.
- **Vitest:** the confirmation dialog with and without dependants, the count on the confirm button, keyboard behaviour, both languages.
- **Browser:** delete a draft and a published report, and a refused dataset delete, at 1440 and 390 px.

## Outcome (2026-11-28)

- **Server:** `DELETE /v1/artifacts/{id}`, `GET /v1/artifacts/{id}/dependants`, `DELETE /v1/admin/dataset-catalog/{datasetId}`, `GET /v1/admin/dataset-catalog/{datasetId}/dependants`. One serializable transaction per delete, children first; owner or workspace administrator (artifacts), dataset author or administrator (datasets), rechecked server-side; one `AuthAudit` row naming every id removed.
- **Migration 017:** the `DELETE` grants, and the narrowing of four immutability triggers described in ADR-034 D6b (an `UPDATE` of published history is still refused; a `DELETE` only under the server's cascade key). The down script restores the original trigger texts byte for byte, so the schema fingerprint matches version 16 again.
- **Contract correction:** the dataset routes live under `/v1/admin/dataset-catalog/{datasetId}`, because `/v1/admin/datasets/{id}` is keyed by a draft GUID.
- **Studio/SDK:** a Delete button per report and per dataset; one shared confirmation that asks the dependants route first, names every report, dashboard and public link that will go, puts the count on the confirm button and warns when viewers lose a published item.
- **Evidence:**
  - SQL suite on `.\SQLEXPRESS02`: **661/661 PASS**, including AC-01..AC-07, the D6b immutability checks, and migration 017 apply + rollback.
  - Contract tests (Python) 32/32; Vitest 308 in the SDK (16 new for the dialog).
- **Not done:** the browser walk of AC-08 on the deployed site; applying 017 to the dev database (it must happen inside the deploy window, see Deploy order).
- Blockers: none.
- Human acceptance: pending.
