# TASK-004 — SQL Server metadata repository and tenant routing

- Epic: Catalog / Foundation; Priority: P0; Size: L
- Status: Review — implemented; 158 real SQL checks and baseline regressions pass locally. Human acceptance and hosted CI pending.
- Depends on: TASK-002/003 reviewed local foundation; owner explicitly requested
  TASK-004 implementation on 2026-11-03. Human acceptance/ADR-012 remain pending.
- Stories: US-DSET-03, US-SEC-01, US-SEC-02.
- Owners: Architect (migration/internal schema), Backend (SQL adapters),
  Orchestrator (Core ports/API composition), independent QA (integration tests).

## Scope and plan

1. Introduce additive, transactional, explicit SQL metadata migrations with a
   version/checksum ledger and a guarded rollback for empty metadata schemas.
2. Persist tenants/apps/enrollment, memberships, dataset grants, datasource secret
   references, dataset headers and immutable published dataset versions.
3. Add asynchronous catalog/membership ports and SQL adapters. Catalog only returns
   enabled, published, currently granted datasets within the authenticated tenant
   and application. No source bindings appear in customer DTOs.
4. Resolve tenant data connections from authorized published dataset metadata and
   server-owned secret references. Verify expected server/database; no default
   database, request-selected tenant/alias, shared mutable connection or business
   rows in metadata storage.
5. Wire explicit SqlServer mode with JWT and SQL membership. No automatic migration
   at API startup. Keep existing Development Demo mode and wire shape unchanged.
6. Test migration lifecycle, SQL repository behavior, revocation and A/B routing
   using isolated new local test databases, then run baseline/contract regressions.

## Acceptance criteria

- [x] Apply migration to a clean metadata DB; rerun is a no-op with verified ledger.
- [x] Migration is transactional; schema/version mismatch fails closed.
- [x] Document least-privilege runtime access, apply/rollback and backup procedure.
- [x] Rollback does not silently delete populated metadata or any tenant database.
- [x] SQL-backed membership/enrollment/grants take effect on the next request.
- [x] List/detail only return current published datasets authorized for tenant/app;
      drafts, disabled sources/tenants/apps, revoked grants and foreign IDs denied.
- [x] Internal binding and secret references never appear in tested public responses/logs.
- [x] A/B may share logical dataset IDs; each resolves its own tenant DB, never
      metadata DB, a fallback DB, or the other tenant's DB.
- [x] Missing/invalid secrets, wrong target, unsupported routing and unavailable
      metadata fail closed with safe errors, finite timeout and cancellation.
- [x] Real SQL integration tests plus existing smoke/auth/contracts/UI checks pass locally.

## Contracts, migrations and explicit non-goals

No public DTO/JSON Schema/TypeScript wire changes. Core ports and SQL DDL are
internal, documented in ADR-014. One migration owner only. API must not fall back
from SqlServer mode to demo storage or configuration membership.

SQL query compilation/execution (TASK-006), DE publish/discovery APIs (TASK-005),
Excel ingestion, persisted artifacts/pins/history (TASK-008), and user provisioning
are not included. SQL mode exposes catalog foundation; unavailable execution/
artifact capabilities return explicit structured not-implemented errors. Demo
mode keeps its existing runnable fixture experience.

No production deployment or migration against an existing customer database is
authorized. Test databases are newly created, uniquely named for this ticket;
cleanup/rollback may operate only on those owned resources.

## Evidence and handoff

Record exact commands/exits, migration and source files, positive and negative
tests, AC status, security review, unverified environment cases and next ticket in
TASK-004-EXECUTION.md. Do not mark Done without human acceptance.
