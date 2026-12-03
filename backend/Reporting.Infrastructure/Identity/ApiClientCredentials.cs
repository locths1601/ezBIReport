using System.Security.Cryptography;
using System.Text;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-026 phase 2: identifiers, secrets and scopes of API clients.
/// Client ID <c>drpc_</c> + 32 hex digits; secret <c>drps_</c> + 256 random bits (base64url), stored only as SHA-256.
/// The prefixes let secret scanners recognise leaked values. The token subject is <c>client:</c> + the hex part.
/// </summary>
public static class ApiClientCredentials
{
    public const string IdPrefix = "drpc_";
    public const string SecretPrefix = "drps_";
    public const string SubjectPrefix = "client:";

    /// <summary>What each scope allows. Scopes narrow what grants allow; they never widen it.</summary>
    public static readonly IReadOnlyList<string> Scopes = ["datasets:read", "query", "artifacts:read", "artifacts:execute", "export", "embed:issue"];

    public static string FormatId(Guid id) => IdPrefix + id.ToString("N");
    public static string Subject(Guid id) => SubjectPrefix + id.ToString("N");

    public static Guid? ParseId(string? value) =>
        value is not null && value.Length == IdPrefix.Length + 32 && value.StartsWith(IdPrefix, StringComparison.Ordinal) && Guid.TryParseExact(value.AsSpan(IdPrefix.Length), "N", out var id) ? id : null;

    public static bool IsClientSubject(string? subject) => subject is not null && subject.StartsWith(SubjectPrefix, StringComparison.Ordinal);

    /// <summary>The client ID inside a token subject (<c>client:</c> + 32 hex digits), or null.</summary>
    public static Guid? ParseSubject(string? subject) =>
        subject is not null && subject.Length == SubjectPrefix.Length + 32 && subject.StartsWith(SubjectPrefix, StringComparison.Ordinal)
        && Guid.TryParseExact(subject.AsSpan(SubjectPrefix.Length), "N", out var id) ? id : null;

    public static string CreateSecret() => SecretPrefix + TokenIssuer.Base64Url(RandomNumberGenerator.GetBytes(32));

    /// <summary>SHA-256 of a well-formed secret, or a hash of nothing for malformed input so timing stays the same.</summary>
    public static byte[] HashSecret(string? secret)
    {
        var wellFormed = secret is not null && secret.Length == SecretPrefix.Length + 43 && secret.StartsWith(SecretPrefix, StringComparison.Ordinal)
            && secret.AsSpan(SecretPrefix.Length).IndexOfAnyExcept("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") < 0;
        return SHA256.HashData(Encoding.ASCII.GetBytes(wellFormed ? secret! : "\0invalid"));
    }

    /// <summary>Normalises a scope list: known scopes only, no duplicates, in the canonical order.</summary>
    public static IReadOnlyList<string>? Normalize(IEnumerable<string>? requested)
    {
        if (requested is null) return null;
        var list = requested.ToArray();
        if (list.Length is 0 or > 10 || list.Any(scope => scope is null || !Scopes.Contains(scope, StringComparer.Ordinal)) || list.Distinct(StringComparer.Ordinal).Count() != list.Length) return null;
        return Scopes.Where(list.Contains).ToArray();
    }

    /// <summary>
    /// The scope a client token needs for a route, or null when client tokens may not call it at all.
    /// Authoring and administration routes are never open to clients.
    /// </summary>
    public static string? RequiredScope(string method, string path)
    {
        var segments = path.Trim('/').Split('/');
        if (segments.Length < 2 || segments[0] != "v1") return null;
        var get = HttpMethodsEqual(method, "GET");
        var post = HttpMethodsEqual(method, "POST");
        return segments[1..] switch
        {
            ["datasets"] when get => "datasets:read",
            ["datasets", _] when get => "datasets:read",
            ["query"] when post => "query",
            ["artifacts"] when get => "artifacts:read",
            ["artifacts", _] when get => "artifacts:read",
            ["artifacts", _, "published"] when get => "artifacts:read",
            ["artifacts", _, "query"] when post => "artifacts:execute",
            ["artifacts", _, "export"] when post => "export",
            // ADR-028: minting embed tokens is server-to-server only.
            ["embed", "tokens"] when post => "embed:issue",
            _ => null,
        };
    }

    private static bool HttpMethodsEqual(string a, string b) => string.Equals(a, b, StringComparison.OrdinalIgnoreCase);
}

/// <summary>An OAuth 2.0 token-endpoint error (RFC 6749 §5.2), returned as <c>{error, error_description}</c>.</summary>
public sealed class OAuthException(int status, string error, string description) : Exception(description)
{
    public int Status { get; } = status;
    public string Error { get; } = error;
}
