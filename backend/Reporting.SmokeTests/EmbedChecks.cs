using System.Net;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Reporting.Api;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.Identity;

namespace Reporting.SmokeTests;

/// <summary>
/// ADR-028: embed tokens without HTTP to the API or SQL. Claims survive real JWT validation; the route allowlist,
/// locked-filter merge, issue-time checks, origin settings and the /embed page are checked directly.
/// HTTP and tenant checks against SQL live in Reporting.SqlTests.
/// </summary>
public static class EmbedChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }
    private static int Status(Action action) { try { action(); return 0; } catch (PlatformException error) { return error.Status; } }
    private static async Task<(int Status, string Code)> Failure(Func<Task> action)
    {
        try { await action(); return (0, ""); }
        catch (PlatformException error) { return (error.Status, error.Code); }
    }

    private const string Issuer = "https://drp.example/";
    private static readonly string[] AllScopes = ["embed:issue", "artifacts:read", "artifacts:execute", "datasets:read", "export"];
    private const string Artifact = "a-7d1f6c1e3a8b4c2e9f402b6a1c9e5d10";
    private static JsonElement Value(object value) => JsonSerializer.SerializeToElement(value);

    private static DatasetDefinition Dataset(string id, bool department = true, bool filterable = true, IReadOnlyList<DatasetParameter>? parameters = null) =>
        new(1, id, 1, id, "", "One row per employee",
        [
            new("region", "Region", "string", "dimension", ["count"], true, true),
            .. department ? new DatasetField[] { new("department", "Department", "string", "dimension", ["count"], filterable, true) } : [],
            new("headcount", "Headcount", "integer", "measure", ["sum"], true, true),
        ], parameters);

    private static ArtifactDefinition Report(params string[] datasets) => new(1, "report", "Headcount", new ReportPage("A4", "portrait"),
        Components: datasets.Select((dataset, index) => new ReportComponent($"table-{index + 1}", "table",
            new QueryRequest(1, dataset, ["region"], [new QueryMeasure("headcount", "sum")], [], [], 100))).ToArray());

    private sealed class FakeArtifacts(ArtifactResponse artifact, bool canExecute = true, bool canExport = true) : IArtifactStore
    {
        public Task<ArtifactResponse> GetAsync(RequestContext context, string id, bool published, CancellationToken ct) =>
            EmbedTokens.SameArtifact(id, artifact.Id) ? Task.FromResult(artifact) : throw new PlatformException(404, "not_found", "Resource not found.");
        public Task AuthorizeExecuteAsync(RequestContext context, string id, CancellationToken ct) => canExecute ? Task.CompletedTask : throw new PlatformException(404, "not_found", "Resource not found.");
        public Task AuthorizeExportAsync(RequestContext context, string id, CancellationToken ct) => canExport ? Task.CompletedTask : throw new PlatformException(404, "not_found", "Resource not found.");
        public Task<IReadOnlyList<ArtifactResponse>> ListAsync(RequestContext context, CancellationToken ct) => throw new NotSupportedException();
        public Task<ArtifactResponse> CreateAsync(RequestContext context, ArtifactDefinition definition, CancellationToken ct) => throw new NotSupportedException();
        public Task<ArtifactResponse> SaveAsync(RequestContext context, string id, int expectedRevision, ArtifactDefinition definition, CancellationToken ct) => throw new NotSupportedException();
        public Task<ArtifactResponse> PublishAsync(RequestContext context, string id, int expectedRevision, CancellationToken ct) => throw new NotSupportedException();
        public Task<QueryResult> ExecutePublishedAsync(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken ct, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null) => throw new NotSupportedException();
        public Task<DeleteDependants> GetDeleteDependantsAsync(RequestContext context, string id, CancellationToken ct) => throw new NotSupportedException();
        public Task DeleteAsync(RequestContext context, string id, CancellationToken ct) => throw new NotSupportedException();
    }

    private sealed class FakeCatalog(params DatasetDefinition[] datasets) : IDatasetCatalog
    {
        public Task<IReadOnlyList<DatasetDefinition>> ListDatasetsAsync(RequestContext context, CancellationToken ct) => Task.FromResult<IReadOnlyList<DatasetDefinition>>(datasets);
        public Task<DatasetDefinition> GetDatasetAsync(RequestContext context, string datasetId, int? version, CancellationToken ct) =>
            Task.FromResult(datasets.FirstOrDefault(item => item.Id == datasetId) ?? throw new PlatformException(404, "not_found", "Resource not found."));
    }

    public static async Task<int> RunAsync()
    {
        checks = 0;
        using var rsa = RSA.Create(2048);
        using var issuer = new TokenIssuer(Issuer, "drp-api", rsa.ExportPkcs8PrivateKeyPem(), TimeSpan.FromMinutes(15));
        var context = new RequestContext("client:0123456789abcdef0123456789abcdef", "tenant-a", "studio", Issuer, [new ResourceGrant("dataset", "*", ["read", "query"])]);
        var published = new ArtifactResponse(Artifact, 3, "published", Report("hr.employees", "hr.leavers"), 2);
        var catalog = new FakeCatalog(Dataset("hr.employees"), Dataset("hr.leavers"));
        var locked = new[] { new QueryFilter("department", "eq", Value("Finance")) };

        // Issue: claims, lifetime, defaults.
        var (response, grant) = await EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact, locked), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, AllScopes);
        Check(response.TokenType == "Bearer" && response.AllowExport && response.EmbedUrl == "/embed/" + Artifact
            && Math.Abs((response.ExpiresAt - DateTimeOffset.UtcNow - TimeSpan.FromMinutes(120)).TotalSeconds) < 30
            && grant.PublishedVersion == 2 && grant.DatasetIds.SequenceEqual(["hr.employees", "hr.leavers"]),
            "embed: a token is issued for the published version, every dataset it uses, 120 minutes and export by default");
        var (longLived, _) = await EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact, LifetimeMinutes: 720, AllowExport: false), context, new FakeArtifacts(published, canExport: false), catalog, issuer, CancellationToken.None, AllScopes);
        Check(Math.Abs((longLived.ExpiresAt - DateTimeOffset.UtcNow - TimeSpan.FromHours(12)).TotalSeconds) < 30 && !longLived.AllowExport,
            "embed: lifetime up to 12 hours; allowExport: false needs no export grant");

        // The claims survive real JWT validation with the API's own settings.
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Authentication:Issuer"] = Issuer, ["Authentication:Audience"] = "drp-api" }).Build();
        var options = new JwtBearerOptions();
        JwtConfiguration.Configure(options, configuration, issuer);
        var validated = await new JsonWebTokenHandler().ValidateTokenAsync(response.EmbedToken, options.TokenValidationParameters);
        var principal = new ClaimsPrincipal(validated.ClaimsIdentity);
        var read = validated.IsValid ? EmbedTokens.Read(principal, Issuer) : null;
        Check(read is not null && read.TokenId == grant.TokenId && read.ArtifactId == Artifact && read.PublishedVersion == 2 && read.AllowExport && read.Filters.Single().Field == "department"
            && read.Filters.Single().Value!.Value.GetString() == "Finance" && read.DatasetIds.Count == 2 && read.TokenId.Length > 10,
            "embed: the grant reads back intact from a validated token");
        Check(EmbedTokens.Read(principal, "https://other.example/") is null, "embed: a grant is honoured only from the DRP issuer");
        var userToken = new ClaimsPrincipal(new ClaimsIdentity([.. principal.Claims.Where(claim => claim.Type != "sub"), new Claim("sub", "user-1")], "test"));
        Check(EmbedTokens.Read(userToken, Issuer) is null, "embed: a grant is honoured only for an API client subject");
        foreach (var (type, bad) in new[] { ("pv", "0"), ("pv", "x"), ("flt", "[{\"field\":\"department\",\"op\":\"ne\",\"value\":\"A\"}]"), ("flt", "not json"), ("ds", "[]"), ("exp_ok", "yes"), ("src", "other"), ("vf", "not json") })
        {
            var tampered = new ClaimsPrincipal(new ClaimsIdentity([.. principal.Claims.Where(claim => claim.Type != type), new Claim(type, bad)], "test"));
            Check(EmbedTokens.Read(tampered, Issuer) is null, $"embed: a malformed '{type}' claim is refused");
        }
        var doubled = new ClaimsPrincipal(new ClaimsIdentity([.. principal.Claims, new Claim("art", Guid.NewGuid().ToString())], "test"));
        Check(EmbedTokens.Read(doubled, Issuer) is null, "embed: a repeated artifact claim is refused");

        // Issue-time refusals.
        async Task<(int, string)> Refused(EmbedTokenRequest request, IArtifactStore? store = null, IDatasetCatalog? datasets = null) =>
            await Failure(() => EmbedEndpoints.IssueAsync(request, context, store ?? new FakeArtifacts(published), datasets ?? catalog, issuer, CancellationToken.None, AllScopes));
        Check(await Failure(() => EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, ["embed:issue"])) == (403, "insufficient_scope")
            && await Failure(() => EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, ["embed:issue", "artifacts:read", "artifacts:execute"])) == (403, "insufficient_scope")
            && await Failure(() => EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact, AllowExport: false), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, ["embed:issue", "artifacts:read", "artifacts:execute"])) == (403, "insufficient_scope")
            && (await EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact, AllowExport: false), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, ["embed:issue", "artifacts:read", "artifacts:execute", "datasets:read"])).Response.AllowExport == false,
            "embed: scopes never widen: the client also needs artifacts:read, artifacts:execute and datasets:read, and export for an export link");
        var (capped, cappedGrant) = await EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, AllScopes, DateTimeOffset.UtcNow.AddMinutes(30));
        Check(Math.Abs((capped.ExpiresAt - DateTimeOffset.UtcNow - TimeSpan.FromMinutes(30)).TotalSeconds) < 30 && cappedGrant.TokenId.Length >= 20,
            "embed: a link never outlives the API client that issued it, and carries its own token ID for the audit trail");
        Check(await Failure(() => EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact), context, new FakeArtifacts(published), catalog, issuer, CancellationToken.None, AllScopes, DateTimeOffset.UtcNow.AddMinutes(2))) == (400, "embed_client_expiring"),
            "embed: a client that expires within 5 minutes cannot mint");
        Check(await Failure(() => EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact), context with { Grants = [new ResourceGrant("dataset", "hr.employees", ["read", "query"])] },
            new FakeArtifacts(published), catalog, issuer, CancellationToken.None, AllScopes)) == (404, "not_found"),
            "embed: the caller must be able to query every dataset of the artifact");
        Check(await Refused(new EmbedTokenRequest(Artifact, LifetimeMinutes: 4)) == (400, "invalid_request") && await Refused(new EmbedTokenRequest(Artifact, LifetimeMinutes: 721)) == (400, "invalid_request"),
            "embed: lifetimes outside 5-720 minutes are refused");
        Check(await Refused(new EmbedTokenRequest(Artifact, ViewerLabel: "a\nb")) == (400, "invalid_request"), "embed: a viewer label with control characters is refused");
        Check(await Refused(new EmbedTokenRequest("a-" + Guid.NewGuid().ToString("N"))) == (404, "not_found"), "embed: an artifact the client cannot see is 404");
        Check(await Refused(new EmbedTokenRequest(Artifact), new FakeArtifacts(published with { PublishedVersion = null })) == (404, "not_found"), "embed: an unpublished artifact is 404");
        Check(await Refused(new EmbedTokenRequest(Artifact), new FakeArtifacts(published, canExecute: false)) == (404, "not_found"), "embed: no execute grant is 404");
        Check(await Refused(new EmbedTokenRequest(Artifact), new FakeArtifacts(published, canExport: false)) == (400, "embed_export_not_granted"),
            "embed: export by default needs the client's export grant");
        Check(await Refused(new EmbedTokenRequest(Artifact, locked), datasets: new FakeCatalog(Dataset("hr.employees"), Dataset("hr.leavers", department: false))) == (400, "embed_filter_invalid"),
            "embed: a locked field missing from any dataset of the artifact is refused, so no visual runs unrestricted");
        Check(await Refused(new EmbedTokenRequest(Artifact, locked), datasets: new FakeCatalog(Dataset("hr.employees"), Dataset("hr.leavers", filterable: false))) == (400, "embed_filter_invalid"),
            "embed: a locked field that is not filterable is refused");
        Check(await Refused(new EmbedTokenRequest(Artifact, [new QueryFilter("headcount", "eq", Value(1))])) == (400, "embed_filter_invalid"), "embed: a locked measure is refused");
        Check(await Refused(new EmbedTokenRequest(Artifact, [new QueryFilter("department", "ne", Value("A"))])) == (400, "embed_filter_invalid"), "embed: only eq and in can be locked");
        Check(await Refused(new EmbedTokenRequest(Artifact, [new QueryFilter("department", "eq", Value(5))])) == (400, "embed_filter_invalid"), "embed: a locked value of the wrong type is refused");
        Check(await Refused(new EmbedTokenRequest(Artifact, [.. locked, .. locked])) == (400, "embed_filter_invalid"), "embed: one locked filter per field");
        Check(await Refused(new EmbedTokenRequest(Artifact, LockedParameters: [new ProcedureArgument("@Year", "2026")])) == (400, "embed_parameter_invalid"),
            "embed: a locked parameter that a dataset does not declare is refused");
        var huge = new[] { new QueryFilter("department", "in", Value(Enumerable.Range(0, 100).Select(index => new string('x', 90) + index).ToArray())) };
        Check(await Refused(new EmbedTokenRequest(Artifact, huge)) == (400, "embed_token_too_large"), "embed: tokens larger than 8 KB are refused");

        // Route allowlist.
        var upper = "a-" + Artifact[2..].ToUpperInvariant();
        Check(EmbedTokens.Route("GET", $"/v1/artifacts/{Artifact}/published", grant) == EmbedRoute.Published
            && EmbedTokens.Route("POST", $"/v1/artifacts/{upper}/query", grant) == EmbedRoute.Query
            && EmbedTokens.Route("POST", $"/v1/artifacts/{Artifact}/export", grant) == EmbedRoute.Export
            && EmbedTokens.Route("GET", "/v1/datasets/hr.leavers", grant) == EmbedRoute.Dataset,
            "embed: its own artifact (any GUID case), export when allowed and its own datasets are reachable");
        var other = "a-" + Guid.NewGuid().ToString("N");
        foreach (var (method, path) in new[] { ("GET", $"/v1/artifacts/{other}/published"), ("POST", $"/v1/artifacts/{other}/query"), ("GET", "/v1/artifacts"),
            ("GET", $"/v1/artifacts/{Artifact}"), ("PUT", $"/v1/artifacts/{Artifact}"), ("POST", $"/v1/artifacts/{Artifact}/publish"), ("GET", "/v1/datasets"),
            ("GET", "/v1/datasets/hr.salaries"), ("POST", "/v1/query"), ("GET", "/v1/admin/users"), ("POST", "/v1/auth/token"), ("POST", "/v1/embed/tokens"), ("GET", "/v1/embed/settings") })
            Check(EmbedTokens.Route(method, path, grant) == EmbedRoute.Denied, $"embed: {method} {path} is refused");
        Check(EmbedTokens.Route("POST", $"/v1/artifacts/{Artifact}/export", grant with { AllowExport = false }) == EmbedRoute.Denied, "embed: export is refused when the token does not allow it");

        // Locked filters and parameters are added on the server and cannot be removed or replaced.
        var merged = EmbedTokens.MergeFilters([new QueryFilter("region", "eq", Value("North"))], grant);
        Check(merged.Count == 2 && merged.Any(filter => filter.Field == "department" && filter.Value!.Value.GetString() == "Finance"), "embed: locked filters are added to the viewer's filters");
        Check(EmbedTokens.MergeFilters(null, grant).Single().Field == "department", "embed: locked filters apply with no viewer filters");
        Check(Status(() => EmbedTokens.MergeFilters([new QueryFilter("department", "eq", Value("Sales"))], grant)) == 400
            && Status(() => EmbedTokens.MergeFilters([new QueryFilter("department", "isNull")], grant)) == 400,
            "embed: a viewer filter on a locked field is refused");
        var parameterGrant = grant with { Parameters = [new ProcedureArgument("@Year", "2026")] };
        Check(Status(() => EmbedTokens.MergeParameters([new ProcedureArgument("@year", "2020")], parameterGrant)) == 400,
            "embed: a viewer value for a locked parameter is refused, whatever its case");
        var parameters = EmbedTokens.MergeParameters([new ProcedureArgument("@year", "2020"), new ProcedureArgument("@Month", "1")], parameterGrant, refuseLocked: false)!;
        Check(parameters.Count == 2 && parameters.Any(item => item.Name == "@Year" && item.Value == "2026") && parameters.Any(item => item.Name == "@Month"),
            "embed: inside an export the locked parameter value always wins");
        ClaimsPrincipal Principal(params (string Type, string Value)[] claims) => new(new ClaimsIdentity(claims.Select(item => new Claim(item.Type, item.Value)), "test"));
        Check(EmbedTokens.NeedsDrpIdentity(Principal(("sub", "client:0123456789abcdef0123456789abcdef"))) && EmbedTokens.NeedsDrpIdentity(Principal(("sub", "user-1"), ("token_use", "embed")))
            && !EmbedTokens.NeedsDrpIdentity(Principal(("sub", "user-1"), ("scope", "openid profile"), ("client_id", "portal"))),
            "embed: client and embed tokens are refused where DRP accounts are off; other providers' tokens with scope or client_id are not");

        // Scope, settings and the /embed page.
        Check(ApiClientCredentials.RequiredScope("POST", "/v1/embed/tokens") == "embed:issue" && ApiClientCredentials.Scopes.Contains("embed:issue"),
            "embed: minting needs the embed:issue client scope");
        Check(EmbedEndpoints.IsOrigin("https://portal.example.com") && EmbedEndpoints.IsOrigin("http://intranet.local:8080")
            && new[] { "https://a.example/path", "https://a.example?x=1", "https://*.example.com", "ftp://a.example", "https://user@a.example", "a.example", "" }.All(origin => !EmbedEndpoints.IsOrigin(origin)),
            "embed: frame origins are absolute http or https origins only");
        Check(Throws(() => EmbedEndpoints.Read(Config(("Embed:AllowedFrameAncestors:0", "https://a.example/x")))) && Throws(() => EmbedEndpoints.Read(Config(("Embed:AllowedFrameAncestors:0", "https://a.example"), ("Embed:AllowedFrameAncestors:1", "HTTPS://A.EXAMPLE"))))
            && !EmbedEndpoints.Read(Config()).Enabled,
            "embed: an invalid or repeated origin stops startup; no origins turns embedding off");
        // ADR-029: public link secrets, settings and the public flag in the token.
        var secret = PublicLinkSecrets.Create();
        Check(PublicLinkSecrets.IsWellFormed(secret) && secret.StartsWith("drpl_", StringComparison.Ordinal) && secret.Length == 48 && secret != PublicLinkSecrets.Create()
            && PublicLinkSecrets.Hash(secret).Length == 32 && !PublicLinkSecrets.Hash(secret).SequenceEqual(PublicLinkSecrets.Hash(PublicLinkSecrets.Create()))
            && PublicLinkSecrets.Hash("nope").SequenceEqual(PublicLinkSecrets.Hash("drps_" + new string('A', 43))),
            "public link: secrets are 256-bit drpl_ values; malformed input hashes to one value no secret has");
        var linkId = Guid.NewGuid();
        Check(PublicLinkSecrets.ParseId(PublicLinkSecrets.FormatId(linkId)) == linkId && PublicLinkSecrets.ParseId("client:" + linkId.ToString("N")) is null,
            "public link: administrator-facing IDs are pl_ + 32 hex digits");
        var off = PublicLinkEndpoints.Read(Config());
        var tenantOnly = PublicLinkEndpoints.Read(Config(("PublicLinks:Enabled", "true"), ("PublicLinks:Tenants:0", "tenant-a")));
        var everyone = PublicLinkEndpoints.Read(Config(("PublicLinks:Enabled", "true")));
        Check(!off.Allows("tenant-a") && tenantOnly.Allows("tenant-a") && !tenantOnly.Allows("tenant-b") && everyone.Allows("tenant-b")
            && Throws(() => PublicLinkEndpoints.Read(Config(("PublicLinks:Tenants:0", "bad tenant!")))),
            "public link: off by default; PublicLinks:Tenants limits it to listed tenants; invalid tenant IDs stop startup");
        var (publicToken, _) = await EmbedEndpoints.IssueAsync(new EmbedTokenRequest(Artifact, AllowExport: false, LifetimeMinutes: 15), context, new FakeArtifacts(published), catalog, issuer,
            CancellationToken.None, AllScopes, null, publicLink: true);
        var publicRead = EmbedTokens.Read(new ClaimsPrincipal((await new JsonWebTokenHandler().ValidateTokenAsync(publicToken.EmbedToken, options.TokenValidationParameters)).ClaimsIdentity), Issuer);
        Check(publicRead is { Public: true, AllowExport: false } && publicRead.ViewerFields!.SequenceEqual(["region"]) && read is { Public: false, ViewerFields: null },
            "public link: view tokens say they belong to a public link and carry the fields its visuals show; API client embed tokens do not");
        Check(Status(() => EmbedTokens.MergeFilters([new QueryFilter("department", "eq", Value("Sales"))], publicRead!)) == 400
            && Status(() => EmbedTokens.MergeFilters([new QueryFilter("region", "ne", Value("North"))], publicRead!)) == 400
            && EmbedTokens.MergeFilters([new QueryFilter("region", "in", Value(new[] { "North" }))], publicRead!).Count == 1
            && EmbedTokens.MergeFilters([new QueryFilter("region", "gte", Value("A")), new QueryFilter("region", "lt", Value("B"))], publicRead!).Count == 2,
            "public link: viewers filter only by fields the visuals show, the way a click does (eq, in, a period range)");
        Check(Status(() => EmbedTokens.MergeParameters([new ProcedureArgument("@Year", "2020")], publicRead!)) == 400 && EmbedTokens.MergeParameters(null, publicRead!) is null,
            "public link: viewers cannot set procedure parameters");
        Check(PublicLinkEndpoints.AddressKey(System.Net.IPAddress.Parse("2001:db8:1:2:aaaa:bbbb:cccc:dddd")) == PublicLinkEndpoints.AddressKey(System.Net.IPAddress.Parse("2001:db8:1:2::1"))
            && PublicLinkEndpoints.AddressKey(System.Net.IPAddress.Parse("::ffff:10.0.0.7")) == "10.0.0.7" && PublicLinkEndpoints.AddressKey(System.Net.IPAddress.Parse("10.0.0.7")) == "10.0.0.7",
            "public link: rate limits key IPv6 clients by /64 and IPv4 by address");
        await PageChecks();
        return checks;
    }

    private static IConfiguration Config(params (string Key, string Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.Select(item => new KeyValuePair<string, string?>(item.Key, item.Value))).Build();
    private static bool Throws(Action action) { try { action(); return false; } catch (InvalidOperationException) { return true; } }

    private static async Task PageChecks()
    {
        var root = Directory.CreateTempSubdirectory("drp-embed-").FullName;
        try
        {
            await File.WriteAllTextAsync(Path.Combine(root, "index.html"), "<!doctype html><title>Studio</title>");
            await File.WriteAllTextAsync(Path.Combine(root, "embed.html"), "<!doctype html><title>Embed</title>");
            foreach (var (origins, publicOn) in new[] { (new[] { "https://portal.example.com", "http://intranet.local:8080" }, true), (Array.Empty<string>(), false) })
            {
                var builder = WebApplication.CreateBuilder(new WebApplicationOptions { WebRootPath = root, EnvironmentName = "Production" });
                builder.WebHost.UseUrls("http://127.0.0.1:0");
                builder.Logging.ClearProviders();
                await using var app = builder.Build();
                StudioHosting.Use(app, new EmbedEndpoints.Settings(origins), new PublicLinkEndpoints.Settings(publicOn, []));
                await app.StartAsync();
                try
                {
                    var address = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
                    using var client = new HttpClient { BaseAddress = new Uri(address) };
                    using var page = await client.GetAsync($"/embed/{Artifact}");
                    if (origins.Length > 0)
                    {
                        Check(page.StatusCode == HttpStatusCode.OK && (await page.Content.ReadAsStringAsync()).Contains("<title>Embed</title>", StringComparison.Ordinal)
                            && page.Headers.GetValues("Content-Security-Policy").Single() is var policy && policy.EndsWith("frame-ancestors 'self' https://portal.example.com http://intranet.local:8080", StringComparison.Ordinal)
                            && policy.Contains("script-src 'self'", StringComparison.Ordinal) && policy.Contains("connect-src 'self'", StringComparison.Ordinal) && policy.Contains("base-uri 'none'", StringComparison.Ordinal)
                            && page.Headers.CacheControl?.NoStore == true && page.Headers.GetValues("Referrer-Policy").Single() == "no-referrer",
                            "embed page: /embed/{id} is frameable by the configured origins only, loads only its own scripts and API, never cached, no referrer");
                        using var nested = await client.GetAsync($"/embed/{Artifact}/x");
                        using var direct = await client.GetAsync("/embed.html");
                        using var studio = await client.GetAsync("/");
                        Check(nested.StatusCode == HttpStatusCode.NotFound && direct.StatusCode == HttpStatusCode.NotFound
                            && studio.Headers.GetValues("Content-Security-Policy").Single() == "frame-ancestors 'self'",
                            "embed page: other paths are 404 and Studio itself still refuses other sites' frames");
                    }
                    else Check(page.StatusCode == HttpStatusCode.NotFound, "embed page: with no allowed origins, /embed/{id} is 404");
                    var publicPath = "/p/" + PublicLinkSecrets.Create();
                    using var publicPage = await client.GetAsync(publicPath);
                    using var badPublic = await client.GetAsync("/p/drpl_short");
                    if (publicOn)
                        Check(publicPage.StatusCode == HttpStatusCode.OK && publicPage.Headers.GetValues("Content-Security-Policy").Single().EndsWith("frame-ancestors *", StringComparison.Ordinal)
                            && publicPage.Headers.GetValues("Content-Security-Policy").Single().Contains("script-src 'self'", StringComparison.Ordinal)
                            && publicPage.Headers.GetValues("X-Robots-Tag").Single().Contains("noindex", StringComparison.Ordinal)
                            && publicPage.Headers.CacheControl?.NoStore == true && badPublic.StatusCode == HttpStatusCode.NotFound,
                            "public page: /p/{secret} may be framed anywhere, is not indexed or cached, loads only its own scripts; malformed paths are 404");
                    else Check(publicPage.StatusCode == HttpStatusCode.NotFound, "public page: with public links off, /p/{secret} is 404");
                }
                finally { await app.StopAsync(); }
            }
        }
        finally { Directory.Delete(root, recursive: true); }
    }
}
