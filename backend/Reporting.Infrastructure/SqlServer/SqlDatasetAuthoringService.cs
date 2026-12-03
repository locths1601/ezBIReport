using System.Data;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>DE-only, approved-view authoring. No customer SQL and no business-row queries.</summary>
public sealed partial class SqlDatasetAuthoringService(SqlMetadataConnectionFactory factory, IConnectionSecretProvider secrets, bool allowInsecureDevelopment = false) : IAdminDatasetService
{
    private readonly SqlDatasetSchemaInspector schema = new(factory, secrets, allowInsecureDevelopment);
    [GeneratedRegex("\\A[A-Za-z][A-Za-z0-9_.-]{0,199}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex LogicalId();
    [GeneratedRegex("\\Ac[1-9][0-9]{0,10}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex SourceFieldId();
    [GeneratedRegex("\\Av_[0-9a-f]{32}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex ExcelSnapshotViewName();
    private static PlatformException Hidden() => new(404, "not_found", "Resource not found.");
    private static PlatformException Invalid(string message = "Dataset draft is invalid.") => new(400, "invalid_draft", message);
    private static PlatformException Conflict(string code = "revision_conflict") => new(409, code, "Dataset draft has changed. Reload and validate again.");
    private static PlatformException Unavailable() => new(503, "metadata_unavailable", "Reporting metadata is unavailable.");
    private static Guid ParseId(string id) => Guid.TryParseExact(id, "D", out var parsed) ? parsed : throw Hidden();
    private static bool Bounded(string? value, int max) => value is not null && value.Length <= max && !value.Any(char.IsControl);
    private static string Json<T>(T value) => JsonSerializer.Serialize(value, ContractJson.CreateOptions());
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
    private async Task<T> Transaction<T>(RequestContext context, Func<SqlConnection, SqlTransaction, Task<T>> action, CancellationToken ct)
    {
        Identity(context);
        try
        {
            await using var connection = await factory.OpenAsync(ct);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            var result = await action(connection, transaction);
            await transaction.CommitAsync(ct);
            return result;
        }
        catch (SqlException e) when (e.Number is 1205 or 2601 or 2627) { throw Conflict("write_conflict"); }
        catch (SqlException) { throw Unavailable(); }
        catch (JsonException) { throw Unavailable(); }
    }
    private async Task Authorize(SqlConnection connection, SqlTransaction transaction, RequestContext c, bool discover, bool manage, bool publish, CancellationToken ct)
    {
        const string sql = """
            SELECT p.CanDiscover,p.CanManage,p.CanPublish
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
        if (!await reader.ReadAsync(ct) || discover && !reader.GetBoolean(0) || manage && !reader.GetBoolean(1) || publish && !reader.GetBoolean(2)) throw Hidden();
        if (await reader.ReadAsync(ct)) throw Hidden();
    }

    // ADR-031: an approved object is usable only when the caller has Use (or Manage) on its data source:
    // a direct grant, or CanManageSources for every source (drp.EffectiveDataSourceGrants).
    private const string UsableSource = """

              AND EXISTS(SELECT 1 FROM drp.EffectiveDataSourceGrants g
                JOIN drp.Memberships cm ON cm.TenantId=g.TenantId AND cm.AppId=g.AppId AND cm.MembershipId=g.MembershipId
                WHERE g.TenantId=v.TenantId AND g.AppId=v.AppId AND g.Alias=v.SourceAlias AND cm.Issuer=@Issuer AND cm.Subject=@Subject
                  AND DATALENGTH(cm.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(cm.Subject)=DATALENGTH(@Subject))
            """;

    private sealed record Approval(Guid Id, string Name, DatasetSource Source, string AppId);
    private async Task<Approval> ApprovalById(SqlConnection connection, SqlTransaction transaction, RequestContext c, Guid id, CancellationToken ct)
    {
        const string sql = """
            SELECT v.Name,v.SourceAlias,s.SecretReference,s.ServerName,s.DatabaseName,v.SchemaName,v.ObjectName,s.ImportSecretReference,v.ObjectKind,v.ProcedureParametersJson,v.ProcedureResultJson
            FROM drp.ApprovedViews v WITH(UPDLOCK,HOLDLOCK)
            JOIN drp.TenantDataSources s WITH(UPDLOCK,HOLDLOCK) ON s.TenantId=v.TenantId AND s.Alias=v.SourceAlias AND s.IsEnabled=1
            WHERE v.TenantId=@TenantId AND v.AppId=@AppId AND v.ApprovedViewId=@Id AND v.IsEnabled=1
            """ + UsableSource;
        await using var command = Command(connection, transaction, c, sql);
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw Hidden();
        var source = new DatasetSource(c.TenantId, id.ToString("D"), 1, reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetString(4), reader.GetString(5), reader.GetString(6), new Dictionary<string, string>(), ImportSecretReference: reader.IsDBNull(7) ? null : reader.GetString(7));
        var (objectType, arguments) = SqlProcedureSource.ReadMetadata(reader.GetString(8), reader.IsDBNull(9) ? null : reader.GetString(9));
        source = source with { ObjectType = objectType, ProcedureArguments = arguments, CapturedColumns = SqlProcedureSource.ReadCapturedColumns(objectType, reader.IsDBNull(10) ? null : reader.GetString(10)) };
        if (new[] { source.SchemaName, source.ObjectName }.Any(v => !Bounded(v, 128) || string.IsNullOrWhiteSpace(v) || v != v.Trim())) throw Unavailable();
        return new(id, reader.GetString(0), source, c.AppId);
    }

    public Task<IReadOnlyList<ApprovedViewSummary>> ListViewsAsync(RequestContext context, CancellationToken ct) => Transaction<IReadOnlyList<ApprovedViewSummary>>(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, true, false, false, ct);
        await using var command = Command(connection, transaction, context, """
            SELECT TOP(1001) v.ApprovedViewId,v.Name FROM drp.ApprovedViews v
            JOIN drp.TenantDataSources s ON s.TenantId=v.TenantId AND s.Alias=v.SourceAlias AND s.IsEnabled=1
            WHERE v.TenantId=@TenantId AND v.AppId=@AppId AND v.IsEnabled=1
            """ + UsableSource + " ORDER BY v.Name,v.ApprovedViewId");
        await using var reader = await command.ExecuteReaderAsync(ct);
        var result = new List<ApprovedViewSummary>();
        while (await reader.ReadAsync(ct)) { if (result.Count >= 1000) throw Unavailable(); result.Add(new(reader.GetGuid(0).ToString("D"), reader.GetString(1))); }
        return result;
    }, ct);

    public Task<ApprovedViewDetails> GetViewAsync(RequestContext context, string id, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, true, false, false, ct);
        var approval = await ApprovalById(connection, transaction, context, ParseId(id), ct);
        var inspection = await Inspect(approval, ct);
        var importedFields = await ImportedFields(connection, transaction, context, approval.Id, ct);
        var fields = inspection.Columns.Select(column =>
        {
            var imported = importedFields?.SingleOrDefault(field => field.Id == column.Id);
            return new DiscoveredField(column.Id, imported?.Label ?? column.Name, column.DataType, column.Nullable);
        }).ToArray();
        // ADR-024: a procedure approval lists its parameters and fixed values, so authors can let viewers change them.
        var parameters = inspection.Parameters?.Select(parameter => new ApprovedViewParameter(parameter.Name, parameter.DataType,
            approval.Source.ProcedureArguments?.FirstOrDefault(item => string.Equals(item.Name, parameter.Name, StringComparison.OrdinalIgnoreCase))?.Value ?? "")).ToArray();
        return new ApprovedViewDetails(approval.Id.ToString("D"), approval.Name, fields, parameters is { Length: > 0 } ? parameters : null);
    }, ct);
    private Task<DatasetSourceInspection> Inspect(Approval approval, CancellationToken ct) => schema.InspectAsync(approval.Source, ct);

    public Task<DatasetSource> GetExcelImportSourceAsync(RequestContext context, string approvedViewId, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, true, true, false, ct);
        return (await ApprovalById(connection, transaction, context, ParseId(approvedViewId), ct)).Source;
    }, ct);

    public Task<ExcelImportResponse> RegisterExcelSnapshotAsync(
        RequestContext context, Guid sourceApprovedViewId, Guid snapshotId, string schemaName, string objectName,
        string sheetName, int headerRow, long rowCount, byte[] fileSha256, byte[] schemaHash,
        IReadOnlyList<ExcelWorkbookField> fields, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, true, true, false, ct);
        var approval = await ApprovalById(connection, transaction, context, sourceApprovedViewId, ct);
        if (schemaName != "reporting_import" || !ExcelSnapshotViewName().IsMatch(objectName)
            || sheetName.Length is 0 or > 31 || sheetName.Any(char.IsControl) || headerRow is < 1 or > 10000
            || fields.Count is < 1 or > 50 || fields.Select((field, index) => (field, index)).Any(item => item.field is null
                || item.field.Id != "c" + (item.index + 1).ToString(System.Globalization.CultureInfo.InvariantCulture)
                || string.IsNullOrWhiteSpace(item.field.Label) || item.field.Label != item.field.Label.Trim() || !Bounded(item.field.Label, 200)
                || item.field.DataType is not ("string" or "decimal" or "integer" or "date"))
            || fileSha256.Length != 32 || schemaHash.Length != 32 || rowCount < 0)
            throw Invalid("Excel import metadata is invalid.");
        // The Excel snapshot is always a view, whatever object the read source approval points at.
        var target = approval.Source with { SchemaName = schemaName, ObjectName = objectName, ObjectType = SourceObjectTypes.View, ProcedureArguments = null, CapturedColumns = null };
        var inspection = await schema.InspectAsync(target, ct);
        if (inspection.Columns.Count != fields.Count || fields.Where((field, index) => field.Id != "c" + (index + 1).ToString(System.Globalization.CultureInfo.InvariantCulture)
            || inspection.Columns[index].DataType != field.DataType || inspection.Columns[index].Nullable != field.Nullable).Any())
            throw new PlatformException(503, "import_unavailable", "The imported snapshot could not be verified through its approved read source.");
        var name = $"Excel import: {sheetName} ({snapshotId.ToString("N")[..8]})";
        await using (var command = Command(connection, transaction, context, """
            INSERT drp.ApprovedViews(TenantId,AppId,ApprovedViewId,SourceAlias,Name,SchemaName,ObjectName,IsEnabled)
                VALUES(@TenantId,@AppId,@SnapshotId,@SourceAlias,@Name,@SchemaName,@ObjectName,1);
            INSERT drp.ExcelImportSnapshots(TenantId,AppId,SnapshotId,ApprovedViewId,SourceAlias,SnapshotVersion,SheetName,HeaderRow,[RowCount],FileSha256,SchemaHash,FieldsJson,ImportedBy)
                VALUES(@TenantId,@AppId,@SnapshotId,@SnapshotId,@SourceAlias,1,@SheetName,@HeaderRow,@RowCount,@FileSha256,@SchemaHash,@FieldsJson,@Subject);
            SELECT ImportedAt FROM drp.ExcelImportSnapshots WHERE TenantId=@TenantId AND AppId=@AppId AND SnapshotId=@SnapshotId;
            """))
        {
            command.Parameters.Add("@SnapshotId", SqlDbType.UniqueIdentifier).Value = snapshotId;
            command.Parameters.Add("@SourceAlias", SqlDbType.NVarChar, 64).Value = approval.Source.SourceAlias;
            command.Parameters.Add("@Name", SqlDbType.NVarChar, 200).Value = name;
            command.Parameters.Add("@SchemaName", SqlDbType.NVarChar, 128).Value = schemaName;
            command.Parameters.Add("@ObjectName", SqlDbType.NVarChar, 128).Value = objectName;
            command.Parameters.Add("@SheetName", SqlDbType.NVarChar, 31).Value = sheetName;
            command.Parameters.Add("@HeaderRow", SqlDbType.Int).Value = headerRow;
            command.Parameters.Add("@RowCount", SqlDbType.BigInt).Value = rowCount;
            command.Parameters.Add("@FileSha256", SqlDbType.VarBinary, 32).Value = fileSha256;
            command.Parameters.Add("@SchemaHash", SqlDbType.VarBinary, 32).Value = schemaHash;
            command.Parameters.Add("@FieldsJson", SqlDbType.NVarChar, -1).Value = Json(fields);
            var importedAt = (DateTime)(await command.ExecuteScalarAsync(ct) ?? throw Unavailable());
            var details = new ApprovedViewDetails(snapshotId.ToString("D"), name,
                inspection.Columns.Select((column, index) => new DiscoveredField(column.Id, fields[index].Label, column.DataType, column.Nullable)).ToArray());
            return new ExcelImportResponse(snapshotId.ToString("D"), 1, Convert.ToHexString(fileSha256).ToLowerInvariant(),
                Convert.ToHexString(schemaHash).ToLowerInvariant(), rowCount, sheetName, new DateTimeOffset(DateTime.SpecifyKind(importedAt, DateTimeKind.Utc)), details);
        }
    }, ct);

    private async Task<ExcelWorkbookField[]?> ImportedFields(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid approvedViewId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context, "SELECT FieldsJson FROM drp.ExcelImportSnapshots WHERE TenantId=@TenantId AND AppId=@AppId AND ApprovedViewId=@Id");
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = approvedViewId;
        var value = await command.ExecuteScalarAsync(ct);
        if (value is null or DBNull) return null;
        var fields = JsonSerializer.Deserialize<ExcelWorkbookField[]>((string)value, ContractJson.CreateOptions()) ?? throw Unavailable();
        if (fields.Length is < 1 or > 50 || fields.Select((field, index) => field.Id == "c" + (index + 1).ToString(System.Globalization.CultureInfo.InvariantCulture) && Bounded(field.Label, 200)).Any(valid => !valid))
            throw Unavailable();
        return fields;
    }

    public Task<IReadOnlyList<DatasetDraftResponse>> ListDraftsAsync(RequestContext context, CancellationToken ct) => Transaction<IReadOnlyList<DatasetDraftResponse>>(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, false, true, false, ct);
        await using var command = Command(connection, transaction, context, "SELECT TOP(1001) DraftId,Revision,Status,PublishedVersion,DraftJson,DatasetId,ApprovedViewId,ValidationHash FROM drp.DatasetDrafts WHERE TenantId=@TenantId AND AppId=@AppId ORDER BY UpdatedAt DESC,DraftId");
        await using var reader = await command.ExecuteReaderAsync(ct);
        var result = new List<DatasetDraftResponse>();
        while (await reader.ReadAsync(ct)) { if (result.Count >= 1000) throw Unavailable(); result.Add(ReadDraft(reader).Response); }
        return result;
    }, ct);
    public Task<DatasetDraftResponse> GetDraftAsync(RequestContext context, string id, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, false, true, false, ct);
        return (await LoadDraft(connection, transaction, context, ParseId(id), ct)).Response;
    }, ct);
    private sealed record DraftRow(DatasetDraftResponse Response, byte[]? Hash);
    private static DraftRow ReadDraft(SqlDataReader reader)
    {
        if (reader.GetChars(4, 0, null, 0, 0) > 262144) throw Unavailable();
        var draft = JsonSerializer.Deserialize<DatasetDraftWrite>(reader.GetString(4), ContractJson.CreateOptions()) ?? throw Unavailable();
        if (draft.DatasetId != reader.GetString(5) || !Guid.TryParseExact(draft.ApprovedViewId, "D", out var approved) || approved != reader.GetGuid(6)) throw Unavailable();
        return new(new(reader.GetGuid(0).ToString("D"), reader.GetInt32(1), reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetInt32(3), draft), reader.IsDBNull(7) ? null : (byte[])reader.GetValue(7));
    }
    private async Task<DraftRow> LoadDraft(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid id, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context, "SELECT DraftId,Revision,Status,PublishedVersion,DraftJson,DatasetId,ApprovedViewId,ValidationHash FROM drp.DatasetDrafts WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND DraftId=@Id");
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw Hidden();
        return ReadDraft(reader);
    }
    private static void Shape(DatasetDraftWrite? draft)
    {
        if (draft is null || !Bounded(draft.DatasetId, 200) || !LogicalId().IsMatch(draft.DatasetId) || !Guid.TryParseExact(draft.ApprovedViewId, "D", out _) ||
            !Bounded(draft.Name, 200) || draft.Description is null || draft.Description.Length > 4000 || !Bounded(draft.Grain, 200) || draft.Fields is null || draft.Fields.Count > SqlDatasetSchemaInspector.MaxColumns) throw Invalid();
        if (draft.Parameters is { } chosen && (chosen.Count > 20 || chosen.Any(item => item is null || !DataSourceRules.IsParameterName(item.Name) || !Bounded(item.Label, 200))))
            throw Invalid("Each parameter viewers may change needs a name such as @FromDate and a label of at most 200 characters.");
        foreach (var field in draft.Fields)
            if (field is null || !Bounded(field.SourceFieldId, 12) || !SourceFieldId().IsMatch(field.SourceFieldId) || !Bounded(field.Id, 200) || field.Id.Length == 0 || !Bounded(field.Label, 200) || field.Label.Length == 0 || field.Role is not ("dimension" or "measure") || field.AllowedAggregations is null || field.AllowedAggregations.Count > 6 || field.AllowedAggregations.Distinct(StringComparer.Ordinal).Count() != field.AllowedAggregations.Count || field.AllowedAggregations.Any(a => a is null || !new[] { "sum", "avg", "min", "max", "count", "countDistinct" }.Contains(a))) throw Invalid();
    }
    private static void Validated(DatasetDraftWrite draft, DatasetSourceInspection inspection)
    {
        Shape(draft);
        if (string.IsNullOrWhiteSpace(draft.Name) || draft.Name != draft.Name.Trim() || string.IsNullOrWhiteSpace(draft.Grain) || draft.Grain != draft.Grain.Trim() || draft.Fields.Count == 0) throw Invalid("Name, grain and fields are required without surrounding whitespace before validation.");
        var ids = new HashSet<string>(StringComparer.Ordinal); var labels = new HashSet<string>(StringComparer.OrdinalIgnoreCase); var bindings = new HashSet<string>(StringComparer.Ordinal);
        foreach (var field in draft.Fields)
        {
            var source = inspection.Columns.SingleOrDefault(c => c.Id == field.SourceFieldId);
            if (source is null || field.Id.Length > 50 || !LogicalId().IsMatch(field.Id) || !ids.Add(field.Id) || string.IsNullOrWhiteSpace(field.Label) || field.Label != field.Label.Trim() || !labels.Add(field.Label) || !bindings.Add(field.SourceFieldId) || field.Role is not ("dimension" or "measure")) throw Invalid();
            if (field.AllowedAggregations.Distinct(StringComparer.Ordinal).Count() != field.AllowedAggregations.Count || field.AllowedAggregations.Any(a => source.DataType is "integer" or "decimal" ? !new[] { "sum", "avg", "min", "max", "count", "countDistinct" }.Contains(a) : a is not ("count" or "countDistinct"))) throw Invalid("Field aggregation is incompatible with its type.");
        }
        // ADR-024: only parameters of the approved procedure can be offered to viewers, each once, with a label.
        if (draft.Parameters is { Count: > 0 } chosen)
        {
            if (inspection.Parameters is null) throw Invalid("Only stored procedure datasets have parameters viewers can change.");
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase); var parameterLabels = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var item in chosen)
                // Names are spelled exactly as the procedure declares them, so the published definition reproduces this draft.
                if (!inspection.Parameters.Any(parameter => string.Equals(parameter.Name, item.Name, StringComparison.Ordinal)) || !names.Add(item.Name)
                    || string.IsNullOrWhiteSpace(item.Label) || item.Label != item.Label.Trim() || !parameterLabels.Add(item.Label))
                    throw Invalid($"Parameter {item.Name} is not a parameter of the procedure, is listed twice, or needs a unique label.");
        }
    }
    // Dataset IDs are tenant-global, whereas author permissions are app-scoped.
    // Never allow an app to take over another app's dataset or a legacy dataset
    // without authoring provenance. Legacy adoption needs an operator migration.
    private async Task AuthoringScope(SqlConnection connection, SqlTransaction transaction, RequestContext context, string datasetId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context, """
            SELECT DatasetId FROM drp.Datasets WITH(UPDLOCK,HOLDLOCK)
              WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            SELECT CASE WHEN EXISTS(
              SELECT 1 FROM drp.DatasetDrafts WITH(UPDLOCK,HOLDLOCK)
              WHERE TenantId=@TenantId AND DatasetId=@DatasetId AND AppId<>@AppId)
              OR EXISTS(
                SELECT 1 FROM drp.DatasetVersions v WITH(UPDLOCK,HOLDLOCK)
                LEFT JOIN drp.PublishedDatasetValidations p ON p.TenantId=v.TenantId AND p.DatasetId=v.DatasetId AND p.Version=v.Version
                WHERE v.TenantId=@TenantId AND v.DatasetId=@DatasetId AND (p.AppId IS NULL OR p.AppId<>@AppId))
              THEN 1 ELSE 0 END;
            """);
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct)) { }
        if (!await reader.NextResultAsync(ct) || !await reader.ReadAsync(ct) || reader.GetInt32(0) != 0) throw Hidden();
    }

    public Task<DatasetDraftResponse> CreateDraftAsync(RequestContext context, CreateDatasetDraftRequest request, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, false, true, false, ct);
        Shape(request?.Draft); var draft = request!.Draft;
        await ApprovalById(connection, transaction, context, ParseId(draft.ApprovedViewId), ct);
        await AuthoringScope(connection, transaction, context, draft.DatasetId, ct);
        await using var command = Command(connection, transaction, context, """
            IF NOT EXISTS(SELECT 1 FROM drp.Datasets WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND DatasetId=@DatasetId)
                INSERT drp.Datasets(TenantId,DatasetId,IsEnabled) VALUES(@TenantId,@DatasetId,1);
            INSERT drp.DatasetDrafts(TenantId,AppId,DraftId,DatasetId,ApprovedViewId,Revision,Status,DraftJson,CreatedBy,UpdatedBy)
                VALUES(@TenantId,@AppId,@Id,@DatasetId,@ApprovedViewId,1,N'Draft',@Json,@Subject,@Subject);
            """);
        var id = Guid.NewGuid();
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id;
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = draft.DatasetId;
        command.Parameters.Add("@ApprovedViewId", SqlDbType.UniqueIdentifier).Value = ParseId(draft.ApprovedViewId);
        command.Parameters.Add("@Json", SqlDbType.NVarChar, -1).Value = Json(draft);
        await command.ExecuteNonQueryAsync(ct);
        await Audit(connection, transaction, context, id, draft.DatasetId, 1, "draft.create", ct);
        return new DatasetDraftResponse(id.ToString("D"), 1, "Draft", null, draft);
    }, ct);

    public Task<DatasetDraftResponse> SaveDraftAsync(RequestContext context, string id, SaveDatasetDraftRequest request, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, false, true, false, ct);
        Shape(request?.Draft); var draft = request!.Draft;
        var guid = ParseId(id); var current = await LoadDraft(connection, transaction, context, guid, ct);
        if (current.Response.Revision != request.ExpectedRevision || current.Response.Status == "Published") throw Conflict();
        if (!string.Equals(current.Response.Draft.DatasetId, draft.DatasetId, StringComparison.Ordinal)) throw Invalid("Dataset identity cannot be changed.");
        await ApprovalById(connection, transaction, context, ParseId(draft.ApprovedViewId), ct);
        var next = checked(current.Response.Revision + 1);
        await using var command = Command(connection, transaction, context, "UPDATE drp.DatasetDrafts SET ApprovedViewId=@ApprovedViewId,DraftJson=@Json,Status=N'Draft',ValidationHash=NULL,Revision=@Revision,UpdatedBy=@Subject,UpdatedAt=SYSUTCDATETIME() WHERE TenantId=@TenantId AND AppId=@AppId AND DraftId=@Id");
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = guid; command.Parameters.Add("@ApprovedViewId", SqlDbType.UniqueIdentifier).Value = ParseId(draft.ApprovedViewId);
        command.Parameters.Add("@Json", SqlDbType.NVarChar, -1).Value = Json(draft); command.Parameters.Add("@Revision", SqlDbType.Int).Value = next;
        await command.ExecuteNonQueryAsync(ct); await Audit(connection, transaction, context, guid, draft.DatasetId, next, "draft.save", ct);
        return new DatasetDraftResponse(id, next, "Draft", null, draft);
    }, ct);

    public Task<DatasetDraftResponse> ValidateDraftAsync(RequestContext context, string id, ValidateDatasetDraftRequest request, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, true, true, false, ct);
        var guid = ParseId(id); var row = await LoadDraft(connection, transaction, context, guid, ct);
        if (request is null || row.Response.Revision != request.ExpectedRevision || row.Response.Status == "Published") throw Conflict();
        var approval = await ApprovalById(connection, transaction, context, ParseId(row.Response.Draft.ApprovedViewId), ct);
        var inspection = await Inspect(approval, ct); Validated(row.Response.Draft, inspection);
        var next = checked(row.Response.Revision + 1); var hash = schema.ComputeHash(approval.Id, approval.AppId, approval.Source, inspection, row.Response.Draft);
        await SetState(connection, transaction, context, guid, next, "Validated", hash, null, ct);
        await Audit(connection, transaction, context, guid, row.Response.Draft.DatasetId, next, "draft.validate", ct);
        return row.Response with { Revision = next, Status = "Validated" };
    }, ct);

    public Task<DatasetDraftResponse> PublishDraftAsync(RequestContext context, string id, PublishDatasetDraftRequest request, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await Authorize(connection, transaction, context, true, true, true, ct);
        var guid = ParseId(id); var row = await LoadDraft(connection, transaction, context, guid, ct);
        if (request is null || row.Response.Revision != request.ExpectedRevision || row.Response.Status != "Validated" || row.Hash is null) throw Conflict();
        var draft = row.Response.Draft; var approval = await ApprovalById(connection, transaction, context, ParseId(draft.ApprovedViewId), ct);
        await AuthoringScope(connection, transaction, context, draft.DatasetId, ct);
        var inspection = await Inspect(approval, ct); Validated(draft, inspection); var hash = schema.ComputeHash(approval.Id, approval.AppId, approval.Source, inspection, draft);
        if (!CryptographicOperations.FixedTimeEquals(row.Hash, hash)) throw Conflict("source_schema_changed");
        await using var command = Command(connection, transaction, context, """
            SELECT DatasetId FROM drp.Datasets WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND DatasetId=@DatasetId AND IsEnabled=1;
            SELECT COALESCE(MAX(Version),0)+1 FROM drp.DatasetVersions WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            """);
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = draft.DatasetId;
        int version;
        await using (var reader = await command.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct) || reader.GetString(0) != draft.DatasetId) throw Hidden();
            if (!await reader.NextResultAsync(ct) || !await reader.ReadAsync(ct)) throw Unavailable();
            version = reader.GetInt32(0);
        }
        var fields = draft.Fields.Select(f => new DatasetField(f.Id, f.Label, inspection.Columns.Single(c => c.Id == f.SourceFieldId).DataType, f.Role, f.AllowedAggregations, f.Filterable, f.Sortable)).ToArray();
        // ADR-024: parameters viewers may change; the value fixed at approval is the default.
        var parameters = draft.Parameters is { Count: > 0 } chosen
            ? chosen.Select(item =>
            {
                var declared = inspection.Parameters!.Single(parameter => string.Equals(parameter.Name, item.Name, StringComparison.OrdinalIgnoreCase));
                var fixedValue = approval.Source.ProcedureArguments?.FirstOrDefault(argument => string.Equals(argument.Name, declared.Name, StringComparison.OrdinalIgnoreCase))?.Value ?? "";
                return new DatasetParameter(declared.Name, item.Label, declared.DataType, fixedValue);
            }).ToArray()
            : null;
        var definition = new DatasetDefinition(1, draft.DatasetId, version, draft.Name, draft.Description, draft.Grain, fields, parameters);
        var mappings = draft.Fields.ToDictionary(f => f.Id, f => inspection.Columns.Single(c => c.Id == f.SourceFieldId).Name, StringComparer.Ordinal);
        command.CommandText = """
            INSERT drp.DatasetVersions(TenantId,DatasetId,Version,Status,DefinitionJson,SourceAlias,SchemaName,ObjectName,ColumnMappingsJson)
                VALUES(@TenantId,@DatasetId,@Version,N'Published',@Definition,@SourceAlias,@SchemaName,@ObjectName,@Mappings);
            INSERT drp.PublishedDatasetValidations(TenantId,DatasetId,Version,AppId,ApprovedViewId,SchemaHash)
                VALUES(@TenantId,@DatasetId,@Version,@AppId,@ApprovedViewId,@Hash);
            """;
        command.Parameters.Add("@Version", SqlDbType.Int).Value = version;
        command.Parameters.Add("@Definition", SqlDbType.NVarChar, -1).Value = Json(definition);
        command.Parameters.Add("@SourceAlias", SqlDbType.NVarChar, 64).Value = approval.Source.SourceAlias;
        command.Parameters.Add("@SchemaName", SqlDbType.NVarChar, 128).Value = approval.Source.SchemaName;
        command.Parameters.Add("@ObjectName", SqlDbType.NVarChar, 128).Value = approval.Source.ObjectName;
        command.Parameters.Add("@Mappings", SqlDbType.NVarChar, -1).Value = Json(mappings);
        command.Parameters.Add("@ApprovedViewId", SqlDbType.UniqueIdentifier).Value = approval.Id;
        command.Parameters.Add("@Hash", SqlDbType.VarBinary, 32).Value = hash;
        await command.ExecuteNonQueryAsync(ct);
        var next = checked(row.Response.Revision + 1);
        await SetState(connection, transaction, context, guid, next, "Published", hash, version, ct);
        await Audit(connection, transaction, context, guid, draft.DatasetId, next, "dataset.publish", ct, version);
        return row.Response with { Revision = next, Status = "Published", PublishedVersion = version };
    }, ct);

    private async Task SetState(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid id, int revision, string state, byte[] hash, int? version, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context, "UPDATE drp.DatasetDrafts SET Status=@State,Revision=@Revision,ValidationHash=@Hash,PublishedVersion=@Version,UpdatedBy=@Subject,UpdatedAt=SYSUTCDATETIME() WHERE TenantId=@TenantId AND AppId=@AppId AND DraftId=@Id");
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id; command.Parameters.Add("@State", SqlDbType.NVarChar, 16).Value = state;
        command.Parameters.Add("@Revision", SqlDbType.Int).Value = revision; command.Parameters.Add("@Hash", SqlDbType.VarBinary, 32).Value = hash;
        command.Parameters.Add("@Version", SqlDbType.Int).Value = version.HasValue ? version.Value : DBNull.Value;
        await command.ExecuteNonQueryAsync(ct);
    }
    private async Task Audit(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid id, string dataset, int revision, string action, CancellationToken ct, int? datasetVersion = null)
    {
        await using var command = Command(connection, transaction, context, "INSERT drp.DatasetAdminAudit(TenantId,AppId,AuditId,Subject,Action,DraftId,DatasetId,Revision,DatasetVersion) VALUES(@TenantId,@AppId,NEWID(),@Subject,@Action,@Id,@DatasetId,@Revision,@DatasetVersion)");
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id; command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = dataset;
        command.Parameters.Add("@Revision", SqlDbType.Int).Value = revision; command.Parameters.Add("@Action", SqlDbType.NVarChar, 64).Value = action;
        command.Parameters.Add("@DatasetVersion", SqlDbType.Int).Value = datasetVersion.HasValue ? datasetVersion.Value : DBNull.Value;
        await command.ExecuteNonQueryAsync(ct);
    }
    public override string ToString() => nameof(SqlDatasetAuthoringService);
}
