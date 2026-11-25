# IMPLEMENTATION PLAN — Dynamic Reporting Platform (DRP)

**Product Vision:** Self-service BI & Embedded Reporting platform for enterprise software.
**Execution Methodology:** Continuous Delivery of Verifiable Vertical Slices.
**Precedence:** [BACKLOG.md](BACKLOG.md) is the authoritative ticket order and status; the phases below are a grouping of those tickets.
**Last synchronized:** 2026-11-15. The 2026-11-10 version marked phases "COMPLETED". Per BACKLOG, no ticket is Done without human acceptance, so they now read "Implemented, in review".

---

## 1. Phased Roadmap & Status

```
[Phase 0: Discovery & Audit] ───> Done (docs only)
              │
              ▼
[Phase 1: Working Environment] ──> Implemented, in review (TASK-001..003)
              │
              ▼
[Phase 2: DataSource & Excel] ───> Implemented, in review (TASK-004, TASK-007)
              │
              ▼
[Phase 3: Dataset & Report] ─────> Implemented, in review (TASK-005, 006, 008, 009);
              │                     TASK-010 partial (no isolated worker / private storage)
              ▼
[Phase 4: Tenant & Embedding] ───> Implemented, in review (TASK-011..013)
              │
              ▼
[Phase 5: UI/UX & Onboarding] ───> In progress (UX-001..008, all Proposed)
              │
              ▼
[Phase 6: Quality Gate & Pilot] ─> Not started (TASK-014 security E2E, TASK-015 release)
```

---

## 2. Phase-by-Phase Breakdown

### Phase 0: Repository Discovery & Upstream Audit
- **Objective:** Clone Apache Superset upstream, inspect architecture, licences and dependencies, and identify reusable ideas.
- **Evidence:**
  - Cloned upstream repository at `upstream/superset` (commit `5ab4dfc817a3b5474ec9f885adf2648145ed6534`). It is reference material only; DRP does not build or ship it.
  - Completed `docs/UPSTREAM_AUDIT.md` and `docs/GAP_ANALYSIS.md`.
  - Confirmed that the separated-tenant architecture, approved-view dataset publishing, paginated reports and native React SDK must be built for DRP. (Visual joins were listed here before; they are out of MVP scope.)

### Phase 1: Working Development Environment
- **Objective:** Reproducible local environment, documented configuration and a truthful verification pipeline.
- **Evidence:**
  - `.env.example` lists the configuration keys the API actually reads.
  - `docs/DEVELOPMENT_SETUP.md` describes local Demo mode and SQL mode.
  - Solution build, TypeScript typecheck and Vite build pass locally. No hosted CI run has happened (no Git remote).

### Phase 2: DataSource & Excel Management
- **Objective:** SQL Server tenant routing with credential isolation and a safe Excel ingestion pipeline.
- **Evidence:**
  - `ITenantConnectionFactory` / `SqlTenantConnectionFactory` resolve tenant connections from server-side secret references (`env:DRP_SOURCE_*`, `env:DRP_IMPORT_*`).
  - `ExcelWorkbookReader` accepts only `.xlsx`, rejects formulas, macros and external links, and enforces configurable limits (defaults: 5 MB file, 5,000 rows, 50 columns).
  - Snapshot lineage is stored in `drp.ExcelImportSnapshots` with an immutability trigger (`TR_ExcelImportSnapshots_Immutable`).

### Phase 3: Dataset & Report Engine
- **Objective:** End-to-end slice: approved view → dataset → report/dashboard → save → reload → publish → export.
- **Evidence:**
  - `DatasetManager` curates fields and roles without raw SQL.
  - `SqlQueryCompiler` compiles to parameterized T-SQL with bracket quoting and timeouts.
  - Report Designer v2 supports 1-level grouping, subtotals, grand totals, column formatting and A4 page settings.
  - `TrueTypePdfWriter` (PDF) and `ReportFileRenderer` (XLSX) run synchronously in the API process. The isolated worker and expiring private storage from TASK-010 are not built.

### Phase 4: Multi-Tenancy, Dashboard & Embedded React SDK
- **Objective:** Hard tenant isolation, signed JWT context, dashboards with cross-filter, typed React SDK.
- **Evidence:**
  - `backend/Reporting.AuthTests` runs signed JWT checks including parallel cross-tenant requests (against the Demo store).
  - `@drp/react-sdk` provides `<ReportingProvider>`, `<ReportingErrorBoundary>`, viewers, Studio and hooks.
  - `apps/host-demo` demonstrates deep-link routing (`?artifact=<id>`). It sends the demo token only under Vite development; a production build shows a development-only notice.

### Phase 5: UI/UX & Product Onboarding (in progress)
- **Objective:** Usable Data Engineer and Creator journeys, onboarding and accurate UI states ([ux/](ux/README.md)).
- **Done so far:** `<DynamicReportProvider>`, `<DashboardViewer>`, `<ReportDesigner>` and `<DatasetDesigner>` exports; a quick-start banner with a sample loader.
- **Remaining:** role-specific first-run guide (UX-006), publish readiness (UX-007), accessibility/responsive QA (UX-008).

### Phase 6: Quality Gate & Pilot Readiness (not started)
- **Objective:** TASK-014 (tenant isolation E2E, revoke/permission and export tests) and TASK-015 (deployment, migration rollback, observability, docs, UAT).
- **Current evidence:** the local runs recorded in [TEST_REPORT.md](TEST_REPORT.md). They do not include hosted CI, load tests, production IdP, security sign-off or PO acceptance, so the pilot gate is not met.
