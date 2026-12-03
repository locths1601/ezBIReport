# TASK-029 — Data source management (edit, simpler screen, per-source access)

- **Decision:** [ADR-031](adr/ADR-031-user-groups-roles-and-source-management.md), accepted by the owner 2026-11-27 (sections 4–6 for users; groups and roles are TASK-030).
- **Priority / status:** P1, **Ready for Review** (2026-11-27); all ACs met. Size: L. Owner: Architect + Backend + Frontend.
- **Depends on:** TASK-021 data source catalog (ADR-021), ADR-023 source object types, TASK-026 DRP accounts.
- **Story:** owner request 2026-11-27: the Data sources screen is cluttered and hard to use, a source cannot be edited, and access cannot be given per source.

## Goal & user impact

As a **Data Engineer**, I find a data source in a clear list, open it, and work in one tab at a time: overview, objects, access, activity. I can edit its display name, description and credential reference without re-registering it. As a Data Engineer who manages **all** sources, I decide which Data Engineers may **use** or **manage** each source.

## Scope

- **In:**
  - migration 014:
    - `DisplayName`, `Description`, `LastTestStatus`, `LastTestedAt` on `drp.TenantDataSources`;
    - `drp.DataSourceGrants` (user × source, Use or Manage);
    - view `drp.EffectiveDataSourceGrants`;
    - published bindings: the trigger allows a credential rotation, while server and database stay fixed;
    - seed: existing Data Engineers keep Use on existing sources.
  - `PUT /v1/admin/sources/{alias}` edits a source (display name, description, reader and import references, enabled).
  - `GET`/`PUT /v1/admin/sources/{alias}/access` and `GET /v1/admin/sources/{alias}/activity`.
  - Register takes an optional display name and description.
  - Every source route and dataset authoring checks the effective source grant on the server.
  - Studio Data sources screen:
    - a table with search and status filter;
    - a detail view with four tabs (Overview, Objects, Access, Activity);
    - an Edit dialog;
    - a 3-step register dialog.
  - Contracts, docs and tests.
- **Out:**
  - groups, preset roles, group grants, and the Groups tab (TASK-030);
  - deleting a source;
  - changing a source's alias, server or database;
  - group claims from AD/OIDC.

## Access rules (ADR-031 §4, users only)

| Caller | Sees the source | Test, edit, enable, objects, activity | Register, access list |
| --- | --- | --- | --- |
| `CanManageSources = 1` ("All data sources") | every source | every source | yes |
| Manage grant on the source | yes | that source | no |
| Use grant on the source | yes, read-only | no | no |
| No grant | no (404) | no (404) | no (404) |

- Every route also requires `CanDiscover`, as today.
- Dataset authoring needs a Use grant on the approved object's source: approved object list and details, drafts (create, save, validate, publish) and Excel import.
- Migration 014 gives every enabled Data Engineer with `CanDiscover` and without `CanManageSources` a Use grant on every source of their tenant that exists at migration time, so nobody loses access.

## Acceptance Criteria

- [x] **AC-01 Edit:** a manager changes display name, description, reader reference or Excel import reference.
  - The alias never changes.
  - A new reference must be assigned to the workspace and point to the same server and database, else 409 `source_target_changed` (with no target details) or 400.
  - The change is audited without secret values.
  - *SQL suite: name/description edit and clear, empty/malformed/unassigned/foreign edits 400, other server or database 409 `source_target_changed` without naming either target, audit detail by field name only; smoke: edit shape rules.*
- [x] **AC-02 Credential rotation on a published source:** the reader reference of a source with published datasets can change when the target stays the same; changing the server or database is refused by the database trigger.
  - *SQL suite: rotation on source-a (published dataset) then Test connection healthy; direct SQL change of server or database → 51002.*
- [x] **AC-03 Per-source access:**
  - a Use-only Data Engineer sees and builds datasets on that source only;
  - a Manage grant adds test, edit, enable and approve on that source;
  - without a grant, the source and its approved objects return 404 everywhere, including dataset drafts and Excel import.
  - *SQL suite: no grant → not listed, 404, approved object not offered or opened, Excel import 404; Use → opens, edit/candidates/approve 404; Manage → edit, test, activity; new engineer sees nothing until granted, removal applies on the next request.*
- [x] **AC-04 Access list:**
  - only "All data sources" Data Engineers read and replace a source's access list;
  - grantees must be DRP users of the same workspace with `CanDiscover`;
  - API clients, other tenants' users and unknown ids → 400;
  - changes are audited.
  - *SQL suite: Manage cannot read or change the list; other tenant's user, unknown id, non-GUID, bad level, duplicate → 400; replacing the list keeps grants of memberships it does not show; 3 `source.access` audit rows with the actor's name. Vitest: give, change, remove.*
