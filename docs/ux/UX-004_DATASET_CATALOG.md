# UX-004 — Customer Dataset Catalog and field discovery

**Priority:** P0 · **Status:** Proposed · **Owner:** Frontend + Backend · **Dependencies:** TASK-004/005; UX-001

## Goal

Customer Dataset Catalog and field discovery for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Search and select only published/granted datasets with descriptions, grain, fields and version.
2. Support loading, real empty, no-grant, permission, timeout and schema error with next action.
3. Do not display physical SQL source/schema names or raw credentials.
4. Selecting dataset enters Report or Dashboard designer with stable version binding.

## Required evidence

- Screenshots desktop/narrow
- A11y keyboard tests
- Zero-grant/401/403/500 component tests

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
