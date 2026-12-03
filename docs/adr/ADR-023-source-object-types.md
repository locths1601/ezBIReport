# ADR-023 — Dataset source objects: view, table or stored procedure

- Status: **Accepted by the owner on 2026-11-19** ("đồng ý là connection sql server sẽ ko hiển thị lên FE/UI, nhưng các technical hoặc DA thì có thể chọn cách kết nối Dataset: View/Table/Store proc để lấy data lên").
- Date: 2026-11-19. Ticket: [TASK-023](../TASK-023.md). Builds on [ADR-015](ADR-015-dataset-authoring.md), [ADR-021](ADR-021-data-source-catalog-ui.md) and [ADR-022](ADR-022-connections-file.md).
- Context:
  - Until now a dataset could only read from an approved, schema-bound SQL Server view (or an Excel snapshot view).
  - Technical users and data analysts also keep report data in tables and stored procedures, and asked to pick the source object themselves.
  - Connections stay hidden from the browser (ADR-021/ADR-022).

## Decision

1. **Three object types** can be approved on the **Data sources** screen and used for datasets: `view`, `table` and `procedure`.
   - Approved objects keep living in `drp.ApprovedViews`.
   - Migration 009 adds `ObjectKind` (`View`, `Table` or `Procedure`, default `View`) and `ProcedureParametersJson`.
   - Both are immutable once a published dataset uses the object (trigger `TR_ApprovedViews_ImmutableTarget`).
2. **What the server lists** (names, column counts and parameter names only; never row data or definitions):
   - Non-system views and tables, and non-system stored procedures, in user schemas.
   - The source's reader login must already have `SELECT` (views and tables) or `EXECUTE` (procedures) on the object. **The DBA decides what is reachable by granting permissions to the reader login**; DRP never grants anything.
   - Views no longer have to be schema-bound. The published schema hash still includes the view definition, so any change is detected.
3. **Views and tables** are queried exactly like before:
   - The compiler emits `SELECT … FROM [schema].[object] WHERE … GROUP BY …`.
   - All filters, time grains, Top N, drill-down, limits and timeouts apply unchanged.
4. **Stored procedures** are executed, never pushed into SQL text:
   - **Result shape** comes from `sys.dm_exec_describe_first_result_set_for_object` at approval time, without executing the procedure.
   - **Not supported:** procedures whose shape cannot be described (temporary tables, dynamic SQL), procedures with `OUTPUT` or table-valued parameters, and procedures whose result has unsupported column types.
   - **Parameters:**
     - Each parameter gets a **fixed value** when the object is approved (string, integer, decimal or date). Values are bound as typed SQL parameters.
     - Parameter values chosen by report users are out of scope (follow-up).
   - **Execution:**
     - One batch: `CREATE TABLE #drp_source (…)` (column types come from the inspected integers, never from text).
     - Then `BEGIN TRAN; INSERT #drp_source EXEC [schema].[procedure] @p=@a…;`.
     - Then the normal compiled query over `#drp_source`.
     - Then `ROLLBACK`.
   - **Any data change the procedure makes is rolled back.** The connection is reset when it returns to the pool even if the batch stops early.
   - **More than 100,000 rows** stops the query with `413 query_result_too_large`.
   - Timeouts, the per-tenant concurrency limit and the result size limit are unchanged.
5. **Schema drift:**
   - Evidence: the published schema hash now also includes the object kind and, for procedures, the parameter types and fixed values.
   - Effect: changing a table's columns or a procedure's definition makes published datasets fail with `409 source_schema_changed` until a Data Engineer re-validates them. This is the same as for views today.
   - Existing view datasets keep their hash unchanged.
6. **Contracts are additive, and the paths stay as before** (`/view-candidates`, `/views`):
   - `admin-view-candidate` gains `objectType` and, for procedures, `parameters` (name and data type).
   - `admin-register-view` gains an optional `objectType` (default `view`) and `parameters` (name and fixed value).
   - The view items in `admin-data-source-details` gain `objectType`.

## Consequences

- **Rollback is not a security boundary.**
  - It does not undo work outside the database transaction: e-mail, linked servers, `xp_cmdshell`, sequences, or committed autonomous work through a loopback.
  - The DBA must grant `EXECUTE` only on **read-only** reporting procedures to the reader login.
  - The reader login must keep no write permission.
- Stored procedures cost more than views: every query runs the whole procedure and aggregates its result in `tempdb`. Prefer views or tables for large data.
- The Development demo stays read-only (its fixtures are views). The SQL path for tables and procedures is covered by SQL suite checks that need a disposable SQL Server; until those run, it is **not verified**.
- **Not in scope:**
  - Runtime parameters chosen by report users.
  - Multiple result sets.
  - Joins across objects.
  - Table-valued functions.
  - Writing to the source.

## Amendment 1 — procedures whose result cannot be described (2026-11-21)

