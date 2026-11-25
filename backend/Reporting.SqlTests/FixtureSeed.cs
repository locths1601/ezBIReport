using System.Text.Json;
using Reporting.Contracts;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private static DatasetDefinition Definition(string id, int version, string name) => new(1, id, version, name, "Synthetic SQL integration catalog fixture.", "One row per synthetic order.",
    [
        new("region", "Region", "string", "dimension", [], true, true),
        new("revenue", "Revenue", "decimal", "measure", ["sum", "avg", "min", "max", "count"], true, true)
    ]);

    private async Task SeedAsync()
    {
        await SqlAsync("""
            INSERT drp.Tenants(TenantId,Name,IsEnabled) VALUES(N'tenant-a',N'Synthetic A',1),(N'tenant-b',N'Synthetic B',1);
            INSERT drp.Applications(AppId,Name,IsEnabled) VALUES(N'studio',N'Studio',1);
            INSERT drp.ApplicationTenants(TenantId,AppId,IsEnabled) VALUES(N'tenant-a',N'studio',1),(N'tenant-b',N'studio',1);
            INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled) VALUES
              (N'tenant-a',N'studio',@memberA,@issuer,N'user-a',1),
              (N'tenant-b',N'studio',@memberB,@issuer,N'user-b',1),
              (N'tenant-a',N'studio',@noGrant,@issuer,N'user-no-grant',1);
            INSERT drp.TenantDataSources(TenantId,Alias,SecretReference,ServerName,DatabaseName,IsEnabled) VALUES
              (N'tenant-a',N'source-a',@secretA,@server,@databaseA,1),
              (N'tenant-b',N'source-b',@secretB,@server,@databaseB,1);
            """, ("@memberA", MemberA), ("@memberB", MemberB), ("@noGrant", MemberNoGrant), ("@issuer", Issuer),
            ("@secretA", "env:" + SourceAEnvironment), ("@secretB", "env:" + SourceBEnvironment), ("@server", databases.ServerName), ("@databaseA", databases.TenantAName), ("@databaseB", databases.TenantBName));
        foreach (var (tenant, id, name, source, status) in new[]
        {
            ("tenant-a", "sales.orders", "A orders", "source-a", "Published"),
            ("tenant-b", "sales.orders", "B orders", "source-b", "Published"),
            ("tenant-b", "sales.private", "B private catalog", "source-b", "Published"),
            ("tenant-a", "sales.draftonly", "A draft catalog", "source-a", "Draft"),
            ("tenant-a", "sales.retired", "A retired catalog", "source-a", "Retired")
        })
        {
            await SqlAsync("INSERT drp.Datasets(TenantId,DatasetId,IsEnabled) VALUES(@tenant,@id,1)", ("@tenant", tenant), ("@id", id));
            await AddVersionAsync(tenant, id, 1, name, source, status);
            await SqlAsync("INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES(@tenant,N'studio',@member,@id,1,1,1)", ("@tenant", tenant), ("@member", tenant == "tenant-a" ? MemberA : MemberB), ("@id", id));
        }
        await AddVersionAsync("tenant-a", "sales.orders", 2, "A draft update", "source-a", "Draft");
        await databases.ExecuteAsync(databases.TenantAName, "CREATE TABLE dbo.TestSentinel (Marker nvarchar(30) NOT NULL); INSERT dbo.TestSentinel VALUES(N'A-only-business-row');", cancellationToken);
        await databases.ExecuteAsync(databases.TenantBName, "CREATE TABLE dbo.TestSentinel (Marker nvarchar(30) NOT NULL); INSERT dbo.TestSentinel VALUES(N'B-only-business-row');", cancellationToken);
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions") == 6, "metadata seeded only with synthetic definitions and grants");
    }

    private Task AddVersionAsync(string tenant, string id, int version, string name, string source, string status) => SqlAsync("""
        INSERT drp.DatasetVersions(TenantId,DatasetId,Version,Status,DefinitionJson,SourceAlias,SchemaName,ObjectName,ColumnMappingsJson)
        VALUES(@tenant,@id,@version,@status,@definition,@source,N'reporting',N'ApprovedOrders',N'{"region":"Region","revenue":"Revenue"}');
        """, ("@tenant", tenant), ("@id", id), ("@version", version), ("@status", status), ("@source", source), ("@definition", JsonSerializer.Serialize(Definition(id, version, name), ContractJson.CreateOptions())));
}
