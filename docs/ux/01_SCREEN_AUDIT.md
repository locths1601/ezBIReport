# Screenshot Audit — Current Reporting Studio

**Evidence:** user-supplied browser screenshot (2026-11-04); observations below reflect **visible UI only**, not a confirmed audit of source code or backend state.

## Confirmed from the screenshot

| ID | Visible observation | Consequence | Severity |
|---|---|---|---|
| O-01 | Sidebar offers Reporting Studio and Data Engineer, but lacks visible Data Sources, Dataset Catalog and My Reports navigation. | Users do not see a clear setup/progression path. | P0 UX |
| O-02 | 'Published dataset' select is blank; there is no visible label indicating loading, no published datasets or failed load. | Customers cannot understand or recover from being blocked. | P0 UX |
| O-03 | Report/Dashboard switch exists, but the center pane shows a largely static 'Sales overview' page and blank data preview. | The designer's editable controls, field binding and outcome are unclear. | P0 UX |
| O-04 | Generic error: 'We couldn't complete that request / Unable to complete this request / Try again'. | No useful root cause or corrective action is visible. | P0 UX |
| O-05 | 'Save draft' / 'Publish report' are shown even without a configured dataset, with no visible readiness checklist or actionable reason. | Misleading affordances or disabled-state uncertainty. | P1 UX |
| O-06 | No visible Field Explorer, visualization toolbox, property inspector, tooltips or onboarding. | First-time customers do not know how to build a real report. | P0 UX |
| O-07 | Several labels and captions appear very small/light; large white space dominates, especially in preview. | Scanability and accessibility require testing. | P1 UX |

## NOT confirmed by screenshot

- Whether `/v1/datasets` or equivalent API actually exists or fails.
- Whether no published dataset exists, or a tenant/permission/filter is hiding it.
- Whether Save/Publish buttons are clickable, correctly disabled or implemented.
- Whether tooltip/onboarding components exist but are hidden, permission-gated or route-specific.
- Whether the screenshot branch equals the previous starter repository. The visual branding differs from the earlier generic DRP demo, so **inspect the developer's current checkout**.

## Diagnostic order BEFORE redesign

1. Reproduce in browser with a clean development session. Capture the selected tenant, app scope, active role, requested route and timestamp (do not expose access tokens).
2. Inspect browser Network requests for dataset catalog, status code, response shape, request correlation ID, CORS, and 401/403/404/5xx. Inspect server logs by correlation ID (sanitized).
3. Check `development demo` seed status, tenant association, grant filters, publish state and data-source routing. Avoid a fallback to another tenant or fake dataset.
4. Separate **no datasets have been published** from **no datasets granted**, **session expired** and **service unavailable**; these require different UI states.
5. Add regression test that reproduces the actual failure. Fix its root cause and retest both API and UI recovery.
6. Only then develop field panel/toolbox/onboarding using available contract data. Use controlled mock fixtures for parallel UI work, clearly labeled as mocks.

## UX outcome target

A new user must always understand: **Where am I? What do I need first? What can I do now? What is blocking me? How do I recover?**
