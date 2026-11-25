# UX-003 — DE dataset draft, validation, SQL/Excel publish and grants

**Priority:** P0 · **Status:** Proposed · **Owner:** Backend + DE Frontend · **Dependencies:** TASK-004/005/007; UX-002

## Goal

DE dataset draft, validation, SQL/Excel publish and grants for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Select approved SQL View or committed Excel snapshot; review fields, types, roles, grain, supported aggregations.
2. Bounded preview and server validation show actionable errors, including invalid schema.
3. Publishing creates immutable dataset version; grants determine customer visibility.
4. Customer cannot browse draft/ungranted or cross-tenant dataset.

## Required evidence

- SQL and Excel golden fixtures
- Version/publish tests
- Negative grant and cross-tenant tests

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
