---
name: drp-ticket
description: Implement a DRP backlog ticket (docs/TASK-*.md) or feature end to end under the repo's AGENTS.md workflow. Use when asked to code, continue or finish a TASK, story (US-*), or next backlog item.
---

# DRP ticket workflow

The repo's operating contract is `docs/AGENTS.md` plus `rules/`. This skill is the run order; those files stay the source of truth. Talk to the owner in Vietnamese; code, identifiers, commits and contracts stay in English.

## 1. Lock context

Read, in this order, only what the ticket touches:

1. The ticket `docs/TASK-NNN.md` and its ADR in `docs/adr/`. No ticket file yet → find the row in `docs/BACKLOG.md` §2 and draft the ticket from `rules/templates/TASK_SPEC.md` for owner approval before coding.
2. The PRD story it cites (`docs/PRD.md`, IDs `US-*`) and the invariants in `rules/00_CONTEXT_LOCK.md` (CTX-01..10).
3. The latest state for that area: the matching section near the end of `docs/DEVELOPMENT_PROGRESS.md`. Docs describe intent; only code proves something exists (`rules/README.md` status levels: Specified ≠ Implemented ≠ Verified).
4. The current code, contracts and tests you will change.

Done when you can name: story ID, AC list, non-goals, files to touch, and any conflict between docs and code. A conflict with tenant isolation (CTX-03/04/08/09) **blocks** that path; write a Conflict Note (`rules/templates/CONTEXT_CONFLICT.md`) and ask.

## 2. State the plan

3–6 steps, assumptions, blockers, files, test strategy. Undecided product policy (quotas, retention, permission granularity, formats) goes to the owner as a question; deny-by-default is the temporary stance.

## 3. Build narrowly, tests alongside

- Touching a wire DTO, schema, OpenAPI path or TS type → use the `drp-contract-change` skill.
- Touching `database/migrations` → use the `drp-metadata-migration` skill.
- UI in `packages/react-sdk` / `apps/*` → use the `drp-ui-ux` skill (`api-sql` + `studio` / `host-demo` launchers).
- Each behaviour with data or security impact gets the happy path plus at least two negative tests. Where tests live: in-process backend checks in `backend/Reporting.SmokeTests`; HTTP, signed-JWT, tenant-isolation and real SQL checks in `backend/Reporting.SqlTests` (needs a disposable SQL Server, else NOT RUN); contract tests in `tests/contracts`; frontend `*.test.ts(x)` beside the source (Vitest). There is no browser E2E suite.

## 4. Verify and self-review

Run the `drp-verify` skill, then the `drp-tenant-security-review` skill over your diff. Every P0 finding is fixed before handoff.

## 5. Hand off

- Update the ticket file's AC checkboxes with the evidence source, add a dated section to `docs/DEVELOPMENT_PROGRESS.md`, and the one-paragraph status in `docs/BACKLOG.md`. Contract changes also land in `docs/CONTRACTS.md`.
- Report with the template in `docs/AGENTS.md` §7 (in Vietnamese): changes, commands + real results (PASS / FAIL / NOT RUN), AC met / not met, security negatives, risks, one next ticket.
- Status stops at "Ready for Review"; Done needs the human owner's acceptance.
