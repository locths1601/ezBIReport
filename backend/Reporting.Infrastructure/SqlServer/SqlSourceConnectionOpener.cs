using Microsoft.Data.SqlClient;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>Opens a server-owned source descriptor; no client-supplied connection target.</summary>
public sealed class SqlSourceConnectionOpener(SqlMetadataConnectionFactory metadataFactory, IConnectionSecretProvider secrets, bool allowInsecureDevelopment = false)
{
    private static PlatformException Failure() => new(503, "source_unavailable", "Dataset source is unavailable.");

    private SqlConnectionStringBuilder Validate(string connectionString, DatasetSource source)
    {
        try
        {
            if (source is null) throw new InvalidOperationException();
            var settings = ConnectionSafety.Parse(connectionString, allowInsecureDevelopment, metadataFactory.AllowUnverifiedCertificate);
            if (!string.Equals(settings.DataSource, source.ServerName, StringComparison.Ordinal)
                || !string.Equals(settings.InitialCatalog, source.DatabaseName, StringComparison.Ordinal)
                || string.Equals(settings.InitialCatalog, metadataFactory.MetadataDatabaseName, StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException();
            settings.ApplicationIntent = ApplicationIntent.ReadOnly;
            return settings;
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException) { throw Failure(); }
    }

    public void ValidateSourceConnection(string connectionString, DatasetSource source) => _ = Validate(connectionString, source);

    public async Task<SqlConnection> OpenAsync(DatasetSource source, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (source is null) throw Failure();
        var secret = await secrets.ResolveAsync(source.SecretReference, cancellationToken);
        var settings = Validate(secret, source);
        var connection = new SqlConnection(settings.ConnectionString);
        try
        {
            await connection.OpenAsync(cancellationToken);
            await using var verify = new SqlCommand("SELECT DB_NAME();", connection) { CommandTimeout = metadataFactory.CommandTimeoutSeconds };
            var actualDatabase = await verify.ExecuteScalarAsync(cancellationToken) as string;
            if (!string.Equals(actualDatabase, source.DatabaseName, StringComparison.Ordinal)) throw Failure();
            return connection;
        }
        catch (OperationCanceledException) { await connection.DisposeAsync(); throw; }
        catch (Exception) { await connection.DisposeAsync(); throw Failure(); }
    }

    public override string ToString() => nameof(SqlSourceConnectionOpener);
}
