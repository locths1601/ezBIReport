using Reporting.Contracts;
namespace Reporting.Core;

public sealed record ResourceGrant(string Kind, string ResourceId, IReadOnlyList<string> Actions);
public sealed record RequestContext(string UserId, string TenantId, string AppId, string Issuer, IReadOnlyList<ResourceGrant> Grants)
{
    public bool Allows(string kind, string resourceId, string action) => Grants.Any(g => g.Kind == kind && (g.ResourceId == resourceId || g.ResourceId == "*") && g.Actions.Contains(action, StringComparer.Ordinal));
    public void Authorize(string kind, string resourceId, string action) { if (!Allows(kind, resourceId, action)) throw new PlatformException(404, "not_found", "Resource not found."); }
}
public sealed class ContextAccessor { public RequestContext? Current { get; set; } public RequestContext Require() => Current ?? throw new PlatformException(401, "unauthorized", "Authentication required."); }
public sealed class PlatformException(int status, string code, string message) : Exception(message) { public int Status { get; } = status; public string Code { get; } = code; }
public interface IArtifactStore
{
    Task<IReadOnlyList<ArtifactResponse>> ListAsync(RequestContext context, CancellationToken cancellationToken);
    Task AuthorizeExportAsync(RequestContext context, string id, CancellationToken ct);
    /// <summary>ADR-028: refuses (404) unless the caller may run the published artifact.</summary>
    Task AuthorizeExecuteAsync(RequestContext context, string id, CancellationToken ct);
    Task<ArtifactResponse> GetAsync(RequestContext context, string id, bool published, CancellationToken cancellationToken);
    Task<ArtifactResponse> CreateAsync(RequestContext context, ArtifactDefinition definition, CancellationToken cancellationToken);
    Task<ArtifactResponse> SaveAsync(RequestContext context, string id, int expectedRevision, ArtifactDefinition definition, CancellationToken cancellationToken);
    Task<ArtifactResponse> PublishAsync(RequestContext context, string id, int expectedRevision, CancellationToken cancellationToken);
    Task<QueryResult> ExecutePublishedAsync(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken cancellationToken, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null);
    /// <summary>ADR-034 D3: what deleting this artifact would also remove, by name and count; never report data.</summary>
    Task<DeleteDependants> GetDeleteDependantsAsync(RequestContext context, string id, CancellationToken cancellationToken);
    /// <summary>
    /// ADR-034: deletes the artifact for good with its public links (and their hidden API clients), versions,
    /// dataset pins and grants, in one transaction. Refuses (403/404) unless the caller owns it or administers
    /// the workspace.
    /// </summary>
    Task DeleteAsync(RequestContext context, string id, CancellationToken cancellationToken);
}
