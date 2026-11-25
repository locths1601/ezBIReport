# DRP Sprint 0 execution evidence

Date: 2026-11-03, Asia/Bangkok. No production deployment or customer DB access.

## Authorization, baseline and ownership

The original workspace contained 11 documentation files and no code or Git
repository. The owner explicitly authorized a new implementation after that
finding. The previous missing-source audit is preserved in TASK-001-EXECUTION.md;
it no longer describes the current working source tree.

Orchestrator owned root configuration, CI, integration/browser tests and ticket
status. Architect exclusively owned schemas, OpenAPI, C#/TS DTOs, examples,
contract tests and ADRs. Backend owned API/Core/Infrastructure and backend tests.
Frontend owned client/SDK/apps. Architect also reviewed backend/frontend read-only
and sent findings to their owners. No migrations or contracts had concurrent
editors. No repository/remote was supplied; no branch, commit, PR or push was
created. All changes remain local and available for human review.

## TASK-001 — Working baseline

Status: Review; local acceptance evidence available, human acceptance pending.

Files/modules changed:

- Root `package.json`, lockfile, `tsconfig.base.json`, `global.json`, solution,
  Vitest/Playwright configs, `.gitignore`, `.editorconfig`, `AGENTS.md`, README.
- `backend/Reporting.Api`, `Reporting.Core`, `Reporting.Infrastructure`,
  `Reporting.SmokeTests`: protected Development fixture API, validation, store
  ports, decimal query operations and artifact lifecycle tests.
- `packages/client`, `packages/react-sdk`, `apps/studio`, `apps/host-demo`:
  shared client/Studio/Viewer/library and two thin integration shells.
- `scripts/Verify.ps1`, `Test-StarterAvailability.ps1`, `.github/workflows/verify.yml`:
  real checks that fail on nonzero exit, replacing the original inventory-only CI.
- `tests/e2e`: browser lifecycle and HTTP parity orchestration.
- `requirements-dev.txt`, docs and ticket status.

Implemented baseline: sample dataset/fields, table preview, draft create/save,
revision conflict handling, publish/view, server dataset pins, publication version
precondition, report and KPI/bar/table dashboard presets. Both shells use the same
SDK. Tokens come from the host callback and are never stored by the SDK. No SQL or
connection strings are accepted from the browser.

Verified local evidence before the JWT step:

- `dotnet build backend/Reporting.Api/Reporting.Api.csproj --no-restore --verbosity minimal -m:1 -nr:false`:
  exit 0, zero warnings/errors after fixing two CS8604 nullable-flow build errors.
- `dotnet run --project backend/Reporting.SmokeTests --no-build --no-launch-profile`:
  exit 0, 97 checks. Actual Kestrel HTTP, totals 500, malformed/unknown JSON,
  guessed tenant B IDs, revision/publication conflicts and startup guards.
- `npm run typecheck`: exit 0, all five workspaces.
- `npm run build`: exit 0, contracts/client/SDK/Studio/host.
- `npm test`: exit 0, Vitest 5.1.0, 12 tests.
- `npm run test:e2e`: exit 0, initial two Chrome scenarios: report lifecycle plus
  same artifact in host; dashboard KPI 500 and region totals North 300/South 200.
- `pwsh -NoProfile -File scripts/Test-StarterAvailability.ps1`: exit 0 after the
  script was updated to the actual authorized source layout. This is inventory
  evidence only, not a product/security test.

Screenshots from the real Chrome run were opened and visually inspected:
`artifacts/screenshots/studio.png`, `host-report.png`, `dashboard.png`.
No overflow or broken loading/error UI was observed in these desktop captures.
Screenshots are local generated evidence, excluded from version control.

Acceptance:

- Verified API 5050, Studio 5173 and host 5174 commands are in README.
- All claimed checks were run or explicitly marked pending/blocked.
- Selection -> preview -> save -> publish -> view works in both modes.
- Non-Development demo auth/store startup is refused by tested guards.
- Greenfield initial contract is explicitly recorded in ADR-013; no existing
  deployed contract was silently replaced. No destructive migrations.

Security/limitations: baseline uses synthetic memory fixtures and public
Development identity; it cannot run a production data store. No drag-and-drop,
group/subtotal renderer, exports, Excel ingestion or SQL engine was claimed.
Next task: TASK-002 contract integrity, then TASK-003 validated tenant identity.

## TASK-002 — Contracts and dataset pinning

Status: Review; initial contracts implemented, pinning ADR awaits PO approval.

