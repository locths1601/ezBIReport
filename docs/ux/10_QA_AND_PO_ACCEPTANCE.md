# UX Quality Gates and PO Acceptance

## Execution proof — not self-declared completion

Each UX ticket must return: changed files, screenshot/recording for desktop and embedded, network/API behavior, tests *actually run*, negative paths, known gaps, G0–G6 status (PASS/FAIL/NOT RUN) and reviewer findings. A blocked check is **NOT RUN**, never PASS.

| Gate | Required proof |
|---|---|
| G0 — Context | PRD/architecture alignment; no unsupported SQL editor or connector creep |
| G1 — Build | repository-specific commands: typecheck/lint/build, actual output |
| G2 — Behavior | unit/component/E2E happy path + loading/empty/error test |
| G3 — Security/data | two-tenant denial, revoked grants, no credentials/raw SQL leakage, dataset version pin |
| G4 — UX | 1440×900, 1280×800, 960px embedded and 390px narrow; keyboard and focus test |
| G5 — Contract | OpenAPI/C#/TS parity; versioning/ADR if new endpoints or properties |
| G6 — Evidence | screenshots, logs without secrets, correlation IDs, reviewer sign-off |

## Mandatory end-to-end scenarios

### E2E-A — no published datasets

- As DE, see clear `No published datasets` and safe `Create dataset` path.
- As customer, see `No datasets available to you` and a correct request access/help action.
- Neither sees a blank selector plus unrelated generic error.

### E2E-B — publish from SQL and Excel

- DE validates and publishes both one approved SQL View dataset and one imported Excel snapshot; owner/grain/field roles visible.
- After grants, customer sees only granted versions; ungranted dataset is absent/403 on direct URL.

### E2E-C — self-service report

- Customer chooses dataset, adds Table, binds approved dimensions/measures, previews, groups one level, adds subtotal and saves.
- Publish blocked when required bindings missing. Published artifact renders with correct data and version.

### E2E-D — BI visualization

- Customer adds KPI, Bar and Table; tooltips describe requirements; incompatible fields show actionable validation.
- Filter + refresh show correct totals; stale async response cannot overwrite latest state.

### E2E-E — first-run guidance

- Two fresh users (DE and Creator) see different checklists; skip/restart works; keyboard-only task can reach first preview.
- Onboarding never asserts a dataset is available when API fails.

### E2E-F — error and permissions

- Simulate timeout, 401, 403, 404, bad schema and 500; show specific message and safe action, preserve drafts.
- Cross-tenant guessed IDs produce no data leak, no fallback; attempt logged without business rows.

### E2E-G — embedded parity

- Same published artifact opens in Standalone and embedded host with scoped user identity; typography/actions work in 960px and 390px containers.

## Bug RCA template (mandatory if request error is actual bug)

```text
Symptom:
Expected / Actual:
Reproduction path:
Failing request (endpoint / status / sanitized correlation ID):
Earliest incorrect boundary:
Root cause (evidence, not theory):
Blast radius and similar code paths:
Failing test before fix:
Minimal fix:
Test after fix:
Regression + security tests:
Known limitations:
```

## Usability pilot script

Give a first-time non-technical user a published test dataset and ask them to: (1) find Revenue by Region; (2) create a table and subtotal; (3) build KPI + Bar; (4) save and reopen; (5) locate Help. Do **not** coach them through the UI. Record time to first successful preview, blocked steps, tooltip discoverability, navigation slips and recovery attempts. Target from PROJECT.md: first published report ≤15 minutes on prepared fixture (pilot target, not automatic guarantee).

## PO release blockers

- Data from wrong tenant; unauthorized data or secrets exposed.
- Misleading totals/filters, stale data presented as fresh, dataset version silently swapped.
- Draft lost without warning or overwritten on save conflict.
- No way to finish an MVP report/dashboard with only approved dataset and documented permissions.
- Tool/visual not operable without mouse for critical workflow.
- Generic unhandled error prevents basic navigation/creation in normal states.
