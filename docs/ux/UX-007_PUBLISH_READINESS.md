# UX-007 — Draft/publish readiness and unsaved/conflict handling

**Priority:** P0 · **Status:** Proposed · **Owner:** Frontend + Backend · **Dependencies:** TASK-008/009/011; UX-005

## Goal

Draft/publish readiness and unsaved/conflict handling for the existing DRP current checkout. Do not rewrite product scope or create insecure demo shortcuts.

## Acceptance criteria

1. Show draft/dirty/saving/saved/published/version status distinctly.
2. Publish validates dataset version, required binding, query permission and artifact grant, with actionable checklist.
3. Unsaved navigation warns user; save conflict never silently overwrites another draft.
4. Forbidden/revoked/missing dataset blocks publish and export.

## Required evidence

- Artifact version tests
- Navigation conflict UI tests
- Permission/revoke negative tests

## Execution constraints

Read `AGENTS.md`, `PROJECT.md`, `PRD.md`, relevant `rules/*`, and `docs/ux/README.md`. Inspect current code/API/contracts before editing; any contract changes need designated owner and ADR. Provide real G0–G6 evidence; NOT RUN is not PASS.

## Non-goals

No arbitrary SQL for customer, no bypassing tenant grants, no silent schema changes, no unrelated UI rebrand or P1 visualization extensions.
