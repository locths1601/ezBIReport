using Reporting.Contracts;
namespace Reporting.Core;

public sealed record ResourceGrant(string Kind, string ResourceId, IReadOnlyList<string> Actions);
public sealed record RequestContext(string UserId, string TenantId, string AppId, string Issuer, IReadOnlyList<ResourceGrant> Grants)
{
    public bool Allows(string kind, string resourceId, string action) => Grants.Any(g => g.Kind == kind && (g.ResourceId == resourceId || g.ResourceId == "*") && g.Actions.Contains(action, StringComparer.Ordinal));
    public void Authorize(string kind, string resourceId, string action) { if (!Allows(kind, resourceId, action)) throw new PlatformException(404, "not_found", "Resource not found."); }
}
public interface IMembershipResolver { RequestContext Resolve(string issuer, string subject, string tenant, string app); }
public sealed class ContextAccessor { public RequestContext? Current { get; set; } public RequestContext Require() => Current ?? throw new PlatformException(401, "unauthorized", "Authentication required."); }
public sealed class PlatformException(int status, string code, string message) : Exception(message) { public int Status { get; } = status; public string Code { get; } = code; }
public interface IReportingStore
{
    IReadOnlyList<DatasetDefinition> ListDatasets(RequestContext context);
    DatasetDefinition GetDataset(RequestContext context, string id, int? version = null);
    QueryResult Query(RequestContext context, QueryRequest request, int? version, CancellationToken cancellationToken);
    IReadOnlyList<ArtifactResponse> ListArtifacts(RequestContext context);
    ArtifactResponse GetArtifact(RequestContext context, string id, bool published = false);
    ArtifactResponse Create(RequestContext context, ArtifactDefinition definition);
    ArtifactResponse Save(RequestContext context, string id, int revision, ArtifactDefinition definition);
    ArtifactResponse Publish(RequestContext context, string id, int revision);
    QueryResult ExecutePublished(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken cancellationToken, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null);
}
public interface IArtifactStore
{
    Task<IReadOnlyList<ArtifactResponse>> ListAsync(RequestContext context, CancellationToken cancellationToken);
    Task AuthorizeExportAsync(RequestContext context, string id, CancellationToken ct);
    Task<ArtifactResponse> GetAsync(RequestContext context, string id, bool published, CancellationToken cancellationToken);
    Task<ArtifactResponse> CreateAsync(RequestContext context, ArtifactDefinition definition, CancellationToken cancellationToken);
    Task<ArtifactResponse> SaveAsync(RequestContext context, string id, int expectedRevision, ArtifactDefinition definition, CancellationToken cancellationToken);
    Task<ArtifactResponse> PublishAsync(RequestContext context, string id, int expectedRevision, CancellationToken cancellationToken);
    Task<QueryResult> ExecutePublishedAsync(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken cancellationToken, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null);
}
