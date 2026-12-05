# Building DRP

How to build DRP from source on a developer or build machine. Three levels:

1. **Build** the code.
2. **Verify** it with the full test gate.
3. **Package** it for IIS.

Installing the package on a server is a separate step: see [DEPLOYMENT_IIS.md](DEPLOYMENT_IIS.md).

All commands run from the repository root in PowerShell. Windows PowerShell 5.1 (`powershell`) and PowerShell 7 (`pwsh`) both work.

## TL;DR

```powershell
npm ci                                                                        # once, and after package-lock.json changes
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Verify.ps1          # build + all tests
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Publish-Iis.ps1     # IIS package
```

The IIS package lands in `artifacts/iis/drp-iis-<version>-<commit>.zip`.

## 1. Prerequisites

| Tool | Version | Check with | Needed for |
| --- | --- | --- | --- |
| .NET SDK | 10.0.100 or later (`global.json`) | `dotnet --list-sdks` | API, migrations, backend tests |
| Node.js | 22.12 or later (24 recommended) | `node --version` | Studio, SDK packages |
| npm | 10 or later | `npm --version` | Frontend workspaces |
| Python | 3.12 | `python --version` | Contract tests in the gate |
| Git | any recent | `git --version` | Version stamp in the package name |

The build machine needs no SQL Server and no IIS. Only the server that runs DRP needs the ASP.NET Core 10 Hosting Bundle.

## 2. First-time setup

```powershell
git clone <repository-url> Self-ServiceReporting
cd Self-ServiceReporting
npm ci
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
```

- `npm ci` installs the exact versions in `package-lock.json` for every workspace (`packages/*`, `apps/*`).
- The Python virtual environment is only needed for the contract tests. `scripts/Verify.ps1` uses `.venv` when it exists.

## 3. Build the code

### Backend

```powershell
dotnet build DynamicReporting.slnx -m:1 -nr:false
```

- This builds every .NET project: API, core, infrastructure, rendering, migrations and the test runners.
- `TreatWarningsAsErrors` is on, so a warning fails the build.

### Frontend

```powershell
npm run build
```

- The build runs in dependency order: `@drp/contracts` → `@drp/client` → `@drp/react-sdk` → `@drp/studio` → `@drp/host-demo`.
- Each step type-checks with `tsc`. The Vite apps then write `apps/*/dist`.
- Vite prints `Module level directives cause errors when bundled, "use client" ... was ignored` for React Aria packages, and a chunk-size notice. Both are expected.

For a faster check without bundling:

```powershell
npm run typecheck
```

## 4. Verify (the gate)

Run this before every commit or handoff:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Verify.ps1
```

`npm run verify` is the same gate. It runs these steps in order and stops at the first failure:

1. Python contract tests.
2. .NET build into `.local/verify-build/`. This leaves a running dev API untouched.
3. C# contract parity.
4. Smoke suite (in-process unit checks).
5. SQL suite.
6. `npm run typecheck`.
7. `npm run build`.
8. Vitest.

The SQL suite runs only when `DRP_SQL_TEST_ADMIN_CONNECTION` points at a **disposable** SQL Server. Otherwise the gate prints `NOT RUN`, which is not a pass. It is the only suite that covers HTTP, authentication and tenant isolation, so without it those are unverified. CI starts a disposable SQL Server in Docker for it.

There is no browser E2E suite: the Playwright tests ran on Demo mode and were removed with it ([DECISIONS.md](DECISIONS.md), ADR-027).

Individual suites:

| Command | Suite |
| --- | --- |
| `npm run test:contracts` | Python contract tests |
| `npm run test:backend` | Smoke suite: validation, rendering/export, Excel reader, connections file, identity, source objects, IIS static hosting |
| `npm run test:sql` | Real SQL suite with HTTP, auth and tenant-isolation checks (needs `DRP_SQL_TEST_ADMIN_CONNECTION`) |
| `npm test` | Vitest (frontend unit tests) |

## 5. Build the IIS package

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Publish-Iis.ps1
```

What the script does:

