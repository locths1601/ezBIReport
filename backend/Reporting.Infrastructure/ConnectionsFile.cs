using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Core;

namespace Reporting.Infrastructure;

/// <summary>One entry of the server-local connections file (ADR-022).</summary>
public sealed record FileConnection(string Name, string TenantId, string ConnectionString, string? ImportConnectionString);

/// <summary>
/// ADR-022: an immutable, validated snapshot of the server-local connections file. Each entry named
/// <c>NAME</c> provides the secret references <c>env:DRP_SOURCE_NAME</c> (and <c>env:DRP_IMPORT_NAME</c>
/// when it has an import connection) and assigns them to its tenant. Error messages name the entry
/// and field only; they never contain a connection string.
/// </summary>
public sealed partial class ConnectionsFile
{
    public const int MaxBytes = 1024 * 1024;
    public const int MaxConnections = 500;
    private const int MaxConnectionStringLength = 4096;

    [GeneratedRegex("\\A[A-Z0-9_]{1,170}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex NamePattern();

    private readonly Dictionary<string, string> secrets;

    private ConnectionsFile(IReadOnlyList<FileConnection> connections, Dictionary<string, string> secrets)
    {
        Connections = connections;
        this.secrets = secrets;
    }

    public static ConnectionsFile Empty { get; } = new([], new Dictionary<string, string>(StringComparer.Ordinal));

    public IReadOnlyList<FileConnection> Connections { get; }

    /// <summary>Tenant assignments for <c>SourceSecrets:Assignments</c>.</summary>
    public IEnumerable<(string TenantId, string Reference)> Assignments => Connections.SelectMany(connection =>
        connection.ImportConnectionString is null
            ? new[] { (connection.TenantId, "env:DRP_SOURCE_" + connection.Name) }
            : new[] { (connection.TenantId, "env:DRP_SOURCE_" + connection.Name), (connection.TenantId, "env:DRP_IMPORT_" + connection.Name) });

    /// <summary>Returns the connection string for a variable name such as <c>DRP_SOURCE_HR</c>, or null.</summary>
    public string? Secret(string variableName) => secrets.GetValueOrDefault(variableName);

    private sealed class FileModel
    {
        public List<EntryModel?>? Connections { get; set; }
    }

    private sealed class EntryModel
    {
        public string? Name { get; set; }
        public string? TenantId { get; set; }
        public string? ConnectionString { get; set; }
        public string? ImportConnectionString { get; set; }
    }

    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNameCaseInsensitive = true,
        UnmappedMemberHandling = System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow,
        ReadCommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true,
        MaxDepth = 8
    };

    private static InvalidOperationException Invalid(string reason) => new($"Connections file is invalid: {reason}.");

    public static ConnectionsFile Parse(string json)
    {
        if (json is null || json.Length > MaxBytes) throw Invalid("the file is missing or larger than 1 MB");
        FileModel? model;
        // JsonException messages can quote file content, so they are never surfaced.
        try { model = JsonSerializer.Deserialize<FileModel>(json, Options); }
        catch (JsonException) { throw Invalid("it is not valid JSON with only the documented properties"); }
        if (model?.Connections is null) throw Invalid("a top-level \"connections\" array is required");
        if (model.Connections.Count > MaxConnections) throw Invalid($"more than {MaxConnections} connections");

        var connections = new List<FileConnection>();
        var secrets = new Dictionary<string, string>(StringComparer.Ordinal);
        for (var index = 0; index < model.Connections.Count; index++)
        {
            var entry = model.Connections[index] ?? throw Invalid($"connection #{index + 1} is empty");
            var at = $"connection #{index + 1}";
            if (entry.Name is null || !NamePattern().IsMatch(entry.Name)) throw Invalid($"{at}: \"name\" must use A-Z, 0-9 and _ only (for example HR_SAMPLE)");
            at = $"connection \"{entry.Name}\"";
            if (string.IsNullOrWhiteSpace(entry.TenantId) || entry.TenantId != entry.TenantId.Trim() || entry.TenantId.Length > 64 || entry.TenantId.Any(char.IsControl))
                throw Invalid($"{at}: \"tenantId\" is required (at most 64 characters, no surrounding spaces)");
            ConnectionString(entry.ConnectionString, $"{at}: \"connectionString\"", required: true);
            ConnectionString(entry.ImportConnectionString, $"{at}: \"importConnectionString\"", required: false);
            if (!secrets.TryAdd("DRP_SOURCE_" + entry.Name, entry.ConnectionString!)) throw Invalid($"{at}: the name is used twice");
            if (entry.ImportConnectionString is not null) secrets.Add("DRP_IMPORT_" + entry.Name, entry.ImportConnectionString);
            connections.Add(new FileConnection(entry.Name, entry.TenantId, entry.ConnectionString!, entry.ImportConnectionString));
        }
        return new ConnectionsFile(connections, secrets);
    }

    private static void ConnectionString(string? value, string field, bool required)
    {
        if (value is null)
        {
            if (required) throw Invalid($"{field} is required");
            return;
        }
        if (string.IsNullOrWhiteSpace(value) || value.Length > MaxConnectionStringLength) throw Invalid($"{field} is empty or too long");
        try
        {
            var builder = new SqlConnectionStringBuilder(value);
            if (string.IsNullOrWhiteSpace(builder.DataSource) || string.IsNullOrWhiteSpace(builder.InitialCatalog))
                throw Invalid($"{field} must name both Server and Database");
        }
        catch (Exception error) when (error is ArgumentException or FormatException or KeyNotFoundException)
        {
            throw Invalid($"{field} is not a valid SQL Server connection string");
        }
    }
}

/// <summary>
/// Reads the connections file and picks up edits without restarting the API. A file that becomes
/// invalid after startup is ignored (the last valid snapshot stays active) and reported through
/// <see cref="LastError"/>; an invalid or unreadable file at startup stops the API.
/// </summary>
public sealed class ConnectionsFileSource
{
    private sealed record Snapshot(ConnectionsFile File, SourceSecretAssignments Assignments, (DateTime WrittenUtc, long Length) Stamp);

