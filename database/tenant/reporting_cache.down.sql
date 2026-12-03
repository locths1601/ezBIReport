-- Reverses reporting_cache.sql (ADR-037 D6) in one tenant source database. Always safe: cache tables are disposable
-- copies of procedure results that DRP rebuilds on demand. Nothing outside the reporting_cache schema is touched,
-- except the CREATE TABLE grant the setup script gave the writer (kept if Excel import still needs it, see below).
--   @Writer      the same writer database user as in reporting_cache.sql.
--   @ReaderRole  the same reader role.
--   @KeepCreateTable  1 when the writer still imports Excel files (reporting_import needs CREATE TABLE).
SET NOCOUNT ON;
SET XACT_ABORT ON;
DECLARE @Writer sysname = N'<writer database user>';
DECLARE @ReaderRole sysname = N'drp_query_reader';
DECLARE @KeepCreateTable bit = 1;

IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb') OR OBJECT_ID(N'drp.SchemaMigrations') IS NOT NULL
    THROW 51050, 'Run this script in the tenant source database, not in a system or DRP metadata database.', 1;

BEGIN TRANSACTION;
DECLARE @sql nvarchar(max) = N'';
-- Every object in the schema is a cache table; drop them all, then the schema and its owner.
SELECT @sql += N'DROP TABLE reporting_cache.' + QUOTENAME(t.name) + N';'
FROM sys.tables t WHERE t.schema_id = SCHEMA_ID(N'reporting_cache');
EXEC sys.sp_executesql @sql;
IF SCHEMA_ID(N'reporting_cache') IS NOT NULL
BEGIN
    IF DATABASE_PRINCIPAL_ID(@Writer) IS NOT NULL
    BEGIN
        SET @sql = N'REVOKE ALTER, INSERT, SELECT, REFERENCES, VIEW DEFINITION ON SCHEMA::reporting_cache FROM ' + QUOTENAME(@Writer) + N';';
        EXEC sys.sp_executesql @sql;
    END
    IF DATABASE_PRINCIPAL_ID(@ReaderRole) IS NOT NULL
    BEGIN
        SET @sql = N'REVOKE SELECT ON SCHEMA::reporting_cache FROM ' + QUOTENAME(@ReaderRole) + N';';
        EXEC sys.sp_executesql @sql;
    END
    IF EXISTS (SELECT 1 FROM sys.objects WHERE schema_id = SCHEMA_ID(N'reporting_cache'))
        THROW 51055, 'reporting_cache still holds objects that are not tables. Check them before dropping the schema.', 1;
    EXEC (N'DROP SCHEMA reporting_cache;');
END
IF DATABASE_PRINCIPAL_ID(N'drp_cache_owner') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sys.schemas WHERE principal_id = DATABASE_PRINCIPAL_ID(N'drp_cache_owner'))
    DROP USER drp_cache_owner;
IF @KeepCreateTable = 0 AND DATABASE_PRINCIPAL_ID(@Writer) IS NOT NULL
BEGIN
    SET @sql = N'REVOKE CREATE TABLE FROM ' + QUOTENAME(@Writer) + N';';
    EXEC sys.sp_executesql @sql;
END
COMMIT TRANSACTION;

SELECT N'reporting_cache removed' AS result;