- [x] **AC-05 Last test and activity:** Test connection stores the status and time shown in the list; the Activity tab lists the source's audit trail (newest first, at most 100) with the actor's display name.
  - *SQL suite: stored and listed last test, CHECK on status (547), activity order, other tenant 404. Vitest: labels and dd/mm/yyyy hh:mm.*
- [x] **AC-06 Migration:**
  - 014 up/down;
  - grants: `drp_dataset_author` may write grants and the new columns; `drp_runtime` may read the effective view;
  - version 14;
  - seed of existing Use grants;
  - SQL checks.
  - *SQL suite: 14 versions recorded, role permissions (`HAS_PERMS_BY_NAME` incl. columns), seed check on an upgrade from 13 (Use for existing engineers, nothing for owners or customers), full empty rollback restores every earlier fingerprint.*
- [x] **AC-07 Contracts:** schema, OpenAPI, C#, TypeScript, examples and contract tests agree; all changes are additive.
  - *Python contracts 28 (`test_data_source_edit_access_and_activity`), C# contracts 99 (round-trip of the four new examples, strict rejection), client Vitest.*
- [x] **AC-08 Studio:**
  - **List:** a table with name, alias, server/database, status and last test, object and dataset counts, search and a status filter.
  - **Detail tabs:** Overview, Objects, Access and Activity, each with its main action at the top.
  - **Edit and register:** an Edit dialog and a 3-step Register dialog.
  - **Actions follow your access:** actions you cannot use are not offered.
  - **States:** loading, empty and error states; keyboard reachable; dates dd/mm/yyyy.
  - *Vitest 15: table columns and badges, search + status filter + clear, tabs with arrow keys, Use-only view hides Test/Edit/Enabled/Approve/Access/Activity, edit sends only changed fields, 409 shown in the dialog and Escape closes it, 3-step register then one test, access tab, activity, approve view/table/procedure, empty/error/404 states.*
  - *Deviation: Register is credential → name → register and test, because there is no test route for an unregistered credential.*
- [x] **AC-09 Browser check** on the owner's dev data after the owner allows migration 014 there.
  - *2026-11-27, owner approved ("Yes, apply and redeploy"): migration 014 applied to `DRP_Metadata` (schema 14; all 4 enabled Data Engineers already had "All data sources", so the seed added no rows); IIS site at `http://localhost:8080` redeployed (Development), health 200, sign-in script passes.*
  - *Signed in as `admin@ezhr.vn`:*
    - *the list showed `ezhr-prd` (ezHRPRD_New, Enabled, 3 objects, 1 dataset, All data sources);*
    - *Test connection was healthy, and the last test (dd/mm/yyyy hh:mm) was stored and still listed after a reload;*
    - *Objects showed the 3 approved procedures and the `hr.turnover` versions;*
    - *Access listed the 3 "All data sources" engineers;*
    - *Activity showed 4 entries with actor names;*
    - *the Edit and Register dialogs opened with focus inside and closed with Escape, focus returning to Edit (nothing saved or registered);*
    - *at 390 px the page does not scroll sideways (the list table scrolls inside its box).*
  - *Fixed during the check:*
    - *section spacing on the Access tab and the width of the status filter (CSS specificity against `.drp p`/`.drp h3`), redeployed and rechecked;*
    - *dates and server names wrapping mid-word in narrow cells (fixed in the repo, not yet deployed).*

## Security self-review (drp-tenant-security-review, 2026-11-27)

- Tenant source: OK, tenant/app/user from the token; aliases and user ids resolve only inside the workspace.
- Grants on every path: OK, source routes and authoring read `drp.EffectiveDataSourceGrants`; administration stays people-only.
- SQL: OK, every value is a parameter; only constants are interpolated.
- Non-disclosure: OK, no access → 404 like an unknown alias; 409 names no target; unknown and foreign users get the same 400.
- Secrets and logs: OK, audit stores field names; summaries never carry references.
- Pinning: OK, published bindings keep server and database (trigger); a rotation between validate and publish fails as `source_schema_changed`.
- Bounds: OK, 100/500 characters, 500 grants, 1000 people, 100 activity rows.
- Frontend: OK, AbortControllers on list, details and tab loads; hidden actions are convenience only. Minor: the edit and register dialogs do not abort a request when the page is left.
- No independent review agent was run.

## Test plan

- **SQL suite** (owner-approved local `.\SQLEXPRESS02`):
  - migration 014 grants and seed;
  - edit: same target, other target, unassigned reference, foreign tenant;
  - rotation on a published source;
  - Use vs Manage vs none on every route and on dataset authoring;
  - access list writes and refusals;
  - activity.
- **Smoke:** `DataSourceRules` edit and access shape rules.
- **Contracts:** Python and C# contract tests.
- **Vitest:**
  - list filter and search;
  - tabs;
  - edit dialog;
  - register wizard;
  - access tab;
  - the actions offered for each access level.