Files: `contracts/` (10 strict Draft 2020-12 schemas and OpenAPI 3.1),
`backend/Reporting.Contracts`, `packages/contracts`, `examples/` (11 positive and
6 attack fixtures), `tests/contracts`, `docs/CONTRACTS.md`,
`docs/adr/ADR-012-dataset-version-pinning.md`,
`docs/adr/ADR-013-initial-wire-contracts.md`.

Contracts use numeric schemaVersion 1, camelCase names, typed logical metadata
and strict unknown-property rejection. Public dataset DTOs exclude physical
source/column bindings and credentials. JSON Schema and TS use a report/dashboard
union; C# enforces the same shape through strict JSON and semantic validation.
Explicit null and omitted filter values remain distinct.

Published execution accepts component ID plus expectedPublishedVersion. All
component results must match that publication or fail with 409, avoiding mixed
metadata/results during concurrent republish. This refinement to the initial
unreleased wire is recorded openly in ADR-013 and regression tests.

ADR-012 proposes server-only immutable ArtifactVersionDependencies, atomic
publication, execution-time authorization, retention rules and no latest-version
fallback. It contains integration test specifications for version changes,
revocation, missing dependencies, concurrent publish and persistence rollback.
The fixture adapter demonstrates pins but keeps only the latest publication;
durable history and physical snapshot reproducibility are TASK-004/008 work.
No SQL schema or migration was introduced here.

Contract unit checks and live HTTP parity pass; counts and exact commands are
recorded in the final verification section.
No claim of ADR approval, durable pin persistence or pilot readiness is made.

Acceptance: all examples validate, attacks are rejected, DTO parity is documented
and real response parity passes. There are no known unresolved P0 wire mismatches
within the initial baseline. Publication design exists but human approval remains
outstanding. Fixture roundtrip tests alone were not used as HTTP parity evidence.
Next task: TASK-003, then reviewed SQL metadata persistence in TASK-004.

## TASK-003 — Authentication and tenant isolation

Status: Review; local implementation and security checks pass, human acceptance
pending. This is an identity foundation, not production deployment readiness.

Files changed: `backend/Reporting.Api/JwtConfiguration.cs`, `MembershipResolver.cs`,
`Program.cs` and API project dependency; `backend/Reporting.Core/Ports.cs`;
`backend/Reporting.Infrastructure/DemoStore.cs`; new `backend/Reporting.AuthTests`;
baseline test updates; `docs/AUTH.md`; root verification/CI wiring.

Implemented official Microsoft JwtBearer 10.0.14 with HTTPS issuer, configured
audience, RSA >=2048 public key or HTTPS OIDC discovery, RS256 algorithm allowlist,
signature, expiration/not-before and zero clock skew. Exactly one nonempty issuer,
subject, tenant and app claim is required. No private signing key is in the source
or application configuration. Auth tests generate ephemeral keys in memory.

Scoped RequestContext resolves tenant/app only after validated authentication and
server-owned membership/enrollment. The configuration adapter resolves grants on
every request; it does not trust roles or resource selectors from client input.
Store access enforces tenant/app composite keys plus explicit resource actions.
No default tenant or connection fallback exists. Removed grants/membership take
effect on the next request after trusted configuration updates. Demo identity is
not accepted in JWT mode; no demo/store adapter runs outside Development.

Automated evidence: **210 signed HTTP security checks pass**. Covers valid A/B,
anonymous/malformed/modified/unsigned/expired JWT, wrong issuer/audience/key,
future nbf, missing exp/claims, duplicate claims, unsupported RS512, missing
membership/app enrollment, unauthorized resource actions, tenant ID guessing on
resource routes, header/query/body overrides, grant/membership/app revocation,
and parallel context/query isolation. A has synthetic total 500, B has deliberately
different Private/Restricted rows totaling 2000; 20 concurrent A/B request flows
check both catalog identity and row totals. Same-valued fixtures were strengthened
so accidental wrong-tenant row routing cannot pass a totals comparison.

Error bodies use safe code/message/correlationId. Built-in request-start logging
that could reveal rejected URL query secrets is suppressed; captured Information
logs are checked for header tokens, query tokens, a secret probe and private key
material. External reverse-proxy/access-log redaction remains deployment work.

Acceptance: protected routes reject invalid identity; guessed B resources cannot
be read, mutated, published or executed by A; overrides cannot establish context;
non-Development demo startup is refused; signed positive and negative scenarios
pass; inspected logs contain no test access token or private key material.

Independent read-only reviewer found no unresolved P0/P1 implementation findings
in reviewed Sprint 0 scope after fixes. This is not a production penetration test.
Limits: configuration membership is not SQL persistence; no live IdP discovery
or rotation test, tenant SQL connection resolver, field/row policy or background
export exists. Production startup stays blocked until TASK-004 store wiring.
These checks prove fixture identity/resource isolation, not real database routing.
Next recommended task: TASK-004 metadata/membership persistence with reviewed
non-destructive migration, while ADR-012 remains pending human approval.

