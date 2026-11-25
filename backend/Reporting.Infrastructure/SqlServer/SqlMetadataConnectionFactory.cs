using Microsoft.Data.SqlClient;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed class SqlMetadataConnectionFactory
{
    private readonly string connectionString;
    public string MetadataDatabaseName { get; }
    public string MetadataServerName { get; }
    public int CommandTimeoutSeconds { get; }

    public SqlMetadataConnectionFactory(string connectionString, bool allowInsecureDevelopment = false, int commandTimeoutSeconds = 10)
    {
        try
        {
            var builder = ConnectionSafety.Parse(connectionString, allowInsecureDevelopment);
            if (commandTimeoutSeconds is < 1 or > 30) throw new InvalidOperationException();
            this.connectionString = builder.ConnectionString;
            MetadataDatabaseName = builder.InitialCatalog;
            MetadataServerName = builder.DataSource;
            CommandTimeoutSeconds = commandTimeoutSeconds;
        }
        catch (Exception e) when (e is ArgumentException or InvalidOperationException)
        {
            throw new InvalidOperationException("Metadata SQL configuration is invalid.");
        }
    }

    public async Task<SqlConnection> OpenAsync(CancellationToken cancellationToken)
    {
        var connection = new SqlConnection(connectionString);
        try { await connection.OpenAsync(cancellationToken); return connection; }
        catch (OperationCanceledException) { await connection.DisposeAsync(); throw; }
        catch (Exception) { await connection.DisposeAsync(); throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable."); }
    }

    public override string ToString() => nameof(SqlMetadataConnectionFactory);
}

internal static class ConnectionSafety
{
    internal static SqlConnectionStringBuilder Parse(string connectionString, bool allowInsecureDevelopment)
    {
        var builder = new SqlConnectionStringBuilder(connectionString);
        if (string.IsNullOrWhiteSpace(builder.DataSource) || string.IsNullOrWhiteSpace(builder.InitialCatalog) || builder.DataSource != builder.DataSource.Trim() || builder.InitialCatalog != builder.InitialCatalog.Trim() || builder.DataSource.Any(char.IsControl) || builder.InitialCatalog.Any(char.IsControl) || builder.ConnectTimeout is < 1 or > 30 ||
            !string.IsNullOrEmpty(builder.AttachDBFilename) || builder.UserInstance || !string.IsNullOrEmpty(builder.FailoverPartner) ||
            new[] { "master", "model", "msdb", "tempdb" }.Contains(builder.InitialCatalog, StringComparer.OrdinalIgnoreCase) ||
            !allowInsecureDevelopment && (builder.Encrypt == SqlConnectionEncryptOption.Optional || builder.TrustServerCertificate))
            throw new InvalidOperationException();
        builder.PersistSecurityInfo = false;
        return builder;
    }
}
