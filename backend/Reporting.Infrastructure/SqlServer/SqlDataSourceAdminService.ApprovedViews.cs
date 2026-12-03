using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-035: rename an approved source object, change a procedure's default values while nothing uses it, and remove an
/// unused one. The same people who may approve an object on the source (CanDiscover plus Manage on that source, or
/// CanManageSources) may do this; every call rechecks it. An unknown id, another source's object or another workspace's
/// object is 404. "In use" is any row in drp.DatasetDrafts, drp.PublishedDatasetValidations or drp.ExcelImportSnapshots.
/// </summary>
public sealed partial class SqlDataSourceAdminService
{
    private const int MaxDependants = 500;

    private sealed record ViewRow(Guid Id, string Name, string SchemaName, string ObjectName, string ObjectType, IReadOnlyList<ProcedureArgument>? Arguments);

    private static PlatformException InUse() =>
        Conflict("approved_view_in_use", "A dataset or an Excel snapshot uses this object. Delete those first.");

    private static SqlCommand WithView(SqlCommand command, string alias, Guid id)
    {
        command.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
        command.Parameters.Add("@Id", SqlDbType.UniqueIdentifier).Value = id;
        return command;
    }

    /// <summary>The approved object on this source in this workspace, locked for the rest of the transaction.</summary>
    private async Task<ViewRow> View(SqlConnection connection, SqlTransaction transaction, RequestContext context, string alias, Guid id, CancellationToken ct)
    {
        await using var command = WithView(Command(connection, transaction, context, """
            SELECT v.Name,v.SchemaName,v.ObjectName,v.ObjectKind,v.ProcedureParametersJson
            FROM drp.ApprovedViews v WITH(UPDLOCK,HOLDLOCK)
            WHERE v.TenantId=@TenantId AND v.AppId=@AppId AND v.ApprovedViewId=@Id AND v.SourceAlias=@Alias AND v.IsEnabled=1
            """), alias, id);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw Hidden();
        var (type, arguments) = SqlProcedureSource.ReadMetadata(reader.GetString(3), reader.IsDBNull(4) ? null : reader.GetString(4));
        return new ViewRow(id, reader.GetString(0), reader.GetString(1), reader.GetString(2), type, arguments);
    }

