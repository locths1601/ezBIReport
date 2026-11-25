# TASK-026 — DRP accounts, sign-in, user administration and Open API (ADR-026 phases 1–2)

- Decision: [ADR-026](adr/ADR-026-identity-sso-open-api.md). Priority P0. Owner: Architect + Backend + Frontend.
- Depends on: TASK-004 (SQL metadata, JWT mode), TASK-008 (artifact grants), TASK-021 (author permissions).
- Phases: **1 Login** → **2 Open API for other systems** (API clients, scopes, `/docs`) → 3 SSO (other systems' identity providers sign users in to DRP, not started).

## Purpose

DRP had no sign-in page: Studio needed an access token pasted from another identity provider. The owner asked for DRP's own user management, built so that it can later accept sign-in from other systems (SSO) and expose an Open API.

## Scope

- **Metadata (migration 011):**
  - `drp.Users`: login name (case-insensitive, unique), display name, email, password hash, lockout, must-change flag.
  - `drp.RefreshTokens`: SHA-256 hashes only, token families, idle and absolute expiry.
  - `drp.AuthAudit`: append-only (trigger 51040).
  - `drp.Memberships.CanManageUsers`.
  - Grants to `drp_runtime`.
- **Server:**
  - Passwords: PBKDF2-HMAC-SHA512 with 210,000 iterations, rehash on sign-in when the setting grows. Policy: 12–128 characters, at least 5 distinct characters, no common passwords, no login or display name.
  - Sign-in with equal timing for unknown users; lockout for 15 minutes after 5 failures; 20 requests per minute per address on `/v1/auth/*`.
  - Access tokens: RS256, 15 minutes, issued by DRP (`iss` = `Identity:Issuer`, `sub` = user id). The API accepts them alongside the external issuer.
  - Refresh token: HttpOnly, SameSite=Strict cookie on `/v1/auth`, rotated on every use, idle 8 hours, absolute 7 days. Reusing an old token after 10 seconds revokes the whole family.
  - Temporary passwords from the administrator; the user must change one before getting a token.
  - `/.well-known/jwks.json` and `/.well-known/openid-configuration` publish the public key for other systems.
  - User administration for workspace administrators (`CanManageUsers`): list, create, update roles and grants, reset password, unlock, access catalog. Administrators cannot disable themselves or remove their own administrator right.
  - `Reporting.Migrations create-admin` creates the first administrator and prints the temporary password once.
- **Contracts:** 11 additive schemas (`auth-*`, `admin-user`, `admin-*-user`, `admin-temporary-password`, `admin-access-catalog`), C# `IdentityModels.cs`, TypeScript `identity.ts`, OpenAPI paths.
- **Client:** `DrpAuthClient` (sign-in calls, same-origin credentials) and `DrpSession` (renews the access token a minute before expiry, one request at a time); admin methods on `ReportingClient`.
- **Studio:**
  - Sign-in page, first-sign-in password change, workspace picker and switcher, Sign out. A reload restores the session from the cookie.
  - "Use an access token instead" keeps the previous host-token path.
  - **Users and access** (administrators only): search, add user with a one-time temporary password, roles (sign-in, administrator, report author, Data Engineer, publisher, data sources), dataset grants (see / use in reports) and report grants (open / run / export / edit / publish, with implied rights), reset password, unlock.
  - **Grant all / Clear** per grant group (2026-11-23), shared with **API clients**: "Grant all" lists every catalogued dataset or report explicitly and only the rights that group offers — API clients never receive edit or publish. It is a shortcut for writing the grants, not a role that implies access ([AUTH.md](AUTH.md)); new datasets and reports still need a fresh grant.

## Acceptance criteria

- [x] Wrong password and unknown login give the same 401 `sign_in_failed` (owner's server).
- [x] Session responses carry no password, hash or refresh token, and JWKS has no private part (smoke, owner's server). Logs and audit rows were not inspected automatically.
- [x] Token before the first password change returns 403 `password_change_required`; weak passwords return 400 with a clear message (owner's server, Studio).
- [x] Token for a workspace the user does not belong to returns 403; logout revokes the refresh token (owner's server).
- [x] Non-administrators get 403 on `/v1/admin/users*` and `/v1/admin/access-catalog` (owner's server, `hr.viewer`).
- [x] UI: users list and search, create with one-time password, implied grants, save, unlock, reset, self-protection (Vitest); `DrpAuthClient`/`DrpSession` (Vitest).
- [x] On the owner's SQL Server (`DRP_Metadata`): the administrator created `hr.viewer` in Studio, granted the turnover dataset and dashboard, and `hr.viewer` signed in, changed the temporary password and previewed live data (43 rows). A reload kept the session; the refresh cookie was not readable by script.
- [ ] SQL suite checks for migration 011 grants and the audit trigger: **not written yet**.
- [ ] Human security review of the identity design: **pending**.

## Phase 2 — Open API for other systems

### Scope

- **Metadata (migration 012):** `drp.ApiClients` with its own membership per client, SHA-256 secret hash, scopes, enabled flag, optional expiry, creator, last use.
- **Server:**
  - OAuth 2.0 client credentials at `POST /v1/auth/token` (form body; HTTP Basic or `client_id`/`client_secret`, not both). 15-minute tokens with `scope` and `client_id`. OAuth error responses.
  - Scopes `datasets:read`, `query`, `artifacts:read`, `artifacts:execute`, `export`, checked per route. Every other route returns 403 `insufficient_scope` to client tokens.
  - Per-client rate limit (`Identity:ClientRequestsPerMinute`, default 120), 429 with `Retry-After`.
  - Administration: list, create (secret once), update name, state, scopes, expiry and grants, rotate secret (once). At most 50 clients per workspace. All audited in `drp.AuthAudit`.
  - Signing keys bound to their issuer (fix for phase 1 when an external issuer is also trusted).
  - `/docs`: Swagger UI served by the API, from a self-contained document the API builds out of the contract files. `ApiDocs:Enabled=false` turns it off.
- **Contracts:** 7 additive schemas (`admin-*api-client*`, `oauth-token`, `oauth-error`), C#, TypeScript, OpenAPI paths, `clientCredentials` security scheme and tags.
- **Studio:** **API clients** page for administrators, with grants limited to open, run and export.

### Acceptance criteria

- [x] Basic and form secrets both give a token; using both is refused (owner's server).
- [x] Unknown client, wrong secret, disabled and expired clients get the same `invalid_client` (smoke for secret handling; owner's server for unknown, wrong and disabled; expiry not exercised live).
- [x] A scope the client lacks is refused at the token endpoint (`invalid_scope`) and at the route (`insufficient_scope`) (smoke route map, owner's server).
- [x] Client tokens never reach authoring, publishing, administration or sign-in routes (smoke, owner's server).
- [x] Data still follows grants: the client saw only `hr.turnover` and ran only the granted dashboard (owner's server).
- [x] Disabling a client stops its current token at once (owner's server).
- [x] Rate limit: 429 with `Retry-After: 60` past 120 requests per minute (owner's server).
- [x] The secret is never listed again and is not stored in clear (owner's server, contract tests).
- [x] `/docs` loads without warnings, every reference resolves (smoke), and offers bearer and client credentials.
- [x] UI: create with scopes, secret shown once, example request without the secret, grants open/run/export only, disable and save, rotate (Vitest; Studio on the owner's server).
- [ ] "Try it out" with client credentials inside `/docs` was not exercised in the browser.
- [ ] SQL suite checks for migration 012: **not written yet**.
- [ ] Human review of the new dependency Swashbuckle.AspNetCore.SwaggerUI 10.2.3 (MIT) and of the identity design: **pending**.

## Non-goals (later phases)

- Sign-in through other systems' OIDC providers (phase 3).
- Self-service password reset by email, multi-factor authentication, signing-key rotation tooling.
- Hiding Studio pages from users who lack the right; today the server refuses those calls.
