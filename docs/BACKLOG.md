# BACKLOG — MVP Product & Engineering Plan

**Planning unit:** 2-week iterations; relative estimates are **S / M / L / XL**, not guaranteed delivery.  
**Priority:** P0 = must ship pilot; P1 = post-pilot/value-add; P2 = future.  
**Status at documentation creation:** all work items **Planned**, except pre-existing starter demo capabilities marked `Demo only`.

**2026-11-03 execution update:** owner authorized a new codebase after the audit
found no starter. TASK-001 local baseline is in Review (build/smoke/frontend/browser
evidence); TASK-002 initial contracts and pinning ADR are in Review, with human ADR
approval pending; TASK-003 is in Review with 210 signed HTTP security checks pass.
See `SPRINT-0-EXECUTION.md`. No ticket is
Done without human acceptance. Remaining backlog dependencies are unchanged.

**TASK-004 update:** SQL metadata/membership/catalog and tenant routing with explicit
transactional migration are in Review. Local SQL Server suite passes 158 checks;
baseline regressions pass. See `TASK-004-EXECUTION.md`; production migration,
hosted CI and human acceptance remain unperformed. Next implementation: TASK-005.

**TASK-006 update:** query validation/compiler/executor, migration 003, and smoke
regressions are implemented. Solution build, smoke/auth/contract, JSON Schema and
frontend checks pass. The isolated SQL suite passes 238 checks; human
security/PO acceptance and production migration remain pending. See
`TASK-006-EXECUTION.md`.

**TASK-007 update:** XLSX validation/preview, typed tenant snapshot materialization,
immutable metadata lineage, SDK workflow and migration 004 are implemented with
parser, client, UI and isolated SQL regression coverage. SQL execution,
human security review, quota/retention approval and PO acceptance remain pending.
See `TASK-007.md`.

**TASK-008 update:** SQL-mode artifact drafts, optimistic revisions, immutable
publication history, server-side dataset pins and pinned query execution are
implemented with migration 005 and SQL regression coverage. Verification against
an isolated SQL Server and human approval of ADR-012/grant provisioning remain
pending. See `TASK-008.md`.

**TASK-009 update:** Report Designer implementation now supports versioned report
v2 settings while retaining report v1/dashboard v1 reads, multi-field tables,
group/subtotal/grand total, column formatting, A4 page settings, bounded preview,
draft reload and optimistic revision feedback. Contract, frontend and backend
regressions are added. Workspace typecheck, 34 frontend tests, production build,
14 contract tests, 114 smoke checks and 210 auth checks pass. SQL integration,
browser and PO/UX acceptance remain gates; see `TASK-009.md`.

**TASK-010 update:** authenticated synchronous PDF/XLSX downloads, version/grant
rechecks, a published-viewer export flow and golden renderer/API tests are
implemented. Truncated results fail closed; exports are not cached or persisted.
The isolated background worker and short-lived private storage from the backlog
remain incomplete, so TASK-010 is not Done; see `TASK-010.md`.

**TASK-011 update:** Interactive BI Dashboard builder and visual registry are
implemented supporting all 5 visual types (KPI, Table, Bar, Line, Pie) with pure
SVG rendering and safeguards for zero/negative values. The 12-column responsive
grid editor, widget configuration, dashboard draft persistence, optimistic revision
tracking, draft reload from library, and multi-widget parallel execution in Viewer
are complete. All 42 Vitest frontend tests and 9 Playwright E2E browser tests pass;
see `TASK-011.md`.

**TASK-012 update:** BI Dashboard interaction and cross-filtering are implemented
with contract parity across JSON Schema, OpenAPI, C# DTOs, and TypeScript.
Clicking dimension elements on Bar, Pie, Table, and Line visuals creates an active
filter context with clear selection highlight and dimming of unselected siblings.
Filters propagate only to compatible widgets (validating against dataset schema),
while incompatible widgets preserve their baseline state. Server-side execution
in `SqlArtifactStore` and `DemoStore` validates additional filters with `Validation.Query`
and fails closed on unknown/unauthorized fields. Stale responses are prevented via
`AbortController` and generation counters. 46 Vitest frontend tests, 10 Playwright
E2E browser tests, and 294 SQL tests pass; see `TASK-012.md`.

