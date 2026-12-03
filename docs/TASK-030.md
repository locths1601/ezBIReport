# TASK-030 — User groups and preset roles

- **Decision:** [ADR-031](adr/ADR-031-user-groups-roles-and-source-management.md) §1–3 and the group part of §4, accepted by the owner 2026-11-27.
- **Priority / status:** P1, **Ready for Review** (2026-11-27). Size: L. Owner: Architect + Backend + Frontend.
- **Depends on:**
  - TASK-029 (data source grants, `drp.EffectiveDataSourceGrants`);
  - TASK-026 (DRP accounts, user administration).
- **Started:** owner, 2026-11-27 ("Start TASK-030").

## Goal & user impact

As a **workspace administrator**, I can:

- put people into groups and give a whole group a role and access, instead of ticking the same grants person by person;
- give each person one clear role instead of a row of capability checkboxes;
- see, for each person, which access comes from which group.

## Scope

- **In:**
  - **Migration 015:**
    - new tables `drp.UserGroups` and `drp.UserGroupMembers`;
    - group grant tables `drp.GroupDatasetGrants`, `drp.GroupArtifactGrants` and `drp.GroupDataSourceGrants`;
    - new views `drp.EffectiveMembershipCapabilities`, `drp.EffectiveDatasetGrants` and `drp.EffectiveArtifactGrants`;
    - `drp.EffectiveDataSourceGrants` gains group grants and admin roles from groups.
  - **Grant checks:** every server read of a capability or grant uses these views:
    - catalog and query;
    - reports, dashboards and export;
    - dataset authoring;
    - data sources;
    - sign-in workspaces (`isAdmin`);
    - user administration.
  - **Preset roles:** Viewer, Report Creator, Data Engineer and Admin, for users and for groups. Legacy flag combinations show as "Custom".
  - **Admin API:**
    - `GET`/`POST /v1/admin/groups`;
    - `PUT`/`DELETE /v1/admin/groups/{id}`.
  - **User API:** `admin-user.v1` gains `role`, `groups` and `effective`; `admin-update-user.v1` accepts `role`.
  - **Other responses:** the access catalog gains `sources`; a source's access list gains `groups`.
  - **Studio:**
    - a Groups tab in Users and access;
    - a role picker for each person;
    - "Access from groups" for each person.
  - Contracts, docs and tests.
- **Out:**
  - custom roles;
  - group membership from AD/OIDC claims;
  - groups of API clients or public-link clients;
  - deny rules.

## Rules

- **Role presets:**
  - Viewer: no capabilities.
  - Report Creator: creates reports and dashboards.
  - Data Engineer: Report Creator, plus discover, manage and publish datasets. A person can also be given "All data sources".
  - Admin: everything, including users, groups and every data source.
- **Admin does not mean data access.** The Admin role gives capabilities only. Data access always comes from grants (docs/AUTH.md).
- **Effective access** = the person's own grants and role ∪ those of every **enabled** group they belong to. It is computed per request: the next request after a change uses it. No deny rules.
- **Group members** are DRP user memberships of the same workspace. API clients, public-link clients and users of another workspace are refused (400).
- **No lock-out:** a change that would remove the acting administrator's own effective Admin rights is refused (409 `cannot_lock_out_self`). This covers their direct role, their groups, a group's role, disabling a group and deleting a group.
- **Who manages groups:** only workspace administrators (effective Admin). Every group change is audited in `drp.AuthAudit`.

## Acceptance Criteria

- [x] **AC-01 Groups:**
  - an administrator creates, edits, disables and deletes a group (name unique in the workspace, description, role, members, dataset, report and data source grants);
  - non-administrators get 403, API clients get 403;
  - another workspace's group gets 404.
  - *SQL suite: create with role, member and grants; 403 for a non-administrator; another tenant's update and delete 404; list only in its own workspace; name unique ignoring case (409); delete removes members and grants. API clients are refused on every `/v1/admin` route (existing pipeline).*
- [x] **AC-02 Effective access:**
  - a member gets the group's role and grants on the next request (catalog, query, reports, export, authoring, data sources, Admin pages);
  - leaving the group, disabling it or removing the grant takes it away;
  - direct grants are untouched.
  - *SQL suite: group grant opens the dataset in the catalog, for queries, and a report on the next request; disabled group and leaving it take access away; direct grants untouched; Data Engineer group with Use on a source builds datasets; removing the source grant hides it.*
