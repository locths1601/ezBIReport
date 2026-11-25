# UX-005 — Report and BI Field Explorer, visualization palette and tooltips

**Priority:** P0 · **Status:** Proposed · **Owner:** Frontend Report + BI · **Dependencies:** TASK-006/008/009/011; UX-004

## Goal

Report and BI Field Explorer, visualization palette and tooltips for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Report palette Table/Title/Group/Subtotal; Dashboard palette KPI/Table/Bar/Line/Pie.
2. Visual tiles show names, accessible tooltips, required field slots and concrete disabled reasons.
3. Click-to-add, keyboard selection and optional drag-and-drop produce valid JSON definitions.
4. Preview shows authorized data or contextual error with preserved bindings; no stale response overwrite.

## Required evidence

- Typecheck/UI tests
- Binding validation tests
- Desktop/embedded/narrow screenshots

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
