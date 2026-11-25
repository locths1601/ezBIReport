using System.Data.Common;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// Resolves <c>env:DRP_SOURCE_*</c> / <c>env:DRP_IMPORT_*</c> references from the process environment,
/// then from the server-local connections file (ADR-022). An environment variable wins over a file entry.
/// </summary>
public sealed partial class EnvironmentConnectionSecretProvider(ConnectionsFileSource? file = null) : IConnectionSecretProvider
{
    [GeneratedRegex("\\Aenv:(DRP_(?:SOURCE|IMPORT)_[A-Z0-9_]+)\\z", RegexOptions.CultureInvariant)]
    private static partial Regex ReferencePattern();
    public ValueTask<string> ResolveAsync(string secretReference, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (secretReference is null || secretReference.Length > 200) throw Failure();
        var match = ReferencePattern().Match(secretReference);
        if (!match.Success) throw Failure();
        try
        {
            var value = Environment.GetEnvironmentVariable(match.Groups[1].Value);
            if (string.IsNullOrWhiteSpace(value)) value = file?.File.Secret(match.Groups[1].Value);
            if (string.IsNullOrWhiteSpace(value)) throw Failure();
            return ValueTask.FromResult(value);
        }
        catch (System.Security.SecurityException) { throw Failure(); }
    }
    private static PlatformException Failure() => new(503, "source_unavailable", "Dataset source is unavailable.");
    public override string ToString() => nameof(EnvironmentConnectionSecretProvider);
}

public sealed class SqlTenantConnectionFactory(SqlMetadataConnectionFactory metadataFactory, IDatasetSourceRepository repository, IConnectionSecretProvider secrets, bool allowInsecureDevelopment = false) : ITenantConnectionFactory
{
    private static PlatformException Failure() => new(503, "source_unavailable", "Dataset source is unavailable.");
    // Validation seam exercises routing constraints without opening a connection.
    // Returns no connection string or credential material.
    public void ValidateSourceConnection(string connectionString, DatasetSource source) =>
        new SqlSourceConnectionOpener(metadataFactory, secrets, allowInsecureDevelopment).ValidateSourceConnection(connectionString, source);

    public async Task<DbConnection> OpenAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var source = await repository.GetSourceAsync(context, datasetId, version, cancellationToken);
        if (source is null || !string.Equals(source.TenantId, context.TenantId, StringComparison.Ordinal) || !string.Equals(source.DatasetId, datasetId, StringComparison.Ordinal) || version.HasValue && source.DatasetVersion != version.Value) throw Failure();
        return await new SqlSourceConnectionOpener(metadataFactory, secrets, allowInsecureDevelopment).OpenAsync(source, cancellationToken);
    }

    public override string ToString() => nameof(SqlTenantConnectionFactory);
}
