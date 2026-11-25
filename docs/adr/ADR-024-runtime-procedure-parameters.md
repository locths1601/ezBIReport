# ADR-024 — Procedure parameters chosen by report viewers

- Status: **Accepted by the owner on 2026-11-22**. Request: "Người dùng sẽ chọn giá trị cho param nếu báo cáo đó được lấy từ proc -> exec proc theo thời gian thực để refresh lại data cho dashboard". Chosen option: "Thanh tham số chung cho dashboard".
- Date: 2026-11-22. Ticket: [TASK-024](../TASK-024.md). Follows [ADR-023](ADR-023-source-object-types.md), which fixed every procedure parameter at approval and listed viewer-chosen parameters as a follow-up.
- Context:
  - A stored procedure such as `dbo.rpt_TurnoverReportSts(@FromYear, @ToYear)` returns different data for different values.
  - Under ADR-023 the values are fixed when the object is approved, so a viewer who wants another period needs another approval and another dataset.

## Decision

1. **The Data Engineer chooses which parameters viewers may change**, per dataset draft:
   - Each chosen parameter gets a label people read, such as "Từ năm".
   - The value fixed at approval stays the **default**.
   - Parameters that are not chosen keep their fixed value and are never sent by clients.
   - The choice is part of the published dataset version, so it is immutable and covered by the schema hash.
2. **The published dataset definition lists these parameters**: `parameters: [{ name, label, dataType, defaultValue }]`. Data types are `string`, `integer`, `decimal` or `date`; dates use `yyyy-MM-dd`.
3. **Queries may carry values** in `parameters: [{ name, value }]`, at most 20:
   - On `/v1/query`, and on `/v1/artifacts/{id}/query` (and on export, in ADR-025).
   - Names must be parameters the dataset version declares (case-insensitive), each at most once. Values are text of at most 4,000 characters, without control characters, and must parse as the declared type.
   - Anything else is `400 invalid_query`.
   - Values are always bound as typed SQL parameters, never inlined (unchanged from ADR-023).
   - A parameter without a value uses its default.
4. **Execution:**
   - The procedure runs with the defaults overridden by the request's values.
   - Schema evidence is still checked against the approved defaults: a viewer's values change rows, not the shape.
   - ADR-023 amendment 2 batching groups only queries with the same effective values, so one dashboard refresh still runs the procedure once.
5. **Viewer UX (Studio preview and the published viewer):**
   - A dashboard or report whose datasets declare parameters shows **one parameter bar** above the visuals, with one input per parameter, typed by data type and starting from the default.
   - **Apply** re-runs every visual with the chosen values; **Reset** returns to the defaults.
   - Values are not saved in the artifact. Each viewer starts from the defaults.
6. **Contracts are additive:**
   - `dataset.v1.parameters`, `query.v1.parameters` and `execute-artifact.v1.parameters`.
   - `admin-draft-write.v1.parameters` (`name`, `label`).
   - `admin-approved-view-details.v1.parameters` (`name`, `dataType`, `value`) for procedure approvals.
   - Existing definitions, drafts and hashes are unchanged when no parameter is chosen.

## Consequences

- **Performance:**
  - A viewer can make the procedure read more data than the default does, for example a ten-year range.
  - The 100,000-row capture limit (`413`), the query timeout and the per-tenant concurrency limit still apply.
  - The Data Engineer decides which parameters are safe to expose.
- **Security:**
  - Parameter values are viewer input. They are bound and type-checked, and they only reach a procedure the DBA granted `EXECUTE` on.
  - The procedure itself must still treat them safely; dynamic SQL inside the procedure stays the DBA's responsibility, as in ADR-023.
- **Not in scope:**
  - Saving chosen values per dashboard or per user.
  - Lists of allowed values (drop-downs fed by a query).
  - Parameters on views and tables.
