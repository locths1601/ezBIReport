-- Additive upgrade; 001 bytes and its existing ledger row remain unchanged.
IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
CREATE TABLE drp.DatasetAuthorPermissions (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    CanDiscover bit NOT NULL, CanManage bit NOT NULL, CanPublish bit NOT NULL, IsEnabled bit NOT NULL,
    CONSTRAINT PK_DatasetAuthorPermissions PRIMARY KEY(TenantId,AppId,MembershipId),
    CONSTRAINT FK_DatasetAuthorPermissions_Membership FOREIGN KEY(TenantId,AppId,MembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId)
);
CREATE TABLE drp.ApprovedViews (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ApprovedViewId uniqueidentifier NOT NULL,
    SourceAlias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Name nvarchar(200) NOT NULL,
    SchemaName nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ObjectName nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_ApprovedViews PRIMARY KEY(TenantId,AppId,ApprovedViewId),
    CONSTRAINT FK_ApprovedViews_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT FK_ApprovedViews_Source FOREIGN KEY(TenantId,SourceAlias) REFERENCES drp.TenantDataSources(TenantId,Alias),
    CONSTRAINT CK_ApprovedViews_Text CHECK(LEN(TRIM(Name))>0 AND LEN(SchemaName)>0 AND LEN(ObjectName)>0 AND DATALENGTH(SchemaName)=DATALENGTH(TRIM(SchemaName)) AND DATALENGTH(ObjectName)=DATALENGTH(TRIM(ObjectName)))
);
CREATE TABLE drp.DatasetDrafts (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DraftId uniqueidentifier NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ApprovedViewId uniqueidentifier NOT NULL,
    Revision int NOT NULL,
    Status nvarchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DraftJson nvarchar(max) NOT NULL,
    ValidationHash varbinary(32) NULL,
    PublishedVersion int NULL,
    CreatedBy nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    UpdatedBy nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_DatasetDrafts_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_DatasetDrafts PRIMARY KEY(TenantId,AppId,DraftId),
    CONSTRAINT FK_DatasetDrafts_Dataset FOREIGN KEY(TenantId,DatasetId) REFERENCES drp.Datasets(TenantId,DatasetId),
    CONSTRAINT FK_DatasetDrafts_ApprovedView FOREIGN KEY(TenantId,AppId,ApprovedViewId) REFERENCES drp.ApprovedViews(TenantId,AppId,ApprovedViewId),
    CONSTRAINT CK_DatasetDrafts_Revision CHECK(Revision>=1),
    CONSTRAINT CK_DatasetDrafts_Status CHECK(Status IN(N'Draft',N'Validated',N'Published')),
    CONSTRAINT CK_DatasetDrafts_State CHECK((Status=N'Draft' AND ValidationHash IS NULL) OR (Status IN(N'Validated',N'Published') AND DATALENGTH(ValidationHash)=32 AND ValidationHash IS NOT NULL)),
    CONSTRAINT CK_DatasetDrafts_PublishedVersion CHECK(PublishedVersion IS NULL OR PublishedVersion>=1),
    CONSTRAINT CK_DatasetDrafts_Json CHECK(ISJSON(DraftJson)=1),
    CONSTRAINT CK_DatasetDrafts_Identity CHECK(LEN(CreatedBy)>0 AND LEN(UpdatedBy)>0 AND DATALENGTH(CreatedBy)=DATALENGTH(TRIM(CreatedBy)) AND DATALENGTH(UpdatedBy)=DATALENGTH(TRIM(UpdatedBy)))
);
CREATE TABLE drp.PublishedDatasetValidations (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Version int NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ApprovedViewId uniqueidentifier NOT NULL,
    SchemaHash varbinary(32) NOT NULL,
    CONSTRAINT PK_PublishedDatasetValidations PRIMARY KEY(TenantId,DatasetId,Version),
    CONSTRAINT FK_PublishedDatasetValidations_Version FOREIGN KEY(TenantId,DatasetId,Version) REFERENCES drp.DatasetVersions(TenantId,DatasetId,Version),
    CONSTRAINT FK_PublishedDatasetValidations_ApprovedView FOREIGN KEY(TenantId,AppId,ApprovedViewId) REFERENCES drp.ApprovedViews(TenantId,AppId,ApprovedViewId),
    CONSTRAINT CK_PublishedDatasetValidations_Hash CHECK(DATALENGTH(SchemaHash)=32)
);
CREATE TABLE drp.DatasetAdminAudit (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AuditId uniqueidentifier NOT NULL,
    Subject nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Action nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DraftId uniqueidentifier NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Revision int NOT NULL,
    DatasetVersion int NULL,
    OccurredAt datetime2(7) NOT NULL CONSTRAINT DF_DatasetAdminAudit_OccurredAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_DatasetAdminAudit PRIMARY KEY(TenantId,AppId,AuditId),
    CONSTRAINT FK_DatasetAdminAudit_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT CK_DatasetAdminAudit_Text CHECK(LEN(Subject)>0 AND LEN(Action)>0 AND LEN(DatasetId)>0 AND Revision>=1),
    CONSTRAINT CK_DatasetAdminAudit_Version CHECK(DatasetVersion IS NULL OR DatasetVersion>=1)
);
EXEC(N'CREATE TRIGGER drp.TR_PublishedDatasetValidations_Immutable ON drp.PublishedDatasetValidations AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51005,''Published validation evidence is immutable.'',1; END');
EXEC(N'CREATE TRIGGER drp.TR_ApprovedViews_ImmutableTarget ON drp.ApprovedViews AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.PublishedDatasetValidations v ON v.TenantId=d.TenantId AND v.AppId=d.AppId AND v.ApprovedViewId=d.ApprovedViewId
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.AppId=d.AppId AND i.ApprovedViewId=d.ApprovedViewId
 WHERE i.ApprovedViewId IS NULL OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName)
 THROW 51006,''Published approval targets are immutable.'',1;
END');
CREATE ROLE drp_dataset_author AUTHORIZATION dbo;
GRANT SELECT ON SCHEMA::drp TO drp_dataset_author;
GRANT VIEW DEFINITION ON SCHEMA::drp TO drp_dataset_author;
GRANT INSERT,UPDATE ON OBJECT::drp.DatasetDrafts TO drp_dataset_author;
GRANT INSERT ON OBJECT::drp.Datasets TO drp_dataset_author;
GRANT INSERT ON OBJECT::drp.DatasetVersions TO drp_dataset_author;
GRANT INSERT ON OBJECT::drp.PublishedDatasetValidations TO drp_dataset_author;
GRANT INSERT ON OBJECT::drp.DatasetAdminAudit TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.DatasetAuthorPermissions TO drp_runtime;
GRANT SELECT ON OBJECT::drp.ApprovedViews TO drp_runtime;
GRANT SELECT ON OBJECT::drp.DatasetDrafts TO drp_runtime;
GRANT SELECT ON OBJECT::drp.PublishedDatasetValidations TO drp_runtime;
GRANT SELECT ON OBJECT::drp.DatasetAdminAudit TO drp_runtime;
