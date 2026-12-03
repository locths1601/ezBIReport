using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-026 phase 2: workspace administrators manage API clients for other systems. A client is a membership
/// (Subject = <c>client:</c> + id) with dataset and report grants like a user, but never authoring or
/// administration rights. Disabling a client disables its membership, so its current tokens stop working at once.
/// </summary>
public sealed partial class SqlUserAdminService
{
    public const int MaxClientsPerWorkspace = 50;

    public Task<IReadOnlyList<AdminApiClient>> ListClientsAsync(RequestContext context, CancellationToken ct) => RunAsync<IReadOnlyList<AdminApiClient>>(context, async (connection, transaction, actor) =>
        await ReadClientsAsync(connection, transaction, context, null, ct), ct);

    public Task<AdminCreatedApiClient> CreateClientAsync(RequestContext context, AdminCreateApiClientRequest request, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        Validation.Require(request is not null);
        var name = CleanName(request!.Name);
        var scopes = ApiClientCredentials.Normalize(request.Scopes) ?? throw Invalid($"Choose one or more scopes: {string.Join(", ", ApiClientCredentials.Scopes)}.");
        var now = time.GetUtcNow().UtcDateTime;
        var expires = CleanExpiry(request.ExpiresAt, now);
        await using (var count = Command(connection, transaction, context, "SELECT COUNT(*) FROM drp.ApiClients c WITH(UPDLOCK,HOLDLOCK) WHERE c.TenantId=@TenantId AND c.AppId=@AppId AND c.IsPublicLink=0"))
            if ((int)(await count.ExecuteScalarAsync(ct))! >= MaxClientsPerWorkspace)
                throw new PlatformException(409, "client_limit_reached", $"A workspace can have at most {MaxClientsPerWorkspace} API clients. Disable or reuse one.");
        var clientId = Guid.NewGuid();
        var membership = Guid.NewGuid();
        var secret = ApiClientCredentials.CreateSecret();
        await using (var insert = Command(connection, transaction, context, """
            INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled,CanCreateArtifact,CanManageUsers) VALUES(@TenantId,@AppId,@MembershipId,@Issuer,@Subject,1,0,0);
            INSERT drp.ApiClients(TenantId,AppId,ClientId,MembershipId,DisplayName,SecretHash,Scopes,IsEnabled,ExpiresAt,CreatedBy,SecretRotatedAt)
            VALUES(@TenantId,@AppId,@ClientId,@MembershipId,@Name,@Hash,@Scopes,1,@ExpiresAt,@Actor,@Now);
            """))
        {
            insert.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            insert.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
            insert.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = ApiClientCredentials.Subject(clientId);
            insert.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = clientId;
            insert.Parameters.Add("@Name", SqlDbType.NVarChar, 200).Value = name;
            insert.Parameters.Add("@Hash", SqlDbType.Binary, 32).Value = ApiClientCredentials.HashSecret(secret);
            insert.Parameters.Add("@Scopes", SqlDbType.VarChar, 200).Value = string.Join(' ', scopes);
            insert.Parameters.Add("@ExpiresAt", SqlDbType.DateTime2).Value = (object?)expires ?? DBNull.Value;
            insert.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = actor;
            insert.Parameters.Add("@Now", SqlDbType.DateTime2).Value = now;
            await insert.ExecuteNonQueryAsync(ct);
        }
        await SqlIdentityService.AuditAsync(connection, transaction, "client_create", "success", null, actor, context.TenantId, address, $"{ApiClientCredentials.FormatId(clientId)};scopes={string.Join(' ', scopes)}", ct);
        return new AdminCreatedApiClient((await ReadClientsAsync(connection, transaction, context, clientId, ct)).Single(), secret);
    }, ct);

    public Task<AdminApiClient> UpdateClientAsync(RequestContext context, string id, AdminUpdateApiClientRequest request, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        Validation.Require(request is not null && request.Datasets is not null && request.Artifacts is not null);
        var clientId = ApiClientCredentials.ParseId(id) ?? throw NotFound();
        var name = CleanName(request!.Name);
        var scopes = ApiClientCredentials.Normalize(request.Scopes) ?? throw Invalid($"Choose one or more scopes: {string.Join(", ", ApiClientCredentials.Scopes)}.");
        var now = time.GetUtcNow().UtcDateTime;
        var membership = await ClientMembershipAsync(connection, transaction, context, clientId, ct) ?? throw NotFound();
        // An expiry already in the past may be kept as it is, but not newly set.
        var current = await ScalarAsync<DateTime?>(connection, transaction, context, clientId, "SELECT ExpiresAt FROM drp.ApiClients WHERE ClientId=@ClientId", ct);
        var expires = request.ExpiresAt is { } requested && current is { } existing && Math.Abs((requested.UtcDateTime - existing).TotalSeconds) < 1 ? existing : CleanExpiry(request.ExpiresAt, now);
        await using (var command = Command(connection, transaction, context, """
            UPDATE drp.ApiClients SET DisplayName=@Name, Scopes=@Scopes, IsEnabled=@Enabled, ExpiresAt=@ExpiresAt WHERE TenantId=@TenantId AND AppId=@AppId AND ClientId=@ClientId;
            UPDATE drp.Memberships SET IsEnabled=@Enabled WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@MembershipId;
            """))
        {
            command.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = clientId;
            command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            command.Parameters.Add("@Name", SqlDbType.NVarChar, 200).Value = name;
            command.Parameters.Add("@Scopes", SqlDbType.VarChar, 200).Value = string.Join(' ', scopes);
            command.Parameters.Add("@Enabled", SqlDbType.Bit).Value = request.Enabled;
            command.Parameters.Add("@ExpiresAt", SqlDbType.DateTime2).Value = (object?)expires ?? DBNull.Value;
            await command.ExecuteNonQueryAsync(ct);
        }
        await ReplaceGrantsAsync(connection, transaction, context, membership, request.Datasets, request.Artifacts, ct);
        await SqlIdentityService.AuditAsync(connection, transaction, "client_update", "success", null, actor, context.TenantId, address,
            $"{ApiClientCredentials.FormatId(clientId)};enabled={request.Enabled};scopes={string.Join(' ', scopes)};datasets={request.Datasets.Count};reports={request.Artifacts.Count}", ct);
        return (await ReadClientsAsync(connection, transaction, context, clientId, ct)).Single();
    }, ct);

    /// <summary>Issues a new secret, shown once. The old secret stops working; tokens already issued expire within 15 minutes.</summary>
    public Task<AdminApiClientSecret> RotateClientSecretAsync(RequestContext context, string id, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var clientId = ApiClientCredentials.ParseId(id) ?? throw NotFound();
        _ = await ClientMembershipAsync(connection, transaction, context, clientId, ct) ?? throw NotFound();
        var secret = ApiClientCredentials.CreateSecret();
        await SqlIdentityService.ExecuteAsync(connection, transaction, "UPDATE drp.ApiClients SET SecretHash=@Hash, SecretRotatedAt=@Now WHERE ClientId=@ClientId", ct,
            ("@Hash", SqlDbType.Binary, ApiClientCredentials.HashSecret(secret)), ("@Now", SqlDbType.DateTime2, time.GetUtcNow().UtcDateTime), ("@ClientId", SqlDbType.UniqueIdentifier, clientId));
        await SqlIdentityService.AuditAsync(connection, transaction, "client_secret_rotate", "success", null, actor, context.TenantId, address, ApiClientCredentials.FormatId(clientId), ct);
        return new AdminApiClientSecret(secret);
    }, ct);

    private static async Task<Guid?> ClientMembershipAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid clientId, CancellationToken ct)
        => await ScalarAsync<Guid?>(connection, transaction, context, clientId, "SELECT c.MembershipId FROM drp.ApiClients c WITH(UPDLOCK,HOLDLOCK) WHERE c.TenantId=@TenantId AND c.AppId=@AppId AND c.ClientId=@ClientId AND c.IsPublicLink=0", ct);

    private static async Task<T?> ScalarAsync<T>(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid clientId, string sql, CancellationToken ct)
    {
        await using var command = Command(connection, transaction, context, sql);
        command.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = clientId;
        var value = await command.ExecuteScalarAsync(ct);
        return value is null or DBNull ? default : (T)value;
    }

    private async Task<IReadOnlyList<AdminApiClient>> ReadClientsAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid? only, CancellationToken ct)
    {
        var now = time.GetUtcNow().UtcDateTime;
        static DateTimeOffset Utc(DateTime value) => new(DateTime.SpecifyKind(value, DateTimeKind.Utc));
        var rows = new List<(Guid Membership, AdminApiClient Client)>();
        await using (var command = Command(connection, transaction, context, """
            SELECT TOP (200) ClientId,DisplayName,IsEnabled,Scopes,ExpiresAt,CreatedAt,SecretRotatedAt,LastUsedAt,MembershipId
            FROM drp.ApiClients c WHERE TenantId=@TenantId AND AppId=@AppId AND (@Only IS NULL OR ClientId=@Only)
              AND c.IsPublicLink=0 -- ADR-029: public links are listed under Public links only
            ORDER BY DisplayName
            """))
        {
            command.Parameters.Add("@Only", SqlDbType.UniqueIdentifier).Value = (object?)only ?? DBNull.Value;
            await using var reader = await command.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                DateTime? expires = reader.IsDBNull(4) ? null : reader.GetDateTime(4);
                rows.Add((reader.GetGuid(8), new AdminApiClient(ApiClientCredentials.FormatId(reader.GetGuid(0)), reader.GetString(1), reader.GetBoolean(2), expires is { } e && e <= now,
                    reader.GetString(3).Split(' ', StringSplitOptions.RemoveEmptyEntries), expires is null ? null : Utc(expires.Value), Utc(reader.GetDateTime(5)), Utc(reader.GetDateTime(6)),
                    reader.IsDBNull(7) ? null : Utc(reader.GetDateTime(7)), [], [])));
            }
        }
        if (rows.Count == 0) return [];
        var (datasets, artifacts) = await ReadGrantsAsync(connection, transaction, context, ct);
        return rows.Select(row => row.Client with
        {
            Datasets = datasets.TryGetValue(row.Membership, out var d) ? d : [],
            Artifacts = artifacts.TryGetValue(row.Membership, out var a) ? a : [],
        }).ToArray();
    }

    internal static DateTime? CleanExpiry(DateTimeOffset? value, DateTime now)
    {
        if (value is null) return null;
        var utc = value.Value.UtcDateTime;
        if (utc <= now.AddMinutes(5) || utc > now.AddYears(3)) throw Invalid("The expiry date must be in the future and at most three years away.");
        return new DateTime(utc.Ticks - utc.Ticks % TimeSpan.TicksPerSecond, DateTimeKind.Utc);
    }
}