1. Runs `npm ci` if `node_modules` is missing.
2. Builds Studio for the same origin as the API, with `VITE_DRP_API_BASE_URL` empty.
3. Publishes `Reporting.Api` and `Reporting.Migrations` in Release, framework-dependent .NET 10.
4. Copies Studio into `site/wwwroot`, removes `appsettings.*.json` except `appsettings.json`, and adds the settings templates and the runbook.
5. Fails if a key, token, `connections.json` or `appsettings.Production.json` ended up in the output.
6. Writes `BUILD-INFO.txt` and zips the folder.

Output:

```text
artifacts/iis/
  drp-iis-<version>-<commit>/
    site/                                 IIS site root (API + Studio in wwwroot + web.config)
    migrations/                           Reporting.Migrations CLI
    appsettings.Production.example.json
    connections.example.json
    DEPLOYMENT_IIS.md
    BUILD-INFO.txt
  drp-iis-<version>-<commit>.zip          the file to copy to the server
```

Options:

- `-NoZip` skips the zip.
- `-OutputRoot <folder>` writes somewhere other than `artifacts/iis`.

**Release builds come from a clean commit.** If the working tree has uncommitted changes, the name ends in `-dirty`. Commit first, then build again. `artifacts/` is git-ignored, so packages never enter Git.

### Try the package locally

The `iis-package` launcher in `.claude/launch.json` runs the newest package from its own folder in Development on http://127.0.0.1:5080, against SQL Server with the same settings as the local launch profile (section 6). You can also run it by hand: set the same environment variables as `backend/Reporting.Api/Properties/launchSettings.json` (with an absolute `Identity__SigningKeyPath`). In Development the metadata connection string comes from the same .NET user secrets.

```powershell
cd artifacts/iis/<package>/site
dotnet Reporting.Api.dll --urls http://127.0.0.1:5080
```

- You should see the Studio sign-in page at `/`, the API reference at `/docs`, and `{"status":"ok","mode":"sql-metadata"}` at `/health`.
- Do not use port 5060: browsers block it.

## 6. Run and debug in an IDE

DRP runs locally in one way only: SQL Server metadata (`DRP_Metadata`) and JWT authentication, with DRP accounts (login name + password) for sign-in and real tenant databases for data. There is no demo mode, so you need a development SQL Server, a signing key and a metadata connection string.

Ports and what lives on them:

| URL | Contents |
| --- | --- |
| http://127.0.0.1:5050 | API (`/health`, `/docs`) |
| http://localhost:5173 | Studio (DRP sign-in page). Calls to `/v1` are proxied to the API. |
| http://localhost:5174 | Host demo (embedded SDK; asks for a DRP access token) |

**Always start the API first, then Studio.**

### One-time setup

The **Reporting.Api (local SQL)** profile in `backend/Reporting.Api/Properties/launchSettings.json` (Visual Studio, and the default for `dotnet run`) and the **API** configuration in `.vscode/launch.json` (VS Code) use the same settings. They expect:

1. **A signing key** at `.local/sql-dev/jwt-private.pem`. `.local/` is git-ignored. To create one:
   ```powershell
   dotnet run --project backend/Reporting.Migrations -- create-signing-key .local/sql-dev/jwt-private.pem
   ```
2. **The metadata connection string**, kept in .NET user secrets. User secrets live in `%APPDATA%\Microsoft\UserSecrets\drp-reporting-api-dev`, outside the repository, and load only in Development. Use the least-privilege `drp_runtime` login:
   ```powershell
   dotnet user-secrets set "Metadata:ConnectionString" "Server=...;Database=DRP_Metadata;User Id=drp_runtime;Password=...;Encrypt=True;" --project backend/Reporting.Api
   ```
   Check it is set with `dotnet user-secrets list --project backend/Reporting.Api`, and remove it with `... clear`.
3. **A migrated `DRP_Metadata`** and a first administrator (README section 5). Accounts must be created with the issuer `https://drp-local.test/`, the one the profile uses:
   ```powershell
   $env:DRP_IDENTITY_ISSUER = 'https://drp-local.test/'
   dotnet run --project backend/Reporting.Migrations -- create-admin <tenantId> <appId> <loginName> "<Display name>"
   ```
