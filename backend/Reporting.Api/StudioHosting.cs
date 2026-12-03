using System.Text.RegularExpressions;
using Microsoft.AspNetCore.StaticFiles;

namespace Reporting.Api;

/// <summary>
/// Serves the Studio build (<c>apps/studio/dist</c>, copied to <c>wwwroot</c> by <c>scripts/Publish-Iis.ps1</c>) from the
/// API itself, so Studio and the API share one origin. ADR-026 needs that: the refresh cookie is HttpOnly,
/// SameSite=Strict, scoped to <c>/v1/auth</c>, and the client sends it only same-origin. Without
/// <c>wwwroot/index.html</c> nothing is served and the API behaves exactly as before. API paths are never shadowed.
/// ADR-028: <c>/embed/{artifactId}</c> serves <c>embed.html</c>, frameable only by the configured origins.
/// </summary>
public static partial class StudioHosting
{
    private static readonly string[] ApiPrefixes = ["/v1", "/docs", "/health", "/.well-known"];
    [GeneratedRegex(@"\A/embed/[^/]{1,200}\z", RegexOptions.CultureInvariant)] private static partial Regex EmbedPath();

    public static bool IsEnabled(IWebHostEnvironment environment) =>
        !string.IsNullOrEmpty(environment.WebRootPath) && File.Exists(Path.Combine(environment.WebRootPath, "index.html"));

    public static void Use(WebApplication app, EmbedEndpoints.Settings embed, PublicLinkEndpoints.Settings? publicLinks = null)
    {
        if (!IsEnabled(app.Environment)) return;
        var embedPage = Path.Combine(app.Environment.WebRootPath, "embed.html");
        app.UseWhen(http => (HttpMethods.IsGet(http.Request.Method) || HttpMethods.IsHead(http.Request.Method))
            && !ApiPrefixes.Any(prefix => http.Request.Path.StartsWithSegments(prefix, StringComparison.OrdinalIgnoreCase)), studio =>
        {
            studio.Use(async (http, next) =>
            {
                var path = http.Request.Path.Value ?? "";
                // ADR-029: a public link page. Any site may frame it (as with Power BI); search engines are asked not to index it.
                if (path.StartsWith("/p/", StringComparison.OrdinalIgnoreCase))
                {
                    if (publicLinks is not { Enabled: true } || !PublicLinkEndpoints.PagePath().IsMatch(path) || !File.Exists(embedPage)) { http.Response.StatusCode = StatusCodes.Status404NotFound; return; }
                    var headers = http.Response.Headers;
                    headers.ContentSecurityPolicy = embed.PublicPagePolicy;
                    headers.CacheControl = "no-store";
                    headers.XContentTypeOptions = "nosniff";
                    headers["Referrer-Policy"] = "no-referrer";
                    headers["X-Robots-Tag"] = "noindex, nofollow, noarchive";
                    http.Response.ContentType = "text/html; charset=utf-8";
                    if (HttpMethods.IsHead(http.Request.Method)) return;
                    await http.Response.SendFileAsync(embedPage, http.RequestAborted);
                    return;
                }
                if (path.StartsWith("/embed/", StringComparison.OrdinalIgnoreCase) || path.Equals("/embed.html", StringComparison.OrdinalIgnoreCase))
                {
                    // Embedding off, a malformed path or no embed page in this build: the page does not exist.
                    if (!embed.Enabled || !EmbedPath().IsMatch(path) || !File.Exists(embedPage)) { http.Response.StatusCode = StatusCodes.Status404NotFound; return; }
                    var headers = http.Response.Headers;
                    headers.ContentSecurityPolicy = embed.PagePolicy;
                    headers.CacheControl = "no-store";
                    headers.XContentTypeOptions = "nosniff";
                    headers["Referrer-Policy"] = "no-referrer";
                    http.Response.ContentType = "text/html; charset=utf-8";
                    if (HttpMethods.IsHead(http.Request.Method)) return;
                    await http.Response.SendFileAsync(embedPage, http.RequestAborted);
                    return;
                }
                await next();
            });
            studio.UseDefaultFiles();
            studio.UseStaticFiles(new StaticFileOptions
            {
                ContentTypeProvider = new FileExtensionContentTypeProvider(),
                OnPrepareResponse = file =>
                {
                    var headers = file.Context.Response.Headers;
                    headers.XContentTypeOptions = "nosniff";
                    headers["Referrer-Policy"] = "no-referrer";
                    if (file.File.Name.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
                    {
                        // A new release must reach the browser at once; Studio is not framed by other sites.
                        headers.CacheControl = "no-cache";
                        headers.ContentSecurityPolicy = "frame-ancestors 'self'";
                    }
                    // Vite fingerprints everything under /assets, so it never changes under the same name.
                    else if (file.Context.Request.Path.StartsWithSegments("/assets"))
                        headers.CacheControl = "public, max-age=31536000, immutable";
                }
            });
        });
    }
}
