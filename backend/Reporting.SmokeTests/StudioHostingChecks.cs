using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Reporting.Api;

namespace Reporting.SmokeTests;

/// <summary>
/// IIS packaging: <see cref="StudioHosting"/> serves the Studio build from wwwroot on the same origin without
/// shadowing API routes. Runs the middleware in a minimal host with stand-in API routes and a temporary web root,
/// so it needs no SQL Server.
/// </summary>
public static class StudioHostingChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    public static async Task<int> RunAsync()
    {
        checks = 0;
        var root = Directory.CreateTempSubdirectory("drp-studio-").FullName;
        try
        {
            Directory.CreateDirectory(Path.Combine(root, "assets"));
            Directory.CreateDirectory(Path.Combine(root, "v1"));
            await File.WriteAllTextAsync(Path.Combine(root, "index.html"), "<!doctype html><title>Studio</title>");
            await File.WriteAllTextAsync(Path.Combine(root, "assets", "index-abc123.js"), "console.log(1)");
            // A file placed under an API path must never be served in place of the API.
            await File.WriteAllTextAsync(Path.Combine(root, "v1", "datasets"), "shadow");

            var builder = WebApplication.CreateBuilder(new WebApplicationOptions { WebRootPath = root, EnvironmentName = "Production" });
            builder.WebHost.UseUrls("http://127.0.0.1:0");
            builder.Logging.ClearProviders();
            await using var app = builder.Build();
            app.UseStatusCodePages();
            StudioHosting.Use(app, new EmbedEndpoints.Settings([]));
            app.MapGet("/v1/datasets", () => Results.Unauthorized());
            app.MapGet("/health", () => Results.Ok());
            await app.StartAsync();
            try
            {
                var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
                using var client = new HttpClient { BaseAddress = new Uri(address), Timeout = TimeSpan.FromSeconds(15) };

                using var index = await client.GetAsync("/");
                var html = await index.Content.ReadAsStringAsync();
                Check(index.StatusCode == HttpStatusCode.OK && index.Content.Headers.ContentType?.MediaType == "text/html" && html.Contains("<title>Studio</title>", StringComparison.Ordinal),
                    "IIS package: the API serves Studio's index.html at the site root");
                Check(index.Headers.CacheControl?.NoCache == true && index.Headers.GetValues("X-Content-Type-Options").Single() == "nosniff"
                    && index.Headers.GetValues("Content-Security-Policy").Single() == "frame-ancestors 'self'",
                    "IIS package: index.html is revalidated, not sniffed and not framed by other sites");

                using var asset = await client.GetAsync("/assets/index-abc123.js");
                Check(asset.StatusCode == HttpStatusCode.OK && asset.Headers.CacheControl is { Public: true, MaxAge.TotalDays: 365 } && asset.Headers.CacheControl.Extensions.Any(e => e.Name == "immutable"),
                    "IIS package: fingerprinted Studio assets are cached as immutable");

                foreach (var path in new[] { "/v1/datasets", "/V1/datasets" })
                {
                    using var shadow = await client.GetAsync(path);
                    Check(shadow.StatusCode == HttpStatusCode.Unauthorized && !(await shadow.Content.ReadAsStringAsync()).Contains("shadow", StringComparison.Ordinal),
                        $"IIS package: web root files never shadow API routes ({path})");
                }

                using var missing = await client.GetAsync("/assets/missing.js");
                Check(missing.StatusCode == HttpStatusCode.NotFound, "IIS package: a missing static file falls through to 404");

                using var post = await client.PostAsync("/", new StringContent("{}"));
                Check(post.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.MethodNotAllowed, "IIS package: Studio files answer only GET and HEAD");

                using var health = await client.GetAsync("/health");
                Check(health.StatusCode == HttpStatusCode.OK, "IIS package: /health still reaches the API");
            }
            finally { await app.StopAsync(); }
        }
        finally { Directory.Delete(root, recursive: true); }
        return checks;
    }
}