    /// <summary>
    /// ADR-035 D2 "in use", read under UPDLOCK/HOLDLOCK in the serializable transaction so a draft, validation or snapshot
    /// created meanwhile waits for this transaction (and its FK check then sees the result).
    /// </summary>
    private async Task<bool> InUseAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, string alias, Guid id, CancellationToken ct)
    {
        await using var command = WithView(Command(connection, transaction, context, """
            SELECT CASE WHEN
                 EXISTS(SELECT 1 FROM drp.DatasetDrafts d WITH(UPDLOCK,HOLDLOCK) WHERE d.TenantId=@TenantId AND d.AppId=@AppId AND d.ApprovedViewId=@Id)
              OR EXISTS(SELECT 1 FROM drp.PublishedDatasetValidations p WITH(UPDLOCK,HOLDLOCK) WHERE p.TenantId=@TenantId AND p.AppId=@AppId AND p.ApprovedViewId=@Id)
              OR EXISTS(SELECT 1 FROM drp.ExcelImportSnapshots s WITH(UPDLOCK,HOLDLOCK) WHERE s.TenantId=@TenantId AND s.AppId=@AppId AND s.ApprovedViewId=@Id)
            THEN 1 ELSE 0 END
            """), alias, id);
        return (int)(await command.ExecuteScalarAsync(ct) ?? 0) == 1;
    }

    /// <summary>A race the database caught: a published dataset or snapshot appeared (51006, 51008) or a child row exists (547).</summary>
    private static async Task<int> GuardedAsync(SqlCommand command, CancellationToken ct)
    {
        try { return await command.ExecuteNonQueryAsync(ct); }
        catch (SqlException e) when (e.Number is 51006 or 51008 or 547) { throw InUse(); }
    }

    public Task<ApprovedViewDependants> GetViewDependantsAsync(RequestContext context, string alias, string id, CancellationToken ct)
    {
        var viewId = DataSourceRules.PathViewId(id);
        return Transaction(context, false, async (connection, transaction, caller) =>
        {
            var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct);
            await View(connection, transaction, context, source.Alias, viewId, ct);
            // Names and counts only. A dataset's name is its latest draft's name in this app, else its latest version's.
            await using var command = WithView(Command(connection, transaction, context, $"""
                WITH ids AS (
                  SELECT d.DatasetId FROM drp.DatasetDrafts d WHERE d.TenantId=@TenantId AND d.AppId=@AppId AND d.ApprovedViewId=@Id
                  UNION
                  SELECT p.DatasetId FROM drp.PublishedDatasetValidations p WHERE p.TenantId=@TenantId AND p.AppId=@AppId AND p.ApprovedViewId=@Id)
                SELECT TOP({MaxDependants + 1}) i.DatasetId,
                  COALESCE(
                    (SELECT TOP(1) JSON_VALUE(d.DraftJson,'$.name') FROM drp.DatasetDrafts d WHERE d.TenantId=@TenantId AND d.AppId=@AppId AND d.DatasetId=i.DatasetId ORDER BY d.UpdatedAt DESC,d.DraftId),
                    (SELECT TOP(1) JSON_VALUE(dv.DefinitionJson,'$.name') FROM drp.DatasetVersions dv WHERE dv.TenantId=@TenantId AND dv.DatasetId=i.DatasetId ORDER BY dv.Version DESC),
                    N''),
                  CASE WHEN EXISTS(SELECT 1 FROM drp.DatasetVersions dv WHERE dv.TenantId=@TenantId AND dv.DatasetId=i.DatasetId AND dv.Status=N'Published') THEN 1 ELSE 0 END
                FROM ids i
                ORDER BY i.DatasetId;
                SELECT COUNT(*) FROM drp.ExcelImportSnapshots s WHERE s.TenantId=@TenantId AND s.AppId=@AppId AND s.ApprovedViewId=@Id;
                """), source.Alias, viewId);
            var datasets = new List<ApprovedViewDependantDataset>();
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                // Like ADR-034's dependants: beyond the contract's maximum fails closed instead of being truncated.
                if (datasets.Count >= MaxDependants) throw Unavailable();
                datasets.Add(new ApprovedViewDependantDataset(reader.GetString(0), Clip(reader.GetString(1), 200), reader.GetInt32(2) == 1));
            }
            if (!await reader.NextResultAsync(ct) || !await reader.ReadAsync(ct)) throw Unavailable();
            return new ApprovedViewDependants(datasets, reader.GetInt32(0));
        }, ct);
    }

    public Task DeleteViewAsync(RequestContext context, string alias, string id, CancellationToken ct)
    {
        var viewId = DataSourceRules.PathViewId(id);
        return Transaction(context, false, async (connection, transaction, caller) =>
        {
            var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct);
            var view = await View(connection, transaction, context, source.Alias, viewId, ct);
            if (await InUseAsync(connection, transaction, context, source.Alias, viewId, ct)) throw InUse();
            await using (var delete = WithView(Command(connection, transaction, context,
                "DELETE drp.ApprovedViews WHERE TenantId=@TenantId AND AppId=@AppId AND ApprovedViewId=@Id AND SourceAlias=@Alias"), source.Alias, viewId))
                if (await GuardedAsync(delete, ct) != 1) throw Hidden();
            await Audit(connection, transaction, context, "view.remove", source.Alias, $"{view.ObjectType}:{view.SchemaName}.{view.ObjectName}", ct);
            return true;
        }, ct);
    }

    public Task<ApprovedViewSummary> UpdateViewAsync(RequestContext context, string alias, string id, UpdateApprovedViewRequest request, CancellationToken ct)
    {
        DataSourceRules.ViewUpdate(request);
        var viewId = DataSourceRules.PathViewId(id);
        return Transaction(context, false, async (connection, transaction, caller) =>
        {
            var source = await Source(connection, transaction, context, caller, DataSourceRules.PathAlias(alias), Need.Manage, ct);
            var view = await View(connection, transaction, context, source.Alias, viewId, ct);
            var detail = $"{view.ObjectType}:{view.SchemaName}.{view.ObjectName}";
            var renamed = !string.Equals(view.Name, request.Name, StringComparison.Ordinal);
            // Values equal to the stored ones are not a change, so a client may resend them for an object in use.
            var parametersChanged = request.Parameters is not null && !DataSourceRules.SameArguments(view.Arguments, request.Parameters);
            if (request.Parameters is not null && view.ObjectType != SourceObjectTypes.Procedure) throw DataSourceRules.Invalid("Only stored procedures take parameters.");
            string? argumentsJson = null, resultJson = null;
            if (parametersChanged)
            {
                if (await InUseAsync(connection, transaction, context, source.Alias, viewId, ct)) throw InUse();
                if (!source.Enabled) throw DataSourceRules.Invalid("Enable the data source before changing a procedure's parameters.");
                // The same inspection and result capture as approval, so ProcedureResultJson matches the new values.
                (argumentsJson, resultJson) = await Capture(context, source, view.SchemaName, view.ObjectName, view.ObjectType, request.Parameters, ct);
            }
            if (!renamed && !parametersChanged) return new ApprovedViewSummary(viewId.ToString("D"), view.Name);
            await using (var update = WithView(Command(connection, transaction, context, parametersChanged
                ? "UPDATE drp.ApprovedViews SET Name=@Name,ProcedureParametersJson=@Arguments,ProcedureResultJson=@Result WHERE TenantId=@TenantId AND AppId=@AppId AND ApprovedViewId=@Id AND SourceAlias=@Alias"
                : "UPDATE drp.ApprovedViews SET Name=@Name WHERE TenantId=@TenantId AND AppId=@AppId AND ApprovedViewId=@Id AND SourceAlias=@Alias"), source.Alias, viewId))
            {
                update.Parameters.Add("@Name", SqlDbType.NVarChar, 200).Value = request.Name;
                if (parametersChanged)
                {
                    update.Parameters.Add("@Arguments", SqlDbType.NVarChar, 4000).Value = (object?)argumentsJson ?? DBNull.Value;
                    update.Parameters.Add("@Result", SqlDbType.NVarChar, -1).Value = (object?)resultJson ?? DBNull.Value;
                }
                if (await GuardedAsync(update, ct) != 1) throw Hidden();
            }
            if (renamed) await Audit(connection, transaction, context, "view.rename", source.Alias, detail, ct);
            if (parametersChanged) await Audit(connection, transaction, context, "view.parameters", source.Alias, detail, ct);
            return new ApprovedViewSummary(viewId.ToString("D"), request.Name);
        }, ct);
    }
}
