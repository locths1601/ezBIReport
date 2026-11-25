# TASK-003 — Production-ready validated tenant/application context

- **Epic:** Identity/Tenancy · **Priority:** P0 · **Size:** L
- **Owner Agent:** Backend · **Reviewer:** Security/QA
- **Depends on:** TASK-001; align claims with TASK-002 if needed
- **PRD links:** US-SEC-01, US-EMBED-01
- **Status:** Review — validated JWT, scoped server membership/enrollment/grants and 210 signed HTTP security checks pass locally. Production store and live external OIDC integration remain gated; see [Sprint evidence](SPRINT-0-EXECUTION.md). Human acceptance pending.

## Problem

Demo identity must never be trusted in production. Need verified token identity + tenant/app enrollment and a safe `RequestContext` before reading customer DBs.

## Scope

1. Implement production OIDC/JWT validation through configured issuer/audience/signing keys; no demo auth outside Development.
2. Resolve authorized tenant + application from validated claims and server-side membership/enrollment; reject header/query/body tenant overrides.
3. Provide a scoped `RequestContext` port to dataset/artifact/query use cases; require all execution to depend on it.
4. Add negative tests for missing/expired/wrong-issuer/wrong-audience/modified JWT, incorrect tenant/app membership, guessed resource IDs.
5. Ensure HTTP error responses do not reveal membership, secrets, source aliases; include request correlation IDs.

## Acceptance criteria

- [ ] All protected API endpoints reject anonymous/malformed/expired tokens.
- [ ] Tenant A identity cannot resolve or request Tenant B datasource even if URL/body contains B's IDs.
- [ ] No silent fallback to default tenant and no valid trusted context based only on `X-Tenant-Id`.
- [ ] Dev-only demo mode cannot boot with production environment configuration.
- [ ] One positive tenant/app signed token integration scenario works in test configuration; negative suite passes.
- [ ] Tokens and DB credential contents never appear in logs/test snapshots.

## Non-goals

- Customer user-provisioning UI, SCIM, delegated administration or row policy editor.

## Handoff

Deliver: auth config docs, new ports/tests, threat notes, required secret/environment configuration, QA reproduction for isolation tests.
