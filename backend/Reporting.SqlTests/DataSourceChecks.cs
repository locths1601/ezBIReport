using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

// ADR-021: data source catalog against real metadata and tenant databases.
internal sealed partial class SqlSuite
{
    private string DuplicateAEnvironment => $"DRP_SOURCE_TEST_{databases.RunId.ToUpperInvariant()}_A_DUP";

    private async Task CheckDataSourcesAsync()
    {
        var names = new[] { SourceAEnvironment, SourceBEnvironment, DuplicateAEnvironment };
        var previous = names.ToDictionary(name => name, Environment.GetEnvironmentVariable);
        Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
        Environment.SetEnvironmentVariable(SourceBEnvironment, databases.ConnectionString(databases.TenantBName));
        Environment.SetEnvironmentVariable(DuplicateAEnvironment, databases.ConnectionString(databases.TenantAName));
        try
        {
            await databases.ExecuteAsync(databases.TenantAName, "CREATE VIEW reporting.SourceCatalogOrders WITH SCHEMABINDING AS SELECT Region,Revenue FROM dbo.AuthoringOrders", cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, "CREATE VIEW reporting.SourceCatalogUnbound AS SELECT Region FROM dbo.AuthoringOrders", cancellationToken);
            var assignments = new SourceSecretAssignments([
                ("tenant-a", $"env:{SourceAEnvironment}"), ("tenant-a", $"env:{DuplicateAEnvironment}"), ("tenant-b", $"env:{SourceBEnvironment}")]);
            var service = new SqlDataSourceAdminService(metadataFactory, secrets, assignments, allowInsecureDevelopment: true);
            var customer = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
            foreach (var context in new[] { customer, tenantA with { AppId = "foreign-app" }, tenantA with { Issuer = "https://foreign.test" } })
                await ExpectPlatformAsync(async () => { await service.ListAsync(context, cancellationToken); }, 404, "source catalog rejects customers and forged context");

            var listA = await service.ListAsync(tenantA, cancellationToken);
            var listB = await service.ListAsync(tenantB, cancellationToken);
            Check(listA.Count == 1 && listA[0].Alias == "source-a" && listA[0].Credential == "configured" && listA[0].Enabled
                && listB.Count == 1 && listB[0].Alias == "source-b", "each tenant lists only its own data sources");
            var listJson = JsonSerializer.Serialize(listA, ContractJson.CreateOptions());
            Check(!listJson.Contains(SourceAEnvironment, StringComparison.Ordinal) && !listJson.Contains("Password", StringComparison.OrdinalIgnoreCase)
                && !listJson.Contains("source-b", StringComparison.Ordinal), "source list excludes secret references, credentials and foreign aliases");
            await ExpectPlatformAsync(async () => { await service.GetAsync(tenantA, "source-b", cancellationToken); }, 404, "a foreign alias is indistinguishable from an unknown one");
            await ExpectPlatformAsync(async () => { await service.TestAsync(tenantA, "source-b", cancellationToken); }, 404, "a foreign alias cannot be tested");
            var details = await service.GetAsync(tenantA, "source-a", cancellationToken);
            Check(details.Views.Any(view => view.Id == ApprovedA.ToString("D")), "source details list its approved views");
            Check(listA[0].YourAccess == "use" && listA[0].LastTest is null, "a Use grant shows the source read-only (ADR-031)");

            foreach (var manage in new Func<Task>[] {
                async () => await service.TestAsync(tenantA, "source-a", cancellationToken),
                async () => await service.ListActivityAsync(tenantA, "source-a", cancellationToken),
                async () => await service.GetAccessAsync(tenantA, "source-a", cancellationToken),
                async () => await service.ListSecretReferencesAsync(tenantA, cancellationToken),
                async () => await service.ListViewCandidatesAsync(tenantA, "source-a", null, cancellationToken),
                async () => await service.UpdateAsync(tenantA, "source-a", new(false), cancellationToken) })
                await ExpectPlatformAsync(manage, 404, "managing sources requires CanManageSources");
            await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET CanManageSources=1 WHERE MembershipId IN(@a,@b)", ("@a", MemberA), ("@b", MemberB));
            var test = await service.TestAsync(tenantA, "source-a", cancellationToken);
            Check(test.Status == "healthy" && !test.Message.Contains(SourceAEnvironment, StringComparison.Ordinal), "connection test opens the read connection and reports a sanitized result");
            var tested = (await service.ListAsync(tenantA, cancellationToken)).Single();
            Check(tested.YourAccess == "all" && tested.LastTest is { Status: "healthy" } last && last.TestedAt == test.CheckedAt, "the last connection test is stored and listed");

            var references = await service.ListSecretReferencesAsync(tenantA, cancellationToken);
            Check(references.Count == 2 && references.Single(item => item.Reference == $"env:{SourceAEnvironment}").InUse
                && !references.Single(item => item.Reference == $"env:{DuplicateAEnvironment}").InUse
                && references.All(item => item.Reference != $"env:{SourceBEnvironment}"), "only the tenant's assigned secret reference names are offered");
            await ExpectPlatformAsync(async () => { await service.RegisterAsync(tenantA, new("stolen", $"env:{SourceBEnvironment}"), cancellationToken); }, 400, "a tenant cannot bind another tenant's secret reference");
            await ExpectPlatformAsync(async () => { await service.RegisterAsync(tenantA, new("unassigned", "env:DRP_SOURCE_NOT_ASSIGNED"), cancellationToken); }, 400, "unassigned references are rejected");
            await ExpectPlatformAsync(async () => { await service.RegisterAsync(tenantA, new("source-a", $"env:{DuplicateAEnvironment}"), cancellationToken); }, 409, "aliases are unique per tenant");
            await ExpectPlatformAsync(async () => { await service.RegisterAsync(tenantA, new("second-copy", $"env:{DuplicateAEnvironment}"), cancellationToken); }, 409, "one database can be registered only once");

            var candidates = await service.ListViewCandidatesAsync(tenantA, "source-a", null, cancellationToken);
            Check(candidates.Any(item => item.ObjectName == "ApprovedOrders" && item.Approved) && candidates.Any(item => item.ObjectName == "SourceCatalogOrders" && !item.Approved)
                && candidates.Any(item => item.ObjectName == "SourceCatalogUnbound" && item.ObjectType == "view")
                && candidates.All(item => item.SchemaName != "reporting_import"), "candidates are non-system objects with approval state; views need not be schema-bound (ADR-023)");
            await ExpectPlatformAsync(async () => { await service.RegisterViewAsync(tenantA, "source-a", new("reporting", "ApprovedOrders", "Again"), cancellationToken); }, 409, "an approved view cannot be approved twice");
            await ExpectPlatformAsync(async () => { await service.RegisterViewAsync(tenantB, "source-a", new("reporting", "SourceCatalogOrders", "Foreign"), cancellationToken); }, 404, "a tenant cannot approve views of another tenant's source");
            var approved = await service.RegisterViewAsync(tenantA, "source-a", new("reporting", "SourceCatalogOrders", "Orders by region"), cancellationToken);
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ApprovedViews WHERE ApprovedViewId=@id AND TenantId=N'tenant-a' AND SourceAlias=N'source-a'", ("@id", Guid.Parse(approved.Id))) == 1,
                "registering a view creates an approved view for dataset authoring");

            var disabled = await service.UpdateAsync(tenantA, "source-a", new(false), cancellationToken);
            Check(!disabled.Enabled && (await repository.ListDatasetsAsync(tenantA, cancellationToken)).Count == 0, "disabling a source hides its datasets from the catalog");
            var enabled = await service.UpdateAsync(tenantA, "source-a", new(true), cancellationToken);
            Check(enabled.Enabled && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DataSourceAdminAudit WHERE TenantId=N'tenant-a'") >= 3, "source changes are audited");
            await ExpectSqlAsync(() => SqlAsync("DELETE drp.DataSourceAdminAudit"), 51020, "data source audit records are immutable");
        }
        finally
        {
            await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET CanManageSources=0");
            foreach (var (name, value) in previous) Environment.SetEnvironmentVariable(name, value);
        }
    }
}
