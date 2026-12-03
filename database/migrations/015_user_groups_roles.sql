IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-031 / TASK-030: user groups with preset roles, group grants and effective access.
-- Effective access = a membership's own flags and grants OR those of every enabled group it belongs to (allow-only).
-- Every grant check reads the Effective* views, so one place decides access.
CREATE TABLE drp.UserGroups (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    GroupId uniqueidentifier NOT NULL,
    Name nvarchar(100) COLLATE Latin1_General_100_CI_AS NOT NULL,
    Description nvarchar(500) NULL,
    Role nvarchar(20) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    CreatedBy uniqueidentifier NOT NULL,
    CreatedAt datetime2(0) NOT NULL CONSTRAINT DF_UserGroups_CreatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedAt datetime2(0) NOT NULL CONSTRAINT DF_UserGroups_UpdatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT PK_UserGroups PRIMARY KEY(TenantId,AppId,GroupId),
    CONSTRAINT UQ_UserGroups_Name UNIQUE(TenantId,AppId,Name),
    CONSTRAINT FK_UserGroups_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId),
    CONSTRAINT CK_UserGroups_Text CHECK(LEN(Name)>0 AND DATALENGTH(Name)=DATALENGTH(TRIM(Name)) AND (Description IS NULL OR LEN(TRIM(Description))>0)
        AND Role IN(N'viewer',N'reportCreator',N'dataEngineer',N'admin'))
);
CREATE TABLE drp.UserGroupMembers (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    GroupId uniqueidentifier NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    CONSTRAINT PK_UserGroupMembers PRIMARY KEY(TenantId,AppId,GroupId,MembershipId),
    CONSTRAINT FK_UserGroupMembers_Group FOREIGN KEY(TenantId,AppId,GroupId) REFERENCES drp.UserGroups(TenantId,AppId,GroupId),
    CONSTRAINT FK_UserGroupMembers_Membership FOREIGN KEY(TenantId,AppId,MembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId)
);
CREATE INDEX IX_UserGroupMembers_Member ON drp.UserGroupMembers(TenantId,AppId,MembershipId);
CREATE TABLE drp.GroupDatasetGrants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    GroupId uniqueidentifier NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    CanRead bit NOT NULL,
    CanQuery bit NOT NULL,
    CONSTRAINT PK_GroupDatasetGrants PRIMARY KEY(TenantId,AppId,GroupId,DatasetId),
    CONSTRAINT FK_GroupDatasetGrants_Group FOREIGN KEY(TenantId,AppId,GroupId) REFERENCES drp.UserGroups(TenantId,AppId,GroupId),
    CONSTRAINT FK_GroupDatasetGrants_Dataset FOREIGN KEY(TenantId,DatasetId) REFERENCES drp.Datasets(TenantId,DatasetId),
    CONSTRAINT CK_GroupDatasetGrants_Read CHECK(CanRead=1)
);
CREATE TABLE drp.GroupArtifactGrants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    GroupId uniqueidentifier NOT NULL,
    ArtifactId uniqueidentifier NOT NULL,
    CanRead bit NOT NULL,
    CanEdit bit NOT NULL,
    CanPublish bit NOT NULL,
    CanExecute bit NOT NULL,
    CanExport bit NOT NULL,
    CONSTRAINT PK_GroupArtifactGrants PRIMARY KEY(TenantId,AppId,GroupId,ArtifactId),
    CONSTRAINT FK_GroupArtifactGrants_Group FOREIGN KEY(TenantId,AppId,GroupId) REFERENCES drp.UserGroups(TenantId,AppId,GroupId),
    CONSTRAINT FK_GroupArtifactGrants_Artifact FOREIGN KEY(TenantId,AppId,ArtifactId) REFERENCES drp.Artifacts(TenantId,AppId,ArtifactId),
    CONSTRAINT CK_GroupArtifactGrants_Rights CHECK(CanRead=1 AND (CanExport=0 OR CanExecute=1))
);
CREATE TABLE drp.GroupDataSourceGrants (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    GroupId uniqueidentifier NOT NULL,
    Alias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    CanManage bit NOT NULL,
    CONSTRAINT PK_GroupDataSourceGrants PRIMARY KEY(TenantId,AppId,GroupId,Alias),
    CONSTRAINT FK_GroupDataSourceGrants_Group FOREIGN KEY(TenantId,AppId,GroupId) REFERENCES drp.UserGroups(TenantId,AppId,GroupId),
    CONSTRAINT FK_GroupDataSourceGrants_Source FOREIGN KEY(TenantId,Alias) REFERENCES drp.TenantDataSources(TenantId,Alias)
);
-- Preset roles as capability flags: viewer (none), reportCreator (create), dataEngineer (create, discover, manage, publish),
-- admin (everything). A role never grants data access by itself; data comes from grants (docs/AUTH.md).
EXEC(N'CREATE VIEW drp.EffectiveMembershipCapabilities AS
SELECT x.TenantId,x.AppId,x.MembershipId,
 CAST(MAX(x.CanCreateArtifact) AS bit) AS CanCreateArtifact,CAST(MAX(x.CanManageUsers) AS bit) AS CanManageUsers,
 CAST(MAX(x.CanDiscover) AS bit) AS CanDiscover,CAST(MAX(x.CanManage) AS bit) AS CanManage,
 CAST(MAX(x.CanPublish) AS bit) AS CanPublish,CAST(MAX(x.CanManageSources) AS bit) AS CanManageSources
FROM (
 SELECT m.TenantId,m.AppId,m.MembershipId,CAST(m.CanCreateArtifact AS int) AS CanCreateArtifact,CAST(m.CanManageUsers AS int) AS CanManageUsers,
  CAST(ISNULL(p.CanDiscover,0) AS int) AS CanDiscover,CAST(ISNULL(p.CanManage,0) AS int) AS CanManage,
  CAST(ISNULL(p.CanPublish,0) AS int) AS CanPublish,CAST(ISNULL(p.CanManageSources,0) AS int) AS CanManageSources
 FROM drp.Memberships m
 LEFT JOIN drp.DatasetAuthorPermissions p ON p.TenantId=m.TenantId AND p.AppId=m.AppId AND p.MembershipId=m.MembershipId AND p.IsEnabled=1
 UNION ALL
 SELECT gm.TenantId,gm.AppId,gm.MembershipId,
  CASE WHEN g.Role IN(N''reportCreator'',N''dataEngineer'',N''admin'') THEN 1 ELSE 0 END,
  CASE WHEN g.Role=N''admin'' THEN 1 ELSE 0 END,
  CASE WHEN g.Role IN(N''dataEngineer'',N''admin'') THEN 1 ELSE 0 END,
  CASE WHEN g.Role IN(N''dataEngineer'',N''admin'') THEN 1 ELSE 0 END,
  CASE WHEN g.Role IN(N''dataEngineer'',N''admin'') THEN 1 ELSE 0 END,
  CASE WHEN g.Role=N''admin'' THEN 1 ELSE 0 END
 FROM drp.UserGroupMembers gm
 JOIN drp.UserGroups g ON g.TenantId=gm.TenantId AND g.AppId=gm.AppId AND g.GroupId=gm.GroupId AND g.IsEnabled=1
) x
GROUP BY x.TenantId,x.AppId,x.MembershipId');
EXEC(N'CREATE VIEW drp.EffectiveDatasetGrants AS
SELECT x.TenantId,x.AppId,x.MembershipId,x.DatasetId,CAST(MAX(x.CanRead) AS bit) AS CanRead,CAST(MAX(x.CanQuery) AS bit) AS CanQuery
FROM (
 SELECT d.TenantId,d.AppId,d.MembershipId,d.DatasetId,CAST(d.CanRead AS int) AS CanRead,CAST(d.CanQuery AS int) AS CanQuery
 FROM drp.DatasetGrants d WHERE d.IsEnabled=1
 UNION ALL
 SELECT gm.TenantId,gm.AppId,gm.MembershipId,gd.DatasetId,CAST(gd.CanRead AS int),CAST(gd.CanQuery AS int)
 FROM drp.GroupDatasetGrants gd
 JOIN drp.UserGroups g ON g.TenantId=gd.TenantId AND g.AppId=gd.AppId AND g.GroupId=gd.GroupId AND g.IsEnabled=1
 JOIN drp.UserGroupMembers gm ON gm.TenantId=gd.TenantId AND gm.AppId=gd.AppId AND gm.GroupId=gd.GroupId
) x
GROUP BY x.TenantId,x.AppId,x.MembershipId,x.DatasetId');
EXEC(N'CREATE VIEW drp.EffectiveArtifactGrants AS
SELECT x.TenantId,x.AppId,x.MembershipId,x.ArtifactId,CAST(MAX(x.CanRead) AS bit) AS CanRead,CAST(MAX(x.CanEdit) AS bit) AS CanEdit,
 CAST(MAX(x.CanPublish) AS bit) AS CanPublish,CAST(MAX(x.CanExecute) AS bit) AS CanExecute,CAST(MAX(x.CanExport) AS bit) AS CanExport
FROM (
 SELECT a.TenantId,a.AppId,a.MembershipId,a.ArtifactId,CAST(a.CanRead AS int) AS CanRead,CAST(a.CanEdit AS int) AS CanEdit,
  CAST(a.CanPublish AS int) AS CanPublish,CAST(a.CanExecute AS int) AS CanExecute,CAST(a.CanExport AS int) AS CanExport
 FROM drp.ArtifactGrants a WHERE a.IsEnabled=1
 UNION ALL
 SELECT gm.TenantId,gm.AppId,gm.MembershipId,ga.ArtifactId,CAST(ga.CanRead AS int),CAST(ga.CanEdit AS int),
  CAST(ga.CanPublish AS int),CAST(ga.CanExecute AS int),CAST(ga.CanExport AS int)
 FROM drp.GroupArtifactGrants ga
 JOIN drp.UserGroups g ON g.TenantId=ga.TenantId AND g.AppId=ga.AppId AND g.GroupId=ga.GroupId AND g.IsEnabled=1
 JOIN drp.UserGroupMembers gm ON gm.TenantId=ga.TenantId AND gm.AppId=ga.AppId AND gm.GroupId=ga.GroupId
) x
GROUP BY x.TenantId,x.AppId,x.MembershipId,x.ArtifactId');
-- Source access now also comes from group grants, and "every source" from the effective capability (Admin groups).
DROP VIEW drp.EffectiveDataSourceGrants;
EXEC(N'CREATE VIEW drp.EffectiveDataSourceGrants AS
SELECT x.TenantId,x.AppId,x.MembershipId,x.Alias,CAST(MAX(x.CanManage) AS bit) AS CanManage
FROM (
 SELECT s.TenantId,c.AppId,c.MembershipId,s.Alias,1 AS CanManage
 FROM drp.EffectiveMembershipCapabilities c JOIN drp.TenantDataSources s ON s.TenantId=c.TenantId
 WHERE c.CanManageSources=1
 UNION ALL
 SELECT d.TenantId,d.AppId,d.MembershipId,d.Alias,CAST(d.CanManage AS int) FROM drp.DataSourceGrants d
 UNION ALL
 SELECT gm.TenantId,gm.AppId,gm.MembershipId,gs.Alias,CAST(gs.CanManage AS int)
 FROM drp.GroupDataSourceGrants gs
 JOIN drp.UserGroups g ON g.TenantId=gs.TenantId AND g.AppId=gs.AppId AND g.GroupId=gs.GroupId AND g.IsEnabled=1
 JOIN drp.UserGroupMembers gm ON gm.TenantId=gs.TenantId AND gm.AppId=gs.AppId AND gm.GroupId=gs.GroupId
) x
GROUP BY x.TenantId,x.AppId,x.MembershipId,x.Alias');
-- Runtime: administrators manage groups (checked per request by the effective Admin capability); every check reads the views.
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::drp.UserGroups TO drp_runtime;
GRANT SELECT, INSERT, DELETE ON OBJECT::drp.UserGroupMembers TO drp_runtime;
GRANT SELECT, INSERT, DELETE ON OBJECT::drp.GroupDatasetGrants TO drp_runtime;
GRANT SELECT, INSERT, DELETE ON OBJECT::drp.GroupArtifactGrants TO drp_runtime;
GRANT SELECT, INSERT, DELETE ON OBJECT::drp.GroupDataSourceGrants TO drp_runtime;
GRANT SELECT ON OBJECT::drp.EffectiveMembershipCapabilities TO drp_runtime;
GRANT SELECT ON OBJECT::drp.EffectiveDatasetGrants TO drp_runtime;
GRANT SELECT ON OBJECT::drp.EffectiveArtifactGrants TO drp_runtime;
-- Dropping and re-creating the view dropped its grant (014); grant it again.
GRANT SELECT ON OBJECT::drp.EffectiveDataSourceGrants TO drp_runtime;
