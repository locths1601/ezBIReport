using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;

namespace Reporting.Api;

/// <summary>
/// ADR-026 phase 1 routes. Sign-in routes are anonymous and rate-limited per client address; the refresh token
/// travels only in an HttpOnly, SameSite=Strict cookie scoped to <c>/v1/auth</c>. Administration routes need a
/// signed-in workspace administrator.
/// </summary>
internal static class IdentityEndpoints
{
    public const string CookieName = "drp_refresh";
    public const string RateLimitPolicy = "drp-auth";

    public sealed record Settings(bool Enabled, string Issuer, string SigningKeyPath, int AccessTokenMinutes, int ClientRequestsPerMinute, int EmbedRequestsPerMinute = 600, int EmbedClientRequestsPerMinute = 3000,
        int PublicViewRequestsPerMinute = 120, int PublicLinkRequestsPerMinute = 600, int PlatformRequestsPerMinute = 120, int AuthRequestsPerMinute = DefaultAuthRequestsPerMinute);

    /// <summary>Default budget for <c>/v1/auth/*</c> per client address. Page loads call <c>/session</c> too, so it is above the bare sign-in count.</summary>
    public const int DefaultAuthRequestsPerMinute = 60;

    public static Settings Read(IConfiguration configuration) => new(
        configuration.GetValue<bool>("Identity:Enabled"),
        configuration["Identity:Issuer"] ?? "",
        configuration["Identity:SigningKeyPath"] ?? "",
        configuration.GetValue<int?>("Identity:AccessTokenMinutes") ?? 15,
        Math.Clamp(configuration.GetValue<int?>("Identity:ClientRequestsPerMinute") ?? 120, 1, 100_000),
        Math.Clamp(configuration.GetValue<int?>("Identity:EmbedRequestsPerMinute") ?? 600, 1, 100_000),
        Math.Clamp(configuration.GetValue<int?>("Identity:EmbedClientRequestsPerMinute") ?? 3000, 1, 1_000_000),
        Math.Clamp(configuration.GetValue<int?>("PublicLinks:ViewRequestsPerMinute") ?? 120, 1, 100_000),
        Math.Clamp(configuration.GetValue<int?>("PublicLinks:LinkRequestsPerMinute") ?? 600, 1, 1_000_000),
        Math.Clamp(configuration.GetValue<int?>("Identity:PlatformRequestsPerMinute") ?? 120, 1, 100_000),
        Math.Clamp(configuration.GetValue<int?>("Identity:AuthRequestsPerMinute") ?? DefaultAuthRequestsPerMinute, 1, 10_000));

    /// <summary>ADR-026 phase 2: true for an access token DRP issued to an API client.</summary>
    public static bool IsApiClient(ClaimsPrincipal user, string drpIssuer) =>
        user.Identity?.IsAuthenticated == true && user.FindFirstValue("iss") == drpIssuer && ApiClientCredentials.IsClientSubject(user.FindFirstValue("sub"));

    /// <summary>Loads the signing key from a file outside Git. Missing or public-only keys stop the API at startup.</summary>
    public static TokenIssuer CreateIssuer(Settings settings, IConfiguration configuration) =>
        new(settings.Issuer, configuration["Authentication:Audience"] ?? "", SigningKeyFile.Read(settings.SigningKeyPath), TimeSpan.FromMinutes(settings.AccessTokenMinutes));

