# DECISIONS.md — Architecture Decisions & PO Assumptions

**Convention:** `Accepted` is a decision from project conversation; `Proposed` is a reasonable default until the human PO explicitly changes it. Agents must not treat `Proposed` as authority to expand scope or change contracts without an ADR.

## Accepted decisions

| ADR | Status | Decision | Rationale / consequences |
|---|---|---|---|
| ADR-001 | Accepted | SQL Server + Excel are the two primary sources | Small curated connector surface; Excel via typed SQL snapshots |
| ADR-002 | Accepted | DE owns dataset publication, Customer is no-SQL | Catalog+DSL+allowlist; no direct SQL authoring for customers |
| ADR-003 | Accepted | Database-per-customer (separated) | Central metadata DB plus independent customer SQL DBs |
| ADR-004 | Accepted | Integration mode: both standalone Studio and embedded SDK | Shared contracts/API/React components |
| ADR-005 | Accepted | Balanced MVP: report and dashboard | Neither product track can be postponed entirely |
| ADR-006 | Accepted | Open-source reusable platform, not vendor parity | Native definitions/API; no RDL/PBIX/DAX compatibility guarantee |
| ADR-027 | Accepted by owner (2026-11-25) | Remove Demo mode: the API always runs on SQL Server metadata + JWT | One runtime path; no local run without SQL Server; HTTP/auth/tenant tests only in the SQL suite. See ADR-027 under Change control |

## Proposed technical defaults

