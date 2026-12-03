using System.Data;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.SqlClient;

namespace Reporting.Migrations;

/// <summary>Explicit administrative operation; never called by API startup.</summary>
public static class MetadataMigrator
{
    public const int Version = 18;
    private static readonly string[] VersionOneTables = ["Tenants", "Applications", "ApplicationTenants", "Memberships", "TenantDataSources", "Datasets", "DatasetVersions", "DatasetGrants"];
    private static readonly string[] VersionTwoTables = ["DatasetAuthorPermissions", "ApprovedViews", "DatasetDrafts", "PublishedDatasetValidations", "DatasetAdminAudit"];
    private static readonly string[] VersionFourTables = ["ExcelImportSnapshots"];
    private static readonly string[] VersionFiveTables = ["Artifacts", "ArtifactGrants", "ArtifactVersions", "ArtifactVersionDatasetPins"];
    private static readonly string[] VersionEightTables = ["DataSourceAdminAudit"];
    private static readonly string[] VersionElevenTables = ["Users", "RefreshTokens", "AuthAudit"];
    private static readonly string[] VersionTwelveTables = ["ApiClients"];
    private static readonly string[] VersionFourteenTables = ["DataSourceGrants"];
    private static readonly string[] VersionFifteenTables = ["UserGroups", "UserGroupMembers", "GroupDatasetGrants", "GroupArtifactGrants", "GroupDataSourceGrants"];
    public static Task ApplyAsync(string connectionString, CancellationToken cancellationToken = default) => RunAsync(connectionString, false, Version, cancellationToken);
    public static Task ApplyToVersionAsync(string connectionString, int targetVersion, CancellationToken cancellationToken = default) => RunAsync(connectionString, false, targetVersion, cancellationToken);
    public static Task RollbackEmptyAsync(string connectionString, CancellationToken cancellationToken = default) => RunAsync(connectionString, true, Version, cancellationToken);

    private static byte[] Resource(string name)
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(name) ?? throw new InvalidOperationException("Missing embedded migration.");
        using var memory = new MemoryStream();
        stream.CopyTo(memory);
        return memory.ToArray();
    }

    private static async Task RunAsync(string connectionString, bool rollback, int targetVersion, CancellationToken cancellationToken)
    {
        if (targetVersion is < 1 or > Version) throw new InvalidOperationException("Unknown migration target.");
        var settings = new SqlConnectionStringBuilder(connectionString);
        if (string.IsNullOrWhiteSpace(settings.DataSource) || string.IsNullOrWhiteSpace(settings.InitialCatalog)
            || new[] { "master", "model", "msdb", "tempdb" }.Contains(settings.InitialCatalog, StringComparer.OrdinalIgnoreCase)
            || settings.ConnectTimeout is <= 0 or > 30 || !string.IsNullOrEmpty(settings.AttachDBFilename) || settings.UserInstance)
            throw new InvalidOperationException("An explicit non-system metadata database and bounded timeout are required.");
        await using var connection = new SqlConnection(settings.ConnectionString);
        await connection.OpenAsync(cancellationToken);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
        try
        {
            await ExecuteAsync(connection, transaction, "SET XACT_ABORT ON; DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource=N'DRP:MetadataMigrations',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=15000; IF @r<0 THROW 51000,'Migration lock unavailable.',1;", cancellationToken);
            var schemaExists = Convert.ToInt32(await ScalarAsync(connection, transaction, "SELECT COUNT(*) FROM sys.schemas WHERE name=N'drp';", cancellationToken)) == 1;
            var current = 0;
            if (!schemaExists)
            {
                if (rollback) throw new InvalidOperationException("No owned metadata schema exists.");
                // Never install metadata into an existing application/business DB.
                var foreignObjects = Convert.ToInt32(await ScalarAsync(connection, transaction,
                    "SELECT COUNT(*) FROM sys.objects WHERE is_ms_shipped=0 AND type IN('U','V','P','FN','IF','TF','SN','TR','SO','TT');", cancellationToken));
                if (foreignObjects != 0) throw new InvalidOperationException("Initial metadata migration requires an empty dedicated database.");
            }
            else current = await VerifyAsync(connection, transaction, cancellationToken);
            if (rollback)
            {
                var rollbackTables = current switch
                {
                    1 => VersionOneTables,
                    2 => VersionOneTables.Concat(VersionTwoTables),
                    3 => VersionOneTables.Concat(VersionTwoTables),
                    4 => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables),
                    < 8 => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables).Concat(VersionFiveTables),
                    < 11 => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables).Concat(VersionFiveTables).Concat(VersionEightTables),
                    11 => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables).Concat(VersionFiveTables).Concat(VersionEightTables).Concat(VersionElevenTables),
                    < 14 => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables).Concat(VersionFiveTables).Concat(VersionEightTables).Concat(VersionElevenTables).Concat(VersionTwelveTables),
                    14 => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables).Concat(VersionFiveTables).Concat(VersionEightTables).Concat(VersionElevenTables).Concat(VersionTwelveTables).Concat(VersionFourteenTables),
                    _ => VersionOneTables.Concat(VersionTwoTables).Concat(VersionFourTables).Concat(VersionFiveTables).Concat(VersionEightTables).Concat(VersionElevenTables).Concat(VersionTwelveTables).Concat(VersionFourteenTables).Concat(VersionFifteenTables)
                };
                foreach (var table in rollbackTables)
                {
                    // Identifiers are compile-time constants, never user input.
                    var count = Convert.ToInt64(await ScalarAsync(connection, transaction, $"SELECT COUNT_BIG(*) FROM drp.[{table}] WITH(TABLOCKX,HOLDLOCK);", cancellationToken));
                    if (count != 0) throw new InvalidOperationException("Rollback requires empty metadata tables.");
                }
                for (var version = current; version >= 1; version--)
                {
                    await ExecuteAsync(connection, transaction, Encoding.UTF8.GetString(Resource($"DRP.Metadata.{version:000}.down.sql")), cancellationToken);
                    if (version > 1)
                    {
                        await ExecuteAsync(connection, transaction, $"DELETE FROM drp.SchemaMigrations WHERE Version={version};", cancellationToken);
                        if (await VerifyAsync(connection, transaction, cancellationToken) != version - 1)
                            throw new InvalidOperationException("Rollback did not restore the prior schema.");
                    }
                }
            }
            else
            {
                if (current > targetVersion) throw new InvalidOperationException("Migration target cannot downgrade an installed schema.");
                for (var version = current + 1; version <= targetVersion; version++)
                {
                    var script = Resource($"DRP.Metadata.{version:000}.sql");
                    await ExecuteAsync(connection, transaction, Encoding.UTF8.GetString(script), cancellationToken);
                    var fingerprint = await FingerprintAsync(connection, transaction, version, cancellationToken);
                    using var insert = new SqlCommand("INSERT drp.SchemaMigrations(Version,ScriptChecksum,SchemaChecksum) VALUES(@version,@script,@schema);", connection, transaction) { CommandTimeout = 30 };
                    insert.Parameters.Add("@version", SqlDbType.Int).Value = version;
                    insert.Parameters.Add("@script", SqlDbType.VarBinary, 32).Value = SHA256.HashData(script);
                    insert.Parameters.Add("@schema", SqlDbType.VarBinary, 32).Value = fingerprint;
                    await insert.ExecuteNonQueryAsync(cancellationToken);
                }
            }
            await transaction.CommitAsync(cancellationToken);
        }
        catch
        {
            try { await transaction.RollbackAsync(CancellationToken.None); } catch (InvalidOperationException) { } catch (SqlException) { }
            throw;
        }
    }

    private static async Task<int> VerifyAsync(SqlConnection connection, SqlTransaction transaction, CancellationToken cancellationToken)
    {
        var ledgerExists = Convert.ToInt32(await ScalarAsync(connection, transaction, "SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'drp') AND name=N'SchemaMigrations';", cancellationToken)) == 1;
        if (!ledgerExists) throw new InvalidOperationException("Refusing to adopt an unrecognized metadata schema.");
        var current = 0;
        byte[]? expectedSchema = null;
        using (var command = new SqlCommand("SELECT Version,ScriptChecksum,SchemaChecksum FROM drp.SchemaMigrations WITH(UPDLOCK,HOLDLOCK) ORDER BY Version;", connection, transaction) { CommandTimeout = 30 })
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            while (await reader.ReadAsync(cancellationToken))
            {
                current++;
                if (current > Version || reader.GetInt32(0) != current || reader.GetValue(1) is not byte[] scriptHash || reader.GetValue(2) is not byte[] schemaHash || schemaHash.Length != 32
                    || !CryptographicOperations.FixedTimeEquals(scriptHash, SHA256.HashData(Resource($"DRP.Metadata.{current:000}.sql"))))
                    throw new InvalidOperationException("Unexpected metadata version or script checksum.");
                expectedSchema = schemaHash;
            }
        }
        if (current == 0 || expectedSchema is null) throw new InvalidOperationException("Empty metadata history cannot be adopted.");
        var currentFingerprint = await FingerprintAsync(connection, transaction, current, cancellationToken);
        if (!CryptographicOperations.FixedTimeEquals(expectedSchema, currentFingerprint))
            throw new InvalidOperationException("Metadata schema differs from the installed migration.");
        return current;
    }

    private static async Task<byte[]> FingerprintAsync(SqlConnection connection, SqlTransaction transaction, int version, CancellationToken cancellationToken)
    {
        // Fingerprint stable structural metadata, not row content, creation timestamps,
        // login/user memberships or numeric object IDs (which vary between databases).
        var resource = version switch
        {
            1 => "DRP.Metadata.Fingerprint.001.sql",
            >= 5 => "DRP.Metadata.Fingerprint.002.sql",
            _ => "DRP.Metadata.Fingerprint.sql"
        };
        var sql = Encoding.UTF8.GetString(Resource(resource));
        using var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = 30 };
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        while (await reader.ReadAsync(cancellationToken)) hash.AppendData(Encoding.UTF8.GetBytes(reader.GetString(0) + "\n"));
        return hash.GetHashAndReset();
    }

    private static async Task ExecuteAsync(SqlConnection connection, SqlTransaction transaction, string sql, CancellationToken cancellationToken)
    {
        using var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = 30 };
        await command.ExecuteNonQueryAsync(cancellationToken);
    }
    private static async Task<object?> ScalarAsync(SqlConnection connection, SqlTransaction transaction, string sql, CancellationToken cancellationToken)
    {
        using var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = 30 };
        return await command.ExecuteScalarAsync(cancellationToken);
    }
}
