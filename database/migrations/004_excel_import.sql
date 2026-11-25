IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
ALTER TABLE drp.TenantDataSources ADD ImportSecretReference nvarchar(200) COLLATE Latin1_General_100_BIN2 NULL;
EXEC(N'ALTER TABLE drp.TenantDataSources ADD CONSTRAINT CK_TenantDataSources_ImportSecret CHECK
    (ImportSecretReference IS NULL OR (LEN(ImportSecretReference)>0 AND DATALENGTH(ImportSecretReference)=DATALENGTH(TRIM(ImportSecretReference))));
CREATE UNIQUE INDEX UX_TenantDataSources_ImportSecretReference ON drp.TenantDataSources(ImportSecretReference) WHERE ImportSecretReference IS NOT NULL;');
CREATE TABLE drp.ExcelImportSnapshots (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    SnapshotId uniqueidentifier NOT NULL,
    ApprovedViewId uniqueidentifier NOT NULL,
    SourceAlias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    SnapshotVersion int NOT NULL,
    SheetName nvarchar(31) NOT NULL,
    HeaderRow int NOT NULL,
    [RowCount] bigint NOT NULL,
    FileSha256 varbinary(32) NOT NULL,
    SchemaHash varbinary(32) NOT NULL,
    FieldsJson nvarchar(max) NOT NULL,
    ImportedBy nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ImportedAt datetime2(7) NOT NULL CONSTRAINT DF_ExcelImportSnapshots_ImportedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_ExcelImportSnapshots PRIMARY KEY(TenantId,AppId,SnapshotId),
    CONSTRAINT UQ_ExcelImportSnapshots_ApprovedView UNIQUE(TenantId,AppId,ApprovedViewId),
    CONSTRAINT FK_ExcelImportSnapshots_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT FK_ExcelImportSnapshots_ApprovedView FOREIGN KEY(TenantId,AppId,ApprovedViewId) REFERENCES drp.ApprovedViews(TenantId,AppId,ApprovedViewId),
    CONSTRAINT FK_ExcelImportSnapshots_Source FOREIGN KEY(TenantId,SourceAlias) REFERENCES drp.TenantDataSources(TenantId,Alias),
    CONSTRAINT CK_ExcelImportSnapshots_Values CHECK(SnapshotVersion>=1 AND HeaderRow BETWEEN 1 AND 10000 AND [RowCount]>=0 AND DATALENGTH(FileSha256)=32 AND DATALENGTH(SchemaHash)=32 AND ISJSON(FieldsJson)=1 AND LEN(SheetName)>0 AND LEN(ImportedBy)>0 AND DATALENGTH(ImportedBy)=DATALENGTH(TRIM(ImportedBy)))
);
EXEC(N'CREATE TRIGGER drp.TR_ExcelImportSnapshots_Immutable ON drp.ExcelImportSnapshots AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted) THROW 51007,''Excel import lineage is immutable.'',1;
END');
EXEC(N'CREATE TRIGGER drp.TR_ExcelImportSnapshots_ApprovedViewTarget ON drp.ApprovedViews AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(
   SELECT 1 FROM deleted d
   JOIN drp.ExcelImportSnapshots s ON s.TenantId=d.TenantId AND s.AppId=d.AppId AND s.ApprovedViewId=d.ApprovedViewId
   LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.AppId=d.AppId AND i.ApprovedViewId=d.ApprovedViewId
   WHERE i.ApprovedViewId IS NULL OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName
 )
 THROW 51008,''Imported snapshot targets are immutable.'',1;
END');
GRANT SELECT ON OBJECT::drp.ExcelImportSnapshots TO drp_dataset_author;
