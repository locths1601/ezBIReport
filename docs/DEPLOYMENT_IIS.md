# Deploying DRP on IIS

Runbook for installing and upgrading DRP on Windows Server with IIS. It produces **one IIS site** that runs the API
in-process and serves Reporting Studio from the same origin. Configuration keys: [`.env.example`](../.env.example).
Authentication: [AUTH.md](AUTH.md). Metadata database and rollback: [METADATA.md](METADATA.md).

## 1. Why one site at the root

- **Same origin.** DRP sign-in (ADR-026) keeps the refresh token in an HttpOnly cookie. The cookie is `SameSite=Strict`,
  its path is `/v1/auth`, and Studio sends it only to its own origin. Studio on a different host name or port, or the
  API in an IIS virtual sub-application such as `/drp/api`, signs users out on every reload.
- **HTTPS by default.** Outside Development the cookie is `Secure`. Over plain HTTP, sign-in appears to work but the
  session does not survive a reload. To serve the site over HTTP too, for example on an internal test server, set
  `Identity:AllowHttp=true` (section 4.3, [ADR-030](adr/ADR-030-iis-sql-tls-and-http.md)).

The package therefore puts the Studio build in the API's `wwwroot`. The API serves it for `GET`/`HEAD` on any path
that is not `/v1`, `/docs`, `/health` or `/.well-known` (`backend/Reporting.Api/StudioHosting.cs`). No CORS setting is
needed for Studio. `CorsSettings:AllowedOrigins` is only for other host applications that call the API from the browser
(section 4.3).

## 2. Build the package

On a build machine with the .NET 10 SDK and Node 22.12 or later, run this from the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Publish-Iis.ps1
```

The output goes to `artifacts/iis/drp-iis-<version>-<commit>/`, plus a `.zip` of the same folder:

| Path | Contents |
| --- | --- |
| `site/` | IIS site root: `Reporting.Api.dll`, `web.config` (ASP.NET Core Module V2, in-process), `wwwroot/` (Studio), `contracts/` (for `/docs`), `logs/` |
| `migrations/` | `Reporting.Migrations` CLI: `apply`, `create-admin`, `reset-password`, `platform-admin`, `create-signing-key` |
| `appsettings.Production.example.json` | Settings template |
| `connections.example.json` | Template for the tenant database connections file |
| `BUILD-INFO.txt` | Version, commit, build time |

What the package never contains:

- `connections.json`, keys, tokens or `appsettings.Production.json`. The script fails if any of them is in the output.
- Any `appsettings.*.json` other than `appsettings.json`.

A folder name ending in `-dirty` means the working tree had uncommitted changes. Do not ship that package.

## 3. Server prerequisites

- Windows Server 2016 or later with IIS 10. `web.config` uses `removeServerHeader`, which needs IIS 10.
- The **ASP.NET Core 10 Hosting Bundle**. Install it after IIS, then run `net stop was /y` and `net start w3svc`.
- A TLS certificate for the site's host name, for example `drp.example.com`.
- SQL Server reachable from the web server, with a TLS certificate the web server trusts (3.1):
  - Connection strings use `Encrypt=True`.
  - Outside Development the API rejects `TrustServerCertificate=True` and unencrypted connections.
- The `DRP_Metadata` database and logins `drp_runtime` and, for authoring and Excel import, `drp_dataset_author`. Grants are listed in [METADATA.md](METADATA.md).

### 3.1 SQL Server certificate (once per SQL Server)

A connection string that works on a developer machine with `TrustServerCertificate=True` stops the site on IIS with
"Metadata SQL configuration is invalid." Do not remove the check. Make the web server trust the SQL Server's
certificate instead ([ADR-030](adr/ADR-030-iis-sql-tls-and-http.md)).

1. **On the SQL Server machine,** check the certificate in *SQL Server Configuration Manager → SQL Server Network
   Configuration → Protocols for MSSQLSERVER → Properties → Certificate*.
   - If no certificate is selected, SQL Server makes a new self-signed one at every service start. Nothing can trust
     that one for long, so create a certificate.
   - If your company CA issues one, use it and skip the export and import below. Otherwise, in an elevated PowerShell:
   ```powershell
   $cert = New-SelfSignedCertificate -DnsName 'sqlhr01', 'sqlhr01.ezhr.local' -CertStoreLocation Cert:\LocalMachine\My `
     -KeyExportPolicy Exportable -KeySpec KeyExchange -NotAfter (Get-Date).AddYears(5)
   Export-Certificate -Cert $cert -FilePath C:\Temp\sql-server.cer
   ```
   Use the server's real names for `-DnsName`. Then:
   - give the SQL Server service account *Read* on the private key (*certlm.msc → Personal → Certificates → the
     certificate → All Tasks → Manage Private Keys*);
   - select the certificate in Configuration Manager;
   - restart SQL Server. All open connections drop.
