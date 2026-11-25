-- Executed only by the explicit MetadataMigrator inside its transaction.
IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
EXEC(N'CREATE SCHEMA drp AUTHORIZATION dbo;');
CREATE TABLE drp.SchemaMigrations (
    Version int NOT NULL CONSTRAINT PK_SchemaMigrations PRIMARY KEY,
    ScriptChecksum varbinary(32) NOT NULL,
    SchemaChecksum varbinary(32) NOT NULL,
    AppliedAt datetime2(7) NOT NULL CONSTRAINT DF_SchemaMigrations_AppliedAt DEFAULT SYSUTCDATETIME()
);
CREATE TABLE drp.Tenants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT PK_Tenants PRIMARY KEY,
    Name nvarchar(200) NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT CK_Tenants_Id CHECK (LEN(TenantId)>0 AND DATALENGTH(TenantId)=DATALENGTH(TRIM(TenantId))),
    CONSTRAINT CK_Tenants_Name CHECK (LEN(TRIM(Name))>0)
);
CREATE TABLE drp.Applications (
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT PK_Applications PRIMARY KEY,
    Name nvarchar(200) NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT CK_Applications_Id CHECK (LEN(AppId)>0 AND DATALENGTH(AppId)=DATALENGTH(TRIM(AppId))),
    CONSTRAINT CK_Applications_Name CHECK (LEN(TRIM(Name))>0)
);
CREATE TABLE drp.ApplicationTenants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_ApplicationTenants PRIMARY KEY (TenantId,AppId),
    CONSTRAINT FK_ApplicationTenants_Tenant FOREIGN KEY(TenantId) REFERENCES drp.Tenants(TenantId),
    CONSTRAINT FK_ApplicationTenants_App FOREIGN KEY(AppId) REFERENCES drp.Applications(AppId)
);
CREATE TABLE drp.Memberships (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    Issuer nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Subject nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_Memberships PRIMARY KEY (TenantId,AppId,MembershipId),
    CONSTRAINT UQ_Memberships_Identity UNIQUE NONCLUSTERED(TenantId,AppId,Issuer,Subject),
    CONSTRAINT FK_Memberships_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT CK_Memberships_Identity CHECK(LEN(Issuer)>0 AND LEN(Subject)>0 AND DATALENGTH(Issuer)=DATALENGTH(TRIM(Issuer)) AND DATALENGTH(Subject)=DATALENGTH(TRIM(Subject)))
);
CREATE TABLE drp.TenantDataSources (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Alias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    SecretReference nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ServerName nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatabaseName nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_TenantDataSources PRIMARY KEY(TenantId,Alias),
    CONSTRAINT UQ_TenantDataSources_Secret UNIQUE(SecretReference),
    CONSTRAINT UQ_TenantDataSources_Target UNIQUE(ServerName,DatabaseName),
    CONSTRAINT FK_TenantDataSources_Tenant FOREIGN KEY(TenantId) REFERENCES drp.Tenants(TenantId),
    CONSTRAINT CK_TenantDataSources_Text CHECK(LEN(Alias)>0 AND LEN(SecretReference)>0 AND LEN(ServerName)>0 AND LEN(DatabaseName)>0 AND DATALENGTH(Alias)=DATALENGTH(TRIM(Alias)) AND DATALENGTH(SecretReference)=DATALENGTH(TRIM(SecretReference)) AND DATALENGTH(ServerName)=DATALENGTH(TRIM(ServerName)) AND DATALENGTH(DatabaseName)=DATALENGTH(TRIM(DatabaseName)))
);
CREATE TABLE drp.Datasets (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_Datasets PRIMARY KEY(TenantId,DatasetId),
    CONSTRAINT FK_Datasets_Tenant FOREIGN KEY(TenantId) REFERENCES drp.Tenants(TenantId),
    CONSTRAINT CK_Datasets_Id CHECK(LEN(DatasetId)>0 AND DATALENGTH(DatasetId)=DATALENGTH(TRIM(DatasetId)))
);
CREATE TABLE drp.DatasetVersions (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Version int NOT NULL,
    Status nvarchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DefinitionJson nvarchar(max) NOT NULL,
    SourceAlias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    SchemaName nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ObjectName nvarchar(128) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ColumnMappingsJson nvarchar(max) NOT NULL,
    CONSTRAINT PK_DatasetVersions PRIMARY KEY(TenantId,DatasetId,Version),
    CONSTRAINT FK_DatasetVersions_Dataset FOREIGN KEY(TenantId,DatasetId) REFERENCES drp.Datasets(TenantId,DatasetId),
    CONSTRAINT FK_DatasetVersions_Source FOREIGN KEY(TenantId,SourceAlias) REFERENCES drp.TenantDataSources(TenantId,Alias),
    CONSTRAINT CK_DatasetVersions_Version CHECK(Version>=1),
    CONSTRAINT CK_DatasetVersions_Status CHECK(Status IN(N'Draft',N'Validated',N'Published',N'Deprecated',N'Retired')),
    CONSTRAINT CK_DatasetVersions_Identifiers CHECK(LEN(SourceAlias)>0 AND LEN(SchemaName)>0 AND LEN(ObjectName)>0 AND DATALENGTH(SourceAlias)=DATALENGTH(TRIM(SourceAlias)) AND DATALENGTH(SchemaName)=DATALENGTH(TRIM(SchemaName)) AND DATALENGTH(ObjectName)=DATALENGTH(TRIM(ObjectName))),
    CONSTRAINT CK_DatasetVersions_Json CHECK(ISJSON(DefinitionJson)=1 AND ISJSON(ColumnMappingsJson)=1 AND LEFT(LTRIM(ColumnMappingsJson),1)=N'{'),
    CONSTRAINT CK_DatasetVersions_Header CHECK(JSON_VALUE(DefinitionJson,'$.schemaVersion')=N'1' AND JSON_VALUE(DefinitionJson,'$.schemaVersion') IS NOT NULL AND JSON_VALUE(DefinitionJson,'$.id') COLLATE Latin1_General_100_BIN2=DatasetId AND JSON_VALUE(DefinitionJson,'$.id') IS NOT NULL AND TRY_CONVERT(int,JSON_VALUE(DefinitionJson,'$.version'))=Version AND TRY_CONVERT(int,JSON_VALUE(DefinitionJson,'$.version')) IS NOT NULL),
    CONSTRAINT CK_DatasetVersions_PublicMetadata CHECK(LEN(TRIM(JSON_VALUE(DefinitionJson,'$.name')))>0 AND JSON_VALUE(DefinitionJson,'$.name') IS NOT NULL AND LEN(TRIM(JSON_VALUE(DefinitionJson,'$.grain')))>0 AND JSON_VALUE(DefinitionJson,'$.grain') IS NOT NULL AND JSON_QUERY(DefinitionJson,'$.fields') IS NOT NULL AND JSON_VALUE(DefinitionJson,'$.fields[0].id') IS NOT NULL AND JSON_QUERY(DefinitionJson,'$.source') IS NULL AND JSON_VALUE(DefinitionJson,'$.connectionString') IS NULL)
);
CREATE TABLE drp.DatasetGrants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    CanRead bit NOT NULL,
    CanQuery bit NOT NULL,
    IsEnabled bit NOT NULL,
    CONSTRAINT PK_DatasetGrants PRIMARY KEY(TenantId,AppId,MembershipId,DatasetId),
    CONSTRAINT FK_DatasetGrants_Membership FOREIGN KEY(TenantId,AppId,MembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId),
    CONSTRAINT FK_DatasetGrants_Dataset FOREIGN KEY(TenantId,DatasetId) REFERENCES drp.Datasets(TenantId,DatasetId),
    CONSTRAINT CK_DatasetGrants_QueryRequiresRead CHECK(CanQuery=0 OR CanRead=1)
);
EXEC(N'CREATE TRIGGER drp.TR_DatasetVersions_Immutable ON drp.DatasetVersions AFTER UPDATE,DELETE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.DatasetId=d.DatasetId AND i.Version=d.Version
 WHERE d.Status IN(N''Published'',N''Deprecated'',N''Retired'') AND
 (i.Version IS NULL OR DATALENGTH(i.DefinitionJson)<>DATALENGTH(d.DefinitionJson) OR i.DefinitionJson COLLATE Latin1_General_100_BIN2<>d.DefinitionJson COLLATE Latin1_General_100_BIN2 OR i.SourceAlias<>d.SourceAlias OR i.SchemaName<>d.SchemaName OR i.ObjectName<>d.ObjectName OR DATALENGTH(i.ColumnMappingsJson)<>DATALENGTH(d.ColumnMappingsJson) OR i.ColumnMappingsJson COLLATE Latin1_General_100_BIN2<>d.ColumnMappingsJson COLLATE Latin1_General_100_BIN2 OR NOT(i.Status=d.Status OR (d.Status=N''Published'' AND i.Status=N''Deprecated'') OR (d.Status=N''Deprecated'' AND i.Status=N''Retired''))))
 THROW 51001,''Published dataset versions are immutable.'',1;
