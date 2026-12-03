using Reporting.Core;
using Reporting.Contracts;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

// ADR-037: the design-time procedure result cache against real metadata and a real tenant database,
// including the DBA's tenant scripts. Runs inside CheckSourceObjectsAsync, on its published "objects.procedure" dataset.
internal sealed partial class SqlSuite
{
    private static string TenantScript(string name)
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var path = Path.Combine(directory.FullName, "database", "tenant", name);
            if (File.Exists(path)) return File.ReadAllText(path);
        }
        throw new TestFailure("Missing tenant script " + name);
    }

    private Task<int> CacheRowsAsync(string status) => ScalarAsync<int>("SELECT COUNT(*) FROM drp.ProcedureResultCache WHERE TenantId=N'tenant-a' AND Status=@s", ("@s", status));
    private Task<int> CacheTablesAsync() => databases.ScalarAsync<int>(databases.TenantAName,
        "SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'reporting_cache') AND name LIKE N't[_]%'", cancellationToken);

    private async Task CheckProcedureCacheAsync()
    {
        var previousImport = Environment.GetEnvironmentVariable(ImportAEnvironment);
        Environment.SetEnvironmentVariable(ImportAEnvironment, databases.ConnectionString(databases.TenantAName));
        try
        {
            await SqlAsync("UPDATE drp.TenantDataSources SET ImportSecretReference=@r WHERE TenantId=N'tenant-a' AND Alias=N'source-a'", ("@r", "env:" + ImportAEnvironment));
            var inspector = new SqlDatasetSchemaInspector(metadataFactory, secrets, allowInsecureDevelopment: true);
            var design = new QueryRequest(1, "objects.procedure", ["department"], [new("headcount", "sum", "total")], [], [new("department", "asc")], 10, SourceCache: "use");
            var total = new QueryRequest(1, "objects.procedure", [], [new("headcount", "sum", "total")], [], [], 10, SourceCache: "use");

            // Before the DBA set it up, the cache is unavailable and the query runs live exactly as before.
            var notSetUp = new SqlProcedureResultCache(metadataFactory, secrets, allowInsecureDevelopment: true);
            var live = await new SqlQueryExecutor(repository, repository, tenantConnections, inspector, resultCache: notSetUp).ExecuteAsync(tenantA, design, cancellationToken);
            Check(live.DataAsOf is null && live.Rows.Count == 2 && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ProcedureResultCache") == 0
                && notSetUp.IsUnavailable("tenant-a", "source-a"),
                "procedure cache: without reporting_cache in the source database a design query runs live and leaves no registry row");

            // The DBA script: refuses dbo as the writer, then sets up the schema for a dedicated writer; running it twice is safe.
            await databases.ExecuteAsync(databases.TenantAName, "CREATE USER drp_test_cache_writer WITHOUT LOGIN;", cancellationToken);
            var setup = TenantScript("reporting_cache.sql");
            await ExpectSqlAsync(() => databases.ExecuteAsync(databases.TenantAName, setup.Replace("N'<writer database user>'", "N'dbo'", StringComparison.Ordinal), cancellationToken), 51053,
                "procedure cache: the tenant script refuses dbo as the cache writer");
            await ExpectSqlAsync(() => databases.ExecuteAsync(databases.TenantAName, setup, cancellationToken), 51051,
                "procedure cache: the tenant script refuses to run until the writer is named");
            var named = setup.Replace("N'<writer database user>'", "N'drp_test_cache_writer'", StringComparison.Ordinal);
            await databases.ExecuteAsync(databases.TenantAName, named, cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, named, cancellationToken);
            Check(await databases.ScalarAsync<int>(databases.TenantAName, """
                EXECUTE AS USER=N'drp_test_cache_writer';
                SELECT CASE WHEN HAS_PERMS_BY_NAME(N'reporting_cache',N'SCHEMA',N'ALTER')=1 AND HAS_PERMS_BY_NAME(N'reporting_cache',N'SCHEMA',N'INSERT')=1
                  AND HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE TABLE')=1
                  AND HAS_PERMS_BY_NAME(N'dbo',N'SCHEMA',N'ALTER')=0 AND HAS_PERMS_BY_NAME(N'dbo.SourceObjectEmployees',N'OBJECT',N'SELECT')=0
                  AND HAS_PERMS_BY_NAME(N'rpt.usp_Headcount',N'OBJECT',N'EXECUTE')=0 AND HAS_PERMS_BY_NAME(DB_NAME(),N'DATABASE',N'CREATE VIEW')=0 THEN 1 ELSE 0 END;
                REVERT;
                """, cancellationToken) == 1
                && await databases.ScalarAsync<int>(databases.TenantAName, """
                    SELECT CASE WHEN (SELECT principal_id FROM sys.schemas WHERE name=N'reporting_cache')=DATABASE_PRINCIPAL_ID(N'drp_cache_owner')
                      AND EXISTS(SELECT 1 FROM sys.database_permissions WHERE class=3 AND major_id=SCHEMA_ID(N'reporting_cache')
                        AND grantee_principal_id=DATABASE_PRINCIPAL_ID(N'drp_query_reader') AND permission_name=N'SELECT') THEN 1 ELSE 0 END
                    """, cancellationToken) == 1,
                "procedure cache: the writer can build cache tables only inside reporting_cache (not read data, run procedures or create views), and the reader role may read them");

            // Build: the first design query runs the procedure once, answers, and keeps the result.
            var cache = new SqlProcedureResultCache(metadataFactory, secrets, allowInsecureDevelopment: true);
            var executor = new SqlQueryExecutor(repository, repository, tenantConnections, inspector, resultCache: cache);
            var first = await executor.ExecuteAsync(tenantA, design, cancellationToken);
            Check(first.DataAsOf is not null && first.Rows.Count == 2 && first.Rows.All(row => Convert.ToDecimal(row["total"]) == 15m)
                && await CacheRowsAsync("ready") == 1 && await CacheTablesAsync() == 1
                && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ProcedureResultCache WHERE [RowCount]=2 AND AppId=N'studio' AND SourceAlias=N'source-a' AND DATEDIFF(SECOND,BuiltUtc,ExpiresUtc)=600") == 1
                && await databases.ScalarAsync<int>(databases.TenantAName, "SELECT COUNT(*) FROM dbo.SourceObjectSideEffects", cancellationToken) == 0,
                "procedure cache: a design query builds one 10-minute result from the rolled-back run, and the procedure's own changes are still undone");

            // A cache table is never offered or accepted as a source object (it would skip the procedure dataset's grants).
            var admin = new SqlDataSourceAdminService(metadataFactory, secrets, new SourceSecretAssignments([("tenant-a", $"env:{SourceAEnvironment}")]), allowInsecureDevelopment: true);
            var candidates = await admin.ListViewCandidatesAsync(tenantA, "source-a", null, cancellationToken);
            Check(candidates.Count > 0 && candidates.All(item => item.SchemaName != SqlProcedureResultCache.SchemaName), "procedure cache: cache tables are not listed as source candidates");
            var cacheTable = SqlProcedureResultCache.TableName(await ScalarAsync<Guid>("SELECT TOP (1) CacheId FROM drp.ProcedureResultCache WHERE Status=N'ready'"));
            await ExpectPlatformAsync(async () => { await admin.RegisterViewAsync(tenantA, "source-a", new(SqlProcedureResultCache.SchemaName, cacheTable, "Copy", "table"), cancellationToken); }, 400,
                "procedure cache: a cache table cannot be approved as a table source");

            // Use: later design queries of the same dataset and values read the copy, not the procedure.
            await databases.ExecuteAsync(databases.TenantAName, "INSERT dbo.SourceObjectEmployees VALUES(N'Tài chính',12,NULL)", cancellationToken);
            var second = await executor.ExecuteAsync(tenantA, total, cancellationToken);
            var liveNow = await executor.ExecuteAsync(tenantA, total with { SourceCache = null }, cancellationToken);
            var pinned = await executor.ExecuteAsync(tenantA, total, 1, cancellationToken);
            Check(second.DataAsOf == first.DataAsOf && Convert.ToDecimal(second.Rows[0]["total"]) == 30m
                && liveNow.DataAsOf is null && Convert.ToDecimal(liveNow.Rows[0]["total"]) == 42m
                && pinned.DataAsOf is null && Convert.ToDecimal(pinned.Rows[0]["total"]) == 42m && await CacheRowsAsync("ready") == 1,
                "procedure cache: a design query with use answers from the copy; without sourceCache, and for artifacts, the procedure runs live");

            // Refresh: a new result replaces the old one, which waits for the cleanup job.
            var refreshed = await executor.ExecuteAsync(tenantA, design with { SourceCache = "refresh" }, cancellationToken);
            Check(refreshed.Rows.Count == 3 && refreshed.DataAsOf >= first.DataAsOf && refreshed.DataAsOf != first.DataAsOf
                && await CacheRowsAsync("ready") == 1 && await CacheRowsAsync("dropping") == 1,
                "procedure cache: refresh builds a new result and retires the old one");

            // Lookups are scoped by the token's tenant and app: a row of another app is never used.
            await SqlAsync("UPDATE drp.ProcedureResultCache SET AppId=N'other-app' WHERE TenantId=N'tenant-a' AND Status=N'ready'");
            var otherApp = await executor.ExecuteAsync(tenantA, total, cancellationToken);
            Check(otherApp.DataAsOf != refreshed.DataAsOf && Convert.ToDecimal(otherApp.Rows[0]["total"]) == 42m,
                "procedure cache: a cached result registered for another app is not read; a new one is built");
            await SqlAsync("UPDATE drp.ProcedureResultCache SET AppId=N'studio' WHERE AppId=N'other-app'");

            // A table dropped behind the registry's back: the query falls back to a live run, never fails.
            var table = await ScalarAsync<Guid>("SELECT TOP (1) CacheId FROM drp.ProcedureResultCache WHERE Status=N'ready' ORDER BY BuiltUtc DESC");
            await databases.ExecuteAsync(databases.TenantAName, $"DROP TABLE reporting_cache.{SqlProcedureResultCache.TableName(table)}", cancellationToken);
            await SqlAsync("UPDATE drp.ProcedureResultCache SET Status=N'dropping' WHERE TenantId=N'tenant-a' AND Status=N'ready' AND CacheId<>@id", ("@id", table));
            var fallback = await executor.ExecuteAsync(tenantA, total, cancellationToken);
            Check(Convert.ToDecimal(fallback.Rows[0]["total"]) == 42m, "procedure cache: a missing cache table means a live run (and a new build), not an error");

            // Cleanup: expired results are dropped with their rows; unrelated or recent tables are never touched.
            await databases.ExecuteAsync(databases.TenantAName, "CREATE TABLE reporting_cache.keep_me(x int); CREATE TABLE reporting_cache.t_00000000000000000000000000000000(x int);", cancellationToken);
            await SqlAsync("UPDATE drp.ProcedureResultCache SET ExpiresUtc=DATEADD(MINUTE,-1,SYSUTCDATETIME()) WHERE TenantId=N'tenant-a'");
            var dropped = await cache.SweepExpiredAsync(cancellationToken);
            var orphans = await cache.SweepOrphansAsync(cancellationToken);
            Check(dropped >= 1 && orphans == 0 && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ProcedureResultCache") == 0
                && await CacheTablesAsync() == 1
                && await databases.ScalarAsync<int>(databases.TenantAName, "SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'reporting_cache') AND name=N'keep_me'", cancellationToken) == 1,
                "procedure cache: the cleanup job drops expired results and their rows, and leaves recent or foreign tables alone");

            // The DBA's down script removes the schema and its owner and nothing else.
            await databases.ExecuteAsync(databases.TenantAName, "DROP TABLE reporting_cache.keep_me;", cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, TenantScript("reporting_cache.down.sql").Replace("N'<writer database user>'", "N'drp_test_cache_writer'", StringComparison.Ordinal), cancellationToken);
            Check(await databases.ScalarAsync<int>(databases.TenantAName, """
                SELECT CASE WHEN SCHEMA_ID(N'reporting_cache') IS NULL AND DATABASE_PRINCIPAL_ID(N'drp_cache_owner') IS NULL
                  AND (SELECT COUNT(*) FROM dbo.SourceObjectEmployees)=4 AND OBJECT_ID(N'rpt.usp_Headcount') IS NOT NULL THEN 1 ELSE 0 END
                """, cancellationToken) == 1,
                "procedure cache: the down script removes reporting_cache and its owner, and nothing outside it");
            var afterDown = await new SqlQueryExecutor(repository, repository, tenantConnections, inspector, resultCache: new SqlProcedureResultCache(metadataFactory, secrets, allowInsecureDevelopment: true))
                .ExecuteAsync(tenantA, total, cancellationToken);
            Check(afterDown.DataAsOf is null && Convert.ToDecimal(afterDown.Rows[0]["total"]) == 42m, "procedure cache: after the down script queries run live again");
        }
        finally
        {
            await databases.ExecuteAsync(databases.TenantAName, "DELETE dbo.SourceObjectEmployees WHERE Department=N'Tài chính'", cancellationToken);
            await SqlAsync("DELETE drp.ProcedureResultCache");
            Environment.SetEnvironmentVariable(ImportAEnvironment, previousImport);
        }
    }
}
