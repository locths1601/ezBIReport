using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-029: public link secrets. <c>drpl_</c> + 256 random bits (base64url), stored only as SHA-256. The prefix lets
/// secret scanners recognise leaked links. Link IDs shown to administrators are <c>pl_</c> + 32 hex digits.
/// </summary>
public static class PublicLinkSecrets
{
    public const string SecretPrefix = "drpl_";
    public const string IdPrefix = "pl_";

    public static string Create() => SecretPrefix + TokenIssuer.Base64Url(RandomNumberGenerator.GetBytes(32));
    public static bool IsWellFormed(string? secret) => secret is not null && secret.Length == SecretPrefix.Length + 43 && secret.StartsWith(SecretPrefix, StringComparison.Ordinal)
        && secret.AsSpan(SecretPrefix.Length).IndexOfAnyExcept("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") < 0;
    /// <summary>SHA-256 of a well-formed secret, or of a value no secret can have, so lookups take the same path.</summary>
    public static byte[] Hash(string? secret) => SHA256.HashData(Encoding.ASCII.GetBytes(IsWellFormed(secret) ? secret! : "\0invalid"));
    public static string FormatId(Guid id) => IdPrefix + id.ToString("N");
    public static Guid? ParseId(string? value) =>
        value is not null && value.Length == IdPrefix.Length + 32 && value.StartsWith(IdPrefix, StringComparison.Ordinal) && Guid.TryParseExact(value.AsSpan(IdPrefix.Length), "N", out var id) ? id : null;
}

/// <summary>What an anonymous session needs about an open link. Only returned for a link that may be opened now.</summary>
public sealed record OpenPublicLink(Guid LinkId, string TenantId, string AppId, Guid ClientId, string ArtifactId, string Title,
    IReadOnlyList<QueryFilter> Filters, IReadOnlyList<ProcedureArgument> Parameters, bool AllowExport, DateTimeOffset? ExpiresAt, IReadOnlyList<string> Scopes);

/// <summary>A link to create, already checked against the creating administrator's own access by the API layer.</summary>
public sealed record NewPublicLink(string ArtifactId, string Title, bool AllowExport, DateTimeOffset? ExpiresAt,
    IReadOnlyList<string> DatasetIds, IReadOnlyList<QueryFilter> Filters, IReadOnlyList<ProcedureArgument> Parameters);

/// <summary>
/// ADR-029: workspace administrators publish reports to the web. A link is a hidden API client (membership
/// <c>client:</c> + id) with grants on one artifact and its datasets; the URL secret is stored only as a hash.
/// Revoking disables the client and its membership, so open views stop on their next request.
/// </summary>
public sealed partial class SqlUserAdminService
{
    public const int MaxPublicLinksPerWorkspace = 100;
    private static readonly JsonSerializerOptions LinkJson = ContractJson.CreateOptions();

    public Task<IReadOnlyList<AdminPublicLink>> ListPublicLinksAsync(RequestContext context, CancellationToken ct) => RunAsync<IReadOnlyList<AdminPublicLink>>(context, async (connection, transaction, actor) =>
        await ReadLinksAsync(connection, transaction, context, null, ct), ct);

