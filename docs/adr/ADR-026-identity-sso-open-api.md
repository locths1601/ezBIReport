# ADR-026 — DRP user accounts, SSO with other systems and an Open API

- Status: **Accepted by the owner on 2026-11-22**. The answers to the open questions are recorded at the end. Phase 1 and phase 2 are implemented ([TASK-026](../TASK-026.md)); phase 3 is not started.
- Owner's request:
  - "Chưa có page login và Open API cho tool này".
  - "Xây dựng quản lý user riêng cho DRP & mở rộng hướng open API để có thể SSO được với nhiều hệ thống".
  - "API cho hệ thống khác gọi".
- Related: [AUTH.md](../AUTH.md), [MULTI_TENANCY.md](../MULTI_TENANCY.md), ADR-014 (SQL metadata), ADR-024 (runtime parameters).

## Context (what exists today)

- **Token check:**
  - The API validates RS256 JWTs from **one** configured issuer: `Authentication:Issuer`, `Audience`, a public key or OIDC discovery.
  - Every token needs exactly one `iss`, `sub`, `tenant_id` and `app_id`.
  - A membership is found by (issuer, subject, tenant, app) in `drp.Memberships`.
  - Unknown identities get 403 and missing grants 404.
- **Permissions** are spread over `drp.DatasetGrants`, `drp.ArtifactGrants`, `drp.DatasetAuthorPermissions` and `Memberships.CanCreateArtifact`. No API or screen manages them; an operator writes SQL.
- **No login:**
  - Studio's "Connect your reporting session" screen asks for a pasted token.
  - Embedded hosts pass a token through the SDK callback.
  - Nobody can sign in with a user name and password.
- **No machine access:** other systems have no supported way to call the API, and `contracts/openapi.v1.yaml` is not published anywhere.

## Decision (proposed)

DRP becomes its **own identity provider**, while keeping the token model the API already enforces. Every way of signing in ends in the same kind of DRP-issued access token. Authorization does not change: memberships and grants stay where they are.

### 1. DRP user accounts (phase 1)

- **Users:**
  - New table `drp.Users`: user ID, login name, display name, email (optional, not used to sign in by default), password hash, enabled flag, lockout fields and "must change password".
  - A user is linked to memberships, one per tenant/app pair, through `Issuer = <DRP issuer>` and `Subject = <user ID>`. The existing membership and grant tables are reused as they are.
- **Passwords:**
  - Hashed with PBKDF2-HMAC-SHA512 (210,000 iterations, 16-byte random salt, versioned format so the cost can be raised later), using .NET's `Rfc2898DeriveBytes.Pbkdf2`. They are never logged or returned.
  - At least 12 characters. Common or breached-looking passwords are refused with a small built-in list.
  - Five failed attempts lock the account for 15 minutes.
  - Wrong user name and wrong password give the same answer with the same timing, so nobody can tell whether an account exists.
- **Login (`POST /v1/auth/login`):**
  - Returns a short-lived access token (RS256 JWT, **15 minutes**) with the existing claims (`iss`, `sub`, `tenant_id`, `app_id`) plus `name`.
  - Also sets a **refresh token** in an `HttpOnly; Secure; SameSite=Strict` cookie. The token rotates on each use, is stored only as a SHA-256 hash and lasts 8 hours of inactivity / 7 days at most.
  - `POST /v1/auth/refresh` renews the access token. `POST /v1/auth/logout` revokes the refresh token.
  - A user with several workspaces (tenant/app pairs) picks one after signing in, and can switch without signing in again.
- **Signing keys:**
  - An RSA-2048 key held by the server, in a file or a key vault, never in Git.
  - The public half is published at `/.well-known/jwks.json` together with `/.well-known/openid-configuration`. Other systems can then verify DRP tokens; this is the basis for SSO in phase 3.
  - Key rotation keeps the previous key published until its tokens expire.
- **Studio:**
  - A real sign-in page (user name, password, "Show password"; errors that do not reveal which part was wrong).
  - A first-sign-in "Change your password" step, a workspace picker and Sign out.
  - The token is kept in memory only; reloading the page uses the refresh cookie.
- **Administration (tenant administrators):**
  - A **Users and access** page: create a user with a temporary password, enable or disable, reset the password (temporary password, must be changed), unlock.
  - On the same page, grant per user: dataset read/query, Data Engineer rights (discover, manage, publish, manage sources), create reports, and per-artifact read/edit/publish/execute/export.
  - This replaces the SQL scripts operators write today. A new flag `CanManageUsers` marks tenant administrators.
- **Bootstrap:** a command-line step (`Reporting.Migrations create-admin`) creates the first administrator for a tenant, with a temporary password shown once.
- **Audit:** `drp.AuthAudit` records sign-in success and failure, lockout, password change and reset, user and grant changes, and token refresh failures. It records who, when, from which IP and the outcome, never passwords or tokens.

### 2. Open API for other systems (phase 2)

