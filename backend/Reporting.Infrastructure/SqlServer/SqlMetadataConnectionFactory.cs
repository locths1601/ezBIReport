using Microsoft.Data.SqlClient;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed class SqlMetadataConnectionFactory
{
    private readonly string connectionString;
    public string MetadataDatabaseName { get; }
    public string MetadataServerName { get; }
    public int CommandTimeoutSeconds { get; }
    /// <summary>
    /// ADR-030 addendum (2026-11-29): the owner's temporary opt-in to accept a SQL Server certificate that cannot be
    /// verified, for this connection and every source connection opened through this factory. Encryption stays
    /// mandatory; only the certificate check is skipped. Off unless <c>Metadata:AllowUnverifiedSqlCertificate</c> is true.
    /// </summary>
    public bool AllowUnverifiedCertificate { get; }

    public SqlMetadataConnectionFactory(string connectionString, bool allowInsecureDevelopment = false, int commandTimeoutSeconds = 10, bool allowUnverifiedCertificate = false)
    {
        try
        {
            var builder = ConnectionSafety.Parse(connectionString, allowInsecureDevelopment, allowUnverifiedCertificate);
            if (commandTimeoutSeconds is < 1 or > 30) throw new InvalidOperationException();
            this.connectionString = builder.ConnectionString;
            MetadataDatabaseName = builder.InitialCatalog;
            MetadataServerName = builder.DataSource;
            CommandTimeoutSeconds = commandTimeoutSeconds;
            AllowUnverifiedCertificate = allowUnverifiedCertificate;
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
    /// <summary>
    /// The transport every DRP SQL connection must use. Outside Development: encryption is mandatory
    /// (<c>Encrypt=Optional</c> is always refused), and the server certificate must verify unless the operator turned
    /// on <paramref name="allowUnverifiedCertificate"/>, which permits <c>TrustServerCertificate=True</c> and nothing else.
    /// </summary>
    internal static SqlConnectionStringBuilder Parse(string connectionString, bool allowInsecureDevelopment, bool allowUnverifiedCertificate = false)
    {
        var builder = new SqlConnectionStringBuilder(connectionString);
        if (string.IsNullOrWhiteSpace(builder.DataSource) || string.IsNullOrWhiteSpace(builder.InitialCatalog) || builder.DataSource != builder.DataSource.Trim() || builder.InitialCatalog != builder.InitialCatalog.Trim() || builder.DataSource.Any(char.IsControl) || builder.InitialCatalog.Any(char.IsControl) || builder.ConnectTimeout is < 1 or > 30 ||
            !string.IsNullOrEmpty(builder.AttachDBFilename) || builder.UserInstance || !string.IsNullOrEmpty(builder.FailoverPartner) ||
            new[] { "master", "model", "msdb", "tempdb" }.Contains(builder.InitialCatalog, StringComparer.OrdinalIgnoreCase) ||
            !allowInsecureDevelopment && (builder.Encrypt == SqlConnectionEncryptOption.Optional || (builder.TrustServerCertificate && !allowUnverifiedCertificate)))
            throw new InvalidOperationException();
        builder.PersistSecurityInfo = false;
        return builder;
    }
}
