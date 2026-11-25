using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-021: tenant data source catalog for Data Engineers. Secret values and connection strings
/// stay on the server; the API returns aliases, server/database names, states and counts only.
/// Every statement is parameterized and scoped to the validated tenant and app.
/// </summary>
public sealed class SqlDataSourceAdminService(
    SqlMetadataConnectionFactory factory,
    IConnectionSecretProvider secrets,
    Func<SourceSecretAssignments> currentAssignments,
    bool allowInsecureDevelopment = false) : IDataSourceAdminService
{
    public SqlDataSourceAdminService(SqlMetadataConnectionFactory factory, IConnectionSecretProvider secrets, SourceSecretAssignments assignments, bool allowInsecureDevelopment = false)
        : this(factory, secrets, () => assignments, allowInsecureDevelopment) { }

    private readonly SqlSourceConnectionOpener sourceConnections = new(factory, secrets, allowInsecureDevelopment);
    private readonly SqlDatasetSchemaInspector schema = new(factory, secrets, allowInsecureDevelopment);
    private const int MaxSources = 200;
    private const int MaxCandidates = 2000; // per object type

    private static PlatformException Hidden() => DataSourceRules.Hidden();
    private static PlatformException Unavailable() => new(503, "metadata_unavailable", "Reporting metadata is unavailable.");
    private static PlatformException Conflict(string code, string message) => new(409, code, message);
    private static bool Bounded(string? value, int max) => value is not null && value.Length <= max && !value.Any(char.IsControl);

    private sealed record SourceRow(string Alias, string SecretReference, string ServerName, string DatabaseName, bool Enabled, string? ImportSecretReference);

    private static void Identity(RequestContext c)
    {
        if (!Bounded(c.Issuer, 256) || !Bounded(c.UserId, 256) || !Bounded(c.TenantId, 64) || !Bounded(c.AppId, 64) ||
            new[] { c.Issuer, c.UserId, c.TenantId, c.AppId }.Any(v => string.IsNullOrWhiteSpace(v) || v != v.Trim())) throw Hidden();
    }

    private SqlCommand Command(SqlConnection connection, SqlTransaction transaction, RequestContext c, string sql)
    {
        var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = factory.CommandTimeoutSeconds };
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = c.TenantId;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = c.AppId;
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = c.Issuer;
        command.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = c.UserId;
        return command;
    }

    private async Task<T> Transaction<T>(RequestContext context, bool manage, Func<SqlConnection, SqlTransaction, Task<T>> action, CancellationToken ct)
    {
        Identity(context);
        try
        {
            await using var connection = await factory.OpenAsync(ct);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            await Authorize(connection, transaction, context, manage, ct);
            var result = await action(connection, transaction);
            await transaction.CommitAsync(ct);
            return result;
        }
        catch (SqlException e) when (e.Number is 2601 or 2627) { throw Conflict("source_conflict", "This alias, secret reference or database is already registered."); }
        catch (SqlException e) when (e.Number == 1205) { throw Conflict("write_conflict", "The data source changed. Reload and try again."); }
        catch (SqlException) { throw Unavailable(); }
    }

    // Reading the catalog needs CanDiscover; registering, enabling and browsing views needs CanManageSources.
    private async Task Authorize(SqlConnection connection, SqlTransaction transaction, RequestContext c, bool manage, CancellationToken ct)
    {
        const string sql = """
            SELECT p.CanDiscover,p.CanManageSources
            FROM drp.DatasetAuthorPermissions p WITH(UPDLOCK,HOLDLOCK)
            JOIN drp.Memberships m WITH(UPDLOCK,HOLDLOCK) ON m.TenantId=p.TenantId AND m.AppId=p.AppId AND m.MembershipId=p.MembershipId AND m.IsEnabled=1
            JOIN drp.ApplicationTenants e WITH(UPDLOCK,HOLDLOCK) ON e.TenantId=m.TenantId AND e.AppId=m.AppId AND e.IsEnabled=1
            JOIN drp.Tenants t WITH(UPDLOCK,HOLDLOCK) ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications a WITH(UPDLOCK,HOLDLOCK) ON a.AppId=m.AppId AND a.IsEnabled=1
            WHERE p.TenantId=@TenantId AND p.AppId=@AppId AND p.IsEnabled=1 AND m.Issuer=@Issuer AND m.Subject=@Subject
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
              AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
            """;
        await using var command = Command(connection, transaction, c, sql);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct) || !reader.GetBoolean(0) || manage && !reader.GetBoolean(1)) throw Hidden();
        if (await reader.ReadAsync(ct)) throw Hidden();
    }

    private async Task<SourceRow> Source(SqlConnection connection, SqlTransaction transaction, RequestContext c, string alias, CancellationToken ct, bool lockRow = false)
    {
        await using var command = Command(connection, transaction, c, $"""
            SELECT Alias,SecretReference,ServerName,DatabaseName,IsEnabled,ImportSecretReference
            FROM drp.TenantDataSources {(lockRow ? "WITH(UPDLOCK,HOLDLOCK)" : "")}
            WHERE TenantId=@TenantId AND Alias=@Alias AND DATALENGTH(Alias)=DATALENGTH(@Alias)
            """);
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw Hidden();
        return new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4), reader.IsDBNull(5) ? null : reader.GetString(5));
    }

    private static DatasetSource Descriptor(RequestContext c, SourceRow source, string schemaName = "", string objectName = "") =>
        new(c.TenantId, "", 0, source.Alias, source.SecretReference, source.ServerName, source.DatabaseName, schemaName, objectName, new Dictionary<string, string>(), c.AppId);

    private async Task<string> Credential(string reference, CancellationToken ct)
    {
        try { await secrets.ResolveAsync(reference, ct); return "configured"; }
        catch (PlatformException) { return "missing"; }
    }

    private async Task<DataSourceSummary> Summary(SqlConnection connection, SqlTransaction transaction, RequestContext c, SourceRow source, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, c, """
            SELECT
              (SELECT COUNT(*) FROM drp.ApprovedViews v WHERE v.TenantId=@TenantId AND v.AppId=@AppId AND v.SourceAlias=@Alias AND v.IsEnabled=1),
              (SELECT COUNT(*) FROM (
                 SELECT d.DatasetId FROM drp.DatasetDrafts d
                   JOIN drp.ApprovedViews v ON v.TenantId=d.TenantId AND v.AppId=d.AppId AND v.ApprovedViewId=d.ApprovedViewId
                   WHERE d.TenantId=@TenantId AND d.AppId=@AppId AND v.SourceAlias=@Alias
                 UNION
                 SELECT dv.DatasetId FROM drp.DatasetVersions dv
                   LEFT JOIN drp.PublishedDatasetValidations p ON p.TenantId=dv.TenantId AND p.DatasetId=dv.DatasetId AND p.Version=dv.Version
                   WHERE dv.TenantId=@TenantId AND dv.SourceAlias=@Alias AND dv.Status=N'Published' AND (p.AppId IS NULL OR p.AppId=@AppId)) x);
            """);
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
        int views, datasets;
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct)) throw Unavailable();
            views = reader.GetInt32(0); datasets = reader.GetInt32(1);
        }
        return new DataSourceSummary(source.Alias, "sqlServer", source.ServerName, source.DatabaseName, source.Enabled,
            await Credential(source.SecretReference, ct), source.ImportSecretReference is not null, views, datasets);
    }

    private async Task Audit(SqlConnection connection, SqlTransaction transaction, RequestContext c, string action, string alias, string? detail, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, c,
            "INSERT drp.DataSourceAdminAudit(TenantId,AppId,AuditId,Subject,Action,Alias,Detail) VALUES(@TenantId,@AppId,NEWID(),@Subject,@Action,@Alias,@Detail)");
        command.Parameters.Add("@Action", SqlDbType.NVarChar, 64).Value = action;
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        command.Parameters.Add("@Detail", SqlDbType.NVarChar, 300).Value = detail is null ? DBNull.Value : detail;
        await command.ExecuteNonQueryAsync(ct);
    }

    public Task<IReadOnlyList<DataSourceSummary>> ListAsync(RequestContext context, CancellationToken ct) => Transaction<IReadOnlyList<DataSourceSummary>>(context, false, async (connection, transaction) =>
    {
        var rows = new List<SourceRow>();
        await using (var command = Command(connection, transaction, context, $"""
            SELECT TOP({MaxSources + 1}) Alias,SecretReference,ServerName,DatabaseName,IsEnabled,ImportSecretReference
            FROM drp.TenantDataSources WHERE TenantId=@TenantId ORDER BY Alias
            """))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
            {
                if (rows.Count >= MaxSources) throw Unavailable();
                var row = new SourceRow(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4), reader.IsDBNull(5) ? null : reader.GetString(5));
                // Legacy aliases that do not fit the API alias shape cannot be addressed by path, so they are not listed.
                if (DataSourceRules.IsAlias(row.Alias) && Bounded(row.ServerName, 256) && Bounded(row.DatabaseName, 128)) rows.Add(row);
            }
        var result = new List<DataSourceSummary>(rows.Count);
        foreach (var row in rows) result.Add(await Summary(connection, transaction, context, row, ct));
        return result;
    }, ct);

    public Task<DataSourceDetails> GetAsync(RequestContext context, string alias, CancellationToken ct) => Transaction(context, false, async (connection, transaction) =>
    {
        var source = await Source(connection, transaction, context, DataSourceRules.PathAlias(alias), ct);
        var views = new List<(Guid Id, string Name, string Schema, string Object, bool Excel, string Type)>();
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP(1001) v.ApprovedViewId,v.Name,v.SchemaName,v.ObjectName,
              CASE WHEN EXISTS(SELECT 1 FROM drp.ExcelImportSnapshots e WHERE e.TenantId=v.TenantId AND e.AppId=v.AppId AND e.ApprovedViewId=v.ApprovedViewId) THEN 1 ELSE 0 END,
              v.ObjectKind
            FROM drp.ApprovedViews v
            WHERE v.TenantId=@TenantId AND v.AppId=@AppId AND v.SourceAlias=@Alias AND v.IsEnabled=1
            ORDER BY v.Name,v.ApprovedViewId
            """))
        {
            command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                if (views.Count >= 1000) throw Unavailable();
                views.Add((reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetInt32(4) == 1,
                    SourceObjectTypes.FromMetadata(reader.GetString(5)) ?? throw Unavailable()));
            }
        }
        var datasets = views.ToDictionary(view => view.Id, _ => new List<DataSourceDataset>());
        var listed = new HashSet<string>(StringComparer.Ordinal);
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP(5001) d.DraftId,d.DatasetId,d.Status,d.PublishedVersion,COALESCE(JSON_VALUE(d.DraftJson,'$.name'),N''),d.ApprovedViewId
            FROM drp.DatasetDrafts d
            JOIN drp.ApprovedViews v ON v.TenantId=d.TenantId AND v.AppId=d.AppId AND v.ApprovedViewId=d.ApprovedViewId
            WHERE d.TenantId=@TenantId AND d.AppId=@AppId AND v.SourceAlias=@Alias
            ORDER BY d.DatasetId,d.UpdatedAt DESC
            """))
        {
            command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
            await using var reader = await command.ExecuteReaderAsync(ct);
            var count = 0;
            while (await reader.ReadAsync(ct))
            {
                if (++count > 5000) throw Unavailable();
                if (!datasets.TryGetValue(reader.GetGuid(5), out var list)) continue;
                var name = reader.GetString(4);
                list.Add(new DataSourceDataset(reader.GetString(1), name.Length > 200 ? name[..200] : name, reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetInt32(3), reader.GetGuid(0).ToString("D")));
                listed.Add(reader.GetString(1));
            }
        }
        // Published versions without a draft in this app (for example operator-provisioned datasets) attach to the matching approved view.
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP(5001) dv.DatasetId,dv.Version,COALESCE(JSON_VALUE(dv.DefinitionJson,'$.name'),N''),dv.SchemaName,dv.ObjectName
            FROM drp.DatasetVersions dv
            LEFT JOIN drp.PublishedDatasetValidations p ON p.TenantId=dv.TenantId AND p.DatasetId=dv.DatasetId AND p.Version=dv.Version
            WHERE dv.TenantId=@TenantId AND dv.SourceAlias=@Alias AND dv.Status=N'Published' AND (p.AppId IS NULL OR p.AppId=@AppId)
            ORDER BY dv.DatasetId,dv.Version DESC
            """))
        {
            command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
            await using var reader = await command.ExecuteReaderAsync(ct);
            var count = 0;
            while (await reader.ReadAsync(ct))
            {
                if (++count > 5000) throw Unavailable();
                var datasetId = reader.GetString(0);
                if (!listed.Add(datasetId)) continue;
                var view = views.FirstOrDefault(item => item.Schema == reader.GetString(3) && item.Object == reader.GetString(4));
                if (view.Id == Guid.Empty) continue;
                var name = reader.GetString(2);
                datasets[view.Id].Add(new DataSourceDataset(datasetId, name.Length > 200 ? name[..200] : name, "Published", reader.GetInt32(1), null));
            }
        }
        var summary = await Summary(connection, transaction, context, source, ct);
        return new DataSourceDetails(summary, views.Select(view => new DataSourceView(view.Id.ToString("D"), view.Name, view.Schema, view.Object,
            view.Type, view.Excel ? "excelSnapshot" : "view", datasets[view.Id])).ToArray());
    }, ct);

    public Task<DataSourceTestResult> TestAsync(RequestContext context, string alias, CancellationToken ct) => Transaction(context, false, async (connection, transaction) =>
    {
        var source = await Source(connection, transaction, context, DataSourceRules.PathAlias(alias), ct);
        try
        {
            await using var opened = await sourceConnections.OpenAsync(Descriptor(context, source), ct);
            return new DataSourceTestResult("healthy", DateTimeOffset.UtcNow, $"Connected to {source.DatabaseName} with read intent.");
        }
        catch (PlatformException)
        {
            // Never echo driver messages: they can contain server internals.
            return new DataSourceTestResult("unavailable", DateTimeOffset.UtcNow,
                "The source could not be reached with its server-side credential, or the connected database does not match this registration. Ask your platform operator to check the secret reference.");
        }
    }, ct);

    public Task<IReadOnlyList<SourceSecretReference>> ListSecretReferencesAsync(RequestContext context, CancellationToken ct) => Transaction<IReadOnlyList<SourceSecretReference>>(context, true, async (connection, transaction) =>
    {
        var assigned = currentAssignments().For(context.TenantId);
        var used = new HashSet<string>(StringComparer.Ordinal);
        await using (var command = Command(connection, transaction, context, "SELECT SecretReference,ImportSecretReference FROM drp.TenantDataSources WHERE TenantId=@TenantId"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) { used.Add(reader.GetString(0)); if (!reader.IsDBNull(1)) used.Add(reader.GetString(1)); }
        return assigned.Select(reference => new SourceSecretReference(reference, DataSourceRules.IsImportReference(reference) ? "import" : "reader", used.Contains(reference))).ToArray();
    }, ct);

    private async Task<(string Server, string Database)> Target(string reference, CancellationToken ct)
    {
        string secret;
        try { secret = await secrets.ResolveAsync(reference, ct); }
        catch (PlatformException) { throw DataSourceRules.Invalid("The secret reference is not configured on the server. Ask your platform operator to provision it."); }
        try
        {
            var settings = ConnectionSafety.Parse(secret, allowInsecureDevelopment);
            if (string.Equals(settings.InitialCatalog, factory.MetadataDatabaseName, StringComparison.OrdinalIgnoreCase)
                || settings.DataSource.Length > 256 || settings.InitialCatalog.Length > 128)
                throw new InvalidOperationException();
            return (settings.DataSource, settings.InitialCatalog);
        }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or FormatException)
        {
            throw DataSourceRules.Invalid("The referenced server-side connection is not allowed (it must name a non-system database and use an encrypted connection).");
        }
    }

    public Task<DataSourceSummary> RegisterAsync(RequestContext context, RegisterDataSourceRequest request, CancellationToken ct)
    {
        DataSourceRules.Registration(request);
        var assignments = currentAssignments();
        if (!assignments.IsAssigned(context.TenantId, request.SecretReference)
            || request.ImportSecretReference is not null && !assignments.IsAssigned(context.TenantId, request.ImportSecretReference))
            throw DataSourceRules.Invalid("Choose a secret reference assigned to this workspace.");
        return Transaction(context, true, async (connection, transaction) =>
        {
            var (server, database) = await Target(request.SecretReference, ct);
            if (request.ImportSecretReference is not null)
            {
                var import = await Target(request.ImportSecretReference, ct);
                // ADR-016: the Excel writer targets the same database through a separate credential.
                if (!string.Equals(import.Server, server, StringComparison.Ordinal) || !string.Equals(import.Database, database, StringComparison.Ordinal))
                    throw DataSourceRules.Invalid("The Excel import reference must target the same server and database as the reader reference.");
            }
            await using (var exists = Command(connection, transaction, context,
                "SELECT COUNT(*) FROM drp.TenantDataSources WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND Alias=@Alias"))
            {
                exists.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = request.Alias;
                if ((int)(await exists.ExecuteScalarAsync(ct) ?? 0) != 0) throw Conflict("source_conflict", "A data source with this alias already exists.");
            }
            await using (var insert = Command(connection, transaction, context, """
                INSERT drp.TenantDataSources(TenantId,Alias,SecretReference,ServerName,DatabaseName,IsEnabled,ImportSecretReference)
                VALUES(@TenantId,@Alias,@SecretReference,@ServerName,@DatabaseName,1,@ImportSecretReference)
                """))
            {
                insert.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = request.Alias;
                insert.Parameters.Add("@SecretReference", SqlDbType.NVarChar, 200).Value = request.SecretReference;
                insert.Parameters.Add("@ServerName", SqlDbType.NVarChar, 256).Value = server;
                insert.Parameters.Add("@DatabaseName", SqlDbType.NVarChar, 128).Value = database;
                insert.Parameters.Add("@ImportSecretReference", SqlDbType.NVarChar, 200).Value = request.ImportSecretReference is null ? DBNull.Value : request.ImportSecretReference;
                await insert.ExecuteNonQueryAsync(ct);
            }
            await Audit(connection, transaction, context, "source.register", request.Alias, null, ct);
            return await Summary(connection, transaction, context, new SourceRow(request.Alias, request.SecretReference, server, database, true, request.ImportSecretReference), ct);
        }, ct);
    }

    public Task<DataSourceSummary> SetEnabledAsync(RequestContext context, string alias, UpdateDataSourceRequest request, CancellationToken ct) => Transaction(context, true, async (connection, transaction) =>
    {
        if (request is null) throw DataSourceRules.Invalid("An enabled state is required.");
        var source = await Source(connection, transaction, context, DataSourceRules.PathAlias(alias), ct, lockRow: true);
        await using (var update = Command(connection, transaction, context, "UPDATE drp.TenantDataSources SET IsEnabled=@Enabled WHERE TenantId=@TenantId AND Alias=@Alias"))
        {
            update.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
            update.Parameters.Add("@Enabled", SqlDbType.Bit).Value = request.Enabled;
            if (await update.ExecuteNonQueryAsync(ct) != 1) throw Hidden();
        }
        await Audit(connection, transaction, context, request.Enabled ? "source.enable" : "source.disable", source.Alias, null, ct);
        return await Summary(connection, transaction, context, source with { Enabled = request.Enabled }, ct);
    }, ct);

    private async Task<HashSet<(string Schema, string Object)>> Approved(SqlConnection connection, SqlTransaction transaction, RequestContext context, string alias, CancellationToken ct)
    {
        var approved = new HashSet<(string, string)>();
        await using var command = Command(connection, transaction, context,
            "SELECT SchemaName,ObjectName FROM drp.ApprovedViews WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND SourceAlias=@Alias AND IsEnabled=1 AND ObjectKind<>N'Procedure'");
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct)) approved.Add((reader.GetString(0), reader.GetString(1)));
        return approved;
    }

    public Task<IReadOnlyList<ViewCandidate>> ListViewCandidatesAsync(RequestContext context, string alias, CancellationToken ct) => Transaction<IReadOnlyList<ViewCandidate>>(context, true, async (connection, transaction) =>
    {
        var source = await Source(connection, transaction, context, DataSourceRules.PathAlias(alias), ct);
        if (!source.Enabled) throw DataSourceRules.Invalid("Enable the data source before browsing its views.");
        var approved = await Approved(connection, transaction, context, source.Alias, ct);
        var result = new List<ViewCandidate>();
        try
        {
            await using var tenant = await sourceConnections.OpenAsync(Descriptor(context, source), ct);
            // ADR-023: names, column counts and parameter names of non-system views, tables and procedures
            // that the reader login can already SELECT or EXECUTE; never row data or definitions.
            // Procedures are not executed: their columns come from the result-set description.
            await using var command = new SqlCommand($"""
                SELECT s.name,o.name,o.type,
                  CASE WHEN o.type=N'P' THEN (SELECT COUNT(*) FROM sys.dm_exec_describe_first_result_set_for_object(o.object_id,0) d WHERE d.error_number IS NULL AND ISNULL(d.is_hidden,0)=0)
                       ELSE (SELECT COUNT(*) FROM sys.columns c WHERE c.object_id=o.object_id) END,
                  CASE WHEN o.type=N'P' THEN (SELECT TOP(21) p.name AS n,TYPE_NAME(p.system_type_id) AS t,p.is_output AS o,p.is_readonly AS r FROM sys.parameters p WHERE p.object_id=o.object_id AND p.parameter_id>0 ORDER BY p.parameter_id FOR JSON PATH) END
                FROM (
                  -- At most MaxCandidates per object type, so many tables cannot hide views or procedures.
                  SELECT o.object_id,o.schema_id,o.name,o.type,ROW_NUMBER() OVER(PARTITION BY o.type ORDER BY SCHEMA_NAME(o.schema_id),o.name) AS n
                  FROM sys.objects o
                  WHERE o.type IN(N'V',N'U',N'P') AND o.is_ms_shipped=0
                    AND SCHEMA_NAME(o.schema_id) NOT IN (N'sys',N'INFORMATION_SCHEMA',N'reporting_import',N'drp',N'guest')
                    AND HAS_PERMS_BY_NAME(QUOTENAME(SCHEMA_NAME(o.schema_id))+N'.'+QUOTENAME(o.name),N'OBJECT',CASE WHEN o.type=N'P' THEN N'EXECUTE' ELSE N'SELECT' END)=1
                ) o
                JOIN sys.schemas s ON s.schema_id=o.schema_id
                WHERE o.n<={MaxCandidates}
                ORDER BY s.name,o.name;
                """, tenant) { CommandTimeout = factory.CommandTimeoutSeconds };
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                var schemaName = reader.GetString(0); var objectName = reader.GetString(1);
                if (!DataSourceRules.IsSqlName(schemaName) || !DataSourceRules.IsSqlName(objectName)) continue;
                var type = reader.GetString(2).Trim() switch { "V" => SourceObjectTypes.View, "U" => SourceObjectTypes.Table, _ => SourceObjectTypes.Procedure };
                IReadOnlyList<ProcedureParameterInfo>? parameters = null;
                if (type == SourceObjectTypes.Procedure)
                {
                    parameters = CandidateParameters(reader.IsDBNull(4) ? null : reader.GetString(4));
                    if (parameters is null) continue; // OUTPUT, table-valued or unsupported parameter types
                }
                result.Add(new ViewCandidate(schemaName, objectName, type, reader.GetInt32(3),
                    type != SourceObjectTypes.Procedure && approved.Contains((schemaName, objectName)), parameters));
            }
        }
        catch (SqlException) { throw new PlatformException(503, "source_unavailable", "Dataset source is unavailable."); }
        return result;
    }, ct);

    // Property names match the lower-case FOR JSON aliases (n, t, o, r) in the candidate query.
    private sealed record CandidateParameter(
        [property: System.Text.Json.Serialization.JsonPropertyName("n")] string? N,
        [property: System.Text.Json.Serialization.JsonPropertyName("t")] string? T,
        [property: System.Text.Json.Serialization.JsonPropertyName("o")] bool O,
        [property: System.Text.Json.Serialization.JsonPropertyName("r")] bool R);

    /// <summary>Parameter names and logical types for the approval form, or null when the procedure cannot be used.</summary>
    private static IReadOnlyList<ProcedureParameterInfo>? CandidateParameters(string? json)
    {
        if (json is null) return [];
        try
        {
            var items = System.Text.Json.JsonSerializer.Deserialize<List<CandidateParameter>>(json);
            if (items is null || items.Count > DataSourceRules.MaxProcedureParameters) return null;
            var result = new List<ProcedureParameterInfo>(items.Count);
            foreach (var item in items)
            {
                var dataType = item.T is null ? null : SqlDatasetSchemaInspector.LogicalType(item.T);
                if (item.O || item.R || dataType is null || !DataSourceRules.IsParameterName(item.N)) return null;
                result.Add(new ProcedureParameterInfo(item.N!, dataType));
            }
            return result;
        }
        catch (System.Text.Json.JsonException) { return null; }
    }

    public Task<ApprovedViewSummary> RegisterViewAsync(RequestContext context, string alias, RegisterApprovedViewRequest request, CancellationToken ct)
    {
        var objectType = DataSourceRules.ViewRegistration(request);
        return Transaction(context, true, async (connection, transaction) =>
        {
            var source = await Source(connection, transaction, context, DataSourceRules.PathAlias(alias), ct);
            if (!source.Enabled) throw DataSourceRules.Invalid("Enable the data source before approving its views.");
            // A procedure may be approved more than once with different fixed parameter values.
            if (objectType != SourceObjectTypes.Procedure && (await Approved(connection, transaction, context, source.Alias, ct)).Contains((request.SchemaName, request.ObjectName)))
                throw Conflict("view_already_approved", "This object is already approved for this workspace.");
            // Reuses the dataset authoring inspector: at most 100 columns, supported types only. A procedure is described
            // from metadata; if SQL Server cannot describe it, it runs once in a rolled-back transaction (ADR-023 amendment).
            var arguments = objectType == SourceObjectTypes.Procedure ? request.Parameters ?? [] : null;
            var target = Descriptor(context, source, request.SchemaName, request.ObjectName) with { ObjectType = objectType, ProcedureArguments = arguments };
            var inspection = await schema.InspectAsync(target, ct, allowCapture: objectType == SourceObjectTypes.Procedure);
            if (arguments is not null) SqlProcedureSource.Bind(inspection.Parameters ?? [], arguments);
            var id = Guid.NewGuid();
            await using (var insert = Command(connection, transaction, context, """
                INSERT drp.ApprovedViews(TenantId,AppId,ApprovedViewId,SourceAlias,Name,SchemaName,ObjectName,IsEnabled,ObjectKind,ProcedureParametersJson,ProcedureResultJson)
                VALUES(@TenantId,@AppId,@Id,@Alias,@Name,@SchemaName,@ObjectName,1,@ObjectKind,@Arguments,@Result)
                """))
            {
                insert.Parameters.Add("@ObjectKind", SqlDbType.NVarChar, 16).Value = SourceObjectTypes.ToMetadata(objectType);
                insert.Parameters.Add("@Arguments", SqlDbType.NVarChar, 4000).Value = arguments is null ? DBNull.Value : SqlProcedureSource.SerializeArguments(arguments);
                insert.Parameters.Add("@Result", SqlDbType.NVarChar, -1).Value = inspection.ResultCaptured ? SqlProcedureSource.SerializeColumns(inspection.Columns) : DBNull.Value;
                insert.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id;
                insert.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
                insert.Parameters.Add("@Name", SqlDbType.NVarChar, 200).Value = request.Name;
                insert.Parameters.Add("@SchemaName", SqlDbType.NVarChar, 128).Value = request.SchemaName;
                insert.Parameters.Add("@ObjectName", SqlDbType.NVarChar, 128).Value = request.ObjectName;
                await insert.ExecuteNonQueryAsync(ct);
            }
            await Audit(connection, transaction, context, "view.approve", source.Alias, $"{objectType}:{request.SchemaName}.{request.ObjectName}", ct);
            return new ApprovedViewSummary(id.ToString("D"), request.Name);
        }, ct);
    }

    public override string ToString() => nameof(SqlDataSourceAdminService);
}