    public Task<AdminCreatedPublicLink> CreatePublicLinkAsync(RequestContext context, NewPublicLink link, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var title = CleanName(link.Title);
        var now = time.GetUtcNow().UtcDateTime;
        var expires = CleanExpiry(link.ExpiresAt, now);
        await using (var count = Command(connection, transaction, context, "SELECT COUNT(*) FROM drp.PublicLinks WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId AND RevokedAt IS NULL"))
            if ((int)(await count.ExecuteScalarAsync(ct))! >= MaxPublicLinksPerWorkspace)
                throw new PlatformException(409, "public_link_limit_reached", $"A workspace can have at most {MaxPublicLinksPerWorkspace} active public links. Revoke links you no longer need.");
        var linkId = Guid.NewGuid();
        var clientId = Guid.NewGuid();
        var membership = Guid.NewGuid();
        var secret = PublicLinkSecrets.Create();
        var scopes = link.AllowExport ? "datasets:read artifacts:read artifacts:execute export" : "datasets:read artifacts:read artifacts:execute";
        var displayName = ("Public link: " + title) is { Length: > 200 } longName ? longName[..200] : "Public link: " + title;
        await using (var insert = Command(connection, transaction, context, """
            INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled,CanCreateArtifact,CanManageUsers) VALUES(@TenantId,@AppId,@MembershipId,@Issuer,@Subject,1,0,0);
            INSERT drp.ApiClients(TenantId,AppId,ClientId,MembershipId,DisplayName,SecretHash,Scopes,IsEnabled,ExpiresAt,CreatedBy,SecretRotatedAt,IsPublicLink)
            VALUES(@TenantId,@AppId,@ClientId,@MembershipId,@Name,@ClientHash,@Scopes,1,@ExpiresAt,@Actor,@Now,1);
            """))
        {
            insert.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            insert.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = drpIssuer;
            insert.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = ApiClientCredentials.Subject(clientId);
            insert.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = clientId;
            insert.Parameters.Add("@Name", SqlDbType.NVarChar, 200).Value = displayName;
            // The hidden client has a random secret nobody ever sees, so it can never use client credentials.
            insert.Parameters.Add("@ClientHash", SqlDbType.Binary, 32).Value = RandomNumberGenerator.GetBytes(32);
            insert.Parameters.Add("@Scopes", SqlDbType.VarChar, 200).Value = scopes;
            insert.Parameters.Add("@ExpiresAt", SqlDbType.DateTime2).Value = (object?)expires ?? DBNull.Value;
            insert.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = actor;
            insert.Parameters.Add("@Now", SqlDbType.DateTime2).Value = now;
            await insert.ExecuteNonQueryAsync(ct);
        }
        await ReplaceGrantsAsync(connection, transaction, context, membership,
            link.DatasetIds.Select(id => new AdminDatasetGrant(id, true, true)).ToArray(),
            [new AdminArtifactGrant(link.ArtifactId, true, false, false, true, link.AllowExport)], ct);
        await using (var insert = Command(connection, transaction, context, """
            INSERT drp.PublicLinks(TenantId,AppId,LinkId,ClientId,ArtifactId,Title,SecretHash,LockedFiltersJson,LockedParametersJson,AllowExport,CreatedBy)
            VALUES(@TenantId,@AppId,@LinkId,@ClientId,@ArtifactId,@Title,@SecretHash,@Filters,@Parameters,@AllowExport,@Actor);
            """))
        {
            insert.Parameters.Add("@LinkId", SqlDbType.UniqueIdentifier).Value = linkId;
            insert.Parameters.Add("@ClientId", SqlDbType.UniqueIdentifier).Value = clientId;
            insert.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = ParseArtifact(link.ArtifactId);
            insert.Parameters.Add("@Title", SqlDbType.NVarChar, 200).Value = title;
            insert.Parameters.Add("@SecretHash", SqlDbType.Binary, 32).Value = PublicLinkSecrets.Hash(secret);
            insert.Parameters.Add("@Filters", SqlDbType.NVarChar, -1).Value = JsonSerializer.Serialize(link.Filters, LinkJson);
            insert.Parameters.Add("@Parameters", SqlDbType.NVarChar, -1).Value = JsonSerializer.Serialize(link.Parameters, LinkJson);
            insert.Parameters.Add("@AllowExport", SqlDbType.Bit).Value = link.AllowExport;
            insert.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = actor;
            await insert.ExecuteNonQueryAsync(ct);
        }
        await SqlIdentityService.AuditAsync(connection, transaction, "public_link", "created", null, actor, context.TenantId, address,
            $"{PublicLinkSecrets.FormatId(linkId)};artifact={link.ArtifactId};export={link.AllowExport};filters={link.Filters.Count};until={(expires is { } e ? e.ToString("yyyy-MM-ddTHH:mm:ssZ") : "none")}", ct);
        return new AdminCreatedPublicLink((await ReadLinksAsync(connection, transaction, context, linkId, ct)).Single(), "/p/" + secret);
    }, ct);

    public Task<AdminPublicLink> RevokePublicLinkAsync(RequestContext context, string id, string? address, CancellationToken ct) => RunAsync(context, async (connection, transaction, actor) =>
    {
        var linkId = PublicLinkSecrets.ParseId(id) ?? throw NotFound();
        var now = time.GetUtcNow().UtcDateTime;
        await using (var command = Command(connection, transaction, context, """
            DECLARE @Client uniqueidentifier, @Membership uniqueidentifier;
            SELECT @Client=l.ClientId, @Membership=c.MembershipId FROM drp.PublicLinks l WITH(UPDLOCK,HOLDLOCK)
              JOIN drp.ApiClients c ON c.ClientId=l.ClientId WHERE l.TenantId=@TenantId AND l.AppId=@AppId AND l.LinkId=@LinkId;
            IF @Client IS NULL THROW 51041,'Unknown public link.',1;
            UPDATE drp.PublicLinks SET RevokedAt=@Now, RevokedBy=@Actor WHERE LinkId=@LinkId AND RevokedAt IS NULL;
            UPDATE drp.ApiClients SET IsEnabled=0 WHERE ClientId=@Client;
            UPDATE drp.Memberships SET IsEnabled=0 WHERE TenantId=@TenantId AND AppId=@AppId AND MembershipId=@Membership;
            """))
        {
            command.Parameters.Add("@LinkId", SqlDbType.UniqueIdentifier).Value = linkId;
            command.Parameters.Add("@Now", SqlDbType.DateTime2).Value = now;
            command.Parameters.Add("@Actor", SqlDbType.UniqueIdentifier).Value = actor;
            try { await command.ExecuteNonQueryAsync(ct); }
            catch (SqlException error) when (error.Number == 51041) { throw NotFound(); }
        }
        await SqlIdentityService.AuditAsync(connection, transaction, "public_link", "revoked", null, actor, context.TenantId, address, PublicLinkSecrets.FormatId(linkId), ct);
        return (await ReadLinksAsync(connection, transaction, context, linkId, ct)).Single();
    }, ct);

    private async Task<IReadOnlyList<AdminPublicLink>> ReadLinksAsync(SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid? only, CancellationToken ct)
    {
        var now = time.GetUtcNow();
        var links = new List<AdminPublicLink>();
        await using var command = Command(connection, transaction, context, """
            SELECT TOP (500) l.LinkId,l.Title,l.ArtifactId,l.AllowExport,l.LockedFiltersJson,l.CreatedAt,c.ExpiresAt,l.RevokedAt
            FROM drp.PublicLinks l JOIN drp.ApiClients c ON c.ClientId=l.ClientId
            WHERE l.TenantId=@TenantId AND l.AppId=@AppId AND (@Only IS NULL OR l.LinkId=@Only)
            ORDER BY CASE WHEN l.RevokedAt IS NULL THEN 0 ELSE 1 END, l.CreatedAt DESC
            """);
        command.Parameters.Add("@Only", SqlDbType.UniqueIdentifier).Value = (object?)only ?? DBNull.Value;
        await using var reader = await command.ExecuteReaderAsync(ct);
        while (await reader.ReadAsync(ct))
        {
            static DateTimeOffset Utc(DateTime value) => new(DateTime.SpecifyKind(value, DateTimeKind.Utc));
            DateTimeOffset? expires = reader.IsDBNull(6) ? null : Utc(reader.GetDateTime(6));
            DateTimeOffset? revoked = reader.IsDBNull(7) ? null : Utc(reader.GetDateTime(7));
            int filterCount;
            try { filterCount = JsonDocument.Parse(reader.GetString(4)).RootElement.GetArrayLength(); } catch (JsonException) { filterCount = 0; }
            links.Add(new AdminPublicLink(PublicLinkSecrets.FormatId(reader.GetGuid(0)), reader.GetString(1), "a-" + reader.GetGuid(2).ToString("N"), reader.GetBoolean(3),
                filterCount, Utc(reader.GetDateTime(5)), expires, revoked, revoked is not null ? "revoked" : expires is { } e && e <= now ? "expired" : "active"));
        }
        return links;
    }
}