END');
EXEC(N'CREATE TRIGGER drp.TR_TenantDataSources_ImmutableBinding ON drp.TenantDataSources AFTER UPDATE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.DatasetVersions v ON v.TenantId=d.TenantId AND v.SourceAlias=d.Alias AND v.Status IN(N''Published'',N''Deprecated'',N''Retired'')
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.Alias=d.Alias
 WHERE i.Alias IS NULL OR i.SecretReference<>d.SecretReference OR i.ServerName<>d.ServerName OR i.DatabaseName<>d.DatabaseName)
 THROW 51002,''A published source binding is immutable.'',1;
END');
CREATE ROLE drp_runtime AUTHORIZATION dbo;
GRANT SELECT ON OBJECT::drp.Tenants TO drp_runtime;
GRANT SELECT ON OBJECT::drp.Applications TO drp_runtime;
GRANT SELECT ON OBJECT::drp.ApplicationTenants TO drp_runtime;
GRANT SELECT ON OBJECT::drp.Memberships TO drp_runtime;
GRANT SELECT ON OBJECT::drp.TenantDataSources TO drp_runtime;
GRANT SELECT ON OBJECT::drp.Datasets TO drp_runtime;
GRANT SELECT ON OBJECT::drp.DatasetVersions TO drp_runtime;
GRANT SELECT ON OBJECT::drp.DatasetGrants TO drp_runtime;
GRANT SELECT ON OBJECT::drp.SchemaMigrations TO drp_runtime;
GRANT VIEW DEFINITION ON SCHEMA::drp TO drp_runtime;
