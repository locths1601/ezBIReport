using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-026 phase 1: workspace administrators (Memberships.CanManageUsers) manage the DRP users of their
/// workspace and what each may do in it. Everything is scoped to the caller's tenant and app; a user of
/// another workspace is never listed. Every change is audited.
/// </summary>
public sealed partial class SqlUserAdminService(SqlMetadataConnectionFactory factory, string drpIssuer, TimeProvider? clock = null)
{
    private readonly TimeProvider time = clock ?? TimeProvider.System;
    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._@-]{2,99}$", RegexOptions.CultureInvariant)] private static partial Regex LoginPattern();
    [GeneratedRegex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", RegexOptions.CultureInvariant)] private static partial Regex EmailPattern();

    private static PlatformException Forbidden() => new(403, "forbidden", "Only workspace administrators can manage users.");
    private static PlatformException NotFound() => new(404, "not_found", "Resource not found.");
    private static PlatformException Invalid(string message) => new(400, "invalid_request", message);

    public Task<IReadOnlyList<AdminUser>> ListAsync(RequestContext context, CancellationToken ct) => RunAsync<IReadOnlyList<AdminUser>>(context, async (connection, transaction, actor) =>
        await ReadUsersAsync(connection, transaction, context, null, ct), ct);

    public Task<AdminAccessCatalog> CatalogAsync(RequestContext context, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var datasets = new List<AdminAccessDataset>();
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP (1000) d.DatasetId, COALESCE(JSON_VALUE(v.DefinitionJson,'$.name'), d.DatasetId COLLATE DATABASE_DEFAULT)
            FROM drp.Datasets d
            OUTER APPLY (SELECT TOP (1) DefinitionJson FROM drp.DatasetVersions x WHERE x.TenantId=d.TenantId AND x.DatasetId=d.DatasetId AND x.Status=N'Published' ORDER BY x.Version DESC) v
            WHERE d.TenantId=@TenantId AND d.IsEnabled=1 ORDER BY d.DatasetId
            """))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) datasets.Add(new(reader.GetString(0), reader.GetString(1)));
        var artifacts = new List<AdminAccessArtifact>();
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP (1000) ArtifactId, COALESCE(JSON_VALUE(DraftJson,'$.name'), N'Untitled'), COALESCE(JSON_VALUE(DraftJson,'$.kind'), N'report')
            FROM drp.Artifacts WHERE TenantId=@TenantId AND AppId=@AppId ORDER BY UpdatedAt DESC
            """))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) artifacts.Add(new(ArtifactId(reader.GetGuid(0)), reader.GetString(1), reader.GetString(2) == "dashboard" ? "dashboard" : "report"));
        return new AdminAccessCatalog(datasets, artifacts);
    }, ct);

    public Task<AdminCreatedUser> CreateAsync(RequestContext context, AdminCreateUserRequest request, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        Validation.Require(request is not null);
        var loginName = request!.LoginName?.Trim() ?? "";
        if (!LoginPattern().IsMatch(loginName)) throw Invalid("Login names have 3 to 100 letters, digits, dots, underscores, hyphens or @, and start with a letter or digit.");
        var displayName = CleanName(request.DisplayName);
        var email = CleanEmail(request.Email);
        await using (var exists = Command(connection, transaction, context, "SELECT COUNT(*) FROM drp.Users WITH(UPDLOCK,HOLDLOCK) WHERE LoginName=@LoginName"))
        {
            exists.Parameters.Add("@LoginName", SqlDbType.NVarChar, 100).Value = loginName;
            if ((int)(await exists.ExecuteScalarAsync(ct))! > 0)
                throw new PlatformException(409, "login_name_taken", "This login name is already used. Choose another one, or ask an operator to add the existing account to this workspace.");
        }
        var userId = Guid.NewGuid();
        var temporary = PasswordPolicy.Temporary();
        var now = time.GetUtcNow().UtcDateTime;
        await using (var insert = Command(connection, transaction, context, """
            INSERT drp.Users(UserId,LoginName,DisplayName,Email,PasswordHash,IsEnabled,MustChangePassword,PasswordChangedAt) VALUES(@UserId,@LoginName,@DisplayName,@Email,@Hash,1,1,@Now);
            INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled,CanCreateArtifact,CanManageUsers) VALUES(@TenantId,@AppId,NEWID(),@Issuer,@Subject,1,0,0);
            """))
        {
            insert.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
            insert.Parameters.Add("@LoginName", SqlDbType.NVarChar, 100).Value = loginName;
            insert.Parameters.Add("@DisplayName", SqlDbType.NVarChar, 200).Value = displayName;
            insert.Parameters.Add("@Email", SqlDbType.NVarChar, 254).Value = (object?)email ?? DBNull.Value;
            insert.Parameters.Add("@Hash", SqlDbType.VarChar, 200).Value = PasswordHashing.Hash(temporary);
            insert.Parameters.Add("@Now", SqlDbType.DateTime2).Value = now;
            insert.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
            insert.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = SqlIdentityService.Subject(userId);
            await insert.ExecuteNonQueryAsync(ct);
        }
        await SqlIdentityService.AuditAsync(connection, transaction, "user_create", "success", userId, actor, context.TenantId, address, loginName, ct);
        var user = (await ReadUsersAsync(connection, transaction, context, userId, ct)).Single();
        return new AdminCreatedUser(user, temporary);
    }, ct);

    public Task<AdminUser> UpdateAsync(RequestContext context, string id, AdminUpdateUserRequest request, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        Validation.Require(request is not null && request.Author is not null && request.Datasets is not null && request.Artifacts is not null);
        Validation.Require(request!.Datasets.Count <= 1000 && request.Artifacts.Count <= 1000);
        var userId = ParseUser(id);
        var displayName = CleanName(request.DisplayName);
        var email = CleanEmail(request.Email);
        var membership = await MembershipAsync(connection, transaction, context, userId, ct) ?? throw NotFound();
        if (userId == actor && (!request.Enabled || !request.IsAdmin))
            throw new PlatformException(409, "cannot_lock_out_self", "You cannot disable your own account or remove your own administrator rights. Ask another administrator.");
        await using (var command = Command(connection, transaction, context, """
            UPDATE drp.Users SET DisplayName=@DisplayName, Email=@Email WHERE UserId=@UserId;
            UPDATE drp.Memberships SET IsEnabled=@Enabled, CanManageUsers=@IsAdmin, CanCreateArtifact=@CanCreate WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
            MERGE drp.DatasetAuthorPermissions WITH(HOLDLOCK) AS target
            USING (SELECT @TenantId AS TenantId, @AppId AS AppId, @MembershipId AS MembershipId) AS source
            ON target.TenantId=source.TenantId AND target.AppId=source.AppId AND target.MembershipId=source.MembershipId
            WHEN MATCHED THEN UPDATE SET CanDiscover=@Discover, CanManage=@Manage, CanPublish=@Publish, CanManageSources=@ManageSources, IsEnabled=1
            WHEN NOT MATCHED THEN INSERT(TenantId,AppId,MembershipId,CanDiscover,CanManage,CanPublish,IsEnabled,CanManageSources) VALUES(@TenantId,@AppId,@MembershipId,@Discover,@Manage,@Publish,1,@ManageSources);
            """))
        {
            command.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
            command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            command.Parameters.Add("@DisplayName", SqlDbType.NVarChar, 200).Value = displayName;
            command.Parameters.Add("@Email", SqlDbType.NVarChar, 254).Value = (object?)email ?? DBNull.Value;
            command.Parameters.Add("@Enabled", SqlDbType.Bit).Value = request.Enabled;
            command.Parameters.Add("@IsAdmin", SqlDbType.Bit).Value = request.IsAdmin;
            command.Parameters.Add("@CanCreate", SqlDbType.Bit).Value = request.CanCreateReports;
            command.Parameters.Add("@Discover", SqlDbType.Bit).Value = request.Author.Discover || request.Author.Manage || request.Author.Publish || request.Author.ManageSources;
            command.Parameters.Add("@Manage", SqlDbType.Bit).Value = request.Author.Manage || request.Author.Publish;
            command.Parameters.Add("@Publish", SqlDbType.Bit).Value = request.Author.Publish;
            command.Parameters.Add("@ManageSources", SqlDbType.Bit).Value = request.Author.ManageSources;
            await command.ExecuteNonQueryAsync(ct);
        }
        await ReplaceGrantsAsync(connection, transaction, context, membership, request.Datasets, request.Artifacts, ct);
        await SqlIdentityService.AuditAsync(connection, transaction, "user_update", "success", userId, actor, context.TenantId, address,
            $"enabled={request.Enabled};admin={request.IsAdmin};datasets={request.Datasets.Count};reports={request.Artifacts.Count}", ct);
        return (await ReadUsersAsync(connection, transaction, context, userId, ct)).Single();
    }, ct);

    public Task<AdminTemporaryPassword> ResetPasswordAsync(RequestContext context, string id, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var userId = ParseUser(id);
        _ = await MembershipAsync(connection, transaction, context, userId, ct) ?? throw NotFound();
        var temporary = PasswordPolicy.Temporary();
        var now = time.GetUtcNow().UtcDateTime;
        await SqlIdentityService.ExecuteAsync(connection, transaction, """
            UPDATE drp.Users SET PasswordHash=@Hash, MustChangePassword=1, PasswordChangedAt=@Now, FailedAttempts=0, LockoutUntil=NULL WHERE UserId=@UserId;
            UPDATE drp.RefreshTokens SET RevokedAt=@Now WHERE UserId=@UserId AND RevokedAt IS NULL;
            """, ct, ("@Hash", SqlDbType.VarChar, PasswordHashing.Hash(temporary)), ("@Now", SqlDbType.DateTime2, now), ("@UserId", SqlDbType.UniqueIdentifier, userId));
        await SqlIdentityService.AuditAsync(connection, transaction, "password_reset", "success", userId, actor, context.TenantId, address, null, ct);
        return new AdminTemporaryPassword(temporary);
    }, ct);

    public Task<AdminUser> UnlockAsync(RequestContext context, string id, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var userId = ParseUser(id);
        _ = await MembershipAsync(connection, transaction, context, userId, ct) ?? throw NotFound();
        await SqlIdentityService.ExecuteAsync(connection, transaction, "UPDATE drp.Users SET FailedAttempts=0, LockoutUntil=NULL WHERE UserId=@UserId", ct, ("@UserId", SqlDbType.UniqueIdentifier, userId));
        await SqlIdentityService.AuditAsync(connection, transaction, "user_unlock", "success", userId, actor, context.TenantId, address, null, ct);
        return (await ReadUsersAsync(connection, transaction, context, userId, ct)).Single();
    }, ct);

    // ── Internals ──────────────────────────────────────────────────────────────

    /// <summary>Runs in one serializable transaction after checking that the caller administers this workspace.</summary>
    private async Task<T> RunAsync<T>(RequestContext context, Func<SqlConnection, SqlTransaction, Guid, Task<T>> action, CancellationToken ct)
    {
        try
        {
            await using var connection = await factory.OpenAsync(ct);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            if (context.Issuer != drpIssuer || !Guid.TryParseExact(context.UserId, "D", out var actor)) throw Forbidden();
            await using (var check = Command(connection, transaction, context, """
                SELECT COUNT(*) FROM drp.Memberships m JOIN drp.Users u ON u.UserId=@Actor AND u.IsEnabled=1
                WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@Issuer AND m.Subject=@Subject AND m.IsEnabled=1 AND m.CanManageUsers=1
                """))
            {
                check.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = actor;
                check.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
                check.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = context.UserId;
                if ((int)(await check.ExecuteScalarAsync(ct))! != 1) throw Forbidden();
            }
            var result = await action(connection, transaction, actor);
            await transaction.CommitAsync(ct);
            return result;
        }
        catch (SqlException error) when (error.Number is 51041 or 51042 or 547)
        {
            throw Invalid("A dataset or report in the list does not belong to this workspace.");
        }
        catch (SqlException error) when (error.Number is 2601 or 2627)
        {
            throw new PlatformException(409, "login_name_taken", "This login name is already used. Choose another one.");
        }
        catch (SqlException) { throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable."); }
    }

    /// <summary>Replaces a membership's dataset and report grants as a whole; each must belong to this workspace.</summary>
    private static async Task ReplaceGrantsAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid membership,
        IReadOnlyList<AdminDatasetGrant> datasets, IReadOnlyList<AdminArtifactGrant> artifacts, CancellationToken ct)
    {
        Validation.Require(datasets.Count <= 1000 && artifacts.Count <= 1000);
        var datasetIds = datasets.Select(item => item?.DatasetId ?? "").ToArray();
        Validation.Require(datasetIds.All(item => item.Length is > 0 and <= 200) && datasetIds.Distinct(StringComparer.Ordinal).Count() == datasetIds.Length, "Each dataset can be listed once.");
        var artifactIds = artifacts.Select(item => ParseArtifact(item?.ArtifactId)).ToArray();
        Validation.Require(artifactIds.Distinct().Count() == artifactIds.Length, "Each report can be listed once.");
        await using (var clear = Command(connection, transaction, context, """
            DELETE drp.DatasetGrants WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
            DELETE drp.ArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
            """))
        {
            clear.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            await clear.ExecuteNonQueryAsync(ct);
        }
        foreach (var grant in datasets.Where(item => item.CanRead || item.CanQuery))
        {
            await using var insert = Command(connection, transaction, context, """
                IF NOT EXISTS(SELECT 1 FROM drp.Datasets WHERE TenantId=@TenantId AND DatasetId=@DatasetId AND IsEnabled=1) THROW 51041,'Unknown dataset.',1;
                INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES(@TenantId,@AppId,@MembershipId,@DatasetId,1,@CanQuery,1);
                """);
            insert.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            insert.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = grant.DatasetId;
            insert.Parameters.Add("@CanQuery", SqlDbType.Bit).Value = grant.CanQuery;
            await insert.ExecuteNonQueryAsync(ct);
        }
        for (var index = 0; index < artifacts.Count; index++)
        {
            var grant = artifacts[index];
            if (!(grant.CanRead || grant.CanEdit || grant.CanPublish || grant.CanExecute || grant.CanExport)) continue;
            await using var insert = Command(connection, transaction, context, """
                IF NOT EXISTS(SELECT 1 FROM drp.Artifacts WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId) THROW 51042,'Unknown report.',1;
                INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,IsEnabled,CanExport) VALUES(@TenantId,@AppId,@ArtifactId,@MembershipId,1,@Edit,@Publish,@Execute,1,@Export);
                """);
            insert.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            insert.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = artifactIds[index];
            insert.Parameters.Add("@Edit", SqlDbType.Bit).Value = grant.CanEdit;
            insert.Parameters.Add("@Publish", SqlDbType.Bit).Value = grant.CanPublish;
            insert.Parameters.Add("@Execute", SqlDbType.Bit).Value = grant.CanExecute || grant.CanExport;
            insert.Parameters.Add("@Export", SqlDbType.Bit).Value = grant.CanExport;
            await insert.ExecuteNonQueryAsync(ct);
        }
    }

    private async Task<Guid?> MembershipAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid userId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context, "SELECT MembershipId FROM drp.Memberships WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND Issuer=@Issuer AND Subject=@Subject");
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
        command.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = SqlIdentityService.Subject(userId);
        return await command.ExecuteScalarAsync(ct) is Guid id ? id : null;
    }

    private async Task<IReadOnlyList<AdminUser>> ReadUsersAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid? only, CancellationToken ct)
    {
        var now = time.GetUtcNow().UtcDateTime;
        var rows = new List<(Guid Membership, AdminUser User)>();
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP (1000) u.UserId,u.LoginName,u.DisplayName,u.Email,m.IsEnabled,u.LockoutUntil,u.MustChangePassword,u.LastSignInAt,m.CanManageUsers,m.CanCreateArtifact,
                   p.CanDiscover,p.CanManage,p.CanPublish,p.CanManageSources,m.MembershipId
            FROM drp.Memberships m
            JOIN drp.Users u ON u.UserId=TRY_CONVERT(uniqueidentifier,m.Subject)
            LEFT JOIN drp.DatasetAuthorPermissions p ON p.TenantId=m.TenantId AND p.AppId=m.AppId AND p.MembershipId=m.MembershipId AND p.IsEnabled=1
            WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@Issuer AND (@Only IS NULL OR u.UserId=@Only)
            ORDER BY u.DisplayName,u.LoginName
            """))
        {
            command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
            command.Parameters.Add("@Only", SqlDbType.UniqueIdentifier).Value = (object?)only ?? DBNull.Value;
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                bool Flag(int ordinal) => !reader.IsDBNull(ordinal) && reader.GetBoolean(ordinal);
                var lastSignIn = reader.IsDBNull(7) ? (DateTimeOffset?)null : new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(7), DateTimeKind.Utc));
                rows.Add((reader.GetGuid(14), new AdminUser(SqlIdentityService.Subject(reader.GetGuid(0)), reader.GetString(1), reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3),
                    reader.GetBoolean(4), !reader.IsDBNull(5) && reader.GetDateTime(5) > now, reader.GetBoolean(6), lastSignIn, reader.GetBoolean(8), reader.GetBoolean(9),
                    new AdminAuthorRights(Flag(10), Flag(11), Flag(12), Flag(13)), [], [])));
            }
        }
        var (datasets, artifacts) = await ReadGrantsAsync(connection, transaction, context, ct);
        return rows.Select(row => row.User with
        {
            Datasets = datasets.TryGetValue(row.Membership, out var d) ? d : [],
            Artifacts = artifacts.TryGetValue(row.Membership, out var a) ? a : [],
        }).ToArray();
    }

    private static async Task<(Dictionary<Guid, List<AdminDatasetGrant>> Datasets, Dictionary<Guid, List<AdminArtifactGrant>> Artifacts)> ReadGrantsAsync(
        SqlConnection connection, SqlTransaction transaction, RequestContext context, CancellationToken ct)
    {
        var datasets = new Dictionary<Guid, List<AdminDatasetGrant>>();
        await using (var command = Command(connection, transaction, context, "SELECT MembershipId,DatasetId,CanRead,CanQuery FROM drp.DatasetGrants WHERE TenantId=@TenantId AND AppId=@AppId AND IsEnabled=1 ORDER BY DatasetId"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                (datasets.TryGetValue(reader.GetGuid(0), out var list) ? list : datasets[reader.GetGuid(0)] = []).Add(new(reader.GetString(1), reader.GetBoolean(2), reader.GetBoolean(3)));
        var artifacts = new Dictionary<Guid, List<AdminArtifactGrant>>();
        await using (var command = Command(connection, transaction, context, "SELECT MembershipId,ArtifactId,CanRead,CanEdit,CanPublish,CanExecute,CanExport FROM drp.ArtifactGrants WHERE TenantId=@TenantId AND AppId=@AppId AND IsEnabled=1"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct))
                (artifacts.TryGetValue(reader.GetGuid(0), out var list) ? list : artifacts[reader.GetGuid(0)] = [])
                    .Add(new(ArtifactId(reader.GetGuid(1)), reader.GetBoolean(2), reader.GetBoolean(3), reader.GetBoolean(4), reader.GetBoolean(5), reader.GetBoolean(6)));
        return (datasets, artifacts);
    }

    private static SqlCommand Command(SqlConnection connection, SqlTransaction transaction, RequestContext context, string sql)
    {
        var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = 10 };
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = context.TenantId;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = context.AppId;
        return command;
    }

    private static string ArtifactId(Guid id) => "a-" + id.ToString("N");
    private static Guid ParseArtifact(string? id) => id is not null && id.StartsWith("a-", StringComparison.Ordinal) && Guid.TryParseExact(id.AsSpan(2), "N", out var value) ? value : throw Invalid("Unknown report.");
    private static Guid ParseUser(string id) => Guid.TryParseExact(id, "D", out var value) ? value : throw NotFound();
    private static string CleanName(string? value)
    {
        var name = value?.Trim() ?? "";
        if (name.Length is 0 or > 200 || name.Any(char.IsControl)) throw Invalid("Display names have 1 to 200 characters.");
        return name;
    }
    private static string? CleanEmail(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var email = value.Trim();
        if (email.Length > 254 || !EmailPattern().IsMatch(email)) throw Invalid("Enter a valid email address or leave it empty.");
        return email;
    }
}
