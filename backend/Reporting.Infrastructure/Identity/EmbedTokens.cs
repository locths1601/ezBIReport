using System.Security.Claims;
using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-028: what an embed token allows. One published artifact at one published version, the datasets it uses,
/// filters and procedure parameters the server adds to every query and export, and whether export is allowed.
/// </summary>
public sealed record EmbedGrant(string ArtifactId, int PublishedVersion, IReadOnlyList<string> DatasetIds,
    IReadOnlyList<QueryFilter> Filters, IReadOnlyList<ProcedureArgument> Parameters, bool AllowExport, string TokenId)
{
    /// <summary>ADR-029: minted for a public link's hidden client (claim <c>src=public</c>), not by an API client.</summary>
    public bool Public { get; init; }
    /// <summary>
    /// ADR-029 review: the only fields an anonymous viewer may filter on (the dimensions the visuals show, which is what
    /// clicking a visual filters by). Null for API client embed tokens, whose viewers the host has signed in.
    /// </summary>
    public IReadOnlyList<string>? ViewerFields { get; init; }
}

/// <summary>Set by the request pipeline when the caller holds an embed token; null for every other caller.</summary>
public sealed class EmbedAccessor { public EmbedGrant? Current { get; set; } }

public enum EmbedRoute { Denied, Published, Query, Export, Dataset }

/// <summary>
/// ADR-028: embed token claims, the route allowlist and the server-side merge of locked filters and parameters.
/// Pure functions, so the rules can be checked without HTTP or SQL.
/// </summary>
public static class EmbedTokens
{
    public const string TokenUse = "embed";
    public const int DefaultLifetimeMinutes = 120;
    public const int MinLifetimeMinutes = 5;
    public const int MaxLifetimeMinutes = 720;
    public const int MaxTokenLength = 8192;
    public const int MaxLockedFilters = 10;
    public const int MaxLockedParameters = 20;

    private static readonly JsonSerializerOptions Json = ContractJson.CreateOptions();

    /// <summary>
    /// True for tokens that only DRP's own identity service may issue (embed tokens and API client tokens). When DRP
    /// accounts are turned off on a node, such tokens must be refused rather than treated as a person's token.
    /// </summary>
    public static bool NeedsDrpIdentity(ClaimsPrincipal user) =>
        // Not "scope" or "client_id": access tokens from other identity providers commonly carry those.
        user.Identity?.IsAuthenticated == true && (user.FindFirst("token_use") is not null || ApiClientCredentials.IsClientSubject(user.FindFirst("sub")?.Value));

    /// <summary>True when the token says it is an embed token. Whether DRP issued it is checked by <see cref="Read"/>.</summary>
    public static bool IsEmbed(ClaimsPrincipal user) => user.Identity?.IsAuthenticated == true && user.FindFirst("token_use")?.Value == TokenUse;

    /// <summary>Claims added to the DRP access token. Structured values travel as JSON strings.</summary>
    public static IReadOnlyDictionary<string, object> Claims(EmbedGrant grant) => new Dictionary<string, object>
    {
        ["token_use"] = TokenUse,
        // Our own token ID, so the audit trail can name one link (TokenIssuer would otherwise pick a random one).
        ["jti"] = grant.TokenId,
        ["art"] = grant.ArtifactId,
        ["pv"] = grant.PublishedVersion.ToString(System.Globalization.CultureInfo.InvariantCulture),
        ["ds"] = JsonSerializer.Serialize(grant.DatasetIds, Json),
        ["flt"] = JsonSerializer.Serialize(grant.Filters, Json),
        ["prm"] = JsonSerializer.Serialize(grant.Parameters, Json),
        ["exp_ok"] = grant.AllowExport ? "true" : "false",
        ["src"] = grant.Public ? "public" : "client",
        ["vf"] = JsonSerializer.Serialize(grant.ViewerFields ?? [], Json),
    };

    /// <summary>
    /// Reads the grant from a validated principal. Returns null unless DRP issued the token to an API client and every
    /// embed claim is present and well formed; the caller then refuses the request.
    /// </summary>
    public static EmbedGrant? Read(ClaimsPrincipal user, string drpIssuer)
    {
        string? Claim(string type) { var values = user.FindAll(type).ToArray(); return values.Length == 1 ? values[0].Value : null; }
        if (!IsEmbed(user) || Claim("iss") != drpIssuer || !ApiClientCredentials.IsClientSubject(Claim("sub"))) return null;
        var artifact = Claim("art");
        var jti = Claim("jti");
        if (string.IsNullOrEmpty(artifact) || artifact.Length > 200 || string.IsNullOrEmpty(jti)) return null;
        if (!int.TryParse(Claim("pv"), System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var version) || version < 1) return null;
        var export = Claim("exp_ok");
        if (export is not ("true" or "false")) return null;
        var source = Claim("src");
        if (source is not ("public" or "client")) return null;
        try
        {
            var datasets = JsonSerializer.Deserialize<string[]>(Claim("ds") ?? "", Json);
            var filters = JsonSerializer.Deserialize<QueryFilter[]>(Claim("flt") ?? "", Json);
            var parameters = JsonSerializer.Deserialize<ProcedureArgument[]>(Claim("prm") ?? "", Json);
            if (datasets is null || datasets.Length is 0 or > 50 || datasets.Any(string.IsNullOrEmpty)) return null;
            if (filters is null || filters.Length > MaxLockedFilters || filters.Any(filter => filter is null || filter.Op is not ("eq" or "in") || filter.Value is null)) return null;
            if (parameters is null || parameters.Length > MaxLockedParameters || parameters.Any(parameter => parameter is null || parameter.Name is null || parameter.Value is null)) return null;
            var viewerFields = JsonSerializer.Deserialize<string[]>(Claim("vf") ?? "", Json);
            if (viewerFields is null || viewerFields.Length > 200 || viewerFields.Any(string.IsNullOrEmpty)) return null;
            return new EmbedGrant(artifact, version, datasets, filters, parameters, export == "true", jti)
            { Public = source == "public", ViewerFields = source == "public" ? viewerFields : null };
        }
        catch (JsonException) { return null; }
    }