| ADR | Status | Default proposal | Why / decision trigger |
|---|---|---|---|
| ADR-007 | Proposed | ASP.NET Core modular monolith, workers for import/export | Easier deployment and testing at MVP scale |
| ADR-008 | Proposed | React/TypeScript SDK; MUI/AntD choice deferred | Embed into React hosts; avoid premature UI coupling |
| ADR-009 | Proposed | SQL Server central metadata; each tenant SQL DB stores Excel snapshots | Reduce operational types of databases; isolate business data |
| ADR-010 | Proposed | Apache-2.0 license pending corporate/legal review | Permissive ecosystem; public release is an explicit decision |
| ADR-011 | Proposed | OIDC/JWT host token + server-side tenant/app enrollment | Strong tenant context and reusability across host applications |
| ADR-012 | Proposed | Dataset/artifact schemaVersion v1 with explicit version pin in server metadata; introduce v2 only when public contract requires it | Current contract has no pin field; avoid breaking drift |
| ADR-015 | Proposed | Grant `drp_runtime` database-level VIEW DEFINITION on the dedicated metadata DB so runtime can verify the exact role-permission fingerprint | Does not grant table data or writes; exposes database object definitions; human security review pending |
| ADR-016 | Accepted by owner | Excel import uses a distinct operator-managed writer secret; query credentials remain read-only | Tenant target comes from metadata, browser never supplies credentials; production permission review pending |
| ADR-028 | Accepted by owner with changes (2026-11-25) | Secure embed links: an API client mints an embed token for one published report or dashboard (120 min default, 12 h max, locked filters, export on by default); DRP serves a frameable `/embed/{id}` page for configured HTTP/HTTPS origins. No anonymous public link | Power BI-style embedding for non-React hosts. Risks of long tokens, export and HTTP hosts recorded in [ADR-028](adr/ADR-028-secure-embed-links.md); ticket [TASK-027](TASK-027.md) |
| ADR-029 | Accepted by owner (2026-11-26) | Public links ("Publish to web"): administrators publish one report as a link anyone can open without signing in; hidden API client with grants on that report, URL secret stored as a hash, off by default, revocable, expiring, export off by default | Deliberate exception to CTX-08 recorded in [CONFLICT-029](CONFLICT-029-public-links.md); see [ADR-029](adr/ADR-029-public-links.md), ticket [TASK-028](TASK-028.md) |
| ADR-030 | Accepted by owner (2026-11-26) | IIS: production keeps refusing `TrustServerCertificate=True`; the web server trusts the SQL Server certificate instead (`HostNameInCertificate` when connecting by IP). Plain HTTP is an explicit opt-in, `Identity:AllowHttp` (refresh cookie not Secure on HTTP requests). Addendum 2026-11-27: CORS origins may be `http://` as well as `https://`, like embed origins, with a startup warning | Owner wants the IIS site to work on HTTP and HTTPS; risk of cleartext sign-in on HTTP accepted for trusted networks. See [ADR-030](adr/ADR-030-iis-sql-tls-and-http.md), [DEPLOYMENT_IIS.md](DEPLOYMENT_IIS.md) §3.1 and §4.3 |
| ADR-031 | Accepted by owner (2026-11-27) | User groups with four preset roles (Viewer, Report Creator, Data Engineer, Admin); effective access = direct grants ∪ enabled groups' grants (allow-only) through SQL views read by every grant check; per-source Use/Manage grants; editing a data source (alias and target fixed); simpler Data sources screen | Owner: the data source screen is cluttered and hard to use, edit is missing, and there are no group/user roles. Two tickets: [TASK-029](TASK-029.md) (data sources, in progress) then TASK-030 (groups and roles). See [ADR-031](adr/ADR-031-user-groups-roles-and-source-management.md) |
| ADR-032 | Accepted by owner (2026-11-27) | Managing many workspaces: platform administrator (CLI grant only, own token type, lifecycle without data access); create, rename and disable workspaces and their admins in Studio; workspace Admins add existing accounts by exact login; account-level actions on shared accounts need a platform administrator; public links per workspace, then embed/CORS origins per workspace | Owner: today only one workspace is manageable. Fixes a latent cross-workspace password-reset risk first ([TASK-031](TASK-031.md)), then the platform area ([TASK-032](TASK-032.md)). Owner accepted all seven recommended answers; see [ADR-032](adr/ADR-032-multi-workspace-management.md) |
| ADR-037 | Accepted by owner (2026-12-04) | Design-time cache of stored-procedure results: one table per result (`reporting_cache.t_<guid>`, dataset version + effective parameter values) in the tenant source database, built from the rolled-back read-only run and copied with the writer credential; 10-minute lifetime, 20 × 100,000 rows per source; registry `drp.ProcedureResultCache` in metadata; Studio shows "Data as of" with Refresh (`sourceCache: use / refresh`); viewers and exports stay live | Owner: designing on `BIReport_EmployeeMasterDataset` waits 7.5–8.5 s per change because every preview re-runs the procedure. Owner chose one table per result and a new schema, then took every recommended answer; the cache is opt-in per query (`sourceCache`). [TASK-037](TASK-037.md). See [ADR-037](adr/ADR-037-procedure-result-cache.md) |
| ADR-038 | Accepted by owner (2026-12-05) | React Aria Components 1.23.0 replace the Radix primitives behind the ADR-020 wrappers in `packages/react-sdk/src/ui/` (plus HelpMenu and the date-field popover); wrapper APIs, `--drp-*` theming and the embedding contract (no global CSS) are unchanged; `styles.css` state selectors move to React Aria's data attributes | Owner asked for a UI-library replacement that fits the tool's criteria after the 2026-12-05 deployed walkthrough (docs/ux/UX-009); Radix development has slowed, React Aria adds the strongest accessibility plus a path to keyboard drag & drop. See [ADR-038](adr/ADR-038-react-aria-components.md) |

## Open PO questions (safe default / not blocker to begin Sprint 0)

1. **Excel ownership & retention:** how long original XLSX files/snapshots kept? Default: private/quarantined uploads + immutable snapshots; policy TBD before production.
2. **Who grants access:** Customer Admin, DE or both? Default: DE authorizes dataset publication, Customer Admin can delegate within tenant subject to dataset grant boundaries.
3. **Row-level policy:** are there intra-customer departments/branches requiring row filter? Default: design server policy port now, exact policy editor deferred; do not ship datasets requiring unimplemented row policy.
4. **PDF fidelity:** is A4 basic print acceptable? Default: basic deterministic pagination + golden samples; no SSRS pixel parity.
5. **Host count for release:** minimum 1 working host demo for sprint; target 2 production product integrations before broad rollout.
6. **Reporting Studio hosting:** hosted centrally versus per-customer deployment? Default: central control plane/API with per-tenant SQL DBs; deployment alternative requires ADR.
7. **Target workload and quotas:** max dataset rows/import file size/concurrent queries? Default: conservative configurable limits; benchmark with representative pilot data before SLA approval.

## Proposed ADR template

