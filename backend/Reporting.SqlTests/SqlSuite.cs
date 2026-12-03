using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite(DatabaseFixture databases, CancellationToken cancellationToken)
{
    private const string Issuer = "https://identity.example.test";
    private static readonly Guid MemberA = Guid.Parse("8cbb3bc0-f036-4142-9df2-b346b92cf701");
    private static readonly Guid MemberB = Guid.Parse("8cbb3bc0-f036-4142-9df2-b346b92cf702");
    private static readonly Guid MemberNoGrant = Guid.Parse("8cbb3bc0-f036-4142-9df2-b346b92cf703");
    public int Checks { get; private set; }
    private SqlMetadataConnectionFactory metadataFactory = null!;
    private SqlMetadataRepository repository = null!;
    private EnvironmentConnectionSecretProvider secrets = null!;
    private SqlTenantConnectionFactory tenantConnections = null!;
    private RequestContext tenantA = null!, tenantB = null!;
    private string SourceAEnvironment => $"DRP_SOURCE_TEST_{databases.RunId.ToUpperInvariant()}_A";
    private string SourceBEnvironment => $"DRP_SOURCE_TEST_{databases.RunId.ToUpperInvariant()}_B";
    private string ImportAEnvironment => $"DRP_IMPORT_TEST_{databases.RunId.ToUpperInvariant()}_A";

    public async Task RunAsync()
    {
        await CheckMigrationsAsync();
        await SeedAsync();
        metadataFactory = new(databases.ConnectionString(databases.MetadataName), allowInsecureDevelopment: true);
        repository = new(metadataFactory);
        secrets = new();
        tenantConnections = new(metadataFactory, repository, secrets, allowInsecureDevelopment: true);
        tenantA = await repository.ResolveAsync(Issuer, "user-a", "tenant-a", "studio", cancellationToken);
        tenantB = await repository.ResolveAsync(Issuer, "user-b", "tenant-b", "studio", cancellationToken);
        await CheckSchemaBoundariesAsync();
        await CheckCatalogAsync();
        await CheckRoutingAsync();
        await CheckAuthoringAsync();
        await CheckDataSourcesAsync();
        await CheckSourceManagementAsync();
        await CheckSourceObjectsAsync();
        await CheckArtifactsAsync();
        await CheckGroupsAsync();
        await CheckSharedAccountsAsync();
        await CheckDeletesAsync();
        await CheckApprovedViewsAsync();
    }

    private void Check(bool condition, string name)
    {
        if (!condition) throw new TestFailure("FAIL: " + name);
        Console.WriteLine("PASS: " + name);
        Checks++;
    }

    private async Task ExpectPlatformAsync(Func<Task> operation, int status, string name)
    {
        try { await operation(); }
        catch (PlatformException failure) when (failure.Status == status)
        {
            Check(!failure.Message.Contains("Server=", StringComparison.OrdinalIgnoreCase) && !failure.Message.Contains("Password=", StringComparison.OrdinalIgnoreCase) && !failure.Message.Contains(databases.MetadataName, StringComparison.Ordinal), name + " (safe error)");
            return;
        }
        throw new TestFailure("FAIL: " + name + " did not reject with expected status.");
    }

    private async Task ExpectSqlAsync(Func<Task> operation, int number, string name)
    {
        try { await operation(); }
        catch (SqlException failure) when (failure.Number == number) { Check(true, name); return; }
        throw new TestFailure("FAIL: " + name + " did not reject with the expected SQL constraint/trigger.");
    }

    private async Task ExpectMigrationRejectedAsync(Func<Task> operation, string name)
    {
        try { await operation(); }
        catch (InvalidOperationException) { Check(true, name); return; }
        catch (SqlException) { Check(true, name); return; }
        throw new TestFailure("FAIL: " + name + " unexpectedly succeeded.");
    }

    private Task SqlAsync(string sql, params (string Name, object? Value)[] parameters) => databases.ExecuteAsync(databases.MetadataName, sql, cancellationToken, parameters);
    private Task<T> ScalarAsync<T>(string sql, params (string Name, object? Value)[] parameters) => databases.ScalarAsync<T>(databases.MetadataName, sql, cancellationToken, parameters);
}
