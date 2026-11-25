# UX-008 — Independent UX, accessibility, error and embedded parity review

**Priority:** P0 · **Status:** Proposed · **Owner:** QA/Security + UX Reviewer · **Dependencies:** UX-001..007; TASK-013/014

## Goal

Independent UX, accessibility, error and embedded parity review for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Execute two golden journeys plus zero-dataset/zero-grant/permission/error journey.
2. Keyboard/tooltip/focus and accessible chart tabular fallback checked.
3. Verify 1440x900, 1280x800, 960px embedded, 390px narrow against approved flow.
4. No false PASS: record actual test commands, screenshots and unresolved blockers.

## Required evidence

- G0-G6 report
- Sanitized screenshots/videos
- PO acceptance notes

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