public sealed partial class SqlIdentityService
{
    /// <summary>
    /// ADR-029: the link behind a URL secret, only when it may be opened now (not revoked, client and membership
    /// enabled, not expired).
    /// </summary>
    public async Task<OpenPublicLink?> OpenPublicLinkAsync(string? secret, string? address, CancellationToken ct)
    {
        var hash = PublicLinkSecrets.Hash(secret);
        await using var connection = await factory.OpenAsync(ct);
        OpenPublicLink? link = null;
        await using (var command = new SqlCommand("""
            SELECT l.LinkId,l.TenantId,l.AppId,l.ClientId,l.ArtifactId,l.Title,l.LockedFiltersJson,l.LockedParametersJson,l.AllowExport,c.ExpiresAt,c.Scopes,
                   CAST(CASE WHEN l.RevokedAt IS NULL AND c.IsEnabled=1 AND m.IsEnabled=1 AND (c.ExpiresAt IS NULL OR c.ExpiresAt>SYSUTCDATETIME()) THEN 1 ELSE 0 END AS bit)
            FROM drp.PublicLinks l JOIN drp.ApiClients c ON c.ClientId=l.ClientId
              JOIN drp.Memberships m ON m.TenantId=c.TenantId AND m.AppId=c.AppId AND m.MembershipId=c.MembershipId
            WHERE l.SecretHash=@Hash
            """, connection))
        {
            command.Parameters.Add("@Hash", SqlDbType.Binary, 32).Value = hash;
            await using var reader = await command.ExecuteReaderAsync(ct);
            if (await reader.ReadAsync(ct) && PublicLinkSecrets.IsWellFormed(secret))
            {
                if (reader.GetBoolean(11))
                    link = new OpenPublicLink(reader.GetGuid(0), reader.GetString(1), reader.GetString(2), reader.GetGuid(3), "a-" + reader.GetGuid(4).ToString("N"), reader.GetString(5),
                        JsonSerializer.Deserialize<QueryFilter[]>(reader.GetString(6), ContractJson.CreateOptions()) ?? [],
                        JsonSerializer.Deserialize<ProcedureArgument[]>(reader.GetString(7), ContractJson.CreateOptions()) ?? [],
                        reader.GetBoolean(8), reader.IsDBNull(9) ? null : new DateTimeOffset(DateTime.SpecifyKind(reader.GetDateTime(9), DateTimeKind.Utc)),
                        reader.GetString(10).Split(' ', StringSplitOptions.RemoveEmptyEntries));
            }
        }
        // Refused anonymous sessions are not audited row by row: anyone could flood the audit table with them.
        _ = address;
        return link;
    }
}
