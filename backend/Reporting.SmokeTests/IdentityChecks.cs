using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Reporting.Contracts;
using Reporting.Infrastructure.Identity;

namespace Reporting.SmokeTests;

/// <summary>ADR-026 phase 1: password storage, password rules, DRP access tokens and refresh tokens. No SQL.</summary>
public static class IdentityChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider { public override DateTimeOffset GetUtcNow() => now; }

    public static int Run()
    {
        checks = 0;
        // ADR-030: the refresh cookie stays Secure on HTTPS, and on HTTP unless Development or Identity:AllowHttp.
        Check(Reporting.Api.RefreshCookiePolicy.Secure(isHttps: true, isDevelopment: false, allowHttp: true)
            && Reporting.Api.RefreshCookiePolicy.Secure(isHttps: true, isDevelopment: true, allowHttp: false)
            && Reporting.Api.RefreshCookiePolicy.Secure(isHttps: false, isDevelopment: false, allowHttp: false)
            && !Reporting.Api.RefreshCookiePolicy.Secure(isHttps: false, isDevelopment: false, allowHttp: true)
            && !Reporting.Api.RefreshCookiePolicy.Secure(isHttps: false, isDevelopment: true, allowHttp: false),
            "cookie: Secure on HTTPS always; on plain HTTP only Development or an explicit Identity:AllowHttp drops it");
        // Passwords.
        var hash = PasswordHashing.Hash("correct horse battery staple");
        var parts = hash.Split('$');
        Check(parts.Length == 4 && parts[0] == "pbkdf2-sha512" && parts[1] == PasswordHashing.Iterations.ToString(System.Globalization.CultureInfo.InvariantCulture)
            && Convert.FromBase64String(parts[2]).Length == 16 && Convert.FromBase64String(parts[3]).Length == 64 && !hash.Contains("horse", StringComparison.Ordinal),
            "passwords: PBKDF2-SHA512 with today's cost and a 16-byte salt; the password never appears in the hash");
        Check(PasswordHashing.Verify("correct horse battery staple", hash, out var upgrade) && !upgrade
            && !PasswordHashing.Verify("Correct horse battery staple", hash, out _) && !PasswordHashing.Verify("", hash, out _)
            && hash != PasswordHashing.Hash("correct horse battery staple"),
            "passwords: verification is exact and every hash has its own salt");
        var weaker = $"pbkdf2-sha512$20000${parts[2]}${Convert.ToBase64String(Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes("old-but-long-pass"), Convert.FromBase64String(parts[2]), 20_000, HashAlgorithmName.SHA512, 64))}";
        Check(PasswordHashing.Verify("old-but-long-pass", weaker, out var needsUpgrade) && needsUpgrade,
            "passwords: hashes with a lower cost still verify and are flagged for upgrade");
        Check(new[] { "", "plain", "pbkdf2-sha512$1$AAAA$AAAA", "md5$1$a$b", hash.Replace("$", "#", StringComparison.Ordinal) }.All(stored => !PasswordHashing.Verify("x", stored, out _))
            && !PasswordHashing.Verify("anything", PasswordHashing.Decoy, out _),
            "passwords: malformed or foreign hashes never verify; the decoy used for unknown users never matches");
        Check(PasswordPolicy.Problem("short") is not null && PasswordPolicy.Problem("aaaaaaaaaaaaaaaa") is not null && PasswordPolicy.Problem("password123!") is not null
            && PasswordPolicy.Problem("hr.viewer-2026-plan", "hr.viewer") is not null && PasswordPolicy.Problem(new string('x', 129)) is not null
            && PasswordPolicy.Problem("tab\tin-the-middle!") is not null && PasswordPolicy.Problem("violet-river-lamp-42") is null,
            "passwords: length, variety, common choices, personal names and control characters are refused");
        var temporaries = Enumerable.Range(0, 50).Select(_ => PasswordPolicy.Temporary()).ToArray();
        Check(temporaries.Distinct().Count() == 50 && temporaries.All(item => item.Length == 19 && PasswordPolicy.Problem(item) is null && !item.Any(character => "0O1lI".Contains(character))),
            "passwords: temporary passwords are random, pass the policy and avoid look-alike characters");

        // Access tokens.
        using var rsa = RSA.Create(2048);
        var now = new DateTimeOffset(2026, 11, 22, 3, 0, 0, TimeSpan.Zero);
        using var issuer = new TokenIssuer("https://drp.example/", "drp-api", rsa.ExportPkcs8PrivateKeyPem(), TimeSpan.FromMinutes(15), new FixedClock(now));
        var (token, expires) = issuer.Issue("a7d3c1e2-5b4f-4e8a-9c21-0f6e2d8b4a11", "ezhr", "studio", "Nguyễn Văn A");
        var segments = token.Split('.');
        static byte[] FromBase64Url(string text) => Convert.FromBase64String(text.Replace('-', '+').Replace('_', '/').PadRight(text.Length + (4 - text.Length % 4) % 4, '='));
        using var header = JsonDocument.Parse(FromBase64Url(segments[0]));
        using var payload = JsonDocument.Parse(FromBase64Url(segments[1]));
        var claims = payload.RootElement;
        Check(segments.Length == 3 && header.RootElement.GetProperty("alg").GetString() == "RS256" && header.RootElement.GetProperty("kid").GetString() == issuer.KeyId
            && claims.GetProperty("iss").GetString() == "https://drp.example/" && claims.GetProperty("aud").GetString() == "drp-api"
            && claims.GetProperty("sub").GetString() == "a7d3c1e2-5b4f-4e8a-9c21-0f6e2d8b4a11" && claims.GetProperty("tenant_id").GetString() == "ezhr"
            && claims.GetProperty("app_id").GetString() == "studio" && claims.GetProperty("name").GetString() == "Nguyễn Văn A"
            && claims.GetProperty("exp").GetInt64() - claims.GetProperty("iat").GetInt64() == 900 && expires == now.AddMinutes(15),
            "tokens: RS256 with key ID, the four claims the API requires, the user's name and a 15-minute lifetime");
        using var verifier = RSA.Create();
        verifier.ImportFromPem(issuer.PublicKeyPem);
        Check(verifier.VerifyData(Encoding.ASCII.GetBytes($"{segments[0]}.{segments[1]}"), FromBase64Url(segments[2]), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
            && !issuer.PublicKeyPem.Contains("PRIVATE", StringComparison.Ordinal),
            "tokens: the signature verifies with the published public key, which holds no private part");
        var jwks = JsonSerializer.Serialize(issuer.Jwks());
        Check(jwks.Contains(issuer.KeyId, StringComparison.Ordinal) && jwks.Contains("\"kty\":\"RSA\"", StringComparison.Ordinal) && !jwks.Contains("\"d\"", StringComparison.Ordinal) && !jwks.Contains("\"p\"", StringComparison.Ordinal),
            "tokens: the JWKS publishes only the public modulus and exponent");
        static bool Refused(Action action) { try { action(); return false; } catch (Exception error) when (error is InvalidOperationException or CryptographicException or ArgumentException) { return true; } }
        using var small = RSA.Create(1024);
        Check(Refused(() => new TokenIssuer("http://drp.example/", "a", rsa.ExportPkcs8PrivateKeyPem(), TimeSpan.FromMinutes(15)))
            && Refused(() => new TokenIssuer("https://drp.example/", "a", small.ExportPkcs8PrivateKeyPem(), TimeSpan.FromMinutes(15)))
            && Refused(() => new TokenIssuer("https://drp.example/", "a", rsa.ExportSubjectPublicKeyInfoPem(), TimeSpan.FromMinutes(15)))
            && Refused(() => new TokenIssuer("https://drp.example/", "a", rsa.ExportPkcs8PrivateKeyPem(), TimeSpan.FromHours(2))),
            "tokens: an HTTP issuer, a short key, a public-only key file and long lifetimes stop startup");

        // Refresh tokens.
        var refresh = RefreshTokens.Create();
        Check(refresh.Length == 43 && RefreshTokens.HashOf(refresh)!.Length == 32 && RefreshTokens.HashOf(refresh)!.SequenceEqual(RefreshTokens.HashOf(refresh)!)
            && RefreshTokens.HashOf(null) is null && RefreshTokens.HashOf("short") is null && RefreshTokens.HashOf(refresh + "'; DROP TABLE x;--") is null
            && RefreshTokens.Create() != refresh,
            "refresh tokens: 256-bit random values; only well-formed values are hashed for lookup");

        // Contracts never carry secrets back.
        var session = JsonSerializer.Serialize(new AuthSession(new("id", "analyst", "Analyst"), [new("ezhr", "ezHR", "studio", "Studio", true)], false), ContractJson.CreateOptions());
        Check(!session.Contains("passwordHash", StringComparison.OrdinalIgnoreCase) && !session.Contains("\"password\"", StringComparison.OrdinalIgnoreCase) && !session.Contains("refresh", StringComparison.OrdinalIgnoreCase) && !session.Contains("token", StringComparison.OrdinalIgnoreCase),
            "contracts: the session response has no password or refresh token");

        // ADR-026 phase 2: API clients.
        var clientGuid = Guid.NewGuid();
        var clientId = ApiClientCredentials.FormatId(clientGuid);
        Check(ApiClientCredentials.ParseId(clientId) == clientGuid && ApiClientCredentials.ParseId(clientGuid.ToString()) is null && ApiClientCredentials.ParseId("drpc_" + new string('z', 32)) is null
            && ApiClientCredentials.ParseId(null) is null && ApiClientCredentials.Subject(clientGuid) == "client:" + clientGuid.ToString("N")
            && ApiClientCredentials.IsClientSubject("client:x") && !ApiClientCredentials.IsClientSubject(clientGuid.ToString()),
            "api clients: IDs round-trip, malformed IDs are refused, subjects never look like user IDs");
        var clientSecret = ApiClientCredentials.CreateSecret();
        Check(clientSecret.Length == 48 && clientSecret.StartsWith("drps_", StringComparison.Ordinal) && ApiClientCredentials.CreateSecret() != clientSecret
            && ApiClientCredentials.HashSecret(clientSecret).SequenceEqual(SHA256.HashData(Encoding.ASCII.GetBytes(clientSecret)))
            && ApiClientCredentials.HashSecret("drps_short").SequenceEqual(ApiClientCredentials.HashSecret(null))
            && ApiClientCredentials.HashSecret(clientSecret[..^1] + "'").SequenceEqual(ApiClientCredentials.HashSecret(null)),
            "api clients: 256-bit prefixed secrets; malformed secrets all hash to the same non-matching value");
        Check(ApiClientCredentials.Normalize(["query", "datasets:read"])!.SequenceEqual(["datasets:read", "query"]) && ApiClientCredentials.Normalize([]) is null
            && ApiClientCredentials.Normalize(["query", "query"]) is null && ApiClientCredentials.Normalize(["admin"]) is null && ApiClientCredentials.Normalize(null) is null,
            "api clients: scopes are known, unique and canonically ordered");
        var allowed = new (string Method, string Path, string Scope)[]
        {
            ("GET", "/v1/datasets", "datasets:read"), ("GET", "/v1/datasets/hr.turnover", "datasets:read"), ("POST", "/v1/query", "query"),
            ("GET", "/v1/artifacts", "artifacts:read"), ("GET", "/v1/artifacts/a-1", "artifacts:read"), ("GET", "/v1/artifacts/a-1/published", "artifacts:read"),
            ("POST", "/v1/artifacts/a-1/query", "artifacts:execute"), ("POST", "/v1/artifacts/a-1/export", "export"),
        };
        var refused = new (string Method, string Path)[]
        {
            ("POST", "/v1/artifacts"), ("PUT", "/v1/artifacts/a-1"), ("POST", "/v1/artifacts/a-1/publish"), ("GET", "/v1/admin/users"), ("GET", "/v1/admin/api-clients"),
            ("POST", "/v1/admin/datasets"), ("GET", "/v1/admin/sources"), ("POST", "/v1/auth/token"), ("DELETE", "/v1/datasets/x"), ("GET", "/v1/query"), ("GET", "/v1/datasets/x/extra"),
        };
        Check(allowed.All(route => ApiClientCredentials.RequiredScope(route.Method, route.Path) == route.Scope) && refused.All(route => ApiClientCredentials.RequiredScope(route.Method, route.Path) is null),
            "api clients: each data route needs its scope; authoring, administration and auth routes are never open to clients");

        // /docs: the bundled OpenAPI document is self-contained and every reference resolves inside it.
        var folder = AppContext.BaseDirectory;
        while (!Directory.Exists(Path.Combine(folder, "contracts"))) folder = Directory.GetParent(folder)?.FullName ?? throw new InvalidOperationException("contracts folder not found");
        var bundle = Reporting.Api.ApiDocs.Bundle(Path.Combine(folder, "contracts"));
        var references = new List<string>();
        void Collect(System.Text.Json.Nodes.JsonNode? node)
        {
            if (node is System.Text.Json.Nodes.JsonObject obj) { foreach (var (key, value) in obj) { if (key == "$ref") references.Add(value!.GetValue<string>()); else Collect(value); } }
            else if (node is System.Text.Json.Nodes.JsonArray array) foreach (var item in array) Collect(item);
        }
        Collect(bundle);
        bool Resolves(string reference)
        {
            System.Text.Json.Nodes.JsonNode? node = bundle;
            foreach (var part in reference[2..].Split('/')) node = (node as System.Text.Json.Nodes.JsonObject)?[part.Replace("~1", "/").Replace("~0", "~")];
            return node is not null;
        }
        var text = bundle.ToJsonString();
        Check(references.Count > 50 && references.All(reference => reference.StartsWith("#/", StringComparison.Ordinal) && Resolves(reference))
            && !text.Contains("\"$id\"", StringComparison.Ordinal) && bundle["servers"]![0]!["url"]!.GetValue<string>() == "/"
            && bundle["components"]!["securitySchemes"]!["clientCredentials"] is not null && bundle["paths"]!["/v1/admin/api-clients"] is not null,
            "docs: the bundled OpenAPI document is self-contained, relative to its server and lists the client credentials flow");
        return checks;
    }
}
