using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.Api;

internal sealed class DevelopmentDatasetCatalog(IReportingStore store) : IDatasetCatalog
{
    public Task<IReadOnlyList<DatasetDefinition>> ListDatasetsAsync(RequestContext context, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(store.ListDatasets(context));
    }

    public Task<DatasetDefinition> GetDatasetAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return Task.FromResult(store.GetDataset(context, datasetId, version));
    }
}

internal sealed class SqlMetadataStartupCheck(SqlMetadataRepository repository) : IHostedService
{
    public Task StartAsync(CancellationToken cancellationToken) => repository.ValidateSchemaAsync(cancellationToken);
    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}

// SQL query execution and artifact persistence are separate backlog tickets.
// An unavailable capability must never fall back to fixtures or an empty success.
internal sealed class UnavailableSqlExecutionStore : IReportingStore
{
    private static PlatformException Unavailable() => new(501, "capability_unavailable", "This SQL-mode capability is not available yet.");
    public IReadOnlyList<DatasetDefinition> ListDatasets(RequestContext context) => throw Unavailable();
    public DatasetDefinition GetDataset(RequestContext context, string id, int? version = null) => throw Unavailable();
    public QueryResult Query(RequestContext context, QueryRequest request, int? version, CancellationToken cancellationToken) => throw Unavailable();
    public IReadOnlyList<ArtifactResponse> ListArtifacts(RequestContext context) => throw Unavailable();
    public ArtifactResponse GetArtifact(RequestContext context, string id, bool published = false) => throw Unavailable();
    public ArtifactResponse Create(RequestContext context, ArtifactDefinition definition) => throw Unavailable();
    public ArtifactResponse Save(RequestContext context, string id, int revision, ArtifactDefinition definition) => throw Unavailable();
    public ArtifactResponse Publish(RequestContext context, string id, int revision) => throw Unavailable();
    public QueryResult ExecutePublished(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken cancellationToken, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null) => throw Unavailable();
}
