# DRP Studio UX Recovery & Delivery Pack

**Version:** 1.0 · **Date:** 2026-11-04 · **Owner:** Product Owner (proposal, pending human sign-off)

## Why this pack exists

A supplied screenshot shows an incomplete self-service journey: published dataset selector has no selected value; the report preview shows a generic empty state; an unhelpful request error appears; there is no visible field explorer, visualization toolbox, or first-run guidance. **A screenshot cannot establish whether an API, data source, or dataset exists in the deployed system.** Coding agents must diagnose the live workspace before changing runtime behavior.

## Product context (binding)

- DRP is an **open-source, reusable, embeddable/standalone** reporting platform.
- Main sources: **SQL Server** and Data Engineer-controlled **Excel imports**.
- Customer data is **one database per tenant**; metadata is in central SQL Server.
- **Data Engineer** registers/validates/publishes approved datasets and manages grants.
- **Customer** chooses approved datasets and designs basic paginated reports and BI dashboards; no SQL editor or source credentials.
- MVP balanced: report table/grouping/subtotal + PDF/XLSX; BI KPI/table/bar/line/pie + filters.
- Follow top-level `AGENTS.md`, `PROJECT.md`, `PRD.md`, `ARCHITECTURE.md` and `rules/*`. This package adds UX-specific acceptance conditions, **not a stealth architecture rewrite**.

## Read in this order

1. [01_SCREEN_AUDIT.md](01_SCREEN_AUDIT.md) — Observations vs. hypotheses; initial incident triage.
2. [02_INFORMATION_ARCHITECTURE.md](02_INFORMATION_ARCHITECTURE.md) — Roles, navigation, two golden journeys.
3. [03_SCREEN_BLUEPRINT.md](03_SCREEN_BLUEPRINT.md) — Screen compositions and interactions.
4. [04_VISUALIZATION_AND_TOOLTIPS.md](04_VISUALIZATION_AND_TOOLTIPS.md) — Visual palette and field/tooltip contracts.
5. [05_ONBOARDING.md](05_ONBOARDING.md) — First-use, contextual help, sample flows.
6. [06_UI_STATES_AND_COPY.md](06_UI_STATES_AND_COPY.md) — Loading/empty/error/permission/invalid state matrix.
7. [07_API_AND_DATA_DEPENDENCIES.md](07_API_AND_DATA_DEPENDENCIES.md) — Proposals that need backend contract review.
8. [08_DESIGN_SYSTEM_AND_ACCESSIBILITY.md](08_DESIGN_SYSTEM_AND_ACCESSIBILITY.md) — Design tokens and responsive/a11y bar.
9. [09_DELIVERY_BACKLOG.md](09_DELIVERY_BACKLOG.md) — Sliced agent-ready work, dependencies, priorities.
10. [10_QA_AND_PO_ACCEPTANCE.md](10_QA_AND_PO_ACCEPTANCE.md) — Demonstrable quality gates and E2E scenarios.
11. [AI_PROMPT_IMPLEMENT_UX.md](AI_PROMPT_IMPLEMENT_UX.md) — Paste into Coding Agent after opening the real repo.
12. [`tasks/`](tasks/) — Small assignable tickets, including acceptance tests.

## Golden test narratives

- **DE journey:** create/inspect tenant-scoped source alias → register approved SQL View OR import Excel → validate fields/grain → preview → publish immutable dataset version → grant.
- **Creator journey:** discover granted dataset → start Report or Dashboard → bind fields with tooltips → preview/filter → save draft → publish → view in Studio and host.
- **Negative journey:** empty catalog, expired session, missing grant, corrupt Excel, deleted field, failed query, stale request and cross-tenant ID must not yield misleading data.

## Delivery restrictions

- Do not start with cosmetic polish while the dataset request is failing. First find root cause and test it.
- Do not fabricate datasets or show demo data as real. Demo fixtures must be explicitly labeled **DEVELOPMENT DEMO**.
- Do not add SQL/raw query entry points to customer screens.
- Do not rename existing public SDK props/endpoints or add required parameters without a contract and compatibility review.
- Do not declare a UI ticket Done with screenshots only. Provide working behavior and evidence for loading, empty, error, permissions and a narrow embedded container.

## Scope note

All API routes, extra status values and UX copy in this pack are *proposals*. Compare with existing OpenAPI/C#/TypeScript contracts and file an ADR/contract task if they differ. Do not silently change established schemas.
