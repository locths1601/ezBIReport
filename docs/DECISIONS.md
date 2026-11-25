# DECISIONS.md — Architecture Decisions & PO Assumptions

**Convention:** `Accepted` is a decision from project conversation; `Proposed` is a reasonable default until the human PO explicitly changes it. Agents must not treat `Proposed` as authority to expand scope or change contracts without an ADR.

## Accepted decisions

| ADR | Status | Decision | Rationale / consequences |
|---|---|---|---|
| ADR-001 | Accepted | SQL Server + Excel are the two primary sources | Small curated connector surface; Excel via typed SQL snapshots |
| ADR-002 | Accepted | DE owns dataset publication, Customer is no-SQL | Catalog+DSL+allowlist; no direct SQL authoring for customers |
| ADR-003 | Accepted | Database-per-customer (separated) | Central metadata DB plus independent customer SQL DBs |
| ADR-004 | Accepted | Integration mode: both standalone Studio and embedded SDK | Shared contracts/API/React components |
| ADR-005 | Accepted | Balanced MVP: report and dashboard | Neither product track can be postponed entirely |
| ADR-006 | Accepted | Open-source reusable platform, not vendor parity | Native definitions/API; no RDL/PBIX/DAX compatibility guarantee |

## Proposed technical defaults

| ADR | Status | Default proposal | Why / decision trigger |
|---|---|---|---|
| ADR-007 | Proposed | ASP.NET Core modular monolith, workers for import/export | Easier deployment and testing at MVP scale |
| ADR-008 | Proposed | React/TypeScript SDK; MUI/AntD choice deferred | Embed into React hosts; avoid premature UI coupling |
| ADR-009 | Proposed | SQL Server central metadata; each tenant SQL DB stores Excel snapshots | Reduce operational types of databases; isolate business data |
| ADR-010 | Proposed | Apache-2.0 license pending corporate/legal review | Permissive ecosystem; public release is an explicit decision |
| ADR-011 | Proposed | OIDC/JWT host token + server-side tenant/app enrollment | Strong tenant context and reusability across host applications |
| ADR-012 | Proposed | Dataset/artifact schemaVersion v1 with explicit version pin in server metadata; introduce v2 only when public contract requires it | Current contract has no pin field; avoid breaking drift |
| ADR-015 | Proposed | Grant `drp_runtime` database-level VIEW DEFINITION on the dedicated metadata DB so runtime can verify the exact role-permission fingerprint | Does not grant table data or writes; exposes database object definitions; human security review pending |
| ADR-016 | Accepted by owner | Excel import uses a distinct operator-managed writer secret; query credentials remain read-only | Tenant target comes from metadata, browser never supplies credentials; production permission review pending |

## Open PO questions (safe default / not blocker to begin Sprint 0)

1. **Excel ownership & retention:** how long original XLSX files/snapshots kept? Default: private/quarantined uploads + immutable snapshots; policy TBD before production.
2. **Who grants access:** Customer Admin, DE or both? Default: DE authorizes dataset publication, Customer Admin can delegate within tenant subject to dataset grant boundaries.
3. **Row-level policy:** are there intra-customer departments/branches requiring row filter? Default: design server policy port now, exact policy editor deferred; do not ship datasets requiring unimplemented row policy.
4. **PDF fidelity:** is A4 basic print acceptable? Default: basic deterministic pagination + golden samples; no SSRS pixel parity.
5. **Host count for release:** minimum 1 working host demo for sprint; target 2 production product integrations before broad rollout.
6. **Reporting Studio hosting:** hosted centrally versus per-customer deployment? Default: central control plane/API with per-tenant SQL DBs; deployment alternative requires ADR.
7. **Target workload and quotas:** max dataset rows/import file size/concurrent queries? Default: conservative configurable limits; benchmark with representative pilot data before SLA approval.

## Proposed ADR template

```markdown
### ADR-XXX — Title
- Status: Proposed / Accepted / Superseded
- Context:
- Options considered:
- Decision:
- Tradeoffs:
- Security & data correctness impact:
- Required migrations / contract changes:
- Owner and date:
```

## Change control

### ADR-014 — SQL metadata and tenant routing foundation

Status: Proposed technical implementation, awaiting human review. The owner
requested TASK-004 explicitly. The implementation adds a versioned `drp` metadata
schema, SQL-backed identity/catalog grants, private source bindings and tenant
connection ports without changing public wire contracts. Migration apply is an
explicit operation; rollback refuses populated metadata. See
[ADR-014](adr/ADR-014-sql-metadata-routing.md), [operations](METADATA.md), and
[execution evidence](TASK-004-EXECUTION.md). This does not approve a production
migration, artifact persistence or deployment.

### Initial source baseline correction — 2026-11-03

The owner explicitly authorized a new codebase after the audit found only docs.
ADR-013 in `docs/adr/` records the initial, unreleased v1 contracts and their
publication-concurrency refinement. ADR-012 specifies server-owned dataset pins
and retention; it remains Proposed pending human review. This records technical
implementation choices, not PO acceptance or production readiness.

- PO approves scope and user-facing behavior.
- Architect approves interface and migration strategy.
- Security reviewer approves auth/tenant and data exposure changes.
- DE validates business grain, measures and publish workflow.
- Compatibility-breaking changes always require a new contract version, migration/tests and an ADR.
