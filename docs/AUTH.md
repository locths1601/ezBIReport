# Authentication and tenant context

Demo mode is an opt-in Development fixture. Start it locally in PowerShell:

```powershell
$env:ASPNETCORE_ENVIRONMENT='Development'
$env:Authentication__Mode='Demo'
$env:Store__Mode='Demo'
dotnet run --project backend/Reporting.Api --no-launch-profile --urls http://localhost:5050
```

`Bearer drp-demo` is a public development marker, not a production credential.
It resolves to server-defined `demo-user / tenant-a / studio`. The client cannot
select a tenant or application. All `/v1` endpoints require authentication.
Only `/health` is anonymous. Context headers and query-string overrides are
rejected. Request DTOs reject unknown properties, including SQL, connection
strings and tenant overrides. Public catalog DTOs contain no source bindings.

Both demo authentication and the in-memory fixture store refuse startup outside
Development. An unconfigured store also refuses startup. Omitted authentication
mode accepts no credentials. TASK-004 adds an explicit SqlServer metadata mode
that requires Jwt mode and SQL-backed enrollment; it never uses Demo membership.

Fixture `sales.orders` contains North/Hardware 100, North/Software 200,
South/Hardware 150, South/Software 50; total revenue is decimal 500. Dates are
2026-01-01 through 2026-01-04. Data disappears when the process stops. Tenant B
fixture IDs are `sales.private` and `tenant-b-report`; tenant A must receive 404.

Queries are bounded to 500 rows, 50 dimensions/measures, 50 filters and 50 sort
fields. HTTP bodies are limited to 256 KiB. This adapter executes no SQL.
Published definitions and dataset pins are retained separately from draft edits.
SQL query/artifact persistence and permission administration remain later gates.

## Validated JWT mode

Set `Authentication__Mode=Jwt`, `Authentication__Issuer=https://your-issuer`, and
`Authentication__Audience=your-api-audience`. HTTPS OIDC discovery supplies keys
when `Authentication__PublicKeyPem` is omitted. For an explicitly trusted offline
issuer, configure that server-owned setting with an RSA public SubjectPublicKeyInfo
PEM of at least 2048 bits. Private keys are rejected. Public-key rotation currently
requires a process restart; OIDC discovery uses the standard middleware key refresh.
The issuer URL must use HTTPS in both modes. No token-provided key URL is used.

Microsoft's JwtBearer middleware validates issuer, audience, RS256 signature,
expiration and not-before with zero clock skew. Tokens require exactly one nonempty
`iss`, `sub`, `tenant_id` and `app_id` claim. Demo markers are not accepted in JWT
mode. Tokens and private key material are never stored by the API. Use synchronized
server clocks. The frontend host supplies its token via the SDK callback.

Trusted server configuration must enroll each tenant/application pair and each
issuer/subject/tenant/application membership. For example, this is the server-side
shape (identifiers below are placeholders, not credentials):

```json
{
  "Tenancy": {
    "Enrollments": [{ "TenantId": "tenant-a", "AppId": "studio", "Enabled": true }],
    "Memberships": [{
      "Issuer": "https://your-issuer", "Subject": "your-subject",
      "TenantId": "tenant-a", "AppId": "studio", "Enabled": true,
      "Grants": [
        { "Kind": "dataset", "ResourceId": "sales.orders", "Actions": ["read", "query"] },
        { "Kind": "artifact", "ResourceId": "*", "Actions": ["read", "create", "edit", "publish", "execute"] }
      ]
    }]
  }
}
```

No matching enabled enrollment or exactly one enabled membership returns generic
403. Missing resource grants returns 404 or an empty list. Resource actions are
checked at execution time. Dataset `read` is required for metadata; `query` and
`read` are required for execution. Artifact definitions are scoped by tenant/app,
with explicit read/create/edit/publish/execute actions. The `*` grant is an explicit
resource wildcard, never a role-based implicit global bypass. Grant administration,
field/row policies and user provisioning are outside Sprint 0.

