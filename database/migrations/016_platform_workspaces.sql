IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-032 / TASK-032: platform administrators manage workspaces (tenant/app enrollments) without data access.
-- Platform administrators are DRP accounts listed here. Only the command line (an admin connection) grants or revokes,
-- so the runtime role can read this table but never change it.
CREATE TABLE drp.PlatformAdministrators (
    UserId uniqueidentifier NOT NULL CONSTRAINT PK_PlatformAdministrators PRIMARY KEY,
    GrantedAt datetime2(0) NOT NULL CONSTRAINT DF_PlatformAdministrators_GrantedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_PlatformAdministrators_User FOREIGN KEY(UserId) REFERENCES drp.Users(UserId)
);
-- Per-workspace switches. A workspace without a row keeps its earlier behaviour (public links follow the deployment
-- settings); a workspace created by a platform administrator gets a row with public links off.
CREATE TABLE drp.WorkspaceSettings (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    PublicLinksEnabled bit NOT NULL,
    UpdatedAt datetime2(0) NOT NULL CONSTRAINT DF_WorkspaceSettings_UpdatedAt DEFAULT SYSUTCDATETIME(),
    UpdatedBy uniqueidentifier NULL,
    CONSTRAINT PK_WorkspaceSettings PRIMARY KEY(TenantId,AppId),
    CONSTRAINT FK_WorkspaceSettings_Enrollment FOREIGN KEY(TenantId,AppId) REFERENCES drp.ApplicationTenants(TenantId,AppId)
);
-- When and by whom a workspace was created; NULL for workspaces enrolled before this migration.
ALTER TABLE drp.ApplicationTenants ADD
    CreatedAt datetime2(0) NULL CONSTRAINT DF_ApplicationTenants_CreatedAt DEFAULT SYSUTCDATETIME(),
    CreatedBy uniqueidentifier NULL;
-- Sign-in lists a person's workspaces and TASK-031 looks for an account's other memberships by identity.
CREATE INDEX IX_Memberships_Identity ON drp.Memberships(Issuer,Subject) INCLUDE(IsEnabled);
GRANT INSERT, UPDATE ON OBJECT::drp.Tenants TO drp_runtime;
GRANT INSERT, UPDATE ON OBJECT::drp.ApplicationTenants TO drp_runtime;
GRANT SELECT, INSERT, UPDATE ON OBJECT::drp.WorkspaceSettings TO drp_runtime;
GRANT SELECT ON OBJECT::drp.PlatformAdministrators TO drp_runtime;
