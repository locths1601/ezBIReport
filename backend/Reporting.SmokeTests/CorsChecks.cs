using Microsoft.Extensions.Configuration;
using Reporting.Api;

namespace Reporting.SmokeTests;

/// <summary>ADR-030 addendum: CORS origins for host applications may be http:// or https://; anything else stops startup.</summary>
public static class CorsChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }
    private static IConfiguration Config(params (string Key, string Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value))).Build();
    private static bool Throws(Func<object> action) { try { action(); return false; } catch (InvalidOperationException) { return true; } }

    public static int Run()
    {
        var settings = CorsConfiguration.Read(Config(
            ("CorsSettings:AllowedOrigins:0", "https://portal.example.com"), ("CorsSettings:AllowedOrigins:1", "http://intranet.local:8080"),
            ("CorsSettings:AllowedMethods:0", "GET"), ("CorsSettings:AllowedHeaders:0", "Authorization")));
        Check(settings.Origins.SequenceEqual(["https://portal.example.com", "http://intranet.local:8080"]) && settings.HttpOriginCount == 1,
            "cors: http and https host origins are accepted, and http origins are counted for the startup warning");
        Check(CorsConfiguration.Read(Config()).Origins.Length == 0 && CorsConfiguration.Read(Config()).HttpOriginCount == 0,
            "cors: no configured origin allows no browser origin");
        Check(new[] { "https://a.example/path", "http://a.example?x=1", "https://*.example.com", "ftp://a.example", "http://user@a.example", "a.example", "*", "" }
                .All(origin => Throws(() => CorsConfiguration.Read(Config(("CorsSettings:AllowedOrigins:0", origin))))),
            "cors: a path, query, wildcard, user info, other scheme or bare host stops startup");
        var withDelete = CorsConfiguration.Read(Config(
            ("CorsSettings:AllowedOrigins:0", "https://portal.example.com"),
            ("CorsSettings:AllowedMethods:0", "GET"), ("CorsSettings:AllowedMethods:1", "POST"),
            ("CorsSettings:AllowedMethods:2", "PUT"), ("CorsSettings:AllowedMethods:3", "DELETE"),
            ("CorsSettings:AllowedHeaders:0", "Authorization"), ("CorsSettings:AllowedHeaders:1", "Content-Type"),
            ("CorsSettings:AllowedHeaders:2", "X-Request-Id"), ("CorsSettings:AllowedHeaders:3", "traceparent")));
        Check(withDelete.Methods.SequenceEqual(["GET", "POST", "PUT", "DELETE"])
            && withDelete.Headers.SequenceEqual(["Authorization", "Content-Type", "X-Request-Id", "traceparent"]),
            "cors: DELETE and standard tracing headers are accepted for host SDK integrations");
        Check(Throws(() => CorsConfiguration.Read(Config(("CorsSettings:AllowedMethods:0", "PATCH"))))
            && Throws(() => CorsConfiguration.Read(Config(("CorsSettings:AllowedHeaders:0", "X-Tenant-Id")))),
            "cors: methods and headers stay limited to GET/POST/PUT/DELETE and safe headers (never X-Tenant-Id)");
        return checks;
    }
}
