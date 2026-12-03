using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-026 phase 1: sign-in with DRP accounts. A refresh token (cookie) proves the session; access tokens
/// (15 minutes) are issued per workspace. Every outcome is audited without passwords or tokens.
/// </summary>
public sealed partial class SqlIdentityService(SqlMetadataConnectionFactory factory, TokenIssuer issuer, TimeProvider? clock = null)
{
    public static readonly TimeSpan RefreshIdle = TimeSpan.FromHours(8);
    public static readonly TimeSpan RefreshAbsolute = TimeSpan.FromDays(7);
    /// <summary>Two tabs may refresh at the same moment; reuse within this time is not treated as theft.</summary>
    public static readonly TimeSpan ReuseGrace = TimeSpan.FromSeconds(10);
    public const int MaxFailedAttempts = 5;
    public static readonly TimeSpan LockoutDuration = TimeSpan.FromMinutes(15);

    private readonly TimeProvider time = clock ?? TimeProvider.System;
    public string Issuer => issuer.Issuer;

    public sealed record RefreshCookie(string Token, DateTimeOffset ExpiresAt);
    public sealed record SignInResult(AuthSession Session, RefreshCookie Cookie);
    public sealed record TokenResult(AuthToken Token, RefreshCookie Cookie);

    private static PlatformException SignInFailed() => new(401, "sign_in_failed", "Sign-in failed. Check your login name and password, or try again in a few minutes.");
    private static PlatformException SessionExpired() => new(401, "session_expired", "Your session has ended. Sign in again.");

    private sealed record UserRow(Guid Id, string LoginName, string DisplayName, string PasswordHash, bool Enabled, bool MustChange, int Failed, DateTime? LockedUntil);
    private sealed record RefreshRow(Guid UserId, Guid FamilyId, DateTime ExpiresAt, DateTime FamilyExpiresAt, DateTime? UsedAt, DateTime? RevokedAt, bool Enabled, bool MustChange, string LoginName, string DisplayName);

