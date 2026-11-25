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
4. [Quick start (Demo mode, no database)](#4-quick-start-demo-mode-no-database)
5. [SQL Server mode](#5-sql-server-mode)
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
- **`upstream/superset/`** is a reference clone of Apache Superset used for the
  [gap analysis](docs/GAP_ANALYSIS.md). DRP code does not depend on it.

## 2. What is built

| Area | Ticket / ADR | State |
|---|---|---|
| Signed JWT tenant context, enrollment, negative tests | TASK-003 | Implemented, in review |
| SQL metadata DB, catalog, tenant routing, migrations 001–012 | TASK-004, ADR-014 | Implemented, in review |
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
   tests in SQL mode.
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
| `backend/Reporting.Infrastructure` | SQL repositories, tenant router, Excel reader, identity, Demo store |
| `backend/Reporting.Rendering` | Report and dashboard PDF/XLSX writers |
| `backend/Reporting.Migrations` | Migration CLI (`apply`, `create-admin`) |
| `backend/Reporting.SmokeTests`, `.AuthTests`, `.SqlTests` | Executable test suites |
| `database/migrations` | Metadata migrations `NNN_*.sql` with `.down.sql` rollbacks |
| `contracts` | JSON Schemas `*.v1.schema.json` and `openapi.v1.yaml`, the wire source of truth |
| `packages/contracts`, `packages/client`, `packages/react-sdk` | TS types, HTTP client (`ReportingClient`, `DrpSession`), UI components |
| `apps/studio`, `apps/host-demo` | Standalone Studio and embedded reference host |
| `examples`, `tests/contracts`, `tests/e2e` | Contract examples and attack payloads, contract tests, Playwright |
| `docs`, `rules` | Product, architecture, tickets, ADRs; engineering guardrails |

## 4. Quick start (Demo mode, no database)

Demo mode uses in-memory fixtures (sales orders and an HR sample) and a public
development token. Nothing persists after the API stops. Demo auth and the Demo
store refuse to start outside the Development environment.

**Prerequisites:**

- .NET SDK 10.0.100+ (`global.json`)
- Node.js 22.12+ (24 recommended) and npm 10+
- Python 3.12
- PowerShell 7 (`pwsh`)

Install, from the repository root:

```powershell
npm ci
python -m venv .venv
.venv/Scripts/python.exe -m pip install -r requirements-dev.txt
dotnet build backend/Reporting.Api/Reporting.Api.csproj -m:1 -nr:false
```

Run, with each command in its own terminal:

```powershell
dotnet run --project backend/Reporting.Api
```

```powershell
npm run dev:studio
```

```powershell
npm run dev:host
```

| URL | What |
|---|---|
| http://localhost:5173 | Studio. It shows a "DEVELOPMENT DEMO" pill and onboarding tours on first visit. |
| http://localhost:5174 | Host demo, the embedded SDK. Deep link with `?artifact=<id>`. |
| http://127.0.0.1:5050/health | Anonymous health check. Every `/v1` route needs a token. |
| http://127.0.0.1:5050/docs | Interactive API reference (Swagger UI) |

Both shells proxy `/v1` to `127.0.0.1:5050`, and all servers bind to loopback
only. Claude Code users can start the same servers with the `api-demo`,
`studio` and `host-demo` entries in `.claude/launch.json`.

**Smoke journey:**

1. In Studio, pick *Sample orders*, group by Region and sum Revenue.
2. Refresh the preview. It should show North 300, South 200, total 500.
3. Save the draft, publish it and open *View published*.
4. Open the host demo. The same report is in its library.

## 5. SQL Server mode

Real persistence, JWT authentication and live tenant data. Step-by-step guide:
[DEVELOPMENT_SETUP §3](docs/DEVELOPMENT_SETUP.md). Outline:

1. Create `DRP_Metadata`, then apply the migrations with an admin connection.
   The runner is transactional and checksum-ledgered, and the API never
   migrates on startup.
   ```powershell
   $env:DRP_METADATA_CONNECTION_STRING = "<admin connection, Encrypt=True>"
   dotnet run --project backend/Reporting.Migrations -- apply
   ```
2. Configure the API with `Store__Mode=SqlServer`, `Authentication__Mode=Jwt`,
   the issuer and audience, and `Metadata__ConnectionString` as the
   least-privilege `drp_runtime` login. Add `Identity__*` for DRP sign-in.
3. Create the first administrator. The temporary password is printed once.
   ```powershell
   dotnet run --project backend/Reporting.Migrations -- create-admin <tenantId> <appId> <loginName> "<Display name>"
   ```
4. Copy `backend/Reporting.Api/connections.example.json` to `connections.json`
   (git-ignored) and add one entry per tenant database. Edits reload without a
   restart ([ADR-022](docs/adr/ADR-022-connections-file.md)).
5. Run Studio with `VITE_DRP_AUTH_MODE=jwt` to get the DRP sign-in page. Then
   register the source under **Data sources** and publish a dataset.

Details: [METADATA.md](docs/METADATA.md) (schema, roles, rollback) and
[AUTH.md](docs/AUTH.md) (JWT, accounts, API clients, grants).

## 6. Configuration

Every key the API reads, with defaults and allowed ranges, is in
[`.env.example`](.env.example). ASP.NET Core does not read `.env` files; set
environment variables or use a secret manager. Main switches:

| Key | Values |
|---|---|
| `ASPNETCORE_ENVIRONMENT` | `Development` selects Demo-friendly `appsettings.Development.json` |
| `Authentication__Mode` | `None` (default, every `/v1` call returns 401), `Demo` (Development only), `Jwt` |
| `Store__Mode` | `Demo` (in-memory) or `SqlServer` (requires `Jwt`) |
| `Identity__Enabled` | DRP's own accounts and tokens (ADR-026) |
| `ApiDocs__Enabled` | `false` hides `/docs` |
| `CorsSettings__AllowedOrigins__N` | HTTPS origins. Base configuration allows none. |
| `VITE_DRP_AUTH_MODE` | Studio: `demo` (default in dev) or `jwt` |

Startup fails closed on any invalid or out-of-range value, an insecure SQL
connection, or a metadata schema version other than the one the code expects.

## 7. Tests and verification

| Command | Runs |
|---|---|
| `pwsh -NoProfile -File scripts/Verify.ps1` (or `npm run verify`) | **The gate**: Python contract tests → .NET build → C# contract parity → smoke → signed-JWT auth → SQL suite (only if configured) → typecheck → build → Vitest. It stops at the first failure. |
| `npm run test:e2e` | Playwright journeys. They start the Demo API and shells if they are absent. This is not part of the gate. |
| `npm run test:sql` | Real SQL suite. It needs `DRP_SQL_TEST_ADMIN_CONNECTION` to a **disposable** server, and creates and drops only `DRP_Task004_*` databases. |
| `npm run test:contracts`, `test:backend`, `test:auth`, `npm test` | Single suites for fast loops |
| `npm audit --audit-level=high` | Dependency advisories (CI runs it) |

**Last recorded run (2026-11-25):**

- Gate exit 0: Python contracts 25, C# contracts 76, smoke 342, auth 210,
  Vitest 168 (20 files).
- Playwright 20/20.
- **SQL suite: NOT RUN** since migrations 007–012. Its last recorded pass is
  from 2026-11-07, 294 checks.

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

## 10. Documentation map

| Start here | Then |
|---|---|
| [PROJECT.md](docs/PROJECT.md): scope, locked decisions, non-goals | [PRD.md](docs/PRD.md): user stories `US-*` and acceptance criteria |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md): modules and flows | [DECISIONS.md](docs/DECISIONS.md) and [docs/adr/](docs/adr): ADR-012 to ADR-026 |
| [BACKLOG.md](docs/BACKLOG.md): priorities and status | `docs/TASK-*.md`: one file per ticket (there is no `tasks/` folder) |
| [CONTRACTS.md](docs/CONTRACTS.md): wire contract rules | [METADATA.md](docs/METADATA.md), [AUTH.md](docs/AUTH.md), [MULTI_TENANCY.md](docs/MULTI_TENANCY.md) |
| [DEVELOPMENT_SETUP.md](docs/DEVELOPMENT_SETUP.md): setup in depth | [DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md): per-feature log with evidence |
| [docs/ux/](docs/ux): screen blueprints, states, copy, accessibility | [docs/test-cases/](docs/test-cases): acceptance test cases |

Files named `*-EXECUTION.md`, `CODEBASE-REVIEW-*.md` and `SPRINT-0-EXECUTION.md`
are historical evidence. They keep their original wording and may be out of
date.

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| `MSB3027` / `MSB3026`: file locked by `Reporting.Api` | A running API holds its DLLs. Stop it (`Stop-Process -Name Reporting.Api`) or use the gate, which builds into `.local/verify-build/`. |
| Port 5050, 5173 or 5174 is busy | `Get-NetTCPConnection -LocalPort 5050` to find the owner |
| Playwright fails fast naming a server | A SQL-mode API or JWT Studio is running on 5050/5173. Stop it, because E2E needs the Demo servers. |
| API refuses to start in SQL mode | Usually the metadata schema version doesn't match the code (apply the migrations), an unencrypted connection, or Demo auth outside Development |
| Every `/v1` call returns 401 | `Authentication__Mode` is unset (`None`), or the token's issuer/audience is wrong |
| Strict CSP host breaks popups or charts | Radix and ECharts need inline styles to be allowed |

## Licence

Private and unlicensed until the open-source licence decision is made (ADR-010
in [DECISIONS.md](docs/DECISIONS.md), proposed: Apache-2.0 pending legal review). Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