```markdown
### ADR-XXX — Title
- Status: Proposed / Accepted / Superseded
- Context:
- Options considered:
- Decision:
- Tradeoffs:
- Security & data correctness impact:
- Required migrations / contract changes:
- Owner and date:
```

## Change control

### ADR-014 — SQL metadata and tenant routing foundation

Status: Proposed technical implementation, awaiting human review. The owner
requested TASK-004 explicitly. The implementation adds a versioned `drp` metadata
schema, SQL-backed identity/catalog grants, private source bindings and tenant
connection ports without changing public wire contracts. Migration apply is an
explicit operation; rollback refuses populated metadata. See
[ADR-014](adr/ADR-014-sql-metadata-routing.md), [operations](METADATA.md), and
[execution evidence](TASK-004-EXECUTION.md). This does not approve a production
migration, artifact persistence or deployment.

### ADR-027 — Remove Demo mode

- Status: **Accepted by the owner on 2026-11-25.**
- Context: DRP had two runtime paths. Demo mode (in-memory fixtures, a public
  development token, configuration-based enrollments and memberships, read-only
  fixture data sources) ran beside SQL metadata mode with JWT. Every feature,
  setting (`Authentication:Mode`, `Store:Mode`, `VITE_DRP_AUTH_MODE`) and test
  path existed twice, which doubled code, configuration and documentation.
- Options considered: keep both modes; keep Demo only for tests; remove Demo
  mode and port its tests to SQL; remove Demo mode and delete its tests.
- Decision:
  - The API always runs with SQL Server metadata (`DRP_Metadata`) and validated
    JWT authentication. The `Mode` keys no longer exist; any value is ignored.
    The API refuses to start without `Metadata:ConnectionString` and an HTTPS
    `Authentication:Issuer` plus `Authentication:Audience`.
  - Removed: the Demo store and demo data source admin, the development dataset
    catalog, demo authentication and its public token, the `Tenancy:Enrollments`
    / `Tenancy:Memberships` configuration fallback, `appsettings.Development.json`,
    the in-memory HR fixture, and Studio's demo identity.
  - Tests that ran on Demo were **deleted, not ported** (the owner's explicit
    choice): the HTTP part of the smoke suite and `HrSampleChecks`, the
    signed-JWT auth suite (`Reporting.AuthTests`, `npm run test:auth`) and all
    Playwright E2E (`tests/e2e`, `npm run test:e2e`).
- Tradeoffs / consequences:
  - No local run without a SQL Server. Local setup: [BUILD.md §6](BUILD.md#6-run-and-debug-in-an-ide).
  - HTTP, authentication and tenant-isolation behaviour is now tested only in
    the SQL suite (`backend/Reporting.SqlTests`), which needs a disposable SQL
    Server (CI starts one in Docker). On machines without one these checks are
    `NOT RUN`, never PASS.
  - Negative token cases that only the auth suite covered (malformed,
    unsigned, expired, altered, wrong issuer/audience/key, missing claims) are a
    coverage gap until rebuilt on SQL. There is no browser E2E suite.
- Required migrations / contract changes: no metadata migration. Contract enums
  narrowed: `admin-data-source-summary` `kind` is only `sqlServer` and
  `credential` is `configured | missing` (`developmentFixture` and
  `notRequired` removed). The API no longer returns 501 `capability_unavailable`;
  dataset and data source administration routes always exist. The HR sample
  dashboard moved to `database/samples/hr/hr-records-dashboard.json`.
- Supersedes: the read-only development fixture catalog part (Decision 6) of
  [ADR-021](adr/ADR-021-data-source-catalog-ui.md).
- Owner and date: the human owner, 2026-11-25. Evidence:
  [DEVELOPMENT_PROGRESS §23](DEVELOPMENT_PROGRESS.md).

### Initial source baseline correction — 2026-11-03

The owner explicitly authorized a new codebase after the audit found only docs.
ADR-013 in `docs/adr/` records the initial, unreleased v1 contracts and their
publication-concurrency refinement. ADR-012 specifies server-owned dataset pins
and retention; it remains Proposed pending human review. This records technical
implementation choices, not PO acceptance or production readiness.

- PO approves scope and user-facing behavior.
- Architect approves interface and migration strategy.
- Security reviewer approves auth/tenant and data exposure changes.
- DE validates business grain, measures and publish workflow.
- Compatibility-breaking changes always require a new contract version, migration/tests and an ADR.
