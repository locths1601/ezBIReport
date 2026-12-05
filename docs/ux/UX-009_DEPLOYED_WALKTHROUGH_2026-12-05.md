# UX-009 — Walkthrough of the deployed server, 2026-12-05

- **Target:** the owner's server `http://103.98.160.48:9003/`, workspace `ezHR`, signed in as `Admin` (owner signed in).
- **Method:** built-in browser, 1440×900 and 390×844, Resource Timing for every network figure, Long Tasks observer in Studio. Read-only: nothing was saved, published, exported, revoked or deleted. A test report draft was built in Studio and discarded.
- **Caveat:** the browser pane was hidden during the run, so paint figures (FCP) may be inflated. Network and server timings are not affected.
- **Build on the server:** older than commit `5ec94ee`. The Studio bundle has no `sourceCache` / `dataAsOf`, so the ADR-037 cache is not deployed yet.

## 1. Measurements

| Action | Requests | Time | Notes |
|---|---|---|---|
| First load (sign-in → library) | JS 348 KB + 582 KB, CSS 123 KB + 4 KB | TTFB 74 ms, FCP ≈ 2.9 s | Nothing is compressed (`content-encoding` empty, transfer = body size). HTTP/1.1. |
| Open "Dashboard hồ sơ nhân sự" (10 visuals) | 1 artifact + 1 dataset + 10 `/artifacts/{id}/query` | 6 queries finish at ≈ 2.07 s, 4 at ≈ 3.8 s; ECharts 660 KB requested at 4.2 s | Two waves: the browser allows 6 HTTP/1.1 connections, and the batcher (60 ms window) runs the procedure once per wave. |
| Tick one department in the slicer | 9 queries | 1.7 s + 3.4 s | Same two waves; the procedure runs twice per filter change. |
| Studio: switch dataset / add a field | 1 `/v1/query` | 1.5–1.8 s each | Live procedure run on every change (no cache on this build). Client rendering is fine: no long task over 50 ms with 371–387 rows. |
| Admin screens (sources, datasets, users, API clients, links) | 1–2 calls | 110–180 ms | `/v1/datasets` and `/v1/admin/datasets` return ≈ 56 KB for 3 datasets (full field definitions in a list). |

## 2. Findings

Priority: **P0** blocks trust or security, **P1** hurts a main journey, **P2** polish.

### Security and trust

| # | P | Finding | Proposal |
|---|---|---|---|
| S1 | P0 | The site runs on plain HTTP on a public IP: the password, the refresh cookie and HR personal data travel in clear text. It also rules out HTTP/2. | Certificate + HTTPS binding in IIS, redirect 80 → 443, HSTS, `Secure` cookies. |
| S2 | P0 | Public link "A" on the HR dashboard (employee names table): no expiry, download allowed, active since 03/12. | Review the link; default expiry for new links; warn when a dataset holds personal data. |

### Performance

| # | P | Finding | Proposal |
|---|---|---|---|
| P1 | P1 | No response compression: ≈ 1.7 MB of JS/CSS (including ECharts) sent raw. IIS static compression does not apply because ASP.NET Core serves every file (`path="*"`). | `MapStaticAssets` with build-time `.br`/`.gz`, or `UseResponseCompression` for `/assets` and JSON. Expect ≈ 70 % less. |
| P2 | P1 | A dashboard costs two procedure runs (≈ 3.8 s) because of the 6-connection limit; a filter change costs two more (≈ 3.4 s). | HTTPS → HTTP/2 puts all queries in one wave (≈ 2 s). Better: one batch request per dashboard refresh, so the batcher always sees every visual. |
| P3 | P1 | Studio waits 1.5–1.8 s on every field, sort or filter change. | Deploy the ADR-037 build + migration 019; the DBA runs `reporting_cache.sql` on `ezHR9`; configure the Excel import writer for `ezHRDVN` (shown as "Not configured"). Target 0.1–0.3 s. |
| P4 | P2 | ECharts (660 KB) is requested only after the data arrives, which adds a serial wait. | Start `import('./echarts-setup')` when a dashboard opens, in parallel with the queries. |
| P5 | P2 | The library page fires a Studio `/v1/query` (Studio stays mounted while hidden), and dataset lists ship full field definitions. | Do not run previews while Studio is hidden; slim list DTOs (or `?fields=summary`). |
| P6 | P2 | Viewers always run the procedure live (ADR-037 covers design only). | Follow-up ADR: reuse the cached result for published dashboards within a short TTL per parameter set. |

### UI/UX

