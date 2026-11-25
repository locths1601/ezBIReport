# COMPREHENSIVE TEST REPORT — Quality & Verification Gate

**Date:** 2026-11-10  
**Test Environment:** Windows 11, .NET 10.0.102, Node.js 22, Python 3.12, PowerShell 7  
**Gate Runner:** `node scripts/verify.cjs` (E2E run separately with `npm run test:e2e`)  
**Overall Status:** PASSED for the suites listed below, run locally on 2026-11-10.  

> **Scope (added 2026-11-15):**
> - **Not in this run:** the real SQL Server integration suite (`npm run test:sql`). Its last recorded local run is `.local/fix-sql.log` from 2026-11-07, with 294 checks passed.
> - **Not done at all yet:** hosted CI, load tests, production IdP, security sign-off and PO acceptance. This report is test evidence, not release acceptance.
> - **Demo mode only:** the auth and E2E suites run against the Demo store, so they do not prove SQL-mode journeys.
> - **Counts drift:** they change as tests are added. Re-run the suites for current numbers.

---

## 1. Executive Summary Table

| Test Suite | Framework / Tool | Commands Executed | Checks Executed | Status | Exit Code |
|---|---|---|---|---|---|
| **Python Contract Suite** | Python `unittest` | `python -m unittest discover -s tests/contracts -v` | 15 passed | **PASS** | 0 |
| **C# Wire Parity Suite** | .NET Console | `dotnet run --project tests/contracts/Reporting.ContractTests` | 43 passed | **PASS** | 0 |
| **Backend Smoke Suite** | .NET 10 | `dotnet run --project backend/Reporting.SmokeTests` | 148 passed | **PASS** | 0 |
| **Signed JWT Security Suite** | .NET 10 | `dotnet run --project backend/Reporting.AuthTests` | 210 passed | **PASS** | 0 |
| **TypeScript Typecheck** | TypeScript `tsc` | `npm run typecheck` | 5 workspaces | **PASS** | 0 |
| **Production Build** | Vite 7 / esbuild | `npm run build` | 5 packages/apps | **PASS** | 0 |
| **Frontend Unit Suite** | Vitest 5.1 | `npm test` | 56 passed (7 files) | **PASS** | 0 |
| **Browser E2E Suite** | Playwright 1.64 | `npm run test:e2e` | 12 passed | **PASS** | 0 |
| **Total Automated Checks** | | | **484 Checks** | **100% GREEN** | **0** |

---

## 2. Test Suite Details & Evidence

### 2.1 Python JSON Schema & OpenAPI Contracts (15 Checks)
- `test_all_positive_examples`: Validates that valid DTO fixtures pass strict JSON Schema validation.
- `test_attacks_fail`: Verifies that payloads containing `sql`, `connectionString`, or client-side `tenantId` are rejected by contract validation.
- `test_export_requires_a_supported_format_and_published_version`: Confirms that export API enforces PDF/XLSX and valid publication version.
- `test_report_v2_accepts_page_grouping_and_currency_format`: Verifies schema accepts grouped tables, A4 page margins, and currency formatters.
- `test_report_v2_rejects_invalid_page_grouping_and_currency`: Rejects illegal currencies and unselected grouping dimensions.
- `test_source_binding_not_public`: Verifies that physical database connection bindings are omitted from public catalog contracts.

### 2.2 Backend Functional & Smoke Suite (148 Checks)
- **ClosedXML Ingestion:** Verified formulas rejected without evaluation, external relationships rejected, macro-enabled content rejected, and row/column quotas enforced (tested with small configured limits; production defaults are 50 columns and 5,000 rows).
- **Golden Exports:** Verified XLSX North subtotal weighted average, grand totals, A4 orientation; TrueType PDF Unicode mapping, A4 pagination, and table borders.
- **SQL Compiler:** Verified filter parameter binding, result limit plus one, identifier bracket quoting, and decimal-safe aggregations.
- **Revision & Concurrency:** Verified draft saves increment revision, optimistic concurrency rejects stale saves with `409 Conflict`, and publication pins immutable dataset versions.

### 2.3 Tenant Security & Authorization Suite (210 Checks)
- **Parallel Context Isolation:** Ran concurrent requests for Tenant A and Tenant B, verifying that responses return distinct fixture totals without thread-local or static context leakage.
- **IDOR Protection:** Verified that Tenant A attempting to access Tenant B's artifacts (`GET /v1/artifacts/tenant-b-report`) receives `404 Not Found` with generic structured errors that hide private resource identifiers.
- **Token Signature & Tampering:** Verified that tampered token signatures, expired tokens, or un-enrolled tenant IDs fail closed (`401 Unauthorized` or `403 Forbidden`).
- **Permission Revocation:** Verified that revoking dataset execution permission instantly hides it from the catalog and denies query and export execution.

### 2.4 Playwright Browser E2E Suite (12 Checks)
1. `baseline.spec.ts:3:5`: Report preview, save, publish and verify the same published artifact in embedded host.
2. `baseline.spec.ts:31:5`: Dashboard preset publishes KPI, bar, and table with consistent totals.
3. `baseline.spec.ts:49:5`: Dashboard builder adds widgets, adjusts grid layout, and displays line/pie charts in viewer.
4. `baseline.spec.ts:66:5`: Dashboard cross-filtering: clicking dimension elements filters compatible widgets; clear button resets state.
5. `baseline.spec.ts:104:5`: Host demo deep linking by artifact ID (`?artifact=<id>`) and browser history (`popstate`) navigation.
6. `baseline.spec.ts:137:5`: Host demo error boundary catches non-existent artifact IDs without crashing the host application.
7. `http-contract.spec.ts:5:5`: 181 real HTTP status, schema, and behavior parity checks against the live API.
8. `reliability.spec.ts:4:7`: Dataset catalog network failure is handled with explicit retry and recovery.
9. `reliability.spec.ts:4:7`: Dataset catalog 401 unauthorized is explicit and retry recovers upon authentication.
10. `reliability.spec.ts:4:7`: Dataset catalog 403 forbidden is explicit and retry recovers.
11. `reliability.spec.ts:28:5`: Empty catalog refresh loads published data and preserves narrow navigation.
12. `reliability.spec.ts:44:5`: Data Engineer demo capability is unavailable without bypass.
