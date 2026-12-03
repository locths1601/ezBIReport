using System.Data;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Infrastructure.Identity;

namespace Reporting.Migrations;

/// <summary>
/// ADR-026: creates the first administrator of a workspace from the command line (operator only).
/// A new account gets a temporary password, printed once, that must be changed at the first sign-in.
/// An existing account is added to the workspace as administrator; its password is not touched.
/// </summary>
public static partial class AdminBootstrap
{
    [GeneratedRegex("^[A-Za-z0-9][A-Za-z0-9._@-]{2,99}$", RegexOptions.CultureInvariant)] private static partial Regex LoginPattern();
    [GeneratedRegex("^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$", RegexOptions.CultureInvariant)] private static partial Regex IdPattern();

    public sealed record Result(Guid UserId, bool Created, string? TemporaryPassword);

    public static async Task<Result> CreateAdminAsync(string connectionString, string issuer, string tenantId, string appId, string loginName, string displayName, CancellationToken ct)
    {
        if (!Uri.TryCreate(issuer, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps) throw new InvalidOperationException("DRP_IDENTITY_ISSUER must be the HTTPS issuer configured as Identity:Issuer.");
        if (!IdPattern().IsMatch(tenantId) || !IdPattern().IsMatch(appId)) throw new InvalidOperationException("Tenant and app IDs are letters, digits, dots, underscores or hyphens.");
        if (!LoginPattern().IsMatch(loginName)) throw new InvalidOperationException("Login names have 3 to 100 letters, digits, dots, underscores, hyphens or @.");
        displayName = displayName.Trim();
        if (displayName.Length is 0 or > 200) throw new InvalidOperationException("Display names have 1 to 200 characters.");

        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        SqlCommand Command(string sql)
        {
            var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = 30 };
            command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = tenantId;
            command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = appId;
            command.Parameters.Add("@LoginName", SqlDbType.NVarChar, 100).Value = loginName;
            command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = issuer;
            return command;
        }

        await using (var enrolled = Command("SELECT COUNT(*) FROM drp.ApplicationTenants WHERE TenantId=@TenantId AND AppId=@AppId AND IsEnabled=1"))
            if ((int)(await enrolled.ExecuteScalarAsync(ct))! != 1) throw new InvalidOperationException("The tenant and app must be enrolled and enabled (drp.ApplicationTenants).");

        Guid userId;
        string? temporary = null;
        await using (var find = Command("SELECT UserId FROM drp.Users WITH(UPDLOCK,HOLDLOCK) WHERE LoginName=@LoginName"))
        {
            var existing = await find.ExecuteScalarAsync(ct);
            if (existing is Guid id) userId = id;
            else
            {
                userId = Guid.NewGuid();
                temporary = PasswordPolicy.Temporary();
                await using var insert = Command("""
                    INSERT drp.Users(UserId,LoginName,DisplayName,PasswordHash,IsEnabled,MustChangePassword,PasswordChangedAt) VALUES(@UserId,@LoginName,@DisplayName,@Hash,1,1,SYSUTCDATETIME())
                    """);
                insert.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
                insert.Parameters.Add("@DisplayName", SqlDbType.NVarChar, 200).Value = displayName;
                insert.Parameters.Add("@Hash", SqlDbType.VarChar, 200).Value = PasswordHashing.Hash(temporary);
                await insert.ExecuteNonQueryAsync(ct);
            }
        }
        await using (var membership = Command("""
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
            INSERT drp.AuthAudit(Event,Outcome,UserId,TenantId,Detail) VALUES(N'admin_bootstrap',N'success',@UserId,@TenantId,@AppId);
            """))
        {
            membership.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = userId.ToString("D");
            membership.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
            await membership.ExecuteNonQueryAsync(ct);
        }
        await transaction.CommitAsync(ct);
        return new(userId, temporary is not null, temporary);
    }