| # | P | Finding | Proposal |
|---|---|---|---|
| U1 | P1 | No URL routing: every screen is `/`. Reload goes back to the library, a dashboard cannot be bookmarked or shared by link, browser Back leaves the app. | Routes per screen (`/reports/{id}`, `/studio/{id}`, `/datasets/{id}`…). |
| U2 | P1 | All 128 display labels equal the source column (`EmployeeCode`, `DepartmentName`). Customers see raw names in table headers, tooltips ("Distinct count of EmployeeATID") and filter chips ("Filtered by DepartmentName: …"). | Suggest readable labels on approval (split camel case, Vietnamese dictionary), bulk label editing, and always show the label, never the field ID. |
| U3 | P1 | Two datasets named "BIReport_EmployeeMasterDataset" (IDs `a1`, `a2`) look identical in the Studio picker. | Unique names per workspace; show ID + description in the picker. |
| U4 | P1 | Studio picks the first date + first number on its own (AsOfDate + Sum of BirthDay = 5,736), and the dashboard then suggests a KPI "BirthDay 5,736". The report title keeps the old dataset name after switching. `BirthDay` is typed Number, so Sum is offered. | Start empty or suggest meaningful measures (a count of the key); no Sum on day/ID fields; rename an untouched title with the dataset. |
| U5 | P1 | With parameters that return 0 rows, the copy reads "Ask a data engineer whether data has been loaded". | Parameter-aware empty state: show the values used and suggest changing them. |
| U6 | P1 | The whole Studio page scrolls: the Report/Dashboard switch, Save draft and Publish scroll out of view. | Fixed app shell; only the panes scroll. **Fixed 2026-12-05 (dev build):** fixed Studio shell at 1025 px and wider, see DEVELOPMENT_PROGRESS §39. |
| U7 | P1 | The mouse wheel over a bar chart scrolls the chart's zoom, so the page cannot scroll past it. | Wheel zoom only with Ctrl/Shift; keep the slider. |
| U8 | P2 | Truncated axis labels ("Hợp đồng xác định thời…"), unexplained "—" categories (age group, contract, gender legend "3.4% —"). | Wider label area or wrap, full label in tooltip, "(Không có dữ liệu)" for null. |
| U9 | P2 | KPI cards: "For the selected dataset" under every number; 33.97 and 1.91 without units. | Hide the default subtitle; one decimal and a unit (tuổi, năm). **Partly fixed 2026-12-05:** the default caption is gone; units and decimals still open. |
| U10 | P2 | The slicer title disappears after a selection and stays gone after "Clear selection". | Keep the title row; put Clear beside it. **Not reproduced on the current build (2026-12-05).** |
| U11 | P2 | Datasets list overflows at 1440 px (Delete clipped, nested scrollbars). On 390 px the library's Open/Edit/Delete sit off screen and the name is not clickable; the header title shows "Rep…". | Responsive table → card list on narrow widths; make the name open the item; overflow menu for actions. |
| U12 | P2 | Breadcrumb stops at the section (viewer still says "Report library", source detail says "Data sources"). | Add the current item to the breadcrumb. |
| U13 | P2 | Dataset header "Published v1 · Revision 3" reads as a contradiction. | Explain: "Version 1 published · 3 saved edits". |
| U14 | P2 | Data source "Last test 29/11" is stale; "Excel import: Not configured" does not say it also blocks the design cache. | Periodic test or "test before use" hint; explain what the writer enables. |
| U15 | P2 | The language selector looks native and differs from other controls. | Use the shared `Select`. |
| U16 | P1 | Switching the UI language reloads the app and silently discards an unsaved Studio draft (no confirm; found 2026-12-05 on the dev build). | Route the language switch through the same unsaved-draft guard as New/Open/Hub. **Fixed 2026-12-05:** the switch re-renders in place, see §39. |

### What works well

- Sign-in, first-run guide (5 journeys) and Help count are clear.
- Report library, data source detail (Overview / Objects / Access / Activity), user access matrix and public link list are tidy and fast (≈ 150 ms).
- Dashboard cross-filter banner with "Clear filter" is visible and correct (387 → 65).
- Studio renders large previews without jank; mobile viewer stacks visuals in one column.

## 3. Not covered

Export PDF/Excel (file download), save/publish/delete flows, the Vietnamese UI, a full keyboard walkthrough and contrast checks. Running them needs the owner's go-ahead because they write data or download files.

## 4. Suggested order

1. S1 HTTPS (also fixes P2 partly), S2 public link review.
2. Deploy the current build (ADR-037) + migration 019 + DBA script + writer (P3), compression (P1).
3. U1 routing, U2 labels, U6 shell, U7 wheel trap.
4. Batch query per dashboard (P2), ECharts preload (P4), Studio defaults and empty states (U4, U5), remaining P2 polish.
