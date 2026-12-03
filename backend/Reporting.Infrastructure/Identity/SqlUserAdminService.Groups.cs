using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-031: workspace administrators manage user groups. A group has one preset role, DRP user members of the
/// same workspace and grants on this workspace's datasets, reports, dashboards and data sources. Effective access
/// (drp.Effective* views) adds the role and grants of every enabled group to its members on their next request.
/// API clients and public-link clients are never members. Every change is audited without grant details.
/// </summary>
public sealed partial class SqlUserAdminService
{
    public const int MaxGroupsPerWorkspace = 200;
    private const int MaxGroupMembers = 1000;
    private const int MaxGroupSources = 200;

    public Task<IReadOnlyList<AdminGroup>> ListGroupsAsync(RequestContext context, CancellationToken ct) => RunAsync<IReadOnlyList<AdminGroup>>(context, async (connection, transaction, actor) =>
        await ReadGroupsAsync(connection, transaction, context, null, ct), ct);

    public Task<AdminGroup> CreateGroupAsync(RequestContext context, AdminGroupWrite request, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var group = CleanGroup(request);
        await using (var count = Command(connection, transaction, context, "SELECT COUNT(*) FROM drp.UserGroups WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId"))
            if ((int)(await count.ExecuteScalarAsync(ct))! >= MaxGroupsPerWorkspace)
                throw new PlatformException(409, "group_limit_reached", $"A workspace can have at most {MaxGroupsPerWorkspace} groups.");
        await EnsureNameFreeAsync(connection, transaction, context, group.Name, null, ct);
        var groupId = Guid.NewGuid();
        await using (var insert = Command(connection, transaction, context, """
            INSERT drp.UserGroups(TenantId,AppId,GroupId,Name,Description,Role,IsEnabled,CreatedBy) VALUES(@TenantId,@AppId,@GroupId,@Name,@Description,@Role,@Enabled,@Actor)
            """))
        {
            AddGroup(insert, groupId, group);
            insert.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = actor;
            await insert.ExecuteNonQueryAsync(ct);
        }
        await ReplaceGroupContentAsync(connection, transaction, context, groupId, request, ct);
        await SqlIdentityService.AuditAsync(connection, transaction, "group_create", "success", null, actor, context.TenantId, address, Detail(groupId, group, request), ct);
        return (await ReadGroupsAsync(connection, transaction, context, groupId, ct)).Single();
    }, ct);

    public Task<AdminGroup> UpdateGroupAsync(RequestContext context, string id, AdminGroupWrite request, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var group = CleanGroup(request);
        var groupId = await ExistingGroupAsync(connection, transaction, context, id, ct);
        await EnsureNameFreeAsync(connection, transaction, context, group.Name, groupId, ct);
        await using (var update = Command(connection, transaction, context, """
            UPDATE drp.UserGroups SET Name=@Name,Description=@Description,Role=@Role,IsEnabled=@Enabled,UpdatedAt=SYSUTCDATETIME()
            WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId
            """))
        {
            AddGroup(update, groupId, group);
            if (await update.ExecuteNonQueryAsync(ct) != 1) throw NotFound();
        }
        await ReplaceGroupContentAsync(connection, transaction, context, groupId, request, ct);
        await SqlIdentityService.AuditAsync(connection, transaction, "group_update", "success", null, actor, context.TenantId, address, Detail(groupId, group, request), ct);
        return (await ReadGroupsAsync(connection, transaction, context, groupId, ct)).Single();
    }, ct);

    public Task<bool> DeleteGroupAsync(RequestContext context, string id, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var groupId = await ExistingGroupAsync(connection, transaction, context, id, ct);
        await using (var delete = Command(connection, transaction, context, """
            DELETE drp.UserGroupMembers WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.GroupDatasetGrants WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.GroupArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.GroupDataSourceGrants WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.UserGroups WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            """))
        {
            delete.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
            await delete.ExecuteNonQueryAsync(ct);
        }
        await SqlIdentityService.AuditAsync(connection, transaction, "group_delete", "success", null, actor, context.TenantId, address, $"group={groupId:D}", ct);
        return true;
    }, ct);

    // ── Internals ──────────────────────────────────────────────────────────────

    private sealed record CleanedGroup(string Name, string? Description, string Role, bool Enabled);

    private static CleanedGroup CleanGroup(AdminGroupWrite? request)
    {
        Validation.Require(request is not null && request.MemberIds is not null && request.Datasets is not null && request.Artifacts is not null && request.Sources is not null);
        var name = request!.Name?.Trim() ?? "";
        if (name.Length is 0 or > 100 || name.Any(char.IsControl)) throw Invalid("Group names have 1 to 100 characters.");
        var description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
        if (description is { Length: > 500 } || description is not null && description.Any(c => char.IsControl(c) && c is not '\n' and not '\r' and not '\t'))
            throw Invalid("A group description has at most 500 characters.");
        if (!Roles.IsKnown(request.Role)) throw Invalid("Choose the Viewer, Report Creator, Data Engineer or Admin role.");
        if (request.MemberIds.Count > MaxGroupMembers) throw Invalid($"A group has at most {MaxGroupMembers} members.");
        if (request.Sources.Count > MaxGroupSources) throw Invalid($"A group has at most {MaxGroupSources} data source grants.");
        return new(name, description, request.Role, request.Enabled);
    }

    private static string Detail(Guid groupId, CleanedGroup group, AdminGroupWrite request) =>
        $"group={groupId:D};role={group.Role};enabled={group.Enabled};members={request.MemberIds.Count};datasets={request.Datasets.Count};reports={request.Artifacts.Count};sources={request.Sources.Count}";

    private static void AddGroup(SqlCommand command, Guid groupId, CleanedGroup group)
    {
        command.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
        command.Parameters.Add("@Name", SqlDbType.NVarChar, 100).Value = group.Name;
        command.Parameters.Add("@Description", SqlDbType.NVarChar, 500).Value = (object?)group.Description ?? DBNull.Value;
        command.Parameters.Add("@Role", SqlDbType.NVarChar, 20).Value = group.Role;
        command.Parameters.Add("@Enabled", SqlDbType.Bit).Value = group.Enabled;
    }

    /// <summary>A group of this workspace; another workspace's id looks unknown.</summary>
    private static async Task<Guid> ExistingGroupAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, string id, CancellationToken ct)
    {
        if (!Guid.TryParseExact(id, "D", out var groupId)) throw NotFound();
        await using var command = Command(connection, transaction, context, "SELECT COUNT(*) FROM drp.UserGroups WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId");
        command.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
        if ((int)(await command.ExecuteScalarAsync(ct))! != 1) throw NotFound();
        return groupId;
    }

    private static async Task EnsureNameFreeAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, string name, Guid? except, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context,
            "SELECT COUNT(*) FROM drp.UserGroups WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND Name=@Name AND (@Except IS NULL OR GroupId<>@Except)");
        command.Parameters.Add("@Name", SqlDbType.NVarChar, 100).Value = name;
        command.Parameters.Add("@Except", SqlDbType.UniqueIdentifier).Value = (object?)except ?? DBNull.Value;
        if ((int)(await command.ExecuteScalarAsync(ct))! > 0) throw new PlatformException(409, "group_name_taken", "Another group in this workspace has this name.");
    }

    /// <summary>Replaces members and grants as a whole. Members must be DRP users of this workspace; grants must name its own resources.</summary>
    private async Task ReplaceGroupContentAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid groupId, AdminGroupWrite request, CancellationToken ct)
    {
        var memberIds = request.MemberIds.Select(item => Guid.TryParseExact(item, "D", out var value) ? value : throw Invalid("Choose members from the people of this workspace.")).ToArray();
        Validation.Require(memberIds.Distinct().Count() == memberIds.Length, "Each person can be added once.");
        Validation.Require(request.Datasets.Count <= 1000 && request.Artifacts.Count <= 1000);
        var datasetIds = request.Datasets.Select(item => item?.DatasetId ?? "").ToArray();
        Validation.Require(datasetIds.All(item => item.Length is > 0 and <= 200) && datasetIds.Distinct(StringComparer.Ordinal).Count() == datasetIds.Length, "Each dataset can be listed once.");
        var artifactIds = request.Artifacts.Select(item => ParseArtifact(item?.ArtifactId)).ToArray();
        Validation.Require(artifactIds.Distinct().Count() == artifactIds.Length, "Each report can be listed once.");
        var sources = request.Sources.Select(item => item is not null && DataSourceRules.IsAlias(item.Alias) && item.Access is "use" or "manage"
            ? (item.Alias, Manage: item.Access == "manage") : throw Invalid("Each data source needs Use or Manage access.")).ToArray();
        Validation.Require(sources.Select(item => item.Alias).Distinct(StringComparer.Ordinal).Count() == sources.Length, "Each data source can be listed once.");

        await using (var clear = Command(connection, transaction, context, """
            DELETE drp.UserGroupMembers WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.GroupDatasetGrants WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.GroupArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            DELETE drp.GroupDataSourceGrants WHERE TenantId=@TenantId AND AppId=@AppId AND GroupId=@GroupId;
            """))
        {
            clear.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
            await clear.ExecuteNonQueryAsync(ct);
        }
        foreach (var userId in memberIds)
        {
            // Only DRP user memberships of this workspace: never an API client, a public link or another workspace.
            await using var insert = Command(connection, transaction, context, """
                DECLARE @MembershipId uniqueidentifier = (SELECT m.MembershipId FROM drp.Memberships m JOIN drp.Users u ON u.UserId=@UserId
                    WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@Issuer AND m.Subject=@Subject
                      AND NOT EXISTS(SELECT 1 FROM drp.ApiClients c WHERE c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId));
                IF @MembershipId IS NULL THROW 51044,'Unknown member.',1;
                INSERT drp.UserGroupMembers(TenantId,AppId,GroupId,MembershipId) VALUES(@TenantId,@AppId,@GroupId,@MembershipId);
                """);
            insert.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
            insert.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
            insert.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
            insert.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = SqlIdentityService.Subject(userId);
            await insert.ExecuteNonQueryAsync(ct);
        }
        foreach (var grant in request.Datasets.Where(item => item.CanRead || item.CanQuery))
        {
            await using var insert = Command(connection, transaction, context, """
                IF NOT EXISTS(SELECT 1 FROM drp.Datasets WHERE TenantId=@TenantId AND DatasetId=@DatasetId AND IsEnabled=1) THROW 51041,'Unknown dataset.',1;
                INSERT drp.GroupDatasetGrants(TenantId,AppId,GroupId,DatasetId,CanRead,CanQuery) VALUES(@TenantId,@AppId,@GroupId,@DatasetId,1,@CanQuery);
                """);
            insert.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
            insert.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = grant.DatasetId;
            insert.Parameters.Add("@CanQuery", SqlDbType.Bit).Value = grant.CanQuery;
            await insert.ExecuteNonQueryAsync(ct);
        }
        for (var index = 0; index < request.Artifacts.Count; index++)
        {
            var grant = request.Artifacts[index];
            if (!(grant.CanRead || grant.CanEdit || grant.CanPublish || grant.CanExecute || grant.CanExport)) continue;
            await using var insert = Command(connection, transaction, context, """
                IF NOT EXISTS(SELECT 1 FROM drp.Artifacts WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId) THROW 51042,'Unknown report.',1;
                INSERT drp.GroupArtifactGrants(TenantId,AppId,GroupId,ArtifactId,CanRead,CanEdit,CanPublish,CanExecute,CanExport) VALUES(@TenantId,@AppId,@GroupId,@ArtifactId,1,@Edit,@Publish,@Execute,@Export);
                """);
            insert.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
            insert.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = artifactIds[index];
            insert.Parameters.Add("@Edit", SqlDbType.Bit).Value = grant.CanEdit;
            insert.Parameters.Add("@Publish", SqlDbType.Bit).Value = grant.CanPublish;
            insert.Parameters.Add("@Execute", SqlDbType.Bit).Value = grant.CanExecute || grant.CanExport;
            insert.Parameters.Add("@Export", SqlDbType.Bit).Value = grant.CanExport;
            await insert.ExecuteNonQueryAsync(ct);
        }
        foreach (var (alias, manage) in sources)
        {
            await using var insert = Command(connection, transaction, context, """
                IF NOT EXISTS(SELECT 1 FROM drp.TenantDataSources WHERE TenantId=@TenantId AND Alias=@Alias) THROW 51043,'Unknown data source.',1;
                INSERT drp.GroupDataSourceGrants(TenantId,AppId,GroupId,Alias,CanManage) VALUES(@TenantId,@AppId,@GroupId,@Alias,@Manage);
                """);
            insert.Parameters.Add("@GroupId", SqlDbType.UniqueIdentifier).Value = groupId;
            insert.Parameters.Add("@Alias", SqlDbType.NVarChar, 64).Value = alias;
            insert.Parameters.Add("@Manage", SqlDbType.Bit).Value = manage;
            await insert.ExecuteNonQueryAsync(ct);
        }
    }

    private async Task<IReadOnlyList<AdminGroup>> ReadGroupsAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid? only, CancellationToken ct)
    {
        var groups = new List<(Guid Id, string Name, string? Description, string Role, bool Enabled)>();
        await using (var command = Command(connection, transaction, context, $"""
            SELECT TOP ({MaxGroupsPerWorkspace}) GroupId,Name,Description,Role,IsEnabled FROM drp.UserGroups
            WHERE TenantId=@TenantId AND AppId=@AppId AND (@Only IS NULL OR GroupId=@Only) ORDER BY Name
            """))
        {
            command.Parameters.Add("@Only", SqlDbType.UniqueIdentifier).Value = (object?)only ?? DBNull.Value;
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
                groups.Add((reader.GetGuid(0), reader.GetString(1), reader.IsDBNull(2) ? null : reader.GetString(2), reader.GetString(3), reader.GetBoolean(4)));
        }
        List<T> For<T>(Dictionary<Guid, List<T>> map, Guid id) => map.TryGetValue(id, out var list) ? list : [];
        static void Add<T>(Dictionary<Guid, List<T>> map, Guid id, T item) => (map.TryGetValue(id, out var list) ? list : map[id] = []).Add(item);
        var members = new Dictionary<Guid, List<AdminGroupMember>>();
        await using (var command = Command(connection, transaction, context, """
            SELECT gm.GroupId,u.UserId,u.LoginName,u.DisplayName FROM drp.UserGroupMembers gm
            JOIN drp.Memberships m ON m.TenantId=gm.TenantId AND m.AppId=gm.AppId AND m.MembershipId=gm.MembershipId
            JOIN drp.Users u ON u.UserId=TRY_CONVERT(uniqueidentifier,m.Subject)
            WHERE gm.TenantId=@TenantId AND gm.AppId=@AppId ORDER BY u.DisplayName,u.LoginName
            """))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) Add(members, reader.GetGuid(0), new AdminGroupMember(SqlIdentityService.Subject(reader.GetGuid(1)), reader.GetString(2), reader.GetString(3)));
        var datasets = new Dictionary<Guid, List<AdminDatasetGrant>>();
        await using (var command = Command(connection, transaction, context, "SELECT GroupId,DatasetId,CanRead,CanQuery FROM drp.GroupDatasetGrants WHERE TenantId=@TenantId AND AppId=@AppId ORDER BY DatasetId"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) Add(datasets, reader.GetGuid(0), new AdminDatasetGrant(reader.GetString(1), reader.GetBoolean(2), reader.GetBoolean(3)));
        var artifacts = new Dictionary<Guid, List<AdminArtifactGrant>>();
        await using (var command = Command(connection, transaction, context, "SELECT GroupId,ArtifactId,CanRead,CanEdit,CanPublish,CanExecute,CanExport FROM drp.GroupArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                Add(artifacts, reader.GetGuid(0), new AdminArtifactGrant(ArtifactId(reader.GetGuid(1)), reader.GetBoolean(2), reader.GetBoolean(3), reader.GetBoolean(4), reader.GetBoolean(5), reader.GetBoolean(6)));
        var sources = new Dictionary<Guid, List<AdminSourceGrant>>();
        await using (var command = Command(connection, transaction, context, "SELECT GroupId,Alias,CanManage FROM drp.GroupDataSourceGrants WHERE TenantId=@TenantId AND AppId=@AppId ORDER BY Alias"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) Add(sources, reader.GetGuid(0), new AdminSourceGrant(reader.GetString(1), reader.GetBoolean(2) ? "manage" : "use"));
        return groups.Select(group => new AdminGroup(group.Id.ToString("D"), group.Name, group.Description, group.Role, group.Enabled,
            For(members, group.Id), For(datasets, group.Id), For(artifacts, group.Id), For(sources, group.Id))).ToArray();
    }

    /// <summary>The groups each membership of this workspace belongs to (enabled or not).</summary>
    private static async Task<Dictionary<Guid, List<AdminUserGroupRef>>> ReadMembershipGroupsAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, CancellationToken ct)
    {
        var result = new Dictionary<Guid, List<AdminUserGroupRef>>();
        await using var command = Command(connection, transaction, context, """
            SELECT gm.MembershipId,g.GroupId,g.Name,g.Role,g.IsEnabled FROM drp.UserGroupMembers gm
            JOIN drp.UserGroups g ON g.TenantId=gm.TenantId AND g.AppId=gm.AppId AND g.GroupId=gm.GroupId
            WHERE gm.TenantId=@TenantId AND gm.AppId=@AppId ORDER BY g.Name
            """);
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            (result.TryGetValue(reader.GetGuid(0), out var list) ? list : result[reader.GetGuid(0)] = [])
                .Add(new AdminUserGroupRef(reader.GetGuid(1).ToString("D"), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4)));
        return result;
    }
}
