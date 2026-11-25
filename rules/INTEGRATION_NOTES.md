# Integration Notes — DRP Guardrails v1.0

The standalone ZIP contains Markdown-only rules, templates and agent prompts. The integrated ZIP contains the previous starter repository plus this policy kit under `rules/`.

Changes outside `rules/`: root `AGENTS.md` gains mandatory references, root `README.md` gains an entry, and `prompts/START_BUILD.md` gains a preflight instruction. There are **no intended changes to .NET/React runtime logic, SQL DDL or JSON contracts**. This policy pack does not certify the starter as buildable or production-ready.

## Paste into any coding agent

> Read `AGENTS.md` and `rules/README.md` before editing. Check `rules/00_CONTEXT_LOCK.md` and `rules/01_EVIDENCE_AND_ASSUMPTIONS.md`, then task-specific rules. Every bug needs root cause and regression proof; every UI change needs UX states, keyboard and visual evidence. Report real G0–G6 results; `NOT RUN` is not `PASS`. Do only the assigned ticket.

Human PO must approve the policy; Architect/Security review security gates, UX owner reviews G4. Policies do not replace real testing or human review.
