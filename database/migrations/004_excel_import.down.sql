IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
IF EXISTS(SELECT 1 FROM drp.ExcelImportSnapshots) THROW 51009,'Excel import rollback requires empty snapshot lineage.',1;
DROP TRIGGER drp.TR_ExcelImportSnapshots_ApprovedViewTarget;
DROP TRIGGER drp.TR_ExcelImportSnapshots_Immutable;
DROP TABLE drp.ExcelImportSnapshots;
DROP INDEX UX_TenantDataSources_ImportSecretReference ON drp.TenantDataSources;
ALTER TABLE drp.TenantDataSources DROP CONSTRAINT CK_TenantDataSources_ImportSecret;
ALTER TABLE drp.TenantDataSources DROP COLUMN ImportSecretReference;
