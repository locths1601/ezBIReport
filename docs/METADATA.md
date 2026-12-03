# SQL Server metadata and migration operations

TASK-004 establishes catalog/membership and trusted connection routing. TASK-005
adds approved-view discovery and dataset draft/validate/publish with the shared
SDK DatasetManager. SQL query execution is implemented by TASK-006; TASK-007 adds
XLSX snapshot import and TASK-008 SQL artifact persistence are implemented.
Excel import remains SQL metadata mode only and requires operator-provisioned
tenant writer/reader principals.

## Internal schema

Migration sources: `database/migrations/001_metadata.sql`,
`002_dataset_authoring.sql`, `003_runtime_fingerprint_visibility.sql`,
`004_excel_import.sql`, `005_artifact_store.sql`,
`006_artifact_permissions.sql`, `007_authoring_import_grants.sql` and
`008_data_source_catalog.sql`, `009_source_object_types.sql` and `010_procedure_result_capture.sql`, each with an
explicit `.down.sql`. The runner applies through version 10 and retains
the original 001/002 bytes and ledger entries. Version 3 grants metadata
definition visibility only; it adds no tables or data. Versions 1–4 retain
their historical structural fingerprint. Version 5 uses
`database/schema-fingerprint.v2.sql`, which also covers filtered-index
predicates. The frozen v1 inspection is `schema-fingerprint.v1.sql`. All are
embedded in build artifacts; the runner
accepts no SQL path or SQL text argument.

- drp.Tenants: TenantId (nvarchar64 key), Name (200), IsEnabled.
- drp.Applications: AppId (64 key), Name (200), IsEnabled.
- drp.ApplicationTenants: TenantId/AppId composite key, IsEnabled; both parent foreign keys.
- drp.Memberships: TenantId/AppId/MembershipId (GUID composite key), Issuer/Subject (256 each), IsEnabled. Unique nonclustered issuer/subject identity inside an enrollment; all keys stay below SQL Server index limits.
- drp.TenantDataSources: TenantId/Alias (64 composite key), SecretReference (200), ServerName (256), DatabaseName (128), IsEnabled. Secret reference and server/database pair are independently unique. This is a registration policy, not proof that server aliases cannot target the same physical database.
- Version 4 adds nullable ImportSecretReference (200) with a filtered uniqueness constraint. It stores only an operator-managed reference such as `env:DRP_IMPORT_*`, never a secret value.
- drp.ExcelImportSnapshots: tenant/app/snapshot lineage, approved-view binding, version, sheet/header, row count, SHA-256 file/schema hashes, reviewed field JSON, importer and UTC timestamp. Rows and their linked approved-view targets are immutable.
- drp.Artifacts: tenant/app-scoped editable draft JSON, owner membership, optimistic revision, and current published version.
- drp.ArtifactGrants: per-membership read/edit/publish/execute capabilities, plus CanExport (version 6, default 0), rechecked for each operation. The owner is granted read/edit/publish/execute at creation, but not export; export and all additional grants are operator-provisioned, because no API manages them yet.
- Version 6 also adds Memberships.CanCreateArtifact (default 0). Creating an artifact requires it, so a membership with only dataset read/query grants (a Customer Viewer) cannot create or publish artifacts.
- drp.ArtifactVersions: immutable published definition JSON and hash, publication revision, publisher and timestamp.
- drp.ArtifactVersionDatasetPins: immutable dataset version and definition hash for every dataset referenced by a publication.
- drp.Datasets: TenantId/DatasetId (200 composite key), IsEnabled.
- drp.DatasetVersions: TenantId/DatasetId/Version (positive integer composite key), Status, public DefinitionJson, private SourceAlias/SchemaName/ObjectName and ColumnMappingsJson. Both dataset/source foreign keys preserve tenant ownership.
- drp.DatasetGrants: TenantId/AppId/MembershipId/DatasetId composite key, CanRead/CanQuery/IsEnabled. CanQuery requires CanRead. Composite foreign keys bind the membership and dataset within one tenant.
- drp.SchemaMigrations: Version, ScriptChecksum (SHA-256 raw embedded bytes), SchemaChecksum (SHA-256 ordered structural fingerprint lines encoded UTF-8 with LF), AppliedAt UTC. No customer rows or credentials.

