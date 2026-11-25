# ADR-014 — SQL Server metadata ownership and tenant routing foundation

- Status: Proposed technical implementation — human review pending
- Owner: Architect / Backend
- Date: 2026-11-03 (Asia/Bangkok)
- Scope: TASK-004; no public wire contract change

## Context

The Product Owner requested TASK-004 after the local Sprint 0 review. Identity currently resolves trusted server configuration and catalog data lives in an explicitly Development-only fixture. Persistent metadata and database-per-tenant routing require reviewed internal boundaries before query execution or publication administration is added.

## Decision

Create an additive `drp` schema in a separately provisioned SQL Server metadata database. Persist only tenants, applications, enabled enrollment, issuer/subject memberships, per-membership dataset read/query grants, tenant-owned datasource references, dataset headers and immutable dataset versions. Core exposes asynchronous catalog, membership, source and tenant-connection ports; Infrastructure implements SQL access. API startup validates the expected migration ledger and schema, but never applies migrations. SQL mode never falls back to demo/configuration membership. Query compilation, business row execution, artifact/history/pin storage, Excel ingestion and DE publishing endpoints remain separate tickets.

Dataset source binding is private metadata: logical dataset fields are mapped to approved physical columns using ColumnMappingsJson; the public DefinitionJson uses the existing customer DatasetDefinition without source/column/secret properties. Values returned by catalog must pass strict DTO and semantic validation rather than trusting stored JSON solely because it is valid JSON.

## Isolation and identity

All tenant-owned primary/foreign keys include TenantId; enrollment/membership/grant relationships also include AppId. Membership identity is uniquely issuer+subject+tenant+app. Identifier columns use Latin1_General_100_BIN2. SQL Server still pads strings for comparisons, so adapters must bound parameters and recheck ordinal equality and length on returned identity/header values. No client tenant, alias, connection string or SQL is used for routing.

Datasource bindings carry a secret reference plus expected server/database. Secret references and registered server/database pairs are unique across the registry; operational canonicalization and runtime actual-target verification remain necessary because different server aliases can denote the same instance. Runtime resolvers must reject system databases, metadata database, unexpected target, missing/disabled source or unavailable metadata; they open a new owned connection per operation. Metadata contains neither source passwords nor customer rows. Metadata and tenant read identities must have separately scoped credentials. No source password is returned or logged.

Published dataset definitions and bindings are immutable. SQL triggers reject updates/deletes of Published/Deprecated/Retired versions, except identical content with Published→Deprecated or Deprecated→Retired state progression. A referenced datasource target/secret reference cannot change; disabling a source remains available for fail-closed revocation. Credential rotation may replace the value behind the same trusted secret reference while retaining the verified target. Retention and artifact dependencies remain Proposed in ADR-012 and are not implemented by this migration.

## Migration safety

Version 001 is applied only by an explicit administrative runner. It acquires a transaction-owned application lock, enables XACT_ABORT and creates schema/tables/triggers/read role/ledger atomically. A preexisting unknown drp schema is never adopted; initial installation refuses a database with unrelated user application objects. The ledger stores exact embedded migration SHA-256 and a stable structural fingerprint. Rerun verifies both hashes and exact single known ledger version. The fingerprint covers named objects, columns, indexes, constraints, FK bindings, trigger text/enabled state and drp_runtime explicit permissions/owner; excludes row values, object numeric IDs and login/role memberships.

`rollback-empty` verifies ownership/checksums, exclusively locks and counts all eight data tables, then removes only this empty metadata schema and its role. Populated rollback refuses. There is no force flag or DROP DATABASE. SQL resources also refuse execution outside a transaction and the down resource repeats empty guards. The operator must back up first and handle schema evolution with a new reviewed additive migration, not edit an already deployed 001 file.

## Least privilege and limitations

The drp_runtime role receives SELECT on the eight metadata tables plus ledger, and VIEW DEFINITION on the drp schema so it can compare the structural fingerprint. It receives no INSERT/UPDATE/DELETE/ALTER/EXECUTE permissions. Login creation and role assignment remain explicit operator actions, never automated against customer databases. Runtime users must not inherit broader database/server permissions. Database owners/sysadmins can bypass database-level controls; checksums are drift guards, not protection against a malicious database administrator.

Migration and repository tests must run against uniquely named newly created ticket-owned metadata/A/B databases. No existing customer database migration or production deployment is authorized. Local SQL Server integration proves the implementation on that environment; remote TLS, live OIDC/secret vault integration, failover and production backup recovery remain deployment gates.
