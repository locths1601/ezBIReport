IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Reverses 015_user_groups_roles.sql. Groups, their members and their grants are lost; direct grants are untouched.
REVOKE SELECT ON OBJECT::drp.EffectiveArtifactGrants FROM drp_runtime;
REVOKE SELECT ON OBJECT::drp.EffectiveDatasetGrants FROM drp_runtime;
REVOKE SELECT ON OBJECT::drp.EffectiveMembershipCapabilities FROM drp_runtime;
REVOKE SELECT, INSERT, DELETE ON OBJECT::drp.GroupDataSourceGrants FROM drp_runtime;
REVOKE SELECT, INSERT, DELETE ON OBJECT::drp.GroupArtifactGrants FROM drp_runtime;
REVOKE SELECT, INSERT, DELETE ON OBJECT::drp.GroupDatasetGrants FROM drp_runtime;
REVOKE SELECT, INSERT, DELETE ON OBJECT::drp.UserGroupMembers FROM drp_runtime;
REVOKE SELECT, INSERT, UPDATE, DELETE ON OBJECT::drp.UserGroups FROM drp_runtime;
-- Restores the 014 view byte for byte, so the schema fingerprint matches version 14.
DROP VIEW drp.EffectiveDataSourceGrants;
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
GRANT SELECT ON OBJECT::drp.EffectiveDataSourceGrants TO drp_runtime;
DROP VIEW drp.EffectiveArtifactGrants;
DROP VIEW drp.EffectiveDatasetGrants;
DROP VIEW drp.EffectiveMembershipCapabilities;
DROP TABLE drp.GroupDataSourceGrants;
DROP TABLE drp.GroupArtifactGrants;
DROP TABLE drp.GroupDatasetGrants;
DROP TABLE drp.UserGroupMembers;
DROP TABLE drp.UserGroups;