**TASK-013 update:** Public typed React SDK surface, dynamic host authentication
callback (`getAccessToken`), context provider (`ReportingProvider`), hook
(`useReportingClient`), error containment boundary (`ReportingErrorBoundary`), and
URL deep linking (`?artifact=<id>`) in the host demo are complete. Zero tokens are
written to browser storage. Studio and Host Demo open the exact same artifact IDs
under identical tenant permissions. Comprehensive integration guide added in
`docs/SDK-INTEGRATION-GUIDE.md`. 53 Vitest frontend tests, 12 Playwright E2E browser
tests, and the complete verification suite pass 100%; see `TASK-013.md`. Next implementation: TASK-014.

**2026-11-25 update:** Demo mode was removed (ADR-027 in `DECISIONS.md`): DRP now always runs on SQL metadata + JWT, and the Demo-based auth suite and Playwright E2E were deleted, so TASK-014 must rebuild browser and negative-token coverage against SQL Server.

## 1. Milestones and quality gates

| Milestone | Indicative weeks | Outcomes | Must-pass gate |
|---|---:|---|---|
| M0 — Foundations | 1–2 | Baseline, CI, signed auth, metadata migrations | Two tenants unable to cross access via auth context |
| M1 — Data catalog | 3–5 | SQL View publisher, grants, Excel snapshot import | DE publishes 1 SQL + 1 Excel dataset, tenant isolation |
| M2 — Query service | 6–7 | DSL compiler, typed filters, preview, quota | Injection/limit/authorization negative tests green |
| M3 — Reports | 8–10 | Table/group/subtotal, preview, PDF/XLSX | Golden exported totals and cell types match |
| M4 — Dashboard | 11–13 | KPI/table/bar/line/pie, layout, filters | Interactions correct and authorized |
| M5 — SDK + Integration | 14–15 | Studio and embedded host with same artifact | Same report works across host modes with ACL |
| M6 — Hardening & pilot | 16–20 | E2E, performance, audit, docs, pilot | P0 security and acceptance gates green |

These waves can overlap if interfaces are stable. Do not parallelize high-risk contract migrations without one designated owner.

## 2. Ordered engineering backlog

