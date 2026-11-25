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

    public static readonly string[] ReservedSchemas = ["sys", "INFORMATION_SCHEMA", "reporting_import", "drp", "guest"];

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
    }

    public static bool IsSqlName(string? value) => value is { Length: >= 1 and <= 128 } && value == value.Trim() && !value.Any(char.IsControl);

    [GeneratedRegex(@"\A@[A-Za-z_][A-Za-z0-9_]{0,126}\z", RegexOptions.CultureInvariant)]
    private static partial Regex ParameterNamePattern();
    public const int MaxProcedureParameters = 20;
    public const int MaxParameterValueLength = 4000;

    public static bool IsParameterName(string? name) => name is not null && ParameterNamePattern().IsMatch(name);

    /// <summary>ADR-023: returns the object type of a valid registration (<c>view</c> when omitted).</summary>
    public static string ViewRegistration(RegisterApprovedViewRequest? request)
    {
        if (request is null || !IsSqlName(request.SchemaName) || !IsSqlName(request.ObjectName)) throw Invalid("Choose a view, table or stored procedure from the source.");
        if (ReservedSchemas.Contains(request.SchemaName, StringComparer.OrdinalIgnoreCase)) throw Invalid("System, metadata and Excel snapshot schemas cannot be approved here.");
        if (request.Name is null || request.Name.Length is 0 or > 200 || request.Name != request.Name.Trim() || request.Name.Any(char.IsControl))
            throw Invalid("A display name of up to 200 characters is required.");
        var type = request.ObjectType ?? SourceObjectTypes.View;
        if (!SourceObjectTypes.IsKnown(type)) throw Invalid("The object type must be view, table or procedure.");
        if (type != SourceObjectTypes.Procedure)
        {
            if (request.Parameters is not null) throw Invalid("Only stored procedures take parameters.");
            return type;
        }
        var parameters = request.Parameters ?? [];
        if (parameters.Count > MaxProcedureParameters) throw Invalid($"A stored procedure can have at most {MaxProcedureParameters} parameters.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var parameter in parameters)
        {
            if (parameter is null || !IsParameterName(parameter.Name) || !names.Add(parameter.Name)) throw Invalid("Each parameter needs a unique name such as @FromDate.");
            if (parameter.Value is null || parameter.Value.Length > MaxParameterValueLength || parameter.Value.Any(char.IsControl))
                throw Invalid($"Parameter values are text of up to {MaxParameterValueLength} characters.");
        }
        return type;
    }
}

/// <summary>ADR-023: object types a dataset can read from. Wire values are lower case; metadata stores Pascal case.</summary>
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
