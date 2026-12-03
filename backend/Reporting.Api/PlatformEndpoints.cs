using System.Security.Claims;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;

namespace Reporting.Api;

/// <summary>
/// ADR-032 / TASK-032: platform administration routes. Only a DRP platform token reaches them (the request pipeline
/// refuses every other token here, and refuses platform tokens everywhere else); the platform role itself is read
/// from the database by <see cref="SqlPlatformService"/> on every call. Workspace IDs in these paths name the workspace
/// being managed. They never set the context of a data request, and no route here reads tenant data (CTX-08, ADR-032 Q5).
/// </summary>
public static class PlatformEndpoints
{
    public static void Map(RouteGroupBuilder api, TokenIssuer issuer)
    {
        var platform = api.MapGroup("/platform");
        SqlPlatformService.Caller Caller(HttpContext http)
        {
            if (!PlatformTokens.IsDrpPlatform(http.User, issuer.Issuer)) throw new PlatformException(403, "forbidden", "Only platform administrators can do this.");
            return new(Guid.ParseExact(http.User.FindFirstValue("sub")!, "D"), http.Connection.RemoteIpAddress?.ToString());
        }

        platform.MapGet("/workspaces", (HttpContext http, SqlPlatformService service, CancellationToken ct) => service.ListAsync(Caller(http), ct));
        platform.MapPost("/workspaces", async (PlatformCreateWorkspaceRequest request, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
        {
            var created = await service.CreateAsync(Caller(http), request, ct);
            http.Response.Headers.CacheControl = "no-store";
            return Results.Created($"/v1/platform/workspaces/{created.Workspace.TenantId}/{created.Workspace.AppId}", created);
        });
        platform.MapPut("/workspaces/{tenantId}/{appId}", (string tenantId, string appId, PlatformUpdateWorkspaceRequest request, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
            service.UpdateAsync(Caller(http), tenantId, appId, request, ct));
        platform.MapGet("/workspaces/{tenantId}/{appId}/admins", (string tenantId, string appId, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
            service.ListAdminsAsync(Caller(http), tenantId, appId, ct));
        platform.MapPost("/workspaces/{tenantId}/{appId}/admins", async (string tenantId, string appId, LoginNameRequest request, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
        {
            var admin = await service.AddAdminAsync(Caller(http), tenantId, appId, request, ct);
            return Results.Created($"/v1/platform/workspaces/{tenantId}/{appId}/admins/{admin.UserId}", admin);
        });
        platform.MapDelete("/workspaces/{tenantId}/{appId}/admins/{userId}", async (string tenantId, string appId, string userId, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
        {
            await service.RemoveAdminAsync(Caller(http), tenantId, appId, userId, ct);
            return Results.NoContent();
        });
        // Accounts are looked up by exact login name in the body (no search, and never a login name in a URL).
        platform.MapPost("/accounts/lookup", (LoginNameRequest request, HttpContext http, SqlPlatformService service, CancellationToken ct) => service.FindAccountAsync(Caller(http), request, ct));
        platform.MapPost("/accounts/{userId}/reset-password", async (string userId, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
        {
            http.Response.Headers.CacheControl = "no-store";
            return Results.Ok(await service.ResetPasswordAsync(Caller(http), userId, ct));
        });
        platform.MapPost("/accounts/{userId}/unlock", (string userId, HttpContext http, SqlPlatformService service, CancellationToken ct) => service.UnlockAsync(Caller(http), userId, ct));
        platform.MapPut("/accounts/{userId}", (string userId, PlatformUpdateAccountRequest request, HttpContext http, SqlPlatformService service, CancellationToken ct) =>
            service.UpdateAccountAsync(Caller(http), userId, request, ct));
    }

    /// <summary>
    /// The pipeline rule, as a pure function so it can be checked without HTTP: a platform token is accepted only on
    /// platform routes, and platform routes accept only a DRP platform token. Null means "not a platform matter".
    /// </summary>
    public static PlatformException? Gate(ClaimsPrincipal user, string path, string? drpIssuer)
    {
        var platformPath = path.StartsWith("/v1/platform/", StringComparison.OrdinalIgnoreCase) || path.Equals("/v1/platform", StringComparison.OrdinalIgnoreCase);
        var platformToken = PlatformTokens.IsPlatform(user);
        if (!platformPath && !platformToken) return null;
        if (!platformToken) return new PlatformException(403, "forbidden", "Platform administration needs a platform sign-in.");
        if (drpIssuer is null || !PlatformTokens.IsDrpPlatform(user, drpIssuer)) return new PlatformException(401, "unauthorized", "Authentication required.");
        if (!platformPath) return new PlatformException(403, "platform_token", "A platform sign-in cannot open a workspace. Choose a workspace first.");
        return null;
    }
}