4. **Tenant database connections** in `backend/Reporting.Api/connections.json`, copied from `connections.example.json`. The file is git-ignored.

### Visual Studio 2022 / 2026

1. Open `DynamicReporting.slnx`.
2. In Solution Explorer, right-click **Reporting.Api → Set as Startup Project**.
3. Check that the launch profile in the toolbar drop-down next to the green ▶ button is **Reporting.Api (local SQL)** (the only profile).
4. Press **F5** to debug, or **Ctrl+F5** to run without the debugger. Breakpoints in any backend project work.
5. Start Studio from **View → Terminal**:
   ```powershell
   npm run dev
   ```
6. Open http://localhost:5173 and sign in. Use the browser's DevTools (F12) to debug the frontend.

Visual Studio does not run the npm workspaces itself, so Studio always runs in the terminal.

### VS Code / Cursor

1. Open the repository folder.
2. Install the recommended extensions when prompted, or install **C#** and **C# Dev Kit** from `.vscode/extensions.json`.
   - The Microsoft .NET debugger only works in VS Code. Cursor ships its own C# extension. If F5 on the API does not attach there, use **Terminal → Run Task → build: API** and run the API from the terminal instead.
3. Open **Run and Debug** (Ctrl+Shift+D), pick a configuration and press **F5**:

| Configuration | Starts |
| --- | --- |
| **API + Studio** | API (debugger attached) + Studio + Edge with the JavaScript debugger |
| API | Only the API |
| Studio: Edge | Only Studio (the API must already run) |
| Host demo: Edge | Host demo on port 5174 |

- Breakpoints work in C# files and in `.ts`/`.tsx` files under `apps/` and `packages/`.
- Stopping the compound stops the API. The Studio dev server keeps running in its terminal tab; close it there, or reuse it next time.

More tasks in **Terminal → Run Task**:

- `build: API`
- `dev: Studio`
- `dev: host demo`
- `verify: gate`
- `publish: IIS package`

### From a plain terminal

```powershell
dotnet run --project backend/Reporting.Api      # uses the "Reporting.Api (local SQL)" profile
npm run dev
```

Run each command in its own terminal. `npm run dev` at the repository root is a shortcut for `npm run dev:studio`; `npm run dev:host` starts the host demo.

## 7. Troubleshooting

| Problem | Fix |
| --- | --- |
| `running scripts is disabled on this system` | Use `-ExecutionPolicy Bypass` as shown, or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once. |
| `MSB3027` / `MSB3021`: file is locked | A running API (`dotnet run`, a launcher) holds the DLLs. Stop it, or use `scripts/Verify.ps1`, which builds into `.local/verify-build/`. |
| `Cannot find module` or `tsc` errors right after a pull | Run `npm ci` again. |
| `The current .NET SDK does not support targeting .NET 10.0` | Install the .NET 10 SDK. `dotnet --list-sdks` must list a 10.0.x version. |
| `python` not found in the gate | Install Python 3.12, or create `.venv` as in section 2. |
| Package name ends in `-dirty` | Uncommitted changes. Commit, then build again. |
| Port 5050 or 5173 already in use | Another API or Studio is still running (another IDE, a terminal, `.claude/launch.json`). Stop it first. |
| API: "Server metadata connection must be configured." | The user secret is missing. See the one-time setup in section 6. The API never starts without it. |
| API: "Identity:SigningKeyPath must point to an RSA private key file." | No key at `.local/sql-dev/jwt-private.pem`. Create one as shown in section 6. |
| API refuses to start, naming `Authentication:Issuer` or `Audience` | Both are required and the issuer must be HTTPS. The launch profile sets them; check that you use it. |
| Sign-in works but the user has no workspace | Memberships are stored per issuer. The account was granted access under a different issuer; run `create-admin` again with `DRP_IDENTITY_ISSUER=https://drp-local.test/`. |
| `Package contains files that must stay on the server` | Someone copied a secret into the source tree, for example `connections.json` next to the API. Remove it from the output source; never ship it. |