    private readonly object gate = new();
    private readonly string path;
    private readonly (string TenantId, string Reference)[] configured;
    private readonly Action<string>? warn;
    private Snapshot current;

    private ConnectionsFileSource(string path, IEnumerable<(string TenantId, string Reference)> configured, Action<string>? warn)
    {
        this.path = path;
        this.configured = configured.ToArray();
        this.warn = warn;
        current = Read();
    }

    /// <summary>
    /// Loads the file (a missing file means no connections). <paramref name="configured"/> are the
    /// assignments from server configuration (<c>SourceSecrets:Assignments</c>); the same pair may
    /// appear in both places, but a reference can belong to one tenant only.
    /// </summary>
    public static ConnectionsFileSource Load(string path, IEnumerable<(string TenantId, string Reference)>? configured = null, Action<string>? warn = null) =>
        new(Path.GetFullPath(path), configured ?? [], warn);

    public string FilePath => path;
    public string? LastError { get; private set; }

    public ConnectionsFile File => Refresh().File;
    public SourceSecretAssignments Assignments => Refresh().Assignments;

    private Snapshot Refresh()
    {
        var snapshot = current;
        var now = Stamp(snapshot.Stamp);
        if (now == snapshot.Stamp) return snapshot;
        lock (gate)
        {
            if (now == current.Stamp) return current;
            try
            {
                current = Read();
                LastError = null;
            }
            catch (Exception error) when (error is InvalidOperationException or IOException or UnauthorizedAccessException)
            {
                current = current with { Stamp = now };
                LastError = error is InvalidOperationException ? error.Message : "Connections file could not be read.";
                warn?.Invoke(LastError + " The previous connections stay active.");
            }
            return current;
        }
    }

    private (DateTime, long) Stamp((DateTime, long) fallback)
    {
        try
        {
            var info = new FileInfo(path);
            return info.Exists ? (info.LastWriteTimeUtc, info.Length) : default;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException) { return fallback; }
    }

    private Snapshot Read()
    {
        var info = new FileInfo(path);
        var file = ConnectionsFile.Empty;
        if (info.Exists)
        {
            if (info.Length > ConnectionsFile.MaxBytes) throw new InvalidOperationException("Connections file is invalid: the file is larger than 1 MB.");
            // The file may be mid-save; a partial write fails validation and the next change retries.
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream);
            file = ConnectionsFile.Parse(reader.ReadToEnd());
        }
        var assignments = new SourceSecretAssignments(configured.Concat(file.Assignments).Distinct());
        return new Snapshot(file, assignments, info.Exists ? (info.LastWriteTimeUtc, info.Length) : default);
    }
}
