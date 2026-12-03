using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Api;

/// <summary>ADR-021 routes. Tenant and app always come from the validated token, never from the request.</summary>
internal static class DataSourceEndpoints
{
    public static void Map(RouteGroupBuilder administration)
    {
        administration.MapGet("/sources", (ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.ListAsync(c.Require(), ct));
        administration.MapPost("/sources", async (RegisterDataSourceRequest request, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) =>
        {
            var source = await service.RegisterAsync(c.Require(), request, ct);
            return Results.Created($"/v1/admin/sources/{Uri.EscapeDataString(source.Alias)}", source);
        });
        administration.MapGet("/sources/{alias}", (string alias, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.GetAsync(c.Require(), alias, ct));
        administration.MapPut("/sources/{alias}", (string alias, UpdateDataSourceRequest request, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.UpdateAsync(c.Require(), alias, request, ct));
        administration.MapGet("/sources/{alias}/access", (string alias, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.GetAccessAsync(c.Require(), alias, ct));
        administration.MapPut("/sources/{alias}/access", (string alias, UpdateDataSourceAccessRequest request, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.SetAccessAsync(c.Require(), alias, request, ct));
        administration.MapGet("/sources/{alias}/activity", (string alias, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.ListActivityAsync(c.Require(), alias, ct));
        administration.MapPost("/sources/{alias}/test", (string alias, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.TestAsync(c.Require(), alias, ct));
        administration.MapGet("/sources/{alias}/view-candidates", (string alias, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.ListViewCandidatesAsync(c.Require(), alias, null, ct));
        // Query strings are refused on /v1 (context_override), so the approval form's search is a POST body.
        administration.MapPost("/sources/{alias}/view-candidates/search", (string alias, ViewCandidateSearchRequest request, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.ListViewCandidatesAsync(c.Require(), alias, DataSourceRules.CandidateSearch(request), ct));
        administration.MapPost("/sources/{alias}/views", async (string alias, RegisterApprovedViewRequest request, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) =>
        {
            var view = await service.RegisterViewAsync(c.Require(), alias, request, ct);
            return Results.Created($"/v1/admin/views/{view.Id}", view);
        });
        // ADR-035: {id} is the ApprovedViewId; the object must belong to {alias} in the caller's workspace.
        administration.MapPut("/sources/{alias}/views/{id}", (string alias, string id, UpdateApprovedViewRequest request, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) =>
            service.UpdateViewAsync(c.Require(), alias, id, request, ct));
        administration.MapDelete("/sources/{alias}/views/{id}", async (string alias, string id, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) =>
        {
            await service.DeleteViewAsync(c.Require(), alias, id, ct);
            return Results.NoContent();
        });
        administration.MapGet("/sources/{alias}/views/{id}/dependants", (string alias, string id, ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) =>
            service.GetViewDependantsAsync(c.Require(), alias, id, ct));
        administration.MapGet("/source-secrets", (ContextAccessor c, IDataSourceAdminService service, CancellationToken ct) => service.ListSecretReferencesAsync(c.Require(), ct));
    }

    /// <summary>
    /// Reads <c>SourceSecrets:Assignments</c>: a list of { TenantId, Reference } pairs placed by the
    /// platform operator (for example as environment variables), never by a browser request.
    /// </summary>
    public static SourceSecretAssignments Assignments(IConfiguration configuration) => new(ConfiguredAssignments(configuration));

    public static (string TenantId, string Reference)[] ConfiguredAssignments(IConfiguration configuration) =>
        configuration.GetSection("SourceSecrets:Assignments").GetChildren()
            .Select(item => (item["TenantId"] ?? "", item["Reference"] ?? "")).ToArray();
}
