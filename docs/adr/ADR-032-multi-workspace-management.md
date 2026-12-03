# ADR-032 — Managing many workspaces

- Status: **Accepted by the owner on 2026-11-27** ("Accept all": every recommended answer in [Questions for the owner](#questions-for-the-owner), recorded at the end). Nothing is implemented yet. Tickets: [TASK-031](../TASK-031.md) (shared accounts, D4) and [TASK-032](../TASK-032.md) (platform area).
- Request (owner, 2026-11-27): "Nếu mục tiêu là quản lý nhiều workplace thì tôi thấy hiện tại chưa đáp ứng, mới chỉ đáp ứng cho mô hình 1 workspace?" followed by "Draft the ADR".
- Related:
  - [ADR-026](ADR-026-identity-sso-open-api.md): DRP accounts, workspace picker, API clients.
  - [ADR-028](ADR-028-secure-embed-links.md), [ADR-029](ADR-029-public-links.md), [ADR-030](ADR-030-iis-sql-tls-and-http.md) (HTTP partner addendum): deployment-wide integration settings.
  - [ADR-031](ADR-031-user-groups-roles-and-source-management.md): preset roles and groups inside one workspace.
  - `rules/00_CONTEXT_LOCK.md` CTX-04 (database per customer) and CTX-08 (tenant context from trusted authentication and server-side lookup).

## Context

A **workspace** is one enrolled tenant/app pair (`drp.ApplicationTenants`). Running many workspaces already works. Managing them does not.

### Already in place (observed in code)

- Every metadata table is keyed by `TenantId, AppId`. Memberships, groups, grants, datasets, reports, API clients, public links and data sources are all separate per workspace.
- The tenant comes from the token plus a membership lookup on every request. No client-selected tenant.
- One DRP account (`drp.Users`, login unique across the deployment) can hold memberships in several workspaces:
  - sign-in returns the list (`AuthSession.workspaces`);
  - Studio shows a picker, then a switcher in the top bar (`apps/studio/src/main.tsx`);
  - each access token is for exactly one workspace.
- A disabled enrollment (`ApplicationTenants.IsEnabled = 0`) or tenant drops out of sign-in, and requests return a generic 403.

### Gaps

| # | Gap | Evidence |
|---|---|---|
| G1 | **No way to create a workspace.** No code writes `drp.Tenants`, `drp.Applications` or `drp.ApplicationTenants`. `drp_runtime` has only `SELECT` on them (migration 001). The operator inserts rows by hand, then runs `AdminBootstrap` from the CLI for the first administrator. | `database/migrations/001_metadata.sql`, `backend/Reporting.Migrations/AdminBootstrap.cs` |
| G2 | **No role above a workspace.** Every admin route is scoped to the caller's own workspace. Nobody can list the workspaces, rename them, turn them off, or see who administers each one. | `/v1/admin/*` routes |
| G3 | **No way to add an existing account to another workspace.** Creating a user whose login exists returns `login_name_taken` with the hint "ask an operator to add the existing account to this workspace". No route or screen does that. | `SqlUserAdminService.cs` line 65 |
| G4 | **Integration settings are deployment-wide.** Embed origins, CORS origins and the public-link tenant list live in `appsettings`. Adding a partner means editing configuration and restarting. A partner origin is trusted for every workspace. | `EmbedEndpoints.Read`, `CorsConfiguration.Read`, `PublicLinkEndpoints.Read` |

### Latent risk: shared accounts (observed, pre-existing)

A workspace Admin's user actions change the **account**, not only the membership:

- reset password (`UPDATE drp.Users SET PasswordHash…` plus revoking all refresh tokens);
- unlock;
- edit display name and e-mail.

Today an account belongs to two workspaces only if an operator added it by hand. Once G3 is solved, sharing becomes normal. Then the Admin of workspace A could reset the password of a person who is also in workspace B, sign in as them, and open B. **This must be fixed before, or together with, any feature that shares accounts.** See D4.

## Decision drivers

- Keep tenant isolation as strong as today: CTX-04, CTX-08, deny by default, non-disclosure.
- Managing workspaces is a different job from using one. Lifecycle rights must not imply data access.
- Small first step: reuse the existing tables and the workspace picker; no new identity model.
- Every lifecycle action is audited and reversible: disable, not delete.

## Decision (proposed)

### D1. A workspace stays one tenant/app pair

- "Create workspace" creates the tenant row if it is new, plus its enrollment for one application.
- The application is chosen from the existing `drp.Applications`. A deployment setting `Workspaces:DefaultAppId` pre-selects it.
- Creating applications stays an operator task (CLI), out of scope. *(Q2)*

### D2. Platform administrator, a role above workspaces

- New table `drp.PlatformAdministrators(UserId, GrantedAt, GrantedBy)`.
- **DRP accounts only.** Never SSO-issued identities, API clients, embed or public-link tokens.
- Granted and revoked only from the CLI (`Reporting.Migrations platform-admin grant|revoke <login>`), audited. No HTTP route grants it. *(Q1)*
- The check reads the table on every request, like memberships. Revoking takes effect on the next request.
- **Platform token.** A platform administrator may hold no membership at all. At sign-in, a platform administrator can open the platform area and get a short-lived access token with:
  - `token_use=platform`;
  - no `tenant_id` or `app_id`.

  It is accepted only on `/v1/platform/*`. Every workspace route refuses it, and a workspace token is refused on `/v1/platform/*`. Both fail closed.

### D3. Platform administrators manage lifecycle, not data

| Platform route | Action |
|---|---|
| `GET /v1/platform/workspaces` | List workspaces: name, IDs, enabled, created. Counts of members, API clients, datasets, reports and dashboards, and data sources. No names of reports or datasets, no rows. |
| `POST /v1/platform/workspaces` | Create: tenant ID and name, application, first administrator (existing account by exact login name, or a new account with a temporary password shown once). |
| `PUT /v1/platform/workspaces/{tenantId}/{appId}` | Rename, enable or disable, public links on or off (D6). |
| `GET/POST/DELETE /v1/platform/workspaces/{tenantId}/{appId}/admins` | List, add and remove workspace Admins. The last Admin cannot be removed (same guard as ADR-031). |
| `/v1/platform/accounts/*` | Account-level actions on shared accounts (D4): reset password, unlock, disable the account everywhere. |

- A platform administrator **gets no data access** from the role. To work inside a workspace they add themselves as a member. That is audited and shows in the workspace's own user list.
- **CTX-08 note.** These routes name the workspace being *managed* in the path. They never set the context of a data request: no dataset, query, report, export or data-source route accepts them, and the platform token carries no tenant. This interpretation of CTX-08 needs the owner's confirmation. *(Q5)*
- Disabling a workspace is reversible. Hard delete is out of scope (retention policy). *(Q6)*

### D4. Account-level vs workspace-level user actions (closes the latent risk)

- **Workspace Admin keeps** everything that is per membership:
  - enable or disable in this workspace;
  - role, groups and grants;
  - remove from this workspace.
- **Account-level actions** are reset password, unlock, and edit display name or e-mail. A workspace Admin may do them only when the account has **no other enabled membership**. Otherwise:
  - the API returns 409 `account_shared` with the message "This account is also used elsewhere. Ask a platform administrator.";
  - it names no other workspace;
  - platform administrators do it under `/v1/platform/accounts/*`.
- Disabling the account itself (`drp.Users.IsEnabled`) is platform-only.
- This part can ship first, on its own, because the risk exists today.

### D5. Add an existing account to a workspace

- New action **Add existing account** in Users, for workspace Admins: by **exact** login name, no search or suggestions across workspaces. *(Q3)*
- Existence is already disclosed by `login_name_taken`, so this adds nothing new.
- After adding, the Admin sees only the display name. Other workspaces and the e-mail stay hidden.
- The person sees the new workspace in their picker at the next sign-in or token refresh.

### D6. Integration settings per workspace

- **Phase 1:**
  - public links become a per-workspace switch set by platform administrators (new `drp.WorkspaceSettings`);
  - `PublicLinks:Enabled` stays the deployment master switch;
  - `PublicLinks:Tenants` is read once to seed the switch, then retired.
- **Phase 2 (separate ticket), embed and CORS origins per workspace:**
  - stored in `drp.WorkspaceOrigins`;
  - CORS answers with the union of enabled workspaces' origins;
  - `/embed/{id}` sends `frame-ancestors` for the artifact's own workspace (unknown IDs get `'self'` only, which reveals nothing).

  The deployment settings remain an optional upper bound. *(Q4)*

### D7. Data sources unchanged

- New workspaces start empty. Data sources are registered inside the workspace as in ADR-021 and ADR-031.
- Server secrets stay in the server-local `connections.json`.
- A customer database can still belong to only one tenant (`UQ_TenantDataSources_Target`).

### D8. Audit

- Workspace and account lifecycle events go to the append-only `drp.AuthAudit`, with new event names: `workspace_create`, `workspace_update`, `workspace_admin_add`, `workspace_admin_remove`, `platform_admin_grant`, `platform_admin_revoke`, `account_password_reset`, `account_disable`.
- Platform events carry the target tenant and app.

### D9. Studio

- A **Platform** area appears only for platform administrators: a workspaces table with search, Create workspace, and a detail page (rename, enable or disable, administrators, public links).
- A platform administrator with memberships switches between Platform and workspaces with the existing switcher.

## Implementation sketch

- **Migration 016:**
  - `drp.PlatformAdministrators`, `drp.WorkspaceSettings`, plus `CreatedAt` and `CreatedBy` on `drp.ApplicationTenants`;
  - grants to `drp_runtime`: `INSERT, UPDATE` on `drp.Tenants` and `drp.ApplicationTenants`, and on the new tables. Still no `DELETE`.
- **Contracts (additive):**
  - `AuthSession.isPlatformAdmin`;
  - platform token response;
  - `PlatformWorkspace`, `CreateWorkspaceRequest`, `WorkspaceAdmin`, `AddExistingAccountRequest`;
  - OpenAPI tag `platform`.
- **Rate limits:** platform routes get a per-user limit. The value is set in TASK-031.

## Consequences

- The operator can onboard a customer in Studio without SQL, and nobody needs SQL rights on the metadata database for routine work.
- Shared accounts become safe (D4). Some workspace Admin actions now return `account_shared` where they used to succeed.
- A new privileged role exists. It is kept narrow: CLI grant only, no data access, its own token type.
- Platform administrators can see workspace counts, which is metadata about every customer. Accepted by design; it needs the owner's agreement *(Q1)*.

## Out of scope

- Deleting workspaces and data retention.
- Self-service sign-up.
- Billing and quotas.
- Copying reports or datasets between workspaces.
- Per-workspace branding.
- An SSO provider per workspace.
- Creating applications.
- Moving a customer database between tenants.

## Questions for the owner

1. **Platform administrators:** granted only from the CLI on the server, and limited to lifecycle without data access (D2, D3)? *Recommended: yes.*
2. **Workspace = tenant + one application,** with a default application pre-selected (D1)? Or should a workspace hide the application entirely? *Recommended: keep the pair and the default.*
3. **Who adds an existing account to a workspace:** workspace Admins by exact login name (D5), or only platform administrators? *Recommended: workspace Admins.*
4. **Embed and CORS origins per workspace:** in phase 2 as described (D6), or keep them deployment-wide? *Recommended: phase 2, after phase 1.*
5. **CTX-08:** do you agree that platform routes may name the workspace they manage in the path, given that they never carry data context (D3)?
6. **Disable only, no hard delete** of workspaces for now (D3)? *Recommended: yes.*
7. **Order:** ship the shared-account fix (D4) first as a small ticket, before the platform area? *Recommended: yes.*

## Owner's answers (2026-11-27, "Accept all")

| # | Answer |
|---|---|
| 1 | Platform administrators are granted only from the CLI and manage lifecycle without data access. |
| 2 | A workspace is a tenant plus one application, with a default application pre-selected. |
| 3 | Workspace Admins add existing accounts by exact login name. |
| 4 | Embed and CORS origins move to per-workspace in phase 2, after phase 1. |
| 5 | CTX-08 is read as agreed in D3: platform routes may name the workspace they manage in the path. They never carry data context, and the platform token has no tenant. |
| 6 | Disable only; no hard delete for now. |
| 7 | TASK-031 (shared accounts) ships first, then TASK-032. |