    public async Task<SignInResult> LoginAsync(AuthLoginRequest request, string? address, CancellationToken ct)
    {
        Validation.Require(request is not null && request.LoginName is not null && request.Password is not null && request.LoginName.Length <= 100 && request.Password.Length <= 128);
        var loginName = request.LoginName.Trim();
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var user = await FindUserAsync(connection, transaction, loginName, ct);
        var now = time.GetUtcNow().UtcDateTime;
        if (user is null)
        {
            PasswordHashing.Verify(request.Password, PasswordHashing.Decoy, out _); // same work as a real check
            await AuditAsync(connection, transaction, "sign_in", "unknown_user", null, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw SignInFailed();
        }
        var matches = PasswordHashing.Verify(request.Password, user.PasswordHash, out var upgrade);
        if (user.LockedUntil is { } until && until > now)
        {
            await AuditAsync(connection, transaction, "sign_in", "locked", user.Id, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw SignInFailed();
        }
        if (!matches)
        {
            var failed = user.Failed + 1;
            var locks = failed >= MaxFailedAttempts;
            await ExecuteAsync(connection, transaction, "UPDATE drp.Users SET FailedAttempts=@Failed, LockoutUntil=@Until WHERE UserId=@UserId", ct,
                ("@Failed", SqlDbType.Int, locks ? 0 : failed), ("@Until", SqlDbType.DateTime2, locks ? now + LockoutDuration : DBNull.Value), ("@UserId", SqlDbType.UniqueIdentifier, user.Id));
            await AuditAsync(connection, transaction, "sign_in", locks ? "locked_now" : "bad_password", user.Id, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw SignInFailed();
        }
        if (!user.Enabled)
        {
            await AuditAsync(connection, transaction, "sign_in", "disabled", user.Id, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw SignInFailed();
        }
        await ExecuteAsync(connection, transaction, """
            UPDATE drp.Users SET FailedAttempts=0, LockoutUntil=NULL, LastSignInAt=@Now, PasswordHash=COALESCE(@Upgrade,PasswordHash) WHERE UserId=@UserId
            """, ct, ("@Now", SqlDbType.DateTime2, now), ("@Upgrade", SqlDbType.VarChar, upgrade ? PasswordHashing.Hash(request.Password) : DBNull.Value), ("@UserId", SqlDbType.UniqueIdentifier, user.Id));
        var cookie = await NewRefreshAsync(connection, transaction, user.Id, Guid.NewGuid(), now + RefreshAbsolute, now, ct);
        var session = new AuthSession(ToUser(user.Id, user.LoginName, user.DisplayName), await WorkspacesAsync(connection, transaction, user.Id, ct), user.MustChange,
            await IsPlatformAdministratorAsync(connection, transaction, user.Id, ct));
        await AuditAsync(connection, transaction, "sign_in", "success", user.Id, null, null, address, null, ct);
        await transaction.CommitAsync(ct);
        return new(session, cookie);
    }

    /// <summary>The signed-in user and their workspaces, from the refresh cookie; nothing rotates.</summary>
    public async Task<AuthSession> SessionAsync(string? refreshToken, CancellationToken ct)
    {
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var row = await ReadRefreshAsync(connection, transaction, refreshToken, ct) ?? throw SessionExpired();
        var now = time.GetUtcNow().UtcDateTime;
        if (row.RevokedAt is not null || row.ExpiresAt <= now || row.FamilyExpiresAt <= now || !row.Enabled || row.UsedAt is { } used && now - used > ReuseGrace) throw SessionExpired();
        var session = new AuthSession(ToUser(row.UserId, row.LoginName, row.DisplayName), await WorkspacesAsync(connection, transaction, row.UserId, ct), row.MustChange,
            await IsPlatformAdministratorAsync(connection, transaction, row.UserId, ct));
        await transaction.CommitAsync(ct);
        return session;
    }

    /// <summary>A 15-minute access token for one workspace; the refresh token rotates.</summary>
    public async Task<TokenResult> TokenAsync(string? refreshToken, AuthTokenRequest request, string? address, CancellationToken ct)
    {
        Validation.Require(request is not null);
        Validation.Id(request!.TenantId);
        Validation.Id(request.AppId);
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        // Every check happens before the refresh token rotates, so a refused request leaves the session as it was.
        var current = await ReadRefreshAsync(connection, transaction, refreshToken, ct) ?? throw SessionExpired();
        if (current.MustChange) throw new PlatformException(403, "password_change_required", "Change your temporary password before you continue.");
        var workspace = (await WorkspacesAsync(connection, transaction, current.UserId, ct))
            .FirstOrDefault(item => item.TenantId == request.TenantId && item.AppId == request.AppId);
        if (workspace is null)
        {
            await AuditAsync(connection, transaction, "token", "no_workspace", current.UserId, null, request.TenantId, address, request.AppId, ct);
            await transaction.CommitAsync(ct);
            throw new PlatformException(403, "workspace_unavailable", "You do not have access to this workspace.");
        }
        var (row, cookie) = await RotateAsync(connection, transaction, refreshToken, address, ct);
        var (token, expires) = issuer.Issue(Subject(row.UserId), workspace.TenantId, workspace.AppId, row.DisplayName);
        await transaction.CommitAsync(ct);
        var lifetime = (int)Math.Round((expires - time.GetUtcNow()).TotalSeconds);
        return new(new AuthToken(token, "Bearer", lifetime, ToUser(row.UserId, row.LoginName, row.DisplayName), workspace), cookie);
    }

    public sealed record PlatformTokenResult(AuthPlatformToken Token, RefreshCookie Cookie);

    /// <summary>
    /// ADR-032 D2: a 15-minute platform token for a platform administrator; the refresh token rotates. Like a workspace
    /// token, every check happens before rotation, so a refused request leaves the session as it was.
    /// </summary>
    public async Task<PlatformTokenResult> PlatformTokenAsync(string? refreshToken, string? address, CancellationToken ct)
    {
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var current = await ReadRefreshAsync(connection, transaction, refreshToken, ct) ?? throw SessionExpired();
        if (current.MustChange) throw new PlatformException(403, "password_change_required", "Change your temporary password before you continue.");
        if (!await IsPlatformAdministratorAsync(connection, transaction, current.UserId, ct))
        {
            await AuditAsync(connection, transaction, "platform_token", "not_platform_admin", current.UserId, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw new PlatformException(403, "platform_unavailable", "Your account cannot open platform administration.");
        }
        var (row, cookie) = await RotateAsync(connection, transaction, refreshToken, address, ct);
        var (token, expires) = issuer.IssuePlatform(Subject(row.UserId), row.DisplayName);
        await AuditAsync(connection, transaction, "platform_token", "success", row.UserId, null, null, address, null, ct);
        await transaction.CommitAsync(ct);
        var lifetime = (int)Math.Round((expires - time.GetUtcNow()).TotalSeconds);
        return new(new AuthPlatformToken(token, "Bearer", lifetime, ToUser(row.UserId, row.LoginName, row.DisplayName)), cookie);
    }

    /// <summary>ADR-032 D2: an enabled DRP account listed in <c>drp.PlatformAdministrators</c>, read on every use.</summary>
    internal static async Task<bool> IsPlatformAdministratorAsync(SqlConnection connection, SqlTransaction transaction, Guid userId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction,
            "SELECT COUNT(*) FROM drp.PlatformAdministrators p JOIN drp.Users u ON u.UserId=p.UserId AND u.IsEnabled=1 WHERE p.UserId=@UserId");
        command.Parameters.Add("@UserId", SqlDbType.UniqueIdentifier).Value = userId;
        return (int)(await command.ExecuteScalarAsync(ct))! == 1;
    }

    /// <summary>
    /// ADR-026 phase 2: OAuth 2.0 client credentials. Unknown client, wrong secret, disabled and expired clients all
    /// get the same <c>invalid_client</c>; the audit row keeps the reason. The token's scopes are the requested ones,
    /// which must be a subset of the client's, or all of the client's.
    /// </summary>
    public async Task<OAuthTokenResponse> ClientTokenAsync(string? clientId, string? clientSecret, string? scope, string? address, CancellationToken ct)
    {
        static OAuthException InvalidClient() => new(401, "invalid_client", "Client authentication failed.");
        var id = ApiClientCredentials.ParseId(clientId);
        var presented = ApiClientCredentials.HashSecret(clientSecret);
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        (string Tenant, string App, string Name, byte[] Hash, string Scopes, bool Enabled, DateTime? ExpiresAt)? row = null;
        await using (var command = Command(connection, transaction, """
            SELECT c.TenantId,c.AppId,c.DisplayName,c.SecretHash,c.Scopes,CAST(CASE WHEN c.IsEnabled=1 AND m.IsEnabled=1 THEN 1 ELSE 0 END AS bit),c.ExpiresAt
            FROM drp.ApiClients c JOIN drp.Memberships m ON m.TenantId=c.TenantId AND m.AppId=c.AppId AND m.MembershipId=c.MembershipId
            WHERE c.ClientId=@ClientId AND c.IsPublicLink=0 -- ADR-029: a public link's hidden client never gets client tokens
            """))
        {
            command.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = id ?? Guid.Empty;
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct))
                row = (reader.GetString(0), reader.GetString(1), reader.GetString(2), (byte[])reader.GetValue(3), reader.GetString(4), reader.GetBoolean(5), reader.IsDBNull(6) ? null : reader.GetDateTime(6));
        }
        var matches = System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(presented, row?.Hash ?? new byte[32]);
        var now = time.GetUtcNow().UtcDateTime;
        var outcome = row is null ? "unknown_client" : !matches ? "bad_secret" : !row.Value.Enabled ? "disabled" : row.Value.ExpiresAt is { } expires && expires <= now ? "expired" : "success";
        if (outcome != "success")
        {
            await AuditAsync(connection, transaction, "client_token", outcome, null, null, row?.Tenant, address, id is null ? null : ApiClientCredentials.FormatId(id.Value), ct);
            await transaction.CommitAsync(ct);
            throw InvalidClient();
        }
        var granted = row!.Value.Scopes.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        string[] scopes;
        if (string.IsNullOrWhiteSpace(scope)) scopes = granted;
        else
        {
            var requested = ApiClientCredentials.Normalize(scope.Split(' ', StringSplitOptions.RemoveEmptyEntries));
            if (requested is null || requested.Any(item => !granted.Contains(item, StringComparer.Ordinal)))
            {
                await AuditAsync(connection, transaction, "client_token", "invalid_scope", null, null, row.Value.Tenant, address, ApiClientCredentials.FormatId(id!.Value), ct);
                await transaction.CommitAsync(ct);
                throw new OAuthException(400, "invalid_scope", "The requested scope is unknown or not allowed for this client.");
            }
            scopes = [.. requested];
        }
        await ExecuteAsync(connection, transaction, "UPDATE drp.ApiClients SET LastUsedAt=@Now WHERE ClientId=@ClientId", ct,
            ("@Now", SqlDbType.DateTime2, now), ("@ClientId", SqlDbType.UniqueIdentifier, id!.Value));
        await AuditAsync(connection, transaction, "client_token", "success", null, null, row.Value.Tenant, address, ApiClientCredentials.FormatId(id.Value), ct);
        var scopeText = string.Join(' ', scopes);
        var (token, expiresAt) = issuer.Issue(ApiClientCredentials.Subject(id.Value), row.Value.Tenant, row.Value.App, row.Value.Name,
            new Dictionary<string, object> { ["scope"] = scopeText, ["client_id"] = ApiClientCredentials.FormatId(id.Value) });
        await transaction.CommitAsync(ct);
        return new OAuthTokenResponse(token, "Bearer", (int)Math.Round((expiresAt - time.GetUtcNow()).TotalSeconds), scopeText);
    }

    public async Task<RefreshCookie> ChangePasswordAsync(string? refreshToken, AuthChangePasswordRequest request, string? address, CancellationToken ct)
    {
        Validation.Require(request is not null && request.CurrentPassword is not null && request.NewPassword is not null && request.NewPassword.Length <= 128 && request.CurrentPassword.Length <= 128);
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, ct);
        var current = await ReadRefreshAsync(connection, transaction, refreshToken, ct) ?? throw SessionExpired();
        var user = await FindUserAsync(connection, transaction, current.LoginName, ct) ?? throw SessionExpired();
        if (!PasswordHashing.Verify(request!.CurrentPassword, user.PasswordHash, out _))
        {
            await AuditAsync(connection, transaction, "password_change", "bad_password", user.Id, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw new PlatformException(400, "invalid_request", "The current password is not correct.");
        }
        var problem = PasswordPolicy.Problem(request.NewPassword, user.LoginName, user.DisplayName)
            ?? (request.NewPassword == request.CurrentPassword ? "Choose a password different from the current one." : null);
        if (problem is not null) throw new PlatformException(400, "invalid_request", problem);
        var (row, cookie) = await RotateAsync(connection, transaction, refreshToken, address, ct);
        var now = time.GetUtcNow().UtcDateTime;
        await ExecuteAsync(connection, transaction, """
            UPDATE drp.Users SET PasswordHash=@Hash, MustChangePassword=0, PasswordChangedAt=@Now, FailedAttempts=0, LockoutUntil=NULL WHERE UserId=@UserId;
            UPDATE drp.RefreshTokens SET RevokedAt=@Now WHERE UserId=@UserId AND FamilyId<>@Family AND RevokedAt IS NULL;
            """, ct, ("@Hash", SqlDbType.VarChar, PasswordHashing.Hash(request.NewPassword)), ("@Now", SqlDbType.DateTime2, now),
            ("@UserId", SqlDbType.UniqueIdentifier, user.Id), ("@Family", SqlDbType.UniqueIdentifier, row.FamilyId));
        await AuditAsync(connection, transaction, "password_change", "success", user.Id, null, null, address, null, ct);
        await transaction.CommitAsync(ct);
        return cookie;
    }

    public async Task LogoutAsync(string? refreshToken, string? address, CancellationToken ct)
    {
        var hash = RefreshTokens.HashOf(refreshToken);
        if (hash is null) return;
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        Guid? user = null;
        await using (var command = Command(connection, transaction, """
            DECLARE @Family uniqueidentifier, @User uniqueidentifier;
            SELECT @Family=FamilyId, @User=UserId FROM drp.RefreshTokens WHERE TokenHash=@Hash;
            UPDATE drp.RefreshTokens SET RevokedAt=@Now WHERE FamilyId=@Family AND RevokedAt IS NULL;
            SELECT @User;
            """))
        {
            command.Parameters.Add("@Hash", SqlDbType.Binary, 32).Value = hash;
            command.Parameters.Add("@Now", SqlDbType.DateTime2).Value = time.GetUtcNow().UtcDateTime;
            var value = await command.ExecuteScalarAsync(ct);
            if (value is Guid id) user = id;
        }
        if (user is not null) await AuditAsync(connection, transaction, "sign_out", "success", user, null, null, address, null, ct);
        await transaction.CommitAsync(ct);
    }

    public static string Subject(Guid userId) => userId.ToString("D");

    // ── Refresh tokens ─────────────────────────────────────────────────────────

    private async Task<(RefreshRow Row, RefreshCookie Cookie)> RotateAsync(SqlConnection connection, SqlTransaction transaction, string? refreshToken, string? address, CancellationToken ct)
    {
        var row = await ReadRefreshAsync(connection, transaction, refreshToken, ct);
        var now = time.GetUtcNow().UtcDateTime;
        if (row is null) throw SessionExpired();
        if (row.UsedAt is { } used && now - used > ReuseGrace)
        {
            // A refresh token used twice was copied: end the whole session family.
            await ExecuteAsync(connection, transaction, "UPDATE drp.RefreshTokens SET RevokedAt=@Now WHERE FamilyId=@Family AND RevokedAt IS NULL", ct,
                ("@Now", SqlDbType.DateTime2, now), ("@Family", SqlDbType.UniqueIdentifier, row.FamilyId));
            await AuditAsync(connection, transaction, "refresh", "reuse_detected", row.UserId, null, null, address, null, ct);
            await transaction.CommitAsync(ct);
            throw SessionExpired();
        }
        if (row.RevokedAt is not null || row.ExpiresAt <= now || row.FamilyExpiresAt <= now || !row.Enabled) throw SessionExpired();
        await ExecuteAsync(connection, transaction, "UPDATE drp.RefreshTokens SET UsedAt=COALESCE(UsedAt,@Now) WHERE TokenHash=@Hash", ct,
            ("@Now", SqlDbType.DateTime2, now), ("@Hash", SqlDbType.Binary, RefreshTokens.HashOf(refreshToken)!));
        var cookie = await NewRefreshAsync(connection, transaction, row.UserId, row.FamilyId, row.FamilyExpiresAt, now, ct);
        return (row, cookie);
    }

    private static async Task<RefreshRow?> ReadRefreshAsync(SqlConnection connection, SqlTransaction transaction, string? refreshToken, CancellationToken ct)
    {
        var hash = RefreshTokens.HashOf(refreshToken);
        if (hash is null) return null;
        await using var command = Command(connection, transaction, """
            SELECT r.UserId,r.FamilyId,r.ExpiresAt,r.FamilyExpiresAt,r.UsedAt,r.RevokedAt,u.IsEnabled,u.MustChangePassword,u.LoginName,u.DisplayName
            FROM drp.RefreshTokens r WITH(UPDLOCK,ROWLOCK) JOIN drp.Users u ON u.UserId=r.UserId WHERE r.TokenHash=@Hash
            """);
        command.Parameters.Add("@Hash", SqlDbType.Binary, 32).Value = hash;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        return new(reader.GetGuid(0), reader.GetGuid(1), reader.GetDateTime(2), reader.GetDateTime(3), reader.IsDBNull(4) ? null : reader.GetDateTime(4),
            reader.IsDBNull(5) ? null : reader.GetDateTime(5), reader.GetBoolean(6), reader.GetBoolean(7), reader.GetString(8), reader.GetString(9));
    }

    private async Task<RefreshCookie> NewRefreshAsync(SqlConnection connection, SqlTransaction transaction, Guid userId, Guid familyId, DateTime familyExpires, DateTime now, CancellationToken ct)
    {
        var token = RefreshTokens.Create();
        var expires = now + RefreshIdle < familyExpires ? now + RefreshIdle : familyExpires;
        await ExecuteAsync(connection, transaction, """
            INSERT drp.RefreshTokens(TokenHash,UserId,FamilyId,IssuedAt,ExpiresAt,FamilyExpiresAt) VALUES(@Hash,@UserId,@Family,@Now,@Expires,@FamilyExpires)
            """, ct, ("@Hash", SqlDbType.Binary, RefreshTokens.HashOf(token)!), ("@UserId", SqlDbType.UniqueIdentifier, userId), ("@Family", SqlDbType.UniqueIdentifier, familyId),
            ("@Now", SqlDbType.DateTime2, now), ("@Expires", SqlDbType.DateTime2, expires), ("@FamilyExpires", SqlDbType.DateTime2, familyExpires));
        return new(token, new DateTimeOffset(DateTime.SpecifyKind(expires, DateTimeKind.Utc)));
    }

    // ── Users and workspaces ───────────────────────────────────────────────────

    private static async Task<UserRow?> FindUserAsync(SqlConnection connection, SqlTransaction transaction, string loginName, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            SELECT UserId,LoginName,DisplayName,PasswordHash,IsEnabled,MustChangePassword,FailedAttempts,LockoutUntil
            FROM drp.Users WITH(UPDLOCK,ROWLOCK) WHERE LoginName=@LoginName
            """);
        command.Parameters.Add("@LoginName", SqlDbType.NVarChar, 100).Value = loginName;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        return new(reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4), reader.GetBoolean(5), reader.GetInt32(6), reader.IsDBNull(7) ? null : reader.GetDateTime(7));
    }

    private async Task<IReadOnlyList<AuthWorkspace>> WorkspacesAsync(SqlConnection connection, SqlTransaction transaction, Guid userId, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, """
            SELECT TOP (100) m.TenantId,t.Name,m.AppId,a.Name,c.CanManageUsers
            FROM drp.Memberships m
            JOIN drp.EffectiveMembershipCapabilities c ON c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId
            JOIN drp.Tenants t ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications a ON a.AppId=m.AppId AND a.IsEnabled=1
            JOIN drp.ApplicationTenants x ON x.TenantId=m.TenantId AND x.AppId=m.AppId AND x.IsEnabled=1
            WHERE m.Issuer=@Issuer AND m.Subject=@Subject AND m.IsEnabled=1
            ORDER BY t.Name,a.Name
            """);
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = issuer.Issuer;
        command.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = Subject(userId);
        var result = new List<AuthWorkspace>();
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct)) result.Add(new(reader.GetString(0), reader.GetString(1), reader.GetString(2), reader.GetString(3), reader.GetBoolean(4)));
        return result;
    }

    private static AuthUser ToUser(Guid id, string loginName, string displayName) => new(Subject(id), loginName, displayName);

    // ── SQL helpers ────────────────────────────────────────────────────────────

    internal static SqlCommand Command(SqlConnection connection, SqlTransaction transaction, string sql) => new(sql, connection, transaction) { CommandTimeout = 10 };

    internal static async Task ExecuteAsync(SqlConnection connection, SqlTransaction transaction, string sql, CancellationToken ct, params (string Name, SqlDbType Type, object Value)[] parameters)
    {
        await using var command = Command(connection, transaction, sql);
        foreach (var (name, type, value) in parameters) command.Parameters.Add(name, type).Value = value;
        await command.ExecuteNonQueryAsync(ct);
    }

    /// <summary>ADR-028: an API client's current state, read on every embed request and when minting.</summary>
    public sealed record ClientState(bool Active, IReadOnlyList<string> Scopes, DateTimeOffset? ExpiresAt);

    /// <summary>
    /// ADR-028: the current scopes, state and expiry of the API client behind a token subject, so a change to the client
    /// (scopes removed, expiry reached, disabled) applies to its embed tokens on the next request. Null when unknown.
    /// </summary>
    public async Task<ClientState?> ClientStateAsync(string? subject, CancellationToken ct)
    {
        if (ApiClientCredentials.ParseSubject(subject) is not { } id) return null;
        await using var connection = await factory.OpenAsync(ct);
        await using var command = new SqlCommand("""
            SELECT c.Scopes,CAST(CASE WHEN c.IsEnabled=1 AND m.IsEnabled=1 THEN 1 ELSE 0 END AS bit),c.ExpiresAt
            FROM drp.ApiClients c JOIN drp.Memberships m ON m.TenantId=c.TenantId AND m.AppId=c.AppId AND m.MembershipId=c.MembershipId
            WHERE c.ClientId=@ClientId
            """, connection);
        command.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = id;
        await using var reader = await command.ExecuteReaderAsync(ct);
        if (!await reader.ReadAsync(ct)) return null;
        DateTimeOffset? expires = reader.IsDBNull(2) ? null : new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(2), DateTimeKind.Utc));
        var active = reader.GetBoolean(1) && (expires is null || expires > time.GetUtcNow());
        return new ClientState(active, reader.GetString(0).Split(' ', StringSplitOptions.RemoveEmptyEntries), expires);
    }

    /// <summary>ADR-028: records an embed token issue or refusal. The detail names the client and artifact, never the token.</summary>
    public async Task AuditEmbedAsync(string tenantId, bool issued, string detail, string? address, CancellationToken ct)
    {
        await using var connection = await factory.OpenAsync(ct);
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(ct);
        await AuditAsync(connection, transaction, "embed_token", issued ? "success" : "refused", null, null, tenantId, address, detail, ct);
        await transaction.CommitAsync(ct);
    }

    internal static async Task AuditAsync(SqlConnection connection, SqlTransaction transaction, string action, string outcome, Guid? userId, Guid? actor, string? tenantId, string? address, string? detail, CancellationToken ct)
        => await ExecuteAsync(connection, transaction, """
            INSERT drp.AuthAudit(Event,Outcome,UserId,ActorUserId,TenantId,ClientAddress,Detail) VALUES(@Event,@Outcome,@UserId,@Actor,@TenantId,@Address,@Detail)
            """, ct, ("@Event", SqlDbType.NVarChar, action), ("@Outcome", SqlDbType.NVarChar, outcome), ("@UserId", SqlDbType.UniqueIdentifier, (object?)userId ?? DBNull.Value),
            ("@Actor", SqlDbType.UniqueIdentifier, (object?)actor ?? DBNull.Value), ("@TenantId", SqlDbType.NVarChar, (object?)tenantId ?? DBNull.Value),
            ("@Address", SqlDbType.NVarChar, (object?)Truncate(address, 64) ?? DBNull.Value), ("@Detail", SqlDbType.NVarChar, (object?)Truncate(detail, 300) ?? DBNull.Value));

    private static string? Truncate(string? value, int length) => value is null ? null : value.Length <= length ? value : value[..length];
}
