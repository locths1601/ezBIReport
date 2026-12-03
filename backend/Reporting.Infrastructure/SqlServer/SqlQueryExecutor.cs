using System.Collections.Concurrent;
using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed class SqlQueryExecutor(
    IDatasetCatalog catalog,
    IDatasetSourceRepository sources,
    ITenantConnectionFactory connections,
    SqlDatasetSchemaInspector schemaInspector,
    int commandTimeoutSeconds = 10,
    int maxConcurrentPerTenant = 4,
    ProcedureQueryBatcher? procedureBatcher = null,
    SqlProcedureResultCache? resultCache = null) : IQueryExecutor
{
    private readonly ProcedureQueryBatcher batcher = procedureBatcher ?? new(ProcedureQueryBatcher.DefaultWindow);
    /// <summary>ADR-037 D2.4: builds in progress in this process, by batching key; later queries wait instead of building again.</summary>
    private readonly ConcurrentDictionary<string, Task> builds = new(StringComparer.Ordinal);
    private const int TenantSlots = 64;
    private const int MaxCellCharacters = 16_384;
    private const int MaxResultBytes = 4 * 1024 * 1024;
    private readonly TenantConcurrencyLimit concurrency = new(maxConcurrentPerTenant, TenantSlots * maxConcurrentPerTenant, "query_limit_exceeded");
    /// <summary>How long a query waits for a free slot before it is refused with 429.</summary>
    private static readonly TimeSpan SlotWait = TimeSpan.FromSeconds(10);

    public async Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, CancellationToken cancellationToken)
        => await ExecuteAsync(context, request, null, cancellationToken);

    public async Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, int datasetVersion, CancellationToken cancellationToken)
        => await ExecuteAsync(context, request, (int?)datasetVersion, cancellationToken);

    private async Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, int? datasetVersion, CancellationToken cancellationToken)
    {
        if (commandTimeoutSeconds is < 1 or > 30) throw new InvalidOperationException("Query timeout must be between 1 and 30 seconds.");
        cancellationToken.ThrowIfCancellationRequested();
        using var lease = await concurrency.EnterAsync(context.TenantId, SlotWait, cancellationToken);
        try
        {
            Validation.Require(request is not null);
            var dataset = await catalog.GetDatasetAsync(context, request.DatasetId, datasetVersion, cancellationToken);
            context.Authorize("dataset", dataset.Id, "query");
            Validation.Query(request, dataset);
            var source = await sources.GetSourceAsync(context, dataset.Id, dataset.Version, cancellationToken);
            EnsureEvidence(context, dataset, source);

            if (source.ObjectType == SourceObjectTypes.Procedure)
            {
                // ADR-023 amendment 2: queries arriving together share one run of the procedure, and one
                // schema check: the batch inspects the source once before it runs.
                // ADR-024: a viewer's parameter values run over the approved defaults; only queries with the same values share a run.
                var effective = SqlProcedureSource.EffectiveArguments(source.ProcedureArguments, request.Parameters);
                var key = string.Join('\n', context.TenantId, context.AppId, dataset.Id, dataset.Version.ToString(CultureInfo.InvariantCulture), Convert.ToHexString(source.PublishedSchemaHash!), SqlProcedureSource.SerializeArguments(effective));
                // ADR-037: only POST /v1/query (no pinned version) honours sourceCache; artifacts, viewers and exports stay live.
                var cacheMode = datasetVersion is null && resultCache is not null ? request.SourceCache : null;
                if (cacheMode is null)
                    return await batcher.RunAsync(key, request, lease, requests => RunProcedureBatchAsync(context, dataset, source, effective, requests, null), cancellationToken);
                var plan = new CachePlan(key, SqlProcedureResultCache.KeyHash(key));
                var slot = (IDisposable)lease;
                // "refresh" always builds a new result; the queries of one refresh arrive together and share that build.
                if (cacheMode == "use")
                {
                    var cached = await AnswerFromCacheAsync(context, request, dataset, source, plan.KeyHash, cancellationToken);
                    if (cached is not null) return cached;
                    if (builds.TryGetValue(key, out var pending))
                    {
                        // Wait for the build in progress without holding a query slot, then read what it built.
                        lease.Dispose();
                        try { await pending.WaitAsync(cancellationToken); }
                        catch (Exception error) when (error is not OperationCanceledException || !cancellationToken.IsCancellationRequested) { }
                        slot = await concurrency.EnterAsync(context.TenantId, SlotWait, cancellationToken);
                        try
                        {
                            cached = await AnswerFromCacheAsync(context, request, dataset, source, plan.KeyHash, cancellationToken);
                            if (cached is not null) { slot.Dispose(); return cached; }
                        }
                        catch { slot.Dispose(); throw; }
                    }
                }
                using (slot)
                    return await batcher.RunAsync(key + "\ncache", request, slot, requests => RunProcedureBatchAsync(context, dataset, source, effective, requests, plan), cancellationToken);
            }

            var inspection = await schemaInspector.InspectAsync(source, cancellationToken, publishedDataset: true);
            var draft = ReconstructDraft(dataset, source, inspection);
            var actualHash = schemaInspector.ComputeHash(source.ApprovedViewId!.Value, source.AppId!, source, inspection, draft);
            if (!CryptographicOperations.FixedTimeEquals(source.PublishedSchemaHash!, actualHash))
                throw new PlatformException(409, "source_schema_changed", "The published dataset source no longer matches its approved schema.");

            var compiled = SqlQueryCompiler.Compile(request, dataset, source);
            await using var connection = await connections.OpenAsync(context, dataset.Id, dataset.Version, cancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText = compiled.CommandText;
            command.CommandTimeout = commandTimeoutSeconds;
            foreach (var item in compiled.Parameters)
            {
                var parameter = command.CreateParameter();
                parameter.ParameterName = item.Name;
                parameter.DbType = item.Type;
                if (item.Size.HasValue) parameter.Size = item.Size.Value;
                if (item.Precision > 0) parameter.Precision = item.Precision;
                if (item.Scale > 0) parameter.Scale = item.Scale;
                parameter.Value = item.Value;
                command.Parameters.Add(parameter);
            }
            return await ReadResultAsync(command, compiled.Columns, request.Limit, cancellationToken);
        }
        catch (SqlException error) when (error.Number == SqlProcedureSource.RowLimitError)
        {
            throw new PlatformException(413, "query_result_too_large", "The stored procedure returned more rows than a dataset can read.");
        }
        catch (SqlException error) when (error.Number == -2)
        {
            throw new PlatformException(504, "query_timeout", "The query exceeded its execution time limit.");
        }
        catch (System.Data.Common.DbException)
        {
            throw new PlatformException(503, "query_unavailable", "The reporting data source could not complete the query.");
        }
        catch (Exception error) when (error is OverflowException or InvalidCastException or FormatException)
        {
            throw new PlatformException(422, "query_result_invalid", "The query result contains a value that cannot be represented safely.");
        }

    }

    /// <summary>
    /// Runs several queries over one capture of the procedure. Each query gets its own outcome. When the
    /// shared batch fails in SQL Server, each query runs on its own once, so one bad query cannot fail the others.
    /// </summary>
    private async Task<IReadOnlyList<(QueryResult? Result, Exception? Error)>> RunProcedureBatchAsync(
        RequestContext context, DatasetDefinition dataset, DatasetSource source, IReadOnlyList<ProcedureArgument> effective, IReadOnlyList<QueryRequest> requests, CachePlan? plan)
    {
        if (plan is null) return await RunProcedureBatchAsync(context, dataset, source, effective, requests, null, null);
        // ADR-037 D2.4: register the build so queries arriving during the run wait for it instead of building again.
        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var registered = builds.TryAdd(plan.Key, done.Task);
        try
        {
            SqlProcedureResultCache.Build? build = null;
            try
            {
                var outcomes = await RunProcedureBatchAsync(context, dataset, source, effective, requests, plan,
                    async (inspection, token) => build = await resultCache!.BeginAsync(context, source, inspection, plan.KeyHash, token));
                if (build?.DataAsOf is not { } asOf) return outcomes;
                return outcomes.Select(outcome => outcome.Result is null ? outcome : (outcome.Result with { DataAsOf = asOf }, outcome.Error)).ToArray();
            }
            finally
            {
                if (build is not null) await build.DisposeAsync();
            }
        }
        finally
        {
            if (registered) builds.TryRemove(new KeyValuePair<string, Task>(plan.Key, done.Task));
            done.TrySetResult();
        }
    }

    private async Task<IReadOnlyList<(QueryResult? Result, Exception? Error)>> RunProcedureBatchAsync(
        RequestContext context, DatasetDefinition dataset, DatasetSource source, IReadOnlyList<ProcedureArgument> effective, IReadOnlyList<QueryRequest> requests,
        CachePlan? plan, Func<DatasetSourceInspection, CancellationToken, Task<SqlProcedureResultCache.Build?>>? beginBuild)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(commandTimeoutSeconds + 5));
        // Same evidence check as a single query: a changed procedure fails every query of the batch with 409.
        var inspection = await schemaInspector.InspectAsync(source, timeout.Token, publishedDataset: true);
        var draft = ReconstructDraft(dataset, source, inspection);
        var actualHash = schemaInspector.ComputeHash(source.ApprovedViewId!.Value, source.AppId!, source, inspection, draft);
        if (!CryptographicOperations.FixedTimeEquals(source.PublishedSchemaHash!, actualHash))
            throw new PlatformException(409, "source_schema_changed", "The published dataset source no longer matches its approved schema.");
        // Evidence is checked with the approved defaults above; the run uses the effective values.
        source = source with { ProcedureArguments = effective };
        var outcomes = new (QueryResult? Result, Exception? Error)[requests.Count];
        var compiled = new CompiledSqlQuery?[requests.Count];
        for (var index = 0; index < requests.Count; index++)
        {
            try { compiled[index] = SqlQueryCompiler.Compile(requests[index], dataset, source, requests.Count == 1 ? "" : $"q{index}_"); }
            catch (Exception error) { outcomes[index] = (null, error); }
        }
        var runnable = Enumerable.Range(0, requests.Count).Where(index => compiled[index] is not null).ToArray();
        if (runnable.Length == 0) return outcomes;
        // ADR-037: the cache table is created only after the evidence check passed; no cache never fails the batch.
        SqlProcedureResultCache.Build? build = null;
        if (plan is not null && beginBuild is not null)
        {
            try { build = await beginBuild(inspection, timeout.Token); }
            catch (Exception error) when (error is not OperationCanceledException) { build = null; }
        }
        try
        {
            await RunCapturedAsync(runnable, compiled, requests, outcomes, context, dataset, source, inspection, timeout.Token, build);
        }
        // A timeout or the procedure's row limit would fail the same way alone; anything else retries each query alone.
        catch (System.Data.Common.DbException failure) when (runnable.Length > 1 && failure is not SqlException { Number: -2 or SqlProcedureSource.RowLimitError })
        {
            foreach (var index in runnable)
            {
                try
                {
                    var single = SqlQueryCompiler.Compile(requests[index], dataset, source);
                    var alone = new CompiledSqlQuery?[requests.Count];
                    alone[index] = single;
                    await RunCapturedAsync([index], alone, requests, outcomes, context, dataset, source, inspection, timeout.Token);
                }
                catch (Exception error) { outcomes[index] = (null, error); }
            }
        }
        return outcomes;
    }

    private async Task RunCapturedAsync(int[] indexes, CompiledSqlQuery?[] compiled, IReadOnlyList<QueryRequest> requests, (QueryResult? Result, Exception? Error)[] outcomes,
        RequestContext context, DatasetDefinition dataset, DatasetSource source, DatasetSourceInspection inspection, CancellationToken cancellationToken,
        SqlProcedureResultCache.Build? build = null)
    {
        var queries = indexes.Select(index => compiled[index]!).ToList();
        // ADR-037 D2: the captured rows are read once more, last, and copied to the cache before the ROLLBACK.
        if (build is not null) queries.Add(SqlProcedureSource.CaptureDump(inspection));
        var (text, parameters) = SqlProcedureSource.WrapMany(queries, source, inspection);
        await using var connection = await connections.OpenAsync(context, dataset.Id, dataset.Version, cancellationToken);
        await using var command = connection.CreateCommand();
        command.CommandText = text;
        command.CommandTimeout = commandTimeoutSeconds;
        AddParameters(command, parameters);
        var ranAt = DateTimeOffset.UtcNow;
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken);
        for (var position = 0; position < indexes.Length; position++)
        {
            var index = indexes[position];
            if (position > 0 && !await reader.NextResultAsync(cancellationToken)) throw new InvalidOperationException("The batch returned too few result sets.");
            try { outcomes[index] = (await ReadRowsAsync(reader, compiled[index]!.Columns, requests[index].Limit, cancellationToken), null); }
            // A result that is too large or cannot be represented fails that query only; the rest are still read.
            catch (Exception error) when (error is PlatformException or OverflowException or InvalidCastException or FormatException) { outcomes[index] = (null, error); }
        }
        if (build is not null)
        {
            // Every query already has its answer: a failed copy only means no cache, never a failed query.
            try
            {
                if (!await reader.NextResultAsync(cancellationToken)) throw new InvalidOperationException("The batch returned no captured rows.");
                var rows = await build.CopyAsync(reader, CancellationToken.None);
                while (await reader.NextResultAsync(CancellationToken.None)) { }
                await build.CompleteAsync(ranAt, rows, CancellationToken.None);
            }
            catch (Exception)
            {
                await build.AbandonAsync();
                await reader.DisposeAsync();
                await RollBackAsync(connection);
            }
            return;
        }
        // Drain to the end so the batch reaches its ROLLBACK before the connection returns to the pool.
        while (await reader.NextResultAsync(cancellationToken)) { }
    }

    /// <summary>After an interrupted capture: undo the open transaction before the connection returns to the pool.</summary>
    private static async Task RollBackAsync(System.Data.Common.DbConnection connection)
    {
        try
        {
            await using var rollback = connection.CreateCommand();
            rollback.CommandText = "IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;";
            rollback.CommandTimeout = 5;
            await rollback.ExecuteNonQueryAsync(CancellationToken.None);
        }
        catch (Exception) { if (connection is SqlConnection sql) SqlConnection.ClearPool(sql); }
    }

    private sealed record CachePlan(string Key, byte[] KeyHash);

    /// <summary>
    /// ADR-037 D3: answers a query from a ready cached result with the same compiler, limits and read-only connection
    /// as any table. Null when there is none or it cannot be read (dropped meanwhile, no permission): the caller runs live.
    /// </summary>
    private async Task<QueryResult?> AnswerFromCacheAsync(RequestContext context, QueryRequest request, DatasetDefinition dataset, DatasetSource source, byte[] keyHash, CancellationToken cancellationToken)
    {
        var entry = await resultCache!.FindAsync(context, source, keyHash, cancellationToken);
        if (entry is null) return null;
        var cachedSource = source with { ObjectType = SourceObjectTypes.Table, SchemaName = SqlProcedureResultCache.SchemaName, ObjectName = entry.TableName, ProcedureArguments = null };
        var compiled = SqlQueryCompiler.Compile(request, dataset, cachedSource);
        try
        {
            await using var connection = await connections.OpenAsync(context, dataset.Id, dataset.Version, cancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText = compiled.CommandText;
            command.CommandTimeout = commandTimeoutSeconds;
            AddParameters(command, compiled.Parameters);
            var result = await ReadResultAsync(command, compiled.Columns, request.Limit, cancellationToken);
            return result with { DataAsOf = entry.BuiltUtc };
        }
        catch (SqlException error) when (error.Number != -2)
        {
            // 229/230: the query login cannot read reporting_cache; stop trying this source for a while.
            if (error.Number is 229 or 230) resultCache.MarkUnavailable(context.TenantId, source.SourceAlias);
            return null;
        }
    }

    private static void AddParameters(System.Data.Common.DbCommand command, IEnumerable<SqlQueryParameter> parameters)
    {
        foreach (var item in parameters)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = item.Name;
            parameter.DbType = item.Type;
            if (item.Size.HasValue) parameter.Size = item.Size.Value;
            if (item.Precision > 0) parameter.Precision = item.Precision;
            if (item.Scale > 0) parameter.Scale = item.Scale;
            parameter.Value = item.Value;
            command.Parameters.Add(parameter);
        }
    }

    private static void EnsureEvidence(RequestContext context, DatasetDefinition dataset, DatasetSource source)
    {
        if (source.TenantId != context.TenantId || source.DatasetId != dataset.Id || source.DatasetVersion != dataset.Version
            || source.AppId != context.AppId || source.ApprovedViewId is null || source.PublishedSchemaHash is not { Length: 32 })
            throw new PlatformException(409, "source_schema_changed", "The published dataset has no valid approved schema evidence.");
    }

    /// <summary>The draft a published dataset was validated from, rebuilt for the schema evidence check. Public for parity checks.</summary>
    public static DatasetDraftWrite ReconstructDraft(DatasetDefinition dataset, DatasetSource source, DatasetSourceInspection inspection)
    {
        var fields = new List<DraftFieldInput>(dataset.Fields.Count);
        foreach (var field in dataset.Fields)
        {
            if (!source.ColumnMappings.TryGetValue(field.Id, out var columnName))
                throw new PlatformException(409, "source_schema_changed", "The published dataset source no longer matches its approved schema.");
            var column = inspection.Columns.SingleOrDefault(item => string.Equals(item.Name, columnName, StringComparison.Ordinal));
            if (column is null || column.DataType != field.DataType)
                throw new PlatformException(409, "source_schema_changed", "The published dataset source no longer matches its approved schema.");
            fields.Add(new(column.Id, field.Id, field.Label, field.Role, field.AllowedAggregations, field.Filterable, field.Sortable));
        }
        // ADR-024: the parameters viewers may change were part of the draft that was hashed at publication.
        var parameters = dataset.Parameters?.Select(parameter => new DraftParameterInput(parameter.Name, parameter.Label)).ToArray();
        return new(dataset.Id, source.ApprovedViewId!.Value.ToString("D"), dataset.Name, dataset.Description, dataset.Grain, fields, parameters);
    }

    private static async Task<QueryResult> ReadResultAsync(System.Data.Common.DbCommand command, IReadOnlyList<QueryColumn> columns, int limit, CancellationToken cancellationToken)
    {
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken);
        return await ReadRowsAsync(reader, columns, limit, cancellationToken);
    }

    /// <summary>Reads the current result set; the reader stays open for the next one.</summary>
    private static async Task<QueryResult> ReadRowsAsync(System.Data.Common.DbDataReader reader, IReadOnlyList<QueryColumn> columns, int limit, CancellationToken cancellationToken)
    {
        var rows = new List<Dictionary<string, object?>>(Math.Min(limit + 1, 501));
        var stringBuffer = new char[MaxCellCharacters + 1];
        var estimatedBytes = 0;
        while (await reader.ReadAsync(cancellationToken))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var row = new Dictionary<string, object?>(columns.Count, StringComparer.Ordinal);
            for (var index = 0; index < columns.Count; index++)
            {
                var column = columns[index];
                if (await reader.IsDBNullAsync(index, cancellationToken))
                {
                    row.Add(column.Id, null);
                    estimatedBytes += 8;
                    continue;
                }
                object normalized;
                if (column.DataType == "string")
                    normalized = await ReadStringAsync(reader, index, stringBuffer, cancellationToken);
                else
                {
                    var value = reader.GetValue(index);
                    normalized = column.DataType switch
                    {
                        "decimal" => Convert.ToDecimal(value, CultureInfo.InvariantCulture),
                        "integer" => Convert.ToInt64(value, CultureInfo.InvariantCulture),
                        "date" => Convert.ToDateTime(value, CultureInfo.InvariantCulture).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                        _ => throw new PlatformException(422, "query_result_invalid", "The query returned an unsupported data type.")
                    };
                }
                estimatedBytes += normalized is string text ? Encoding.UTF8.GetByteCount(text) + 8 : 32;
                if (estimatedBytes > MaxResultBytes) throw ResultTooLarge();
                row.Add(column.Id, normalized);
            }
            rows.Add(row);
        }
        var hasMore = rows.Count > limit;
        if (hasMore) rows.RemoveAt(rows.Count - 1);
        return new(columns, rows, hasMore);
    }

    private static async Task<string> ReadStringAsync(System.Data.Common.DbDataReader reader, int ordinal, char[] buffer, CancellationToken cancellationToken)
    {
        using var text = reader.GetTextReader(ordinal);
        var value = new StringBuilder();
        while (true)
        {
            var read = await text.ReadAsync(buffer.AsMemory(), cancellationToken);
            if (read == 0) return value.ToString();
            if (value.Length + read > MaxCellCharacters) throw ResultTooLarge();
            value.Append(buffer, 0, read);
        }
    }

    private static PlatformException ResultTooLarge() => new(413, "query_result_too_large", "The query result exceeds the response size limit.");

}
