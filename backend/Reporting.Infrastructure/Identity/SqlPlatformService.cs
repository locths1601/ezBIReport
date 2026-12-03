using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-032 / TASK-032: platform administration. A platform administrator (a DRP account in
/// <c>drp.PlatformAdministrators</c>, granted from the command line only) creates, renames and turns workspaces on or
/// off, manages each workspace's administrators and handles account-level actions on shared accounts. The role gives no
/// data access: responses carry counts, never names of datasets or reports, and no route here reads tenant data.
/// Every call checks the role in the database inside its own transaction, and every change is audited.
/// </summary>
public sealed partial class SqlPlatformService(SqlMetadataConnectionFactory factory, string drpIssuer, string? defaultAppId, bool publicLinksAvailable, TimeProvider? clock = null)
{
    private readonly TimeProvider time = clock ?? TimeProvider.System;
    [GeneratedRegex("^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$", RegexOptions.CultureInvariant)] private static partial Regex IdPattern();
    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._@-]{2,99}$", RegexOptions.CultureInvariant)] private static partial Regex LoginPattern();
    [GeneratedRegex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", RegexOptions.CultureInvariant)] private static partial Regex EmailPattern();

    private static PlatformException Forbidden() => new(403, "forbidden", "Only platform administrators can do this.");
    private static PlatformException NotFound() => new(404, "not_found", "Resource not found.");
    private static PlatformException UnknownLogin() => new(404, "account_not_found", "No DRP account has this login name.");
    private static PlatformException Invalid(string message) => new(400, "invalid_request", message);

    public sealed record Caller(Guid UserId, string? Address);

    // ── Workspaces ─────────────────────────────────────────────────────────────

    public Task<PlatformWorkspaceList> ListAsync(Caller caller, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        var workspaces = await ReadWorkspacesAsync(connection, transaction, null, null, ct);
        var applications = new List<PlatformApplication>();
        await using (var command = Command(connection, transaction, "SELECT TOP (200) AppId,Name FROM drp.Applications WHERE IsEnabled=1 ORDER BY Name,AppId"))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) applications.Add(new(reader.GetString(0), reader.GetString(1)));
        var preferred = applications.Any(app => app.AppId == defaultAppId) ? defaultAppId : applications.Count == 1 ? applications[0].AppId : null;
        return new PlatformWorkspaceList(workspaces, applications, preferred, publicLinksAvailable);
    }, ct);

    public Task<PlatformCreatedWorkspace> CreateAsync(Caller caller, PlatformCreateWorkspaceRequest request, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        Validation.Require(request is not null && request.FirstAdmin is not null);
        var tenantId = request!.TenantId?.Trim() ?? "";
        var appId = request.AppId?.Trim() ?? "";
        if (!IdPattern().IsMatch(tenantId)) throw Invalid("Workspace IDs start with a letter and have up to 64 letters, digits, dots, underscores or hyphens.");
        if (!IdPattern().IsMatch(appId)) throw Invalid("Choose an application.");
        var tenantName = CleanName(request.TenantName, "Workspace names have 1 to 200 characters.");
        var loginName = request.FirstAdmin.LoginName?.Trim() ?? "";
        if (!LoginPattern().IsMatch(loginName)) throw Invalid("Login names have 3 to 100 letters, digits, dots, underscores, hyphens or @, and start with a letter or digit.");
        if ((int)(await ScalarAsync(connection, transaction, "SELECT COUNT(*) FROM drp.Applications WHERE AppId=@AppId AND IsEnabled=1", ct, ("@AppId", SqlDbType.NVarChar, appId)))! != 1)
            throw Invalid("Choose an application.");
        if ((int)(await ScalarAsync(connection, transaction, "SELECT COUNT(*) FROM drp.ApplicationTenants WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId", ct,
                ("@TenantId", SqlDbType.NVarChar, tenantId), ("@AppId", SqlDbType.NVarChar, appId)))! != 0)
            throw new PlatformException(409, "workspace_exists", "A workspace with this ID and application already exists.");

        // A new tenant is created with the given name; an existing tenant (another application of it) keeps its name.
        await ExecuteAsync(connection, transaction, """
            IF NOT EXISTS(SELECT 1 FROM drp.Tenants WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId) INSERT drp.Tenants(TenantId,Name,IsEnabled) VALUES(@TenantId,@Name,1);
            INSERT drp.ApplicationTenants(TenantId,AppId,IsEnabled,CreatedBy) VALUES(@TenantId,@AppId,1,@Actor);
            INSERT drp.WorkspaceSettings(TenantId,AppId,PublicLinksEnabled,UpdatedBy) VALUES(@TenantId,@AppId,0,@Actor);
            """, ct, ("@TenantId", SqlDbType.NVarChar, tenantId), ("@AppId", SqlDbType.NVarChar, appId), ("@Name", SqlDbType.NVarChar, tenantName), ("@Actor", SqlDbType.UniqueIdentifier, caller.UserId));

        var existing = await FindUserAsync(connection, transaction, loginName, ct);
        string? temporary = null;
        Guid userId;
        if (existing is { } found) userId = found;
        else
        {
            var displayName = CleanName(request.FirstAdmin.DisplayName, "Enter the new administrator's display name (1 to 200 characters).");
            var email = CleanEmail(request.FirstAdmin.Email);
            userId = Guid.NewGuid();
            temporary = PasswordPolicy.Temporary();
            await ExecuteAsync(connection, transaction, """
                INSERT drp.Users(UserId,LoginName,DisplayName,Email,PasswordHash,IsEnabled,MustChangePassword,PasswordChangedAt) VALUES(@UserId,@LoginName,@DisplayName,@Email,@Hash,1,1,SYSUTCDATETIME());
                """, ct, ("@UserId", SqlDbType.UniqueIdentifier, userId), ("@LoginName", SqlDbType.NVarChar, loginName), ("@DisplayName", SqlDbType.NVarChar, displayName),
                ("@Email", SqlDbType.NVarChar, (object?)email ?? DBNull.Value), ("@Hash", SqlDbType.VarChar, PasswordHashing.Hash(temporary)));
            await SqlIdentityService.AuditAsync(connection, transaction, "user_create", "success", userId, caller.UserId, tenantId, caller.Address, loginName, ct);
        }
        await MakeAdministratorAsync(connection, transaction, tenantId, appId, userId, ct);
        await SqlIdentityService.AuditAsync(connection, transaction, "workspace_create", "success", userId, caller.UserId, tenantId, caller.Address, appId, ct);
        var workspace = (await ReadWorkspacesAsync(connection, transaction, tenantId, appId, ct)).Single();
        var admin = (await ReadAdminsAsync(connection, transaction, tenantId, appId, ct)).Single(item => item.UserId == SqlIdentityService.Subject(userId));
        return new PlatformCreatedWorkspace(workspace, admin, temporary is not null, temporary);
    }, ct);

    public Task<PlatformWorkspace> UpdateAsync(Caller caller, string tenantId, string appId, PlatformUpdateWorkspaceRequest request, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        Validation.Require(request is not null);
        await RequireWorkspaceAsync(connection, transaction, tenantId, appId, ct);
        var name = CleanName(request!.TenantName, "Workspace names have 1 to 200 characters.");
        await ExecuteAsync(connection, transaction, """
            UPDATE drp.Tenants SET Name=@Name WHERE TenantId=@TenantId;
            UPDATE drp.ApplicationTenants SET IsEnabled=@Enabled WHERE TenantId=@TenantId AND AppId=@AppId;
            MERGE drp.WorkspaceSettings WITH(HOLDLOCK) AS target
            USING (SELECT @TenantId AS TenantId, @AppId AS AppId) AS source ON target.TenantId=source.TenantId AND target.AppId=source.AppId
            WHEN MATCHED THEN UPDATE SET PublicLinksEnabled=@PublicLinks, UpdatedAt=SYSUTCDATETIME(), UpdatedBy=@Actor
            WHEN NOT MATCHED THEN INSERT(TenantId,AppId,PublicLinksEnabled,UpdatedBy) VALUES(@TenantId,@AppId,@PublicLinks,@Actor);
            """, ct, ("@Name", SqlDbType.NVarChar, name), ("@TenantId", SqlDbType.NVarChar, tenantId), ("@AppId", SqlDbType.NVarChar, appId),
            ("@Enabled", SqlDbType.Bit, request.Enabled), ("@PublicLinks", SqlDbType.Bit, request.PublicLinksEnabled), ("@Actor", SqlDbType.UniqueIdentifier, caller.UserId));
        await SqlIdentityService.AuditAsync(connection, transaction, "workspace_update", "success", null, caller.UserId, tenantId, caller.Address,
            $"app={appId};enabled={request.Enabled};publicLinks={request.PublicLinksEnabled}", ct);
        return (await ReadWorkspacesAsync(connection, transaction, tenantId, appId, ct)).Single();
    }, ct);

    // ── Workspace administrators ───────────────────────────────────────────────

    public Task<IReadOnlyList<PlatformWorkspaceAdmin>> ListAdminsAsync(Caller caller, string tenantId, string appId, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        await RequireWorkspaceAsync(connection, transaction, tenantId, appId, ct);
        return await ReadAdminsAsync(connection, transaction, tenantId, appId, ct);
    }, ct);

    public Task<PlatformWorkspaceAdmin> AddAdminAsync(Caller caller, string tenantId, string appId, LoginNameRequest request, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        Validation.Require(request is not null);
        await RequireWorkspaceAsync(connection, transaction, tenantId, appId, ct);
        var loginName = request!.LoginName?.Trim() ?? "";
        if (!LoginPattern().IsMatch(loginName)) throw UnknownLogin();
        var userId = await FindUserAsync(connection, transaction, loginName, ct) ?? throw UnknownLogin();
        await MakeAdministratorAsync(connection, transaction, tenantId, appId, userId, ct);
        await SqlIdentityService.AuditAsync(connection, transaction, "workspace_admin_add", "success", userId, caller.UserId, tenantId, caller.Address, appId, ct);
        return (await ReadAdminsAsync(connection, transaction, tenantId, appId, ct)).Single(item => item.UserId == SqlIdentityService.Subject(userId));
    }, ct);

    public Task RemoveAdminAsync(Caller caller, string tenantId, string appId, string userId, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        await RequireWorkspaceAsync(connection, transaction, tenantId, appId, ct);
        var user = ParseUser(userId);
        var admin = (await ReadAdminsAsync(connection, transaction, tenantId, appId, ct)).FirstOrDefault(item => item.UserId == SqlIdentityService.Subject(user)) ?? throw NotFound();
        if (admin.ViaGroup)
            throw new PlatformException(409, "admin_via_group", "This person is an administrator through a group of the workspace. A workspace administrator changes that group.");
        await ExecuteAsync(connection, transaction,
            "UPDATE drp.Memberships SET CanManageUsers=0 WHERE TenantId=@TenantId AND AppId=@AppId AND Issuer=@Issuer AND Subject=@Subject",
            ct, ("@TenantId", SqlDbType.NVarChar, tenantId), ("@AppId", SqlDbType.NVarChar, appId), ("@Issuer", SqlDbType.NVarChar, drpIssuer), ("@Subject", SqlDbType.NVarChar, SqlIdentityService.Subject(user)));
        // ADR-031 guard, here too: a workspace keeps at least one enabled administrator.
        if (!(await ReadAdminsAsync(connection, transaction, tenantId, appId, ct)).Any(item => item.Enabled))
            throw new PlatformException(409, "last_admin", "A workspace needs at least one administrator. Add another administrator first.");
        await SqlIdentityService.AuditAsync(connection, transaction, "workspace_admin_remove", "success", user, caller.UserId, tenantId, caller.Address, appId, ct);
        return true;
    }, ct);

    // ── Accounts (ADR-032 D4: the actions workspace administrators cannot take on shared accounts) ──

    public Task<PlatformAccount> FindAccountAsync(Caller caller, LoginNameRequest request, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        Validation.Require(request is not null);
        var loginName = request!.LoginName?.Trim() ?? "";
        if (!LoginPattern().IsMatch(loginName)) throw UnknownLogin();
        var userId = await FindUserAsync(connection, transaction, loginName, ct) ?? throw UnknownLogin();
        return await ReadAccountAsync(connection, transaction, userId, ct);
    }, ct);

    public Task<AdminTemporaryPassword> ResetPasswordAsync(Caller caller, string userId, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        var user = ParseUser(userId);
        _ = await ReadAccountAsync(connection, transaction, user, ct);
        var temporary = PasswordPolicy.Temporary();
        var now = time.GetUtcNow().UtcDateTime;
        await ExecuteAsync(connection, transaction, """
            UPDATE drp.Users SET PasswordHash=@Hash, MustChangePassword=1, PasswordChangedAt=@Now, FailedAttempts=0, LockoutUntil=NULL WHERE UserId=@UserId;
            UPDATE drp.RefreshTokens SET RevokedAt=@Now WHERE UserId=@UserId AND RevokedAt IS NULL;
            """, ct, ("@Hash", SqlDbType.VarChar, PasswordHashing.Hash(temporary)), ("@Now", SqlDbType.DateTime2, now), ("@UserId", SqlDbType.UniqueIdentifier, user));
        await SqlIdentityService.AuditAsync(connection, transaction, "account_password_reset", "success", user, caller.UserId, null, caller.Address, "platform", ct);
        return new AdminTemporaryPassword(temporary);
    }, ct);

    public Task<PlatformAccount> UnlockAsync(Caller caller, string userId, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        var user = ParseUser(userId);
        _ = await ReadAccountAsync(connection, transaction, user, ct);
        await ExecuteAsync(connection, transaction, "UPDATE drp.Users SET FailedAttempts=0, LockoutUntil=NULL WHERE UserId=@UserId", ct, ("@UserId", SqlDbType.UniqueIdentifier, user));
        await SqlIdentityService.AuditAsync(connection, transaction, "account_unlock", "success", user, caller.UserId, null, caller.Address, "platform", ct);
        return await ReadAccountAsync(connection, transaction, user, ct);
    }, ct);

    public Task<PlatformAccount> UpdateAccountAsync(Caller caller, string userId, PlatformUpdateAccountRequest request, CancellationToken ct) => RunAsync(caller, async (connection, transaction) =>
    {
        Validation.Require(request is not null);
        var user = ParseUser(userId);
        _ = await ReadAccountAsync(connection, transaction, user, ct);
        if (user == caller.UserId && !request!.Enabled)
            throw new PlatformException(409, "cannot_lock_out_self", "You cannot disable your own account. Ask another platform administrator.");
        var now = time.GetUtcNow().UtcDateTime;
        await ExecuteAsync(connection, transaction, """
            UPDATE drp.Users SET IsEnabled=@Enabled WHERE UserId=@UserId;
            IF @Enabled=0 UPDATE drp.RefreshTokens SET RevokedAt=@Now WHERE UserId=@UserId AND RevokedAt IS NULL;
            """, ct, ("@Enabled", SqlDbType.Bit, request!.Enabled), ("@Now", SqlDbType.DateTime2, now), ("@UserId", SqlDbType.UniqueIdentifier, user));
        await SqlIdentityService.AuditAsync(connection, transaction, request.Enabled ? "account_enable" : "account_disable", "success", user, caller.UserId, null, caller.Address, "platform", ct);
        return await ReadAccountAsync(connection, transaction, user, ct);
    }, ct);

    // ── Workspace switches used by other routes ────────────────────────────────

    /// <summary>
    /// ADR-032 D6: the workspace's public-link switch, or null when the workspace has no settings row (enrolled before
    /// migration 016), which keeps the deployment-wide behaviour. Needs no caller: it decides, it reveals nothing.
    /// </summary>
    public async Task<bool?> PublicLinksSwitchAsync(string tenantId, string appId, CancellationToken ct)
    {
        try
        {
            await using var connection = await factory.OpenAsync(ct);
            await using var command = new SqlCommand("SELECT PublicLinksEnabled FROM drp.WorkspaceSettings WHERE TenantId=@TenantId AND AppId=@AppId", connection) { CommandTimeout = 10 };
            command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = tenantId;
            command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = appId;
            return await command.ExecuteScalarAsync(ct) is bool value ? value : null;
        }
        catch (SqlException) { throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable."); }
    }

    // ── Internals ──────────────────────────────────────────────────────────────

    /// <summary>Runs in one serializable transaction after checking, in the database, that the caller is a platform administrator.</summary>
    private async Task<T> RunAsync<T>(Caller caller, Func<SqlConnection, SqlTransaction, Task<T>> action, CancellationToken ct)
    {
        try
        {
            await using var connection = await factory.OpenAsync(ct);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
            if (!await SqlIdentityService.IsPlatformAdministratorAsync(connection, transaction, caller.UserId, ct)) throw Forbidden();
            var result = await action(connection, transaction);
            await transaction.CommitAsync(ct);
            return result;
        }
        catch (SqlException error) when (error.Number is 2601 or 2627)
        {
            throw new PlatformException(409, "workspace_exists", "A workspace with this ID and application already exists.");
        }
        catch (SqlException) { throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable."); }
    }

    private async Task RequireWorkspaceAsync(SqlConnection connection, SqlTransaction transaction, string tenantId, string appId, CancellationToken ct)
    {
        if (!IdPattern().IsMatch(tenantId ?? "") || !IdPattern().IsMatch(appId ?? "")) throw NotFound();
        if ((int)(await ScalarAsync(connection, transaction, "SELECT COUNT(*) FROM drp.ApplicationTenants WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId", ct,
                ("@TenantId", SqlDbType.NVarChar, tenantId!), ("@AppId", SqlDbType.NVarChar, appId!)))! != 1) throw NotFound();
    }

    /// <summary>Gives a person the Admin preset in a workspace (all capabilities, like the command line's create-admin), adding the membership if needed.</summary>
    private async Task MakeAdministratorAsync(SqlConnection connection, SqlTransaction transaction, string tenantId, string appId, Guid userId, CancellationToken ct) =>
        await ExecuteAsync(connection, transaction, """
            DECLARE @MembershipId uniqueidentifier = (SELECT MembershipId FROM drp.Memberships WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND Issuer=@Issuer AND Subject=@Subject);
            IF @MembershipId IS NULL
            BEGIN
                SET @MembershipId = NEWID();
                INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled,CanCreateArtifact,CanManageUsers) VALUES(@TenantId,@AppId,@MembershipId,@Issuer,@Subject,1,1,1);
            END
            ELSE UPDATE drp.Memberships SET IsEnabled=1, CanCreateArtifact=1, CanManageUsers=1 WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
            MERGE drp.DatasetAuthorPermissions WITH(HOLDLOCK) AS target
            USING (SELECT @TenantId AS TenantId, @AppId AS AppId, @MembershipId AS MembershipId) AS source
            ON target.TenantId=source.TenantId AND target.AppId=source.AppId AND target.MembershipId=source.MembershipId
            WHEN MATCHED THEN UPDATE SET CanDiscover=1, CanManage=1, CanPublish=1, CanManageSources=1, IsEnabled=1
            WHEN NOT MATCHED THEN INSERT(TenantId,AppId,MembershipId,CanDiscover,CanManage,CanPublish,IsEnabled,CanManageSources) VALUES(@TenantId,@AppId,@MembershipId,1,1,1,1,1);
            """, ct, ("@TenantId", SqlDbType.NVarChar, tenantId), ("@AppId", SqlDbType.NVarChar, appId), ("@Issuer", SqlDbType.NVarChar, drpIssuer),
            ("@Subject", SqlDbType.NVarChar, SqlIdentityService.Subject(userId)));

    private async Task<IReadOnlyList<PlatformWorkspace>> ReadWorkspacesAsync(SqlConnection connection, SqlTransaction transaction, string? tenantId, string? appId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            SELECT TOP (1000) x.TenantId,t.Name,x.AppId,a.Name,x.IsEnabled,COALESCE(s.PublicLinksEnabled,CAST(1 AS bit)),x.CreatedAt,
              (SELECT COUNT(*) FROM drp.Memberships m JOIN drp.EffectiveMembershipCapabilities c ON c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId AND c.CanManageUsers=1
                 JOIN drp.Users u ON u.UserId=TRY_CONVERT(uniqueidentifier,m.Subject) AND u.IsEnabled=1
               WHERE m.TenantId=x.TenantId AND m.AppId=x.AppId AND m.Issuer=@Issuer AND m.IsEnabled=1),
              (SELECT COUNT(*) FROM drp.Memberships m WHERE m.TenantId=x.TenantId AND m.AppId=x.AppId AND m.Issuer=@Issuer AND m.IsEnabled=1 AND TRY_CONVERT(uniqueidentifier,m.Subject) IS NOT NULL),
              (SELECT COUNT(*) FROM drp.ApiClients k WHERE k.TenantId=x.TenantId AND k.AppId=x.AppId AND k.IsEnabled=1),
              (SELECT COUNT(*) FROM drp.Datasets d WHERE d.TenantId=x.TenantId AND d.IsEnabled=1),
              (SELECT COUNT(*) FROM drp.Artifacts r WHERE r.TenantId=x.TenantId AND r.AppId=x.AppId),
              (SELECT COUNT(*) FROM drp.TenantDataSources ds WHERE ds.TenantId=x.TenantId)
            FROM drp.ApplicationTenants x
            JOIN drp.Tenants t ON t.TenantId=x.TenantId
            JOIN drp.Applications a ON a.AppId=x.AppId
            LEFT JOIN drp.WorkspaceSettings s ON s.TenantId=x.TenantId AND s.AppId=x.AppId
            WHERE (@TenantId IS NULL OR x.TenantId=@TenantId) AND (@AppId IS NULL OR x.AppId=@AppId)
            ORDER BY t.Name,a.Name,x.TenantId
            """);
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = (object?)tenantId ?? DBNull.Value;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = (object?)appId ?? DBNull.Value;
        var result = new List<PlatformWorkspace>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            result.Add(new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4), reader.GetBoolean(5),
                reader.IsDBNull(6) ? null : new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(6), DateTimeKind.Utc)), reader.GetInt32(7),
                new PlatformWorkspaceCounts(reader.GetInt32(8), reader.GetInt32(9), reader.GetInt32(10), reader.GetInt32(11), reader.GetInt32(12))));
        return result;
    }

    /// <summary>Effective administrators (own role or an Admin group, ADR-031) who are DRP accounts.</summary>
    private async Task<IReadOnlyList<PlatformWorkspaceAdmin>> ReadAdminsAsync(SqlConnection connection, SqlTransaction transaction, string tenantId, string appId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            SELECT TOP (500) u.UserId,u.LoginName,u.DisplayName,CAST(CASE WHEN m.IsEnabled=1 AND u.IsEnabled=1 THEN 1 ELSE 0 END AS bit),CAST(CASE WHEN m.CanManageUsers=1 THEN 0 ELSE 1 END AS bit)
            FROM drp.Memberships m
            JOIN drp.EffectiveMembershipCapabilities c ON c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId AND c.CanManageUsers=1
            JOIN drp.Users u ON u.UserId=TRY_CONVERT(uniqueidentifier,m.Subject)
            WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@Issuer
            ORDER BY u.DisplayName,u.LoginName
            """);
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = tenantId;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = appId;
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
        var result = new List<PlatformWorkspaceAdmin>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
            result.Add(new(SqlIdentityService.Subject(reader.GetGuid(0)), reader.GetString(1), reader.GetString(2), reader.GetBoolean(3), reader.GetBoolean(4)));
        return result;
    }

    private async Task<PlatformAccount> ReadAccountAsync(SqlConnection connection, SqlTransaction transaction, Guid userId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            SELECT u.UserId,u.LoginName,u.DisplayName,u.Email,u.IsEnabled,u.LockoutUntil,
              (SELECT COUNT(*) FROM drp.Memberships m WHERE m.Issuer=@Issuer AND m.Subject=@Subject AND m.IsEnabled=1),
              CAST(CASE WHEN EXISTS(SELECT 1 FROM drp.PlatformAdministrators p WHERE p.UserId=u.UserId) THEN 1 ELSE 0 END AS bit)
            FROM drp.Users u WITH(UPDLOCK) WHERE u.UserId=@UserId
            """);
        command.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
        command.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = SqlIdentityService.Subject(userId);
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) throw NotFound();
        var now = time.GetUtcNow().UtcDateTime;
        return new PlatformAccount(SqlIdentityService.Subject(reader.GetGuid(0)), reader.GetString(1), reader.GetString(2), reader.IsDBNull(3) ? null : reader.GetString(3),
            reader.GetBoolean(4), !reader.IsDBNull(5) && reader.GetDateTime(5) > now, reader.GetInt32(6), reader.GetBoolean(7));
    }

    private static async Task<Guid?> FindUserAsync(SqlConnection connection, SqlTransaction transaction, string loginName, CancellationToken ct) =>
        await ScalarAsync(connection, transaction, "SELECT UserId FROM drp.Users WITH(UPDLOCK,HOLDLOCK) WHERE LoginName=@LoginName", ct, ("@LoginName", SqlDbType.NVarChar, loginName)) is Guid id ? id : null;

    private static SqlCommand Command(SqlConnection connection, SqlTransaction transaction, string sql) => new(sql, connection, transaction) { CommandTimeout = 10 };

    private static async Task<object?> ScalarAsync(SqlConnection connection, SqlTransaction transaction, string sql, CancellationToken ct, params (string Name, SqlDbType Type, object Value)[] parameters)
    {
        await using var command = Command(connection, transaction, sql);
        foreach (var (name, type, value) in parameters) command.Parameters.Add(name, type).Value = value;
        return await command.ExecuteScalarAsync(ct);
    }

    private static async Task ExecuteAsync(SqlConnection connection, SqlTransaction transaction, string sql, CancellationToken ct, params (string Name, SqlDbType Type, object Value)[] parameters)
    {
        await using var command = Command(connection, transaction, sql);
        foreach (var (name, type, value) in parameters) command.Parameters.Add(name, type).Value = value;
        await command.ExecuteNonQueryAsync(ct);
    }

    private static Guid ParseUser(string id) => Guid.TryParseExact(id, "D", out var value) ? value : throw NotFound();

    private static string CleanName(string? value, string message)
    {
        var name = value?.Trim() ?? "";
        if (name.Length is 0 or > 200 || name.Any(char.IsControl)) throw Invalid(message);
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
