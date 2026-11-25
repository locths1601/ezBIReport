IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-026 phase 2: API clients for other systems (OAuth 2.0 client credentials). A client is a membership of
-- one workspace (Issuer = <DRP issuer>, Subject = 'client:' + ClientId in N format), so it receives dataset and
-- report grants exactly like a user. Its secret is stored only as SHA-256 (256-bit random secrets need no slow
-- hash). Scopes narrow what the grants allow; they never widen it.
CREATE TABLE drp.ApiClients (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    ClientId uniqueidentifier NOT NULL,
    MembershipId uniqueidentifier NOT NULL,
    DisplayName nvarchar(200) NOT NULL,
    SecretHash binary(32) NOT NULL,
    Scopes varchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    IsEnabled bit NOT NULL,
    ExpiresAt datetime2(0) NULL,
    CreatedBy uniqueidentifier NOT NULL,
    CreatedAt datetime2(0) NOT NULL CONSTRAINT DF_ApiClients_CreatedAt DEFAULT SYSUTCDATETIME(),
    SecretRotatedAt datetime2(0) NOT NULL,
    LastUsedAt datetime2(0) NULL,
    CONSTRAINT PK_ApiClients PRIMARY KEY (ClientId),
    CONSTRAINT UQ_ApiClients_Membership UNIQUE (TenantId,AppId,MembershipId),
    CONSTRAINT FK_ApiClients_Membership FOREIGN KEY (TenantId,AppId,MembershipId) REFERENCES drp.Memberships(TenantId,AppId,MembershipId),
    CONSTRAINT CK_ApiClients_Text CHECK(LEN(TRIM(DisplayName))>0 AND LEN(Scopes)>0)
);
CREATE INDEX IX_ApiClients_Workspace ON drp.ApiClients(TenantId,AppId);
-- Runtime: issue client tokens (records LastUsedAt) and let workspace administrators manage clients.
GRANT SELECT, INSERT, UPDATE ON OBJECT::drp.ApiClients TO drp_runtime;
