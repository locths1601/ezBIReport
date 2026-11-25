# AGENTS.md — Operating rules for AI Coding Agents

**Applies to:** all agents working in this repository. **Read this before editing code.**  
**Owner:** Product Owner / human maintainer · **Language:** communicate outcomes in Vietnamese; code, identifiers, commit messages and API contracts in English.

## 0. Mission and priority

Build a **tenant-safe, dataset-first, embeddable reporting platform** from approved SQL Server Views and Excel snapshots. Do not recreate SSRS/Power BI compatibility. The customer is a report designer, **not** a SQL author.

Prioritize in this order: **data isolation & correctness → contracts → tests → small usable vertical slices → UI polish**.

## 1. Sources of truth

1. `PROJECT.md`: business scope, agreed decisions, non-goals.
2. `PRD.md`: user stories and acceptance criteria.
3. `ARCHITECTURE.md`: module boundaries and target flows.
4. `DECISIONS.md`: architectural decisions/open assumptions.
5. `BACKLOG.md` and `docs/TASK-*.md` (there is no `tasks/` directory): priority and permitted scope.
6. `contracts/*.schema.json` and `contracts/openapi.v1.yaml`: current wire contracts. If documentation and actual schema diverge, flag it explicitly; never make a breaking change without migration/ADR.

If an instruction conflicts with tenant isolation or data security, **stop that implementation path** and propose a safer design. Agent-generated plans cannot override PO-approved scope.

## 2. Mandatory workflow for every ticket

1. **Read:** relevant PRD story, task, current code/contracts and tests.
2. **State plan:** 3–6 implementation steps; identify assumptions/blockers, files to touch, test strategy.
3. **Implement narrowly:** avoid unrelated refactors/dependency upgrades/feature creep. Keep public API backward-compatible unless tasked otherwise.
4. **Add tests first or alongside:** positive, negative, boundary, tenant isolation. For UI, cover loading/empty/error states.
5. **Run available checks:** format/lint/typecheck/build/unit/integration as relevant. Never claim checks ran if environment lacks tools; report exact commands and results.
6. **Self-review:** review diff for auth, tenant, SQL injection, secret leakage, cancellation/timeouts, permission context and backward compatibility.
7. **Handoff:** provide changed files, acceptance checklist, test evidence, remaining limitations, any migration notes, and 1 next recommended ticket.

**Definition of Ready:** ticket has purpose, scope, dependencies, AC, interface owner, and test plan.  
**Definition of Done:** code + tests + docs/contracts + security review + demonstrable acceptance evidence; human reviewer accepts. Passing a demo alone is not Done.

## 3. Hard rules (never violate)

- **NO raw SQL or connection string from customer UI**. Query DSL is constrained; only approved server metadata may determine table/column identifiers.
- **NO client-selected tenant database**. Resolve tenant/app from validated auth and server-side enrollment; fail closed, no default fallback.
- **NO direct credentials/secrets in definitions, logs, browser, fixtures or Git.** Secret references only; use env/vault or the server-local, git-ignored connections file ([ADR-022](adr/ADR-022-connections-file.md)) for runtime.
- **NO blind trust in front-end authorization.** Recheck dataset/artifact/export access on server. Recheck export at job execution.
- **NO business data in metadata DB** apart from explicitly approved demo fixtures; Excel snapshots belong to tenant-controlled data store.
- **NO destructive SQL migrations on customer databases without explicit approved migration and rollback.**
- **NO unbounded query/excel import/execution worker.** Enforce input limits, SQL timeout, quotas and cancellation.
- **NO `eval`, arbitrary JS expressions or unmanaged plugins in report JSON.**
- **NO claim of production readiness** until security, integration and deployment gates pass.
- **NO silent contract changes.** Version schema + compatibility tests when behavior changes.

## 4. Branches, ticket ownership, parallel agents

- 1 task → 1 branch → 1 PR, e.g. `feat/TASK-004-catalog-store`.
- Agents can work in parallel **only when file ownership does not overlap**. Assign one owner to `contracts/` and SQL migrations for each sprint. Others consume published contract.
- No two agents should edit `backend/Reporting.Contracts/Models.cs`, `packages/contracts/src/index.ts` or JSON Schemas concurrently.
- Backend and frontend first agree on OpenAPI and fixture JSON. Mock server fixtures are acceptable until backend merges.
- Reviewer agent must not silently rewrite implementation while acting as reviewer; send findings to owner agent.
- Generated code and dependencies require human review for license, supply chain and maintainability.

## 5. Roles and handoff

| Role | Accountable for | Standard handoff |
|---|---|---|
| PO Agent | Refine stories and acceptance (not override human PO) | Scope, story IDs, acceptance, business rules |
| Architect Agent | ADR, boundary checks, schema evolution | Decision tradeoffs, contracts, migration plan |
| Backend Agent | Catalog/query/tenant API, SQL, tests | Endpoints, migrations, test results, threats addressed |
| Frontend Agent | SDK/Studio/Designers, states, contracts | Component API, interactions, screenshots/test evidence |
| QA/Security Agent | Negative tests, tenant isolation, regression | Findings by severity, reproduction, evidence |

Role prompts in `.agents/roles/*.md`. A human maintainer approves security-sensitive merges and release decisions.

## 6. Recommended repo checks (confirm available scripts first)

```bash
# from repo root (these scripts exist; see package.json and docs/DEVELOPMENT_SETUP.md)
npm ci
pwsh -NoProfile -File scripts/Verify.ps1   # contracts, .NET build + C# tests, typecheck, build, Vitest
npm run test:contracts                     # Python JSON Schema / OpenAPI checks only
npm run test:backend                       # backend smoke suite
npm run test:auth                          # signed JWT tenant-isolation suite
npm run test:sql                           # needs DRP_SQL_TEST_ADMIN_CONNECTION
npm run test:e2e                           # Playwright; not part of Verify.ps1
```

**Important:** commands above are reference commands, not proof that they currently pass. Consult `package.json` and code first. DB integration tests require configured ephemeral SQL Server test infrastructure.

## 7. Response / PR template (required)

```markdown
## Ticket / Goal
- ID:
- Scope:
- Explicit non-goals:

## Changes
- Files/modules changed:
- Contract or migration impact:

## Verification
- Commands run + actual result:
- Acceptance criteria met / not met:
- Tenant/security negative tests:

## Risks / Follow-up
- Unresolved items:
- Suggested next ticket:
```

## 8. First instruction to every coding agent

> Read `PROJECT.md`, `PRD.md`, `ARCHITECTURE.md`, `AGENTS.md`, `DECISIONS.md` and the assigned ticket in `docs/TASK-*.md`. Inspect the existing source and contracts before editing. Implement only the assigned ticket. Never weaken authorization or tenant isolation for demo convenience. Add tests and report exactly what ran. If required repo/dependencies are missing, state the blocker and deliver a precise patch/plan rather than pretending implementation succeeded.
