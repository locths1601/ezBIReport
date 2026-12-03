# DEVELOPMENT SETUP & OPERATING GUIDE

**Target System:** Dynamic Reporting Platform (DRP)  
**Supported OS:** Windows 10/11, Linux (Ubuntu 22.04+), macOS (Apple Silicon & Intel)  
**Document Version:** 1.0  

---

## 1. Prerequisites & Tooling

Before setting up the project, ensure the following runtimes and tools are installed:

| Tool | Minimum Version | Verified Path (Local Machine) |
|---|---|---|
| **.NET SDK** | `10.0.100+` | `C:\Program Files\dotnet\dotnet.exe` |
| **Node.js** | `22.12.0+` (or Node 24) | `C:\Program Files\nodejs\node.exe` |
| **npm** | `10.0.0+` (or npm 11) | `C:\Program Files\nodejs\npm.ps1` |
| **Python** | `3.11+` (Python 3.12 verified) | `C:\Program Files\Python312\python.exe` |
| **PowerShell** | `7.0+` (`pwsh`) | Windows built-in or PowerShell Core |
| **Git** | `2.40+` | `C:\Program Files\Git\cmd\git.exe` |

**Required:** a development Microsoft SQL Server 2022 or Azure SQL Edge with SQL Server Authentication enabled. DRP always runs with SQL Server metadata and JWT authentication; there is no in-memory demo mode (ADR-027 in [DECISIONS.md](DECISIONS.md)).

---

## 2. Quick-Start (local SQL Server)

