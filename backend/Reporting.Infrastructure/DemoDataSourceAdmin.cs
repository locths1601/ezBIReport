using System.Security.Cryptography;
using System.Text;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure;

/// <summary>
/// Development-only, read-only data source catalog over the in-memory fixtures (ADR-021).
/// The demo never opens SQL connections, so registering or changing a source is unavailable.
/// </summary>
public sealed class DemoDataSourceAdmin(IReportingStore store) : IDataSourceAdminService
{
    public const string FixtureAlias = "development-fixtures";
    private static PlatformException Unavailable() => new(501, "capability_unavailable",
        "Registering or changing SQL connections requires SQL metadata mode and Data Engineer authorization.");

    // Stable, opaque view ids for the fixture datasets; never derived from client input.
    private static string ViewId(string tenantId, string datasetId) =>
        new Guid(SHA256.HashData(Encoding.UTF8.GetBytes($"drp-demo-view:{tenantId}:{datasetId}")).AsSpan(0, 16)).ToString("D");

    // Fixture sources group the in-memory datasets by family; a tenant sees a source only when it has datasets in it.
    private static readonly (string Alias, string Database, string DatasetPrefix)[] Sources =
    [
        (FixtureAlias, "in-memory fixtures", "sales."),
        (HrAlias, "in-memory HR records", "hr."),
    ];
    public const string HrAlias = "hr-records";

    private (DataSourceSummary Summary, DataSourceView[] Views)[] Fixtures(RequestContext context)
    {
        var datasets = store.ListDatasets(context);
        return Sources.Select(source =>
        {
            var owned = datasets.Where(dataset => dataset.Id.StartsWith(source.DatasetPrefix, StringComparison.Ordinal)).ToArray();
            var views = owned.Select(dataset => new DataSourceView(ViewId(context.TenantId, dataset.Id), dataset.Name, "fixtures", dataset.Id, "view", "view",
                [new DataSourceDataset(dataset.Id, dataset.Name, "Published", dataset.Version, null)])).ToArray();
            return (new DataSourceSummary(source.Alias, "developmentFixture", "development", source.Database, true, "notRequired", false, views.Length, owned.Length), views);
        }).Where(item => item.Item1.DatasetCount > 0).ToArray();
    }

    private (DataSourceSummary Summary, DataSourceView[] Views) Known(RequestContext context, string alias)
    {
        var path = DataSourceRules.PathAlias(alias);
        var match = Fixtures(context).FirstOrDefault(item => item.Summary.Alias == path);
        return match.Summary is null ? throw DataSourceRules.Hidden() : match;
    }

    public Task<IReadOnlyList<DataSourceSummary>> ListAsync(RequestContext context, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult<IReadOnlyList<DataSourceSummary>>(Fixtures(context).Select(item => item.Summary).ToArray());
    }

    public Task<DataSourceDetails> GetAsync(RequestContext context, string alias, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var (summary, views) = Known(context, alias);
        return Task.FromResult(new DataSourceDetails(summary, views));
    }

    public Task<DataSourceTestResult> TestAsync(RequestContext context, string alias, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        Known(context, alias);
        return Task.FromResult(new DataSourceTestResult("healthy", DateTimeOffset.UtcNow, "Development fixture data is in memory. No SQL connection was opened."));
    }

    public Task<IReadOnlyList<SourceSecretReference>> ListSecretReferencesAsync(RequestContext context, CancellationToken cancellationToken) => throw Unavailable();
    public Task<DataSourceSummary> RegisterAsync(RequestContext context, RegisterDataSourceRequest request, CancellationToken cancellationToken) => throw Unavailable();
    public Task<DataSourceSummary> SetEnabledAsync(RequestContext context, string alias, UpdateDataSourceRequest request, CancellationToken cancellationToken) => throw Unavailable();
    public Task<IReadOnlyList<ViewCandidate>> ListViewCandidatesAsync(RequestContext context, string alias, CancellationToken cancellationToken) => throw Unavailable();
    public Task<ApprovedViewSummary> RegisterViewAsync(RequestContext context, string alias, RegisterApprovedViewRequest request, CancellationToken cancellationToken) => throw Unavailable();
}
