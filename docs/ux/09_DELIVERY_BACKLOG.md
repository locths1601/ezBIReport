# UX Recovery Backlog — Delivery Slices

**All issues newly scoped from screenshot are `Proposed`, not implemented.** Existing TASK-001..018 remain authoritative engineering dependencies. Use unique UX ticket IDs; do not renumber core backlog without PO sign-off.

| ID | Priority | Story / Outcome | Dependency | Owner | Demo acceptance |
|---|---|---|---|---|---|
| UX-001 | P0 | Diagnose generic dataset load failure; accurate loading/empty/error/retry | Current API, TASK-001/003 if applicable | Backend + Frontend + QA | User sees correct dataset state; regression test proves root cause |
| UX-002 | P0 | DE Data Source list/details + connection health (safe aliases) | TASK-003,004/005 | Backend + DE Frontend | DE can see/test authorized alias; customer cannot |
| UX-003 | P0 | DE Dataset create/validate/publish/grant journey (SQL + Excel paths) | TASK-004,005,007 | Backend + DE Frontend | Published v1 appears in customer catalog only after grant |
| UX-004 | P0 | Customer Dataset Catalog + field metadata + role-aware empty state | TASK-004,005 and UX-001 | Frontend + Backend | Customer selects granted dataset; no SQL details exposed |
| UX-005 | P0 | Designer workspace with Field Explorer, accessible visual/tool palette, property inspector | TASK-006,008,009,011, UX-004 | Frontend Report/BI | Creator binds fields and previews both types |
| UX-006 | P0 | First-run onboarding for DE and creator, contextual hints | UX-002/004/005 | Frontend + PO | Both first-run journeys complete; skip/replay works |
| UX-007 | P0 | Save/Publish readiness, state feedback, no silent data loss | TASK-008/009/011 | Frontend + Backend | Valid publish; incomplete blocked with exact reasons |
| UX-008 | P0 | E2E accessibility/responsive/embedded UX and negative QA | UX-001..007, TASK-013/014 | QA + UX reviewer | Gate matrix with actual evidence, no critical blockers |
| UX-009 | P1 | Visual polish, theming, microinteractions and advanced first-run examples | UX-005..008 | Frontend UX | Design token consistency without regression |

## UX rollout order

**Wave A: unblock** — UX-001 first; add role-aware catalog UX-004 in parallel only if API fixtures/contracts are stable.

**Wave B: trusted data** — UX-002 and UX-003 based on backend publisher; do not merely design forms that cannot publish.

**Wave C: self-service** — UX-005, UX-007; publish only when dataset pin, query and permissions work.

**Wave D: adoption / proof** — UX-006 then UX-008; onboarding references real paths, not fictitious buttons.

## MVP release criteria for this UX change

1. Data Engineer can register/view a permitted alias and publish SQL and Excel datasets on test tenant, without exposing secrets.
2. Creator sees granted dataset with helpful metadata and can build one report table + grouping + subtotal, and one dashboard with KPI/bar/table.
3. No generic `Unable to complete this request` for known cases; messages have context/recovery and correlation ID when available.
4. Creator has discoverable toolbox + field binding with keyboard, hover/focus tips, compatible visual recommendations.
5. First-run guide is role-specific, skippable/resumable/restartable, and improves path to first preview rather than covering it.
6. Save/Publish indicate unsaved/draft/published/version/blocked/permission accurately; no silent draft loss.
7. Both Standalone and Embedded host use same components; multi-tenant negative tests pass.
8. QA artifacts show desktop/narrow view, network/error cases, a11y and manual usability with a first-time test user.

## Out of scope of this UX work

- DAX, RDL/PBIX import, SSRS full Matrix/Tablix, customer SQL editor, customer-created joins, arbitrarily sourced live Excel sheets, report chart designer beyond signed MVP, custom visualization plugins.
