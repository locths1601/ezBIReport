# TASK-010 — Published report PDF/XLSX export

**Status:** Partial implementation; isolated worker/storage remains a release blocker.  
**Dependencies:** TASK-006, TASK-008, TASK-009.  
**Scope:** Export published table reports only. Dashboard export and recurring jobs are excluded.

## Acceptance and implementation

- [x] Add an authenticated export contract accepting only `pdf` or `xlsx` and the expected published version; tenant, dataset, query and connection details are not client inputs.
- [x] Render report title, headers, grouped subtotal/grand total rows, selected formats and page settings from the immutable published definition and server-executed results.
- [x] Keep XLSX number/date values typed; omit internal average-count columns and compute weighted average totals.
- [x] Recheck published report readability and execute permission for every component through the existing artifact store. A failed component authorization prevents rendering the file.
- [x] Reject stale publications, unsupported report types, invalid formats, and query results marked `hasMore` rather than returning incomplete totals.
- [x] Return private, non-cacheable downloads; add viewer controls and structured error/retry feedback.
- [x] Add rendering golden checks and API auth, cross-tenant ID, stale-version, content-type and file-signature checks.
- [ ] Implement the backlog's isolated background worker, durable job status, private tenant-scoped file storage, download-time authorization and expiry/cleanup.
- [ ] Run SQL Server integration/revoked-grant tests and PO-approved golden samples.

## Current behavior and limitations

The endpoint is `POST /v1/artifacts/{id}/export`. It renders synchronously and
returns the bytes in the authenticated response; it does not create a temporary
file or downloadable URL, so URL ACL and expiry are not applicable to this
implementation. The server rechecks access during the published execution calls
and sends `Cache-Control: private, no-store` and
`X-Content-Type-Options: nosniff`.

The query service caps results at 500 rows. If `hasMore` is true, the export
returns `422 export_result_truncated`; users must filter the report. At most two
exports run concurrently per API process. PDF output embeds a server-installed
TrueType font only when its `OS/2.fsType` permits embedding. Configure
`DRP_PDF_FONT_FILE` or install Arial on Windows / DejaVu Sans or Liberation Sans
on Linux. No font file is bundled.

This synchronous implementation is a bounded first slice, not the isolated
worker/private storage design in `ARCHITECTURE.md` and the backlog. Do not mark
TASK-010 Done or treat the endpoint as production-ready until the unchecked
worker, SQL revocation, storage lifecycle and human acceptance gates pass.

## Verification

Run from the repository root:

```powershell
dotnet build backend\Reporting.SmokeTests\Reporting.SmokeTests.csproj --artifacts-path .local\task010-artifacts
dotnet .local\task010-artifacts\bin\Reporting.SmokeTests\debug\Reporting.SmokeTests.dll
python -m unittest discover -s tests\contracts -v
npm run typecheck
npm test -- --run
npm run build
dotnet list backend\Reporting.Rendering\Reporting.Rendering.csproj package --vulnerable --include-transitive
```

Latest local verification: build succeeded with 0 warnings/errors; smoke suite
passed 144 checks; contract tests passed 15 tests; frontend typecheck and
production build passed; frontend tests passed 37 tests; NuGet reported no
vulnerable renderer dependencies. The isolated SQL Server integration/revoked
grant suite was not run in this environment.

The report renderer uses ClosedXML (MIT). A PDFSharpCore option was rejected
because NuGet audit identified vulnerable transitive ImageSharp releases; the
PDF writer therefore uses a small in-repository TrueType/PDF implementation and
does not add that vulnerable dependency.