    /// <summary>The only routes an embed token may call. Everything else is refused (403 <c>embed_scope</c>).</summary>
    public static EmbedRoute Route(string method, string path, EmbedGrant grant)
    {
        var segments = path.Trim('/').Split('/');
        var get = string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase) || string.Equals(method, "HEAD", StringComparison.OrdinalIgnoreCase);
        var post = string.Equals(method, "POST", StringComparison.OrdinalIgnoreCase);
        if (segments.Length < 3 || segments[0] != "v1") return EmbedRoute.Denied;
        return segments[1..] switch
        {
            ["artifacts", var id, "published"] when get && SameArtifact(id, grant.ArtifactId) => EmbedRoute.Published,
            ["artifacts", var id, "query"] when post && SameArtifact(id, grant.ArtifactId) => EmbedRoute.Query,
            ["artifacts", var id, "export"] when post && grant.AllowExport && SameArtifact(id, grant.ArtifactId) => EmbedRoute.Export,
            ["datasets", var id] when get && grant.DatasetIds.Contains(Uri.UnescapeDataString(id), StringComparer.Ordinal) => EmbedRoute.Dataset,
            _ => EmbedRoute.Denied,
        };
    }

    /// <summary>
    /// Artifact IDs are <c>a-</c> + 32 hex digits, which the store reads case-insensitively; compare them the same way so
    /// another spelling of the same ID is neither refused nor able to reach a different artifact.
    /// </summary>
    public static bool SameArtifact(string requested, string granted)
    {
        requested = Uri.UnescapeDataString(requested);
        return ArtifactGuid(requested) is { } a && ArtifactGuid(granted) is { } b ? a == b : string.Equals(requested, granted, StringComparison.Ordinal);
    }

    private static Guid? ArtifactGuid(string id) =>
        id.StartsWith("a-", StringComparison.Ordinal) && Guid.TryParseExact(id.AsSpan(2), "N", out var value) ? value : null;

    /// <summary>
    /// The viewer's filters plus the locked ones. A viewer filter on a locked field is refused, so it can neither widen
    /// nor replace the lock; the locked filters are always added and combined with AND.
    /// </summary>
    public static IReadOnlyList<QueryFilter> MergeFilters(IReadOnlyList<QueryFilter>? requested, EmbedGrant grant)
    {
        var locked = grant.Filters.Select(filter => filter.Field).ToHashSet(StringComparer.Ordinal);
        if (requested is not null && requested.Any(filter => filter is null || locked.Contains(filter.Field)))
            throw new PlatformException(400, "embed_filter_locked", "This embedded view has a fixed filter on that field.");
        // ADR-029 review: a public view can only be filtered the way its visuals filter it, so it cannot be turned
        // into a row-by-row oracle over fields the report does not show.
        if (grant.ViewerFields is { } allowed && requested is not null
            && requested.Any(filter => !allowed.Contains(filter.Field, StringComparer.Ordinal) || filter.Op is not ("eq" or "in" or "gte" or "lt")))
            throw new PlatformException(400, "embed_filter_not_allowed", "This public view can only be filtered by clicking its visuals.");
        return [.. requested ?? [], .. grant.Filters];
    }

    /// <summary>
    /// The viewer's parameter values plus the locked ones. A viewer value for a locked parameter is refused (400
    /// <c>embed_parameter_locked</c>) so an export never prints a value that was not used; inside an export, where the
    /// request values were already checked, <paramref name="refuseLocked"/> is false and locked values simply win.
    /// </summary>
    public static IReadOnlyList<ProcedureArgument>? MergeParameters(IReadOnlyList<ProcedureArgument>? requested, EmbedGrant grant, bool refuseLocked = true)
    {
        // ADR-029 review: a public view always runs with the published defaults (or the link's locked values).
        if (grant.Public && refuseLocked && requested is { Count: > 0 })
            throw new PlatformException(400, "embed_parameter_locked", "This public view has fixed parameters.");
        if (grant.Public && !refuseLocked) return grant.Parameters.Count == 0 ? null : grant.Parameters;
        if (grant.Parameters.Count == 0) return requested;
        var locked = grant.Parameters.Select(parameter => parameter.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
        if (refuseLocked && requested is not null && requested.Any(parameter => parameter is null || locked.Contains(parameter.Name)))
            throw new PlatformException(400, "embed_parameter_locked", "This embedded view has a fixed value for that parameter.");
        return [.. (requested ?? []).Where(parameter => parameter is not null && !locked.Contains(parameter.Name)), .. grant.Parameters];
    }
}
