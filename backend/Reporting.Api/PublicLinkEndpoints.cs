using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;

namespace Reporting.Api;

/// <summary>
/// ADR-029: public links ("Publish to web"). Administrators create, list and revoke links; anyone with a link's URL
/// opens it through <c>POST /v1/public/session</c>, which mints a 15-minute embed token for the link's hidden client.
/// Off unless <c>PublicLinks:Enabled</c> is true (and, when <c>PublicLinks:Tenants</c> is set, only for those tenants).
/// </summary>
public static partial class PublicLinkEndpoints
{
    public const string RateLimitPolicy = "drp-public";
    public const int SessionMinutes = 15;
    [GeneratedRegex(@"\A/p/drpl_[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant)] public static partial Regex PagePath();
    [GeneratedRegex(@"\A[a-zA-Z][a-zA-Z0-9_.-]{0,63}\z", RegexOptions.CultureInvariant)] private static partial Regex TenantId();

    public sealed record Settings(bool Enabled, IReadOnlyList<string> Tenants)
    {
        public bool Allows(string tenant) => Enabled && (Tenants.Count == 0 || Tenants.Contains(tenant, StringComparer.Ordinal));
    }

    public static Settings Read(IConfiguration configuration)
    {
        var tenants = configuration.GetSection("PublicLinks:Tenants").Get<string[]>() ?? [];
        if (tenants.Length > 500 || tenants.Any(tenant => !TenantId().IsMatch(tenant ?? "")))
            throw new InvalidOperationException("PublicLinks:Tenants must list tenant IDs.");
        return new Settings(configuration.GetValue<bool>("PublicLinks:Enabled"), tenants);
    }

    /// <summary>
    /// ADR-032 D6: public links need the deployment switch (and tenant list) and the workspace's own switch. A workspace
    /// enrolled before migration 016 has no switch and follows the deployment settings, as before.
    /// </summary>
    public static async Task<bool> AllowsAsync(Settings settings, IServiceProvider services, string tenantId, string appId, CancellationToken ct) =>
        settings.Allows(tenantId) && (await services.GetRequiredService<SqlPlatformService>().PublicLinksSwitchAsync(tenantId, appId, ct) ?? true);

    private static PlatformException Unavailable() => new(404, "public_link_unavailable", "This link is not available.");

    /// <summary>Sessions per link and minute across all addresses (ADR-029 review), on top of the per-address limit.</summary>
    private static readonly PartitionedRateLimiter<string> SessionsPerLink = PartitionedRateLimiter.Create<string, string>(link =>
        RateLimitPartition.GetFixedWindowLimiter(link, _ => new FixedWindowRateLimiterOptions { PermitLimit = 300, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));

    /// <summary>Rate-limit key for an address: IPv6 by /64, so one network cannot rotate addresses past the limit.</summary>
    public static string AddressKey(System.Net.IPAddress? address)
    {
        if (address is null) return "unknown";
        if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
        if (address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetworkV6) return address.ToString();
        var bytes = address.GetAddressBytes();
        Array.Clear(bytes, 8, 8);
        return new System.Net.IPAddress(bytes) + "/64";
    }

    public static void Map(WebApplication app, RouteGroupBuilder api, TokenIssuer issuer, Settings settings)
    {
        var admin = api.MapGroup("/admin/public-links");
        void RequirePerson(HttpContext http)
        {
            if (IdentityEndpoints.IsApiClient(http.User, issuer.Issuer)) throw new PlatformException(403, "insufficient_scope", "API clients cannot call this route.");
        }
        // Listing and revoking work even while public links are turned off, so an administrator can always clean up
        // (ADR-029 review); only creating needs the feature.
        async Task RequireFeatureAsync(HttpContext http, RequestContext context)
        {
            RequirePerson(http);
            if (!await AllowsAsync(settings, http.RequestServices, context.TenantId, context.AppId, http.RequestAborted))
                throw new PlatformException(404, "not_found", "Public links are turned off for this workspace.");
        }

        admin.MapGet("", (ContextAccessor c, SqlUserAdminService service, HttpContext http, CancellationToken ct) =>
        {
            var context = c.Require();
            RequirePerson(http);
            return service.ListPublicLinksAsync(context, ct);
        });

        admin.MapPost("", async (AdminCreatePublicLinkRequest request, ContextAccessor c, SqlUserAdminService service, IArtifactStore artifacts, IDatasetCatalog catalog,
            HttpContext http, CancellationToken ct) =>
        {
            var context = c.Require();
            await RequireFeatureAsync(http, context);
            Validation.Require(request is not null);
            // The administrator's own access decides what may be published: read and run (and export, for an export link).
            var allowExport = request!.AllowExport ?? false;
            var (grant, artifact) = await EmbedEndpoints.PrepareAsync(new EmbedTokenRequest(request.ArtifactId, request.LockedFilters, request.LockedParameters, allowExport),
                context, artifacts, catalog, allowExport, ct);
            var title = string.IsNullOrWhiteSpace(request.Title) ? artifact.Definition.Name : request.Title;
            var created = await service.CreatePublicLinkAsync(context,
                new NewPublicLink(grant.ArtifactId, title, allowExport, request.ExpiresAt, grant.DatasetIds, grant.Filters, grant.Parameters),
                http.Connection.RemoteIpAddress?.ToString(), ct);
            http.Response.Headers.CacheControl = "no-store";
            return Results.Created($"/v1/admin/public-links/{created.Link.Id}", created);
        });

        admin.MapPost("/{id}/revoke", (string id, ContextAccessor c, SqlUserAdminService service, HttpContext http, CancellationToken ct) =>
        {
            var context = c.Require();
            RequirePerson(http);
            return service.RevokePublicLinkAsync(context, id, http.Connection.RemoteIpAddress?.ToString(), ct);
        });

        // Anonymous. The secret travels in the body; it is never part of an API URL.
        app.MapPost("/v1/public/session", async (PublicSessionRequest request, SqlIdentityService identity, ISqlMembershipRepository memberships,
            IArtifactStore artifacts, IDatasetCatalog catalog, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            if (!settings.Enabled) throw Unavailable();
            if (!PublicLinkSecrets.IsWellFormed(request?.Secret)) throw new PlatformException(400, "invalid_request", "Invalid request.");
            var link = await identity.OpenPublicLinkAsync(request!.Secret, http.Connection.RemoteIpAddress?.ToString(), ct);
            if (link is null || !await AllowsAsync(settings, http.RequestServices, link.TenantId, link.AppId, ct)) throw Unavailable();
            using var lease = SessionsPerLink.AttemptAcquire(link.LinkId.ToString("N"));
            if (!lease.IsAcquired)
            {
                http.Response.Headers.RetryAfter = "60";
                throw new PlatformException(429, "rate_limited", "This link is being opened too often. Wait a minute and try again.");
            }
            try
            {
                // The hidden client's own membership and grants decide what the view may read, exactly as for an API client.
                var context = await memberships.ResolveAsync(issuer.Issuer, ApiClientCredentials.Subject(link.ClientId), link.TenantId, link.AppId, ct);
                var (token, _) = await EmbedEndpoints.IssueAsync(new EmbedTokenRequest(link.ArtifactId, link.Filters, link.Parameters, link.AllowExport, SessionMinutes),
                    context, artifacts, catalog, issuer, ct, link.Scopes, link.ExpiresAt, publicLink: true);
                return new PublicSession(token.EmbedToken, "Bearer", token.ExpiresAt, link.ArtifactId, link.Title);
            }
            // The report was unpublished, its data or the link's grants changed: the link stops; nothing is disclosed.
            catch (PlatformException error) when (error.Status is 400 or 401 or 403 or 404 or 409) { throw Unavailable(); }
        }).AllowAnonymous().RequireRateLimiting(RateLimitPolicy);
    }
}