| ID | Priority | Epic | Deliverable | Estimate | Depends on | Suggested owner |
|---|---|---|---|---|---|---|
| TASK-001 | P0 | Foundation | Audit starter repo, runnable baseline, CI truthfulness | S | — | Architect + QA |
| TASK-002 | P0 | Contracts | Schema/DTO/OpenAPI parity, pinning ADR, security test strategy | M | TASK-001 | Architect + QA |
| TASK-003 | P0 | Identity | Signed OIDC JWT context, tenant/app enrollment & negative tests | L | TASK-001 | Backend + Security |
| TASK-004 | P0 | Catalog | SQL Server metadata repository, migration + published dataset filter | L | TASK-002, TASK-003 | Backend |
| TASK-005 | P0 | DE Portal | Dataset draft/validate/publish, SQL View discovery, field metadata | L | TASK-004 | Backend + Frontend |
| TASK-006 | P0 | Query | Compiler semantic validation, typed SQL, tenant scoped executor | XL | TASK-002, TASK-003, TASK-004 | Backend + QA |
| TASK-007 | P0 | Excel | XLSX validation, schema review, typed tenant SQL snapshot, lineage | XL | TASK-004, TASK-003 | Data + Backend |
| TASK-008 | P0 | Artifact | Versioned artifact store, optimistic save, dataset pin on publish | L | TASK-002, TASK-004 | Backend |
| TASK-009 | P0 | Report | Report Designer: table, group/total, page settings, preview | XL | TASK-006, TASK-008 | Frontend Report |
| TASK-010 | P0 | Export | Isolated PDF/XLSX worker, ACL & golden tests | XL | TASK-006, TASK-008, TASK-009 | Backend + QA |
| TASK-011 | P0 | Dashboard | Widget registry/layout, KPI/table/bar/line/pie, filters | XL | TASK-006, TASK-008 | Frontend BI |
| TASK-012 | P0 | BI Interaction | Cross-filter compatible widgets, stale response prevention | M | TASK-011 | Frontend BI + QA |
| TASK-013 | P0 | SDK | Typed React SDK, Studio and host integration, auth callback | M | TASK-003, TASK-008 | Frontend SDK |
| TASK-014 | P0 | Security | Tenant isolation E2E, revoke/permissions, export tests | L | TASK-003..013 | QA/Security |
| TASK-015 | P0 | Release | Deployment, migration rollback, observability, docs & UAT | L | TASK-014 | Platform + PO |
| TASK-016 | P1 | Ops | Scheduled recurring reports/email subscriptions | XL | TASK-010 | Platform |
| TASK-017 | P1 | BI | Advanced semantic layer/calculated measures | XL | TASK-011 | Data + Backend |
| TASK-018 | P1 | BI | Power BI-style dashboard editor: right-hand panes, grid canvas with drag/resize, undo, visual menu (no contract change) | L | TASK-011, TASK-012 | Frontend BI |
| TASK-019 | P1 | BI | Dashboard v2 contract: field-well `encoding`, titles, pages container, more visual types | XL | TASK-018 | Architect + Frontend BI + Backend |
| TASK-020 | P1 | BI | Time grain, Top N, count distinct, drill-down, filters pane levels, dashboard pages | XL | TASK-019 | Architect + Backend + Frontend BI |
| TASK-021 | P0 | DE | Data sources screen: connections by alias and secret reference, test, enable/disable, approve views, datasets per source ([TASK-021](TASK-021.md)) | L | TASK-005, TASK-007, UX-002 | Architect + Backend + Frontend |
| TASK-022 | P0 | Ops | Server-local `connections.json` for SQL Server connections, hot reload ([TASK-022](TASK-022.md)) | S | TASK-021 | Backend |
| TASK-023 | P0 | DE | Dataset source objects: view, table or stored procedure ([TASK-023](TASK-023.md)) | L | TASK-021, TASK-022 | Architect + Backend + Frontend |
| TASK-024 | P0 | DE/UX | Procedure parameters chosen by report viewers ([TASK-024](TASK-024.md)) | M | TASK-023 | Architect + Backend + Frontend |
| TASK-025 | P0 | BI/UX | Export dashboards to PDF (as on screen) and Excel (data), with parameters and filters ([TASK-025](TASK-025.md)) | M | TASK-008, TASK-020, TASK-024 | Backend + Frontend |
| TASK-026 | P0 | Security/UX | DRP accounts, sign-in page and user administration; Open API for other systems (phase 2, done); SSO later ([TASK-026](TASK-026.md)) | L | TASK-004, TASK-008 | Architect + Backend + Frontend |
| TASK-027 | P1 | Integration/Security | Secure embed links: short-lived embed token for one published report or dashboard, frameable `/embed/{id}` page, locked filters, Studio Embed action ([TASK-027](TASK-027.md), [ADR-028](adr/ADR-028-secure-embed-links.md) accepted 2026-11-25; implemented 2026-11-26, ready for review; SQL suite 373/373, independent review fixes in) | L | TASK-026, TASK-024, TASK-025 | Architect + Backend + Frontend |
| TASK-028 | P1 | Integration/Security | Public links ("Publish to web"): link or iframe anyone can open, off by default, admin-only, revocable ([TASK-028](TASK-028.md), [ADR-029](adr/ADR-029-public-links.md); implemented 2026-11-26, ready for review, SQL suite 429/429) | L | TASK-027 | Architect + Backend + Frontend |
| TASK-029 | P1 | DE/UX/Security | Data source management: edit a source (alias and target fixed, credential rotation), list table and detail tabs, 3-step register, per-source Use/Manage grants for users ([TASK-029](TASK-029.md), [ADR-031](adr/ADR-031-user-groups-roles-and-source-management.md) accepted 2026-11-27; implemented 2026-11-27, ready for review, SQL suite 479/479, browser check on dev data done) | L | TASK-021, TASK-026 | Architect + Backend + Frontend |
| TASK-030 | P1 | Security/UX | User groups and four preset roles (Viewer, Report Creator, Data Engineer, Admin); group grants on datasets, reports, dashboards and data sources; effective-access views ([TASK-030](TASK-030.md), [ADR-031](adr/ADR-031-user-groups-roles-and-source-management.md); Ready for Review 2026-11-27, SQL suite 523/523, browser check on dev data done) | L | TASK-029 | Architect + Backend + Frontend |
| TASK-031 | P0 | Security | Shared accounts: a workspace Admin can no longer reset the password, unlock or rename an account that is also enabled in another workspace (`account_shared`) ([TASK-031](TASK-031.md), [ADR-032](adr/ADR-032-multi-workspace-management.md) D4 accepted 2026-11-27; Ready for Review 2026-11-27, SQL suite 543/543, not checked in a browser) | S–M | TASK-026 | Backend + Frontend |
| TASK-032 | P1 | Ops/Security/UX | Platform area: platform administrators create, rename and disable workspaces and manage their admins; add existing account; public links per workspace ([TASK-032](TASK-032.md), [ADR-032](adr/ADR-032-multi-workspace-management.md) accepted 2026-11-27; Ready for Review 2026-11-27, SQL suite 626/626, browser check and dev migration pending) | L | TASK-031 | Architect + Backend + Frontend |
| TASK-033 | P2 | UX | UI language option: English and Vietnamese, home-grown i18n layer in the SDK, switcher in Studio, locale-aware numbers and dates ([TASK-033](TASK-033.md), [ADR-033](adr/ADR-033-ui-localization.md) accepted 2026-11-27; phases 1 and 2 Ready for Review 2026-11-28, verify exit 0 with check-i18n --strict, Vitest 314/314) | L | — | Frontend |
| TASK-037 | P1 | BI/Perf | Design-time cache of stored-procedure results: `reporting_cache.t_<guid>` per dataset version and parameter values, 10 minutes, 20 per source; Studio "Data as of · Refresh data"; viewers stay live ([TASK-037](TASK-037.md), [ADR-037](adr/ADR-037-procedure-result-cache.md); Ready for review 2026-12-04, speed on `ezhr-prd` not yet measured) | L | TASK-023, TASK-024, TASK-007 | Backend + Frontend |
| TASK-038 | P2 | UX/Infra | React Aria Components 1.23.0 replace the Radix primitives behind the ADR-020 wrappers; wrapper APIs, theme tokens and embedding contract unchanged ([TASK-038](TASK-038.md), [ADR-038](adr/ADR-038-react-aria-components.md); Ready for Review 2026-12-05, verify exit 0, Vitest 384/384, browser check done) | M | — | Frontend |
| TASK-018 | P2 | Integration | Web Components / non-React adapters | L | TASK-013 | Frontend |

