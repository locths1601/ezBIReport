IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-026 phase 1: DRP user accounts. A user signs in with a login name and password and is linked to
-- memberships through Issuer = <DRP issuer>, Subject = <UserId>. Permissions stay in the existing
-- membership and grant tables. Passwords are stored only as PBKDF2 hashes; refresh tokens only as SHA-256.
CREATE TABLE drp.Users (
    UserId uniqueidentifier NOT NULL CONSTRAINT PK_Users PRIMARY KEY,
    LoginName nvarchar(100) COLLATE Latin1_General_100_CI_AS NOT NULL,
    DisplayName nvarchar(200) NOT NULL,
    Email nvarchar(254) NULL,
    PasswordHash varchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    MustChangePassword bit NOT NULL,
    FailedAttempts int NOT NULL CONSTRAINT DF_Users_FailedAttempts DEFAULT 0,
    LockoutUntil datetime2(0) NULL,
    PasswordChangedAt datetime2(0) NOT NULL,
    LastSignInAt datetime2(0) NULL,
    CreatedAt datetime2(0) NOT NULL CONSTRAINT DF_Users_CreatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Users_LoginName UNIQUE(LoginName),
    CONSTRAINT CK_Users_Text CHECK(LEN(LoginName)>=3 AND DATALENGTH(LoginName)=DATALENGTH(TRIM(LoginName)) AND LEN(TRIM(DisplayName))>0 AND LEN(PasswordHash)>20 AND FailedAttempts>=0)
);
CREATE TABLE drp.RefreshTokens (
    TokenHash binary(32) NOT NULL CONSTRAINT PK_RefreshTokens PRIMARY KEY,
    UserId uniqueidentifier NOT NULL,
    FamilyId uniqueidentifier NOT NULL,
    IssuedAt datetime2(0) NOT NULL,
    ExpiresAt datetime2(0) NOT NULL,
    FamilyExpiresAt datetime2(0) NOT NULL,
    UsedAt datetime2(0) NULL,
    RevokedAt datetime2(0) NULL,
    CONSTRAINT FK_RefreshTokens_User FOREIGN KEY(UserId) REFERENCES drp.Users(UserId),
    CONSTRAINT CK_RefreshTokens_Expiry CHECK(ExpiresAt>IssuedAt AND FamilyExpiresAt>=ExpiresAt)
);
CREATE INDEX IX_RefreshTokens_Family ON drp.RefreshTokens(FamilyId);
CREATE INDEX IX_RefreshTokens_User ON drp.RefreshTokens(UserId);
CREATE TABLE drp.AuthAudit (
    AuditId bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_AuthAudit PRIMARY KEY,
    OccurredAt datetime2(3) NOT NULL CONSTRAINT DF_AuthAudit_OccurredAt DEFAULT SYSUTCDATETIME(),
    Event nvarchar(40) COLLATE Latin1_General_100_BIN2 NOT NULL,
    Outcome nvarchar(20) COLLATE Latin1_General_100_BIN2 NOT NULL,
    UserId uniqueidentifier NULL,
    ActorUserId uniqueidentifier NULL,
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NULL,
    ClientAddress nvarchar(64) NULL,
    Detail nvarchar(300) NULL,
    CONSTRAINT CK_AuthAudit_Text CHECK(LEN(Event)>0 AND LEN(Outcome)>0)
);
EXEC(N'CREATE TRIGGER drp.TR_AuthAudit_Immutable ON drp.AuthAudit AFTER UPDATE,DELETE AS BEGIN SET NOCOUNT ON; IF EXISTS(SELECT 1 FROM deleted) THROW 51040,''Authentication audit records are immutable.'',1; END');
-- Tenant administrators manage the users and grants of their workspace.
ALTER TABLE drp.Memberships ADD CanManageUsers bit NOT NULL CONSTRAINT DF_Memberships_CanManageUsers DEFAULT 0;
-- Runtime: sign-in, refresh and password change; user administration (checked per request by CanManageUsers).
GRANT SELECT, INSERT, UPDATE ON OBJECT::drp.Users TO drp_runtime;
GRANT SELECT, INSERT, UPDATE ON OBJECT::drp.RefreshTokens TO drp_runtime;
GRANT SELECT, INSERT ON OBJECT::drp.AuthAudit TO drp_runtime;
GRANT INSERT, UPDATE ON OBJECT::drp.Memberships TO drp_runtime;
GRANT INSERT, UPDATE, DELETE ON OBJECT::drp.DatasetGrants TO drp_runtime;
GRANT INSERT, UPDATE ON OBJECT::drp.DatasetAuthorPermissions TO drp_runtime;
GRANT UPDATE, DELETE ON OBJECT::drp.ArtifactGrants TO drp_runtime;
