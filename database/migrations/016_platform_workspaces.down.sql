IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- Reverses 016_platform_workspaces.sql. Platform administrators, workspace switches and creation dates are lost;
-- tenants and enrollments created through the platform area stay.
REVOKE SELECT ON OBJECT::drp.PlatformAdministrators FROM drp_runtime;
REVOKE SELECT, INSERT, UPDATE ON OBJECT::drp.WorkspaceSettings FROM drp_runtime;
REVOKE INSERT, UPDATE ON OBJECT::drp.ApplicationTenants FROM drp_runtime;
REVOKE INSERT, UPDATE ON OBJECT::drp.Tenants FROM drp_runtime;
DROP INDEX IX_Memberships_Identity ON drp.Memberships;
ALTER TABLE drp.ApplicationTenants DROP CONSTRAINT DF_ApplicationTenants_CreatedAt;
ALTER TABLE drp.ApplicationTenants DROP COLUMN CreatedAt, CreatedBy;
DROP TABLE drp.WorkspaceSettings;
DROP TABLE drp.PlatformAdministrators;
