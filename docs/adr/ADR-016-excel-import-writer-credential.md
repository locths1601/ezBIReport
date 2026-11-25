# ADR-016 — Separate Excel import writer credential

- Status: Accepted by owner for TASK-007 implementation; production security
  review remains required.
- Date: 2026-11-03.
- Context: Tenant data-source credentials are read-only and query connections
  are forced to `ApplicationIntent=ReadOnly`. Excel snapshots must be
  materialized into the correct tenant SQL database without allowing the browser
  to choose a database or submit a connection string.
- Options considered: reuse the query credential; use a separate operator-owned
  writer secret; defer Excel import until an external ingestion service exists.
- Decision: use a distinct, server-managed writer secret reference for imports;
  configuration rejects reuse of the query credential reference.
  The API resolves it only after authorizing a Data Engineer and resolving the
  tenant/source from trusted metadata. It must match that source's exact
  server/database and cannot target the central metadata database. The query
  credential remains read-only.
- Consequences: metadata migration 004 adds nullable `ImportSecretReference`;
  the environment provider recognizes only `env:DRP_IMPORT_*` writer refs.
  Tenant operators provision an import schema and reader role. The API writes
  only generated table/view identifiers in that schema, grants the reader role
  per imported view, and records lineage centrally. The writer needs
  schema-scoped INSERT and REFERENCES in addition to CREATE TABLE/VIEW and
  ALTER. No secret is returned to or accepted from the browser.
- Security & data correctness: production must use a dedicated writer principal
  limited to `reporting_import`; its ability to alter objects in that schema is
  part of the trusted service boundary and requires human review. Imports are
  bounded, typed, transactional within the tenant database, and linked to
  immutable central lineage. Cross-database metadata registration is compensated
  by deleting an unregistered tenant object if registration fails; cleanup
  failure is surfaced, not silently reported as success.
- Open decisions: pilot quotas and snapshot retention remain PO-owned. Original
  XLSX files are not retained by this implementation.