Status strings are case-sensitive Draft, Validated, Published, Deprecated, Retired. Normal catalog discovery resolves the latest Published version only, within enabled tenant/app/enrollment/membership/source and current grants. Drafts and disabled/deprecated/retired versions do not silently replace it. A successful lookup returns only the public customer definition. Physical binding stays behind Core internal ports.

Published immutable dataset content includes JSON bytes and source binding. The trigger allows lifecycle deprecation/retirement with identical contents; it does not allow reverting to Draft or deleting published history. Datasource target/reference changes are blocked while immutable versions reference it; IsEnabled may be toggled. Artifact publication history and pins are likewise immutable; current membership, artifact, and dataset grants are checked at execution time.

Version 2 adds DatasetAuthorPermissions, ApprovedViews, DatasetDrafts,
PublishedDatasetValidations and DatasetAdminAudit. Composite keys and foreign
keys preserve tenant/app boundaries. Published validation evidence and referenced
approval targets are immutable; disabling an approval revokes customer catalog
and source access for its published versions. Drafts never appear in customer
catalogs, even when a read grant already exists.

## Data Engineer setup and workflow

Trusted operators provision sources, approvals, author permissions and consumer
grants. No browser API creates credentials, physical database targets or approval
registrations in TASK-005. After reviewing the actual identities and scope:

1. Register a tenant source in TenantDataSources, referencing only an existing
   server environment secret `env:DRP_SOURCE_*`. Use a separate source login with
   SELECT and VIEW DEFINITION on the approved views, without source DDL/write or
   access to another tenant database. Connections must match registered server
   and database; the opened connection is checked with DB_NAME().
2. Register a schema-bound view in ApprovedViews for its tenant/app enrollment.
   Tables, synonyms, unbound views and unsupported SQL types cannot be published.
   Supported types are strings, integers, decimal/money and SQL date. Discovery
   reads system metadata only, without selecting business rows.
3. Add DatasetAuthorPermissions for a current MembershipId in that same scope.
   CanDiscover, CanManage and CanPublish are independent server-side capabilities;
   JWT role claims cannot grant them. Validation needs discover+manage, publication
   needs all three. Grant revocation is checked on every operation.
4. Use the Studio Data Engineer workspace or embedded DatasetManager to select an
   approved view, edit logical fields, save an incomplete draft, then provide a
   business name/grain and valid fields before validation. Saving invalidates
   validation; publication checks the unchanged live schema and revision again.
5. Assign DatasetGrants separately. Publication never grants customer read/query
   access implicitly. Dataset IDs are tenant-global: an app cannot author another
   app's dataset. Legacy versions without authoring provenance fail closed for
   authoring; adopting them requires a separately reviewed operator migration.

## Excel snapshot provisioning

TASK-007 exposes authenticated multipart endpoints only in SQL metadata mode:
`POST /v1/admin/excel-imports/preview` and
`POST /v1/admin/excel-imports/import`. Preview accepts one `.xlsx`, a trusted
approved-view ID, optional sheet name and one-based header row. Confirmation
requires the preview SHA-256 and reviewed field types. The file is never accepted
as a source of tenant/database/connection data.

For each tenant database, an operator must provision the dedicated import schema
and reader role before enabling imports:

```sql
CREATE SCHEMA reporting_import AUTHORIZATION dbo;
CREATE ROLE drp_query_reader AUTHORIZATION dbo;
GRANT CREATE TABLE TO [drp_excel_writer];
GRANT CREATE VIEW TO [drp_excel_writer];
GRANT ALTER ON SCHEMA::reporting_import TO [drp_excel_writer];
GRANT INSERT ON SCHEMA::reporting_import TO [drp_excel_writer];
GRANT REFERENCES ON SCHEMA::reporting_import TO [drp_excel_writer];
ALTER ROLE drp_query_reader ADD MEMBER [drp_query_reader_login];
```

`drp_excel_writer` and `drp_query_reader_login` above are pre-created SQL
principals, not names created by the platform. Keep the writer distinct from the
read-only source login; do not grant it `db_owner` or database-wide write roles.
The writer requires schema-level `ALTER` to create and compensate generated
snapshot objects, so the trusted API/writer boundary and object immutability
require human security review. The API grants `SELECT` and `VIEW DEFINITION` on
each snapshot view to `drp_query_reader`. Register the source's
`ImportSecretReference` as `env:DRP_IMPORT_*` through a trusted operator process;
the writer connection must match the exact server/database already registered
for the approved source and cannot point to the central metadata database.

Limits default to 5 MiB upload, 32 MiB expanded workbook, 5,000 nonempty rows,
50 columns, 4,000 characters per cell and 16 MiB aggregate cell text; server
configuration can lower or raise them within hard caps. The PO has not approved
these pilot quotas or snapshot-retention policy. Original workbooks are not
retained; imported tenant SQL snapshots are immutable, and no purge workflow is
implemented.

The API database identity needs drp_dataset_author for this workspace, rather
than granting writes to drp_runtime. The author role may append versions/audits
and edit drafts, but cannot edit enrollment, permissions, approvals, published
definitions or existing audit rows. SQL roles do not replace application policy.

Published definitions pin logical metadata and bindings. They do not snapshot
business rows or prevent a database administrator altering a view later.
TASK-006 checks approval/schema compatibility before SQL execution.

## Apply and verify

1. Provision a dedicated empty metadata database under an approved administrative process; the runner never creates a database. Initial installation refuses a catalog containing unrelated user application objects, rather than adding metadata to a misselected business database. Verify server/database names and preserve a tested backup of an existing metadata database before any future change.
2. Supply the connection only through server-owned `DRP_METADATA_CONNECTION_STRING` (process environment or secret injection). Do not put it in CLI arguments, source, reports or logs. Use an explicit non-system Initial Catalog, Connect Timeout 1–30 seconds and secure transport settings. Production should use Encrypt=True and TrustServerCertificate=False with a valid server certificate; local test certificate exceptions are explicitly test-only.
3. Run `dotnet run --project backend/Reporting.Migrations -- apply`. No environment value is printed. A successful rerun verifies exact version/script/schema hashes without rewriting data. A mismatched ledger/schema or unrecognized existing drp schema refuses.
4. Configure the API metadata connection through its server-only configuration, using a separate least-privilege runtime identity. Startup validates the installed schema; it does not migrate. SqlServer mode must use validated JWT and SQL-backed membership, with no default/demo fallback.

The migration uses a Serializable transaction, XACT_ABORT, a transaction-owned sp_getapplock (15-second lock wait), bounded 30-second SQL commands, bounded connection setup and cancellation. The CLI has a two-minute total bound and accepts Ctrl+C. Apply errors print a generic message rather than the provider exception or connection details. Investigate with approved administrative tooling and redacted diagnostics.

## Procedure result cache (ADR-037, migration 019)