2. **On the IIS web server,** trust it:
   ```powershell
   Import-Certificate -FilePath C:\Temp\sql-server.cer -CertStoreLocation Cert:\LocalMachine\Root
   ```
3. **In every connection string** (metadata and `connections.json`), remove `TrustServerCertificate=True` and keep `Encrypt=True`:
   - If `Server=` uses a name from the certificate, nothing else is needed.
   - If it uses the IP address, keep it and add the certificate's name:
     ```text
     Server=172.20.126.7,1433;Database=DRP_Metadata;User Id=drp_runtime;Password=...;Encrypt=True;HostNameInCertificate=sqlhr01
     ```
   - Keep `Server=` exactly as it was when the data source was registered. DRP opens a tenant connection only when its
     `Server=` matches the registered server name.

Check: step 4.4 runs `Reporting.Migrations.dll apply` from the web server. It uses the same SQL client as the API, so
if it connects, the certificate is trusted. On an already migrated database it only verifies and prints
"Metadata migration applied or already verified." The usual errors:
- "The certificate chain was issued by an authority that is not trusted" means step 2 is missing;
- "The target principal name is incorrect" means `Server=` or `HostNameInCertificate` does not match a name in the certificate.

The older `System.Data.SqlClient` (for example `New-Object System.Data.SqlClient.SqlConnection` in Windows PowerShell)
does not know `HostNameInCertificate`. Do not use it for this check.

## 4. First installation

The examples use `D:\DRP` and an application pool named `DRP`. Run them in an elevated PowerShell.

### 4.1 Folders and IIS site

```powershell
$pkg = 'C:\Temp\drp-iis-0.1.0-<commit>'          # unzipped package
New-Item -ItemType Directory -Force D:\DRP\site, D:\DRP\migrations, D:\DRP\secrets | Out-Null
robocopy "$pkg\site" D:\DRP\site /MIR /NFL /NDL
robocopy "$pkg\migrations" D:\DRP\migrations /MIR /NFL /NDL
New-Item -ItemType Directory -Force D:\DRP\site\logs | Out-Null   # the zip drops empty folders

$appcmd = "$env:windir\system32\inetsrv\appcmd.exe"
& $appcmd add apppool /name:DRP /managedRuntimeVersion:"" /managedPipelineMode:Integrated
& $appcmd add site /name:DRP /physicalPath:D:\DRP\site /bindings:"https/*:443:drp.example.com"
& $appcmd set app "DRP/" /applicationPool:DRP
```

In IIS Manager, open **Sites → DRP → Bindings → https** and choose the certificate. Keep the secrets folder out of
the site folder, and let only administrators and the pool identity read it:

```powershell
icacls D:\DRP\secrets /inheritance:r /grant:r "Administrators:(OI)(CI)F" "IIS AppPool\DRP:(OI)(CI)R"
icacls D:\DRP\site\logs /grant "IIS AppPool\DRP:(OI)(CI)M"
```

### 4.2 Signing key and connections file

```powershell
dotnet D:\DRP\migrations\Reporting.Migrations.dll create-signing-key D:\DRP\secrets\drp-signing-key.pem
Copy-Item "$pkg\connections.example.json" D:\DRP\secrets\connections.json
notepad D:\DRP\secrets\connections.json
```

- `create-signing-key` refuses to overwrite an existing key. A new key invalidates every access token already issued.
- Add one entry per tenant database to `connections.json`. The format is in [DEVELOPMENT_SETUP.md](DEVELOPMENT_SETUP.md) step 3. The API re-reads the file when it changes.
- With `Integrated Security=True`, SQL Server sees the pool identity. On a domain that is the computer account `DOMAIN\WEBSERVER$`.

### 4.3 Settings

