using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Extensions.Configuration;
using Microsoft.IdentityModel.JsonWebTokens;
using Reporting.Api;
using Reporting.Infrastructure.Identity;

namespace Reporting.SmokeTests;

/// <summary>ADR-032 / TASK-032: platform tokens carry no tenant, reach only /v1/platform, and platform routes take nothing else.</summary>
public static class PlatformChecks
{
    private const string Issuer = "https://drp.example/";
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }
    private static ClaimsPrincipal Principal(params (string Type, string Value)[] claims) => new(new ClaimsIdentity(claims.Select(c => new Claim(c.Type, c.Value)), "test"));

    public static async Task<int> RunAsync()
    {
        checks = 0;
        using var rsa = RSA.Create(2048);
        using var issuer = new TokenIssuer(Issuer, "drp-api", rsa.ExportPkcs8PrivateKeyPem(), TimeSpan.FromMinutes(15));
        var userId = Guid.NewGuid().ToString("D");
        var (token, expires) = issuer.IssuePlatform(userId, "Operator");
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Authentication:Issuer"] = Issuer, ["Authentication:Audience"] = "drp-api" }).Build();
        var options = new JwtBearerOptions();
        JwtConfiguration.Configure(options, configuration, issuer);
        var validated = await new JsonWebTokenHandler().ValidateTokenAsync(token, options.TokenValidationParameters);
        var platform = new ClaimsPrincipal(validated.ClaimsIdentity);
        Check(validated.IsValid && PlatformTokens.IsDrpPlatform(platform, Issuer) && platform.FindFirst("tenant_id") is null && platform.FindFirst("app_id") is null
            && Math.Abs((expires - DateTimeOffset.UtcNow - TimeSpan.FromMinutes(15)).TotalSeconds) < 30,
            "platform: a platform token validates, names the person, no tenant or app, and lives as long as an access token");
        Check(JwtConfiguration.HasIdentityClaims(platform, Issuer), "platform: the API accepts a DRP platform token without tenant claims");

        // Without tenant claims, only a DRP-issued platform token is acceptable.
        var foreignPlatform = Principal(("iss", "https://idp.example/"), ("sub", userId), ("token_use", "platform"));
        var noTenant = Principal(("iss", Issuer), ("sub", userId));
        var platformWithTenant = Principal(("iss", Issuer), ("sub", userId), ("token_use", "platform"), ("tenant_id", "tenant-a"), ("app_id", "studio"));
        Check(!JwtConfiguration.HasIdentityClaims(foreignPlatform, Issuer) && !JwtConfiguration.HasIdentityClaims(noTenant, Issuer)
            && !JwtConfiguration.HasIdentityClaims(Principal(("iss", Issuer), ("sub", "client:0123456789abcdef0123456789abcdef"), ("token_use", "platform")), Issuer),
            "platform: a platform claim from another issuer, a non-person subject or a token without tenant claims is refused");
        Check(!PlatformTokens.IsDrpPlatform(platformWithTenant, Issuer), "platform: a platform token that names a tenant is not a platform token");

        // The pipeline gate.
        var workspace = Principal(("iss", Issuer), ("sub", userId), ("tenant_id", "tenant-a"), ("app_id", "studio"));
        Check(PlatformEndpoints.Gate(platform, "/v1/platform/workspaces", Issuer) is null && PlatformEndpoints.Gate(platform, "/v1/platform/accounts/lookup", Issuer) is null,
            "platform: a platform token reaches platform routes");
        Check(new[] { "/v1/datasets", "/v1/query", "/v1/artifacts", "/v1/admin/users", "/v1/admin/data-sources", "/v1/embed/tokens", "/v1/platformx", "/v1/auth/session" }
                .All(path => PlatformEndpoints.Gate(platform, path, Issuer) is { Status: 403, Code: "platform_token" }),
            "platform: a platform token is refused on every workspace, data, admin and embed route");
        Check(PlatformEndpoints.Gate(workspace, "/v1/platform/workspaces", Issuer) is { Status: 403 } && PlatformEndpoints.Gate(workspace, "/V1/PLATFORM/workspaces", Issuer) is { Status: 403 }
            && PlatformEndpoints.Gate(workspace, "/v1/platform", Issuer) is { Status: 403 },
            "platform: a workspace token is refused on platform routes (any casing)");
        Check(PlatformEndpoints.Gate(foreignPlatform, "/v1/platform/workspaces", Issuer) is { Status: 401 } && PlatformEndpoints.Gate(platform, "/v1/platform/workspaces", null) is { Status: 401 },
            "platform: a platform claim from another issuer, or on a node without DRP accounts, is not authenticated");
        Check(PlatformEndpoints.Gate(workspace, "/v1/datasets", Issuer) is null, "platform: workspace tokens on workspace routes are not affected");
        return checks;
    }
}
