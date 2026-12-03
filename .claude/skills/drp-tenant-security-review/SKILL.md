---
name: drp-tenant-security-review
description: Review a DRP diff for tenant isolation, authorization, SQL injection, secret leakage and export safety. Use after implementing any backend, query, export, auth or SDK change, and when asked for a security review.
---

# DRP tenant security review

Full rules: `rules/03_DATA_CONTRACT_SECURITY.md`. A finding below is **P0** (blocks handoff) unless marked otherwise. Apply every check to every changed file; record each as OK, finding, or N/A with the reason.

## Checks

1. **Tenant source.** Tenant, app and user come only from the validated token plus server-side membership/enrollment. No header, query string, body field or definition selects a tenant, database, server or connection; missing context fails closed with no default tenant.
2. **Grants on every path.** Dataset, artifact, query, preview and export each re-check grants on the server at execution time (export re-checks again at run). API-client tokens reach only routes whose scope they hold; people-only routes refuse them (`insufficient_scope`).
3. **SQL.** Identifiers come only from approved published metadata and are quoted; every value is a parameter; operator, type, aggregation and sort are validated; row limit, timeout and cancellation apply. No string-built SQL from request data.
4. **Non-disclosure.** Wrong tenant, unknown ID and no grant look alike (controlled 403/404). Errors carry a code, safe message and correlation ID; never SQL text, schema names, stack traces or connection details.
5. **Secrets and logs.** No token, password, hash, refresh token, connection string, SQL parameter value or business row in logs, audit, responses, fixtures or Git. Secrets travel as references (`env:DRP_SOURCE_*`, `connections.json`, which is git-ignored).
6. **Pinning and immutability.** Published artifacts execute against their pinned dataset version; published datasets and artifacts are never mutated in place; drafts save with optimistic revision.
7. **Inputs bounded.** Size, count and length limits on uploads, arrays, snapshots and strings; Excel never executes formulas or macros; exported strings are formula-injection neutralised.
8. **Frontend.** The SDK keeps tokens in memory (no localStorage/sessionStorage); stale responses are discarded (AbortController / generation counter); client-side hiding is convenience only, the server still refuses.
9. **Caches and background work** key on tenant, dataset version and effective permissions.

## Negative tests

Each relevant risk has a test: other tenant's guessed ID, forged tenant header, revoked or unpublished grant, injected field/operator, over-limit input, revoked export right before execution, stale response. Two-tenant and signed-JWT cases go in `backend/Reporting.SqlTests` (the only HTTP/auth suite; NOT RUN without a disposable SQL Server, so report them as unverified then).

Done when every check has a recorded result and each finding is fixed or reported with severity and a reproduction. For a deeper independent pass, run the review with a fresh subagent using `rules/prompts/INDEPENDENT_REVIEW_AGENT.md`, giving it the diff rather than your conclusions.
