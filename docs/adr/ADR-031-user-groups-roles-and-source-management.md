# ADR-031 — User groups, preset roles, and easier data source management

- Status: **Accepted by the owner on 2026-11-27** ("Approve, start TASK-029"). Delivery details for TASK-029 are in [TASK-029](../TASK-029.md).
- Request (2026-11-27): "Tôi thấy việc giao diện quản lý data source còn tối quá, chưa đầy đủ CRUD nữa, chưa có phân quyền role theo group user/user nữa".
- Owner's answers:
  - The screen is cluttered and hard to use ("rối, khó sử dụng… chưa thân thiện & tiện dụng"), not too dark.
  - Missing CRUD: **edit a source**.
  - Permissions: **groups + preset roles**.
  - Group grants cover **datasets, reports and dashboards, and data sources**.
- Related:
  - [ADR-021](ADR-021-data-source-catalog-ui.md): data source catalog. Its out-of-scope list named editing a binding and per-source grants.
  - [ADR-023](ADR-023-source-object-types.md): source object types.
  - [ADR-026](ADR-026-identity-sso-open-api.md): DRP accounts and API clients.
  - `rules/00_CONTEXT_LOCK.md` CTX-03/04/08: tenant isolation and grants.

## Context

Access today is **per membership** (one user or one API client in one tenant/app). It is stored in four places:

| What | Where | Columns |
| --- | --- | --- |
| Workspace capabilities | `drp.Memberships` | `CanCreateArtifact`, `CanManageUsers` |
| Data engineering | `drp.DatasetAuthorPermissions` | `CanDiscover`, `CanManage`, `CanPublish`, `CanManageSources` |
| Datasets | `drp.DatasetGrants` | `CanRead`, `CanQuery` |
| Reports and dashboards | `drp.ArtifactGrants` | `CanRead`, `CanEdit`, `CanPublish`, `CanExecute`, `CanExport` |

Consequences of this model:

- An administrator ticks the same grants user by user. There is no group, and no named role.
- `CanManageSources` is all or nothing: a data engineer manages every source of the tenant or none.
- A source cannot be edited after registration. Only enable/disable exists.
- The Data sources screen puts the source list, connection facts, approval, the objects and their dataset versions on one long page, with actions spread across it.

About six server code paths read the grant tables:

- `SqlMetadataRepository` (catalog and query);
- `SqlArtifactStore` (reports and dashboards, export);
- `SqlDatasetAuthoringService`;
- `SqlDataSourceAdminService`;
- `SqlIdentityService` (workspaces at sign-in);
- `SqlUserAdminService`.

## Decision

### 1. User groups (people only)

- New tables `drp.UserGroups` and `drp.UserGroupMembers`.
- A group belongs to one tenant/app. Its columns are `GroupId`, `Name` (unique in the workspace), `Description`, `Role` and `IsEnabled`.
- Members are user memberships of the **same** tenant/app. The foreign keys include `TenantId` and `AppId`, so a group can never reach another tenant.
- API clients and public-link clients cannot be group members; they keep their direct grants.
- A user may belong to several groups.
- Only members with user management (`CanManageUsers`, the Admin role) create, edit, disable or delete groups and change their members.

### 2. Four preset roles

The roles are presets of the existing capability flags. No custom roles.

| Role | Capabilities |
| --- | --- |
| **Viewer** | None beyond its grants: opens only the datasets, reports and dashboards granted to it. |
| **Report Creator** | Viewer, plus creating reports and dashboards (`CanCreateArtifact`). |
| **Data Engineer** | Report Creator, plus discover, manage and publish datasets (`CanDiscover`, `CanManage`, `CanPublish`). Manages only the data sources granted to it (section 4). |
| **Admin** | Everything in the workspace: users, groups, API clients, public links, every data source. |

- A user has one **direct role** and gets the roles of all enabled groups they belong to.
- The **effective capabilities** are the union (OR) of the direct role and the group roles.
- In the UI, the direct role replaces today's capability checkboxes.
- In the database, the flags stay where they are, so existing accounts keep their access. An existing account whose flags match no preset shows as "Custom (legacy)" until an administrator picks a role.

### 3. Grants for groups, effective access as a union

- Dataset grants and report/dashboard grants can name a **user or a group**.
- Group grants live in new tables `drp.GroupDatasetGrants` and `drp.GroupArtifactGrants`, with the same columns and checks as the user tables.
- **Effective access = direct grants ∪ grants of every enabled group the user belongs to.** It is the bitwise OR, per resource.
- There are no deny rules. Deny-by-default stays: no grant means no access.
- New SQL views compute effective access:
  - `drp.EffectiveMembershipCapabilities`
  - `drp.EffectiveDatasetGrants`
  - `drp.EffectiveArtifactGrants`
  - `drp.EffectiveDataSourceGrants`
- **Every** server read of a grant switches to these views, so one place decides access. The runtime login reads the views; it also reads and writes the group tables, because group administration runs as the runtime login, like user administration (TASK-030 delivery).
- Removing a user from a group, disabling the group or removing a group grant takes effect on the user's next request. A token already issued keeps its 15-minute life, as today.
- The last-administrator guard counts administrators through groups too: you cannot remove the last effective Admin of a workspace.

### 4. Data source grants

- New table `drp.DataSourceGrants`, keyed by data source alias and by user **or** group. It has two rights:
  - **Use**: may build datasets on the source's approved objects.
  - **Manage**: may edit, test, enable or disable the source, and approve objects on it. Manage includes Use.
- Admins manage every source.
- Today's `CanManageSources = 1` keeps meaning "manage every source", so existing data engineers lose nothing. The UI shows it as "All data sources".
- Without the flag, a Data Engineer works only with the sources granted to them.
- A grant is checked again on the server for every source action and every dataset draft that uses the source.

