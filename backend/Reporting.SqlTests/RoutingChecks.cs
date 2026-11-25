using Microsoft.Data.SqlClient;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private async Task CheckRoutingAsync()
    {
        var originalA = Environment.GetEnvironmentVariable(SourceAEnvironment);
        var originalB = Environment.GetEnvironmentVariable(SourceBEnvironment);
        Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
        Environment.SetEnvironmentVariable(SourceBEnvironment, databases.ConnectionString(databases.TenantBName));
        try
        {
            var sourceA = await repository.GetSourceAsync(tenantA, "sales.orders", null, cancellationToken);
            var sourceB = await repository.GetSourceAsync(tenantB, "sales.orders", null, cancellationToken);
            Check(sourceA.TenantId == "tenant-a" && sourceA.DatabaseName == databases.TenantAName && sourceB.TenantId == "tenant-b" && sourceB.DatabaseName == databases.TenantBName, "trusted metadata resolves distinct A/B databases for the same logical dataset");
            var results = await Task.WhenAll(Enumerable.Range(0, 20).Select(async index =>
            {
                var isA = index % 2 == 0;
                await using var connection = await tenantConnections.OpenAsync(isA ? tenantA : tenantB, "sales.orders", null, cancellationToken);
                await using var command = connection.CreateCommand();
                command.CommandText = "SELECT DB_NAME()+N':'+Marker FROM dbo.TestSentinel";
                command.CommandTimeout = 10;
                var value = (string)(await command.ExecuteScalarAsync(cancellationToken) ?? throw new TestFailure("Expected the isolated tenant sentinel."));
                var settings = new SqlConnectionStringBuilder(connection.ConnectionString);
                return (Value: value, IsA: isA, ConnectionId: ((SqlConnection)connection).ClientConnectionId, ReadOnly: settings.ApplicationIntent == ApplicationIntent.ReadOnly);
            }));
            Check(results.All(item => item.Value == (item.IsA ? databases.TenantAName + ":A-only-business-row" : databases.TenantBName + ":B-only-business-row")), "20 parallel A/B connections read only their own database sentinel");
            Check(results.Select(item => item.ConnectionId).Distinct().Count() == 20 && results.All(item => item.ReadOnly), "tenant routing creates separate caller-owned read-intent connections");
            await ExpectPlatformAsync(async () => { await using var _ = await tenantConnections.OpenAsync(tenantA, "sales.private", null, cancellationToken); }, 404, "foreign-only dataset ID cannot open a tenant connection");
            await ExpectPlatformAsync(async () => { await using var _ = await tenantConnections.OpenAsync(tenantA, "sales.orders", 2, cancellationToken); }, 404, "draft version cannot open a tenant connection");

            foreach (var (connectionString, metadata) in InvalidRoutes(sourceA))
                await ExpectPlatformAsync(() => { tenantConnections.ValidateSourceConnection(connectionString, metadata); return Task.CompletedTask; }, 503, "unsafe/default/mismatched/system routing configuration is rejected without opening");
            var secureDefault = new SqlTenantConnectionFactory(metadataFactory, repository, secrets);
            await ExpectPlatformAsync(() => { secureDefault.ValidateSourceConnection(databases.ConnectionString(databases.TenantAName), sourceA); return Task.CompletedTask; }, 503, "production transport defaults reject untrusted local SQL certificates");
            foreach (var reference in new[] { "env:PATH", "vault:unconfigured", "env:DRP_SOURCE_MISSING_" + databases.RunId.ToUpperInvariant(), "env:" + SourceAEnvironment + "\n", "env:" })
                await ExpectPlatformAsync(async () => { await secrets.ResolveAsync(reference, cancellationToken); }, 503, "invalid or missing datasource secret reference fails closed");

            Environment.SetEnvironmentVariable(SourceAEnvironment, null);
            await ExpectPlatformAsync(async () => { await using var _ = await tenantConnections.OpenAsync(tenantA, "sales.orders", null, cancellationToken); }, 503, "missing server secret has no default database fallback");
            Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantBName));
            await ExpectPlatformAsync(async () => { await using var _ = await tenantConnections.OpenAsync(tenantA, "sales.orders", null, cancellationToken); }, 503, "tenant B credentials cannot satisfy tenant A metadata binding");
            Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.MetadataName));
            await ExpectPlatformAsync(async () => { await using var _ = await tenantConnections.OpenAsync(tenantA, "sales.orders", null, cancellationToken); }, 503, "metadata database cannot be used as a business datasource");
            Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
            await SqlAsync("UPDATE drp.DatasetGrants SET CanQuery=0 WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders'");
            try { await ExpectPlatformAsync(async () => { await using var _ = await tenantConnections.OpenAsync(tenantA, "sales.orders", null, cancellationToken); }, 404, "revocation blocks a previously authorized RequestContext before opening its source"); }
            finally { await SqlAsync("UPDATE drp.DatasetGrants SET CanQuery=1 WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders'"); }

            var unavailable = new SqlConnectionStringBuilder(databases.ConnectionString(databases.MetadataName)) { DataSource = "127.0.0.1,1", ConnectTimeout = 1 };
            var missingMetadata = new SqlMetadataConnectionFactory(unavailable.ConnectionString, allowInsecureDevelopment: true);
            await ExpectPlatformAsync(async () => { await using var _ = await missingMetadata.OpenAsync(cancellationToken); }, 503, "unavailable metadata fails closed within a finite connection timeout");
            Check(!metadataFactory.ToString().Contains(databases.MetadataName, StringComparison.Ordinal) && !tenantConnections.ToString().Contains("Server=", StringComparison.OrdinalIgnoreCase) && !secrets.ToString().Contains(SourceAEnvironment, StringComparison.Ordinal), "adapter diagnostics do not stringify secret connections or references");
        }
        finally
        {
            Environment.SetEnvironmentVariable(SourceAEnvironment, originalA);
            Environment.SetEnvironmentVariable(SourceBEnvironment, originalB);
        }
        CheckMetadataConfiguration();
    }

    private IEnumerable<(string ConnectionString, DatasetSource Source)> InvalidRoutes(DatasetSource source)
    {
        yield return (databases.ConnectionString(databases.TenantBName), source);
        yield return (databases.ConnectionString(databases.MetadataName), source);
        yield return (databases.ConnectionString(databases.MetadataName), source with { DatabaseName = databases.MetadataName });
        yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { InitialCatalog = "" }.ConnectionString, source);
        yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { DataSource = "foreign.example.test" }.ConnectionString, source);
        yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { AttachDBFilename = "C:\\untrusted\\attachment.mdf" }.ConnectionString, source);
        yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { UserInstance = true }.ConnectionString, source);
        yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { ConnectTimeout = 0 }.ConnectionString, source);
        yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { FailoverPartner = "foreign.example.test" }.ConnectionString, source);
        foreach (var name in new[] { "master", "model", "msdb", "tempdb", "master " })
            yield return (new SqlConnectionStringBuilder(databases.ConnectionString(databases.TenantAName)) { InitialCatalog = name }.ConnectionString, source with { DatabaseName = name });
    }

    private void CheckMetadataConfiguration()
    {
        foreach (var settings in new[]
        {
            new SqlConnectionStringBuilder(databases.ConnectionString(databases.MetadataName)) { InitialCatalog = "" },
            new SqlConnectionStringBuilder(databases.ConnectionString(databases.MetadataName)) { InitialCatalog = "master" },
            new SqlConnectionStringBuilder(databases.ConnectionString(databases.MetadataName)) { InitialCatalog = "master " },
            new SqlConnectionStringBuilder(databases.ConnectionString(databases.MetadataName)) { ConnectTimeout = 0 },
            new SqlConnectionStringBuilder(databases.ConnectionString(databases.MetadataName)) { AttachDBFilename = "C:\\untrusted\\metadata.mdf" }
        })
        {
            var denied = false;
            try { _ = new SqlMetadataConnectionFactory(settings.ConnectionString, allowInsecureDevelopment: true); }
            catch (InvalidOperationException failure) { denied = !failure.Message.Contains(settings.ConnectionString, StringComparison.Ordinal); }
            Check(denied, "metadata factory rejects unsafe/system/default configuration with a safe error");
        }
    }
}