Configuration is re-read on every request, so removed/revoked grants and memberships
take effect on the next request after the trusted configuration provider updates.
An already executing request uses its permission snapshot. The static adapter is
not a distributed authorization database. SqlServer mode introduced in TASK-004
uses the metadata database for membership/enrollment/grants and published catalog
instead of this configuration adapter. SQL artifact persistence is implemented by TASK-008.

`RequestContext` is scoped and resolved only after validated authentication. It
contains issuer, subject, tenant, application and effective resource grants.
Client `X-Tenant-Id`, `X-App-Id`, query-string context and unknown JSON fields are
rejected. No fallback tenant exists. Errors use `{code,message,correlationId}` and
do not reveal membership details, source aliases or key material.

## DRP accounts (ADR-026 phase 1)

With `Store__Mode=SqlServer`, `Authentication__Mode=Jwt` and `Identity__Enabled=true`, DRP signs users in itself
and issues RS256 access tokens. Settings: `Identity__Issuer` (HTTPS, different from the external issuer is fine),
`Identity__SigningKeyPath` (RSA private key file outside Git, at least 2048 bits) and optional
`Identity__AccessTokenMinutes` (default 15, 1–60). The API then accepts tokens from both issuers; the audience is
`Authentication__Audience` for both.

- `/v1/auth/login` checks the password (PBKDF2-HMAC-SHA512, 210,000 iterations) and sets `drp_refresh`: HttpOnly,
  SameSite=Strict, Path `/v1/auth`, Secure except on Development over plain HTTP. Script never sees it.
- `/v1/auth/token` rotates the cookie and returns a 15-minute access token for one workspace. Reusing a rotated
  refresh token more than 10 seconds later revokes its family. Idle limit 8 hours, absolute limit 7 days.
- Five wrong passwords lock the account for 15 minutes. `/v1/auth/*` allows 20 requests per minute per address.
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

Limits: no self-service reset, no MFA, no key-rotation tooling yet; the signing key is a file the operator protects.
A human security review of this design is pending.

## Verification and limits

Run `dotnet run --project backend/Reporting.AuthTests` for signed HTTP integration
tests. Each run generates ephemeral RSA keys in memory. Tests cover valid A/B
tokens, anonymous/malformed/unsigned/expired/altered/wrong issuer/audience/key,
missing claims, missing membership/app enrollment, cross-tenant IDs on all resource
routes, context overrides, grant and membership revocation, app isolation, generic
errors and absence of full tokens/private keys in captured Information-level logs.
No private test keys are written or printed.

Framework `Microsoft.AspNetCore.Hosting.Diagnostics` URL request logs are filtered
below Warning because they include the query string before middleware can reject
it. Regression tests send rejected query-string access tokens and secret probes
and inspect captured logs. Reverse proxies and operators must also redact URL
query strings; the API cannot control external proxy logging. Parallel A/B requests
verify the scoped context does not carry one tenant's identity into another call.

The original auth suite uses Development + Store:Demo + Authentication:Jwt.
TASK-004 additionally tests Jwt + SqlServer with SQL-backed membership/grants,
published catalog, safe source routing and no configuration-membership fallback.
SQL mode requires server-only Metadata__ConnectionString and validates the exact
installed migration ledger/schema on startup. Production refuses Demo and any
Metadata__AllowInsecureDevelopment exception. SQL transport certificate validation
is mandatory by default. See METADATA.md for least-privilege access and setup.
SQL query execution and artifact persistence use their implemented server-side
services; the connection resolver does not execute browser SQL. Artifact access
grants are checked at runtime, but grant-management endpoints remain outside
TASK-008.
HTTPS discovery/key rotation against a live external IdP and a production
customer database integration have not been tested here.
Development fixture pins retain only the current published response. SQL mode
stores immutable publication history and dataset pins. Retention/purge policy
and production SQL E2E remain open. Both tenant fixtures use deterministic synthetic rows:
tenant A totals 500; tenant B has distinct Private/Restricted data totaling 2000.
Parallel signed tests assert both values to detect wrong-tenant row execution.