    /// <summary>
    /// ADR-032 D4 / TASK-031: the operator's way to reset the password of any DRP account, including one shared by several
    /// workspaces, which workspace administrators cannot reset. Prints a temporary password once (handled by the caller), clears
    /// the lockout, forces a change at the next sign-in and ends every session of the account. Audited as
    /// <c>account_password_reset</c> with no actor (the command line).
    /// </summary>
    public static async Task<string> ResetPasswordAsync(string connectionString, string loginName, CancellationToken ct)
    {
        if (!LoginPattern().IsMatch(loginName)) throw new InvalidOperationException("Login names have 3 to 100 letters, digits, dots, underscores, hyphens or @.");
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var temporary = PasswordPolicy.Temporary();
        await using var command = new SqlCommand("""
            DECLARE @UserId uniqueidentifier = (SELECT UserId FROM drp.Users WITH(UPDLOCK,HOLDLOCK) WHERE LoginName=@LoginName);
            IF @UserId IS NULL THROW 51050, 'Unknown login name.', 1;
            UPDATE drp.Users SET PasswordHash=@Hash, MustChangePassword=1, PasswordChangedAt=SYSUTCDATETIME(), FailedAttempts=0, LockoutUntil=NULL WHERE UserId=@UserId;
            UPDATE drp.RefreshTokens SET RevokedAt=SYSUTCDATETIME() WHERE UserId=@UserId AND RevokedAt IS NULL;
            INSERT drp.AuthAudit(Event,Outcome,UserId,Detail) VALUES(N'account_password_reset',N'success',@UserId,N'cli');
            """, connection, transaction) { CommandTimeout = 30 };
        command.Parameters.Add("@LoginName", SqlDbType.NVarChar, 100).Value = loginName;
        command.Parameters.Add("@Hash", SqlDbType.VarChar, 200).Value = PasswordHashing.Hash(temporary);
        try { await command.ExecuteNonQueryAsync(ct); }
        catch (SqlException error) when (error.Number == 51050) { throw new InvalidOperationException("No DRP account has this login name."); }
        await transaction.CommitAsync(ct);
        return temporary;
    }

    /// <summary>
    /// ADR-032 D2 / TASK-032: grants or revokes the platform administrator role of an existing DRP account. Only this
    /// command line (an admin connection) can do it; the API's runtime role can only read the list. Audited as
    /// <c>platform_admin_grant</c> or <c>platform_admin_revoke</c> with no actor.
    /// </summary>
    public static async Task<bool> SetPlatformAdministratorAsync(string connectionString, string loginName, bool grant, CancellationToken ct)
    {
        if (!LoginPattern().IsMatch(loginName)) throw new InvalidOperationException("Login names have 3 to 100 letters, digits, dots, underscores, hyphens or @.");
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        await using var command = new SqlCommand("""
            DECLARE @UserId uniqueidentifier = (SELECT UserId FROM drp.Users WITH(UPDLOCK,HOLDLOCK) WHERE LoginName=@LoginName);
            IF @UserId IS NULL THROW 51050, 'Unknown login name.', 1;
            DECLARE @Changed int = 0;
            IF @Grant=1 AND NOT EXISTS(SELECT 1 FROM drp.PlatformAdministrators WITH(UPDLOCK,HOLDLOCK) WHERE UserId=@UserId)
            BEGIN INSERT drp.PlatformAdministrators(UserId) VALUES(@UserId); SET @Changed=1; END;
            IF @Grant=0 BEGIN DELETE drp.PlatformAdministrators WHERE UserId=@UserId; SET @Changed=@@ROWCOUNT; END;
            IF @Changed=1 INSERT drp.AuthAudit(Event,Outcome,UserId,Detail) VALUES(CASE WHEN @Grant=1 THEN N'platform_admin_grant' ELSE N'platform_admin_revoke' END,N'success',@UserId,N'cli');
            SELECT @Changed;
            """, connection, transaction) { CommandTimeout = 30 };
        command.Parameters.Add("@LoginName", SqlDbType.NVarChar, 100).Value = loginName;
        command.Parameters.Add("@Grant", SqlDbType.Bit).Value = grant;
        int changed;
        try { changed = (int)(await command.ExecuteScalarAsync(ct))!; }
        catch (SqlException error) when (error.Number == 51050) { throw new InvalidOperationException("No DRP account has this login name."); }
        await transaction.CommitAsync(ct);
        return changed == 1;
    }
}
