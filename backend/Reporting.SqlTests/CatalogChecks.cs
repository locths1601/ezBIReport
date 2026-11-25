using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private async Task CheckCatalogAsync()
    {
        await repository.ValidateSchemaAsync(cancellationToken);
        Check(true, "SQL adapter validates the installed metadata migration");
        var a = await repository.ListDatasetsAsync(tenantA, cancellationToken);
        var b = await repository.ListDatasetsAsync(tenantB, cancellationToken);
        Check(a.Count == 1 && a[0].Id == "sales.orders" && a[0].Version == 1 && a[0].Name == "A orders", "catalog chooses latest Published version while a newer Draft is hidden");
        Check(b.Count == 2 && b.Single(item => item.Id == "sales.orders").Name == "B orders", "same logical dataset ID has distinct tenant-specific metadata");
        Check((await repository.GetDatasetAsync(tenantA, "sales.orders", null, cancellationToken)).Name == "A orders", "detail resolves only the authenticated tenant's published dataset");
        Check((await repository.GetDatasetAsync(tenantA, "sales.orders", 1, cancellationToken)).Version == 1, "explicit authorized published version resolves");
        await ExpectPlatformAsync(async () => { await repository.GetDatasetAsync(tenantA, "sales.orders", 2, cancellationToken); }, 404, "explicit draft dataset version cannot be accessed");
        foreach (var id in new[] { "sales.private", "sales.draftonly", "sales.retired", "unknown", "sales.orders ", "sales.orders' OR 1=1--", new string('x', 201) })
            await ExpectPlatformAsync(async () => { await repository.GetDatasetAsync(tenantA, id, null, cancellationToken); }, 404, "foreign, unavailable or invalid dataset ID is denied");
        var noGrant = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
        Check((await repository.ListDatasetsAsync(noGrant, cancellationToken)).Count == 0, "membership without grants has no catalog entries");
        await ExpectPlatformAsync(async () => { await repository.GetDatasetAsync(noGrant, "sales.orders", null, cancellationToken); }, 404, "membership without dataset grant cannot read detail");
        await ExpectPlatformAsync(async () => { await repository.GetSourceAsync(noGrant, "sales.orders", null, cancellationToken); }, 404, "membership without dataset grant cannot resolve a datasource");
        foreach (var (issuer, user, tenant, app) in new[]
        {
            (Issuer, "user-a", "tenant-b", "studio"), (Issuer, "user-a", "tenant-a", "other"),
            ("https://foreign.example.test", "user-a", "tenant-a", "studio"), (Issuer, "user-a ", "tenant-a", "studio"),
            (Issuer, "USER-A", "tenant-a", "studio"), (Issuer, "unknown", "tenant-a", "studio")
        }) await ExpectPlatformAsync(async () => { await repository.ResolveAsync(issuer, user, tenant, app, cancellationToken); }, 403, "identity, tenant or application membership mismatch fails closed");
        var forgedContext = new RequestContext("unknown", "tenant-a", "studio", Issuer, [new ResourceGrant("dataset", "*", ["read", "query"])]);
        Check((await repository.ListDatasetsAsync(forgedContext, cancellationToken)).Count == 0, "forged context grants do not replace current SQL membership");
        await ExpectPlatformAsync(async () => { await repository.GetSourceAsync(forgedContext, "sales.orders", null, cancellationToken); }, 404, "forged context cannot resolve a source");

        foreach (var (table, predicate) in new[]
        {
            ("DatasetGrants", "TenantId=N'tenant-a' AND DatasetId=N'sales.orders'"),
            ("TenantDataSources", "TenantId=N'tenant-a' AND Alias=N'source-a'"),
            ("Datasets", "TenantId=N'tenant-a' AND DatasetId=N'sales.orders'"),
            ("Memberships", "TenantId=N'tenant-a' AND Subject=N'user-a'"),
            ("ApplicationTenants", "TenantId=N'tenant-a' AND AppId=N'studio'"),
            ("Tenants", "TenantId=N'tenant-a'"), ("Applications", "AppId=N'studio'")
        })
        {
            // Compile-time trusted fixture table names/predicates, never customer input.
            await SqlAsync($"UPDATE drp.[{table}] SET IsEnabled=0 WHERE {predicate}");
            try
            {
                Check((await repository.ListDatasetsAsync(tenantA, cancellationToken)).Count == 0, $"disabled {table} hides catalog even with an old RequestContext");
                await ExpectPlatformAsync(async () => { await repository.GetSourceAsync(tenantA, "sales.orders", null, cancellationToken); }, 404, $"disabled {table} blocks source routing even with old context");
            }
            finally { await SqlAsync($"UPDATE drp.[{table}] SET IsEnabled=1 WHERE {predicate}"); }
        }
        await SqlAsync("UPDATE drp.DatasetGrants SET CanQuery=0 WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders'");
        try
        {
            Check((await repository.ListDatasetsAsync(tenantA, cancellationToken)).Count == 1, "read-only grant retains public catalog access");
            await ExpectPlatformAsync(async () => { await repository.GetSourceAsync(tenantA, "sales.orders", null, cancellationToken); }, 404, "revoked query permission blocks datasource resolution immediately");
        }
        finally { await SqlAsync("UPDATE drp.DatasetGrants SET CanQuery=1 WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders'"); }

        var publicJson = JsonSerializer.Serialize(a[0], ContractJson.CreateOptions());
        Check(new[] { "source", "column", "secretReference", "connectionString", "accessPolicy", databases.MetadataName, databases.TenantAName }.All(value => !publicJson.Contains(value, StringComparison.OrdinalIgnoreCase)), "customer dataset JSON contains no physical source or secret binding");
        using var canceled = new CancellationTokenSource(); canceled.Cancel();
        var cancellationObserved = false;
        try { await repository.ListDatasetsAsync(tenantA, canceled.Token); } catch (OperationCanceledException) { cancellationObserved = true; }
        Check(cancellationObserved, "catalog honors caller cancellation rather than swallowing it");
    }
}