`drp.ProcedureResultCache` registers design-time copies of stored-procedure results kept in the tenant source database
as `reporting_cache.t_<CacheId N>`. Columns: `CacheId`, `TenantId`, `AppId`, `SourceAlias`, `DatasetId`, `DatasetVersion`,
`KeyHash` (SHA-256 of tenant, app, dataset, version, published schema hash and the effective parameter values), `Status`
(`building`, `ready`, `dropping`), `RowCount`, `CreatedUtc`, `BuiltUtc` (when the procedure ran), `ExpiresUtc` (BuiltUtc + 10 min).
A filtered unique index allows one `building`/`ready` row per (tenant, source, key). No foreign keys, so a cache row never
blocks removing a dataset, source or workspace; the API's cleanup job deletes rows it has dropped and forgets rows of a
removed source after a day. `drp_runtime` has SELECT, INSERT, UPDATE and DELETE on it. Rollback: `019_procedure_cache.down.sql`
drops the registry; cache tables left in tenant databases are removed with `database/tenant/reporting_cache.down.sql`.

Tenant databases are set up by their DBA with `database/tenant/reporting_cache.sql` (set `@Writer` to the Excel import writer's
database user and `@ReaderRole`, default `drp_query_reader`). The script creates a login-less owner `drp_cache_owner` and the
schema `reporting_cache` owned by it (no ownership chain to `dbo`), grants the writer CREATE TABLE plus ALTER, INSERT, SELECT,
REFERENCES and VIEW DEFINITION on that schema only, and the reader role SELECT on it. It refuses `dbo` or a db_owner member as
the writer. Until it has run, or without an Excel import writer, the source keeps running procedures live.

## Runtime permissions

