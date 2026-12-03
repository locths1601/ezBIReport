IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-031 / TASK-029: editable data sources and per-source access for Data Engineers.
-- 1. Display name, description and the last connection test on each source.
ALTER TABLE drp.TenantDataSources ADD
    DisplayName nvarchar(100) NULL,
    Description nvarchar(500) NULL,
    LastTestStatus nvarchar(16) COLLATE Latin1_General_100_BIN2 NULL,
    LastTestedAt datetime2(0) NULL;
EXEC(N'ALTER TABLE drp.TenantDataSources ADD CONSTRAINT CK_TenantDataSources_Details CHECK(
    (DisplayName IS NULL OR (LEN(DisplayName)>0 AND DATALENGTH(DisplayName)=DATALENGTH(TRIM(DisplayName))))
    AND (Description IS NULL OR LEN(TRIM(Description))>0)
    AND ((LastTestStatus IS NULL AND LastTestedAt IS NULL) OR (LastTestStatus IN(N''healthy'',N''unavailable'') AND LastTestedAt IS NOT NULL)))');
-- 2. A published binding keeps its alias, server and database. The credential (secret reference) may rotate:
--    the API only accepts a new reference that resolves to the same server and database.
DROP TRIGGER drp.TR_TenantDataSources_ImmutableBinding;
EXEC(N'CREATE TRIGGER drp.TR_TenantDataSources_ImmutableBinding ON drp.TenantDataSources AFTER UPDATE AS
BEGIN
 SET NOCOUNT ON;
 IF EXISTS(SELECT 1 FROM deleted d JOIN drp.DatasetVersions v ON v.TenantId=d.TenantId AND v.SourceAlias=d.Alias AND v.Status IN(N''Published'',N''Deprecated'',N''Retired'')
 LEFT JOIN inserted i ON i.TenantId=d.TenantId AND i.Alias=d.Alias
 WHERE i.Alias IS NULL OR i.ServerName<>d.ServerName OR i.DatabaseName<>d.DatabaseName)
 THROW 51002,''A published source binding is immutable.'',1;
END');
-- 3. Per-source grants for user memberships. A row grants Use (build datasets on the source's approved objects);
--    CanManage=1 adds Manage (edit, test, enable or disable the source and approve its objects).
CREATE TABLE drp.DataSourceGrants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Alias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    CanManage bit NOT NULL,
    GrantedBy nvarchar(256) COLLATE Latin1_General_100_BIN2 NOT NULL,
    GrantedAt datetime2(0) NOT NULL CONSTRAINT DF_DataSourceGrants_GrantedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_DataSourceGrants PRIMARY KEY(TenantId,AppId,Alias,MembershipId),
    CONSTRAINT FK_DataSourceGrants_Source FOREIGN KEY(TenantId,Alias) REFERENCES drp.TenantDataSources(TenantId,Alias),
    CONSTRAINT FK_DataSourceGrants_Membership FOREIGN KEY(TenantId,AppId,MembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId),
    CONSTRAINT CK_DataSourceGrants_Text CHECK(LEN(GrantedBy)>0)
);
CREATE INDEX IX_DataSourceGrants_Member ON drp.DataSourceGrants(TenantId,AppId,MembershipId);
-- 4. Effective source access: CanManageSources=1 manages every source of the tenant; otherwise the direct grants.
--    TASK-030 adds group grants here, so every check keeps reading this one view.
EXEC(N'CREATE VIEW drp.EffectiveDataSourceGrants AS
SELECT x.TenantId,x.AppId,x.MembershipId,x.Alias,CAST(MAX(x.CanManage) AS bit) AS CanManage
FROM (
 SELECT s.TenantId,p.AppId,p.MembershipId,s.Alias,1 AS CanManage
 FROM drp.DatasetAuthorPermissions p JOIN drp.TenantDataSources s ON s.TenantId=p.TenantId
 WHERE p.IsEnabled=1 AND p.CanManageSources=1
 UNION ALL
 SELECT g.TenantId,g.AppId,g.MembershipId,g.Alias,CAST(g.CanManage AS int) FROM drp.DataSourceGrants g
) x
GROUP BY x.TenantId,x.AppId,x.MembershipId,x.Alias');
-- 5. Nobody loses access: Data Engineers who could use every source before keep Use on the sources that exist now.
EXEC(N'INSERT drp.DataSourceGrants(TenantId,AppId,Alias,MembershipId,CanManage,GrantedBy)
SELECT p.TenantId,p.AppId,s.Alias,p.MembershipId,0,N''migration:014''
FROM drp.DatasetAuthorPermissions p JOIN drp.TenantDataSources s ON s.TenantId=p.TenantId
WHERE p.IsEnabled=1 AND p.CanDiscover=1 AND p.CanManageSources=0');
-- Data source administration runs as drp_dataset_author; the runtime role only reads effective access.
GRANT INSERT, UPDATE, DELETE ON OBJECT::drp.DataSourceGrants TO drp_dataset_author;
GRANT UPDATE(DisplayName,Description,SecretReference,ImportSecretReference,LastTestStatus,LastTestedAt) ON OBJECT::drp.TenantDataSources TO drp_dataset_author;
GRANT SELECT ON OBJECT::drp.EffectiveDataSourceGrants TO drp_runtime;
