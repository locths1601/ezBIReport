-- ADR-037 D6: design-time stored-procedure result cache, set up once per tenant SOURCE database by its DBA.
-- Run in the customer's source database (the database a DRP data source points at), never in DRP_Metadata.
-- Safe to run again. DRP never runs this script itself; until it has run, DRP keeps running procedures live.
--
-- Before running, set the two names below:
--   @Writer      the database user of the login behind the data source's Excel import writer (env:DRP_IMPORT_*).
--   @ReaderRole  the role the query login belongs to (ExcelImport__ReaderRole in the API settings, default drp_query_reader).
SET NOCOUNT ON;
SET XACT_ABORT ON;
DECLARE @Writer sysname = N'<writer database user>';
DECLARE @ReaderRole sysname = N'drp_query_reader';

IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb') OR OBJECT_ID(N'drp.SchemaMigrations') IS NOT NULL
    THROW 51050, 'Run this script in the tenant source database, not in a system or DRP metadata database.', 1;
IF DATABASE_PRINCIPAL_ID(@Writer) IS NULL OR (SELECT type FROM sys.database_principals WHERE name = @Writer) NOT IN ('S', 'U', 'E', 'X')
    THROW 51051, 'Set @Writer to the existing database user of the Excel import writer login.', 1;
IF DATABASE_PRINCIPAL_ID(@ReaderRole) IS NULL OR (SELECT type FROM sys.database_principals WHERE name = @ReaderRole) <> 'R'
    THROW 51052, 'Set @ReaderRole to the existing database role of the DRP query login.', 1;
IF @Writer IN (N'dbo', N'guest', N'public') OR IS_ROLEMEMBER(N'db_owner', @Writer) = 1
    THROW 51053, 'The writer must be a dedicated user, not dbo, guest or a db_owner member.', 1;

BEGIN TRANSACTION;
-- The schema belongs to a user without a login, not to dbo. Objects in it are then owned by that user, so no view
-- or procedure placed in reporting_cache could reach dbo tables through an ownership chain.
IF DATABASE_PRINCIPAL_ID(N'drp_cache_owner') IS NULL
    CREATE USER drp_cache_owner WITHOUT LOGIN;
IF SCHEMA_ID(N'reporting_cache') IS NULL
    EXEC (N'CREATE SCHEMA reporting_cache AUTHORIZATION drp_cache_owner;');
IF (SELECT principal_id FROM sys.schemas WHERE name = N'reporting_cache') <> DATABASE_PRINCIPAL_ID(N'drp_cache_owner')
    THROW 51054, 'Schema reporting_cache exists with another owner. Check it before continuing.', 1;

-- Writer: create cache tables, fill them with SqlBulkCopy, list and drop them. Nothing outside reporting_cache.
DECLARE @sql nvarchar(max) =
    N'GRANT CREATE TABLE TO ' + QUOTENAME(@Writer) + N';' +
    N'GRANT ALTER, INSERT, SELECT, REFERENCES, VIEW DEFINITION ON SCHEMA::reporting_cache TO ' + QUOTENAME(@Writer) + N';' +
    -- Reader: the query login reads cache tables through the same role it uses for approved views.
    N'GRANT SELECT ON SCHEMA::reporting_cache TO ' + QUOTENAME(@ReaderRole) + N';';
EXEC sys.sp_executesql @sql;
COMMIT TRANSACTION;

SELECT N'reporting_cache is ready' AS result, @Writer AS writer_user, @ReaderRole AS reader_role;
