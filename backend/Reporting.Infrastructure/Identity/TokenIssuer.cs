using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-026: signs DRP access tokens (RS256 JWT) with the server's RSA key and publishes the public half
/// as a JWKS. The private key comes from a file or vault outside Git; it is never logged or returned.
/// </summary>
public sealed class TokenIssuer : IDisposable
{
    private readonly RSA key;
    public string Issuer { get; }
    public string Audience { get; }
    public TimeSpan AccessTokenLifetime { get; }
    public string KeyId { get; }
    private readonly TimeProvider clock;

    public TokenIssuer(string issuer, string audience, string privateKeyPem, TimeSpan accessTokenLifetime, TimeProvider? clock = null)
    {
        if (!Uri.TryCreate(issuer, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps) throw new InvalidOperationException("The DRP token issuer must be an HTTPS URL.");
        if (string.IsNullOrWhiteSpace(audience)) throw new InvalidOperationException("The token audience must be configured.");
        if (accessTokenLifetime < TimeSpan.FromMinutes(1) || accessTokenLifetime > TimeSpan.FromHours(1)) throw new InvalidOperationException("Access tokens must live between 1 and 60 minutes.");
        key = RSA.Create();
        key.ImportFromPem(privateKeyPem);
        if (key.KeySize < 2048) throw new InvalidOperationException("The signing key must be RSA with at least 2048 bits.");
        try { key.ExportParameters(true); } catch (CryptographicException) { throw new InvalidOperationException("The signing key file must contain a private key."); }
        Issuer = issuer;
        Audience = audience;
        AccessTokenLifetime = accessTokenLifetime;
        this.clock = clock ?? TimeProvider.System;
        KeyId = Base64Url(SHA256.HashData(key.ExportSubjectPublicKeyInfo()))[..16];
    }

    /// <summary>The public key in PEM form, for validating the tokens this issuer signs.</summary>
    public string PublicKeyPem => key.ExportSubjectPublicKeyInfoPem();

    /// <param name="lifetime">ADR-028: embed tokens set their own lifetime (5 minutes to 12 hours); every other token uses <see cref="AccessTokenLifetime"/>.</param>
    public (string Token, DateTimeOffset ExpiresAt) Issue(string subject, string tenantId, string appId, string? name, IReadOnlyDictionary<string, object>? extra = null, TimeSpan? lifetime = null)
    {
        if (lifetime is { } custom && (custom < TimeSpan.FromMinutes(5) || custom > TimeSpan.FromHours(12))) throw new ArgumentOutOfRangeException(nameof(lifetime));
        var now = clock.GetUtcNow();
        var expires = now + (lifetime ?? AccessTokenLifetime);
        var payload = new Dictionary<string, object>
        {
            ["iss"] = Issuer, ["aud"] = Audience, ["sub"] = subject, ["tenant_id"] = tenantId, ["app_id"] = appId,
            ["iat"] = now.ToUnixTimeSeconds(), ["nbf"] = now.ToUnixTimeSeconds(), ["exp"] = expires.ToUnixTimeSeconds(),
            ["jti"] = Base64Url(RandomNumberGenerator.GetBytes(16)),
        };
        if (!string.IsNullOrWhiteSpace(name)) payload["name"] = name;
        if (extra is not null) foreach (var (claim, value) in extra) payload[claim] = value;
        return (Sign(payload), expires);
    }

    /// <summary>
    /// ADR-032 D2: a platform token. It names the person but no tenant or app, and says <c>token_use=platform</c>;
    /// the API accepts it only on <c>/v1/platform/*</c> and checks the platform role in the database on every request.
    /// </summary>
    public (string Token, DateTimeOffset ExpiresAt) IssuePlatform(string subject, string? name)
    {
        var now = clock.GetUtcNow();
        var expires = now + AccessTokenLifetime;
        var payload = new Dictionary<string, object>
        {
            ["iss"] = Issuer, ["aud"] = Audience, ["sub"] = subject, ["token_use"] = PlatformTokens.TokenUse,
            ["iat"] = now.ToUnixTimeSeconds(), ["nbf"] = now.ToUnixTimeSeconds(), ["exp"] = expires.ToUnixTimeSeconds(),
            ["jti"] = Base64Url(RandomNumberGenerator.GetBytes(16)),
        };
        if (!string.IsNullOrWhiteSpace(name)) payload["name"] = name;
        return (Sign(payload), expires);
    }

    private string Sign(Dictionary<string, object> payload)
    {
        var header = new Dictionary<string, object> { ["alg"] = "RS256", ["typ"] = "JWT", ["kid"] = KeyId };
        var input = $"{Base64Url(JsonSerializer.SerializeToUtf8Bytes(header))}.{Base64Url(JsonSerializer.SerializeToUtf8Bytes(payload))}";
        var signature = key.SignData(Encoding.ASCII.GetBytes(input), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1);
        return $"{input}.{Base64Url(signature)}";
    }

    /// <summary>JWKS document with the public signing key (RFC 7517).</summary>
    public object Jwks()
    {
        var parameters = key.ExportParameters(false);
        return new { keys = new[] { new { kty = "RSA", use = "sig", alg = "RS256", kid = KeyId, n = Base64Url(parameters.Modulus!), e = Base64Url(parameters.Exponent!) } } };
    }

    /// <summary>Minimal OpenID Provider metadata so other systems can discover the JWKS and trust DRP tokens.</summary>
    public object Discovery(string jwksUri) => new
    {
        issuer = Issuer,
        jwks_uri = jwksUri,
        id_token_signing_alg_values_supported = new[] { "RS256" },
        token_endpoint_auth_signing_alg_values_supported = new[] { "RS256" },
        subject_types_supported = new[] { "public" },
        response_types_supported = Array.Empty<string>(),
    };

    public static string Base64Url(byte[] value) => Convert.ToBase64String(value).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    public void Dispose() => key.Dispose();
}

/// <summary>ADR-032 D2: recognising platform tokens. Whether the caller still is a platform administrator is a database check.</summary>
public static class PlatformTokens
{
    public const string TokenUse = "platform";

    /// <summary>True when the token says it is a platform token (any issuer); see <see cref="IsDrpPlatform"/>.</summary>
    public static bool IsPlatform(System.Security.Claims.ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true && user.FindFirst("token_use")?.Value == TokenUse;

    /// <summary>A platform token DRP issued, for a DRP account (subject is the user ID), with no tenant or app claim.</summary>
    public static bool IsDrpPlatform(System.Security.Claims.ClaimsPrincipal user, string drpIssuer) =>
        IsPlatform(user) && user.FindFirst("iss")?.Value == drpIssuer && user.FindAll("token_use").Count() == 1
        && Guid.TryParseExact(user.FindFirst("sub")?.Value, "D", out _) && user.FindFirst("tenant_id") is null && user.FindFirst("app_id") is null;
}

/// <summary>ADR-026: refresh tokens are 256-bit random values; only their SHA-256 is stored.</summary>
public static class RefreshTokens
{
    public static string Create() => TokenIssuer.Base64Url(RandomNumberGenerator.GetBytes(32));

    public static byte[]? HashOf(string? token)
    {
        if (string.IsNullOrEmpty(token) || token.Length is < 40 or > 64 || token.Any(character => !(char.IsAsciiLetterOrDigit(character) || character is '-' or '_'))) return null;
        return SHA256.HashData(Encoding.ASCII.GetBytes(token));
    }
}