## 3. Sprint 0 (first 2 weeks) — actionable slice

**Sprint goal:** team can run starter demo; contracts/security gaps are visible; first protected tenant context passes negative tests before connecting real customer DBs.

- **TASK-001** Audit repo, identify build/test truth, create reproducible baseline and CI evidence. See `TASK-001.md`.
- **TASK-002** Review v1 contract parity and dataset pinning ADR. See `TASK-002.md`.
- **TASK-003** Auth/tenant context foundation; can start in parallel after TASK-001 if contracts frozen. See `TASK-003.md`.

**Sprint demo:** run standalone and host demo with sample sales dataset; show authenticated tenant A cannot resolve tenant B; present signed ADR for version pinning and a failing/green test progression.

## 4. Test matrix required before pilot

| Test suite | Primary risks | Required gate |
|---|---|---|
| Contract | Schema drift across C#/TS/OpenAPI | All public DTO examples validated |
| SQL Compiler | SQL injection, type/cast, malicious field identifiers | Negative/edge suite green |
| Tenant Auth | Tampered token, guessed IDs, app/tenant mismatch | No cross-tenant leakage |
| Catalog / Excel | Unpublished access, schema mismatch, huge uploads | Fail-closed validation |
| Report Golden | Group subtotal, page break, PDF/XLSX correctness | PO-approved fixtures match |
| BI E2E | Filters, stale state, KPI totals, permissions | Fixture baselines match |
| Embedded integration | Studio/host parity, expiring token handling | One artifact in both modes |
| Operational | Migration recovery, timeout, audit, storage expiry | Deployment checklist green |

## 5. Mandatory ticket granularity

Each implementation ticket must specify: story ID; affected package(s); public API changes; migrations/rollbacks; happy path + 2 negative paths; acceptance examples; tests; reviewer role. Avoid tickets that simultaneously rewrite SDK + Query Engine + DB migrations unless an agreed vertical slice demands it.

## 6. MVP release definition

**Release = all P0 AC in PRD + 8 critical scenarios in PROJECT + passing security/isolation suite + published known limitations + PO acceptance.** Public open-source release additionally requires IP/license/SBOM reviews and a security disclosure process.
