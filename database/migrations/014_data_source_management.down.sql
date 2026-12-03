IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Reverses 014_data_source_management.sql. Per-source grants, display names, descriptions and last test results are lost.
REVOKE SELECT ON OBJECT::drp.EffectiveDataSourceGrants FROM drp_runtime;
REVOKE UPDATE(DisplayName,Description,SecretReference,ImportSecretReference,LastTestStatus,LastTestedAt) ON OBJECT::drp.TenantDataSources FROM drp_dataset_author;
REVOKE INSERT, UPDATE, DELETE ON OBJECT::drp.DataSourceGrants FROM drp_dataset_author;
DROP VIEW drp.EffectiveDataSourceGrants;
DROP TABLE drp.DataSourceGrants;
-- Restores the original binding trigger byte for byte (001_metadata.sql), so the schema fingerprint matches version 13.
DROP TRIGGER drp.TR_TenantDataSources_ImmutableBinding;
EXEC(N'CREATE TRIGGER drp.TR_TenantDataSources_ImmutableBinding ON drp.TenantDataSources AFTER UPDATE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.DatasetVersions v ON v.TenantId=d.TenantId AND v.SourceAlias=d.Alias AND v.Status IN(N''Published'',N''Deprecated'',N''Retired'')
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.Alias=d.Alias
 WHERE i.Alias IS NULL OR i.SecretReference<>d.SecretReference OR i.ServerName<>d.ServerName OR i.DatabaseName<>d.DatabaseName)
 THROW 51002,''A published source binding is immutable.'',1;
END');
ALTER TABLE drp.TenantDataSources DROP CONSTRAINT CK_TenantDataSources_Details;
ALTER TABLE drp.TenantDataSources DROP COLUMN DisplayName, Description, LastTestStatus, LastTestedAt;
