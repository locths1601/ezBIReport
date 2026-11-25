# Studio reliability and data-engineering execution

Date: 2026-11-04, Asia/Bangkok. Status: In Progress.

The owner supplied the master build/improvement prompt while TASK-005 was in
progress. Its first implementation unit is catalog reliability plus the existing
dataset-authoring slice. The repository has no `docs/ux/` directory; there is a
UX blueprint ZIP and `docs/prompt/AI_PROMPT_IMPLEMENT_UX.md`. Missing Markdown UX
documents are not treated as implemented functionality.

## Findings and root causes

- Failed dataset requests shared the same empty selector presentation as a
  successful empty catalog. A successful empty catalog had no refresh action.
  The original tests covered fixture success and generic errors, without these
  two distinctions. The frontend owner reproduced both with failing tests before
  changing rendering and recovery behavior.
- Standalone Studio supplied the public development marker `drp-demo` for every
  request. SQL mode correctly requires a signed JWT and rejects that marker.
  This is an authentication integration gap, not permission to weaken the API.
- The dataset authoring implementation existed but had not yet passed real SQL
  lifecycle verification. Draft JSON Schema and runtime validation disagreed
  about incomplete drafts. The new admin contract now explicitly permits empty
  name/grain/field selections while retaining strict individual field shapes.
- Independent backend review found that tenant-global dataset IDs needed an
  application ownership guard in authoring. Create and publish now lock and
  verify authoring provenance; another app's drafts/versions and legacy datasets
  without authoring provenance fail closed.

## Current implementation boundaries

Data Engineer draft management shares one React SDK component between Studio and
embedded hosts. Approved views, source credentials and permission assignments are
still provisioned by trusted operators; TASK-005 does not present fake source
creation, connection-test, Excel import or access-management buttons.

SQL-mode `/v1/query` is implemented by TASK-006, but that is not evidence of an
end-to-end Studio SQL journey: the sample shells still use Demo auth, while a
real SQL host must provide JWT and server-side metadata/source configuration.
SQL-mode durable artifact persistence and history are implemented in TASK-008.
The existing Development report/dashboard flow still uses labeled synthetic
fixtures; its successful browser tests are not evidence of SQL execution or
durable history. PDF/XLSX, Excel
import, full visual toolbox, grid editing and cross-filtering remain incomplete.

The master prompt mentions tables as possible sources; approved PROJECT/PRD and
the assigned TASK-005 restrict this slice to server-approved schema-bound views.
The implementation keeps this tighter boundary, without introducing arbitrary
table/SQL selection through the browser.

## Verification records

Final commands, browser states and screenshots are recorded in
`UX-RELIABILITY-EXECUTION.md` and `TASK-005-EXECUTION.md` when actually executed.
No production deployment, customer database migration, Git commit or hosted CI
run is implied. The workspace currently has no Git repository or configured
remote; branch/PR identifiers cannot be supplied.

## Dependency order

Finish Task 6 SQL integration and runtime-permission review in a configured
environment. Then TASK-007 owns Excel import, TASK-008 durable report
definitions/pins, and TASK-009/011 the full report and dashboard designers.
Source registration/access-provisioning APIs need their own reviewed additive
contracts and operator-secret model before UI expansion.
