# TASK-037 — Design-time cache of stored-procedure results

- **Decision:** [ADR-037](adr/ADR-037-procedure-result-cache.md), accepted by the owner 2026-12-04 with every recommended answer: 10 minutes fixed, Studio design only, the Excel import writer credential, 20 results × 100,000 rows per source, new schema `reporting_cache`.
- **Priority / status:** P1, **Ready for Review** (2026-12-04). Size: L. Owner: Backend + Frontend.
- **Depends on:** migration 019 applied to the metadata database together with the new build; per source, the DBA runs `database/tenant/reporting_cache.sql` and an Excel import writer is configured.

## Goal & user impact

As a **report designer** on a large stored-procedure dataset, each change I make in Studio (a field, a sort, a filter) shows in a fraction of a second instead of the 7.5–8.5 s procedure run, and I can see how old the data is and refresh it.

## In scope / Out of scope

**In:**

- **Migration 019:** `drp.ProcedureResultCache` registry, granted to `drp_runtime`, with a down script.
- **Tenant scripts:** `database/tenant/reporting_cache.sql` and `.down.sql` for the DBA.
- **Contracts (additive):** `query.v1.sourceCache` (`use` / `refresh`), `query-result.v1.dataAsOf`, in the four mirrors.
- **Server:** `SqlProcedureResultCache` (find, build with the writer, cleanup), `SqlQueryExecutor` use and build on `POST /v1/query` only, `ProcedureCacheCleanup` background job (expired every minute, orphans at start-up and hourly), `ProcedureCache:Enabled` switch, `reporting_cache` as a reserved schema.
- **Studio:** every design preview sends `sourceCache: "use"`; the canvas context bar shows "Data as of HH:mm · Refresh data" (EN/VI).

**Out:** caching for viewers, published artifacts and exports; scheduled or incremental refresh; caching views or tables; showing cache availability on the data source screen (ADR-037 D6, last bullet — next step).

## Acceptance Criteria

- [x] **AC-01 (build):** the first design query on a procedure dataset runs the procedure once, answers, and stores a 10-minute result; the procedure's own changes are still rolled back. *Evidence: SQL suite "a design query builds one 10-minute result…".*
- [x] **AC-02 (use):** later design queries with the same values are answered from the copy, labelled with `dataAsOf`. *SQL suite "a design query with use answers from the copy…".*
- [x] **AC-03 (refresh):** `refresh` builds a new result and retires the old one; Studio's Refresh data sends it. *SQL suite "refresh builds a new result…"; Vitest "labels a preview answered from the procedure cache…".*
- [x] **AC-04 (scope):** without `sourceCache`, and for artifacts (pinned version), the procedure runs live. *SQL suite, same check as AC-02.*
- [x] **AC-05 (fallback):** without the schema or writer, or with the cache table gone, queries run live and never fail. *SQL suite "without reporting_cache…", "a missing cache table…", "after the down script…".*
- [x] **AC-06 (isolation):** lookups use the token's tenant and app; another app's row is never read; cache tables can never be approved as sources; saved artifacts cannot store `sourceCache`. *SQL suite (other app, candidates, register 400); smoke checks.*
- [x] **AC-07 (limits & cleanup):** 100,000 rows (capture limit), 20 ready results per source, expiry drops tables and rows; only `t_` + 32 hex tables older than an hour are swept as orphans. *SQL suite "the cleanup job…"; smoke "the cleanup sweep recognises only its own table names".*
- [x] **AC-08 (DBA script):** refuses `dbo` and an unnamed writer, is re-runnable, gives the writer nothing outside `reporting_cache`; the down script removes only the schema and its owner. *SQL suite (four checks).*
- [ ] **AC-09 (speed):** measured on `BIReport_EmployeeMasterDataset` after the first build: 0.1–0.3 s per change. *Not measured: `ezhr-prd` has no writer and no `reporting_cache` yet (needs the DBA).*

## Interfaces & impact

- **Migration:** 019 (new table + grant). The API refuses to start on a metadata database still at 018: apply 019 with the build.
- **Contracts:** additive, optional fields.
- **Customer database:** writes only inside `reporting_cache`, after the DBA's script; bounded by 20 × 100,000 rows per source.
- **Rollback:** `019_procedure_cache.down.sql`; `reporting_cache.down.sql` per tenant database; or `ProcedureCache:Enabled=false`.

## Test plan / evidence

- Smoke: 9 new checks (table names, key, build batch shape, cache read SQL, contracts, validation, reserved schema).
- SQL suite on `.\SQLEXPRESS02`: 14 new checks in `ProcedureCacheChecks.cs`.
- Contract tests: `test_procedure_result_cache`.
- Vitest: Studio sends `use`, shows and clears "Data as of", Refresh sends `refresh`, saved definitions never carry it.

## Outcome

- Result: implemented; `node scripts/verify.cjs` exit 0 (contracts 37 + C# 118, smoke 303, SQL 733, Vitest 384). Browser walkthrough not done: the owner's metadata database is still at 018.
- Human acceptance:
