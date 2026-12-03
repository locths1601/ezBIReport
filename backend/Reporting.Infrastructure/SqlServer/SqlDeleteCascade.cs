using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-034: the one place that knows the order a permanent delete removes rows in. Every foreign key in
/// <c>drp</c> is <c>NO_ACTION</c>, so children go first, explicitly, inside the caller's transaction; a failure
/// part way rolls the whole delete back. Both paths use it — an artifact delete through the runtime connection
/// and a dataset delete through the dataset author connection (ADR-015) — so the order cannot drift apart.
/// </summary>
internal static class SqlDeleteCascade
{
    /// <summary>A public link of an artifact: its hidden API client and that client's membership (ADR-029 D4).</summary>
    internal sealed record Link(Guid LinkId, Guid ClientId, Guid MembershipId, bool Active);
    /// <summary>An artifact a delete removes, as the confirmation and the audit row name it.</summary>
    internal sealed record Artifact(Guid ArtifactId, string Name, string Kind, bool Published);

    internal static string ArtifactId(Guid id) => "a-" + id.ToString("N");

    /// <summary>
    /// ADR-034 D6b: the session key the immutability triggers on published versions and pins (001, 005, amended in
    /// 017) look for before they allow a DELETE. An UPDATE is refused whatever the key says.
    /// </summary>
    internal const string CascadeKey = "drp.cascade_delete";

    /// <summary>
    /// Turns the cascade key on for this connection right before a delete path removes rows, and off again before
    /// it commits. Session context is not transactional, so the caller also turns it off on the way out; and
    /// <c>sp_reset_connection</c> clears it whenever the pool hands the connection to the next request, so a
    /// failure in between can never leak the permission to another request.
    /// </summary>
    internal static async Task CascadeAsync(SqlConnection connection, SqlTransaction transaction, bool on, int timeoutSeconds, CancellationToken ct)
    {
        await using var command = new SqlCommand("EXEC sys.sp_set_session_context @key=@Key, @value=@Value;", connection, transaction) { CommandTimeout = timeoutSeconds };
        command.Parameters.Add("@Key", SqlDbType.NVarChar, 128).Value = CascadeKey;
        command.Parameters.Add("@Value", SqlDbType.Int).Value = on ? 1 : DBNull.Value;
        await command.ExecuteNonQueryAsync(ct);
    }

