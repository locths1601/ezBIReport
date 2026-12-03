using System.Text.RegularExpressions;
using Reporting.Contracts;

namespace Reporting.Core;

/// <summary>Shape rules for the data source catalog (ADR-021). Physical identifiers are validated here and bound as parameters later.</summary>
public static partial class DataSourceRules
{
    [GeneratedRegex("\\A[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex AliasPattern();
    [GeneratedRegex("\\Aenv:DRP_SOURCE_[A-Z0-9_]{1,180}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex ReaderReferencePattern();
    [GeneratedRegex("\\Aenv:DRP_IMPORT_[A-Z0-9_]{1,180}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex ImportReferencePattern();

    public static readonly string[] ReservedSchemas = ["sys", "INFORMATION_SCHEMA", "reporting_import", "reporting_cache", "drp", "guest"];

    public static PlatformException Hidden() => new(404, "not_found", "Resource not found.");
    public static PlatformException Invalid(string message) => new(400, "invalid_data_source", message);

    public static bool IsAlias(string? alias) => alias is not null && AliasPattern().IsMatch(alias);
    public static bool IsReaderReference(string? reference) => reference is not null && ReaderReferencePattern().IsMatch(reference);
    public static bool IsImportReference(string? reference) => reference is not null && ImportReferencePattern().IsMatch(reference);

    /// <summary>Unknown or malformed aliases in a path are indistinguishable from foreign ones.</summary>
    public static string PathAlias(string? alias) => IsAlias(alias) ? alias! : throw Hidden();

    public static void Registration(RegisterDataSourceRequest? request)
    {
        if (request is null) throw Invalid("A data source registration is required.");
        if (!IsAlias(request.Alias)) throw Invalid("Alias must start with a letter or digit and use up to 64 letters, digits, dots, underscores or hyphens.");
        if (!IsReaderReference(request.SecretReference)) throw Invalid("Choose a reader secret reference assigned to this workspace.");
        if (request.ImportSecretReference is not null && !IsImportReference(request.ImportSecretReference))
            throw Invalid("The Excel import reference must be an import secret reference assigned to this workspace.");
        Details(request.DisplayName, request.Description);
    }

    public const int MaxDisplayName = 100;
    public const int MaxDescription = 500;
    public const int MaxAccessGrants = 500;

    [GeneratedRegex("\\A[a-z]+(\\.[a-z]+)+\\z", RegexOptions.CultureInvariant)]
    private static partial Regex AuditActionPattern();
    public static bool IsAuditAction(string? action) => action is { Length: <= 64 } && AuditActionPattern().IsMatch(action);

    /// <summary>ADR-031: a display name is one trimmed line; the empty string clears it.</summary>
    public static bool IsDisplayName(string value) => value.Length <= MaxDisplayName && value == value.Trim() && !value.Any(char.IsControl);
    /// <summary>A description may span lines; other control characters are refused.</summary>
    public static bool IsDescription(string value) => value.Length <= MaxDescription && !value.Any(c => char.IsControl(c) && c is not '\n' and not '\r' and not '\t');
    public static string? NormalizedDisplayName(string? value) => string.IsNullOrEmpty(value) ? null : value;
    public static string? NormalizedDescription(string? value) => string.IsNullOrWhiteSpace(value) ? null : value;

    private static void Details(string? displayName, string? description)
    {
        if (displayName is not null && !IsDisplayName(displayName)) throw Invalid($"The display name is up to {MaxDisplayName} characters on one line, without leading or trailing spaces.");
        if (description is not null && !IsDescription(description)) throw Invalid($"The description is up to {MaxDescription} characters.");
    }

    /// <summary>ADR-031: an edit changes at least one field and never names an alias, server or database.</summary>
    public static void Update(UpdateDataSourceRequest? request)
    {
        if (request is null || request is { Enabled: null, DisplayName: null, Description: null, SecretReference: null, ImportSecretReference: null })
            throw Invalid("Change at least one property of the data source.");
        Details(request.DisplayName, request.Description);
        if (request.SecretReference is not null && !IsReaderReference(request.SecretReference)) throw Invalid("Choose a reader secret reference assigned to this workspace.");
        if (request.ImportSecretReference is not null && !IsImportReference(request.ImportSecretReference))
            throw Invalid("The Excel import reference must be an import secret reference assigned to this workspace.");
    }

    /// <summary>ADR-031: an access list names each user once, with <c>use</c> or <c>manage</c>.</summary>
    public static IReadOnlyList<(Guid UserId, bool Manage)> Access(UpdateDataSourceAccessRequest? request)
    {
        if (request?.Grants is null || request.Grants.Count > MaxAccessGrants) throw Invalid($"An access list has at most {MaxAccessGrants} people.");
        var seen = new HashSet<Guid>();
        var result = new List<(Guid, bool)>(request.Grants.Count);
        foreach (var grant in request.Grants)
        {
            if (grant is null || !Guid.TryParseExact(grant.UserId, "D", out var userId) || !seen.Add(userId) || grant.Access is not ("use" or "manage"))
                throw Invalid("Each person appears once, with Use or Manage access.");
            result.Add((userId, grant.Access == "manage"));
        }
        return result;
    }

    public static bool IsSqlName(string? value) => value is { Length: >= 1 and <= 128 } && value == value.Trim() && !value.Any(char.IsControl);

    /// <summary>Most objects per type a searched candidate list returns; the approval form asks the user to narrow the search beyond it.</summary>
    public const int MaxCandidateSearchResults = 100;
    public const int MaxCandidateSearchText = 128;

    /// <summary>Validates a candidate search. The type is required; blank text means no text filter.</summary>
    public static ViewCandidateSearch CandidateSearch(ViewCandidateSearchRequest? request)
    {
        if (request is null || !SourceObjectTypes.IsKnown(request.ObjectType)) throw Invalid("Choose views, tables or stored procedures.");
        var trimmed = string.IsNullOrWhiteSpace(request.Search) ? null : request.Search.Trim();
        if (trimmed is not null && (trimmed.Length > MaxCandidateSearchText || trimmed.Any(char.IsControl)))
            throw Invalid($"Search for at most {MaxCandidateSearchText} characters of an object name.");
        return new(request.ObjectType, trimmed);
    }

    [GeneratedRegex(@"\A@[A-Za-z_][A-Za-z0-9_]{0,126}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ParameterNamePattern();
    public const int MaxProcedureParameters = 20;
    public const int MaxParameterValueLength = 4000;

    public static bool IsParameterName(string? name) => name is not null && ParameterNamePattern().IsMatch(name);

    /// <summary>ADR-023: returns the object type of a valid registration (<c>view</c> when omitted).</summary>
    public static string ViewRegistration(RegisterApprovedViewRequest? request)
    {
        if (request is null || !IsSqlName(request.SchemaName) || !IsSqlName(request.ObjectName)) throw Invalid("Choose a view, table or stored procedure from the source.");
        if (ReservedSchemas.Contains(request.SchemaName, StringComparer.OrdinalIgnoreCase)) throw Invalid("System, metadata, Excel snapshot and cache schemas cannot be approved here.");
        ApprovedViewName(request.Name);
        var type = request.ObjectType ?? SourceObjectTypes.View;
        if (!SourceObjectTypes.IsKnown(type)) throw Invalid("The object type must be view, table or procedure.");
        if (type != SourceObjectTypes.Procedure)
        {
            if (request.Parameters is not null) throw Invalid("Only stored procedures take parameters.");
            return type;
        }
        ProcedureArguments(request.Parameters ?? []);
        return type;
    }

    /// <summary>The display name of an approved object: one trimmed line of 1–200 characters (approval and ADR-035 edit).</summary>
    private static void ApprovedViewName(string? name)
    {
        if (name is null || name.Length is 0 or > 200 || name != name.Trim() || name.Any(char.IsControl))
            throw Invalid("A display name of up to 200 characters is required.");
    }

    /// <summary>Fixed procedure values as approval accepts them; the procedure's own parameter list is checked on the server.</summary>
    private static void ProcedureArguments(IReadOnlyList<ProcedureArgument> parameters)
    {
        if (parameters.Count > MaxProcedureParameters) throw Invalid($"A stored procedure can have at most {MaxProcedureParameters} parameters.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var parameter in parameters)
        {
            if (parameter is null || !IsParameterName(parameter.Name) || !names.Add(parameter.Name)) throw Invalid("Each parameter needs a unique name such as @FromDate.");
            if (parameter.Value is null || parameter.Value.Length > MaxParameterValueLength || parameter.Value.Any(char.IsControl))
                throw Invalid($"Parameter values are text of up to {MaxParameterValueLength} characters.");
        }
    }

    /// <summary>
    /// ADR-035 D1: an edit always names the display name; <c>Parameters</c> (omitted = unchanged) follow the approval rules.
    /// Whether the object is a procedure and is unused is decided on the server.
    /// </summary>
    public static void ViewUpdate(UpdateApprovedViewRequest? request)
    {
        if (request is null) throw Invalid("A display name of up to 200 characters is required.");
        ApprovedViewName(request.Name);
        if (request.Parameters is not null) ProcedureArguments(request.Parameters);
    }

    /// <summary>Same parameter names (case-insensitive, as SQL Server) with the same text values, in any order.</summary>
    public static bool SameArguments(IReadOnlyList<ProcedureArgument>? stored, IReadOnlyList<ProcedureArgument> requested)
    {
        stored ??= [];
        if (stored.Count != requested.Count) return false;
        var byName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in stored) byName[item.Name] = item.Value;
        return requested.All(item => byName.TryGetValue(item.Name, out var value) && string.Equals(value, item.Value, StringComparison.Ordinal));
    }

    /// <summary>An approved object id in a path is a GUID; anything else looks like an unknown object.</summary>
    public static Guid PathViewId(string? id) => Guid.TryParseExact(id, "D", out var value) ? value : throw Hidden();
}

/// <summary>ADR-023: object types a dataset can read from. Wire values are lower case; metadata stores Pascal case.</summary>
/// <summary>Filters for the candidate list (approval form): one object type and a part of the schema.object name.</summary>
public sealed record ViewCandidateSearch(string ObjectType, string? Text);

public static class SourceObjectTypes
{
    public const string View = "view";
    public const string Table = "table";
    public const string Procedure = "procedure";
    public static bool IsKnown(string? type) => type is View or Table or Procedure;
    public static string ToMetadata(string type) => type switch { View => "View", Table => "Table", Procedure => "Procedure", _ => throw new ArgumentOutOfRangeException(nameof(type)) };
    public static string? FromMetadata(string? kind) => kind switch { "View" => View, "Table" => Table, "Procedure" => Procedure, _ => null };
}

/// <summary>
/// Server configuration that assigns operator-provisioned secret references to tenants
/// (<c>SourceSecrets:Assignments</c>). A reference belongs to one tenant only, so a
/// Data Engineer can never bind another tenant's credential.
/// </summary>
public sealed class SourceSecretAssignments
{
    private readonly (string TenantId, string Reference)[] assignments;

    public SourceSecretAssignments(IEnumerable<(string TenantId, string Reference)> items)
    {
        var list = items.ToArray();
        foreach (var (tenant, reference) in list)
            if (string.IsNullOrWhiteSpace(tenant) || tenant != tenant.Trim() || tenant.Length > 64
                || !(DataSourceRules.IsReaderReference(reference) || DataSourceRules.IsImportReference(reference)))
                throw new InvalidOperationException("Source secret assignments are invalid.");
        if (list.Select(item => item.Reference).Distinct(StringComparer.Ordinal).Count() != list.Length)
            throw new InvalidOperationException("A source secret reference can be assigned to one tenant only.");
        assignments = list;
    }

    public static SourceSecretAssignments Empty { get; } = new([]);

    public IReadOnlyList<string> For(string tenantId) => assignments
        .Where(item => string.Equals(item.TenantId, tenantId, StringComparison.Ordinal))
        .Select(item => item.Reference).OrderBy(item => item, StringComparer.Ordinal).ToArray();

    public bool IsAssigned(string tenantId, string reference) => assignments.Any(item =>
        string.Equals(item.TenantId, tenantId, StringComparison.Ordinal) && string.Equals(item.Reference, reference, StringComparison.Ordinal));
}