The migrations create drp_runtime with SELECT on its metadata tables/ledger and
VIEW DEFINITION on drp. Migration 003 additionally grants database-level VIEW
DEFINITION so the startup integrity check can inspect the exact permission
fingerprint for both metadata roles. This exposes database object definitions,
not table data, and grants no schema changes. Migration 005 grants drp_runtime
INSERT/UPDATE on drp.Artifacts and INSERT on drp.ArtifactGrants,
drp.ArtifactVersions and drp.ArtifactVersionDatasetPins, for artifact persistence.
Migration 002 creates drp_dataset_author with SELECT and VIEW DEFINITION on drp and
INSERT on the dataset authoring tables (drafts also UPDATE).
Migration 008 (2026-11-19, ADR-021) adds `CanManageSources bit NOT NULL DEFAULT 0` to
drp.DatasetAuthorPermissions and the immutable drp.DataSourceAdminAudit table
(TenantId, AppId, AuditId, Subject, Action, Alias, Detail, OccurredAt; trigger
51020 blocks UPDATE/DELETE). It grants drp_dataset_author INSERT and UPDATE(IsEnabled)
on drp.TenantDataSources and INSERT on the audit table, and drp_runtime SELECT on the
audit table. Published source bindings stay immutable through the 001 trigger.
Migration 009 (2026-11-19, ADR-023) adds `ObjectKind nvarchar(16) NOT NULL DEFAULT 'View'`
(`View`, `Table` or `Procedure`) and `ProcedureParametersJson nvarchar(4000) NULL` (only for
procedures) to drp.ApprovedViews. It also extends trigger 51006 so that both stay immutable
once a published dataset uses the object.
Migration 010 (2026-11-21, ADR-023 amendment 1) adds `ProcedureResultJson nvarchar(max) NULL` to
drp.ApprovedViews. It holds the column shape captured by running an undescribable procedure once at
approval, and trigger 51006 keeps it immutable once a published dataset uses the object.
Migration 011 (2026-11-22, ADR-026) adds drp.Users (case-insensitive unique `LoginName`, PBKDF2
`PasswordHash`, lockout and must-change fields), drp.RefreshTokens (SHA-256 `TokenHash` only, token
families with idle and absolute expiry) and the append-only drp.AuthAudit (trigger 51040). It adds
`CanManageUsers bit NOT NULL DEFAULT 0` to drp.Memberships and grants drp_runtime what sign-in and user
administration need: the three new tables, INSERT/UPDATE on Memberships, DatasetGrants and
DatasetAuthorPermissions, DELETE on DatasetGrants and UPDATE/DELETE on ArtifactGrants. DRP users are
members with `Issuer` = `Identity:Issuer` and `Subject` = the user id. Rollback is `011_identity_users.down.sql`.
Migration 012 (2026-11-22, ADR-026 phase 2) adds drp.ApiClients (ClientId, MembershipId, DisplayName, SHA-256
`SecretHash`, space-separated `Scopes`, IsEnabled, ExpiresAt, CreatedBy, SecretRotatedAt, LastUsedAt). Each
client has its own membership (`Subject` = `client:` + id) through a foreign key, so grants are reused as they
are. It grants drp_runtime SELECT, INSERT and UPDATE on the table. Rollback is `012_api_clients.down.sql`.
Migration 013 (2026-11-26, ADR-029) adds drp.PublicLinks (LinkId, ClientId → drp.ApiClients, ArtifactId →
drp.Artifacts, Title, SHA-256 `SecretHash` (unique; the URL secret itself is never stored), `LockedFiltersJson`,
`LockedParametersJson`, AllowExport, CreatedBy, CreatedAt, RevokedAt, RevokedBy). A public link is a hidden API
client: its expiry and enabled state live on drp.ApiClients and its membership, its data access in the usual
grants. It grants drp_runtime SELECT, INSERT and UPDATE (no DELETE). Rollback is `013_public_links.down.sql`, which
refuses while any link exists.
Migration 014 (2026-11-27, ADR-031 / TASK-029) adds to drp.TenantDataSources `DisplayName` (≤ 100), `Description`
(≤ 500), `LastTestStatus` (`healthy` | `unavailable`) and `LastTestedAt`; drp.DataSourceGrants (TenantId, AppId,
Alias → drp.TenantDataSources, MembershipId → drp.Memberships, `CanManage`, GrantedBy, GrantedAt; a row is Use,
`CanManage=1` adds Manage) and the view drp.EffectiveDataSourceGrants (`CanManageSources=1` manages every source of
the tenant, otherwise the direct grants; TASK-030 adds group grants there). The binding trigger now lets the secret
reference of a published source change (credential rotation); alias, server and database stay immutable (51002).
Existing enabled Data Engineers with `CanDiscover` and without `CanManageSources` get a Use grant on every source of
their tenant (`GrantedBy = migration:014`). Grants: drp_dataset_author INSERT/UPDATE/DELETE on drp.DataSourceGrants
and UPDATE on the new and credential columns of drp.TenantDataSources (never ServerName, DatabaseName or Alias);
drp_runtime SELECT on the view only. Rollback is `014_data_source_management.down.sql`: it drops the grants, the
view and the columns and restores the original trigger byte for byte.
Migration 015 (2026-11-27, ADR-031 / TASK-030) adds drp.UserGroups (TenantId, AppId, GroupId, Name unique per
workspace ignoring case, Description, Role `viewer` | `reportCreator` | `dataEngineer` | `admin`, IsEnabled, CreatedBy,
CreatedAt, UpdatedAt), drp.UserGroupMembers (→ drp.Memberships of the same tenant and app), drp.GroupDatasetGrants,
drp.GroupArtifactGrants and drp.GroupDataSourceGrants, and the views drp.EffectiveMembershipCapabilities,
drp.EffectiveDatasetGrants and drp.EffectiveArtifactGrants; drp.EffectiveDataSourceGrants is re-created with group
grants and "every source" from the effective capability. Each view is the OR of a membership's own flags or grants and
those of its enabled groups. Every grant check reads these views. Grants: drp_runtime SELECT/INSERT/DELETE on the
group tables (UPDATE on drp.UserGroups) and SELECT on the four views. Rollback is `015_user_groups_roles.down.sql`: it
drops groups and their grants and restores the 014 view and its grant byte for byte; direct grants are untouched.
Migration 016 (ADR-032, TASK-032) adds platform administration. `drp.PlatformAdministrators(UserId → drp.Users, GrantedAt)`
lists DRP accounts that may manage workspaces. Only `Reporting.Migrations platform-admin grant|revoke` (an admin connection)
writes it; drp_runtime has SELECT only. `drp.WorkspaceSettings(TenantId, AppId → drp.ApplicationTenants, PublicLinksEnabled,
UpdatedAt, UpdatedBy)` holds each workspace's public-link switch; a workspace without a row (enrolled before 016)
keeps the deployment setting. `drp.ApplicationTenants` gains nullable `CreatedAt`/`CreatedBy`, and `IX_Memberships_Identity
(Issuer, Subject)` serves sign-in and the shared-account check. drp_runtime gains INSERT/UPDATE on drp.Tenants and
drp.ApplicationTenants (no DELETE) and SELECT/INSERT/UPDATE on drp.WorkspaceSettings. Rollback is
`016_platform_workspaces.down.sql`: it drops the role list, the switches, the columns and the index and revokes the
grants. Tenants and enrollments created through the platform area stay.
Migration 007 (2026-11-15) grants drp_dataset_author INSERT on drp.ApprovedViews
and drp.ExcelImportSnapshots, which Excel import writes; both tables stay immutable
through their triggers, and no UPDATE/DELETE is granted. It changes no drp_runtime
permission, so the runtime fingerprint is unchanged. The API uses one
`Metadata__ConnectionString`, so a user that runs Data Engineer authoring or Excel
import must be a member of both drp_runtime and drp_dataset_author. The SQL suite
checks these grants with `HAS_PERMS_BY_NAME` as a role member, but the suite itself
still connects as `sa`; an end-to-end run as a least-privilege login is still
open (TASK-014). Apply it only to the
dedicated DRP metadata database; initial migration refuses unrelated user
application objects. Human security review is pending. An operator may create
a database user and add it to this role after reviewing the user identity; no
login/password creation is performed by this tool. Ensure the runtime user has
no inherited db_owner/db_datawriter/server-wide privileges. Tenant-source
credentials are separate, read-only on approved tenant views and unable to read
metadata or another tenant database.

