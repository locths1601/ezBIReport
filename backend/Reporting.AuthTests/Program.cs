using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.FileProviders;
using Microsoft.IdentityModel.Tokens;
using Reporting.Contracts;
using Reporting.Api;
using Reporting.Core;

const string issuer = "https://identity.example.test", audience = "drp-api";
using var rsa = RSA.Create(2048);
using var foreignRsa = RSA.Create(2048);
var signingKey = new RsaSecurityKey(rsa);
var tokens = new List<string>();
string Token(string subject = "user-a", string tenant = "tenant-a", string app = "studio", string? tokenIssuer = null, string? tokenAudience = null, bool expired = false, bool wrongKey = false, bool unsigned = false, bool omitSubject = false, bool omitTenant = false, bool omitApp = false, bool duplicateTenant = false, bool duplicateApp = false, bool future = false, bool noExpiration = false, string algorithm = SecurityAlgorithms.RsaSha256)
{
    var claims = new List<Claim>();
    if (!omitTenant) claims.Add(new("tenant_id", tenant));
    if (!omitApp) claims.Add(new("app_id", app));
    if (duplicateTenant) claims.Add(new("tenant_id", "tenant-b"));
    if (duplicateApp) claims.Add(new("app_id", "other"));
    if (!omitSubject) claims.Add(new("sub", subject));
    var jwt = new JwtSecurityToken(tokenIssuer ?? issuer, tokenAudience ?? audience, claims, DateTime.UtcNow.AddMinutes(future ? 1 : -10), noExpiration ? null : expired ? DateTime.UtcNow.AddMinutes(-1) : DateTime.UtcNow.AddMinutes(5), unsigned ? null : new SigningCredentials(wrongKey ? new RsaSecurityKey(foreignRsa) : signingKey, algorithm));
    var encoded = new JwtSecurityTokenHandler().WriteToken(jwt); tokens.Add(encoded); return encoded;
}
var checks = 0;
void Check(bool condition, string name) { if (!condition) throw new InvalidOperationException("FAIL: " + name); Console.WriteLine("PASS: " + name); Interlocked.Increment(ref checks); }
var config = new List<string> { "--environment=Development", "--Store:Mode=Demo", "--Authentication:Mode=Jwt", "--Authentication:Issuer=" + issuer, "--Authentication:Audience=" + audience, "--Authentication:PublicKeyPem=" + rsa.ExportSubjectPublicKeyInfoPem(), "--urls=http://127.0.0.1:0", "--Logging:LogLevel:Default=Information" };
void Enrollment(int i, string tenant, string app) { config.AddRange([$"--Tenancy:Enrollments:{i}:TenantId={tenant}", $"--Tenancy:Enrollments:{i}:AppId={app}", $"--Tenancy:Enrollments:{i}:Enabled=true"]); }
void Member(int i, string subject, string tenant, string app, string dataset, bool grants = true)
{
    var prefix = $"--Tenancy:Memberships:{i}:";
    config.AddRange([prefix + "Issuer=" + issuer, prefix + "Subject=" + subject, prefix + "TenantId=" + tenant, prefix + "AppId=" + app, prefix + "Enabled=true"]);
    if (!grants) return;
    config.AddRange([prefix + "Grants:0:Kind=dataset", prefix + "Grants:0:ResourceId=" + dataset, prefix + "Grants:0:Actions:0=read", prefix + "Grants:0:Actions:1=query", prefix + "Grants:1:Kind=artifact", prefix + "Grants:1:ResourceId=*"]);
    var actions = new[] { "read", "create", "edit", "publish", "execute", "export" }; for (var a = 0; a < actions.Length; a++) config.Add(prefix + $"Grants:1:Actions:{a}=" + actions[a]);
}
Enrollment(0, "tenant-a", "studio"); Enrollment(1, "tenant-b", "studio"); Enrollment(2, "tenant-a", "other");
Member(0, "user-a", "tenant-a", "studio", "sales.orders"); Member(1, "user-b", "tenant-b", "studio", "sales.private"); Member(2, "viewer", "tenant-a", "studio", "sales.orders", false); Member(3, "user-a", "tenant-a", "other", "sales.orders");
var trustedConfiguration = new ConfigurationBuilder().AddCommandLine(config.ToArray()).Build();
var productionResolver = new ConfigurationMembershipResolver(trustedConfiguration, new ProductionEnvironment());
var productionContext = productionResolver.Resolve(issuer, "user-a", "tenant-a", "studio");
Check(productionContext.Issuer == issuer && productionContext.TenantId == "tenant-a" && productionContext.AppId == "studio" && productionContext.Allows("dataset", "sales.orders", "query"), "production membership resolver uses explicit server enrollment/grants");
var demoRejected = false; try { productionResolver.Resolve("urn:drp:demo", "demo-user", "tenant-a", "studio"); } catch (PlatformException e) when (e.Status == 403) { demoRejected = true; }
Check(demoRejected, "production resolver has no demo membership fallback");
foreach (var invalidIssuer in new[] { "http://identity.example.test", "not-a-url" })
{
    var invalid = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { { "Authentication:Issuer", invalidIssuer }, { "Authentication:Audience", audience } }).Build();
    var rejected = false; try { JwtConfiguration.Configure(new(), invalid); } catch (InvalidOperationException) { rejected = true; }
    Check(rejected, "JWT setup rejects invalid or non-HTTPS issuer");
}
var originalOut = Console.Out;
using var captured = new StringWriter();
// Capture framework output as well as test output to check no JWT is logged.
Console.SetOut(captured);
try
{
    await using var app = ApiBootstrap.Build(config.ToArray());
    await app.StartAsync();
    try
    {
        using var client = new HttpClient { BaseAddress = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()), Timeout = TimeSpan.FromSeconds(15) };
        async Task<JsonElement> Send(string method, string path, int expected, string? token, string? body = null, string? header = null)
        {
            using var request = new HttpRequestMessage(new HttpMethod(method), path);
            if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
            if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
            if (header is not null) request.Headers.Add(header, "tenant-b");
            using var response = await client.SendAsync(request); var text = await response.Content.ReadAsStringAsync();
            Check((int)response.StatusCode == expected, $"{method} {path.Split('?')[0]} expected {expected}, actual {(int)response.StatusCode}");
            using var json = JsonDocument.Parse(text);
            if (expected >= 400) Check(json.RootElement.TryGetProperty("code", out _) && json.RootElement.TryGetProperty("message", out _) && json.RootElement.GetProperty("correlationId").GetString()!.Length > 0 && !text.Contains("sales.private", StringComparison.Ordinal) && !text.Contains("BEGIN", StringComparison.Ordinal), "generic structured error hides private resource/key");
            return json.RootElement.Clone();
        }
        var a = Token(); var b = Token("user-b", "tenant-b");
        var validQuery = """{"schemaVersion":1,"datasetId":"sales.orders","dimensions":[],"measures":[{"field":"revenue","aggregation":"sum","alias":"total"}],"filters":[],"sort":[],"limit":100}""";
        var malformedTokens = new string?[] { null, "malformed", "drp-demo", Token(expired: true), Token(tokenIssuer: "https://evil.example.test"), Token(tokenAudience: "other-api"), Token(wrongKey: true), Token(unsigned: true), Token(omitSubject: true), Token(omitTenant: true), Token(omitApp: true), Token(duplicateTenant: true), Token(duplicateApp: true), Token(future: true), Token(noExpiration: true), Token(algorithm: SecurityAlgorithms.RsaSha512), a[..^4] + "AAAA" };
        foreach (var invalid in malformedTokens) await Send("GET", "/v1/datasets", 401, invalid);
        foreach (var path in new[] { "/v1/datasets", "/v1/datasets/sales.orders", "/v1/artifacts", "/v1/artifacts/x", "/v1/artifacts/x/published" }) await Send("GET", path, 401, null);
        await Send("POST", "/v1/query", 401, null, validQuery);
        await Send("POST", "/v1/artifacts", 401, null, "{}");
        await Send("PUT", "/v1/artifacts/x", 401, null, "{}");
        await Send("POST", "/v1/artifacts/x/publish", 401, null, "{}");
        await Send("POST", "/v1/artifacts/x/query", 401, null, "{}");
        await Send("GET", "/v1/datasets", 403, Token("unknown"));
        await Send("GET", "/v1/datasets", 403, Token(tenant: "tenant-b"));
        await Send("GET", "/v1/datasets", 403, Token(app: "unregistered"));
        var list = await Send("GET", "/v1/datasets", 200, a); Check(list.GetArrayLength() == 1 && list[0].GetProperty("id").GetString() == "sales.orders", "signed tenant A catalog");
        var bList = await Send("GET", "/v1/datasets", 200, b); Check(bList.GetArrayLength() == 1 && bList[0].GetProperty("id").GetString() == "sales.private", "signed tenant B catalog");
        await Task.WhenAll(Enumerable.Range(0, 20).Select(async i =>
        {
            var isA = i % 2 == 0; var scoped = await Send("GET", "/v1/datasets", 200, isA ? a : b);
            Check(scoped.GetArrayLength() == 1 && scoped[0].GetProperty("id").GetString() == (isA ? "sales.orders" : "sales.private"), "parallel A/B request context remains isolated");
            var scopedQuery = isA ? validQuery : validQuery.Replace("sales.orders", "sales.private", StringComparison.Ordinal);
            var scopedData = await Send("POST", "/v1/query", 200, isA ? a : b, scopedQuery);
            Check(scopedData.GetProperty("rows")[0].GetProperty("total").GetDecimal() == (isA ? 500m : 2000m), "parallel A/B queries return distinct tenant fixture totals");
        }));
        var data = await Send("POST", "/v1/query", 200, a, validQuery); Check(data.GetProperty("rows")[0].GetProperty("total").GetDecimal() == 500m, "signed query total500");
        var noGrants = Token("viewer"); var empty = await Send("GET", "/v1/datasets", 200, noGrants); Check(empty.GetArrayLength() == 0, "no grants no catalog metadata");
        await Send("GET", "/v1/datasets/sales.orders", 404, noGrants); await Send("POST", "/v1/query", 404, noGrants, validQuery);
        var definition = new ArtifactDefinition(1, "report", "Signed report", new("A4", "portrait"), [new("table-1", "table", JsonSerializer.Deserialize<QueryRequest>(validQuery, ContractJson.CreateOptions())!)]);
        string Json(object o) => JsonSerializer.Serialize(o, ContractJson.CreateOptions());
        await Send("POST", "/v1/artifacts", 404, noGrants, Json(new CreateArtifactRequest(definition)));
        var created = await Send("POST", "/v1/artifacts", 201, a, Json(new CreateArtifactRequest(definition))); var id = created.GetProperty("id").GetString()!;
        await Send("POST", $"/v1/artifacts/{id}/publish", 200, a, Json(new PublishArtifactRequest(1)));
        await Send("POST", $"/v1/artifacts/{id}/query", 200, a, Json(new ExecuteArtifactRequest("table-1", 1)));
        await Send("GET", $"/v1/artifacts/{id}", 404, Token(app: "other"));
        await Send("GET", $"/v1/artifacts/{id}", 404, noGrants);
        await Send("GET", $"/v1/artifacts/{id}", 404, b);
        foreach (var path in new[] { "/v1/datasets/sales.private", "/v1/artifacts/tenant-b-report", "/v1/artifacts/tenant-b-report/published" }) await Send("GET", path, 404, a);
        await Send("POST", "/v1/query", 404, a, validQuery.Replace("sales.orders", "sales.private", StringComparison.Ordinal));
        await Send("PUT", "/v1/artifacts/tenant-b-report", 404, a, Json(new SaveArtifactRequest(1, definition)));
        await Send("POST", "/v1/artifacts/tenant-b-report/publish", 404, a, Json(new PublishArtifactRequest(1)));
        await Send("POST", "/v1/artifacts/tenant-b-report/query", 404, a, Json(new ExecuteArtifactRequest("table-1", 1)));
        foreach (var header in new[] { "X-Tenant-Id", "X-App-Id" }) await Send("GET", "/v1/datasets", 400, a, header: header);
        await Send("GET", "/v1/datasets?tenantId=tenant-b", 400, a);
        await Send("GET", "/v1/datasets?access_token=" + Uri.EscapeDataString(a), 400, a);
        await Send("GET", "/v1/datasets?connectionString=secret-log-probe", 400, a);
        await Send("POST", "/v1/query", 400, a, validQuery[..^1] + ",\"tenantId\":\"tenant-b\"}");
        // Revoking query permission is effective for the next request using the same token.
        app.Configuration["Tenancy:Memberships:0:Grants:0:Actions:1"] = "revoked";
        await Send("POST", "/v1/query", 404, a, validQuery);
        await Send("POST", $"/v1/artifacts/{id}/query", 404, a, Json(new ExecuteArtifactRequest("table-1", 1)));
        app.Configuration["Tenancy:Memberships:0:Grants:0:Actions:0"] = "revoked";
        var revoked = await Send("GET", "/v1/datasets", 200, a); Check(revoked.GetArrayLength() == 0, "revoked dataset removed from catalog");
        await Send("GET", $"/v1/artifacts/{id}", 404, a);
        var artifacts = await Send("GET", "/v1/artifacts", 200, a); Check(artifacts.GetArrayLength() == 0, "dataset revoke hides dependent artifact metadata");
        app.Configuration["Tenancy:Memberships:0:Enabled"] = "false";
        await Send("GET", "/v1/datasets", 403, a);
        app.Configuration["Tenancy:Enrollments:1:Enabled"] = "false";
        await Send("GET", "/v1/datasets", 403, b);
    }
    finally { await app.StopAsync(); }
}
finally { Console.SetOut(originalOut); }
var output = captured.ToString();
Check(tokens.All(t => !output.Contains(t, StringComparison.Ordinal)), "logs contain no complete access tokens");
Check(!output.Contains("PRIVATE KEY", StringComparison.Ordinal), "logs contain no private key material");
Check(!output.Contains("secret-log-probe", StringComparison.Ordinal), "logs redact rejected query-string secrets");
foreach (var line in output.Split('\n').Where(line => line.StartsWith("PASS:", StringComparison.Ordinal))) Console.WriteLine(line.TrimEnd());
Console.WriteLine($"Signed JWT auth suite passed: {checks} checks.");

sealed class ProductionEnvironment : IHostEnvironment
{
    public string EnvironmentName { get; set; } = "Production";
    public string ApplicationName { get; set; } = "Reporting.AuthTests";
    public string ContentRootPath { get; set; } = Directory.GetCurrentDirectory();
    public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
}
