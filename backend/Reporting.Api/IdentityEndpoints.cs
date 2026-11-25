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

    public sealed record Settings(bool Enabled, string Issuer, string SigningKeyPath, int AccessTokenMinutes, int ClientRequestsPerMinute);

    public static Settings Read(IConfiguration configuration) => new(
        configuration.GetValue<bool>("Identity:Enabled"),
        configuration["Identity:Issuer"] ?? "",
        configuration["Identity:SigningKeyPath"] ?? "",
        configuration.GetValue<int?>("Identity:AccessTokenMinutes") ?? 15,
        Math.Clamp(configuration.GetValue<int?>("Identity:ClientRequestsPerMinute") ?? 120, 1, 100_000));

    /// <summary>ADR-026 phase 2: true for an access token DRP issued to an API client.</summary>
    public static bool IsApiClient(ClaimsPrincipal user, string drpIssuer) =>
        user.Identity?.IsAuthenticated == true && user.FindFirstValue("iss") == drpIssuer && ApiClientCredentials.IsClientSubject(user.FindFirstValue("sub"));

    /// <summary>Loads the signing key from a file outside Git. Missing or public-only keys stop the API at startup.</summary>
    public static TokenIssuer CreateIssuer(Settings settings, IConfiguration configuration)
    {
        if (string.IsNullOrWhiteSpace(settings.SigningKeyPath) || !File.Exists(settings.SigningKeyPath))
            throw new InvalidOperationException("Identity:SigningKeyPath must point to an RSA private key file.");
        return new TokenIssuer(settings.Issuer, configuration["Authentication:Audience"] ?? "", File.ReadAllText(settings.SigningKeyPath), TimeSpan.FromMinutes(settings.AccessTokenMinutes));
    }

    /// <summary>
    /// Sign-in routes: 20 requests per minute per address. API clients (phase 2): <c>Identity:ClientRequestsPerMinute</c>
    /// (default 120) per client across all routes. Must run after authentication so the client is known.
    /// </summary>
    public static void AddRateLimits(IServiceCollection services, Settings settings) => services.AddRateLimiter(options =>
    {
        options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
        options.OnRejected = async (context, token) =>
        {
            context.HttpContext.Response.Headers.RetryAfter = "60";
            if (context.HttpContext.Request.Path.StartsWithSegments("/v1/auth"))
                await ApiBootstrap.Error(context.HttpContext, 429, "too_many_attempts", "Too many sign-in attempts. Wait a minute and try again.");
            else
                await ApiBootstrap.Error(context.HttpContext, 429, "rate_limited", "This API client sent too many requests. Wait a minute and try again.");
        };
        options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(http =>
            IsApiClient(http.User, settings.Issuer)
                ? RateLimitPartition.GetFixedWindowLimiter("client|" + http.User.FindFirstValue("sub"),
                    _ => new FixedWindowRateLimiterOptions { PermitLimit = settings.ClientRequestsPerMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 })
                : RateLimitPartition.GetNoLimiter(""));
        options.AddPolicy(RateLimitPolicy, http => RateLimitPartition.GetFixedWindowLimiter(
            http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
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
        users.MapPut("/users/{id}", (string id, AdminUpdateUserRequest request, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) => admin.UpdateAsync(c.Require(), id, request, Address(http), ct));
        users.MapPost("/users/{id}/reset-password", async (string id, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Results.Ok(await admin.ResetPasswordAsync(c.Require(), id, Address(http), ct));
        });
        users.MapPost("/users/{id}/unlock", (string id, ContextAccessor c, SqlUserAdminService admin, HttpContext http, CancellationToken ct) => admin.UnlockAsync(c.Require(), id, Address(http), ct));

        // ADR-026 phase 2: API clients for other systems.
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
        // Browsers treat http://localhost as secure; elsewhere the cookie needs HTTPS.
        Secure = http.Request.IsHttps || !http.RequestServices.GetRequiredService<IHostEnvironment>().IsDevelopment(),
        SameSite = SameSiteMode.Strict,
        Path = "/v1/auth",
        Expires = expires,
        IsEssential = true,
    };

    private static void SetCookie(HttpContext http, SqlIdentityService.RefreshCookie cookie) =>
        http.Response.Cookies.Append(CookieName, cookie.Token, CookieOptions(http, cookie.ExpiresAt));
}