Explicit role permission changes (including unexpected write grants) alter the schema fingerprint and cause migration/schema validation to fail closed. User/role membership bindings are excluded so assigning the runtime user does not invalidate a migration. Server-administrator changes remain outside this threat boundary.

## Guarded rollback and recovery

Run `dotnet run --project backend/Reporting.Migrations -- rollback-empty` with the same server-owned connection source only when all fourteen metadata data tables are empty. The runner verifies exact known ledger and schema checksums, acquires exclusive table locks and repeats empty guards in SQL. It drops only the owned metadata objects, role and drp schema. No database or customer object is dropped. There is no force switch. A role with existing members or dependencies may make rollback refuse transactionally; explicitly review those dependencies rather than having the tool remove users automatically.

For populated metadata, rollback is deliberately unsupported: take a backup, design a forward correction or obtain explicit approval for a separate data migration with recovery steps. Do not execute the down script as a data-deletion shortcut. Administrative backup/restore must be tested on a separate recovery database before production use; this repository does not automate production backup or restore.

## Verification boundaries

The isolated SQL integration suite owns uniquely named DRP_Task004_* test databases only, and tests clean apply/rerun/empty rollback/populated refusal, mid-migration failure, schema drift, cross-tenant integrity, immutable publication, revoked access and A/B source targeting. The SQL test harness also exercises Task 6 queries when `DRP_SQL_TEST_ADMIN_CONNECTION` is configured. A preexisting drp_runtime role on an otherwise empty owned test database safely induces a late CREATE ROLE failure: all newly created schema/ledger objects must roll back while the preexisting role survives. This is a test fixture, not a production fault-injection option.

Build and test command outcomes are recorded in TASK-004-EXECUTION.md by the Orchestrator. Do not infer that a script compiled means it has been executed on SQL Server. The migration author did not apply it to any arbitrary database; independent QA controls isolated application and cleanup.