    internal static SqlCommand Command(SqlConnection connection, SqlTransaction transaction, string sql, string tenantId, string appId, int timeoutSeconds)
    {
        var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = timeoutSeconds };
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = tenantId;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = appId;
        return command;
    }

    /// <summary>The public links of one artifact, locked for the delete.</summary>
    internal static async Task<IReadOnlyList<Link>> LinksAsync(
        SqlConnection connection, SqlTransaction transaction, string tenantId, string appId, Guid artifactId, int timeoutSeconds, CancellationToken ct)
    {
        var links = new List<Link>();
        await using var command = Command(connection, transaction, """
            SELECT TOP (500) l.LinkId,l.ClientId,c.MembershipId,CAST(CASE WHEN l.RevokedAt IS NULL AND c.IsEnabled=1 THEN 1 ELSE 0 END AS bit)
            FROM drp.PublicLinks l WITH(UPDLOCK,HOLDLOCK)
            JOIN drp.ApiClients c WITH(UPDLOCK,HOLDLOCK) ON c.ClientId=l.ClientId AND c.TenantId=l.TenantId AND c.AppId=l.AppId
            WHERE l.TenantId=@TenantId AND l.AppId=@AppId AND l.ArtifactId=@ArtifactId
            ORDER BY l.LinkId
            """, tenantId, appId, timeoutSeconds);
        command.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = artifactId;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct)) links.Add(new(reader.GetGuid(0), reader.GetGuid(1), reader.GetGuid(2), reader.GetBoolean(3)));
        return links;
    }

    /// <summary>
    /// Removes one artifact and everything that hangs off it, in order: public links (with the hidden API client
    /// and that client's grants; the membership is disabled, never deleted, so its audit trail survives), the
    /// dataset pins of its versions, its versions, its direct grants, its group grants, then the artifact.
    /// Returns the ids removed, for the audit row (ADR-034 D5).
    /// </summary>
    internal static async Task<IReadOnlyList<string>> DeleteArtifactAsync(
        SqlConnection connection, SqlTransaction transaction, string tenantId, string appId, Guid artifactId, int timeoutSeconds, CancellationToken ct)
    {
        var removed = new List<string> { ArtifactId(artifactId) };
        foreach (var link in await LinksAsync(connection, transaction, tenantId, appId, artifactId, timeoutSeconds, ct))
        {
            await using var command = Command(connection, transaction, """
                DELETE drp.PublicLinks WHERE TenantId=@TenantId AND AppId=@AppId AND LinkId=@LinkId;
                DELETE drp.ArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
                DELETE drp.DatasetGrants WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
                DELETE drp.ApiClients WHERE TenantId=@TenantId AND AppId=@AppId AND ClientId=@ClientId AND MembershipId=@MembershipId AND IsPublicLink=1;
                UPDATE drp.Memberships SET IsEnabled=0 WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
                """, tenantId, appId, timeoutSeconds);
            command.Parameters.Add("@LinkId", SqlDbType.UniqueIdentifier).Value = link.LinkId;
            command.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = link.ClientId;
            command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = link.MembershipId;
            await command.ExecuteNonQueryAsync(ct);
            removed.Add("pl_" + link.LinkId.ToString("N"));
        }
        await using (var command = Command(connection, transaction, """
            DELETE drp.ArtifactVersionDatasetPins WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId;
            DELETE drp.ArtifactVersions WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId;
            DELETE drp.ArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId;
            DELETE drp.GroupArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId;
            DELETE drp.Artifacts WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId;
            """, tenantId, appId, timeoutSeconds))
        {
            command.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = artifactId;
            await command.ExecuteNonQueryAsync(ct);
        }
        return removed;
    }

    /// <summary>How many public links of these artifacts can still be opened, for the counted confirmation.</summary>
    internal static async Task<int> ActiveLinkCountAsync(
        SqlConnection connection, SqlTransaction? transaction, string tenantId, string appId, IReadOnlyList<Guid> artifactIds, int timeoutSeconds, CancellationToken ct)
    {
        if (artifactIds.Count == 0) return 0;
        var total = 0;
        foreach (var artifactId in artifactIds)
        {
            await using var command = Command(connection, transaction!, """
                SELECT COUNT(*) FROM drp.PublicLinks l
                JOIN drp.ApiClients c ON c.ClientId=l.ClientId AND c.TenantId=l.TenantId AND c.AppId=l.AppId
                WHERE l.TenantId=@TenantId AND l.AppId=@AppId AND l.ArtifactId=@ArtifactId
                  AND l.RevokedAt IS NULL AND c.IsEnabled=1 AND (c.ExpiresAt IS NULL OR c.ExpiresAt>SYSUTCDATETIME())
                """, tenantId, appId, timeoutSeconds);
            command.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = artifactId;
            total += Convert.ToInt32(await command.ExecuteScalarAsync(ct));
        }
        return total;
    }

    /// <summary>
    /// The artifacts of this workspace that use a dataset, drafts and published versions alike (ADR-034 D3).
    /// They come from the published dataset pins and from the exact <c>"datasetId":"…"</c> binding in the stored
    /// draft definition, which is written canonically, so free text cannot pull an unrelated report in.
    /// </summary>
    internal static async Task<IReadOnlyList<Artifact>> DatasetArtifactsAsync(
        SqlConnection connection, SqlTransaction transaction, string tenantId, string appId, string datasetId, int timeoutSeconds, CancellationToken ct)
    {
        var artifacts = new List<Artifact>();
        await using var command = Command(connection, transaction, """
            SELECT TOP (501) a.ArtifactId,COALESCE(JSON_VALUE(a.DraftJson,'$.name'),N'') AS Name,
                   COALESCE(JSON_VALUE(a.DraftJson,'$.kind'),N'report') AS Kind,
                   CAST(CASE WHEN a.PublishedVersion IS NULL THEN 0 ELSE 1 END AS bit) AS Published
            FROM drp.Artifacts a WITH(UPDLOCK,HOLDLOCK)
            WHERE a.TenantId=@TenantId AND a.AppId=@AppId
              AND (EXISTS(SELECT 1 FROM drp.ArtifactVersionDatasetPins p
                          WHERE p.TenantId=a.TenantId AND p.AppId=a.AppId AND p.ArtifactId=a.ArtifactId AND p.DatasetId=@DatasetId)
                   OR a.DraftJson LIKE @Pattern ESCAPE N'\')
            ORDER BY a.ArtifactId
            """, tenantId, appId, timeoutSeconds);
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
        command.Parameters.Add("@Pattern", SqlDbType.NVarChar, 500).Value = "%\"datasetId\":\"" + EscapeLike(datasetId) + "\"%";
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            if (artifacts.Count >= DeleteRules.MaxDependantArtifacts)
                throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable.");
            var kind = reader.GetString(2) == "dashboard" ? "dashboard" : "report";
            var name = reader.GetString(1);
            artifacts.Add(new(reader.GetGuid(0), name.Length <= 200 ? name : name[..200], kind, reader.GetBoolean(3)));
        }
        return artifacts;
    }

    /// <summary>
    /// ADR-034 D5 / AC-06: one <c>drp.AuthAudit</c> row per successful delete, naming the actor and every id that
    /// went, the cascade included. A refused delete writes none, because nothing runs before the authorization
    /// check. A cascade too long for one 300-character detail continues in further rows (<c>part=n</c>).
    /// </summary>
    internal static async Task AuditAsync(
        SqlConnection connection, SqlTransaction transaction, RequestContext context, string eventName, string head,
        IReadOnlyList<string> removedIds, int timeoutSeconds, CancellationToken ct)
    {
        // DRP accounts carry the user id as the token subject; a federated subject has none, so the row keeps the
        // workspace and the detail only (the actor is in the sign-in audit of that issuer).
        Guid? actor = Guid.TryParseExact(context.UserId, "D", out var parsed) ? parsed : null;
        foreach (var detail in DeleteRules.AuditDetails(head, removedIds))
        {
            await using var command = Command(connection, transaction, """
                INSERT drp.AuthAudit(Event,Outcome,UserId,ActorUserId,TenantId,AppId,Detail)
                VALUES(@Event,N'success',NULL,@Actor,@TenantId,@AppId,@Detail)
                """, context.TenantId, context.AppId, timeoutSeconds);
            command.Parameters.Add("@Event", SqlDbType.NVarChar, 40).Value = eventName;
            command.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = (object?)actor ?? DBNull.Value;
            command.Parameters.Add("@Detail", SqlDbType.NVarChar, 300).Value = detail;
            await command.ExecuteNonQueryAsync(ct);
        }
    }

    /// <summary>Escapes the LIKE wildcards a dataset id may contain (<c>_</c>), so the match stays literal.</summary>
    internal static string EscapeLike(string value) =>
        value.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal)
             .Replace("%", "\\%", StringComparison.Ordinal).Replace("[", "\\[", StringComparison.Ordinal);
}
