using System.Collections.Concurrent;
using System.Data;
using System.Data.Common;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-037: design-time cache of stored-procedure results. Each result is one table
/// <c>reporting_cache.t_&lt;CacheId N&gt;</c> in the tenant source database, written with the source's Excel import
/// writer credential while the read-only capture is still open (the procedure itself always runs on the reader and is
/// rolled back). <c>drp.ProcedureResultCache</c> in metadata says which results exist and until when.
/// The cache is never required: every failure here means "no cache", and the query runs live as before.
/// </summary>
public sealed partial class SqlProcedureResultCache(
    SqlMetadataConnectionFactory metadata,
    IConnectionSecretProvider secrets,
    bool allowInsecureDevelopment = false,
    TimeProvider? clock = null)
{
    public const string SchemaName = "reporting_cache";
    /// <summary>D4: a result is used for 10 minutes after the procedure ran, never longer.</summary>
    public static readonly TimeSpan Lifetime = TimeSpan.FromMinutes(10);
    /// <summary>D4: ready results kept per data source; building one more retires the oldest.</summary>
    public const int MaxResultsPerSource = 20;
    /// <summary>A build still unfinished after this is treated as dead and removed.</summary>
    public static readonly TimeSpan StaleBuild = TimeSpan.FromMinutes(5);
    /// <summary>D4: start-up sweep age for cache tables that no registry row knows.</summary>
    public static readonly TimeSpan OrphanAge = TimeSpan.FromHours(1);
    /// <summary>A source whose cache cannot be used (no writer, no schema, no permission) is not retried for this long.</summary>
    public static readonly TimeSpan UnavailableFor = TimeSpan.FromMinutes(5);
    private const int NotProvisionedError = 51040;
    private const int WriterCommandSeconds = 30;
    private const int CopySeconds = 60;

    private readonly TimeProvider time = clock ?? TimeProvider.System;
    private SqlMetadataConnectionFactory Metadata => metadata;
    private readonly ConcurrentDictionary<(string Tenant, string Alias), DateTimeOffset> unavailable = new();

    [GeneratedRegex("\\At_[0-9a-f]{32}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex CacheTablePattern();

    public static string TableName(Guid cacheId) => "t_" + cacheId.ToString("N", CultureInfo.InvariantCulture);
    public static bool IsCacheTableName(string? name) => name is not null && CacheTablePattern().IsMatch(name);
    /// <summary>The registry key of a result: SHA-256 of the procedure batching key (tenant, app, dataset, version, schema evidence, effective values).</summary>
    public static byte[] KeyHash(string batchKey) => SHA256.HashData(Encoding.UTF8.GetBytes(batchKey));

    public sealed record Entry(Guid CacheId, DateTimeOffset BuiltUtc)
    {
        public string TableName => SqlProcedureResultCache.TableName(CacheId);
    }

    /// <summary>Whether this process recently found the source's cache unusable.</summary>
    public bool IsUnavailable(string tenantId, string alias) =>
        unavailable.TryGetValue((tenantId, alias), out var until) && until > time.GetUtcNow();

    public void MarkUnavailable(string tenantId, string alias) => unavailable[(tenantId, alias)] = time.GetUtcNow() + UnavailableFor;

    /// <summary>
    /// The ready, unexpired result for this key. Tenant and app come from the validated token (<paramref name="context"/>),
    /// never from the request.
    /// </summary>
    public async Task<Entry?> FindAsync(RequestContext context, DatasetSource source, byte[] keyHash, CancellationToken cancellationToken)
    {
        if (!Matches(context, source) || keyHash is not { Length: 32 } || IsUnavailable(context.TenantId, source.SourceAlias)) return null;
        try
        {
            await using var connection = await metadata.OpenAsync(cancellationToken);
            await using var command = new SqlCommand("""
                SELECT TOP (1) CacheId,BuiltUtc FROM drp.ProcedureResultCache
                WHERE TenantId=@TenantId AND AppId=@AppId AND SourceAlias=@Alias AND DatasetId=@DatasetId AND DatasetVersion=@Version
                  AND KeyHash=@KeyHash AND Status=N'ready' AND ExpiresUtc>@Now
                ORDER BY BuiltUtc DESC;
                """, connection) { CommandTimeout = metadata.CommandTimeoutSeconds };
            AddKey(command, context, source, keyHash);
            command.Parameters.Add("@Now", SqlDbType.DateTime2).Value = time.GetUtcNow().UtcDateTime;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken)) return null;
            return new(reader.GetGuid(0), new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(1), DateTimeKind.Utc)));
        }
        catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            return null;
        }
    }

    /// <summary>
    /// Registers a new result as <c>building</c> and creates its empty table with the writer credential. Returns null
    /// when the source has no usable cache, or another build of the same key is in progress; the caller then runs live.
    /// </summary>
    public async Task<Build?> BeginAsync(RequestContext context, DatasetSource source, DatasetSourceInspection inspection, byte[] keyHash, CancellationToken cancellationToken)
    {
        if (!Matches(context, source) || keyHash is not { Length: 32 } || inspection.Columns.Count == 0 || IsUnavailable(context.TenantId, source.SourceAlias)) return null;
        string writer;
        try
        {
            var target = await ReadTargetAsync(context.TenantId, source.SourceAlias, cancellationToken);
            if (target is null || !string.Equals(target.ServerName, source.ServerName, StringComparison.Ordinal) || !string.Equals(target.DatabaseName, source.DatabaseName, StringComparison.Ordinal))
            {
                MarkUnavailable(context.TenantId, source.SourceAlias);
                return null;
            }
            writer = await WriterConnectionStringAsync(target, cancellationToken) ?? "";
            if (writer.Length == 0)
            {
                MarkUnavailable(context.TenantId, source.SourceAlias);
                return null;
            }
        }
        catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            return null;
        }

        var cacheId = Guid.NewGuid();
        if (!await RegisterAsync(context, source, keyHash, cacheId, cancellationToken)) return null;
        var build = new Build(this, cacheId, writer, inspection.Columns.Select(column => column.Name).ToArray());
        try
        {
            await build.CreateTableAsync(inspection, cancellationToken);
            return build;
        }
        catch (Exception error)
        {
            if (error is SqlException { Number: NotProvisionedError or 229 or 262 or 2760 or 15247 or 916 or 4060 or 18456 })
                MarkUnavailable(context.TenantId, source.SourceAlias);
            await build.AbandonAsync();
            if (error is OperationCanceledException && cancellationToken.IsCancellationRequested) throw;
            return null;
        }
    }

    /// <summary>Retires an older result of the same key and the oldest beyond the per-source limit, then inserts the new row.</summary>
    private async Task<bool> RegisterAsync(RequestContext context, DatasetSource source, byte[] keyHash, Guid cacheId, CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await metadata.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            await using var command = new SqlCommand("""
                UPDATE drp.ProcedureResultCache SET Status=N'dropping'
                WHERE TenantId=@TenantId AND SourceAlias=@Alias AND KeyHash=@KeyHash
                  AND (Status=N'ready' OR (Status=N'building' AND CreatedUtc<@StaleBefore));
                UPDATE c SET Status=N'dropping'
                FROM drp.ProcedureResultCache c
                JOIN (SELECT CacheId, ROW_NUMBER() OVER (ORDER BY BuiltUtc DESC, CacheId) AS Position
                      FROM drp.ProcedureResultCache WHERE TenantId=@TenantId AND SourceAlias=@Alias AND Status=N'ready') kept ON kept.CacheId=c.CacheId
                WHERE kept.Position>=@Keep;
                INSERT drp.ProcedureResultCache(CacheId,TenantId,AppId,SourceAlias,DatasetId,DatasetVersion,KeyHash,Status,CreatedUtc,ExpiresUtc)
                VALUES(@CacheId,@TenantId,@AppId,@Alias,@DatasetId,@Version,@KeyHash,N'building',@Now,@BuildExpires);
                """, connection, transaction) { CommandTimeout = metadata.CommandTimeoutSeconds };
            AddKey(command, context, source, keyHash);
            var now = time.GetUtcNow().UtcDateTime;
            command.Parameters.Add("@CacheId", SqlDbType.UniqueIdentifier).Value = cacheId;
            command.Parameters.Add("@Now", SqlDbType.DateTime2).Value = now;
            command.Parameters.Add("@StaleBefore", SqlDbType.DateTime2).Value = now - StaleBuild;
            command.Parameters.Add("@BuildExpires", SqlDbType.DateTime2).Value = now + StaleBuild;
            command.Parameters.Add("@Keep", SqlDbType.Int).Value = MaxResultsPerSource;
            await command.ExecuteNonQueryAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return true;
        }
        // 2601/2627: another build of this key is in progress (another request or API instance).
        catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            return false;
        }
    }

    private static void AddKey(SqlCommand command, RequestContext context, DatasetSource source, byte[] keyHash)
    {
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = context.TenantId;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = context.AppId;
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.SourceAlias;
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = source.DatasetId;
        command.Parameters.Add("@Version", SqlDbType.Int).Value = source.DatasetVersion;
        command.Parameters.Add("@KeyHash", SqlDbType.Binary, 32).Value = keyHash;
    }

    private static bool Matches(RequestContext context, DatasetSource source) =>
        source is not null && source.ObjectType == SourceObjectTypes.Procedure
        && string.Equals(source.TenantId, context.TenantId, StringComparison.Ordinal)
        && string.Equals(source.AppId, context.AppId, StringComparison.Ordinal)
        && !string.IsNullOrEmpty(source.SourceAlias);

    private sealed record Target(string TenantId, string Alias, string ServerName, string DatabaseName, string SecretReference, string? ImportSecretReference);

    private async Task<Target?> ReadTargetAsync(string tenantId, string alias, CancellationToken cancellationToken)
    {
        await using var connection = await metadata.OpenAsync(cancellationToken);
        await using var command = new SqlCommand("""
            SELECT TenantId,Alias,ServerName,DatabaseName,SecretReference,ImportSecretReference FROM drp.TenantDataSources
            WHERE TenantId=@TenantId AND Alias=@Alias AND IsEnabled=1;
            """, connection) { CommandTimeout = metadata.CommandTimeoutSeconds };
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = tenantId;
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        return await reader.ReadAsync(cancellationToken) ? ReadTarget(reader) : null;
    }

    private static Target ReadTarget(DbDataReader reader) =>
        new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetString(4), reader.IsDBNull(5) ? null : reader.GetString(5));

    /// <summary>
    /// ADR-016 rules for the writer: a separate credential from the reader, to the same server and database, never the
    /// metadata database, read-write intent. Null when the source has no usable writer.
    /// </summary>
    private async Task<string?> WriterConnectionStringAsync(Target target, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(target.ImportSecretReference) || string.Equals(target.ImportSecretReference, target.SecretReference, StringComparison.Ordinal)) return null;
        try
        {
            var secret = await secrets.ResolveAsync(target.ImportSecretReference, cancellationToken);
            var builder = ConnectionSafety.Parse(secret, allowInsecureDevelopment, metadata.AllowUnverifiedCertificate);
            if (!string.Equals(builder.DataSource, target.ServerName, StringComparison.Ordinal)
                || !string.Equals(builder.InitialCatalog, target.DatabaseName, StringComparison.Ordinal)
                || string.Equals(builder.InitialCatalog, metadata.MetadataDatabaseName, StringComparison.OrdinalIgnoreCase))
                return null;
            builder.ApplicationIntent = ApplicationIntent.ReadWrite;
            builder.PersistSecurityInfo = false;
            return builder.ConnectionString;
        }
        catch (Exception error) when (error is PlatformException or ArgumentException or InvalidOperationException or FormatException or KeyNotFoundException)
        {
            return null;
        }
    }

    private static async Task<SqlConnection> OpenWriterAsync(string connectionString, CancellationToken cancellationToken)
    {
        var connection = new SqlConnection(connectionString);
        try
        {
            await connection.OpenAsync(cancellationToken);
            if (!string.Equals(connection.Database, new SqlConnectionStringBuilder(connectionString).InitialCatalog, StringComparison.Ordinal))
                throw new InvalidOperationException("The writer connected to another database.");
            return connection;
        }
        catch
        {
            await connection.DisposeAsync();
            throw;
        }
    }

    private static string Quote(string identifier) => SqlProcedureSource.QuoteName(identifier);
    private static string QualifiedTable(Guid cacheId) => $"{Quote(SchemaName)}.{Quote(TableName(cacheId))}";

    /// <summary>One result being built: its registry row is <c>building</c> and its empty table exists.</summary>
    public sealed class Build : IAsyncDisposable
    {
        private readonly SqlProcedureResultCache owner;
        private readonly string writer;
        private readonly IReadOnlyList<string> columns;
        private SqlConnection? connection;
        private bool finished;

        internal Build(SqlProcedureResultCache owner, Guid cacheId, string writer, IReadOnlyList<string> columns)
        {
            this.owner = owner;
            this.writer = writer;
            this.columns = columns;
            CacheId = cacheId;
        }

        public Guid CacheId { get; }
        /// <summary>Set when the result is ready: when the procedure ran.</summary>
        public DateTimeOffset? DataAsOf { get; private set; }

        internal async Task CreateTableAsync(DatasetSourceInspection inspection, CancellationToken cancellationToken)
        {
            connection = await OpenWriterAsync(writer, cancellationToken);
            // A heap with the dataset's own column types: SqlBulkCopy with TABLOCK fills it fastest, and the compiled
            // queries read it the way they read #drp_source. Names are the generated id, quoted; never client text.
            var definition = string.Join(", ", inspection.Columns.Select(column => $"{Quote(column.Name)} {SqlProcedureSource.ColumnType(column)} NULL"));
            await using var command = new SqlCommand($"""
                IF SCHEMA_ID(N'{SchemaName}') IS NULL THROW {NotProvisionedError.ToString(CultureInfo.InvariantCulture)}, N'The procedure result cache is not set up in this database.', 1;
                CREATE TABLE {QualifiedTable(CacheId)} ({definition});
                """, connection) { CommandTimeout = WriterCommandSeconds };
            await command.ExecuteNonQueryAsync(cancellationToken);
        }

        /// <summary>Streams the captured rows (one result set, columns in capture order) into the table.</summary>
        public async Task<long> CopyAsync(DbDataReader rows, CancellationToken cancellationToken)
        {
            if (connection is null || finished) throw new InvalidOperationException("The build is not open.");
            if (rows.FieldCount != columns.Count) throw new InvalidOperationException("The captured rows do not match the cache table.");
            using var bulk = new SqlBulkCopy(connection, SqlBulkCopyOptions.TableLock | SqlBulkCopyOptions.KeepNulls, null)
            {
                DestinationTableName = QualifiedTable(CacheId),
                BatchSize = 5000,
                BulkCopyTimeout = CopySeconds,
                EnableStreaming = true
            };
            for (var index = 0; index < columns.Count; index++) bulk.ColumnMappings.Add(index, columns[index]);
            await bulk.WriteToServerAsync(rows, cancellationToken);
            var copied = (long)bulk.RowsCopied;
            if (copied > SqlProcedureSource.MaxRows) throw new InvalidOperationException("The capture exceeded the row limit.");
            return copied;
        }

        /// <summary>Marks the result ready. Returns false (and removes the table) if the row was retired meanwhile.</summary>
        public async Task<bool> CompleteAsync(DateTimeOffset ranAt, long rowCount, CancellationToken cancellationToken)
        {
            if (connection is null || finished) return false;
            // The registry keeps milliseconds (datetime2(3)); the answer now and every later answer show the same time.
            var utc = ranAt.UtcDateTime;
            ranAt = new DateTimeOffset(utc.Ticks - utc.Ticks % TimeSpan.TicksPerMillisecond, TimeSpan.Zero);
            try
            {
                await using var metadataConnection = await owner.Metadata.OpenAsync(cancellationToken);
                await using var command = new SqlCommand("""
                    UPDATE drp.ProcedureResultCache SET Status=N'ready',[RowCount]=@Rows,BuiltUtc=@Built,ExpiresUtc=@Expires
                    WHERE CacheId=@CacheId AND Status=N'building';
                    """, metadataConnection) { CommandTimeout = owner.Metadata.CommandTimeoutSeconds };
                command.Parameters.Add("@CacheId", SqlDbType.UniqueIdentifier).Value = CacheId;
                command.Parameters.Add("@Rows", SqlDbType.Int).Value = checked((int)rowCount);
                command.Parameters.Add("@Built", SqlDbType.DateTime2).Value = ranAt.UtcDateTime;
                command.Parameters.Add("@Expires", SqlDbType.DateTime2).Value = (ranAt + Lifetime).UtcDateTime;
                if (await command.ExecuteNonQueryAsync(cancellationToken) != 1)
                {
                    await AbandonAsync();
                    return false;
                }
                finished = true;
                DataAsOf = ranAt;
                await CloseAsync();
                return true;
            }
            catch (Exception)
            {
                await AbandonAsync();
                return false;
            }
        }

        /// <summary>Compensation (ADR-016): drop the table and its registry row. Never throws.</summary>
        public async Task AbandonAsync()
        {
            if (finished) return;
            finished = true;
            var dropped = false;
            try
            {
                connection ??= await OpenWriterAsync(writer, CancellationToken.None);
                await using var command = new SqlCommand($"DROP TABLE IF EXISTS {QualifiedTable(CacheId)};", connection) { CommandTimeout = WriterCommandSeconds };
                await command.ExecuteNonQueryAsync(CancellationToken.None);
                dropped = true;
            }
            catch (Exception) { /* the cleanup job drops it from the dropping row */ }
            try
            {
                await using var metadataConnection = await owner.Metadata.OpenAsync(CancellationToken.None);
                await using var command = new SqlCommand(dropped
                    ? "DELETE drp.ProcedureResultCache WHERE CacheId=@CacheId;"
                    : "UPDATE drp.ProcedureResultCache SET Status=N'dropping' WHERE CacheId=@CacheId;", metadataConnection) { CommandTimeout = owner.Metadata.CommandTimeoutSeconds };
                command.Parameters.Add("@CacheId", SqlDbType.UniqueIdentifier).Value = CacheId;
                await command.ExecuteNonQueryAsync(CancellationToken.None);
            }
            catch (Exception) { /* a building row past StaleBuild is retired by the cleanup job */ }
            await CloseAsync();
        }

        private async Task CloseAsync()
        {
            if (connection is null) return;
            await connection.DisposeAsync();
            connection = null;
        }

        public async ValueTask DisposeAsync()
        {
            if (!finished) await AbandonAsync();
            else await CloseAsync();
        }
    }

    /// <summary>
    /// D4 cleanup, every minute: retires expired results and dead builds, drops their tables with each source's
    /// writer, and deletes their rows. Returns the number of tables dropped.
    /// </summary>
    public async Task<int> SweepExpiredAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var retired = new List<(Guid CacheId, DateTime CreatedUtc, Target? Target)>();
        await using (var connection = await metadata.OpenAsync(cancellationToken))
        {
            await using var command = new SqlCommand("""
                UPDATE drp.ProcedureResultCache SET Status=N'dropping'
                WHERE (Status=N'ready' AND ExpiresUtc<=@Now) OR (Status=N'building' AND CreatedUtc<@StaleBefore);
                SELECT TOP (500) c.CacheId,c.CreatedUtc,s.TenantId,s.Alias,s.ServerName,s.DatabaseName,s.SecretReference,s.ImportSecretReference
                FROM drp.ProcedureResultCache c
                LEFT JOIN drp.TenantDataSources s ON s.TenantId=c.TenantId AND s.Alias=c.SourceAlias
                WHERE c.Status=N'dropping' ORDER BY c.CreatedUtc;
                """, connection) { CommandTimeout = metadata.CommandTimeoutSeconds };
            command.Parameters.Add("@Now", SqlDbType.DateTime2).Value = now;
            command.Parameters.Add("@StaleBefore", SqlDbType.DateTime2).Value = now - StaleBuild;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                Target? target = reader.IsDBNull(2) ? null : new(reader.GetString(2), reader.GetString(3), reader.GetString(4), reader.GetString(5), reader.GetString(6), reader.IsDBNull(7) ? null : reader.GetString(7));
                retired.Add((reader.GetGuid(0), reader.GetDateTime(1), target));
            }
        }

        var dropped = 0;
        var removable = new List<Guid>();
        foreach (var group in retired.GroupBy(item => item.Target is null ? "" : item.Target.TenantId + "\n" + item.Target.Alias, StringComparer.Ordinal))
        {
            var target = group.First().Target;
            var writer = target is null ? null : await WriterConnectionStringAsync(target, cancellationToken);
            if (writer is not null)
            {
                try
                {
                    await using var connection = await OpenWriterAsync(writer, cancellationToken);
                    foreach (var item in group)
                    {
                        await using var command = new SqlCommand($"DROP TABLE IF EXISTS {QualifiedTable(item.CacheId)};", connection) { CommandTimeout = WriterCommandSeconds };
                        await command.ExecuteNonQueryAsync(cancellationToken);
                        dropped++;
                        removable.Add(item.CacheId);
                    }
                    continue;
                }
                catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested) { /* retried next minute */ }
            }
            // No source, no writer, or the writer keeps failing: forget the row after a day. A table left behind is
            // removed by the orphan sweep once a writer works again, or by the DBA's reporting_cache.down.sql.
            removable.AddRange(group.Where(item => item.CreatedUtc < now - TimeSpan.FromDays(1)).Select(item => item.CacheId));
        }
        await DeleteRowsAsync(removable.Distinct().ToArray(), cancellationToken);
        return dropped;
    }

    private async Task DeleteRowsAsync(IReadOnlyList<Guid> cacheIds, CancellationToken cancellationToken)
    {
        if (cacheIds.Count == 0) return;
        await using var connection = await metadata.OpenAsync(cancellationToken);
        foreach (var chunk in cacheIds.Chunk(100))
        {
            await using var command = new SqlCommand(
                "DELETE drp.ProcedureResultCache WHERE Status=N'dropping' AND CacheId IN (" + string.Join(",", chunk.Select((_, index) => "@Id" + index.ToString(CultureInfo.InvariantCulture))) + ");",
                connection) { CommandTimeout = metadata.CommandTimeoutSeconds };
            for (var index = 0; index < chunk.Length; index++)
                command.Parameters.Add("@Id" + index.ToString(CultureInfo.InvariantCulture), SqlDbType.UniqueIdentifier).Value = chunk[index];
            await command.ExecuteNonQueryAsync(cancellationToken);
        }
    }

    /// <summary>
    /// D4 start-up sweep: in every enabled source with a writer and the schema, drops <c>reporting_cache.t_</c> + 32 hex
    /// tables older than an hour that no live registry row knows (left by a crash). Nothing else is ever dropped.
    /// </summary>
    public async Task<int> SweepOrphansAsync(CancellationToken cancellationToken)
    {
        var targets = new List<Target>();
        await using (var connection = await metadata.OpenAsync(cancellationToken))
        {
            await using var command = new SqlCommand("""
                SELECT TenantId,Alias,ServerName,DatabaseName,SecretReference,ImportSecretReference FROM drp.TenantDataSources
                WHERE IsEnabled=1 AND ImportSecretReference IS NOT NULL;
                """, connection) { CommandTimeout = metadata.CommandTimeoutSeconds };
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken)) targets.Add(ReadTarget(reader));
        }
        var dropped = 0;
        // Sources sharing one database are swept once.
        foreach (var target in targets.GroupBy(item => item.ServerName + "\n" + item.DatabaseName, StringComparer.OrdinalIgnoreCase).Select(group => group.First()))
        {
            var writer = await WriterConnectionStringAsync(target, cancellationToken);
            if (writer is null) continue;
            try
            {
                await using var connection = await OpenWriterAsync(writer, cancellationToken);
                var candidates = new List<Guid>();
                await using (var command = new SqlCommand("""
                    SELECT t.name FROM sys.tables t
                    WHERE t.schema_id=SCHEMA_ID(N'reporting_cache') AND t.create_date<DATEADD(SECOND,-@AgeSeconds,GETDATE());
                    """, connection) { CommandTimeout = WriterCommandSeconds })
                {
                    command.Parameters.Add("@AgeSeconds", SqlDbType.Int).Value = (int)OrphanAge.TotalSeconds;
                    await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                    while (await reader.ReadAsync(cancellationToken))
                    {
                        var name = reader.GetString(0);
                        if (IsCacheTableName(name)) candidates.Add(Guid.ParseExact(name[2..], "N"));
                    }
                }
                if (candidates.Count == 0) continue;
                var live = await LiveIdsAsync(candidates, cancellationToken);
                foreach (var cacheId in candidates.Where(id => !live.Contains(id)))
                {
                    await using var command = new SqlCommand($"DROP TABLE IF EXISTS {QualifiedTable(cacheId)};", connection) { CommandTimeout = WriterCommandSeconds };
                    await command.ExecuteNonQueryAsync(cancellationToken);
                    dropped++;
                }
            }
            catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested) { /* next sweep */ }
        }
        return dropped;
    }

    private async Task<HashSet<Guid>> LiveIdsAsync(IReadOnlyList<Guid> cacheIds, CancellationToken cancellationToken)
    {
        var live = new HashSet<Guid>();
        await using var connection = await metadata.OpenAsync(cancellationToken);
        foreach (var chunk in cacheIds.Chunk(100))
        {
            await using var command = new SqlCommand(
                "SELECT CacheId FROM drp.ProcedureResultCache WHERE Status IN (N'building',N'ready') AND CacheId IN (" + string.Join(",", chunk.Select((_, index) => "@Id" + index.ToString(CultureInfo.InvariantCulture))) + ");",
                connection) { CommandTimeout = metadata.CommandTimeoutSeconds };
            for (var index = 0; index < chunk.Length; index++)
                command.Parameters.Add("@Id" + index.ToString(CultureInfo.InvariantCulture), SqlDbType.UniqueIdentifier).Value = chunk[index];
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken)) live.Add(reader.GetGuid(0));
        }
        return live;
    }

    public override string ToString() => nameof(SqlProcedureResultCache);
}
