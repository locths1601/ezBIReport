# TASK-032 — Platform area: create and manage workspaces

- **Decision:** [ADR-032](adr/ADR-032-multi-workspace-management.md) D1–D3, D5, D6 phase 1, D8, D9, accepted by the owner 2026-11-27.
- **Priority / status:** P1, **Ready for Review** (2026-11-27). Size: L. Owner: Architect + Backend + Frontend.
- **Depends on:** [TASK-031](TASK-031.md).

## Goal & user impact

As a **DRP operator** (platform administrator), I can create a customer workspace with its first administrator, rename it, turn it on or off, and manage its administrators in Studio, without SQL and without seeing the customer's data.

As a **workspace Admin**, I can add a person who already has a DRP account to my workspace.

## Scope

- **In:**
  - **Migration 016:**
    - `drp.PlatformAdministrators` and `drp.WorkspaceSettings` (public links switch);
    - `CreatedAt` and `CreatedBy` on `drp.ApplicationTenants`;
    - `INSERT, UPDATE` grants for `drp_runtime` on `drp.Tenants`, `drp.ApplicationTenants` and the new tables (no `DELETE`);
    - down script;
    - seeding of the public-links switch from `PublicLinks:Tenants`.
  - **CLI:** `Reporting.Migrations platform-admin grant|revoke <login>`, audited.
  - **Platform token:** `token_use=platform`, no tenant claims, accepted only on `/v1/platform/*`; workspace tokens refused there and platform tokens refused everywhere else.
  - **Routes:** `/v1/platform/workspaces` (list with counts, create, update), `/admins` (list, add, remove, last-Admin guard), `/v1/platform/accounts/*` (reset password, unlock, disable).
  - **Add existing account** for workspace Admins: exact login name, shows only the display name.
  - **Public links:** per-workspace switch under the `PublicLinks:Enabled` master switch.
  - **Audit events** as in ADR-032 D8.
  - **Studio Platform area:** workspaces table, Create workspace dialog (new or existing first Admin; temporary password shown once), detail page; switching between Platform and workspaces.
  - **Contracts in all four mirrors:** JSON Schema, OpenAPI tag `platform`, C# and TypeScript.
- **Out:**
  - embed and CORS origins per workspace (ADR-032 D6 phase 2, separate ticket);
  - deleting workspaces;
  - creating applications.

## Acceptance criteria

- [x] AC-01: A platform administrator creates workspace "Acme" with a new first Admin. The Admin signs in and sees Acme in the picker. The workspace has no datasets, sources or reports. *(SQL suite over HTTP.)*
- [x] AC-02: A platform administrator with no membership gets data routes (datasets, query, reports, export, data sources, admin) → 403 with a platform token; a workspace token on `/v1/platform/*` → 403. *(Smoke gate checks; SQL suite over HTTP on seven routes.)*
- [x] AC-03: A user who is not a platform administrator → 403 on every platform route. Revoking from the CLI takes effect on the next request. *(SQL suite: no platform token, a signed platform token for a non-admin refused, revoke stops the token.)*
- [x] AC-04: Disabling a workspace removes it from the picker; its existing tokens fail on the next request; enabling restores it. *(SQL suite.)*
- [x] AC-05: The last Admin of a workspace cannot be removed. *(SQL suite 409 `last_admin`; Vitest.)*
- [x] AC-06: A workspace Admin adds an existing account by exact login → the person gets the workspace. No search across workspaces. *(SQL suite: added as Viewer with nothing granted, twice → 409, unknown → 404 `account_not_found`.) Note: an unknown login says so plainly; login existence was already disclosed by `login_name_taken`.*
- [x] AC-07: The list shows counts only. No artifact or dataset names and no data in any platform response. *(Contract tests reject extra fields; SQL suite checks the list text.)*
- [x] AC-08: Every lifecycle action writes an audit row. Invalid IDs (pattern, length), duplicate tenant/app and unknown application are refused. *(SQL suite: 8 events with actor, no temporary password in audit; 400/409 cases leave nothing behind.)*
- [ ] AC-09: The Studio Platform area meets the drp-ui-ux checklist (states, keyboard, 390/960/1280/1440). *Partly: Vitest covers loading error and retry, empty, create, refusals, confirm-before-off, last-admin and self-lockout, with keyboard tabs. A browser check at the four sizes needs migration 016 on the dev database and is not done.*

## Tests

- SQL suite (`.\SQLEXPRESS02` only): AC-01..08, two tenants, token-type negatives, migration 016 apply and rollback.
- Smoke tests for the token-type guard.
- Contract tests.
- Vitest for the Studio screens.
- A browser check on the local IIS site.

## Outcome (2026-11-27)

- **Migration 016** `016_platform_workspaces(.down).sql`:
  - `drp.PlatformAdministrators`, `drp.WorkspaceSettings`;
  - `ApplicationTenants.CreatedAt/CreatedBy`;
  - `IX_Memberships_Identity`;
  - runtime INSERT/UPDATE on tenants and enrollments (no DELETE).
- **CLI:** `Reporting.Migrations platform-admin grant|revoke <loginName>`.
- **Server:**
  - `SqlPlatformService`;
  - `PlatformEndpoints` (routes plus `Gate`);
  - `TokenIssuer.IssuePlatform` / `PlatformTokens`;
  - `SqlIdentityService.PlatformTokenAsync`, and `isPlatformAdmin` in the session;
  - `JwtConfiguration.HasIdentityClaims`;
  - per-person platform rate limit;
  - per-workspace public-link switch (`PublicLinkEndpoints.AllowsAsync`);
  - `SqlUserAdminService.AddExistingAsync`.
- **Contracts:** 10 new schemas, `auth-session.isPlatformAdmin`, OpenAPI tag `platform`, C#, TypeScript and the client (`DrpPlatformSession`, platform methods, `addExistingUser`).
- **Studio:**
  - `PlatformManager` (Workspaces and Accounts tabs);
  - the picker entry "Platform administration";
  - a "Platform" button in the top bar;
  - "+ Add existing account" in Users.
- **Evidence:**
  - SQL suite on `.\SQLEXPRESS02`: 626/626 (83 platform checks), no test database left;
  - smoke 246 (9 platform);
  - contracts: Python 30, C# 115;
  - Vitest 226 (12 new).
- **Not done:** a browser check, and applying migration 016 to the dev database (needs the owner's go-ahead).
- **Residual risk:** a platform administrator can enroll another application for an existing tenant and become its administrator. Datasets and data sources are per tenant, so that workspace sees the tenant's sources. This is the same reach as adding themself to the existing workspace (ADR-032 D3) and is audited, but the first workspace's administrators do not see it in their user list.