Copy `appsettings.Production.example.json` to `D:\DRP\site\appsettings.Production.json` and fill it in:

- `Authentication:Issuer` and `Identity:Issuer`: the site's own HTTPS URL, the same value in both. `Authentication:Audience` is any stable URI.
- `Identity:SigningKeyPath`, `ConnectionsFile:Path`: the files from 4.2.
- `Metadata:ConnectionString`: `drp_runtime` on `DRP_Metadata`.

Put the password in an application pool environment variable instead of the file if you can. A variable wins over the file:

```powershell
& $appcmd set config -section:system.applicationHost/applicationPools `
  /+"[name='DRP'].environmentVariables.[name='Metadata__ConnectionString',value='Server=...;Database=DRP_Metadata;User Id=drp_runtime;Password=...;Encrypt=True;']" /commit:apphost
```

Plain HTTP (ADR-030, optional, off by default): to serve the same site on `http://` as well as `https://`, add an HTTP
binding and turn on `Identity:AllowHttp`. Keep `Authentication:Issuer` and `Identity:Issuer` as `https://…`: they are
identifiers, and nothing fetches them.

```powershell
& $appcmd set site /site.name:DRP /+"bindings.[protocol='http',bindingInformation='*:80:drp.example.com']"
```

```json
"Identity": { "AllowHttp": true }
```

Over HTTP, passwords, tokens and report data travel unencrypted, and the API logs a warning at every start. Use it only
on a trusted internal network. A user who signed in over `https://` signs in again on `http://`.

Unverified SQL Server certificate (ADR-030 addendum 2026-11-29, temporary, off by default): when the SQL Server has no certificate the web server can verify, `Metadata:AllowUnverifiedSqlCertificate=true` lets Production connect with `Encrypt=True;TrustServerCertificate=True;`, for the metadata database and for every source in `connections.json`. Encryption stays mandatory; only the certificate check is skipped, and the API logs a warning on every start. Turn it off once the instance has a trusted certificate.

Public links (ADR-029, optional, off by default): `PublicLinks:Enabled=true` lets workspace administrators publish reports to the web (`/p/...`, no sign-in); `PublicLinks:Tenants` limits it to listed tenants. Migration 013 must be applied first.

Embed links (ADR-028, optional): list the websites that may show DRP reports in an iframe under `Embed:AllowedFrameAncestors` (absolute `http://` or `https://` origins, no path). Leave it empty to keep embedding off; `/embed/*` then answers 404.

Host applications that call the API from the browser (React SDK without a reverse proxy): list their origins under
`CorsSettings:AllowedOrigins`, with the same rule as embed origins (absolute `http://` or `https://`, no path). `http://`
partner sites are allowed (ADR-030 addendum); the API then logs a warning at every start, because tokens and report data
on those pages travel unencrypted. Prefer HTTPS partner sites.

`ASPNETCORE_ENVIRONMENT` must stay unset or `Production`. The API always uses SQL Server metadata and JWT authentication; it has no other mode and no `Mode` settings.

### 4.4 Database and first administrator

Use an administrative login only for this step, then clear the variable:

```powershell
$env:DRP_METADATA_CONNECTION_STRING = 'Server=...;Database=DRP_Metadata;User Id=<admin>;Password=...;Encrypt=True;'
dotnet D:\DRP\migrations\Reporting.Migrations.dll apply
$env:DRP_IDENTITY_ISSUER = 'https://drp.example.com/'
dotnet D:\DRP\migrations\Reporting.Migrations.dll create-admin <tenantId> <appId> <loginName> "<Display name>"
Remove-Item Env:DRP_METADATA_CONNECTION_STRING, Env:DRP_IDENTITY_ISSUER
```

`create-admin` prints the temporary password once. `reset-password <loginName>` (ADR-032) resets any account, including one that several workspaces share, which workspace administrators cannot reset. It also prints the temporary password once. The administrator changes it at first sign-in.

Platform administration (ADR-032): `platform-admin grant <loginName>` lets an existing account create and manage workspaces in Studio's **Platform** area (no data access); `platform-admin revoke <loginName>` removes it. With a platform administrator, new customers no longer need SQL: create the workspace and its first administrator in Studio. `Workspaces:DefaultAppId` (optional) pre-selects the application for new workspaces. Tenant enrollment and
data sources: [DEVELOPMENT_SETUP.md](DEVELOPMENT_SETUP.md) step 3 and [METADATA.md](METADATA.md).