### 5. Edit a data source

- New optional columns `DisplayName` (up to 100 characters) and `Description` (up to 500 characters) on `drp.TenantDataSources`.
- New route `PUT /v1/admin/sources/{alias}` with body `admin-update-data-source.v1`. It can change:
  - the display name;
  - the description;
  - the reader secret reference;
  - the Excel import secret reference.
- The **alias stays fixed**, because datasets refer to it.
- A new secret reference must resolve to the **same server and database** as the registered target (credential rotation). A different server or database is a new source. The server returns 409 `source_target_changed` and lists nothing about the old target.
- Every edit is written to `drp.DataSourceAdminAudit`, without secret values.

### 6. Simpler Data sources screen

- **List**: a table with display name, alias, server/database, status (enabled, last test result and time), object count and dataset count. It has search and a status filter.
- **Detail**: four tabs, each with its main action at the top:
  - **Overview**: the connection facts, Test connection, Edit, Enable/Disable.
  - **Objects**: approved views, tables and procedures, each with its datasets. "Approve object" lives here.
  - **Access**: the users and groups with Use or Manage, added or removed here.
  - **Activity**: the audit trail.
- **Register** becomes a 3-step dialog:
  1. Choose the secret reference.
  2. Test the connection.
  3. Name the source and save.
- **Users and access** gets a **Groups** tab: create a group, choose its role, add members, and grant datasets, reports, dashboards and data sources.
- Each user shows "Access from groups" next to their direct access.
- UI rules follow the `drp-ui-ux` skill: loading, empty and error states, keyboard focus, and dd/mm/yyyy dates.

### 7. Contracts (additive)

- **New schemas:**
  - `admin-group.v1`, `admin-group-write.v1`;
  - `admin-group-members.v1`, `admin-group-grants.v1`;
  - `admin-data-source-grants.v1`;
  - `admin-update-data-source.v1`.
- **Changed schemas:**
  - `admin-user.v1` gains `role`, `groups[]` and read-only `effective` access.
  - `admin-update-user.v1` accepts `role`. The capability fields stay accepted for older clients.
  - `admin-data-source-details.v1` gains `displayName`, `description`, `lastTest` and `access`.
- **New routes** under `/v1/admin/groups` and `/v1/admin/sources/{alias}/access`.
- All routes are people-only (API client tokens get 403 `insufficient_scope`).
- JSON Schema, OpenAPI, C# and TypeScript change together (`drp-contract-change`).

- **TASK-030 delivery (2026-11-27):** `admin-group.v1` and `admin-group-write.v1` (members and grants in one write) instead of separate member and grant schemas; `admin-user.v1` gains `role`, `groups` and `effective`; the access catalog gains `sources`; a source's access list shows groups read-only.
- **TASK-029 delivery (2026-11-27):** the data source part shipped as `admin-data-source-access.v1`, `admin-data-source-access-write.v1` and `admin-data-source-activity.v1`, plus `yourAccess`, `lastTest`, `displayName` and `description` on `admin-data-source-summary.v1` (see [CONTRACTS](../CONTRACTS.md)). `admin-group*`, the role field and group grants come with TASK-030.

### 8. Migrations 014 and 015

- 014 (TASK-029): the source columns, `drp.DataSourceGrants`, `drp.EffectiveDataSourceGrants`, the trigger change for credential rotation and the Use seed for existing Data Engineers. Its down script drops them and restores the original trigger.
- 015 (TASK-030): the group and group grant tables, the effective-access views, and `drp.EffectiveDataSourceGrants` with group grants. Rolling it back loses groups and group grants; direct grants are untouched.

## Delivery

The work is split into two tickets, each shippable on its own:

| Ticket | Scope |
| --- | --- |
| **TASK-029 — Data source management** | Section 5 (edit) and section 6 (list, tabs, register wizard), plus the data source part of section 4 for **users** (Use/Manage per source). |
| **TASK-030 — Groups and roles** | Sections 1–3 and the group part of section 4: groups, preset roles, group grants on datasets, reports, dashboards and sources, effective-access views, the Groups tab. |

- TASK-029 comes first because the data source screen is the owner's first complaint.
- Migration 014 goes with TASK-029 (source columns and `DataSourceGrants` for users). Migration 015 goes with TASK-030.

## Consequences

- **Security:**
  - Groups widen access by design. One group grant reaches every member, so a wrong grant reaches more people.
  - Mitigations:
    - only Admins manage groups;
    - every change is audited;
    - the UI shows where each access comes from;
    - access is still allow-only and deny-by-default.
  - Tenant isolation does not change. The keys and foreign keys carry `TenantId`/`AppId`, and there is no cross-tenant group.
- **Performance:** grant checks become one join on a view instead of a lookup in one table. Indexes on `(TenantId, AppId, MembershipId)` and `(GroupId)` keep this small.
- **Tests:** SQL suite checks, which are NOT RUN without a disposable SQL Server. Each check runs both with and without the group path:
  - access only through a group;
  - access lost after leaving the group;
  - a disabled group grants nothing;
  - the last-admin guard;
  - an API client cannot be a member;
  - another tenant's group ID is refused;
  - a source edit that changes the target is refused;
  - a per-source grant is enforced for dataset drafts.

## Open questions for the owner

1. Should group membership also come from the sign-in system's groups (Active Directory / OIDC `groups` claim)? Proposed: **not now**. Groups are managed in DRP; claims can come in a later ADR.
2. Should a Viewer see a report but not export it unless the export grant is given? Proposed: **yes**, unchanged; export stays its own grant.
3. Should deleting a data source come later? Proposed: **not in scope**; disable stays the soft option.
