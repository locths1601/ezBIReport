# TASK-031 — Shared accounts: account-level actions need a platform administrator

- **Decision:** [ADR-032](adr/ADR-032-multi-workspace-management.md) D4, accepted by the owner 2026-11-27.
- **Priority / status:** P0 (security), **Ready for Review** (2026-11-27). Size: S–M. Owner: Backend + Frontend.
- **Depends on:** TASK-026 (DRP accounts, user administration). Ships before [TASK-032](TASK-032.md).

## Goal & user impact

As a **person who works in two workspaces**, I need to be sure that an administrator of one workspace cannot take over my account. Today they can, by resetting my password.

## Scope

- **In:**
  - workspace Admin routes `/v1/admin/users/{id}` (update), `/reset-password` and `/unlock`:
    - when the account has another enabled membership (in any other tenant/app), account-level changes return 409 `account_shared`: password, unlock, display name, e-mail;
    - membership changes still work: enable in this workspace, role, groups, grants (there is no remove route today);
    - the check and the update run in one transaction. The other memberships are read with locking read-committed (`READCOMMITTEDLOCK`), not serializable range locks, so administrators of different workspaces cannot deadlock each other. A membership committed after the check orders after the change;
  - the error names no other workspace;
  - an audit row with outcome `account_shared` (events `password_reset`, `user_unlock`, `user_update`); the refusal's transaction commits only that row;
  - Studio Users: for a shared account, the account fields are read-only, with a note that only a DRP platform administrator can reset, unlock, rename or change the e-mail; the list shows a "Shared account" badge. Reset password and Unlock are hidden for that row;
  - contracts: the error code in OpenAPI, and an `accountShared` flag on the admin user item, without counts or names;
  - until TASK-032 adds platform routes, the operator resets a shared account with a new CLI command, `Reporting.Migrations reset-password <loginName>`. No such command existed before. It prints a temporary password once, clears the lockout, ends sessions, and is audited as `account_password_reset` with no actor.
- **Out:** the platform area and adding existing accounts (TASK-032).

## Acceptance criteria

- [x] AC-01: Admin of A resets the password of a person who is only in A → works as today. *(SQL suite: reset and rename succeed while unshared.)*
- [x] AC-02: The person is also enabled in B → reset, unlock and name/e-mail edit in A return 409 `account_shared`; the password hash, refresh tokens and lockout are unchanged; no workspace name appears in the response. *(SQL suite: three refusals with one audit row each; hash, refresh token, lockout, name and e-mail unchanged; the message contains no tenant or other admin name; an e-mail-only change is refused; B's admin is refused the same way.)*
- [x] AC-03: The person's membership in B is disabled → A may reset again (only enabled memberships count). *(SQL suite; also from B's side when A's membership is disabled.)*
- [x] AC-04: Admin of A can still change the role, groups and grants and disable the person in A when they are shared. Disabling in A leaves B and the account enabled. *(SQL suite. Remove: no route exists.)*
- [ ] AC-05: A membership added in B during A's reset → no partial update. *Partly: the check, audit and change run in one transaction, and a refusal commits only the audit row (SQL suite). No concurrent two-connection test was written.*
- [x] AC-06: Studio shows the read-only state and hides the buttons; inputs are `readOnly` (still focusable) with `aria-describedby` on the note. *(Vitest; not checked in a browser.)*

## Tests

- SQL suite (`Reporting.SqlTests`, `.\SQLEXPRESS02` only): AC-01..05 with two tenants; refusal audit row.
- Contract tests for the new error code and flag.
- Vitest for the Users screen states.

## Outcome (2026-11-27)

- **Server:** `SqlUserAdminService` (`RefuseIfSharedAsync`, `AccountAsync`; update writes `drp.Users` only when the name or e-mail changes; `accountShared` in the list).
- **CLI:** `Reporting.Migrations reset-password` (`AdminBootstrap.ResetPasswordAsync`).
- **Contracts:** `AdminUser.accountShared` (required) in the JSON Schema, C#, TypeScript and Python tests; OpenAPI 409 `account_shared` on update, reset-password and unlock.
- **Studio:** `user-access-manager.tsx`.
- **Evidence:**
  - SQL suite on `.\SQLEXPRESS02`: 543/543 (17 new checks), no test database left;
  - verify gate exit 0 (contracts 29, smoke 237, Vitest 213).
- **Not done:** a browser check, a concurrent AC-05 test, and a redeploy of the local IIS site.
