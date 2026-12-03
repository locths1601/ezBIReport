IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Reverses 017_delete_grants.sql. Nothing that was deleted comes back; this only takes the permission away,
-- after which the delete routes fail closed with a metadata error. The four triggers go back to their 001/002/005
-- definitions, which refuse every DELETE of a published version or pin.
-- Restored byte for byte from migrations 005, 002 and 001: the schema fingerprint (database/schema-fingerprint.v2.sql)
-- includes each trigger's definition text, so CREATE OR ALTER would not match version 16. Drop, then recreate.
DROP TRIGGER drp.TR_ArtifactVersions_Immutable;
DROP TRIGGER drp.TR_ArtifactVersionDatasetPins_Immutable;
DROP TRIGGER drp.TR_DatasetVersions_Immutable;
DROP TRIGGER drp.TR_PublishedDatasetValidations_Immutable;
EXEC(N'CREATE TRIGGER drp.TR_ArtifactVersions_Immutable ON drp.ArtifactVersions AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51007,''Published artifact versions are immutable.'',1; END');
EXEC(N'CREATE TRIGGER drp.TR_ArtifactVersionDatasetPins_Immutable ON drp.ArtifactVersionDatasetPins AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51008,''Published artifact dataset pins are immutable.'',1; END');
EXEC(N'CREATE TRIGGER drp.TR_DatasetVersions_Immutable ON drp.DatasetVersions AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.DatasetId=d.DatasetId AND i.Version=d.Version
 WHERE d.Status IN(N''Published'',N''Deprecated'',N''Retired'') AND
 (i.Version IS NULL OR DATALENGTH(i.DefinitionJson)<>DATALENGTH(d.DefinitionJson) OR i.DefinitionJson COLLATE Latin1_General_100_BIN2<>d.DefinitionJson COLLATE Latin1_General_100_BIN2 OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName OR DATALENGTH(i.ColumnMappingsJson)<>DATALENGTH(d.ColumnMappingsJson) OR i.ColumnMappingsJson COLLATE Latin1_General_100_BIN2<>d.ColumnMappingsJson COLLATE Latin1_General_100_BIN2 OR NOT(i.Status=d.Status OR (d.Status=N''Published'' AND i.Status=N''Deprecated'') OR (d.Status=N''Deprecated'' AND i.Status=N''Retired''))))
 THROW 51001,''Published dataset versions are immutable.'',1;
END');
EXEC(N'CREATE TRIGGER drp.TR_PublishedDatasetValidations_Immutable ON drp.PublishedDatasetValidations AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51005,''Published validation evidence is immutable.'',1; END');
REVOKE SELECT ON OBJECT::drp.ArtifactVersionDatasetPins FROM drp_dataset_author;
REVOKE SELECT ON OBJECT::drp.ArtifactVersions FROM drp_dataset_author;
REVOKE SELECT ON OBJECT::drp.Artifacts FROM drp_dataset_author;
REVOKE SELECT ON OBJECT::drp.PublicLinks FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.ApiClients FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.PublicLinks FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.GroupDatasetGrants FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.DatasetGrants FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.GroupArtifactGrants FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.ArtifactGrants FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.ArtifactVersionDatasetPins FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.ArtifactVersions FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.Artifacts FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.PublishedDatasetValidations FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.DatasetDrafts FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.DatasetVersions FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.Datasets FROM drp_dataset_author;
REVOKE DELETE ON OBJECT::drp.ApiClients FROM drp_runtime;
REVOKE DELETE ON OBJECT::drp.PublicLinks FROM drp_runtime;
REVOKE DELETE ON OBJECT::drp.ArtifactVersionDatasetPins FROM drp_runtime;
REVOKE DELETE ON OBJECT::drp.ArtifactVersions FROM drp_runtime;
REVOKE DELETE ON OBJECT::drp.Artifacts FROM drp_runtime;
