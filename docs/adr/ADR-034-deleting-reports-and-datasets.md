# ADR-034 — Deleting reports, dashboards and datasets

- Status: **Accepted by the owner on 2026-11-28** (answers recorded in [Owner's answers](#owners-answers-2026-11-28)). Ticket: [TASK-034](../TASK-034.md).
- Owner's request (2026-11-28): "Chưa có nút xóa báo cáo / dataset". Asked how delete should behave, the owner chose **permanent delete**, not a soft delete.
- Related:
  - [ADR-012](ADR-012-dataset-version-pinning.md): a published report pins the dataset version it was published against.
  - [ADR-015](ADR-015-dataset-authoring.md): datasets are written by the `drp_dataset_author` login, not by `drp_runtime`.
  - [ADR-029](ADR-029-public-links.md): a public link is a hidden API client with grants on exactly one artifact.
  - [ADR-031](ADR-031-user-groups-roles-and-source-management.md): per-artifact and per-dataset grants, directly and through groups.
  - `rules/00_CONTEXT_LOCK.md` CTX-03/04/08: tenant isolation and server-side permission lookup.

## Context

### Observed in code and in the running database (2026-11-28)

- **No delete exists anywhere.** `IArtifactStore` has `List`, `Get`, `Create`, `Save`, `Publish`, `ExecutePublished`; there is no `Delete`. No route, no contract, no SDK method, no UI, and no backlog row. The only way to remove anything today is SQL by hand.
- **Every foreign key is `NO_ACTION`**, so nothing cascades. A delete must remove children explicitly, in order, inside one transaction:

  | Parent | Children that must go first |
  |---|---|
  | `drp.Artifacts` | `PublicLinks`, `ArtifactGrants`, `GroupArtifactGrants`, `ArtifactVersions` (and `ArtifactVersionDatasetPins` under them) |
  | `drp.Datasets` | `ArtifactVersionDatasetPins` (via `DatasetVersions`), `PublishedDatasetValidations`, `DatasetVersions`, `DatasetDrafts`, `DatasetGrants`, `GroupDatasetGrants` |

- **The runtime login cannot delete these rows.** `drp_runtime` has `DELETE` only on the grant tables and the group tables; it has none on `Artifacts`, `ArtifactVersions`, `ArtifactVersionDatasetPins` or `PublicLinks`. Datasets are written by `drp_dataset_author`, which has no `DELETE` at all. A migration must grant exactly what is needed, and nothing more.
- **`ArtifactVersionDatasetPins` is the dependency that matters.** A published report version pins the dataset version it was published against (ADR-012). Deleting a dataset that a published report pins would leave that report unable to run.
- **A public link holds an artifact.** Its hidden API client, membership and grants exist only for that artifact (ADR-029 D4).
- **Audit:** `drp.DatasetAdminAudit` and `drp.DataSourceAdminAudit` exist; artifacts have no audit table of their own. `drp.AuthAudit` records identity events and is where public-link lifecycle already goes.

### What the owner wants

A delete button for reports, dashboards and datasets, removing them for good.

## Decision drivers

1. **Permanent means permanent.** The owner chose it knowingly; the design must therefore make the consequence visible *before* the click, because there is nothing to undo afterwards.
2. **Never leave a working thing broken.** Deleting a dataset that a published report depends on, or an artifact a public link serves, must not produce a half-working deployment.
3. **Least privilege.** New `DELETE` grants are limited to the tables each path actually touches.
4. **Tenant isolation.** A delete is scoped by `TenantId, AppId` from the token plus a membership lookup, exactly like every other write.
5. **A deletion must leave a trace**, even when the row is gone.

## Decision (proposed)

### D1. Permanent delete, one transaction, children first

`DELETE` removes the row and its children in the order in the table above, in a single transaction. No `IsDeleted` column, no recycle bin.

### D2. Who may delete

- **A report or dashboard:** its owner (`OwnerMembershipId`), or a workspace administrator (`CanManageUsers`). Having edit rights through a grant is not enough.
- **A dataset:** a dataset author (the capability that may publish datasets) or a workspace administrator.
- Deleting is checked server-side on every call, never from the UI's state.

### D3. A delete takes its dependants with it, and says so first

The owner chose cascade over refusal. One delete therefore removes everything that hangs off the item:

- **Deleting a dataset** also deletes every report and dashboard that uses it — drafts and published versions alike — and the public links of those reports. *(A published report pins a dataset version, ADR-012; leaving it behind would give its viewers a report that cannot run.)*
- **Deleting a report or dashboard** also deletes its public links and their hidden API clients, memberships and grants (ADR-029 D4). Those URLs stop working at once, including iframes embedded on other sites.

Because nothing refuses and nothing can be undone, **the consequence is moved to before the click**:

- the server returns the full dependency list for an item (`GET /v1/artifacts/{id}/dependants`, `GET /v1/admin/dataset-catalog/{datasetId}/dependants`) so the UI can show it without guessing;
- the confirmation names every report, dashboard and public link that will go with it, and says the count out loud ("3 báo cáo và 2 liên kết công khai sẽ bị xóa theo");
- when the list is not empty, the confirm button carries the count, so a cascade can never be mistaken for a single delete;
- the audit row records every id that was removed, not only the one the person named.

**Accepted risk (owner):** a public link or an embedded iframe on another website stops working the moment the report it shows is deleted, with no warning to that website. The counted confirmation is what stands in the way of doing it by accident.

### D4. Confirmation in the UI

A delete asks for confirmation that states the concrete consequence, following `docs/ux/06_UI_STATES_AND_COPY.md`:

- the name of what is being deleted;
- that it cannot be undone;
- for a published report, that its viewers lose access at once;
- every report, dashboard and public link that will be deleted with it, by name.

The confirm button is the destructive style; focus moves to Cancel first, Escape closes, and the deleted row disappears from the list with a toast naming what went.

### D5. Audit

Every delete writes one row to `drp.AuthAudit` (`artifact_delete` / `dataset_delete`) with the actor, the tenant and app, the id and the name. The audit row outlives the data, which is the only record left after a permanent delete.

### D6. Migration 017

- `GRANT DELETE` to `drp_runtime` on `drp.Artifacts`, `drp.ArtifactVersions`, `drp.ArtifactVersionDatasetPins`, `drp.PublicLinks`.
- `GRANT DELETE` to `drp_dataset_author` on `drp.Datasets`, `drp.DatasetVersions`, `drp.DatasetDrafts`, `drp.PublishedDatasetValidations`.
- No `DELETE` anywhere else — in particular not on `Users`, `Memberships`, `Tenants`, `ApplicationTenants` or the audit tables.
- A down script revoking exactly those grants.
- *Found during implementation:* `drp_runtime` also needs `DELETE` on `drp.ApiClients` (a public link's hidden client goes with it), and `drp_dataset_author` needs `DELETE` on the artifact and grant tables plus `SELECT` on the artifact tables, because a dataset delete runs the artifact cascade inside its own transaction. The hidden client's membership is **disabled, not deleted**, so its audit trail survives; no role gets `DELETE` on `drp.Memberships`.

### D6b. Published history: still immutable, deletable only whole

Implementation showed that grants alone could not deliver D1. Four triggers — `TR_ArtifactVersions_Immutable` and `TR_ArtifactVersionDatasetPins_Immutable` (migration 005), `TR_PublishedDatasetValidations_Immutable` (migration 002) and `TR_DatasetVersions_Immutable` (migration 001) — refuse **any** `DELETE` of a published version, pin or validation record. They exist for ADR-012: what a viewer was shown must never change silently. The owner's decision (delete published items for good) collides with them head-on.

Migration 017 therefore narrows them, and only as far as D1 needs:

- An **`UPDATE`** of a published version, pin or validation record is refused exactly as before, whatever the session says. Rewriting history stays impossible.
- A **`DELETE`** is refused as before, **unless** the connection carries the session key `drp.cascade_delete = 1`.
- Only the server's two delete paths set that key — after authorization, inside their own serializable transaction — and clear it before committing. `sp_reset_connection` also clears it whenever a pooled connection is handed to the next request, so a failure in between cannot leak it.
- No customer input ever reaches SQL (`docs/AGENTS.md` §3), so nothing outside those two code paths can set the key.

The result: published history can disappear only together with the report or dataset it belongs to, never row by row and never by mistake. The SQL suite proves both halves — an `UPDATE` with the key is still refused, and a stray `DELETE` without it is still refused — before it runs the cascade. The 017 down script restores the original trigger definitions.

### D7. Contracts

- `GET /v1/artifacts/{id}/dependants` and `GET /v1/datasets/{id}/dependants` → what a delete would take with it (names and counts only, never data).
- `DELETE /v1/artifacts/{id}` → `204`, or `403`, `404`.
- `DELETE /v1/admin/dataset-catalog/{datasetId}` → `204`, or `403`, `404`. *(Not `/v1/admin/datasets/{id}`: that path is keyed by a draft GUID, while a dataset delete takes every version and is keyed by the logical dataset id, such as `hr.turnover`.)*
- Additive in all four mirrors (JSON Schema, OpenAPI, C#, TypeScript) through the `drp-contract-change` skill.

### D8. What is **not** deletable in this ticket

Approved source objects, data sources, API clients, users, groups and workspaces. They have their own lifecycle (disable, revoke) and their own screens. Dataset **drafts** go with their dataset; deleting a single draft is a separate, smaller need.

## Consequences

- **Positive:** the workspace can be kept tidy without SQL; the owner can clear their own experiments from the UI.
- **Negative:** permanent plus cascade means one mistaken click can remove several reports and silently break live embedded URLs. The counted confirmation and the dependants call are the only thing between the click and that loss, so both are tested, not assumed.
- **Neutral:** no change to how anything is read or published.

## Owner's answers (2026-11-28)

1. **Dependants (D3): delete them too**, not refuse. The recommendation was to refuse; the owner chose cascade, so the design moves the warning to before the click and counts what will go.
2. **Who may delete (D2):** the owner of the artifact plus workspace administrators.
3. **Datasets:** a dataset author may delete, as recommended.
4. **A published report** may be deleted, with the warning in D4.

## Questions left open

- Should a workspace administrator be able to delete another person's **draft**? Today D2 says yes (administrators may delete anything in their workspace). Say so if drafts should stay private to their owner.
