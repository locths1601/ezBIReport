IF @@TRANCOUNT=0 THROW 51003,'Use the explicit transactional metadata migration runner.',1;
-- ADR-037 / TASK-037: registry of design-time stored-procedure results cached in the tenant source database
-- (reporting_cache.t_<CacheId N>). The cache tables live in the customer database; this table only says which exist,
-- for which tenant, app, source and key, and until when. A row never holds data from the procedure.
-- No foreign keys: a cache row must never block removing a dataset, a data source or a workspace. The API's
-- cleanup job removes rows whose table it dropped, and rows left behind by a removed source.
CREATE TABLE drp.ProcedureResultCache (
    CacheId uniqueidentifier NOT NULL CONSTRAINT PK_ProcedureResultCache PRIMARY KEY,
    TenantId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    AppId nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    SourceAlias nvarchar(64) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatasetId nvarchar(200) COLLATE Latin1_General_100_BIN2 NOT NULL,
    DatasetVersion int NOT NULL,
    -- SHA-256 of tenant, app, dataset, version, published schema hash and the effective parameter values.
    KeyHash binary(32) NOT NULL,
    Status nvarchar(16) COLLATE Latin1_General_100_BIN2 NOT NULL,
    [RowCount] int NULL,
    CreatedUtc datetime2(3) NOT NULL CONSTRAINT DF_ProcedureResultCache_CreatedUtc DEFAULT SYSUTCDATETIME(),
    -- When the procedure ran (the "Data as of" time); set when the result becomes ready.
    BuiltUtc datetime2(3) NULL,
    ExpiresUtc datetime2(3) NOT NULL,
    CONSTRAINT CK_ProcedureResultCache_Status CHECK(Status IN (N'building',N'ready',N'dropping')),
    CONSTRAINT CK_ProcedureResultCache_Ready CHECK(Status<>N'ready' OR (BuiltUtc IS NOT NULL AND [RowCount] IS NOT NULL AND [RowCount]>=0)),
    CONSTRAINT CK_ProcedureResultCache_Text CHECK(LEN(TenantId)>0 AND LEN(AppId)>0 AND LEN(SourceAlias)>0 AND LEN(DatasetId)>0 AND DatasetVersion>0)
);
-- At most one live result (being built or ready) per key and source: a second build of the same key is refused.
CREATE UNIQUE INDEX UX_ProcedureResultCache_Live ON drp.ProcedureResultCache(TenantId,SourceAlias,KeyHash)
    WHERE Status IN (N'building',N'ready');
-- The per-source limit (oldest ready first) and the cleanup job's expiry scan.
CREATE INDEX IX_ProcedureResultCache_Source ON drp.ProcedureResultCache(TenantId,SourceAlias,Status,ExpiresUtc);
CREATE INDEX IX_ProcedureResultCache_Expiry ON drp.ProcedureResultCache(Status,ExpiresUtc);
GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::drp.ProcedureResultCache TO drp_runtime;
