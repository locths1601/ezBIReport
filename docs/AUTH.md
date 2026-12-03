# Authentication and tenant context

DRP has one runtime mode: validated JWT authentication with tenant, membership and
grant data in the SQL Server metadata database (`DRP_Metadata`). Demo mode, the
public `Bearer` development marker and the configuration-based membership fallback
were removed on 2026-11-25 (ADR-027 in [DECISIONS.md](DECISIONS.md)); there are
no `Mode` settings. The API refuses to start without `Metadata:ConnectionString`
and an HTTPS `Authentication:Issuer` plus `Authentication:Audience`. Local setup:
[BUILD.md §6](BUILD.md#6-run-and-debug-in-an-ide).

The client cannot select a tenant or application. All `/v1` endpoints require
authentication. Only `/health` is anonymous. Context headers and query-string
overrides are rejected. Request DTOs reject unknown properties, including SQL,
connection strings and tenant overrides. Public catalog DTOs contain no source
bindings.

Queries are bounded to 500 rows, 50 dimensions/measures, 50 filters and 50 sort
fields. HTTP bodies are limited to 256 KiB. Published definitions and dataset pins
are retained separately from draft edits.

## Validated JWT

Set `Authentication__Issuer=https://your-issuer` and
`Authentication__Audience=your-api-audience`; both are required. HTTPS OIDC discovery supplies keys
when `Authentication__PublicKeyPem` is omitted. For an explicitly trusted offline
issuer, configure that server-owned setting with an RSA public SubjectPublicKeyInfo
PEM of at least 2048 bits. Private keys are rejected. Public-key rotation currently
requires a process restart; OIDC discovery uses the standard middleware key refresh.
The issuer URL must use HTTPS in both cases. No token-provided key URL is used.

Microsoft's JwtBearer middleware validates issuer, audience, RS256 signature,
expiration and not-before with zero clock skew. Tokens require exactly one nonempty
`iss`, `sub`, `tenant_id` and `app_id` claim. Tokens and private key material are never stored by the API. Use synchronized
server clocks. The frontend host supplies its token via the SDK callback.

Each tenant/application pair must be enrolled (`drp.ApplicationTenants`) and each
issuer/subject/tenant/application must have exactly one enabled `drp.Memberships`
row; resource grants live in `drp.DatasetGrants` and `drp.ArtifactGrants`. There is
no configuration fallback for enrollments or memberships. See
[MULTI_TENANCY.md](MULTI_TENANCY.md) and [METADATA.md](METADATA.md).

No matching enabled enrollment or exactly one enabled membership returns generic
403. Missing resource grants returns 404 or an empty list. Resource actions are
checked at execution time. Dataset `read` is required for metadata; `query` and
`read` are required for execution. Artifact definitions are scoped by tenant/app,
with explicit read/create/edit/publish/execute actions. The `*` grant is an explicit
resource wildcard, never a role-based implicit global bypass. Grant administration,
field/row policies and user provisioning are outside Sprint 0.

Membership, enrollment and grants are read from the metadata database on every
request, so removed or revoked grants and memberships take effect on the next
request. An already executing request uses its permission snapshot.

**Groups and preset roles (ADR-031, TASK-030).** A DRP user has one preset role
(Viewer, Report Creator, Data Engineer, Admin), stored as the existing capability
flags, and may belong to user groups of the same workspace. Each group has a role
and its own dataset, report and data source grants. Every check reads the
`drp.Effective*` views: effective access = own role and grants ∪ those of every
enabled group (allow-only, no deny). A role, including Admin, gives capabilities
only; data access always comes from grants. API clients and public-link clients
are never group members. No user or group change may remove the acting
administrator's own effective Admin rights (409 `cannot_lock_out_self`).

`RequestContext` is scoped and resolved only after validated authentication. It
contains issuer, subject, tenant, application and effective resource grants.
Client `X-Tenant-Id`, `X-App-Id`, query-string context and unknown JSON fields are
rejected. No fallback tenant exists. Errors use `{code,message,correlationId}` and
do not reveal membership details, source aliases or key material.

## DRP accounts (ADR-026 phase 1)

With `Identity__Enabled=true`, DRP signs users in itself
and issues RS256 access tokens. Settings: `Identity__Issuer` (HTTPS, different from the external issuer is fine),
`Identity__SigningKeyPath` (RSA private key file outside Git, at least 2048 bits) and optional
`Identity__AccessTokenMinutes` (default 15, 1–60). The API then accepts tokens from both issuers; the audience is
`Authentication__Audience` for both.

- `/v1/auth/login` checks the password (PBKDF2-HMAC-SHA512, 210,000 iterations) and sets `drp_refresh`: HttpOnly,
  SameSite=Strict, Path `/v1/auth`, Secure except on Development over plain HTTP, or on HTTP requests when the operator sets `Identity:AllowHttp=true` ([ADR-030](adr/ADR-030-iis-sql-tls-and-http.md)). Script never sees it.
- `/v1/auth/token` rotates the cookie and returns a 15-minute access token for one workspace. Reusing a rotated
  refresh token more than 10 seconds later revokes its family. Idle limit 8 hours, absolute limit 7 days.
- Five wrong passwords lock the account for 15 minutes. `/v1/auth/*` allows `Identity__AuthRequestsPerMinute` requests per minute per address (default 60; every route counts, including the `/session` call on each page load).
  Unknown and wrong logins get the same answer and timing.
- Temporary passwords (from `create-admin` or an administrator) must be changed before a token is issued.
- Every sign-in, refresh, password change, sign-out and administration action is written to drp.AuthAudit,
  without secrets.
- `/.well-known/jwks.json` and `/.well-known/openid-configuration` let other systems validate DRP tokens.
- Workspace administrators (`Memberships.CanManageUsers`, DRP accounts only) manage users at `/v1/admin/users*`.

### API clients (ADR-026 phase 2)

Workspace administrators create API clients under **API clients** in Studio (or `/v1/admin/api-clients`). Another
system then gets a token with OAuth 2.0 client credentials:

```bash
curl -X POST https://reporting.example/v1/auth/token -u "$DRP_CLIENT_ID:$DRP_CLIENT_SECRET" -d grant_type=client_credentials
```

- The token lasts 15 minutes and carries `scope` and `client_id`. Scopes: `datasets:read`, `query`, `artifacts:read`,
  `artifacts:execute`, `export`. A client also needs dataset and report grants; scopes never widen them.
- Authoring, publishing, administration and sign-in routes return 403 `insufficient_scope` to every client token.
- `Identity__ClientRequestsPerMinute` (default 120) limits each client; extra requests get 429 with `Retry-After: 60`.
- Unknown, disabled or expired clients and wrong secrets all get `invalid_client`; the audit row keeps the reason.
- Disabling a client stops its current tokens at once. Rotating its secret stops the old secret; issued tokens expire
  within 15 minutes.
- The interactive reference is at `/docs` (`ApiDocs__Enabled=false` turns it off). Its "Authorize" button supports
  both bearer tokens and client credentials.

### Embed tokens (ADR-028)

An API client with `embed:issue` (plus `artifacts:read`, `artifacts:execute` and `datasets:read`, and `export` for an export link) calls
`POST /v1/embed/tokens` to get a token for **one** published report or dashboard:

- Lifetime 5–720 minutes, default 120. Export is on unless the request sends `"allowExport": false`.
- `lockedFilters` (`eq`/`in` on a dimension every dataset of the artifact has) and `lockedParameters` are added by the
  server to every query and export of that embed; a viewer filter on a locked field is refused (400 `embed_filter_locked`).
- The token reaches only `GET /v1/artifacts/{id}/published`, `POST /v1/artifacts/{id}/query`, `POST /v1/artifacts/{id}/export`
  (when allowed) and `GET /v1/datasets/{id}` for that artifact's datasets; everything else is 403 `embed_scope`.
  A republished artifact answers 409 `embed_version_changed`. Disabling the client stops all its embed tokens at once.
- The browser opens `/embed/{id}#token=…` in an iframe on an origin listed in `Embed__AllowedFrameAncestors__N`
  (empty = embedding off). Issue and refusal are audited (`embed_token`), never with the token.
- `Identity__EmbedRequestsPerMinute` (default 600) limits each embed token; `Identity__EmbedClientRequestsPerMinute` (default 3000) limits all embed tokens of one client together.
- A link expires no later than its client, and each request re-reads the client's state and scopes: disabling the client,
  its expiry or removing a scope applies at once. Rotating the secret does not stop issued links. A node with DRP accounts
  turned off refuses client and embed tokens.

### Public links (ADR-029)

"Publish to web" is **off** unless `PublicLinks__Enabled=true` (optionally limited with `PublicLinks__Tenants__N`).
A workspace administrator publishes one published report or dashboard from Studio (**Publish to web…**) or
`POST /v1/admin/public-links`; the URL `/p/drpl_…` is shown once and stored only as a hash. Anyone with it sees the
report without signing in: the page calls anonymous `POST /v1/public/session` (60 per minute per address) and gets a
15-minute embed token for the link's hidden API client, with the ADR-028 route allowlist, locks and limits. Export is
off unless the link allows it. Revoking (Studio **Public links** page or `POST /v1/admin/public-links/{id}/revoke`),
the link's expiry or turning the setting off stops every open view on its next request. Hidden clients never appear
under API clients and cannot use client credentials. An anonymous viewer can only filter by the fields the visuals show
(the way a click does) and cannot set procedure parameters. Listing and revoking links work even while the feature is
off. Limits: `PublicLinks__ViewRequestsPerMinute` (120 per view token), `PublicLinks__LinkRequestsPerMinute` (600 per
link), 300 sessions per link and 60 per address per minute.

### Platform administrators (ADR-032)

A platform administrator is a DRP account the operator lists with `Reporting.Migrations platform-admin grant <login>`.
No HTTP route grants the role, and `revoke` takes effect on the next request. `GET /v1/auth/session` returns
`isPlatformAdmin`. `POST /v1/auth/platform-token` (refresh cookie, which rotates) issues a 15-minute **platform token**:
`token_use=platform`, the person's subject, and **no** `tenant_id` or `app_id`.

- The API accepts it only on `/v1/platform/*`, and those routes accept nothing else (`PlatformEndpoints.Gate`).
- No workspace context is resolved for it, and every call re-reads the role from the database.
- A platform-use claim from another issuer, or with a tenant, is not a platform token.

Platform routes create, rename and turn workspaces on or off, set each workspace's public-link switch, add and remove its
administrators (never the last one) and reset, unlock or turn off any account, including shared ones (ADR-032 D4).

- Responses carry counts, never names of datasets, reports or sources.
- To work inside a workspace, a platform administrator adds themself as a member, which the workspace sees.
- Every action is audited with its actor. Limit: `Identity__PlatformRequestsPerMinute` (120 per person).

Workspace administrators add a person who already has an account with `POST /v1/admin/users/existing` (exact login
name, as a Viewer with nothing granted).

Limits: no self-service reset, no MFA, no key-rotation tooling yet; the signing key is a file the operator protects.
A human security review of this design is pending.

## Verification and limits

Signed HTTP, authentication and tenant-isolation checks now run only in the SQL
suite (`npm run test:sql`, `backend/Reporting.SqlTests`), which needs
`DRP_SQL_TEST_ADMIN_CONNECTION` pointing at a disposable SQL Server (CI starts one
in Docker); without it the gate reports `NOT RUN`. Each run generates ephemeral RSA
keys in memory and covers signed A/B tokens over SQL membership and grants,
cross-tenant query isolation, rejected tenant overrides, parallel A/B requests,
grant revocation on the next request, startup refusal (missing metadata
connection, non-HTTPS issuer, insecure transport outside Development) and logs
without tokens, private keys or connection strings. The separate signed-JWT auth
suite (`Reporting.AuthTests`, 210 checks: anonymous/malformed/unsigned/expired/
altered/wrong issuer/audience/key tokens, missing claims, context overrides, app
isolation) ran on Demo mode and was removed with it, not ported; those cases are a
known coverage gap. No private test keys are written or printed.

Framework `Microsoft.AspNetCore.Hosting.Diagnostics` URL request logs are filtered
below Warning because they include the query string before middleware can reject
it. Regression tests send rejected query-string access tokens and secret probes
and inspect captured logs. Reverse proxies and operators must also redact URL
query strings; the API cannot control external proxy logging. Parallel A/B requests
verify the scoped context does not carry one tenant's identity into another call.

The API requires a server-only `Metadata__ConnectionString` and validates the exact
installed migration ledger/schema on startup. Production refuses any
`Metadata__AllowInsecureDevelopment` exception. SQL transport certificate
validation is mandatory by default. See METADATA.md for least-privilege access
and setup. SQL query execution and artifact persistence use their implemented
server-side services; the connection resolver does not execute browser SQL.
Artifact access grants are checked at runtime, but grant-management endpoints
remain outside TASK-008.
HTTPS discovery/key rotation against a live external IdP and a production
customer database integration have not been tested here.
SQL metadata stores immutable publication history and dataset pins.
Retention/purge policy and production SQL E2E remain open. The SQL suite's two
tenant databases use deterministic synthetic rows (tenant A totals 500, tenant B
2000), and signed requests assert both values to detect wrong-tenant row
execution.
