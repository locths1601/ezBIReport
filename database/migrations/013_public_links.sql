IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-029: public links ("Publish to web"). A link is a hidden API client (drp.ApiClients, migration 012) with grants on
-- one published artifact; this table holds what only links have: the SHA-256 of the URL secret (the secret itself is
-- never stored), the artifact, the locks the server adds to every query and the revocation record. Expiry and the
-- enabled state live on the client and its membership, so the existing per-request checks stop a revoked link.
-- A hidden client is marked on the client row itself, so it can never be mistaken for an ordinary API client
-- (client credentials, the API clients screen), even if link rows were removed by hand.
ALTER TABLE drp.ApiClients ADD IsPublicLink bit NOT NULL CONSTRAINT DF_ApiClients_IsPublicLink DEFAULT 0;
CREATE TABLE drp.PublicLinks (
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    LinkId uniqueidentifier NOT NULL,
    ClientId uniqueidentifier NOT NULL,
    ArtifactId uniqueidentifier NOT NULL,
    Title nvarchar(200) NOT NULL,
    SecretHash binary(32) NOT NULL,
    LockedFiltersJson nvarchar(max) NOT NULL,
    LockedParametersJson nvarchar(max) NOT NULL,
    AllowExport bit NOT NULL,
    CreatedBy uniqueidentifier NOT NULL,
    CreatedAt datetime2(0) NOT NULL CONSTRAINT DF_PublicLinks_CreatedAt DEFAULT SYSUTCDATETIME(),
    RevokedAt datetime2(0) NULL,
    RevokedBy uniqueidentifier NULL,
    CONSTRAINT PK_PublicLinks PRIMARY KEY (LinkId),
    CONSTRAINT UQ_PublicLinks_Secret UNIQUE (SecretHash),
    CONSTRAINT UQ_PublicLinks_Client UNIQUE (ClientId),
    CONSTRAINT FK_PublicLinks_Client FOREIGN KEY (ClientId) REFERENCES drp.ApiClients(ClientId),
    CONSTRAINT FK_PublicLinks_Artifact FOREIGN KEY (TenantId,AppId,ArtifactId) REFERENCES drp.Artifacts(TenantId,AppId,ArtifactId),
    CONSTRAINT CK_PublicLinks_Text CHECK(LEN(TRIM(Title))>0 AND ISJSON(LockedFiltersJson)=1 AND ISJSON(LockedParametersJson)=1
        AND ((RevokedAt IS NULL AND RevokedBy IS NULL) OR (RevokedAt IS NOT NULL AND RevokedBy IS NOT NULL)))
);
CREATE INDEX IX_PublicLinks_Workspace ON drp.PublicLinks(TenantId,AppId);
-- Runtime: administrators create and revoke links; anonymous sessions look a link up by its secret hash.
GRANT SELECT, INSERT, UPDATE ON OBJECT::drp.PublicLinks TO drp_runtime;
