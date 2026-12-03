IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-034 / TASK-034: deleting a report, a dashboard or a dataset for good.
-- Grants, plus one narrow change to four immutability triggers (ADR-034 D6b); no table, column or index changes. Every foreign key in this schema is NO_ACTION, so the
-- server deletes children explicitly, in order, inside one transaction. The grants below are exactly the
-- tables those statements touch and nothing else: no DELETE on Users, Memberships, Tenants,
-- ApplicationTenants, ApprovedViews, TenantDataSources or any audit table.

-- The runtime login deletes an artifact with its versions, dataset pins, grants and public links.
GRANT DELETE ON OBJECT::drp.Artifacts TO drp_runtime;
GRANT DELETE ON OBJECT::drp.ArtifactVersions TO drp_runtime;
GRANT DELETE ON OBJECT::drp.ArtifactVersionDatasetPins TO drp_runtime;
GRANT DELETE ON OBJECT::drp.PublicLinks TO drp_runtime;
-- The hidden API client of a public link goes with it (ADR-029 D4); its membership keeps its audit trail
-- and is disabled rather than deleted, so no DELETE on drp.Memberships.
GRANT DELETE ON OBJECT::drp.ApiClients TO drp_runtime;

-- Datasets are written by the dataset author login (ADR-015), so it deletes them.
GRANT DELETE ON OBJECT::drp.Datasets TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.DatasetVersions TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.DatasetDrafts TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.PublishedDatasetValidations TO drp_dataset_author;
-- A dataset delete takes the reports that use it with it (ADR-034 D3), so the same login clears their rows.
GRANT DELETE ON OBJECT::drp.Artifacts TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.ArtifactVersions TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.ArtifactVersionDatasetPins TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.ArtifactGrants TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.GroupArtifactGrants TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.DatasetGrants TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.GroupDatasetGrants TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.PublicLinks TO drp_dataset_author;
GRANT DELETE ON OBJECT::drp.ApiClients TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.PublicLinks TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.Artifacts TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.ArtifactVersions TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.ArtifactVersionDatasetPins TO drp_dataset_author;

-- ADR-034 D6b. Published artifact versions, their dataset pins, published dataset versions and the validation
-- evidence of a published dataset stay immutable:
-- an UPDATE is refused exactly as before (ADR-012). A DELETE is refused too, unless the connection carries the
-- session key drp.cascade_delete=1. Only the server's two delete paths set it, inside their own transaction, and
-- clear it before committing; sp_reset_connection clears it whenever a pooled connection is reused. So a stray
-- DELETE anywhere else in the code still fails, and removing a published version is only possible as part of
-- deleting the whole report or dataset it belongs to.
EXEC(N'CREATE OR ALTER TRIGGER drp.TR_ArtifactVersions_Immutable ON drp.ArtifactVersions AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted) AND (EXISTS(SELECT 1 FROM inserted) OR ISNULL(CAST(SESSION_CONTEXT(N''drp.cascade_delete'') AS int),0)<>1)
  THROW 51007,''Published artifact versions are immutable.'',1;
END');
EXEC(N'CREATE OR ALTER TRIGGER drp.TR_ArtifactVersionDatasetPins_Immutable ON drp.ArtifactVersionDatasetPins AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted) AND (EXISTS(SELECT 1 FROM inserted) OR ISNULL(CAST(SESSION_CONTEXT(N''drp.cascade_delete'') AS int),0)<>1)
  THROW 51008,''Published artifact dataset pins are immutable.'',1;
END');
EXEC(N'CREATE OR ALTER TRIGGER drp.TR_DatasetVersions_Immutable ON drp.DatasetVersions AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF NOT EXISTS(SELECT 1 FROM inserted) AND ISNULL(CAST(SESSION_CONTEXT(N''drp.cascade_delete'') AS int),0)=1 RETURN;
 IF EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.DatasetId=d.DatasetId AND i.Version=d.Version
 WHERE d.Status IN(N''Published'',N''Deprecated'',N''Retired'') AND
 (i.Version IS NULL OR DATALENGTH(i.DefinitionJson)<>DATALENGTH(d.DefinitionJson) OR i.DefinitionJson COLLATE Latin1_General_100_BIN2<>d.DefinitionJson COLLATE Latin1_General_100_BIN2 OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName OR DATALENGTH(i.ColumnMappingsJson)<>DATALENGTH(d.ColumnMappingsJson) OR i.ColumnMappingsJson COLLATE Latin1_General_100_BIN2<>d.ColumnMappingsJson COLLATE Latin1_General_100_BIN2 OR NOT(i.Status=d.Status OR (d.Status=N''Published'' AND i.Status=N''Deprecated'') OR (d.Status=N''Deprecated'' AND i.Status=N''Retired''))))
 THROW 51001,''Published dataset versions are immutable.'',1;
END');
EXEC(N'CREATE OR ALTER TRIGGER drp.TR_PublishedDatasetValidations_Immutable ON drp.PublishedDatasetValidations AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted) AND (EXISTS(SELECT 1 FROM inserted) OR ISNULL(CAST(SESSION_CONTEXT(N''drp.cascade_delete'') AS int),0)<>1)
  THROW 51005,''Published validation evidence is immutable.'',1;
END');
