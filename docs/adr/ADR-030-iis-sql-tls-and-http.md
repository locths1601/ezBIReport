# ADR-030 — IIS: SQL Server certificate and plain HTTP

- Status: **Accepted by the owner on 2026-11-26.** Request: "Chỗ connect SQL mode, e chuyển về dạng kết nối qua connection string để chạy qua web api iis được ko". Answers: trust the SQL Server certificate; both HTTP and HTTPS must work.
- Related: [ADR-026](ADR-026-identity-sso-open-api.md) (refresh cookie), [DEPLOYMENT_IIS.md](../DEPLOYMENT_IIS.md).

## Context

- The metadata connection is already a plain connection string, `Metadata:ConnectionString`. On a developer machine it comes from user secrets. On IIS it comes from `appsettings.Production.json` or an application pool variable. No code change is needed to read it.
- The development connection to SQL Server 172.20.126.7 uses `Encrypt=True;TrustServerCertificate=True`. Outside Development the API refuses `TrustServerCertificate=True` and unencrypted connections. This was checked on 2026-11-26: the API started as Production stopped with "Metadata SQL configuration is invalid." So a site on IIS cannot start with that string.
- Outside Development the refresh cookie is always `Secure`. Over plain HTTP the browser drops it, so sign-in appears to work but is lost on reload.

## Decision

1. **SQL Server: trust the certificate; no code change.** Production keeps refusing `TrustServerCertificate=True`. The operator makes the web server trust the SQL Server's certificate:
   - either import it into the web server's *Trusted Root Certification Authorities*;
   - or give SQL Server a certificate from a CA the web server already trusts.

   `Server=` names the host in the certificate. When only an IP address is reachable, `HostNameInCertificate=<name in the certificate>` sets the name to check. Keep `Server=` exactly as the data source was registered: a tenant connection opens only when `Server=` matches the registered server name. Steps are in DEPLOYMENT_IIS.md §3.1.
2. **Plain HTTP is an explicit opt-in.** New setting `Identity:AllowHttp` (default `false`).
   - When it is `true`, the refresh cookie is `Secure` on HTTPS requests and not `Secure` on HTTP requests, so the same site works on both bindings.
   - The API logs a warning at every start while it is on.
   - Everything else stays as it was: the issuer is still an HTTPS identifier (nothing fetches it), the cookie is still HttpOnly, SameSite=Strict, path `/v1/auth`, and CORS origins for other host applications must still be HTTPS. *(Changed on 2026-11-27, see the addendum: CORS origins may now be HTTP too.)*

## Consequences

- **Accepted risk (owner):** over HTTP, passwords, access tokens, the refresh cookie and report data travel unencrypted. Anyone on the network path can read them or take over a session. Use HTTP only on a trusted internal network. Turning `Identity:AllowHttp` back off restores HTTPS-only sign-in at the next start.
- A cookie set over HTTPS is not sent over HTTP. A user who switches from `https://` to `http://` on the same host signs in again.
- Tests: a smoke check for the cookie rule (`RefreshCookiePolicy.Secure`) covers HTTPS, Development and the opt-in. A browser check of HTTP sign-in on a real IIS host is not done yet.

## Addendum 2026-11-27: HTTP partner origins

- **Request (owner):** "Cho phép tích hợp với cả những đối tác sử dụng http, không https". Partner applications served over `http://` must be able to integrate.
- **Before:** embed frame origins (`Embed:AllowedFrameAncestors`, ADR-028) already accepted `http://`. CORS origins (`CorsSettings:AllowedOrigins`, used when the React SDK calls `/v1` from the browser) had to be `https://` outside Development, so an HTTP partner could only use the iframe or a reverse proxy.
- **Decision:** CORS origins follow the embed rule in every environment: absolute `http://` or `https://` origins with no path, query, user info or wildcard (`CorsConfiguration.Read`, which reuses `EmbedEndpoints.IsOrigin`). Listing an `http://` origin is the operator's explicit choice; there is no separate switch.
  - Outside Development the API logs a warning at every start with the number of `http://` CORS origins.
  - Development no longer accepts schemes other than HTTP and HTTPS (it accepted any absolute URI before).
  - Methods and headers are unchanged (GET/POST/PUT; Authorization, Content-Type). Nothing else changes: tokens, scopes, grants and the tenant come from the server as before.
- **Accepted risk (owner):** an `http://` partner page reaches the browser unencrypted, together with the embed token or access token it carries. Anyone on that network path can read the token and reuse it until it expires, or change the page (inject a script) to read what the SDK shows; calls from the browser to an `https://` DRP stay encrypted, but that does not protect a page that was altered on the way. A stolen token works until it expires (120 minutes by default for embed tokens, 15 minutes for access tokens), export right included. Mitigations the partner controls: short `lifetimeMinutes`, `allowExport: false`, locked filters per viewer, and HTTPS as soon as possible. Client secrets stay on the partner's server and never reach the page. DRP itself is still meant to run on HTTPS; its HTTP binding remains the separate `Identity:AllowHttp` opt-in above.
- **Tests:** smoke checks in `backend/Reporting.SmokeTests/CorsChecks.cs` (HTTP and HTTPS accepted and counted; path, query, wildcard, user info, other scheme and bare host refused; methods and headers still limited). A browser check of a real HTTP partner page against a deployed API is not done yet.

## Addendum 2026-11-29: unverified SQL Server certificate, opt-in and temporary

- **Request (owner):** run the API as **Production** on the ONEHR server while SQL Server 172.20.126.7 (WIN-PG82M9UG27E) still has only its self-generated certificate, which no client can verify durably. "Tạm thời giảm mức độ bảo mật: cho phép việc sql không có chứng chỉ cho instance." Until now the only way was to run the whole site as Development.
- **Decision:** a separate switch, `Metadata:AllowUnverifiedSqlCertificate` (default `false`).
  - When `true`, every DRP SQL connection — the metadata database and every source in `connections.json` — may use `TrustServerCertificate=True`.
  - **Encryption stays mandatory.** `Encrypt=False` / `Optional` is refused whatever the switch says, so this never turns into plaintext SQL.
  - It changes nothing else: Development behaves as before, and a properly verified connection keeps working with the switch on.
  - Outside Development the API logs a warning on every start while the switch is on.
- **Why a separate switch rather than running as Development:** Development also relaxes the sign-in cookie and silences the HTTP warnings. This switch relaxes only the one thing the owner asked for, and its name says what it does.
- **Accepted risk (owner):** the traffic to SQL Server is encrypted, but the API cannot tell the real server from a machine on the network pretending to be it. Such a machine could read or change what the API reads, including HR data and DRP accounts.
- **Exit:** install a certificate from the internal CA on the SQL Server instance (a SQL Server restart), trust it on the web server, connect by the certificate's host name, and set the switch back to `false`.
- **Tests:** `backend/Reporting.SmokeTests/SqlTransportChecks.cs` (default refuses an unverified certificate and plaintext; switch on accepts an encrypted unverified connection and still refuses plaintext; a verified connection works either way; Development unchanged).
