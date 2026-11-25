# RULE-09 — CI & Quality-Gate Enforcement

**Owner:** QA/Platform/PO. Applies to every PR. Documents do not replace automated tests or independent review.

## PR gates

| Check | Evidence required | Notes |
|---|---|---|
| Contract | JSON Schema validation; C#/TS/OpenAPI parity | No silent breaking changes |
| Code | Actual lint/typecheck/build command, exit code | Confirm scripts really exist |
| Bug | Repro, failing test before fix, passing regression after fix | No symptom-only patch |
| Data/security | 2-tenant negative cases, permission, SQL, export review | Block merge on P0 failures |
| UI/UX | State matrix, desktop/narrow screenshots, keyboard review | If not run, mark NOT RUN |
| Integration | Studio/Embedded behavior; SQL/Excel when applicable | Demo is not production |
| Review | Independent QA + PO acceptance | AI cannot mark Done alone |

## CI rollout order

1. Source/build checks and existing contract validation (`tests/validate_contracts.py`, `npm run typecheck`, `npm run build`, `dotnet build` **only when available**).
2. Unit and regression tests; contract drift detection.
3. SQL Server integration with tenant A/B isolation, permissions, query edge cases.
4. Browser E2E, accessibility automation, screenshot baselines and manual keyboard QA.
5. Export golden tests, migration dry-run, dependency and security checks.

These are **target checks**. Do not claim CI implements them until verified in `.github/workflows` and execution logs.

## Anti-gaming

- Never skip/delete tests or weaken assertions to make CI green.
- Do not suppress warnings or use `|| true` without owner-approved, documented reasons.
- `NOT RUN` is not `PASS`. Demo fixtures do not count as production auth/tenant tests.
- Human review remains required for user task flow, data trust, copy quality and accessibility.
- Any reduction in P0 security/data gates requires explicit PO + Security approval; otherwise block.

Record all gates G0–G6 using [`PR_EVIDENCE.md`](templates/PR_EVIDENCE.md).