- **API clients:**
  - Table `drp.ApiClients`: client ID, display name, tenant/app, secret hash, scopes, enabled flag, expiry, creator, last use.
  - Administrators create them on the Users and access page. The secret is shown **once**.
  - A client is a membership (`Subject = client:<id>`), so it gets dataset and artifact grants exactly like a user. No second permission model.
- **Tokens:** OAuth 2.0 **client credentials** at `POST /v1/auth/token` (`grant_type=client_credentials`, client ID and secret). The result is a 15-minute access token with a `scope` claim.
- **Scopes** narrow what grants allow, they never widen it:

  | Scope | Allows |
  |---|---|
  | `datasets:read` | Read dataset catalog and definitions |
  | `query` | `/v1/query` (with ADR-024 parameters) |
  | `artifacts:read` | Read artifacts |
  | `artifacts:execute` | Run published reports and dashboards |
  | `export` | Export files (ADR-025) |

  Authoring and administration routes are never open to clients.
- **Limits:**
  - Per-client rate limit, default 120 requests per minute, with `429` and `Retry-After`.
  - The existing per-tenant query concurrency limit and row limits still apply.
- **Documentation:**
  - `/docs` serves an interactive API reference (Swagger UI, self-hosted, no CDN) built from `contracts/openapi.v1.yaml`, extended with the auth routes and "Try it" support for client credentials.
  - It can be turned off in production with `ApiDocs:Enabled=false`.
- **Versioning:** the `/v1` contracts stay additive. Breaking changes go to `/v2`, as today.

### 3. SSO with other systems (phase 3)

Both directions use standard OpenID Connect, so any compliant system works, including the company's IdentityServer, Azure AD/Entra, Google Workspace and Keycloak.

- **Other systems sign users in to DRP ("Sign in with …"):**
  - Administrators register external identity providers: issuer, client ID, client secret in the server's secret store, and allowed email domains.
  - The sign-in page shows one button per provider. The flow is authorization code with PKCE.
  - The external identity (`iss`, `sub`) is **linked to an existing DRP user**: by an administrator, or by a verified email on first sign-in when the provider allows it.
  - There is no automatic account creation unless the administrator turns it on for that provider.
  - DRP then issues its own tokens. Permissions stay in DRP.
- **DRP signs users in to other systems:**
  - DRP's discovery and JWKS let other systems trust DRP tokens directly.
  - A full OIDC authorization endpoint for third-party web apps ("Sign in with DRP") is a later step, only if needed.
- **Embedded hosts (today's model):**
  - A host that already signs its users in can keep passing its own JWT through the SDK.
  - Its issuer becomes one entry in a list of trusted issuers (`Authentication:TrustedIssuers`) instead of the single issuer of today.

## Consequences

- **More responsibility:**
  - DRP stores password hashes and signing keys.
  - Hosting needs HTTPS, a protected key file or vault, and backups of `drp.Users`.
  - There is no "forgot password" email in phase 1, because no mail server is configured. Administrators reset passwords.
- **Contracts and storage:**
  - Additive. New `auth-*` and `admin-user*` contracts, and OpenAPI paths.
  - Migrations 011 (users, refresh tokens, audit, `CanManageUsers`), 012 (API clients) and 013 (external providers and links).
- **What stays the same:** existing JWT hosts keep working, the Development demo stays as it is, and tenant isolation stays fail-closed.
- **Out of scope:** multi-factor authentication (planned after phase 3), self-service sign-up, social login for the public, SCIM provisioning and fine-grained row-level security.

## Implementation notes (phase 2, 2026-11-22)

- Client IDs look like `drpc_<32 hex>` and secrets like `drps_<43 base64url>`, so secret scanners can recognise leaks. Secrets have 256 random bits and are stored as SHA-256 only.
- The token endpoint accepts HTTP Basic or `client_id`/`client_secret` in the form body, not both. Its errors use the OAuth shape (`invalid_client`, `invalid_scope`, `unsupported_grant_type`).
- Disabling a client also disables its membership, so tokens it already holds stop working at once. Rotating the secret leaves issued tokens valid until they expire (15 minutes).
- Scopes are checked per route after the membership is resolved; routes not listed for a scope return 403 `insufficient_scope` for every client token.
- A token naming the DRP issuer must be signed with DRP's key, and DRP's key signs nothing else. Without this, a key trusted for one issuer would also validate tokens claiming the other.
- `/docs` uses Swashbuckle.AspNetCore.SwaggerUI 10.2.3 (MIT, assets served by the API). The API combines `openapi.v1.yaml` and the JSON Schemas into one self-contained document at `/docs/openapi.json`. This new dependency still needs the human licence and supply-chain review that AGENTS.md requires.

## Owner's answers (2026-11-22)

1. **SSO direction:** other systems sign users in to DRP ("Sign in with …"). DRP also publishes discovery and JWKS so others can trust its tokens. A full "Sign in with DRP" provider is not planned.
2. **Forgotten passwords:** an administrator resets the password. No email.
3. **Workspaces:** one user may belong to several workspaces and picks one after signing in.
4. **Order:** phase 1 (accounts and login), then phase 2 (Open API), then phase 3 (SSO).
