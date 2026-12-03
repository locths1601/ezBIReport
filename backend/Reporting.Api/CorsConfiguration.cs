namespace Reporting.Api;

/// <summary>
/// CORS for other host applications that call <c>/v1</c> straight from the browser (the React SDK without a reverse proxy).
/// Origins follow the same rule as embed frame origins: absolute <c>http://</c> or <c>https://</c>, no path, query,
/// user info or wildcard. HTTP origins are allowed by the owner's decision of 2026-11-27 (ADR-030 addendum).
/// </summary>
public static class CorsConfiguration
{
    public sealed record Settings(string[] Origins, string[] Methods, string[] Headers)
    {
        /// <summary>Listed origins on plain HTTP; the API warns about them at every start outside Development.</summary>
        public int HttpOriginCount => Origins.Count(origin => origin.StartsWith("http://", StringComparison.OrdinalIgnoreCase));
    }

    public static Settings Read(IConfiguration configuration)
    {
        var origins = configuration.GetSection("CorsSettings:AllowedOrigins").Get<string[]>() ?? [];
        var methods = configuration.GetSection("CorsSettings:AllowedMethods").Get<string[]>() ?? [];
        var headers = configuration.GetSection("CorsSettings:AllowedHeaders").Get<string[]>() ?? [];
        if (origins.Any(origin => !EmbedEndpoints.IsOrigin(origin))
            || methods.Any(method => method is not ("GET" or "POST" or "PUT" or "DELETE"))
            || headers.Any(header => header is not ("Authorization" or "Content-Type" or "X-Request-Id" or "traceparent")))
            throw new InvalidOperationException("CORS settings are invalid: origins must be absolute http:// or https:// origins without path, query or wildcard; methods GET, POST, PUT or DELETE; headers Authorization, Content-Type, X-Request-Id or traceparent.");
        return new Settings(origins, methods, headers);
    }
}