- Status: **Accepted by the owner on 2026-11-21**. The owner chose "chạy thử khi duyệt" for `dbo.rpt_TurnoverReportSts`, which builds its result in a temporary table (`#tmp`) and returns error 11526 from `sys.dm_exec_describe_first_result_set_for_object`.
- **Change to decision 4:**
  - Procedures are still described from metadata first.
  - When SQL Server cannot describe the result (temporary tables, dynamic SQL), **approval alone** runs the procedure once:
    - with its fixed parameter values;
    - inside a transaction that is always rolled back;
    - with a 30-second time limit.
  - Only the first result set's column metadata is read. Rows never leave the server process, and nothing is logged.
- **Stored shape:**
  - The captured columns are stored in `drp.ApprovedViews.ProcedureResultJson` (migration 010).
  - They are immutable once a published dataset uses the object (trigger 51006).
  - Dataset validation, publishing and every query use the stored shape. The procedure is not run again to read its columns.
  - The shape is part of the schema hash, together with the procedure definition, so editing the procedure still stops published datasets with `409` until re-validation.
- **Types:**
  - `datetime`, `datetime2` and `smalldatetime` result columns are captured as `date` (the capture table keeps the calendar date only).
  - `bit` result columns (described or captured) are stored as `tinyint` 0/1 with logical type `integer` (owner request, 2026-12-03): `INSERT … EXEC` converts them implicitly and `SUM`/`AVG` work on `tinyint`. Views and tables still reject `bit`, because their queries read the column directly and SQL Server cannot aggregate `bit`.
  - Other types follow the existing allowlist. A column of any other type rejects the approval with a message naming the column.
- **Consequences:**
  - Approval now executes the procedure once, so the rollback caveats above apply at approval time too.
  - If the procedure's result columns change without its definition changing (for example a referenced table's column type changes), the stored shape can be stale. The query then fails with `503`, and a Data Engineer approves the procedure again.
- **Candidate list fixes found while testing against a real SQL Server (same date):**
  - Procedures with parameters were missing from the list. The parameter JSON from `FOR JSON` uses lower-case keys, and these were read case-sensitively.
  - The 500-object limit was shared by all object types, so tables hid procedures. It is now 2,000 per object type.
  - The approval panel has a search box.
  - `@drp/client` now sends `objectType` and `parameters` when approving a source object. Before this fix it silently dropped them.

## Amendment 2 — one procedure run for queries that arrive together (2026-11-22)

- Status: **Accepted by the owner on 2026-11-22** ("Làm ở đây" after the measurement below).
- **Problem, measured on the owner's SQL Server with "Dashboard nghỉ việc 2025–2026" (5 visuals on `dbo.rpt_TurnoverReportSts`):**
  - Every visual ran the procedure once.
  - The fifth simultaneous query was refused with `429 query_limit_exceeded` (4 per tenant).
  - The published viewer took about 5.9 s: `ExecutePublishedAsync` held a serializable transaction with `UPDLOCK` on the artifact during the tenant query, so the visuals of one dashboard ran one after another (DOCS-SYNC-2026-11-15 item 8).
- **Decision:**
  1. **Shared run (`ProcedureQueryBatcher`):**
     - Queries for the same procedure dataset are grouped when tenant, app, dataset version and published schema hash are equal.
     - The first query waits until no other has joined for 60 ms (at most 300 ms, at most 16 queries).
     - The batch then checks the source schema once and runs one SQL batch: capture the procedure into `#drp_source`, then each query's SELECT, then `ROLLBACK`.
     - Each query keeps its own parameters (`@q{n}_…`), its own result and its own error. A result that is too large fails only that query.
     - If SQL Server fails the shared batch, each query is retried on its own, except for a timeout or the row limit, which would fail the same way.
     - Nothing is cached after the batch.
  2. **Concurrency:**
     - A query now waits up to 10 s for a free slot instead of being refused at once. The limit of 4 concurrent queries per tenant is unchanged.
     - A query that joins a batch gives its slot back while it waits.
  3. **Published artifacts:**
     - Access, the published version and the dataset pins are read in one serializable transaction, which commits before the tenant query runs.
     - A published version and its pins are immutable, so no lock is needed during the query.
     - Saves and new publications no longer wait for running visuals.
- **Result on the owner's server:**
  - **Before:** 5 parallel queries ran the procedure 4 times, one query got 429, and they took ~1.7–1.8 s. Opening the dashboard took ~5.9 s.
  - **After:** 1 procedure run (DMV `sys.dm_exec_procedure_stats`), no 429, ~1.2 s. Opening the dashboard took ~1.7 s, measured 3 times.
  - The first request after an API start can still form 2 batches.
- **Consequences:**
  - Each procedure query waits at least 60 ms for others.
  - One SQL batch carries several queries, so the slowest query of a batch decides when all of them return.
  - Tables and views are not batched; they never ran a procedure.
- **Evidence:**
  - Smoke checks: parameter prefixes, one capture per batch, batcher grouping and limits, per-query errors, slot release.
  - SQL suite check "procedure queries sent together get their own results from one rolled-back run": written, **not run**.
