using System.Text.RegularExpressions;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;

namespace Reporting.Api;

/// <summary>
/// ADR-028: secure embed links. An API client with the <c>embed:issue</c> scope mints an embed token for one published
/// artifact; <see cref="StudioHosting"/> serves the frameable <c>/embed/{id}</c> page for the configured origins.
/// </summary>
public static partial class EmbedEndpoints
{
    [GeneratedRegex(@"\A[^\u0000-\u001f\u007f]{1,100}\z", RegexOptions.CultureInvariant)] private static partial Regex Label();

    /// <summary><c>Embed:AllowedFrameAncestors</c>: absolute http/https origins that may frame /embed pages. Empty turns embedding off.</summary>
    public sealed record Settings(IReadOnlyList<string> AllowedOrigins)
    {
        public bool Enabled => AllowedOrigins.Count > 0;
        public string FrameAncestors => "frame-ancestors 'self' " + string.Join(' ', AllowedOrigins);
        /// <summary>
        /// The embed page's policy: its own scripts and API only, so an injected script could not load code or send the
        /// in-memory token elsewhere; framed only by the allowed origins.
        /// </summary>
        public string PagePolicy => BasePolicy + FrameAncestors;
        /// <summary>ADR-029: a public link page may be framed by any site; everything else is as strict as the embed page.</summary>
        public string PublicPagePolicy => BasePolicy + "frame-ancestors *";
        private const string BasePolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
            + "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; ";
    }

    public static Settings Read(IConfiguration configuration)
    {
        var origins = configuration.GetSection("Embed:AllowedFrameAncestors").Get<string[]>() ?? [];
        if (origins.Length > 50 || origins.Any(origin => !IsOrigin(origin)) || origins.Distinct(StringComparer.OrdinalIgnoreCase).Count() != origins.Length)
            throw new InvalidOperationException("Embed:AllowedFrameAncestors must list distinct absolute http:// or https:// origins without path, query or wildcard.");
        return new Settings(origins.Select(origin => origin.ToLowerInvariant()).ToArray());
    }

