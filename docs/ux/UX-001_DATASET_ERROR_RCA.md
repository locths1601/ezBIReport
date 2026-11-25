# UX-001 — Diagnose blank dataset selector and generic request error

**Priority:** P0 · **Status:** Proposed · **Owner:** Backend + Frontend + QA · **Dependencies:** Current API and running environment

## Goal

Diagnose blank dataset selector and generic request error for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Identify exact failing endpoint/status and true root cause without inferring from screenshot.
2. Provide separate UI states for loading, zero published datasets, zero grants, 401, 403 and retryable failures.
3. Preserve draft and tenant-scoped cache isolation; never fallback to another tenant or silent demo data.
4. Add failing regression test before/alongside root fix and verify after.

## Required evidence

- Sanitized Network and backend correlation ID notes
- Regression and UI state tests
- Screenshot before/after or NOT RUN reason

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