### 4.5 Start and check

```powershell
& $appcmd start apppool DRP
Invoke-RestMethod https://drp.example.com/health      # status = ok, mode = sql-metadata
```

Then check in a browser:

1. `https://drp.example.com/` shows the Studio sign-in.
2. After signing in, a reload keeps you signed in.
3. `https://drp.example.com/docs` shows the API reference. Turn it off with `ApiDocs:Enabled=false`.

## 5. Upgrade

1. Build a new package. Read `BUILD-INFO.txt` for its migration range.
2. Take the site offline and copy the new files, keeping the server's own settings and logs:
   ```powershell
   Set-Content D:\DRP\site\app_offline.htm 'DRP is being updated.'
   robocopy "$pkg\site" D:\DRP\site /MIR /XF appsettings.Production.json app_offline.htm /XD logs /NFL /NDL
   robocopy "$pkg\migrations" D:\DRP\migrations /MIR /NFL /NDL
   ```
3. If the release adds migrations, run `apply` as in 4.4. The API refuses to start unless `DRP_Metadata` is exactly at the version the code expects.
4. Remove `D:\DRP\site\app_offline.htm` and run the checks in 4.5.

Rollback: keep the previous package and copy it back the same way. If a new migration was applied, roll it back first
with its `.down.sql` script, following [METADATA.md](METADATA.md).

## 6. Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| HTTP 500.19 | Hosting Bundle not installed, or IIS older than 10 (`removeServerHeader`). |
| HTTP 500.30 / 500.31 | The API stopped at startup. Read the Windows **Application** event log (source *IIS AspNetCore Module V2*), or set `stdoutLogEnabled="true"` in `web.config` for one start and read `logs\stdout*`. Turn it off again: logs grow without limit. |
| "Server metadata connection must be configured." | `Metadata:ConnectionString` is missing from `appsettings.Production.json` and the pool environment. |
| "JWT HTTPS issuer and audience must be configured." | `Authentication` section missing or issuer not HTTPS. |
| "Identity:SigningKeyPath must point to an RSA private key file." | Wrong path, or the pool identity cannot read `D:\DRP\secrets`. |
| "Insecure SQL transport is Development-only." | `Metadata:AllowInsecureDevelopment=true` in production. Install a trusted SQL Server certificate instead. |
| "Metadata SQL configuration is invalid." | The connection string has `TrustServerCertificate=True`, no `Encrypt=True`, or no `Database`. Follow 3.1. |
| "Reporting metadata is unavailable." at start | SQL Server unreachable (firewall, port 1433), wrong login, or the certificate is not trusted. Run the `apply` check in 3.1 from the web server to see the SQL error. |
| Signed out after every reload on `http://` | `Identity:AllowHttp` is not `true` (4.3). |
| API stops with a schema version message | Migrations not applied, or the package is older than the database. |
| Signed out after every reload | Site not on HTTPS, or Studio not on the same host name and port as the API (section 1). |
| "Embed:AllowedFrameAncestors must list distinct absolute http:// or https:// origins…" | An embed origin has a path, query, wildcard or another scheme, or is listed twice. |
| "CORS settings are invalid: …" | A CORS origin has a path, query, wildcard or a scheme other than `http`/`https`, or a method or header outside the allowed list. |
| Browser console: "blocked by CORS policy" on a partner site | The partner page's origin (scheme, host and port) is not in `CorsSettings:AllowedOrigins`. |
| Embedded report shows "refused to connect" in the host page | The host page's origin is not in `Embed:AllowedFrameAncestors`. |
| 413 on Excel upload | `ExcelImport:MaxFileBytes` is lower than the file. IIS itself allows up to 50 MiB (`web.config`). |

## 7. Not covered yet

- `apps/host-demo` is a development shell and is not packaged.
- Several web servers behind a load balancer:
  - Sign-in rate limits are kept in memory per server.
  - Refresh tokens are stored in SQL and work across servers.
- Export runs inside the API process until the isolated export worker lands (TASK-010).
- Windows authentication, a full Content Security Policy (Studio sends only `frame-ancestors 'self'`), and release
  sign-off are part of TASK-015.
