-- Empty-data guard and migration ownership are checked by MetadataMigrator first.
-- No database or tenant object is dropped by this rollback.
IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
IF EXISTS(SELECT 1 FROM drp.Tenants WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.Applications WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.ApplicationTenants WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.Memberships WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.TenantDataSources WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.Datasets WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.DatasetVersions WITH(TABLOCKX,HOLDLOCK))
 OR EXISTS(SELECT 1 FROM drp.DatasetGrants WITH(TABLOCKX,HOLDLOCK))
 THROW 51004,'Rollback requires empty metadata tables.',1;
DROP TRIGGER drp.TR_TenantDataSources_ImmutableBinding;
DROP TRIGGER drp.TR_DatasetVersions_Immutable;
DROP TABLE drp.DatasetGrants;
DROP TABLE drp.DatasetVersions;
DROP TABLE drp.Datasets;
DROP TABLE drp.TenantDataSources;
DROP TABLE drp.Memberships;
DROP TABLE drp.ApplicationTenants;
DROP TABLE drp.Applications;
DROP TABLE drp.Tenants;
DROP TABLE drp.SchemaMigrations;
DROP ROLE drp_runtime;
DROP SCHEMA drp;