- [x] **AC-03 Isolation:** members and grants only from the same tenant and app; API clients cannot be members; foreign or unknown ids → 400.
  - *SQL suite: another tenant's user, unknown id, non-GUID, another tenant's dataset or source, unknown report, bad access value or role → 400; an API client id → 400.*
- [x] **AC-04 Roles:**
  - a user's direct role maps to the existing flags;
  - legacy combinations show as Custom and keep working until changed;
  - the sign-in `isAdmin` and every Admin check use the effective role.
  - *Smoke: preset ↔ flags, custom for older combinations; SQL suite: Data Engineer + All data sources sets the flags, unknown role 400, Admin through a group administers users, groups and every source; sign-in `isAdmin` reads the view (code).*
- [x] **AC-05 No lock-out:** an administrator cannot remove their own effective Admin rights through any user or group change.
  - *SQL suite: removing self from the Admin group, changing its role, disabling or deleting it → 409 and the group unchanged; a direct administrator cannot drop their own Admin role; an administrator through a group may change their own role.*
- [x] **AC-06 Migration:**
  - 015 up and down, with grants;
  - version 15;
  - the down script restores the 014 view byte for byte;
  - SQL checks.
  - *SQL suite: version 15, runtime permissions with `HAS_PERMS_BY_NAME`, full empty rollback through 015 → 014 restores every fingerprint (this check found the missing view grant, fixed).*
- [x] **AC-07 Contracts:** schema, OpenAPI, C#, TypeScript, examples and tests agree; all changes are additive.
  - *Python contracts 29 (`test_groups_and_roles`), C# contracts 106 (group examples round-trip, strict rejection), client Vitest.*
- [x] **AC-08 Studio:**
  - Users and access has People and Groups tabs;
  - each person has a role picker and "Access from groups";
  - the Groups tab covers create, edit, members, grants, and delete with a confirmation;
  - keyboard reachable; loading, empty and error states.
  - *Vitest 12: People/Groups tabs with arrow keys, role picker sends the preset, Access from groups, create group with role/members/source, refused save shows the server message, delete only after confirming.*
- [x] **AC-09 Browser check** on the owner's dev data after the owner allows migration 015 and an IIS redeploy.
  - *2026-11-27: migration 015 applied to dev `DRP_Metadata` (version 15, four effective-access views); IIS redeployed, health 200, sign-in check passes.*
  - *Signed in as the owner's administrator: People and Groups tabs; role picker; a test group (Report Creator, one member, one dashboard) created, shown under the member's "Access from groups", then deleted after the confirmation; the data source Access tab lists groups; no horizontal scroll at 390 px.*
  - *Found and fixed: the access catalog returned 503 on the dev server. `COALESCE(DisplayName, Alias)` mixed the binary `Alias` collation with the database default and could not be sorted. The alias is now converted with `COLLATE DATABASE_DEFAULT`, as the dataset list already did. New SQL suite checks call the catalog (523/523); the catalog had no SQL test before.*

## Security self-review (drp-tenant-security-review, 2026-11-27)

- **Tenant source:** OK. Groups, members and grants carry TenantId/AppId keys and foreign keys; ids resolve only inside the caller's workspace.
- **Grants on every path:** OK. Catalog, query, reports, export pins, authoring, data sources, sign-in `isAdmin` and administration read the `drp.Effective*` views. No role bypasses grants. API clients are not members.
- **SQL:** OK. Every value is a parameter; only constants are interpolated.
- **Non-disclosure:** OK. Another workspace's group gives 404; unknown and foreign members give the same 400.
- **Secrets and logs:** OK. Audit details are ids and counts.
- **Lock-out:** OK. The effective Admin check runs again before commit.
- **Bounds:** OK. 200 groups, 1000 members, 1000 dataset/report grants, 200 source grants.
- **Risk (by design, ADR-031):** a wrong group grant reaches every member; the UI shows where access comes from.
- No independent review agent was run.

## Test plan

- **SQL suite** (`.\SQLEXPRESS02`):
  - migration grants and views;
  - access only through a group, on every path;
  - leaving or disabling the group takes access away;
  - group roles: Admin through a group, Report Creator through a group;
  - no lock-out;
  - API client and foreign ids refused;
  - two-tenant isolation.
- **Smoke:** role preset mapping and group request rules.
- **Contracts:** Python and C#.
- **Vitest:** Groups tab, role picker, "Access from groups".
