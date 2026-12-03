using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-021: tenant data source catalog for Data Engineers. Secret values and connection strings
/// stay on the server; the API returns aliases, server/database names, states and counts only.
/// Every statement is parameterized and scoped to the validated tenant and app.
/// </summary>
public sealed partial class SqlDataSourceAdminService(
    SqlMetadataConnectionFactory factory,
    IConnectionSecretProvider secrets,
    Func<SourceSecretAssignments> currentAssignments,
    bool allowInsecureDevelopment = false,
    string? drpIssuer = null) : IDataSourceAdminService
{
    public SqlDataSourceAdminService(SqlMetadataConnectionFactory factory, IConnectionSecretProvider secrets, SourceSecretAssignments assignments, bool allowInsecureDevelopment = false, string? drpIssuer = null)
        : this(factory, secrets, () => assignments, allowInsecureDevelopment, drpIssuer) { }

    private readonly SqlSourceConnectionOpener sourceConnections = new(factory, secrets, allowInsecureDevelopment);
    private readonly SqlDatasetSchemaInspector schema = new(factory, secrets, allowInsecureDevelopment);
    private const int MaxSources = 200;
    private const int MaxCandidates = 2000; // per object type
    private const int MaxPeople = 1000;
    private const int MaxActivity = 100;

    private static PlatformException Hidden() => DataSourceRules.Hidden();
    private static PlatformException Unavailable() => new(503, "metadata_unavailable", "Reporting metadata is unavailable.");
    private static PlatformException Conflict(string code, string message) => new(409, code, message);
    private static bool Bounded(string? value, int max) => value is not null && value.Length <= max && !value.Any(char.IsControl);

    /// <summary>ADR-031: what the caller needs on one source.</summary>
    private enum Need { Use, Manage, All }

    /// <summary>The caller's Data Engineer membership. <c>AllSources</c> is CanManageSources (every source, register, access lists).</summary>
    private sealed record Caller(Guid MembershipId, bool AllSources);

    private sealed record SourceRow(string Alias, string SecretReference, string ServerName, string DatabaseName, bool Enabled, string? ImportSecretReference,
        string? DisplayName, string? Description, string? LastTestStatus, DateTime? LastTestedAt, bool CanManage);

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
        command.Parameters.Add("@DrpIssuer", SqlDbType.NVarChar, 256).Value = (object?)drpIssuer ?? DBNull.Value;
        return command;
    }

    private async Task<T> Transaction<T>(RequestContext context, bool allSources, Func<SqlConnection, SqlTransaction, Caller, Task<T>> action, CancellationToken ct)
    {
        Identity(context);
        try
        {
            await using var connection = await factory.OpenAsync(ct);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var caller = await Authorize(connection, transaction, context, ct);
            if (allSources && !caller.AllSources) throw Hidden();
            var result = await action(connection, transaction, caller);
            await transaction.CommitAsync(ct);
            return result;
        }
        catch (SqlException e) when (e.Number is 2601 or 2627) { throw Conflict("source_conflict", "This alias, secret reference or database is already registered."); }
        catch (SqlException e) when (e.Number == 1205) { throw Conflict("write_conflict", "The data source changed. Reload and try again."); }
        catch (SqlException) { throw Unavailable(); }
    }

    // Every route needs CanDiscover. Which sources the caller sees and manages comes from drp.EffectiveDataSourceGrants (ADR-031).
    private async Task<Caller> Authorize(SqlConnection connection, SqlTransaction transaction, RequestContext c, CancellationToken ct)
    {
        const string sql = """
            SELECT p.CanDiscover,p.CanManageSources,m.MembershipId
            FROM drp.EffectiveMembershipCapabilities p
            JOIN drp.Memberships m WITH(UPDLOCK,HOLDLOCK) ON m.TenantId=p.TenantId AND m.AppId=p.AppId AND m.MembershipId=p.MembershipId AND m.IsEnabled=1
            JOIN drp.ApplicationTenants e WITH(UPDLOCK,HOLDLOCK) ON e.TenantId=m.TenantId AND e.AppId=m.AppId AND e.IsEnabled=1
            JOIN drp.Tenants t WITH(UPDLOCK,HOLDLOCK) ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications a WITH(UPDLOCK,HOLDLOCK) ON a.AppId=m.AppId AND a.IsEnabled=1
            WHERE p.TenantId=@TenantId AND p.AppId=@AppId AND m.Issuer=@Issuer AND m.Subject=@Subject
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
              AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
            """;
        await using var command = Command(connection, transaction, c, sql);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct) || !reader.GetBoolean(0)) throw Hidden();
        var caller = new Caller(reader.GetGuid(2), reader.GetBoolean(1));
        if (await reader.ReadAsync(ct)) throw Hidden();
        return caller;
    }

    private const string SourceColumns = "s.Alias,s.SecretReference,s.ServerName,s.DatabaseName,s.IsEnabled,s.ImportSecretReference,s.DisplayName,s.Description,s.LastTestStatus,s.LastTestedAt,g.CanManage";

    private static SourceRow ReadSource(SqlDataReader reader) => new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4),
        reader.IsDBNull(5) ? null : reader.GetString(5), reader.IsDBNull(6) ? null : reader.GetString(6), reader.IsDBNull(7) ? null : reader.GetString(7),
        reader.IsDBNull(8) ? null : reader.GetString(8), reader.IsDBNull(9) ? null : reader.GetDateTime(9), reader.GetBoolean(10));

    private static SqlCommand WithCaller(SqlCommand command, Caller caller)
    {
        command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = caller.MembershipId;
        return command;
    }

    /// <summary>A source the caller reaches with at least <paramref name="need"/>; anything less looks like an unknown alias.</summary>
    private async Task<SourceRow> Source(SqlConnection connection, SqlTransaction transaction, RequestContext c, Caller caller, string alias, Need need, CancellationToken ct, bool lockRow = false)
    {
        if (need == Need.All && !caller.AllSources) throw Hidden();
        await using var command = WithCaller(Command(connection, transaction, c, $"""
            SELECT {SourceColumns}
            FROM drp.TenantDataSources s {(lockRow ? "WITH(UPDLOCK,HOLDLOCK)" : "")}
            JOIN drp.EffectiveDataSourceGrants g ON g.TenantId=s.TenantId AND g.Alias=s.Alias AND g.AppId=@AppId AND g.MembershipId=@MembershipId
            WHERE s.TenantId=@TenantId AND s.Alias=@Alias AND DATALENGTH(s.Alias)=DATALENGTH(@Alias)
            """), caller);
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw Hidden();
        var row = ReadSource(reader);
        if (need == Need.Manage && !row.CanManage) throw Hidden();
        return row;
    }

    private static DatasetSource Descriptor(RequestContext c, SourceRow source, string schemaName = "", string objectName = "") =>
        new(c.TenantId, "", 0, source.Alias, source.SecretReference, source.ServerName, source.DatabaseName, schemaName, objectName, new Dictionary<string, string>(), c.AppId);

    private async Task<string> Credential(string reference, CancellationToken ct)
    {
        try { await secrets.ResolveAsync(reference, ct); return "configured"; }
        catch (PlatformException) { return "missing"; }
    }

    private static DateTimeOffset Utc(DateTime value) => new(DateTime.SpecifyKind(value, DateTimeKind.Utc));

    private async Task<DataSourceSummary> Summary(SqlConnection connection, SqlTransaction transaction, RequestContext c, Caller caller, SourceRow source, CancellationToken ct)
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
        var lastTest = source.LastTestStatus is "healthy" or "unavailable" && source.LastTestedAt is DateTime tested ? new DataSourceLastTest(source.LastTestStatus, Utc(tested)) : null;
        var access = caller.AllSources ? "all" : source.CanManage ? "manage" : "use";
        return new DataSourceSummary(source.Alias, "sqlServer", source.ServerName, source.DatabaseName, source.Enabled,
            await Credential(source.SecretReference, ct), source.ImportSecretReference is not null, views, datasets,
            source.DisplayName, source.Description, lastTest, access);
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

    public Task<IReadOnlyList<DataSourceSummary>> ListAsync(RequestContext context, CancellationToken ct) => Transaction<IReadOnlyList<DataSourceSummary>>(context, false, async (connection, transaction, caller) =>
    {
        var rows = new List<SourceRow>();
        await using (var command = WithCaller(Command(connection, transaction, context, $"""
            SELECT TOP({MaxSources + 1}) {SourceColumns}
            FROM drp.TenantDataSources s
            JOIN drp.EffectiveDataSourceGrants g ON g.TenantId=s.TenantId AND g.Alias=s.Alias AND g.AppId=@AppId AND g.MembershipId=@MembershipId
            WHERE s.TenantId=@TenantId ORDER BY s.Alias
            """), caller))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
            {
                if (rows.Count >= MaxSources) throw Unavailable();
                var row = ReadSource(reader);
                // Legacy aliases that do not fit the API alias shape cannot be addressed by path, so they are not listed.
                if (DataSourceRules.IsAlias(row.Alias) && Bounded(row.ServerName, 256) && Bounded(row.DatabaseName, 128)) rows.Add(row);
            }
        var result = new List<DataSourceSummary>(rows.Count);
        foreach (var row in rows) result.Add(await Summary(connection, transaction, context, caller, row, ct));
        return result;
    }, ct);

    public Task<DataSourceDetails> GetAsync(RequestContext context, string alias, CancellationToken ct) => Transaction(context, false, async (connection, transaction, caller) =>
    {
        var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Use, ct);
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
        var summary = await Summary(connection, transaction, context, caller, source, ct);
        return new DataSourceDetails(summary, views.Select(view => new DataSourceView(view.Id.ToString("D"), view.Name, view.Schema, view.Object,
            view.Type, view.Excel ? "excelSnapshot" : "view", datasets[view.Id])).ToArray());
    }, ct);

    public Task<DataSourceTestResult> TestAsync(RequestContext context, string alias, CancellationToken ct) => Transaction(context, false, async (connection, transaction, caller) =>
    {
        var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct, lockRow: true);
        var checkedAt = DateTime.UtcNow;
        checkedAt = new DateTime(checkedAt.Ticks - checkedAt.Ticks % TimeSpan.TicksPerSecond, DateTimeKind.Utc);
        DataSourceTestResult result;
        try
        {
            await using var opened = await sourceConnections.OpenAsync(Descriptor(context, source), ct);
            result = new DataSourceTestResult("healthy", Utc(checkedAt), $"Connected to {source.DatabaseName} with read intent.");
        }
        catch (PlatformException)
        {
            // Never echo driver messages: they can contain server internals.
            result = new DataSourceTestResult("unavailable", Utc(checkedAt),
                "The source could not be reached with its server-side credential, or the connected database does not match this registration. Ask your platform operator to check the secret reference.");
        }
        // ADR-031: the list shows the last result; it is not audited (tests change nothing).
        await using (var update = Command(connection, transaction, context, "UPDATE drp.TenantDataSources SET LastTestStatus=@Status,LastTestedAt=@TestedAt WHERE TenantId=@TenantId AND Alias=@Alias"))
        {
            update.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
            update.Parameters.Add("@Status", SqlDbType.NVarChar, 16).Value = result.Status;
            update.Parameters.Add("@TestedAt", SqlDbType.DateTime2).Value = checkedAt;
            if (await update.ExecuteNonQueryAsync(ct) != 1) throw Hidden();
        }
        return result;
    }, ct);

    public Task<IReadOnlyList<SourceSecretReference>> ListSecretReferencesAsync(RequestContext context, CancellationToken ct) => Transaction<IReadOnlyList<SourceSecretReference>>(context, true, async (connection, transaction, _) =>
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
            var settings = ConnectionSafety.Parse(secret, allowInsecureDevelopment, factory.AllowUnverifiedCertificate);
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

    private static bool SameTarget((string Server, string Database) target, string server, string database) =>
        string.Equals(target.Server, server, StringComparison.OrdinalIgnoreCase) && string.Equals(target.Database, database, StringComparison.OrdinalIgnoreCase);

    public Task<DataSourceSummary> RegisterAsync(RequestContext context, RegisterDataSourceRequest request, CancellationToken ct)
    {
        DataSourceRules.Registration(request);
        var assignments = currentAssignments();
        if (!assignments.IsAssigned(context.TenantId, request.SecretReference)
            || request.ImportSecretReference is not null && !assignments.IsAssigned(context.TenantId, request.ImportSecretReference))
            throw DataSourceRules.Invalid("Choose a secret reference assigned to this workspace.");
        var displayName = DataSourceRules.NormalizedDisplayName(request.DisplayName);
        var description = DataSourceRules.NormalizedDescription(request.Description);
        return Transaction(context, true, async (connection, transaction, caller) =>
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
                INSERT drp.TenantDataSources(TenantId,Alias,SecretReference,ServerName,DatabaseName,IsEnabled,ImportSecretReference,DisplayName,Description)
                VALUES(@TenantId,@Alias,@SecretReference,@ServerName,@DatabaseName,1,@ImportSecretReference,@DisplayName,@Description)
                """))
            {
                insert.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = request.Alias;
                insert.Parameters.Add("@SecretReference", SqlDbType.NVarChar, 200).Value = request.SecretReference;
                insert.Parameters.Add("@ServerName", SqlDbType.NVarChar, 256).Value = server;
                insert.Parameters.Add("@DatabaseName", SqlDbType.NVarChar, 128).Value = database;
                insert.Parameters.Add("@ImportSecretReference", SqlDbType.NVarChar, 200).Value = request.ImportSecretReference is null ? DBNull.Value : request.ImportSecretReference;
                insert.Parameters.Add("@DisplayName", SqlDbType.NVarChar, 100).Value = (object?)displayName ?? DBNull.Value;
                insert.Parameters.Add("@Description", SqlDbType.NVarChar, 500).Value = (object?)description ?? DBNull.Value;
                await insert.ExecuteNonQueryAsync(ct);
            }
            await Audit(connection, transaction, context, "source.register", request.Alias, null, ct);
            return await Summary(connection, transaction, context, caller, new SourceRow(request.Alias, request.SecretReference, server, database, true, request.ImportSecretReference,
                displayName, description, null, null, true), ct);
        }, ct);
    }

    public Task<DataSourceSummary> UpdateAsync(RequestContext context, string alias, UpdateDataSourceRequest request, CancellationToken ct)
    {
        DataSourceRules.Update(request);
        var assignments = currentAssignments();
        if (request.SecretReference is not null && !assignments.IsAssigned(context.TenantId, request.SecretReference)
            || request.ImportSecretReference is not null && !assignments.IsAssigned(context.TenantId, request.ImportSecretReference))
            throw DataSourceRules.Invalid("Choose a secret reference assigned to this workspace.");
        return Transaction(context, false, async (connection, transaction, caller) =>
        {
            var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct, lockRow: true);
            var next = source;
            var changed = new List<string>();
            if (request.DisplayName is not null && DataSourceRules.NormalizedDisplayName(request.DisplayName) is var name && name != source.DisplayName)
            { next = next with { DisplayName = name }; changed.Add("displayName"); }
            if (request.Description is not null && DataSourceRules.NormalizedDescription(request.Description) is var text && text != source.Description)
            { next = next with { Description = text }; changed.Add("description"); }
            // ADR-031: a credential can rotate, the target cannot. Nothing about either target is returned.
            const string targetChanged = "The new credential reference points to another server or database. Register a new data source for a different target.";
            if (request.SecretReference is not null && request.SecretReference != source.SecretReference)
            {
                if (!SameTarget(await Target(request.SecretReference, ct), source.ServerName, source.DatabaseName)) throw Conflict("source_target_changed", targetChanged);
                next = next with { SecretReference = request.SecretReference }; changed.Add("secretReference");
            }
            if (request.ImportSecretReference is not null && request.ImportSecretReference != source.ImportSecretReference)
            {
                if (!SameTarget(await Target(request.ImportSecretReference, ct), source.ServerName, source.DatabaseName)) throw Conflict("source_target_changed", targetChanged);
                next = next with { ImportSecretReference = request.ImportSecretReference }; changed.Add("importSecretReference");
            }
            if (request.Enabled is bool enabled) next = next with { Enabled = enabled };
            if (changed.Count == 0 && next.Enabled == source.Enabled) return await Summary(connection, transaction, context, caller, source, ct);
            await using (var update = Command(connection, transaction, context, """
                UPDATE drp.TenantDataSources SET DisplayName=@DisplayName,Description=@Description,SecretReference=@SecretReference,ImportSecretReference=@ImportSecretReference,IsEnabled=@Enabled
                WHERE TenantId=@TenantId AND Alias=@Alias
                """))
            {
                update.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
                update.Parameters.Add("@DisplayName", SqlDbType.NVarChar, 100).Value = (object?)next.DisplayName ?? DBNull.Value;
                update.Parameters.Add("@Description", SqlDbType.NVarChar, 500).Value = (object?)next.Description ?? DBNull.Value;
                update.Parameters.Add("@SecretReference", SqlDbType.NVarChar, 200).Value = next.SecretReference;
                update.Parameters.Add("@ImportSecretReference", SqlDbType.NVarChar, 200).Value = (object?)next.ImportSecretReference ?? DBNull.Value;
                update.Parameters.Add("@Enabled", SqlDbType.Bit).Value = next.Enabled;
                if (await update.ExecuteNonQueryAsync(ct) != 1) throw Hidden();
            }
            // Field names only: never the references or their values.
            if (changed.Count > 0) await Audit(connection, transaction, context, "source.update", source.Alias, string.Join(",", changed), ct);
            if (next.Enabled != source.Enabled) await Audit(connection, transaction, context, next.Enabled ? "source.enable" : "source.disable", source.Alias, null, ct);
            return await Summary(connection, transaction, context, caller, next, ct);
        }, ct);
    }

    private sealed record Engineer(Guid UserId, Guid MembershipId, string LoginName, string DisplayName, bool AllSources);

    /// <summary>ADR-031: DRP users of this workspace with Data Engineer discovery; never API clients or other tenants.</summary>
    private async Task<IReadOnlyList<Engineer>> Engineers(SqlConnection connection, SqlTransaction transaction, RequestContext context, CancellationToken ct)
    {
        var result = new List<Engineer>();
        if (drpIssuer is null) return result;
        await using var command = Command(connection, transaction, context, $"""
            SELECT TOP({MaxPeople + 1}) u.UserId,m.MembershipId,u.LoginName,u.DisplayName,p.CanManageSources
            FROM drp.Memberships m
            JOIN drp.Users u ON u.UserId=TRY_CONVERT(uniqueidentifier,m.Subject) AND u.IsEnabled=1
            JOIN drp.EffectiveMembershipCapabilities p ON p.TenantId=m.TenantId AND p.AppId=m.AppId AND p.MembershipId=m.MembershipId AND p.CanDiscover=1
            WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@DrpIssuer AND m.IsEnabled=1
              AND NOT EXISTS(SELECT 1 FROM drp.ApiClients c WHERE c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId)
            ORDER BY u.DisplayName,u.LoginName
            """);
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            if (result.Count >= MaxPeople) throw Unavailable();
            result.Add(new Engineer(reader.GetGuid(0), reader.GetGuid(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4)));
        }
        return result;
    }

    private sealed record GrantRow(Guid MembershipId, Guid? UserId, string? LoginName, string? DisplayName, bool CanManage);

    private async Task<IReadOnlyList<GrantRow>> Grants(SqlConnection connection, SqlTransaction transaction, RequestContext context, string alias, CancellationToken ct)
    {
        var result = new List<GrantRow>();
        await using var command = Command(connection, transaction, context, $"""
            SELECT TOP({MaxPeople + 1}) g.MembershipId,u.UserId,u.LoginName,u.DisplayName,g.CanManage
            FROM drp.DataSourceGrants g WITH(UPDLOCK,HOLDLOCK)
            JOIN drp.Memberships m ON m.TenantId=g.TenantId AND m.AppId=g.AppId AND m.MembershipId=g.MembershipId
            LEFT JOIN drp.Users u ON m.Issuer=@DrpIssuer AND u.UserId=TRY_CONVERT(uniqueidentifier,m.Subject)
            WHERE g.TenantId=@TenantId AND g.AppId=@AppId AND g.Alias=@Alias
            ORDER BY u.DisplayName,u.LoginName,g.MembershipId
            """);
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            if (result.Count >= MaxPeople) throw Unavailable();
            result.Add(new GrantRow(reader.GetGuid(0), reader.IsDBNull(1) ? null : reader.GetGuid(1), reader.IsDBNull(2) ? null : reader.GetString(2),
                reader.IsDBNull(3) ? null : reader.GetString(3), reader.GetBoolean(4)));
        }
        return result;
    }

    private static string Clip(string value, int max) => value.Length > max ? value[..max] : value;

    private async Task<DataSourceAccess> Access(SqlConnection connection, SqlTransaction transaction, RequestContext context, string alias, CancellationToken ct)
    {
        var grants = await Grants(connection, transaction, context, alias, ct);
        var engineers = await Engineers(connection, transaction, context, ct);
        var granted = grants.Select(grant => grant.MembershipId).ToHashSet();
        // ADR-031: groups get source access on the Groups page; listed here read-only.
        var groups = new List<DataSourceGroupGrant>();
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP(200) g.GroupId,g.Name,s.CanManage FROM drp.GroupDataSourceGrants s
            JOIN drp.UserGroups g ON g.TenantId=s.TenantId AND g.AppId=s.AppId AND g.GroupId=s.GroupId
            WHERE s.TenantId=@TenantId AND s.AppId=@AppId AND s.Alias=@Alias ORDER BY g.Name
            """))
        {
            command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct)) groups.Add(new(reader.GetGuid(0).ToString("D"), Clip(reader.GetString(1), 100), reader.GetBoolean(2) ? "manage" : "use"));
        }
        // Rows whose membership is not a DRP user (none are written by the API) are not listed.
        return new DataSourceAccess(
            grants.Where(grant => grant.UserId is not null).Select(grant => new DataSourceGrant(SqlIdentityService.Subject(grant.UserId!.Value), Clip(grant.LoginName!, 100), Clip(grant.DisplayName!, 200), grant.CanManage ? "manage" : "use")).ToArray(),
            engineers.Where(engineer => engineer.AllSources).Select(Person).ToArray(),
            engineers.Where(engineer => !engineer.AllSources && !granted.Contains(engineer.MembershipId)).Select(Person).ToArray(),
            groups);
    }

    private static DataSourcePerson Person(Engineer engineer) => new(SqlIdentityService.Subject(engineer.UserId), Clip(engineer.LoginName, 100), Clip(engineer.DisplayName, 200));

    public Task<DataSourceAccess> GetAccessAsync(RequestContext context, string alias, CancellationToken ct) => Transaction(context, true, async (connection, transaction, caller) =>
    {
        var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.All, ct);
        return await Access(connection, transaction, context, source.Alias, ct);
    }, ct);

    public Task<DataSourceAccess> SetAccessAsync(RequestContext context, string alias, UpdateDataSourceAccessRequest request, CancellationToken ct)
    {
        var wanted = DataSourceRules.Access(request);
        return Transaction(context, true, async (connection, transaction, caller) =>
        {
            var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.All, ct, lockRow: true);
            var engineers = (await Engineers(connection, transaction, context, ct)).ToDictionary(engineer => engineer.UserId);
            var target = new Dictionary<Guid, bool>();
            foreach (var (userId, manage) in wanted)
            {
                if (!engineers.TryGetValue(userId, out var engineer)) throw DataSourceRules.Invalid("Choose Data Engineers of this workspace.");
                target[engineer.MembershipId] = manage;
            }
            // Only DRP users are listed, so only their grants are replaced; other rows stay as they are.
            var current = (await Grants(connection, transaction, context, source.Alias, ct)).Where(grant => grant.UserId is not null)
                .ToDictionary(grant => grant.MembershipId, grant => grant.CanManage);
            int added = 0, changed = 0, removed = 0;
            foreach (var (membership, manage) in current)
            {
                if (target.TryGetValue(membership, out var wantedManage) && wantedManage == manage) continue;
                var statement = target.ContainsKey(membership)
                    ? "UPDATE drp.DataSourceGrants SET CanManage=@CanManage,GrantedBy=@Subject,GrantedAt=SYSUTCDATETIME() WHERE TenantId=@TenantId AND AppId=@AppId AND Alias=@Alias AND MembershipId=@MembershipId"
                    : "DELETE drp.DataSourceGrants WHERE TenantId=@TenantId AND AppId=@AppId AND Alias=@Alias AND MembershipId=@MembershipId";
                await using var command = Command(connection, transaction, context, statement);
                command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
                command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
                command.Parameters.Add("@CanManage", SqlDbType.Bit).Value = target.TryGetValue(membership, out var value) && value;
                await command.ExecuteNonQueryAsync(ct);
                if (target.ContainsKey(membership)) changed++; else removed++;
            }
            foreach (var (membership, manage) in target.Where(item => !current.ContainsKey(item.Key)))
            {
                await using var command = Command(connection, transaction, context,
                    "INSERT drp.DataSourceGrants(TenantId,AppId,Alias,MembershipId,CanManage,GrantedBy) VALUES(@TenantId,@AppId,@Alias,@MembershipId,@CanManage,@Subject)");
                command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
                command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
                command.Parameters.Add("@CanManage", SqlDbType.Bit).Value = manage;
                await command.ExecuteNonQueryAsync(ct);
                added++;
            }
            if (added + changed + removed > 0)
                await Audit(connection, transaction, context, "source.access", source.Alias, $"{added} added, {changed} changed, {removed} removed", ct);
            return await Access(connection, transaction, context, source.Alias, ct);
        }, ct);
    }

    public Task<IReadOnlyList<DataSourceActivity>> ListActivityAsync(RequestContext context, string alias, CancellationToken ct) => Transaction<IReadOnlyList<DataSourceActivity>>(context, false, async (connection, transaction, caller) =>
    {
        var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct);
        // The actor is shown by display name, and only for DRP users of this workspace.
        await using var command = Command(connection, transaction, context, $"""
            SELECT TOP({MaxActivity}) a.OccurredAt,a.Action,u.DisplayName,a.Detail
            FROM drp.DataSourceAdminAudit a
            LEFT JOIN drp.Users u ON u.UserId=TRY_CONVERT(uniqueidentifier,a.Subject)
              AND EXISTS(SELECT 1 FROM drp.Memberships m WHERE m.TenantId=a.TenantId AND m.AppId=a.AppId AND m.Issuer=@DrpIssuer AND m.Subject=a.Subject)
            WHERE a.TenantId=@TenantId AND a.AppId=@AppId AND a.Alias=@Alias
            ORDER BY a.OccurredAt DESC,a.AuditId
            """);
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = source.Alias;
        var result = new List<DataSourceActivity>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            var action = reader.GetString(1);
            if (!DataSourceRules.IsAuditAction(action)) continue;
            result.Add(new DataSourceActivity(Utc(reader.GetDateTime(0)), action, reader.IsDBNull(2) ? null : Clip(reader.GetString(2), 200), reader.IsDBNull(3) ? null : Clip(reader.GetString(3), 300)));
        }
        return result;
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

    public Task<IReadOnlyList<ViewCandidate>> ListViewCandidatesAsync(RequestContext context, string alias, ViewCandidateSearch? search, CancellationToken ct) => Transaction<IReadOnlyList<ViewCandidate>>(context, false, async (connection, transaction, caller) =>
    {
        var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct);
        if (!source.Enabled) throw DataSourceRules.Invalid("Enable the data source before browsing its views.");
        var approved = await Approved(connection, transaction, context, source.Alias, ct);
        var result = new List<ViewCandidate>();
        try
        {
            await using var tenant = await sourceConnections.OpenAsync(Descriptor(context, source), ct);
            // ADR-023: names, column counts and parameter names of non-system views, tables and procedures
            // that the reader login can already SELECT or EXECUTE; never row data or definitions.
            // Procedures are not executed: their columns come from the result-set description. Describing a procedure
            // compiles it (about 10 ms each), so the filtered, capped list is chosen first and only its rows are described.
            await using var command = new SqlCommand("""
                SET NOCOUNT ON;
                DECLARE @c TABLE(object_id int NOT NULL PRIMARY KEY, schema_name sysname NOT NULL, name sysname NOT NULL, type char(2) NOT NULL);
                INSERT @c(object_id,schema_name,name,type)
                SELECT x.object_id,x.schema_name,x.name,x.type FROM (
                  -- At most @PerType per object type, so many tables cannot hide views or procedures.
                  SELECT o.object_id,SCHEMA_NAME(o.schema_id) AS schema_name,o.name,o.type,ROW_NUMBER() OVER(PARTITION BY o.type ORDER BY SCHEMA_NAME(o.schema_id),o.name) AS n
                  FROM sys.objects o
                  WHERE o.type IN(N'V',N'U',N'P') AND o.is_ms_shipped=0
                    AND (@Type IS NULL OR o.type=@Type)
                    AND (@Pattern IS NULL OR SCHEMA_NAME(o.schema_id)+N'.'+o.name LIKE @Pattern ESCAPE N'\')
                    AND SCHEMA_NAME(o.schema_id) NOT IN (N'sys',N'INFORMATION_SCHEMA',N'reporting_import',N'reporting_cache',N'drp',N'guest')
                    AND HAS_PERMS_BY_NAME(QUOTENAME(SCHEMA_NAME(o.schema_id))+N'.'+QUOTENAME(o.name),N'OBJECT',CASE WHEN o.type=N'P' THEN N'EXECUTE' ELSE N'SELECT' END)=1
                    -- Procedures that can never be approved (OUTPUT, table-valued or unsupported parameter types, too many parameters)
                    -- do not take a place under the cap. CandidateParameters below stays the final check.
                    AND (o.type<>N'P' OR NOT EXISTS(SELECT 1 FROM sys.parameters p WHERE p.object_id=o.object_id AND p.parameter_id>0
                      AND (p.is_output=1 OR p.is_readonly=1 OR TYPE_NAME(p.system_type_id) NOT IN (SELECT value FROM STRING_SPLIT(@ParameterTypes,N',')))))
                    AND (o.type<>N'P' OR (SELECT COUNT(*) FROM sys.parameters p WHERE p.object_id=o.object_id AND p.parameter_id>0)<=@MaxParameters)
                ) x
                WHERE x.n<=@PerType;
                SELECT c.schema_name,c.name,c.type,
                  CASE WHEN c.type=N'P' THEN (SELECT COUNT(*) FROM sys.dm_exec_describe_first_result_set_for_object(c.object_id,0) d WHERE d.error_number IS NULL AND ISNULL(d.is_hidden,0)=0)
                       ELSE (SELECT COUNT(*) FROM sys.columns col WHERE col.object_id=c.object_id) END,
                  CASE WHEN c.type=N'P' THEN (SELECT TOP(21) p.name AS n,TYPE_NAME(p.system_type_id) AS t,p.is_output AS o,p.is_readonly AS r FROM sys.parameters p WHERE p.object_id=c.object_id AND p.parameter_id>0 ORDER BY p.parameter_id FOR JSON PATH) END
                FROM @c c
                ORDER BY c.schema_name,c.name;
                """, tenant) { CommandTimeout = factory.CommandTimeoutSeconds };
            command.Parameters.Add("@Type", SqlDbType.NVarChar, 2).Value = search?.ObjectType switch
            {
                null => DBNull.Value,
                SourceObjectTypes.View => "V",
                SourceObjectTypes.Table => "U",
                _ => "P"
            };
            command.Parameters.Add("@Pattern", SqlDbType.NVarChar, 2 * DataSourceRules.MaxCandidateSearchText + 2).Value = search?.Text is { } text ? "%" + LikeEscape(text) + "%" : DBNull.Value;
            command.Parameters.Add("@PerType", SqlDbType.Int).Value = search is null ? MaxCandidates : DataSourceRules.MaxCandidateSearchResults;
            command.Parameters.Add("@MaxParameters", SqlDbType.Int).Value = DataSourceRules.MaxProcedureParameters;
            command.Parameters.Add("@ParameterTypes", SqlDbType.NVarChar, 400).Value = string.Join(',', SqlDatasetSchemaInspector.ParameterSqlTypes);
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

    /// <summary>Escapes LIKE wildcards with the backslash the candidate query declares as its ESCAPE character.</summary>
    private static string LikeEscape(string text) => text.Replace("\\", "\\\\").Replace("%", "\\%").Replace("_", "\\_").Replace("[", "\\[");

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

    /// <summary>
    /// Approval's inspection, shared with the ADR-035 parameter edit. Reuses the dataset authoring inspector: at most 200 columns,
    /// supported types only. A procedure is described from metadata; if SQL Server cannot describe it, it runs once in a
    /// rolled-back transaction (ADR-023 amendment). The values must name exactly the procedure's parameters and parse by their SQL types.
    /// Returns the stored forms of <c>ProcedureParametersJson</c> and <c>ProcedureResultJson</c> (null when not applicable).
    /// </summary>
    private async Task<(string? ArgumentsJson, string? ResultJson)> Capture(RequestContext context, SourceRow source, string schemaName, string objectName,
        string objectType, IReadOnlyList<ProcedureArgument>? arguments, CancellationToken ct)
    {
        var target = Descriptor(context, source, schemaName, objectName) with { ObjectType = objectType, ProcedureArguments = arguments };
        var inspection = await schema.InspectAsync(target, ct, allowCapture: objectType == SourceObjectTypes.Procedure);
        if (arguments is not null) SqlProcedureSource.Bind(inspection.Parameters ?? [], arguments);
        return (arguments is null ? null : SqlProcedureSource.SerializeArguments(arguments),
            inspection.ResultCaptured ? SqlProcedureSource.SerializeColumns(inspection.Columns) : null);
    }

    public Task<ApprovedViewSummary> RegisterViewAsync(RequestContext context, string alias, RegisterApprovedViewRequest request, CancellationToken ct)
    {
        var objectType = DataSourceRules.ViewRegistration(request);
        return Transaction(context, false, async (connection, transaction, caller) =>
        {
            var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct);
            if (!source.Enabled) throw DataSourceRules.Invalid("Enable the data source before approving its views.");
            // A procedure may be approved more than once with different fixed parameter values.
            if (objectType != SourceObjectTypes.Procedure && (await Approved(connection, transaction, context, source.Alias, ct)).Contains((request.SchemaName, request.ObjectName)))
                throw Conflict("view_already_approved", "This object is already approved for this workspace.");
            var arguments = objectType == SourceObjectTypes.Procedure ? request.Parameters ?? [] : null;
            var (argumentsJson, resultJson) = await Capture(context, source, request.SchemaName, request.ObjectName, objectType, arguments, ct);
            var id = Guid.NewGuid();
            await using (var insert = Command(connection, transaction, context, """
                INSERT drp.ApprovedViews(TenantId,AppId,ApprovedViewId,SourceAlias,Name,SchemaName,ObjectName,IsEnabled,ObjectKind,ProcedureParametersJson,ProcedureResultJson)
                VALUES(@TenantId,@AppId,@Id,@Alias,@Name,@SchemaName,@ObjectName,1,@ObjectKind,@Arguments,@Result)
                """))
            {
                insert.Parameters.Add("@ObjectKind", SqlDbType.NVarChar, 16).Value = SourceObjectTypes.ToMetadata(objectType);
                insert.Parameters.Add("@Arguments", SqlDbType.NVarChar, 4000).Value = (object?)argumentsJson ?? DBNull.Value;
                insert.Parameters.Add("@Result", SqlDbType.NVarChar, -1).Value = (object?)resultJson ?? DBNull.Value;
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