    /// <summary>
    /// Sign-in routes (<c>/v1/auth/*</c>): <c>Identity:AuthRequestsPerMinute</c> (default 60) per address. API clients (phase 2): <c>Identity:ClientRequestsPerMinute</c>
    /// (default 120) per client across all routes. Must run after authentication so the client is known.
    /// </summary>
    public static void AddRateLimits(IServiceCollection services, Settings settings) => services.AddRateLimiter(options =>
    {
        options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
        options.OnRejected = async (context, token) =>
        {
            context.HttpContext.Response.Headers.RetryAfter = "60";
            if (context.HttpContext.Request.Path.StartsWithSegments("/v1/public"))
                await ApiBootstrap.Error(context.HttpContext, 429, "rate_limited", "Too many requests. Wait a minute and try again.");
            else if (context.HttpContext.Request.Path.StartsWithSegments("/v1/auth"))
                await ApiBootstrap.Error(context.HttpContext, 429, "too_many_attempts", "Too many sign-in attempts. Wait a minute and try again.");
            else
                await ApiBootstrap.Error(context.HttpContext, 429, "rate_limited", "Too many requests. Wait a minute and try again.");
        };
        // ADR-028: each embed token has its own budget, so viewers of one embed never use up the issuing client's limit.
        // Every embed token also counts against one budget per issuing client (EmbedClientRequestsPerMinute), so minting
        // many tokens cannot multiply the load one client can put on the server.
        static bool IsDrpEmbed(HttpContext http, Settings settings) => EmbedTokens.IsEmbed(http.User) && http.User.FindFirst("iss")?.Value == settings.Issuer;
        static bool IsPublic(HttpContext http) => http.User.FindFirst("src")?.Value == "public";
        options.GlobalLimiter = PartitionedRateLimiter.CreateChained(
            PartitionedRateLimiter.Create<HttpContext, string>(http =>
                IsDrpEmbed(http, settings)
                    ? RateLimitPartition.GetFixedWindowLimiter("embed|" + http.User.FindFirst("jti")?.Value,
                        _ => new FixedWindowRateLimiterOptions { PermitLimit = IsPublic(http) ? settings.PublicViewRequestsPerMinute : settings.EmbedRequestsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 })
                : IsApiClient(http.User, settings.Issuer)
                    ? RateLimitPartition.GetFixedWindowLimiter("client|" + http.User.FindFirstValue("sub"),
                        _ => new FixedWindowRateLimiterOptions { PermitLimit = settings.ClientRequestsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 })
                // ADR-032: platform administrators, per person.
                : PlatformTokens.IsDrpPlatform(http.User, settings.Issuer)
                    ? RateLimitPartition.GetFixedWindowLimiter("platform|" + http.User.FindFirstValue("sub"),
                        _ => new FixedWindowRateLimiterOptions { PermitLimit = settings.PlatformRequestsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 })
                    : RateLimitPartition.GetNoLimiter("")),
            PartitionedRateLimiter.Create<HttpContext, string>(http =>
                IsDrpEmbed(http, settings)
                    ? RateLimitPartition.GetFixedWindowLimiter("embeds-of|" + http.User.FindFirstValue("sub"),
                        _ => new FixedWindowRateLimiterOptions { PermitLimit = IsPublic(http) ? settings.PublicLinkRequestsPerMinute : settings.EmbedClientRequestsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 })
                    : RateLimitPartition.GetNoLimiter("")));
        // ADR-029: opening public links, per client address.
        options.AddPolicy(PublicLinkEndpoints.RateLimitPolicy, http => RateLimitPartition.GetFixedWindowLimiter(
            "public|" + PublicLinkEndpoints.AddressKey(http.Connection.RemoteIpAddress),
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 60, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
        options.AddPolicy(RateLimitPolicy, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = settings.AuthRequestsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
    });

    public static void Map(WebApplication app, RouteGroupBuilder api, TokenIssuer issuer)
    {
        app.MapGet("/.well-known/jwks.json", () => Results.Json(issuer.Jwks()));
        app.MapGet("/.well-known/openid-configuration", (HttpContext http) =>
            Results.Json(issuer.Discovery($"{issuer.Issuer.TrimEnd('/')}/.well-known/jwks.json")));

        var auth = app.MapGroup("/v1/auth").RequireRateLimiting(RateLimitPolicy);
        auth.MapPost("/login", async (AuthLoginRequest request, HttpContext http, SqlIdentityService identity, CancellationToken ct) =>
        {
            var result = await identity.LoginAsync(request, Address(http), ct);
            SetCookie(http, result.Cookie);
            return Results.Ok(result.Session);
        });
        auth.MapGet("/session", (HttpContext http, SqlIdentityService identity, CancellationToken ct) => identity.SessionAsync(http.Request.Cookies[CookieName], ct));
        // One token endpoint, two grants: the browser session (JSON body + refresh cookie) and, for other systems,
        // OAuth 2.0 client credentials (form body, RFC 6749 section 4.4).
        auth.MapPost("/token", async (HttpContext http, SqlIdentityService identity, IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions> json, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            http.Response.Headers.Pragma = "no-cache";
            if (http.Request.HasFormContentType) return await ClientCredentialsAsync(http, identity, ct);
            if (!http.Request.HasJsonContentType()) throw new PlatformException(415, "unsupported_media_type", "Send JSON for a session token, or a form body for client credentials.");
            var request = await http.Request.ReadFromJsonAsync<AuthTokenRequest>(json.Value.SerializerOptions, ct);
            var result = await identity.TokenAsync(http.Request.Cookies[CookieName], request!, Address(http), ct);
            SetCookie(http, result.Cookie);
            return Results.Ok(result.Token);
        });
        // ADR-032: a platform token for a platform administrator, from the same refresh cookie.
        auth.MapPost("/platform-token", async (HttpContext http, SqlIdentityService identity, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            http.Response.Headers.Pragma = "no-cache";
            var result = await identity.PlatformTokenAsync(http.Request.Cookies[CookieName], Address(http), ct);
            SetCookie(http, result.Cookie);
            return Results.Ok(result.Token);
        });
        auth.MapPost("/password", async (AuthChangePasswordRequest request, HttpContext http, SqlIdentityService identity, CancellationToken ct) =>
        {
            SetCookie(http, await identity.ChangePasswordAsync(http.Request.Cookies[CookieName], request, Address(http), ct));
            return Results.NoContent();
        });
        auth.MapPost("/logout", async (HttpContext http, SqlIdentityService identity, CancellationToken ct) =>
        {
            await identity.LogoutAsync(http.Request.Cookies[CookieName], Address(http), ct);
            http.Response.Cookies.Delete(CookieName, CookieOptions(http, null));
            return Results.NoContent();
        });

        var users = api.MapGroup("/admin");
        users.MapGet("/users", (ContextAccessor c, SqlUserAdminService admin, CancellationToken ct) => admin.ListAsync(c.Require(), ct));
        users.MapGet("/access-catalog", (ContextAccessor c, SqlUserAdminService admin, CancellationToken ct) => admin.CatalogAsync(c.Require(), ct));
        users.MapPost("/users", async (AdminCreateUserRequest request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            var created = await admin.CreateAsync(c.Require(), request, Address(http), ct);
            http.Response.Headers.CacheControl = "no-store";
            return Results.Created($"/v1/admin/users/{created.User.Id}", created);
        });
        // ADR-032 D5: add a person who already has a DRP account, by exact login name.
        users.MapPost("/users/existing", async (LoginNameRequest request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            var added = await admin.AddExistingAsync(c.Require(), request, Address(http), ct);
            return Results.Created($"/v1/admin/users/{added.Id}", added);
        });
        users.MapPut("/users/{id}", (string id, AdminUpdateUserRequest request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) => admin.UpdateAsync(c.Require(), id, request, Address(http), ct));
        users.MapPost("/users/{id}/reset-password", async (string id, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Results.Ok(await admin.ResetPasswordAsync(c.Require(), id, Address(http), ct));
        });
        users.MapPost("/users/{id}/unlock", (string id, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) => admin.UnlockAsync(c.Require(), id, Address(http), ct));

        // ADR-026 phase 2: API clients for other systems.
        // ADR-031: user groups with a preset role, members and grants (workspace administrators, people only).
        users.MapGet("/groups", (ContextAccessor c, SqlUserAdminService admin, CancellationToken ct) => admin.ListGroupsAsync(c.Require(), ct));
        users.MapPost("/groups", async (AdminGroupWrite request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            var group = await admin.CreateGroupAsync(c.Require(), request, Address(http), ct);
            return Results.Created($"/v1/admin/groups/{group.Id}", group);
        });
        users.MapPut("/groups/{id}", (string id, AdminGroupWrite request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) => admin.UpdateGroupAsync(c.Require(), id, request, Address(http), ct));
        users.MapDelete("/groups/{id}", async (string id, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            await admin.DeleteGroupAsync(c.Require(), id, Address(http), ct);
            return Results.NoContent();
        });
        users.MapGet("/api-clients", (ContextAccessor c, SqlUserAdminService admin, CancellationToken ct) => admin.ListClientsAsync(c.Require(), ct));
        users.MapPost("/api-clients", async (AdminCreateApiClientRequest request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            var created = await admin.CreateClientAsync(c.Require(), request, Address(http), ct);
            http.Response.Headers.CacheControl = "no-store";
            return Results.Created($"/v1/admin/api-clients/{created.Client.Id}", created);
        });
        users.MapPut("/api-clients/{id}", (string id, AdminUpdateApiClientRequest request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) => admin.UpdateClientAsync(c.Require(), id, request, Address(http), ct));
        users.MapPost("/api-clients/{id}/rotate-secret", async (string id, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Results.Ok(await admin.RotateClientSecretAsync(c.Require(), id, Address(http), ct));
        });
    }

    /// <summary>
    /// RFC 6749 section 4.4 with client_secret_basic or client_secret_post (not both). Errors use the OAuth shape
    /// <c>{error, error_description}</c> so standard OAuth libraries understand them.
    /// </summary>
    private static async Task<IResult> ClientCredentialsAsync(HttpContext http, SqlIdentityService identity, CancellationToken ct)
    {
        static IResult Fail(HttpContext http, int status, string error, string description)
        {
            if (status == 401) http.Response.Headers.WWWAuthenticate = "Basic realm=\"DRP\"";
            return Results.Json(new OAuthError(error, description), statusCode: status);
        }
        var form = await http.Request.ReadFormAsync(ct);
        if (form.Keys.Any(key => form[key].Count != 1)) return Fail(http, 400, "invalid_request", "Each parameter may appear only once.");
        if (form.Keys.Any(key => key is not ("grant_type" or "client_id" or "client_secret" or "scope"))) return Fail(http, 400, "invalid_request", "Unknown parameter.");
        if (form["grant_type"] != "client_credentials") return Fail(http, 400, "unsupported_grant_type", "Only grant_type=client_credentials is supported here.");
        string? clientId = form["client_id"], clientSecret = form["client_secret"];
        var header = http.Request.Headers.Authorization.ToString();
        if (header.StartsWith("Basic ", StringComparison.OrdinalIgnoreCase))
        {
            if (clientSecret is not null) return Fail(http, 400, "invalid_request", "Use one client authentication method.");
            string decoded;
            try { decoded = Encoding.UTF8.GetString(Convert.FromBase64String(header["Basic ".Length..].Trim())); }
            catch (FormatException) { return Fail(http, 401, "invalid_client", "Client authentication failed."); }
            var colon = decoded.IndexOf(':');
            if (colon < 0) return Fail(http, 401, "invalid_client", "Client authentication failed.");
            var basicId = Uri.UnescapeDataString(decoded[..colon].Replace('+', ' '));
            if (clientId is not null && clientId != basicId) return Fail(http, 400, "invalid_request", "client_id does not match the Authorization header.");
            clientId = basicId;
            clientSecret = Uri.UnescapeDataString(decoded[(colon + 1)..].Replace('+', ' '));
        }
        else if (!string.IsNullOrEmpty(header)) return Fail(http, 400, "invalid_request", "Use Basic authentication or client_secret in the body.");
        if (string.IsNullOrEmpty(clientId) || string.IsNullOrEmpty(clientSecret)) return Fail(http, 401, "invalid_client", "Client authentication failed.");
        try { return Results.Ok(await identity.ClientTokenAsync(clientId, clientSecret, form["scope"], Address(http), ct)); }
        catch (OAuthException error) { return Fail(http, error.Status, error.Error, error.Message); }
    }

    private static string? Address(HttpContext http) => http.Connection.RemoteIpAddress?.ToString();

    private static CookieOptions CookieOptions(HttpContext http, DateTimeOffset? expires) => new()
    {
        HttpOnly = true,
        Secure = RefreshCookiePolicy.Secure(http.Request.IsHttps, http.RequestServices.GetRequiredService<IHostEnvironment>().IsDevelopment(),
            http.RequestServices.GetRequiredService<IConfiguration>().GetValue<bool>("Identity:AllowHttp")),
        SameSite = SameSiteMode.Strict,
        Path = "/v1/auth",
        Expires = expires,
        IsEssential = true,
    };

    private static void SetCookie(HttpContext http, SqlIdentityService.RefreshCookie cookie) =>
        http.Response.Cookies.Append(CookieName, cookie.Token, CookieOptions(http, cookie.ExpiresAt));
}

/// <summary>
/// ADR-030: the refresh cookie is Secure on every HTTPS request. Over plain HTTP it stays Secure (the browser then drops it
/// and sign-in does not survive a reload) unless this is Development or the operator set <c>Identity:AllowHttp=true</c>.
/// </summary>
public static class RefreshCookiePolicy
{
    public static bool Secure(bool isHttps, bool isDevelopment, bool allowHttp) => isHttps || !isDevelopment && !allowHttp;
}