The API needs a migrated `DRP_Metadata`, a metadata connection string and an HTTPS issuer/audience before it starts. Do the one-time setup in [BUILD.md §6](BUILD.md#6-run-and-debug-in-an-ide) (signing key, user secret, migrations and first administrator, `connections.json`) and section 3 below first.

### Step 1: Install Dependencies & Setup Virtual Environment
Run from the repository root:
```powershell
# 1. Install Node.js workspace packages
npm ci

# 2. Setup Python virtual environment for contract validation
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements-dev.txt

# 3. Build backend solution
dotnet build backend/Reporting.Api/Reporting.Api.csproj -m:1 -nr:false
```

### Step 2: Start the Backend API Server
In Terminal 1:
```powershell
dotnet run --project backend/Reporting.Api
```
- Uses the launch profile **Reporting.Api (local SQL)** and binds to `http://127.0.0.1:5050`.
- Verify anonymous health endpoint:
  ```powershell
  Invoke-RestMethod http://127.0.0.1:5050/health
  # Response: {"status":"ok","mode":"sql-metadata"}
  ```

### Step 3: Start the Frontend Reporting Studio
In Terminal 2:
```powershell
npm run dev
```
- Open `http://localhost:5173` in your browser and sign in with a DRP account (or choose **Use an access token instead**).
- Datasets come from your tenant databases once a Data Engineer has registered a source and published a dataset (sample: [database/samples/hr/README.md](../database/samples/hr/README.md)).

### Step 4: Start the Embedded Host Demo
In Terminal 3:
```powershell
npm run dev:host
```
- Open `http://localhost:5174` in your browser and paste a DRP access token. It is kept in memory only; **Disconnect** forgets it.
- Demonstrates embedded `<ReportViewer>`, `<DashboardViewer>`, and deep-link routing (`?artifact=<id>`).

---

## 3. SQL Server Setup (local and production)

DRP always runs against SQL Server. Set it up once per environment:

### Step 1: Prepare the Metadata Database
1. Create a dedicated database in SQL Server named `DRP_Metadata`.
2. Configure environment variable for migration execution (administrative login, used only by the migration CLI):
   ```powershell
   $env:DRP_METADATA_CONNECTION_STRING="Server=localhost;Database=DRP_Metadata;User Id=drp_admin;Password=YourPassword!;Encrypt=True;"
   ```
3. Apply explicit transactional migrations (001–019):
   ```powershell
   dotnet run --project backend/Reporting.Migrations -- apply
   ```
   See [METADATA.md](METADATA.md) for rollback and verification.

### Step 2: Configure the API
Set these as process environment variables or through a secret manager. ASP.NET Core does not read `.env` files by itself; `.env.example` is only a list of keys.
```ini
ASPNETCORE_ENVIRONMENT=Production   # or Development for local testing
# Required: the API refuses to start without the metadata connection string and an HTTPS issuer + audience.
Authentication__Issuer=https://identity.yourcompany.com/
Authentication__Audience=https://reporting.yourcompany.com/api
# Optional: Authentication__PublicKeyPem=-----BEGIN PUBLIC KEY-----...
#   Without it, signing keys are discovered through OIDC metadata from the issuer.
Metadata__ConnectionString=Server=localhost;Database=DRP_Metadata;User Id=drp_runtime;Password=YourRuntimePassword!;Encrypt=True;
DRP_PDF_FONT_FILE=<path to an embeddable .ttf>                   # optional
# ConnectionsFile__Path=<path>   # optional; default: connections.json next to the API
```

### Step 2b: DRP accounts and the first administrator (ADR-026)
Add these settings to sign users in with DRP accounts (keep the key file outside Git):
```ini
Identity__Enabled=true
Identity__Issuer=https://reporting.yourcompany.com/
Identity__SigningKeyPath=<path to an RSA private key PEM>
```
Create the first workspace administrator once. The temporary password is printed once; the administrator changes it at first sign-in:
```powershell
$env:DRP_IDENTITY_ISSUER="https://reporting.yourcompany.com/"
dotnet run --project backend/Reporting.Migrations -- create-admin <tenantId> <appId> <loginName> "<Display name>"
```
Optional: `Identity__ClientRequestsPerMinute=120` (per API client) and `ApiDocs__Enabled=false` to hide the API reference at `/docs`.
Studio served from the same origin as the API (or through the Vite `/v1` proxy) then shows the sign-in page. The administrator adds other users under **Users and access**.

### Step 3: Add tenant database connections in `connections.json`
Copy [`backend/Reporting.Api/connections.example.json`](../backend/Reporting.Api/connections.example.json) to `connections.json` next to the API (for `dotnet run`, that is `backend/Reporting.Api/`) and add one entry per tenant database ([ADR-022](adr/ADR-022-connections-file.md)):
```json
{
  "connections": [
    {
      "name": "TENANT_A",
      "tenantId": "tenant-a",
      "connectionString": "Server=sql01;Database=TenantA;Integrated Security=True;Encrypt=True;",
      "importConnectionString": "Server=sql01;Database=TenantA;User Id=drp_import;Password=...;Encrypt=True;"
    }
  ]
}
```
- `name` (A-Z, 0-9, `_`) becomes the reference `env:DRP_SOURCE_TENANT_A`, plus `env:DRP_IMPORT_TENANT_A` when `importConnectionString` is set (Excel import only). It is assigned to `tenantId`, so it shows up under **Data sources → Register connection** for that tenant.
- **No restart:** the API re-reads the file when it changes. An invalid edit is ignored, a warning is written to the API console, and the previous connections stay active. An invalid file at startup stops the API.
- **Protect the file:** it is git-ignored and never copied to build or publish output. Only the API service account may read it. Prefer Windows authentication or a managed identity, so the file holds no password.
- Environment variables `DRP_SOURCE_*` / `DRP_IMPORT_*` with `SourceSecrets__Assignments__*` (below) still work. A variable wins over a file entry with the same name.

- `TrustServerCertificate=True` and unencrypted connections are rejected. For local testing only, set `ASPNETCORE_ENVIRONMENT=Development` and `Metadata__AllowInsecureDevelopment=true`.
- **Alternative to the file — environment variables:** set `DRP_SOURCE_<NAME>` / `DRP_IMPORT_<NAME>` and **assign each secret to one tenant** so it appears on the Data sources screen ([ADR-021](adr/ADR-021-data-source-catalog-ui.md)). A reference can belong to one tenant only:
  ```
  SourceSecrets__Assignments__0__TenantId=tenant-a
  SourceSecrets__Assignments__0__Reference=env:DRP_SOURCE_TENANT_A
  SourceSecrets__Assignments__1__TenantId=tenant-a
  SourceSecrets__Assignments__1__Reference=env:DRP_IMPORT_TENANT_A
  ```
  A Data Engineer with `CanManageSources = 1` in `drp.DatasetAuthorPermissions` (migration 008) then registers the alias, tests it and approves views in the UI.
- `DRP_SOURCE_*` / `DRP_IMPORT_*` names are referenced from `drp.TenantDataSources` as `env:DRP_SOURCE_...`. Tenant databases need the approved views and, for Excel import, a `reporting_import` schema and the reader role (`ExcelImport__ReaderRole`, default `drp_query_reader`).
- **Procedure result cache (ADR-037, optional):** for faster design on stored-procedure datasets, the tenant DBA runs `database/tenant/reporting_cache.sql` (set `@Writer` to the Excel import writer's database user) and the source needs an Excel import writer (`env:DRP_IMPORT_*`). `ProcedureCache:Enabled` (default `true`) switches the API side off. Without the script a source simply keeps running procedures live.
- **Metadata roles:** a user that runs Data Engineer authoring or Excel import needs both `drp_runtime` and `drp_dataset_author`. Migration 007 grants the INSERTs Excel import needs. See [METADATA.md](METADATA.md) "Runtime permissions".

---

## 4. Verification & Testing

DRP includes an automated gate script for contract parity, security invariants and unit tests:

```powershell
# Run the verification gate (stops at the first failed check)
pwsh -NoProfile -File scripts/Verify.ps1   # or: npm run verify / node scripts/verify.cjs
```

What `scripts/Verify.ps1` executes, in order:
1. **Inventory check:** `scripts/Test-StarterAvailability.ps1`.
2. **Python Contract Tests:** JSON Schema and OpenAPI checks (`npm run test:contracts`).
3. **.NET build** of `DynamicReporting.slnx` into `.local/verify-build/`.
4. **C# Contract Parity:** DTO serialization round-trip and strict-rejection checks.
5. **Backend Smoke Suite:** in-process checks for validation, rendering/export (PDF/XLSX golden output), Excel reader defences, the connections file, identity, source objects and IIS static hosting.
6. **SQL integration suite**, only when `DRP_SQL_TEST_ADMIN_CONNECTION` points at a disposable SQL Server; otherwise it prints `NOT RUN`. It is the only suite that covers HTTP, signed JWTs, tenant boundaries and cross-tenant attack rejection.
7. **TypeScript typecheck** across all five workspaces (`npm run typecheck`).
8. **Production build** of packages and both apps (`npm run build`).
9. **Frontend unit tests** with Vitest (`npm test`).

There is no browser E2E suite: the Playwright tests and the separate signed-JWT auth suite ran on Demo mode and were removed with it on 2026-11-25.

Test counts change as tests are added; see [TEST_REPORT.md](TEST_REPORT.md) for the last recorded run. `npm run verify` now fails when PowerShell cannot start or is killed (fixed 2026-11-15).

---

## 5. Troubleshooting & Developer Notes

### Windows File Lock (`MSB3027` / `MSB3026`)
- **Symptom:** `Could not copy ... The file is locked by: Reporting.Api (PID)`.
- **Cause:** A running instance of `dotnet run --project backend/Reporting.Api` holds a read lock on the compiled DLLs.
- **Solution:** Stop the running API process or terminate via PowerShell:
  ```powershell
  Stop-Process -Name "Reporting.Api" -Force
  ```
  The verification script builds into `.local/verify-build/` to prevent developer lockouts.

### Port Conflicts (`5050`, `5173`, `5174`)
- Check which process occupies the port:
  ```powershell
  Get-NetTCPConnection -LocalPort 5050 -ErrorAction SilentlyContinue | Select-Object OwningProcess
  ```
