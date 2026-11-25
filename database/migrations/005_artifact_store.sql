IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
IF (SELECT COUNT(*) FROM sys.indexes
    WHERE object_id=OBJECT_ID(N'drp.TenantDataSources')
      AND name=N'UX_TenantDataSources_ImportSecretReference'
      AND is_unique=1 AND has_filter=1)<>1
    THROW 51009,'The v4 import-secret filtered index differs from its required definition.',1;
DECLARE @ImportSecretFilter nvarchar(4000)=(
    SELECT filter_definition FROM sys.indexes
    WHERE object_id=OBJECT_ID(N'drp.TenantDataSources')
      AND name=N'UX_TenantDataSources_ImportSecretReference');
SET @ImportSecretFilter=LOWER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(@ImportSecretFilter,N'[',N''),N']',N''),N'(',N''),N')',N''),N' ',N''));
IF @ImportSecretFilter<>N'importsecretreferenceisnotnull'
    THROW 51009,'The v4 import-secret filtered index predicate differs from its required definition.',1;
CREATE TABLE drp.Artifacts (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ArtifactId uniqueidentifier NOT NULL,
    OwnerMembershipId uniqueidentifier NOT NULL,
    Revision int NOT NULL,
    Status nvarchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DraftJson nvarchar(max) NOT NULL,
    PublishedVersion int NULL,
    CreatedAt datetime2(7) NOT NULL CONSTRAINT DF_Artifacts_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt datetime2(7) NOT NULL CONSTRAINT DF_Artifacts_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_Artifacts PRIMARY KEY(TenantId,AppId,ArtifactId),
    CONSTRAINT FK_Artifacts_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT FK_Artifacts_Owner FOREIGN KEY(TenantId,AppId,OwnerMembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId),
    CONSTRAINT CK_Artifacts_Revision CHECK(Revision>=1),
    CONSTRAINT CK_Artifacts_Status CHECK(Status IN(N'Draft',N'Published')),
    CONSTRAINT CK_Artifacts_PublishedVersion CHECK(PublishedVersion IS NULL OR PublishedVersion>=1),
    CONSTRAINT CK_Artifacts_Json CHECK(ISJSON(DraftJson)=1),
    CONSTRAINT CK_Artifacts_Identity CHECK(DATALENGTH(DraftJson)<=1048576)
);
CREATE TABLE drp.ArtifactGrants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ArtifactId uniqueidentifier NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    CanRead bit NOT NULL,
    CanEdit bit NOT NULL,
    CanPublish bit NOT NULL,
    CanExecute bit NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_ArtifactGrants PRIMARY KEY(TenantId,AppId,ArtifactId,MembershipId),
    CONSTRAINT FK_ArtifactGrants_Artifact FOREIGN KEY(TenantId,AppId,ArtifactId) REFERENCES drp.Artifacts(TenantId,AppId,ArtifactId),
    CONSTRAINT FK_ArtifactGrants_Membership FOREIGN KEY(TenantId,AppId,MembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId),
    CONSTRAINT CK_ArtifactGrants_ReadRequired CHECK((CanEdit=0 OR CanRead=1) AND (CanPublish=0 OR CanRead=1) AND (CanExecute=0 OR CanRead=1))
);
CREATE TABLE drp.ArtifactVersions (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ArtifactId uniqueidentifier NOT NULL,
    PublishedVersion int NOT NULL,
    Revision int NOT NULL,
    DefinitionJson nvarchar(max) NOT NULL,
    DefinitionHash varbinary(32) NOT NULL,
    PublishedByMembershipId uniqueidentifier NOT NULL,
    PublishedAt datetime2(7) NOT NULL CONSTRAINT DF_ArtifactVersions_PublishedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_ArtifactVersions PRIMARY KEY(TenantId,AppId,ArtifactId,PublishedVersion),
    CONSTRAINT FK_ArtifactVersions_Artifact FOREIGN KEY(TenantId,AppId,ArtifactId) REFERENCES drp.Artifacts(TenantId,AppId,ArtifactId),
    CONSTRAINT FK_ArtifactVersions_Publisher FOREIGN KEY(TenantId,AppId,PublishedByMembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId),
    CONSTRAINT CK_ArtifactVersions_Version CHECK(PublishedVersion>=1 AND Revision>=1),
    CONSTRAINT CK_ArtifactVersions_Json CHECK(ISJSON(DefinitionJson)=1 AND DATALENGTH(DefinitionJson)<=1048576 AND DATALENGTH(DefinitionHash)=32)
);
CREATE TABLE drp.ArtifactVersionDatasetPins (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ArtifactId uniqueidentifier NOT NULL,
    PublishedVersion int NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatasetVersion int NOT NULL,
    DefinitionHash varbinary(32) NOT NULL,
    CONSTRAINT PK_ArtifactVersionDatasetPins PRIMARY KEY(TenantId,AppId,ArtifactId,PublishedVersion,DatasetId),
    CONSTRAINT FK_ArtifactVersionDatasetPins_ArtifactVersion FOREIGN KEY(TenantId,AppId,ArtifactId,PublishedVersion) REFERENCES drp.ArtifactVersions(TenantId,AppId,ArtifactId,PublishedVersion),
    CONSTRAINT FK_ArtifactVersionDatasetPins_DatasetVersion FOREIGN KEY(TenantId,DatasetId,DatasetVersion) REFERENCES drp.DatasetVersions(TenantId,DatasetId,Version),
    CONSTRAINT CK_ArtifactVersionDatasetPins_Version CHECK(DatasetVersion>=1 AND DATALENGTH(DefinitionHash)=32)
);
CREATE INDEX IX_Artifacts_Owner ON drp.Artifacts(TenantId,AppId,OwnerMembershipId,UpdatedAt DESC);
CREATE INDEX IX_ArtifactGrants_Membership ON drp.ArtifactGrants(TenantId,AppId,MembershipId,IsEnabled,CanRead);
EXEC(N'CREATE TRIGGER drp.TR_ArtifactVersions_Immutable ON drp.ArtifactVersions AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51007,''Published artifact versions are immutable.'',1; END');
EXEC(N'CREATE TRIGGER drp.TR_ArtifactVersionDatasetPins_Immutable ON drp.ArtifactVersionDatasetPins AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51008,''Published artifact dataset pins are immutable.'',1; END');
GRANT SELECT,INSERT,UPDATE ON OBJECT::drp.Artifacts TO drp_runtime;
GRANT SELECT,INSERT ON OBJECT::drp.ArtifactGrants TO drp_runtime;
GRANT SELECT,INSERT ON OBJECT::drp.ArtifactVersions TO drp_runtime;
GRANT SELECT,INSERT ON OBJECT::drp.ArtifactVersionDatasetPins TO drp_runtime;
