# UX-006 — Role-aware first-run onboarding, help and contextual hints

**Priority:** P0 · **Status:** Proposed · **Owner:** Frontend + PO · **Dependencies:** UX-002/004/005

## Goal

Role-aware first-run onboarding, help and contextual hints for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. DE onboarding guides approved source/Excel → validate → publish → grant.
2. Creator onboarding guides choose dataset → visual → preview → save/publish, no source management CTA.
3. Skip, resume, restart from Help, and nonblocking responsive overlay; keyboard/focus accessible.
4. No fake published datasets or tour step pointing to unavailable action.

## Required evidence

- First-login DE/Creator E2E tests
- Skip/restart tests
- Usability recording or NOT RUN

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
