# Dynamic Reporting Platform (DRP)

DRP is a self-service reporting and BI platform that several company products
(ERP, CRM, HRM) share. Data Engineers publish curated datasets from approved SQL
Server views, tables, stored procedures and Excel snapshots. Customers then
build paginated reports and interactive dashboards from those datasets without
writing SQL. The same reports open in the standalone **Studio** and inside host
applications through the **React SDK** or the **Open API**.

```text
Data Engineers curate once  →  customers design many reports  →  applications embed them consistently
```

Each customer (tenant) has its own business database. A central SQL Server
metadata database holds only definitions, grants and lineage. Tenant isolation
is the first priority of the codebase.

> **Status at handoff (2026-11-25):** foundation implementation, **not a
> production release**. All feature tickets below are implemented and **in
> review**. None is Done until the human owner accepts it.

---

## Contents

1. [Handoff checklist](#1-handoff-checklist)
2. [What is built](#2-what-is-built)
3. [Architecture and repository layout](#3-architecture-and-repository-layout)
4. [Quick start (local SQL Server)](#4-quick-start-local-sql-server)
5. [SQL Server setup](#5-sql-server-setup)
6. [Configuration](#6-configuration)
7. [Tests and verification](#7-tests-and-verification)
8. [How we work](#8-how-we-work)
9. [Common tasks](#9-common-tasks)
10. [Documentation map](#10-documentation-map)
11. [Troubleshooting](#11-troubleshooting)

---

## 1. Handoff checklist

Read this before you copy the folder or start coding.

- **Share the code through Git, never as a folder copy.** The repository was
  initialised on 2026-11-25 (branch `main`). It has no remote yet, so no hosted
  CI run has happened. `.gitignore` keeps local secrets out of commits; a plain
  folder copy carries them along.
- **Applied migrations are byte-exact.** `.gitattributes` marks
  `database/migrations/*.sql` and the schema fingerprint scripts `-text`. The
  migration runner checksums every byte, so editors or Git must never change
  their line endings.
- **Local secrets that must never leave this machine.** `.gitignore` covers all
  of them:
  - `backend/Reporting.Api/connections.json`: real tenant connection strings.
  - `.local/sql-dev/`: JWT signing keys, test account passwords, tokens and the
    owner's SQL launcher.
  - `.env` files, if present.
- **The owner's SQL Server holds production data.** It also hosts the
  `DRP_Metadata` dev database used for live demos. Never run the SQL test suite
  or destructive SQL against it; the suite needs a disposable server
  ([section 7](#7-tests-and-verification)). Ask the owner for access and
  credentials; they are not in this repository.
- **Human reviews still pending:**
  - Security review of identity (ADR-026).
  - Licence/IP review: all packages are private and `UNLICENSED`.
  - The new dependency Swashbuckle.AspNetCore.SwaggerUI.
  - PO acceptance of every ticket.
- **Running DRP needs a SQL Server.** Demo mode was removed on 2026-11-25
  (ADR-027 in [DECISIONS.md](docs/DECISIONS.md)). HTTP, auth and
  tenant-isolation tests now live only in the SQL suite, which reports
  `NOT RUN` without a disposable SQL Server.
- **`upstream/superset/`** is a reference clone of Apache Superset used for the
  [gap analysis](docs/GAP_ANALYSIS.md). DRP code does not depend on it.

## 2. What is built

| Area | Ticket / ADR | State |
|---|---|---|
| Signed JWT tenant context, enrollment, negative tests | TASK-003 | Implemented, in review |
| SQL metadata DB, catalog, tenant routing, migrations 001–019 | TASK-004, ADR-014 | Implemented, in review |
| Dataset draft → validate → publish (immutable versions) | TASK-005, ADR-015 | Implemented, in review |
| Bounded, parameterized query execution (Query DSL) | TASK-006 | Implemented, in review |
| Excel `.xlsx` snapshot import with lineage | TASK-007, ADR-016 | Implemented, in review |
| Artifact store: drafts, revisions, publications, dataset pins | TASK-008, ADR-012 | Implemented, in review |
| Report Designer v2: grouping, subtotals, formats, A4 | TASK-009 | Implemented, in review |
| Report PDF/XLSX export (synchronous) | TASK-010 | **Partial**: no isolated worker or private storage |
| Dashboards: 20 visual types (ECharts), cross-filter, drill-down, pages, Top N, time grain | TASK-011/012/018/019/020, ADR-017/018/019 | Implemented, in review |
| Typed React SDK and host demo | TASK-013 | Implemented, in review |
| Data sources screen, `connections.json`, views/tables/procedures | TASK-021/022/023, ADR-021/022/023 | Implemented, in review |
| Procedure parameters chosen by viewers | TASK-024, ADR-024 | Implemented, in review |
| Dashboard export: PDF as on screen, Excel data | TASK-025, ADR-025 | Implemented, in review |
| DRP accounts, sign-in, user admin; OAuth client credentials, `/docs` | TASK-026, ADR-026 | Phases 1–2 implemented; SSO (phase 3) not started |
| Radix UI controls and `--drp-*` theme, compact layout, onboarding tours | ADR-020 | Implemented, in review |

**Next work**, in [backlog](docs/BACKLOG.md) order:

1. **TASK-014**: tenant isolation E2E, revoke and permission journeys, export
   tests against SQL Server (the earlier browser E2E suite ran on Demo mode and
   was removed, so it starts from scratch).
2. **TASK-010**: finish with an isolated export worker and short-lived private
   storage.
3. **TASK-026 follow-ups**: SQL suite checks for migrations 011/012; "Try it
   out" in `/docs`.
4. **TASK-015**: release, covering deployment, rollback, observability and UAT.

Known code issues that are still open are listed in
[DOCS-SYNC-2026-11-15](docs/DOCS-SYNC-2026-11-15.md) (items 5, 6, 7, 9, 10 and
11). The full history per feature is in
[DEVELOPMENT_PROGRESS](docs/DEVELOPMENT_PROGRESS.md).

## 3. Architecture and repository layout

The backend is an ASP.NET Core modular monolith (.NET 10) with ports and
adapters. The frontend is React 19 + TypeScript in npm workspaces. Full design:
[ARCHITECTURE.md](docs/ARCHITECTURE.md).

```text
Studio (apps/studio) ─┐
Host app (React SDK) ─┼─► Reporting.Api ─► Core (validation, policy, ports)
Other systems (OAuth) ┘        │                 │
                               │        Infrastructure ─► DRP_Metadata (SQL Server)
                               │                 └──────► tenant DB A / B (read-only, by server-side alias)
                               └─► Rendering (PDF/XLSX)
```

| Path | Role |
|---|---|
| `backend/Reporting.Api` | HTTP composition, authentication, endpoints, `/docs` |
| `backend/Reporting.Contracts` | Wire DTOs: `Models.cs`, `AdminModels.cs`, `IdentityModels.cs` |
| `backend/Reporting.Core` | Validation, access policy and ports. It never references Infrastructure. |
| `backend/Reporting.Infrastructure` | SQL repositories, tenant router, Excel reader, identity |
| `backend/Reporting.Rendering` | Report and dashboard PDF/XLSX writers |
| `backend/Reporting.Migrations` | Migration CLI (`apply`, `create-admin`) |
| `backend/Reporting.SmokeTests`, `.SqlTests` | Executable test suites: in-process smoke checks; real SQL with HTTP, auth and tenant isolation |
| `database/migrations` | Metadata migrations `NNN_*.sql` with `.down.sql` rollbacks |
| `contracts` | JSON Schemas `*.v1.schema.json` and `openapi.v1.yaml`, the wire source of truth |
| `packages/contracts`, `packages/client`, `packages/react-sdk` | TS types, HTTP client (`ReportingClient`, `DrpSession`), UI components |
| `apps/studio`, `apps/host-demo` | Standalone Studio and embedded reference host |
| `examples`, `tests/contracts`, `tests/fixtures` | Contract examples and attack payloads, contract tests, expected sample totals |
| `database/samples/hr` | Synthetic HR tenant script and the HR sample dashboard definition |
| `docs`, `rules` | Product, architecture, tickets, ADRs; engineering guardrails |

## 4. Quick start (local SQL Server)

DRP has one runtime mode: metadata in SQL Server (`DRP_Metadata`) and JWT
authentication. There is no in-memory or demo mode, so a local run needs a SQL
Server you may use for a development `DRP_Metadata` (never a production
database). The API refuses to start without `Metadata:ConnectionString` and an
HTTPS `Authentication:Issuer` and `Authentication:Audience`.

**Prerequisites:**

- .NET SDK 10.0.100+ (`global.json`)
- Node.js 22.12+ (24 recommended) and npm 10+
- Python 3.12
- PowerShell 7 (`pwsh`) or Windows PowerShell 5.1
- A development SQL Server (SQL Server 2022 or Azure SQL Edge)

Install, from the repository root:

```powershell
npm ci
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
dotnet build backend/Reporting.Api/Reporting.Api.csproj -m:1 -nr:false
```

Then do the one-time setup: a signing key, the metadata connection string in
.NET user secrets, a migrated `DRP_Metadata` with a first administrator, and
`connections.json` ([section 5](#5-sql-server-setup) and
[BUILD.md §6](docs/BUILD.md#6-run-and-debug-in-an-ide)).

Run, with each command in its own terminal:

```powershell
dotnet run --project backend/Reporting.Api     # default profile "Reporting.Api (local SQL)"
```

```powershell
npm run dev
```

```powershell
npm run dev:host
```

| URL | What |
|---|---|
| http://localhost:5173 | Studio. It shows the DRP sign-in page (or "Use an access token instead") and onboarding tours on first visit. |
| http://localhost:5174 | Host demo, the embedded SDK. It asks for a DRP access token, keeps it in memory only and offers Disconnect. Deep link with `?artifact=<id>`. |
| http://127.0.0.1:5050/health | Anonymous health check, `{"status":"ok","mode":"sql-metadata"}`. Every `/v1` route needs a token. |
| http://127.0.0.1:5050/docs | Interactive API reference (Swagger UI) |

Both shells proxy `/v1` to `127.0.0.1:5050`, and all servers bind to loopback
only. To run and debug from Visual Studio or VS Code (F5), see
[BUILD.md §6](docs/BUILD.md#6-run-and-debug-in-an-ide). Claude Code users can start the same servers with the `api-sql`,
`studio` and `host-demo` entries in `.claude/launch.json`.

**Smoke journey** (with the HR sample from
[database/samples/hr](database/samples/hr/README.md) in a disposable tenant
database):

1. Sign in to Studio as the administrator.
2. Under **Data sources**, register the connection, approve the view and
   publish the dataset `hr.employees`.
3. Build a report on it, refresh the preview, save the draft, publish it and
   open *View published*.
4. Open the host demo with an access token for the same workspace. The same
   report is in its library.

## 5. SQL Server setup

Real persistence, JWT authentication and live tenant data. Step-by-step guide:
[DEVELOPMENT_SETUP §3](docs/DEVELOPMENT_SETUP.md). Outline:

1. Create `DRP_Metadata`, then apply the migrations with an admin connection.
   The runner is transactional and checksum-ledgered, and the API never
   migrates on startup.
   ```powershell
   $env:DRP_METADATA_CONNECTION_STRING = "<admin connection, Encrypt=True>"
   dotnet run --project backend/Reporting.Migrations -- apply
   ```
2. Configure the API with the issuer and audience, and
   `Metadata__ConnectionString` as the least-privilege `drp_runtime` login. Add
   `Identity__*` for DRP sign-in. The local launch profile sets everything
   except the connection string, which goes in .NET user secrets.
3. Create the first administrator. The temporary password is printed once. For
   the local profile, set `$env:DRP_IDENTITY_ISSUER = 'https://drp-local.test/'`
   first.
   ```powershell
   dotnet run --project backend/Reporting.Migrations -- create-admin <tenantId> <appId> <loginName> "<Display name>"
   ```
4. Copy `backend/Reporting.Api/connections.example.json` to `connections.json`
   (git-ignored) and add one entry per tenant database. Edits reload without a
   restart ([ADR-022](docs/adr/ADR-022-connections-file.md)).
5. Sign in to Studio, register the source under **Data sources** and publish a
   dataset.

Details: [METADATA.md](docs/METADATA.md) (schema, roles, rollback) and
[AUTH.md](docs/AUTH.md) (JWT, accounts, API clients, grants).

## 6. Configuration

Every key the API reads, with defaults and allowed ranges, is in
[`.env.example`](.env.example). ASP.NET Core does not read `.env` files; set
environment variables or use a secret manager. Main switches:

| Key | Values |
|---|---|
| `ASPNETCORE_ENVIRONMENT` | `Development` loads .NET user secrets and allows `Metadata__AllowInsecureDevelopment` |
| `Metadata__ConnectionString` | Required. The `drp_runtime` login to `DRP_Metadata` |
| `Authentication__Issuer`, `Authentication__Audience` | Required. HTTPS issuer and audience of accepted JWTs |
| `Identity__Enabled` | DRP's own accounts and tokens (ADR-026) |
| `ApiDocs__Enabled` | `false` hides `/docs` |
| `CorsSettings__AllowedOrigins__N` | `http://` or `https://` origins of host apps that call the API from the browser (HTTP logs a startup warning). Base configuration allows none. |
| `VITE_DRP_API_BASE_URL` | Studio: API origin. Empty means same origin or the Vite `/v1` proxy. |

Startup fails closed on a missing metadata connection string or issuer/audience,
any invalid or out-of-range value, an insecure SQL connection, or a metadata
schema version other than the one the code expects.

## 7. Tests and verification

| Command | Runs |
|---|---|
| `pwsh -NoProfile -File scripts/Verify.ps1` (or `npm run verify`) | **The gate**: Python contract tests → .NET build → C# contract parity → smoke → SQL suite (only if configured) → typecheck → build → Vitest. It stops at the first failure. |
| `npm run test:sql` | Real SQL suite, the only place HTTP, auth and tenant-isolation behaviour is tested. It needs `DRP_SQL_TEST_ADMIN_CONNECTION` to a **disposable** server, and creates and drops only `DRP_Task004_*` databases. |
| `npm run test:contracts`, `test:backend`, `npm test` | Single suites for fast loops (`test:backend` is the in-process smoke suite) |
| `npm audit --audit-level=high` | Dependency advisories (CI runs it) |

**Last recorded run (2026-11-26):**

- Gate exit 0: Python contracts 26, C# contracts 84, smoke 205, Vitest 176
  (21 files).
- **SQL suite: PASS, 373 checks** (2026-11-26, local SQL Server Express 2022 with
  `DRP_SQL_TEST_ADMIN_CONNECTION` set; the suite creates and drops only
  `DRP_Task004_*` databases).
- There is no separate auth suite and no browser E2E suite any more; both ran
  on Demo mode and were removed with it (ADR-027 in
  [DECISIONS.md](docs/DECISIONS.md)).

Counts drift as tests are added, so re-run instead of trusting them.
`.github/workflows/verify.yml` defines the Windows gate job and a separate Linux
SQL job. It has never run, because there is no remote.

## 8. How we work

Read [docs/AGENTS.md](docs/AGENTS.md) and [rules/README.md](rules/README.md)
first. They apply to people and AI agents alike. Priority order:
**data isolation and correctness → contracts → tests → small vertical slices →
UI polish**.

**Hard rules.** Never weaken them for a demo:

- Customers send no raw SQL and no connection strings. Table and column
  identifiers come only from approved server metadata, and values are always
  SQL parameters.
- The tenant comes only from the validated token plus server-side enrollment.
  The client never chooses it, and there is no default tenant fallback.
- Secrets are never stored in definitions, logs, fixtures, the browser or Git.
  Use secret references (`env:DRP_SOURCE_*`) or `connections.json`.
- The server re-checks grants on view, query and export, and again when an
  export runs.
- Published datasets and artifacts are immutable, and published artifacts pin
  their dataset version.
- Every query, import and export is bounded by limits, a timeout and
  cancellation.
- Contracts never change silently. Additive is the default; a breaking change
  needs an ADR and a migration.

**Workflow per ticket:**

1. Read the PRD story and the ticket.
2. Write a 3–6 step plan.
3. Implement narrowly, with tests alongside, including at least 2 negative
   tests for anything touching security or data.
4. Run the gate.
5. Self-review for tenant, injection and secret risks.
6. Hand off using the template in `docs/AGENTS.md` §7, with real command
   results (`PASS` / `FAIL` / `NOT RUN`).

Working conventions:

- One ticket per branch per PR, e.g. `feat/TASK-014-security-e2e`.
- One owner at a time for `contracts/` and `database/migrations`.
- Code, identifiers, commits and contracts are in English. The PRD and PROJECT
  docs are in Vietnamese.
- **Done requires human acceptance.**

**Claude Code** users get project skills under `.claude/skills/`:
`drp-ticket`, `drp-contract-change`, `drp-metadata-migration`, `drp-verify`,
`drp-tenant-security-review` and `drp-ui-ux`. The C#/TypeScript LSP and
frontend-design plugins are enabled in `.claude/settings.json`. Each skill is a
short checklist on top of `docs/AGENTS.md` and `rules/`, and is worth reading
even without Claude.

## 9. Common tasks

| Task | Touch | Guide |
|---|---|---|
| Add or change an API field or endpoint | Schema, OpenAPI, C# DTO, TS type, example, contract tests, `docs/CONTRACTS.md` | [drp-contract-change](.claude/skills/drp-contract-change/SKILL.md) |
| Add a metadata table, column or grant | New `NNN_*.sql` + `.down.sql`, embed in both `.csproj`, bump `MetadataMigrator.Version` and `SqlMetadataRepository.SchemaVersion`, SQL checks | [drp-metadata-migration](.claude/skills/drp-metadata-migration/SKILL.md) |
| Add a dashboard visual type | `packages/react-sdk/src/visuals/registry.ts`, `echarts-setup.ts`, dashboard contract | [ADR-018](docs/adr/ADR-018-dashboard-v2-contract.md) |
| Build or change a screen | `packages/react-sdk/src`, `ui/` primitives, `--drp-*` tokens in `styles.css` | [rules/05](rules/05_UI_UX_QUALITY.md), [drp-ui-ux](.claude/skills/drp-ui-ux/SKILL.md) |
| Embed DRP in a host app | `@drp/client` + `@drp/react-sdk` with a `getAccessToken` callback | [SDK guide](docs/SDK-INTEGRATION-GUIDE.md), [react-sdk README](packages/react-sdk/README.md) |
| Fix a bug | Root cause first, then a regression test | [rules/04](rules/04_BUG_FIX_RCA.md) |
| Build and deploy to IIS | `scripts/Publish-Iis.ps1` builds one IIS site (API in-process + Studio in `wwwroot`) and the migration tool | [BUILD.md](docs/BUILD.md), [DEPLOYMENT_IIS.md](docs/DEPLOYMENT_IIS.md) |

## 10. Documentation map

| Start here | Then |
|---|---|
| [PROJECT.md](docs/PROJECT.md): scope, locked decisions, non-goals | [PRD.md](docs/PRD.md): user stories `US-*` and acceptance criteria |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md): modules and flows | [DECISIONS.md](docs/DECISIONS.md) and [docs/adr/](docs/adr): ADR-012 to ADR-029 |
| [BACKLOG.md](docs/BACKLOG.md): priorities and status | `docs/TASK-*.md`: one file per ticket (there is no `tasks/` folder) |
| [CONTRACTS.md](docs/CONTRACTS.md): wire contract rules | [METADATA.md](docs/METADATA.md), [AUTH.md](docs/AUTH.md), [MULTI_TENANCY.md](docs/MULTI_TENANCY.md) |
| [DEVELOPMENT_SETUP.md](docs/DEVELOPMENT_SETUP.md): setup in depth | [DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md): per-feature log with evidence |
| [BUILD.md](docs/BUILD.md): build, run in Visual Studio / VS Code, verify and package | [DEPLOYMENT_IIS.md](docs/DEPLOYMENT_IIS.md): install and upgrade on IIS; `.env.example`: every configuration key |
| [docs/ux/](docs/ux): screen blueprints, states, copy, accessibility | [docs/test-cases/](docs/test-cases): acceptance test cases |

Files named `*-EXECUTION.md`, `CODEBASE-REVIEW-*.md` and `SPRINT-0-EXECUTION.md`
are historical evidence. They keep their original wording and may be out of
date.

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| `MSB3027` / `MSB3026`: file locked by `Reporting.Api` | A running API holds its DLLs. Stop it (`Stop-Process -Name Reporting.Api`) or use the gate, which builds into `.local/verify-build/`. |
| Port 5050, 5173 or 5174 is busy | `Get-NetTCPConnection -LocalPort 5050` to find the owner |
| API refuses to start | Usually `Metadata:ConnectionString` is missing (set the user secret), the issuer/audience is missing or not HTTPS, the metadata schema version doesn't match the code (apply the migrations), or the connection is unencrypted |
| Every `/v1` call returns 401 | The token's issuer or audience does not match `Authentication__Issuer` / `Authentication__Audience`, or the token expired |
| Strict CSP host breaks popups or charts | Radix and ECharts need inline styles to be allowed |

## Licence

Private and unlicensed until the open-source licence decision is made (ADR-010
in [DECISIONS.md](docs/DECISIONS.md), proposed: Apache-2.0 pending legal review). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
