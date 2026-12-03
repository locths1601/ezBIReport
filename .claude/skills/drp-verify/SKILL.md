---
name: drp-verify
description: Run DRP's verification gate and report evidence as PASS / FAIL / NOT RUN. Use before handing off any code change, or when asked to test, check or verify the repo.
---

# DRP verification

## Run

1. Gate, from the repo root (PowerShell, run in the background; it takes minutes):
   `pwsh -NoProfile -File scripts/Verify.ps1`
   It stops at the first failure: availability script → Python contract tests → .NET build into `.local/verify-build/` → C# contract parity → smoke (in-process unit checks) → SQL suite (only with `DRP_SQL_TEST_ADMIN_CONNECTION` to a disposable SQL Server, else prints NOT RUN) → typecheck → build → Vitest.
   The SQL suite is the only place HTTP, auth and tenant isolation are tested; when it is NOT RUN, say that those are unverified. Never point it at the owner's shared SQL Server.
2. Previewable change (UI or SDK) → there is no browser E2E suite, so check it in the browser pane with the `.claude/launch.json` launchers (`api-sql` + `studio` or `host-demo`; sign in with a DRP account) and capture a screenshot as evidence.

Narrower loops while iterating: `npm run test:contracts`, `npm run test:backend`, `npm run test:sql` (disposable SQL Server only), `npx vitest run <path>`. They do not replace the gate before handoff.

## Gotchas

- `MSB3027` file lock: a running API holds its DLLs; the gate's separate output folder avoids it, a plain `dotnet build` does not.
- A failing check is investigated with root cause (`rules/04_BUG_FIX_RCA.md`); a test is never weakened, skipped or deleted to get green.

## Report

One line per check, with real counts from the output:

```text
Command: pwsh -NoProfile -File scripts/Verify.ps1
Result: PASS | FAIL | NOT RUN   Exit code: <n>
Evidence: Python contracts N, C# contracts N, smoke N, Vitest N (files); SQL: NOT RUN (no DRP_SQL_TEST_ADMIN_CONNECTION)
```

NOT RUN is never reported as PASS. Done when every applicable check above has a result line.
