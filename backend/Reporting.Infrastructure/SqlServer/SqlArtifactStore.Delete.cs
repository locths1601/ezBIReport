using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-034: deleting a report or a dashboard for good, through the runtime connection. Permanent, cascading to
/// the artifact's public links, and refused unless the caller owns the artifact or administers the workspace.
/// </summary>
public sealed partial class SqlArtifactStore
{
    /// <summary>What the caller may do with this artifact, read under the delete's own lock.</summary>
    private sealed record DeleteAccess(Guid ArtifactId, Guid MembershipId, Guid OwnerMembershipId, bool Administrator, bool CanRead, string Name, string Kind, bool Published);

    public async Task<DeleteDependants> GetDeleteDependantsAsync(RequestContext context, string id, CancellationToken cancellationToken)
    {
        var artifactId = ParseId(id);
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            // The same check as the delete: a caller who may not delete it is not told what it would take with it.
            _ = await FindDeleteAccessAsync(connection, transaction, context, artifactId, cancellationToken);
            var links = await SqlDeleteCascade.ActiveLinkCountAsync(connection, transaction, context.TenantId, context.AppId, [artifactId], factory.CommandTimeoutSeconds, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            // ADR-034 D3: deleting an artifact takes no other artifact with it, only its own public links.
            return DeleteRules.Summarize([], links);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
    }

    public async Task DeleteAsync(RequestContext context, string id, CancellationToken cancellationToken)
    {
        var artifactId = ParseId(id);
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            var access = await FindDeleteAccessAsync(connection, transaction, context, artifactId, cancellationToken);
            // Authorized: only now may the immutability triggers let this transaction remove published versions.
            await SqlDeleteCascade.CascadeAsync(connection, transaction, true, factory.CommandTimeoutSeconds, cancellationToken);
            var removed = await SqlDeleteCascade.DeleteArtifactAsync(connection, transaction, context.TenantId, context.AppId, artifactId, factory.CommandTimeoutSeconds, cancellationToken);
            await SqlDeleteCascade.CascadeAsync(connection, transaction, false, factory.CommandTimeoutSeconds, cancellationToken);
            await SqlDeleteCascade.AuditAsync(connection, transaction, context, "artifact_delete",
                $"{SqlDeleteCascade.ArtifactId(artifactId)};kind={access.Kind};published={(access.Published ? 1 : 0)};removed={removed.Count}",
                removed, factory.CommandTimeoutSeconds, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
    }

    /// <summary>
    /// ADR-034 D2, rechecked on every call: the owner of the artifact or a workspace administrator (the effective
    /// capability, so an Admin group counts). An artifact this workspace does not have, or one the caller cannot
    /// even read, is indistinguishable from an unknown id (404); a reader who is neither owner nor administrator
    /// is refused (403).
    /// </summary>
    private async Task<DeleteAccess> FindDeleteAccessAsync(
        SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid artifactId, CancellationToken cancellationToken)
    {
        using var command = ContextCommand(connection, """
            SELECT TOP (2) m.MembershipId,a.OwnerMembershipId,c.CanManageUsers,
                   CAST(CASE WHEN EXISTS(SELECT 1 FROM drp.EffectiveArtifactGrants g
                        WHERE g.TenantId=a.TenantId AND g.AppId=a.AppId AND g.ArtifactId=a.ArtifactId
                          AND g.MembershipId=m.MembershipId AND g.CanRead=1) THEN 1 ELSE 0 END AS bit) AS CanRead,
                   COALESCE(JSON_VALUE(a.DraftJson,'$.name'),N'') AS Name,
                   COALESCE(JSON_VALUE(a.DraftJson,'$.kind'),N'report') AS Kind,
                   CAST(CASE WHEN a.PublishedVersion IS NULL THEN 0 ELSE 1 END AS bit) AS Published
            FROM drp.Artifacts a WITH(UPDLOCK,HOLDLOCK)
            JOIN drp.Memberships m WITH(UPDLOCK,HOLDLOCK) ON m.TenantId=a.TenantId AND m.AppId=a.AppId AND m.IsEnabled=1
            JOIN drp.EffectiveMembershipCapabilities c ON c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId
            JOIN drp.Tenants t ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications p ON p.AppId=m.AppId AND p.IsEnabled=1
            JOIN drp.ApplicationTenants atn ON atn.TenantId=m.TenantId AND atn.AppId=m.AppId AND atn.IsEnabled=1
            WHERE a.TenantId=@TenantId AND a.AppId=@AppId AND a.ArtifactId=@ArtifactId
              AND m.Issuer=@Issuer AND m.Subject=@Subject
              AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
            """, context, transaction);
        AddIdentity(command, artifactId);
        DeleteAccess access;
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            if (!await reader.ReadAsync(cancellationToken)) throw NotFound();
            var name = reader.GetString(4);
            access = new(artifactId, reader.GetGuid(0), reader.GetGuid(1), reader.GetBoolean(2), reader.GetBoolean(3),
                name.Length <= 200 ? name : name[..200], reader.GetString(5) == "dashboard" ? "dashboard" : "report", reader.GetBoolean(6));
            // Two memberships for one subject in one workspace is a shared account; never guess which one acts.
            if (await reader.ReadAsync(cancellationToken)) throw DeleteRules.Refused("Access denied.");
        }
        if (!DeleteRules.MayDeleteArtifact(access.OwnerMembershipId, access.MembershipId, access.Administrator))
            throw access.CanRead
                ? DeleteRules.Refused("Only the owner of this report or a workspace administrator can delete it.")
                : NotFound();
        return access;
    }
}