## Failures found and corrected or tracked

- Initial npm/Python requests failed with DNS ENOTFOUND/getaddrinfo inside the
  sandbox; approved network reruns installed dependencies successfully.
- Initial frontend typecheck failed on rendering an unknown error value as
  ReactNode; owner fixed the conditional and reran all frontend checks.
- Backend build failed on two CS8604 nullable flow errors in Validation.cs;
  validated guard annotations corrected the flow without suppressing warnings.
- Review found limit/operator/null/integer/sort-policy drift; validators were
  aligned with the initial wire and tested. Unbounded SQL was never implemented.
- Review found stale UI state on client switch and negative bar handling;
  ownership guards and signed table fallback were fixed with regressions.
- Review found publication GET/query race; expectedPublishedVersion was added to
  the initial wire, with 409/retry checks in client/server/schema tests.
- npm install initially reported 3 advisories, including 2 critical in the Vitest
  dependency tree. Vitest upgraded from 3 to 5.1.0; install then audited 0 known
  vulnerabilities. Frontend checks were repeated successfully after that change.
- Sandbox loopback requests and ASP.NET DataProtection key persistence were
  denied. Approved backend test reruns passed; no product guard was disabled.
- Two Vite processes started in the sandbox bound ports but did not respond to
  the external browser. Their owner stopped them. Elevated Playwright launched
  replacements and both browser scenarios passed. Test process cleanup is used.
- Contract review found POST create status 200 vs documented 201 and a publication
  error-code mismatch. Both were fixed; all 133 live HTTP parity checks pass.
- C# optional nullable fields initially could accept explicit null where schemas
  permitted only omission. Property-level converters now reject those inputs;
  explicit nullable filter values and publishedVersion retain their wire meaning.
- Security review found request-start logs could disclose rejected URL-query
  secrets. Category filtering and captured-log regressions now pass.
- `dotnet format whitespace DynamicReporting.slnx --no-restore --verbosity minimal`
  initially failed on sandbox named-pipe access. Approved rerun completed exit 0.

## Tooling and reproducibility

Observed: .NET SDK 10.0.102, Node v24.13.0, npm 11.6.2, Python 3.12.0,
PowerShell 7.6.5, Vite 7.3.7, Vitest 5.1.0, Playwright 1.64.1.
Use `npm ci`, the Python requirements and global.json from the source tree.
Current NuGet dependencies must restore before .NET checks. Local approvals for
network/loopback are environment constraints, not application authentication.

CI is configured but has not run on GitHub. There is no configured remote,
branch protection, deployment, production IdP or SQL test infrastructure.
OSS/IP/license review and production runtime patch policy remain release gates.

## Final integrated verification

Actual local commands and final results:

- `pwsh -NoProfile -File scripts/Verify.ps1`: **exit 0** after formatting. Runs
  availability, **8 Python schema tests**, API build with **0 warnings/errors**,
  **30 C# wire checks**, **97 smoke checks**, initial **170 auth checks**, all five
  workspace typechecks/builds and **12 frontend tests**. Authentication suite was
  subsequently strengthened with distinct A/B row results as described above.
- `dotnet run --project backend/Reporting.AuthTests --verbosity quiet`: **exit 0**,
  **210 checks**, after that last fixture/test enhancement.
- `dotnet run --project backend/Reporting.SmokeTests --no-restore --verbosity quiet`:
  **exit 0**, **97 checks**, regression after the same enhancement.
- `npm run test:e2e`: **exit 0**, **3 scenarios**, final updated binary: report
  lifecycle/embedded host, dashboard correctness, and actual HTTP schema/status/
  failure parity. The third invokes `tests/contracts/validate_http.py` and passes
  **133 checks**. Chrome page errors are checked in the report/host scenario.
- `npm audit --audit-level=high --fetch-retries=0 --fetch-timeout=10000`: **exit 0**,
  **0 known vulnerabilities** in the installed lockfile at this time.

Shell exit statuses distinguish checks from test cases: 210/97/30/133 are assertion
counts, not separate test methods. They are not summed as one coverage metric.
Hosted GitHub CI, clean hosted provisioning and real SQL integration are unrun.
There is no ESLint setup in this initial baseline; TS typecheck, .NET warnings as
errors and executable tests are the implemented checks. No lint run is claimed.

All three tickets are **Review**, not Done. TASK-001 local AC are demonstrated;
TASK-002 still needs human ADR approval; TASK-003 production operation remains
gated on durable metadata/data-source adapters. Human acceptance is outstanding.
