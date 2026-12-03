# Context Conflict / Decision Request — CONFLICT-029

- **What is conflicting or missing:** "Publish to web" shows tenant data to viewers with no identity. CTX-08 requires every request to carry a trusted identity resolved against server-side permissions.
- **Impacted task/story:** [TASK-028](TASK-028.md), [ADR-029](adr/ADR-029-public-links.md).
- **Files/lines/contracts checked:** `rules/00_CONTEXT_LOCK.md` (CTX-08), ADR-028 (option A rejected), `Program.cs` context middleware, `EmbedTokens.cs`, `SqlUserAdminService.ApiClients.cs`.
- **Why this is not a safe implementation assumption:** it removes viewer authentication for the shared report; it cannot be built without an explicit owner decision.
- **Impacts:** tenant isolation (data leaves the tenant boundary for anyone with the link); user behaviour (links can be forwarded).

| Option | User impact | Data/security impact | Migration/rollback | Recommendation |
|---|---|---|---|---|
| A. Keep out of scope | No public sharing | None | None | Safest |
| B. Public links as hidden API clients on one artifact, off by default, admin-only, revocable, expiring, locks enforced server-side (ADR-029) | Power BI-like sharing | Accepted exposure of one artifact's data per link; everything else stays behind identity | Migration 013 (down script); setting off stops all links | Chosen by owner |

- **Blocked scope (not all tasks):** none after the decision.
- **Safe work that may continue:** all of TASK-028.
- **Decision owner:** PO (repository owner).
- **Approval record / date:** 2026-11-26, owner in chat: "Làm nó luôn đi em" after the risks and design were explained.
- **ADR/PRD/task updates required:** ADR-029 (new), DECISIONS.md row, TASK-028, docs/AUTH.md, docs/METADATA.md.
