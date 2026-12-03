using System.Security.Cryptography;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.IdentityModel.Tokens;

namespace Reporting.Api;

public static class JwtConfiguration
{
    /// <param name="identity">ADR-026: when DRP issues its own tokens, its issuer and public key are trusted too.</param>
    public static void Configure(JwtBearerOptions options, IConfiguration configuration, Reporting.Infrastructure.Identity.TokenIssuer? identity = null)
    {
        var issuer = configuration["Authentication:Issuer"];
        var audience = configuration["Authentication:Audience"];
        if (!Uri.TryCreate(issuer, UriKind.Absolute, out var uri) || uri.Scheme != "https" || string.IsNullOrWhiteSpace(audience)) throw new InvalidOperationException("JWT HTTPS issuer and audience must be configured.");
        options.MapInboundClaims = false;
        options.RequireHttpsMetadata = true;
        options.SaveToken = false;
        options.IncludeErrorDetails = false;
        options.TokenValidationParameters = new()
        {
            ValidateIssuer = true,
            ValidIssuer = issuer,
            ValidateAudience = true,
            ValidAudience = audience,
            ValidateIssuerSigningKey = true,
            RequireSignedTokens = true,
            ValidateLifetime = true,
            RequireExpirationTime = true,
            ClockSkew = TimeSpan.Zero,
            ValidAlgorithms = [SecurityAlgorithms.RsaSha256],
            NameClaimType = "sub",
            RoleClaimType = "role"
        };
        var publicKey = configuration["Authentication:PublicKeyPem"];
        if (identity is not null)
        {
            using var drpKey = RSA.Create(); drpKey.ImportFromPem(identity.PublicKeyPem);
            options.TokenValidationParameters.ValidIssuers = new[] { issuer!, identity.Issuer }.Distinct(StringComparer.Ordinal).ToArray();
            options.TokenValidationParameters.IssuerSigningKeys = [new RsaSecurityKey(drpKey.ExportParameters(false)) { KeyId = identity.KeyId }];
            // DRP is the only issuer: no discovery round trip to itself.
            if (string.Equals(issuer, identity.Issuer, StringComparison.Ordinal) && string.IsNullOrWhiteSpace(publicKey)) { AttachEvents(options, identity); return; }
        }
        if (!string.IsNullOrWhiteSpace(publicKey))
        {
            if (!publicKey.StartsWith("-----BEGIN PUBLIC KEY-----", StringComparison.Ordinal) || publicKey.Contains("PRIVATE", StringComparison.Ordinal)) throw new InvalidOperationException("Only an RSA public key may be configured.");
            using var rsa = RSA.Create(); rsa.ImportFromPem(publicKey);
            if (rsa.KeySize < 2048) throw new InvalidOperationException("RSA public keys must be at least 2048 bits.");
            options.TokenValidationParameters.IssuerSigningKey = new RsaSecurityKey(rsa.ExportParameters(false));
        }
        else options.Authority = issuer;
        AttachEvents(options, identity);
    }

    /// <summary>
    /// Exactly one non-empty <c>iss</c>, <c>sub</c>, <c>tenant_id</c> and <c>app_id</c> (at most 256 characters each). ADR-032: a
    /// platform token DRP issued names no tenant or app, so only <c>iss</c> and <c>sub</c> are required for it.
    /// </summary>
    public static bool HasIdentityClaims(System.Security.Claims.ClaimsPrincipal principal, string? drpIssuer)
    {
        var platform = drpIssuer is not null && Reporting.Infrastructure.Identity.PlatformTokens.IsDrpPlatform(principal, drpIssuer);
        return (platform ? new[] { "iss", "sub" } : new[] { "iss", "sub", "tenant_id", "app_id" })
            .All(claim => principal.FindAll(claim).Count() == 1 && !string.IsNullOrWhiteSpace(principal.FindFirst(claim)?.Value) && principal.FindFirst(claim)!.Value.Length <= 256);
    }

    private static void AttachEvents(JwtBearerOptions options, Reporting.Infrastructure.Identity.TokenIssuer? identity)
    {
        // With two trusted issuers every trusted key validates every trusted issuer, so bind them: a token naming the
        // DRP issuer must be signed by DRP's key, and DRP's key signs nothing else.
        byte[]? drpModulus = null;
        if (identity is not null) { using var rsa = RSA.Create(); rsa.ImportFromPem(identity.PublicKeyPem); drpModulus = rsa.ExportParameters(false).Modulus; }
        options.Events = new()
        {
            OnChallenge = context => { context.HandleResponse(); return ApiBootstrap.Error(context.HttpContext, 401, "unauthorized", "Authentication required."); },
            OnForbidden = context => ApiBootstrap.Error(context.HttpContext, 403, "forbidden", "Access denied."),
            OnTokenValidated = context =>
            {
                if (!HasIdentityClaims(context.Principal!, identity?.Issuer)) context.Fail("Invalid identity claims.");
                if (identity is not null)
                {
                    var signedByDrp = context.SecurityToken.SigningKey is RsaSecurityKey key && key.Parameters.Modulus is { } modulus && drpModulus is not null && modulus.AsSpan().SequenceEqual(drpModulus);
                    if (signedByDrp != string.Equals(context.Principal!.FindFirst("iss")?.Value, identity.Issuer, StringComparison.Ordinal)) context.Fail("Issuer and signing key do not match.");
                }
                return Task.CompletedTask;
            }
        };
    }
}
