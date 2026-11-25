# TASK-005 — Dataset authoring and approved view discovery

- Status: In Progress; Priority: P0; Depends on: TASK-004 reviewed local foundation.
- Story: US-DSET-01, US-DSET-03. Owner requested implementation on 2026-11-03.
- Ownership: Architect exclusively owns additive admin contracts/migration 002;
  Backend owns admin SQL service; Frontend owns typed client/SDK manager/Studio tab;
  Orchestrator owns Core ports, API composition, real SQL tests and final review.

## Plan and acceptance

1. Add explicit versioned admin contracts and an additive 001 -> 002 migration;
   preserve 001 SQL bytes/history and existing customer contracts.
2. Add server-managed, tenant/app-scoped approved view registry and discover only
   actual schema-bound views from that registry. No arbitrary schema/SQL or
   connection strings from browsers, no business-row preview in this ticket.
3. Enforce separate SQL membership permissions for discover/manage/publish;
   customer tokens, forged JWT roles and foreign tenant/app IDs must fail closed.
4. Persist drafts with optimistic revision checks. Validate DE-declared grain,
   field IDs/types/aggregation rules and live schema; save invalidates validation.
5. Publish atomically creates immutable dataset version plus validation evidence
   and metadata-only audit. Reinspect source and reject schema drift, approval
   revocation, stale revisions, unvalidated or already-published drafts.
6. Provide shared SDK Data Engineer manager with loading/empty/error states,
   existing draft reload and save/validate/publish controls; test SQL lifecycle,
   races, rollback, tenant isolation, contracts and UI regressions.

## Required checks

- [ ] Migration 002 upgrades populated v1 without rewriting 001 or business rows;
      repeat apply is safe, schema/ledger drift fails, rollback refuses author data.
- [ ] Discovery returns only enabled tenant/app approved schema-bound SQL views;
      tables, synonyms, unsupported types, unregistered/foreign views rejected.
- [ ] Customer identities have no admin access; DE actions reauthorize current SQL
      membership/permissions and never widen read/query grants implicitly.
- [ ] Draft create/load/save/validate/publish works; legal grain/types/fields are
      required at validation, published source bindings stay private and immutable.
- [ ] Revision conflicts, schema drift, source/permission revoke and concurrent
      publish fail safely without half-publication or duplicate dataset versions.
- [ ] Metadata audit persists mutation subject/action/version context without rows,
      tokens, SQL text, credentials or source secrets.
- [ ] SDK manager matches contracts, rejects stale client responses and exposes
      errors/retry. Demo mode never provides a Data Engineer authentication bypass.
- [ ] Real SQL tests, contract tests, builds and relevant browser/unit regressions
      pass with actual commands/results recorded in TASK-005-EXECUTION.md.

## Boundaries and operational decisions

Customer contracts are unchanged. New admin routes use opaque approved-view and
draft IDs; admin field bindings reference discovered column tokens, not physical
SQL identifiers. Supported SQL types are strings, integer/decimal and SQL date;
unsupported/coercion-heavy types fail closed. Discovery reads metadata only.

Registry/DE permission assignment and consumer dataset grants remain trusted
operator actions, not new user-provisioning APIs. Creating/publishing a dataset
does not imply business-row read/query access. New dataset headers may be created
with drafts so operators can grant access before publication; unpublished data
stays absent from customer catalogs. SQL query engine is TASK-006; Excel is TASK-007;
artifact/pin/history persistence is TASK-008. No production migration/deploy or
destructive change to existing customer databases is authorized.

The SQL integration harness uses only newly generated exact-owned test databases.
Status becomes Review after demonstrated local AC, not Done without acceptance.
