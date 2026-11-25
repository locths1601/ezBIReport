# UX-002 — DE Data Source Catalog and safe alias health

**Priority:** P0 · **Status:** Implemented 2026-11-19 by [TASK-021](../TASK-021.md) / [ADR-021](../adr/ADR-021-data-source-catalog-ui.md), in review (SQL suite not run) · **Owner:** Backend + DE Frontend · **Dependencies:** TASK-003, TASK-004/005

## Goal

DE Data Source Catalog and safe alias health for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Only authorized DE/Operator roles can view safe source alias metadata by tenant.
2. List/search/status/test connection with sanitized errors; never render credentials or raw connection string.
3. Excel import is separate flow with upload validation, not a live spreadsheet query.
4. Customer endpoint access returns 403 and customer nav does not show management entry.

## Required evidence

- Permission test 2 tenants
- Happy/empty/error screenshots
- API contract review or ADR

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
