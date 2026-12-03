using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-034: deleting a dataset for good, through the dataset author connection (ADR-015), with everything that
/// uses it. A published report pins a dataset version (ADR-012), so leaving the report behind would give its
/// viewers something that cannot run; the owner chose to delete the dependants instead of refusing (ADR-034 D3).
/// </summary>
public sealed partial class SqlDatasetAuthoringService
{
    public Task<DeleteDependants> GetDeleteDependantsAsync(RequestContext context, string datasetId, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        // The same check as the delete: a caller who may not delete it is not told what it would take with it.
        await AuthorizeDelete(connection, transaction, context, ct);
        await DatasetToDelete(connection, transaction, context, datasetId, ct);
        var artifacts = await SqlDeleteCascade.DatasetArtifactsAsync(connection, transaction, context.TenantId, context.AppId, datasetId, factory.CommandTimeoutSeconds, ct);
        var links = await SqlDeleteCascade.ActiveLinkCountAsync(connection, transaction, context.TenantId, context.AppId,
            artifacts.Select(artifact => artifact.ArtifactId).ToArray(), factory.CommandTimeoutSeconds, ct);
        return DeleteRules.Summarize(
            artifacts.Select(artifact => new DeleteDependantArtifact(SqlDeleteCascade.ArtifactId(artifact.ArtifactId), artifact.Name, artifact.Kind, artifact.Published)).ToArray(),
            links);
    }, ct);

    public Task DeleteDatasetAsync(RequestContext context, string datasetId, CancellationToken ct) => Transaction(context, async (connection, transaction) =>
    {
        await AuthorizeDelete(connection, transaction, context, ct);
        await DatasetToDelete(connection, transaction, context, datasetId, ct);
        // A dataset id is tenant-global while authoring permissions are app-scoped: never delete a dataset another
        // app authored or publishes (the same guard the publish path uses).
        await AuthoringScope(connection, transaction, context, datasetId, ct);
        var removed = new List<string> { "dataset=" + datasetId };
        // Authorized and scoped: only now may the immutability triggers let this transaction remove published versions.
        await SqlDeleteCascade.CascadeAsync(connection, transaction, true, factory.CommandTimeoutSeconds, ct);
        // 1. The artifacts that use it, each with its public links, pins, versions and grants.
        foreach (var artifact in await SqlDeleteCascade.DatasetArtifactsAsync(connection, transaction, context.TenantId, context.AppId, datasetId, factory.CommandTimeoutSeconds, ct))
            removed.AddRange(await SqlDeleteCascade.DeleteArtifactAsync(connection, transaction, context.TenantId, context.AppId, artifact.ArtifactId, factory.CommandTimeoutSeconds, ct));
        // 2. The dataset's own children, then the dataset. Pins are already gone with the artifacts above; the
        //    statement below is the floor that keeps the version delete honest if one was left behind.
        await using (var command = Command(connection, transaction, context, """
            DELETE drp.PublishedDatasetValidations WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            DELETE drp.ArtifactVersionDatasetPins WHERE TenantId=@TenantId AND AppId=@AppId AND DatasetId=@DatasetId;
            DELETE drp.DatasetVersions WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            DELETE drp.DatasetDrafts WHERE TenantId=@TenantId AND AppId=@AppId AND DatasetId=@DatasetId;
            DELETE drp.DatasetGrants WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            DELETE drp.GroupDatasetGrants WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            DELETE drp.Datasets WHERE TenantId=@TenantId AND DatasetId=@DatasetId;
            """))
        {
            command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
            await command.ExecuteNonQueryAsync(ct);
        }
        await SqlDeleteCascade.CascadeAsync(connection, transaction, false, factory.CommandTimeoutSeconds, ct);
        await SqlDeleteCascade.AuditAsync(connection, transaction, context, "dataset_delete",
            $"dataset={(datasetId.Length <= 60 ? datasetId : datasetId[..60])};removed={removed.Count}",
            removed, factory.CommandTimeoutSeconds, ct);
        return true;
    }, ct);

    /// <summary>
    /// The dataset this workspace may delete, locked for the delete. A malformed id and one this tenant does not
    /// have are indistinguishable from an unknown id (404); an already disabled dataset can still be cleared away.
    /// <c>drp.Datasets</c> is keyed by tenant and logical id only, so the app scope is checked by
    /// <c>AuthoringScope</c>.
    /// </summary>
    private async Task DatasetToDelete(SqlConnection connection, SqlTransaction transaction, RequestContext context, string datasetId, CancellationToken ct)
    {
        if (!Bounded(datasetId, 200) || !LogicalId().IsMatch(datasetId)) throw Hidden();
        await using var command = Command(connection, transaction, context,
            "SELECT COUNT(*) FROM drp.Datasets WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND DatasetId=@DatasetId AND DATALENGTH(DatasetId)=DATALENGTH(@DatasetId)");
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
        if (Convert.ToInt32(await command.ExecuteScalarAsync(ct)) != 1) throw Hidden();
    }

    /// <summary>
    /// ADR-034 D2, rechecked on every call: a dataset author (the capability that publishes datasets) or a
    /// workspace administrator — the effective capabilities, so an Admin or Data Engineer group counts.
    /// </summary>
    private async Task AuthorizeDelete(SqlConnection connection, SqlTransaction transaction, RequestContext context, CancellationToken ct)
    {
        const string sql = """
            SELECT TOP (2) c.CanPublish,c.CanManageUsers
            FROM drp.EffectiveMembershipCapabilities c
            JOIN drp.Memberships m WITH(UPDLOCK,HOLDLOCK) ON m.TenantId=c.TenantId AND m.AppId=c.AppId AND m.MembershipId=c.MembershipId AND m.IsEnabled=1
            JOIN drp.ApplicationTenants e WITH(UPDLOCK,HOLDLOCK) ON e.TenantId=m.TenantId AND e.AppId=m.AppId AND e.IsEnabled=1
            JOIN drp.Tenants t WITH(UPDLOCK,HOLDLOCK) ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications a WITH(UPDLOCK,HOLDLOCK) ON a.AppId=m.AppId AND a.IsEnabled=1
            WHERE c.TenantId=@TenantId AND c.AppId=@AppId AND m.Issuer=@Issuer AND m.Subject=@Subject
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
              AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
            """;
        await using var command = Command(connection, transaction, context, sql);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw DeleteRules.Refused("Access denied.");
        var allowed = DeleteRules.MayDeleteDataset(reader.GetBoolean(0), reader.GetBoolean(1));
        // Two memberships for one subject in one workspace is a shared account; never guess which one acts.
        if (await reader.ReadAsync(ct)) throw DeleteRules.Refused("Access denied.");
        if (!allowed) throw DeleteRules.Refused("Only a dataset author or a workspace administrator can delete a dataset.");
    }
}