    /// <summary>An origin such as <c>https://portal.example.com</c> or <c>http://intranet:8080</c>; nothing else.</summary>
    public static bool IsOrigin(string? origin) =>
        !string.IsNullOrWhiteSpace(origin) && origin.Length <= 300 && !origin.Contains('*') && !origin.Any(char.IsWhiteSpace)
        && Uri.TryCreate(origin, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https"
        && uri.AbsolutePath == "/" && uri.Query.Length == 0 && uri.Fragment.Length == 0 && uri.UserInfo.Length == 0
        && string.Equals(uri.GetLeftPart(UriPartial.Authority), origin, StringComparison.OrdinalIgnoreCase);

    public static void Map(RouteGroupBuilder api, TokenIssuer issuer, Settings settings, PublicLinkEndpoints.Settings publicLinks)
    {
        // Studio's Embed and Publish to web actions. People only: API client tokens and embed tokens are refused.
        api.MapGet("/embed/settings", async (HttpContext http, ContextAccessor c) =>
        {
            if (IdentityEndpoints.IsApiClient(http.User, issuer.Issuer)) throw new PlatformException(403, "insufficient_scope", "API clients cannot call this route.");
            var context = c.Require();
            return new EmbedSettings(settings.Enabled, settings.AllowedOrigins, EmbedTokens.DefaultLifetimeMinutes, EmbedTokens.MaxLifetimeMinutes,
                await PublicLinkEndpoints.AllowsAsync(publicLinks, http.RequestServices, context.TenantId, context.AppId, http.RequestAborted));
        });

        api.MapPost("/embed/tokens", async (EmbedTokenRequest request, ContextAccessor c, IArtifactStore artifacts, IDatasetCatalog catalog,
            SqlIdentityService identity, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            // The pipeline already demands the embed:issue scope from API clients; people's tokens are refused here.
            if (!IdentityEndpoints.IsApiClient(http.User, issuer.Issuer) || EmbedTokens.IsEmbed(http.User))
                throw new PlatformException(403, "insufficient_scope", "Only API clients with the embed:issue scope can create embed links.");
            var context = c.Require();
            var client = http.User.FindFirst("client_id")?.Value ?? "unknown";
            var address = http.Connection.RemoteIpAddress?.ToString();
            var label = request?.ViewerLabel;
            try
            {
                if (!settings.Enabled) throw new PlatformException(403, "embed_disabled", "Embedding is turned off on this server.");
                var scopes = (http.User.FindFirst("scope")?.Value ?? "").Split(' ', StringSplitOptions.RemoveEmptyEntries);
                // A link never outlives the client that issued it.
                var state = await identity.ClientStateAsync(context.UserId, ct);
                if (state is not { Active: true }) throw new PlatformException(401, "unauthorized", "Authentication required.");
                var (response, grant) = await IssueAsync(request!, context, artifacts, catalog, issuer, ct, scopes, state.ExpiresAt);
                await identity.AuditEmbedAsync(context.TenantId, true, Detail(client, grant.ArtifactId, label, $"jti={grant.TokenId} v{grant.PublishedVersion} export={grant.AllowExport} filters={grant.Filters.Count} until={response.ExpiresAt:yyyy-MM-ddTHH:mm:ssZ}"), address, ct);
                return Results.Ok(response);
            }
            catch (PlatformException error)
            {
                await identity.AuditEmbedAsync(context.TenantId, false, Detail(client, request?.ArtifactId, label, error.Code), address, CancellationToken.None);
                throw;
            }
        });
    }

    /// <summary>Audit detail. The viewer label is the caller's free text, so it is quoted and cannot fake other fields.</summary>
    private static string Detail(string client, string? artifact, string? label, string outcome) =>
        $"client={client} artifact={(artifact is { Length: <= 64 } && artifact.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') ? artifact : "?")} {outcome}"
        + (label is not null && Label().IsMatch(label) ? $" label=\"{label.Replace("\"", "'", StringComparison.Ordinal).Replace("=", ":", StringComparison.Ordinal)}\"" : "");

    /// <param name="clientScopes">The scopes of the calling client token. An embed token never does more than the client
    /// itself may: it needs <c>artifacts:read</c>, <c>artifacts:execute</c> and <c>datasets:read</c> (the viewer reads the
    /// labels of the artifact's datasets), and <c>export</c> when it allows export.</param>
    /// <param name="clientExpiresAt">The issuing client's expiry; the link expires no later.</param>
    /// <param name="publicLink">ADR-029: the token is minted for a public link's hidden client.</param>
    public static async Task<(EmbedTokenResponse Response, EmbedGrant Grant)> IssueAsync(EmbedTokenRequest request, RequestContext context,
        IArtifactStore artifacts, IDatasetCatalog catalog, TokenIssuer issuer, CancellationToken ct, IReadOnlyCollection<string> clientScopes,
        DateTimeOffset? clientExpiresAt = null, bool publicLink = false)
    {
        Validation.Require(request is not null && !string.IsNullOrWhiteSpace(request.ArtifactId) && request.ArtifactId.Length <= 200, "An artifact ID is required.");
        var lifetime = request!.LifetimeMinutes ?? EmbedTokens.DefaultLifetimeMinutes;
        Validation.Require(lifetime is >= EmbedTokens.MinLifetimeMinutes and <= EmbedTokens.MaxLifetimeMinutes, "The lifetime must be 5 to 720 minutes.");
        var allowExport = request.AllowExport ?? true;
        // Scopes narrow what grants allow and never widen it (ADR-026), so embed:issue alone cannot open data.
        foreach (var needed in allowExport ? new[] { "artifacts:read", "artifacts:execute", "datasets:read", "export" } : ["artifacts:read", "artifacts:execute", "datasets:read"])
            if (!clientScopes.Contains(needed, StringComparer.Ordinal))
                throw new PlatformException(403, "insufficient_scope", $"This API client token also needs the '{needed}' scope to create this embed link.");
        var (grant, artifact) = await PrepareAsync(request, context, artifacts, catalog, allowExport, ct);
        grant = grant with
        {
            Public = publicLink,
            ViewerFields = publicLink ? Validation.Queries(artifact.Definition).SelectMany(item => item.Query.Dimensions).Distinct(StringComparer.Ordinal).ToArray() : null,
        };

        var span = TimeSpan.FromMinutes(lifetime);
        if (clientExpiresAt is { } until)
        {
            var remaining = until - DateTimeOffset.UtcNow;
            if (remaining < TimeSpan.FromMinutes(EmbedTokens.MinLifetimeMinutes))
                throw new PlatformException(400, "embed_client_expiring", "This API client expires in less than 5 minutes. Renew it before creating embed links.");
            if (remaining < span) span = TimeSpan.FromSeconds(Math.Floor(remaining.TotalSeconds));
        }
        var (token, expiresAt) = issuer.Issue(context.UserId, context.TenantId, context.AppId, null, EmbedTokens.Claims(grant), span);
        if (token.Length > EmbedTokens.MaxTokenLength) throw new PlatformException(400, "embed_token_too_large", "The locked filters make the embed token too large. Use fewer or shorter values.");
        return (new EmbedTokenResponse(token, "Bearer", expiresAt, "/embed/" + Uri.EscapeDataString(grant.ArtifactId), allowExport), grant);
    }

    /// <summary>
    /// Checks one artifact for an embed token or a public link (ADR-028/029), with the caller's own access: it is published,
    /// the caller may read and run it (and export it when <paramref name="allowExport"/>), and every dataset it uses accepts
    /// each locked filter and parameter, so no visual can run unrestricted. Returns the grant (without a token ID) and the artifact.
    /// </summary>
    public static async Task<(EmbedGrant Grant, ArtifactResponse Artifact)> PrepareAsync(EmbedTokenRequest request, RequestContext context,
        IArtifactStore artifacts, IDatasetCatalog catalog, bool allowExport, CancellationToken ct)
    {
        Validation.Require(request is not null && !string.IsNullOrWhiteSpace(request.ArtifactId) && request.ArtifactId.Length <= 200, "An artifact ID is required.");
        Validation.Require(request!.ViewerLabel is null || Label().IsMatch(request.ViewerLabel), "The viewer label must be 1 to 100 characters without control characters.");
        var filters = request.LockedFilters ?? [];
        var parameters = request.LockedParameters ?? [];
        Validation.Require(filters.Count <= EmbedTokens.MaxLockedFilters && parameters.Count <= EmbedTokens.MaxLockedParameters, "Too many locked filters or parameters.");
        if (filters.Any(filter => filter is null || filter.Op is not ("eq" or "in") || filter.Value is null)
            || filters.Select(filter => filter.Field).Distinct(StringComparer.Ordinal).Count() != filters.Count)
            throw new PlatformException(400, "embed_filter_invalid", "Locked filters use eq or in with a value, one filter per field.");

        // Read access first (404 hides artifacts the caller cannot see), then the right to run it.
        var artifact = await artifacts.GetAsync(context, request.ArtifactId, true, ct);
        if (artifact.PublishedVersion is not int version) throw new PlatformException(404, "not_found", "Resource not found.");
        await artifacts.AuthorizeExecuteAsync(context, artifact.Id, ct);
        if (allowExport)
        {
            try { await artifacts.AuthorizeExportAsync(context, artifact.Id, ct); }
            catch (PlatformException error) when (error.Status is 403 or 404)
            { throw new PlatformException(400, "embed_export_not_granted", "Export is not allowed for this report here. Turn export off or grant export."); }
        }

        var datasetIds = Validation.Queries(artifact.Definition).Select(item => item.Query.DatasetId).Distinct(StringComparer.Ordinal).ToArray();
        Validation.Require(datasetIds.Length is >= 1 and <= 50, "This artifact has no data to embed.");
        foreach (var datasetId in datasetIds)
        {
            // The caller's own right to query each dataset (ADR-029 review): a link never gets more than its creator has.
            if (!context.Allows("dataset", datasetId, "query")) throw new PlatformException(404, "not_found", "Resource not found.");
            var dataset = await catalog.GetDatasetAsync(context, datasetId, null, ct);
            foreach (var filter in filters)
            {
                var field = dataset.Fields.FirstOrDefault(item => item.Id == filter.Field);
                if (field is null || field.Role != "dimension" || !field.Filterable)
                    throw new PlatformException(400, "embed_filter_invalid", $"Every dataset of this report needs '{filter.Field}' as a filterable dimension.");
                try { Validation.Filter(filter, dataset); }
                catch (PlatformException) { throw new PlatformException(400, "embed_filter_invalid", $"The locked value for '{filter.Field}' does not match the field."); }
            }
            if (parameters.Count > 0)
            {
                try { Validation.Parameters(parameters, dataset); }
                catch (PlatformException) { throw new PlatformException(400, "embed_parameter_invalid", "Every dataset of this report must declare each locked parameter, with a value of its type."); }
            }
        }
        var grant = new EmbedGrant(artifact.Id, version, datasetIds, filters, parameters, allowExport, TokenIssuer.Base64Url(System.Security.Cryptography.RandomNumberGenerator.GetBytes(16)));
        return (grant, artifact);
    }
}
