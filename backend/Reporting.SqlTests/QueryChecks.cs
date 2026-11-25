using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private async Task CheckSqlQueryExecutionAsync()
    {
        var queryTenantA = await repository.ResolveAsync(Issuer, "user-a", "tenant-a", "studio", cancellationToken);
        var queryTenantB = await repository.ResolveAsync(Issuer, "user-b", "tenant-b", "studio", cancellationToken);
        var executor = new SqlQueryExecutor(
            repository,
            repository,
            tenantConnections,
            new SqlDatasetSchemaInspector(metadataFactory, secrets, allowInsecureDevelopment: true));

        JsonElement Value(string json)
        {
            using var document = JsonDocument.Parse(json);
            return document.RootElement.Clone();
        }

        var grouped = await executor.ExecuteAsync(queryTenantA, new(1, "author.orders", ["region"],
            [new("revenue", "sum", "totalRevenue")], [], [new("totalRevenue", "desc")], 1), cancellationToken);
        Check(grouped.Rows.Count == 1 && (string?)grouped.Rows[0]["region"] == "North"
            && (decimal?)grouped.Rows[0]["totalRevenue"] == 300m && grouped.HasMore
            && grouped.Columns[1].DataType == "decimal", "SQL query groups, sorts by an aggregate alias, preserves decimals and reports hasMore");

        var typedFilter = await executor.ExecuteAsync(queryTenantA, new(1, "author.orders", [],
            [new("orderId", "sum", "orderTotal")],
            [new("orderDate", "gte", Value("\"2026-01-03\"")), new("orderId", "gt", Value("2"))],
            [], 10), cancellationToken);
        Check(typedFilter.Rows.Count == 1 && (decimal?)typedFilter.Rows[0]["orderTotal"] == 7m
            && typedFilter.Columns[0].DataType == "decimal", "SQL query binds typed date and integer filters and aggregates integer values without overflow-prone int SUM");

        var inFilter = await executor.ExecuteAsync(queryTenantA, new(1, "author.orders", ["region"],
            [new("revenue", "sum", "totalRevenue")],
            [new("region", "in", Value("""["North","South",null]"""))], [], 10), cancellationToken);
        Check(inFilter.Rows.Count == 2 && inFilter.Rows.Sum(row => (decimal)row["totalRevenue"]!) == 500m,
            "SQL IN filters bind each typed element and ignore NULL according to SQL semantics");

        var injection = await executor.ExecuteAsync(queryTenantA, new(1, "author.orders", [],
            [new("revenue", "sum", "totalRevenue")],
            [new("region", "eq", Value("\"North' OR 1=1--\""))], [], 10), cancellationToken);
        Check(injection.Rows.Count == 1 && injection.Rows[0]["totalRevenue"] is null,
            "SQL filter text resembling an injection remains a parameter value");

        var otherTenant = await executor.ExecuteAsync(queryTenantB, new(1, "author.orders", [],
            [new("revenue", "sum", "totalRevenue")], [], [], 10), cancellationToken);
        Check((decimal?)otherTenant.Rows.Single()["totalRevenue"] == 2000m,
            "same logical dataset ID executes only against the authenticated tenant's source");

        var noGrant = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
        await ExpectPlatformAsync(() => executor.ExecuteAsync(noGrant, new(1, "author.orders", [],
            [new("revenue", "sum")], [], [], 10), cancellationToken), 404,
            "query executor rechecks current dataset query grants");
        await ExpectPlatformAsync(() => executor.ExecuteAsync(queryTenantA, new(1, "sales.orders", [],
            [new("revenue", "sum")], [], [], 10), cancellationToken), 409,
            "legacy published data without immutable approved schema evidence fails closed");

        await AlterAuthorViewAsync(" WHERE OrderId > 0");
        try
        {
            await ExpectPlatformAsync(() => executor.ExecuteAsync(queryTenantA, new(1, "author.orders", [],
                [new("revenue", "sum")], [], [], 10), cancellationToken), 409,
                "query execution rejects a schema-bound view definition changed since publication");
        }
        finally { await AlterAuthorViewAsync(string.Empty); }

        using var canceled = new CancellationTokenSource();
        canceled.Cancel();
        var cancellationObserved = false;
        try { await executor.ExecuteAsync(queryTenantA, new(1, "author.orders", [], [new("revenue", "sum")], [], [], 10), canceled.Token); }
        catch (OperationCanceledException) { cancellationObserved = true; }
        Check(cancellationObserved, "query executor honors caller cancellation");
    }
}
