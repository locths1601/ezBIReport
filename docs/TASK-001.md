# TASK-001 — Audit baseline starter repository and reproducible demo

- **Epic:** Foundation · **Priority:** P0 · **Size:** S
- **Owner Agent:** Architect / QA · **Reviewer:** Backend Lead
- **Depends on:** None
- **PRD links:** US-SEC-02, US-EMBED-01
- **Status:** Review — authorized greenfield baseline passes local build, smoke, frontend and browser checks; see [Sprint evidence](SPRINT-0-EXECUTION.md). Human acceptance and hosted CI remain pending.

## Problem

Previous starter claims certain demo flows and validation scripts but has not been built with installed .NET/npm packages in the authoring environment. Establish truthful build/test baseline before implementing production features.

## Scope

1. Inspect source tree, SDK scripts, `backend/Reporting.Api/Program.cs`, demo auth guard, sample data and existing CI.
2. Run available lint, JSON Schema validation, TS build, .NET build and smoke tests; record exact outputs (or blockers).
3. Correct only build-breaking/contract-breaking defects needed to run demo; avoid feature scope additions.
4. Document local setup + prerequisites and realistic test status; CI should fail on actual test failures.
5. Verify no production deployment inadvertently enables development identity or in-memory demo stores.

## Explicitly out of scope

- SQL Server catalog persistence, production OIDC, Excel importer, real export engine, drag/drop enhancements.

## Acceptance criteria

- [ ] Clear command list to run Studio (`localhost:5173`), host demo (`localhost:5174`) and API (`localhost:5050`).
- [ ] All claimed checks executed or marked blocked with reproducible reason; no fake green checkmarks.
- [ ] Demo selection → preview → save → publish → view succeeds using supported sample if runnable.
- [ ] API refuses to start in non-Development if demo auth remains enabled.
- [ ] Changes confined to baseline fix/docs/test, no new public contract fields without ADR.

## Test evidence

Include exact command, exit status, runtime version and relevant error excerpts (redact secrets), plus file diff and screenshots only if frontend actually runs.

## Handoff

Deliver: updated README/CI/files, test status table, known blockers, recommendation to launch TASK-002 and TASK-003.
