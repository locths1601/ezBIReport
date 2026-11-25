---
name: drp-verify
description: Run DRP's verification gate and report evidence as PASS / FAIL / NOT RUN. Use before handing off any code change, or when asked to test, check or verify the repo.
---

# DRP verification

## Run

1. Gate, from the repo root (PowerShell, run in the background; it takes minutes):
   `pwsh -NoProfile -File scripts/Verify.ps1`
   It stops at the first failure: availability script → Python contract tests → .NET build into `.local/verify-build/` → C# contract parity → smoke → signed-JWT auth → SQL suite (only with `DRP_SQL_TEST_ADMIN_CONNECTION`, else prints NOT RUN) → typecheck → build → Vitest.
2. UI or SDK change → also `npm run test:e2e`. Before it, stop any `api-sql` / `studio-jwt` launcher on 5050/5173: the suite needs the Demo API and Demo Studio, and `tests/e2e/global-setup.ts` fails fast naming the server to stop.
3. Previewable change → check it in the browser pane with the `.claude/launch.json` launchers and capture a screenshot as evidence.

Narrower loops while iterating: `npm run test:contracts`, `npm run test:backend`, `npm run test:auth`, `npx vitest run <path>`. They do not replace the gate before handoff.

## Gotchas

- `MSB3027` file lock: a running API holds its DLLs; the gate's separate output folder avoids it, a plain `dotnet build` does not.
- A failing check is investigated with root cause (`rules/04_BUG_FIX_RCA.md`); a test is never weakened, skipped or deleted to get green.

## Report

One line per check, with real counts from the output:

```text
Command: pwsh -NoProfile -File scripts/Verify.ps1
Result: PASS | FAIL | NOT RUN   Exit code: <n>
Evidence: Python contracts N, C# contracts N, smoke N, auth N, Vitest N (files); SQL: NOT RUN (no DRP_SQL_TEST_ADMIN_CONNECTION)
```

NOT RUN is never reported as PASS. Done when every applicable check above has a result line.
