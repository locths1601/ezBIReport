using System.IdentityModel.Tokens.Jwt;
using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using Reporting.Core;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private async Task CheckHttpAsync()
    {
        const string audience = "drp-api";
        using var rsa = RSA.Create(2048);
        var tokens = new List<string>();
        string Token(string subject = "user-a", string tenant = "tenant-a", string application = "studio")
        {
            var jwt = new JwtSecurityToken(Issuer, audience, [new Claim("sub", subject), new Claim("tenant_id", tenant), new Claim("app_id", application)], DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddMinutes(5), new SigningCredentials(new RsaSecurityKey(rsa), SecurityAlgorithms.RsaSha256));
            var token = new JwtSecurityTokenHandler().WriteToken(jwt); tokens.Add(token); return token;
        }
        string[] Config(string environment = "Development", string store = "SqlServer", string auth = "Jwt", bool insecure = true) =>
        [
            "--environment=" + environment, "--Store:Mode=" + store, "--Authentication:Mode=" + auth,
            "--Authentication:Issuer=" + Issuer, "--Authentication:Audience=" + audience,
            "--Authentication:PublicKeyPem=" + rsa.ExportSubjectPublicKeyInfoPem(),
            "--Metadata:ConnectionString=" + databases.ConnectionString(databases.MetadataName),
            "--Metadata:AllowInsecureDevelopment=" + insecure, "--urls=http://127.0.0.1:0",
            // Deliberately configured fallback enrollment must have no effect in SQL mode.
            "--Tenancy:Enrollments:0:TenantId=tenant-b", "--Tenancy:Enrollments:0:AppId=studio", "--Tenancy:Enrollments:0:Enabled=true",
            "--Tenancy:Memberships:0:Issuer=" + Issuer, "--Tenancy:Memberships:0:Subject=user-a", "--Tenancy:Memberships:0:TenantId=tenant-b", "--Tenancy:Memberships:0:AppId=studio", "--Tenancy:Memberships:0:Enabled=true",
            "--Logging:LogLevel:Default=Information"
        ];

        foreach (var config in new[] { Config("Production", "Demo", "Demo"), Config("Development", "SqlServer", "Demo"), Config("Production", insecure: true), Config(auth: "None") })
        {
            var denied = false;
            try { await using var _ = ApiBootstrap.Build(config); }
            catch (InvalidOperationException) { denied = true; }
            Check(denied, "unsafe SQL/demo/non-Development authentication or transport composition refuses startup");
        }

        var originalOut = Console.Out;
        var originalError = Console.Error;
        using var captured = new StringWriter();
        Console.SetOut(captured); Console.SetError(captured);
        try
        {
            await using var app = ApiBootstrap.Build(Config());
            await app.StartAsync(cancellationToken);
            try
            {
                using var client = new HttpClient { BaseAddress = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()), Timeout = TimeSpan.FromSeconds(15) };
                async Task<JsonElement> Send(string method, string path, int expected, string? token, string? body = null, string? overrideHeader = null)
                {
                    using var request = new HttpRequestMessage(new HttpMethod(method), path);
                    if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                    if (overrideHeader is not null) request.Headers.Add(overrideHeader, "tenant-b");
                    using var response = await client.SendAsync(request, cancellationToken);
                    var text = await response.Content.ReadAsStringAsync(cancellationToken);
                    using var json = JsonDocument.Parse(text);
                    var errorCode = json.RootElement.ValueKind == JsonValueKind.Object
                        && json.RootElement.TryGetProperty("code", out var code) ? code.GetString() : null;
                    Check((int)response.StatusCode == expected,
                        $"SQL HTTP {method} {path.Split('?')[0]} expected {expected}, got {(int)response.StatusCode} ({errorCode ?? "no error code"})");
                    if (expected >= 400)
                        Check(json.RootElement.TryGetProperty("code", out _) && json.RootElement.TryGetProperty("message", out _) && json.RootElement.GetProperty("correlationId").GetString()!.Length > 0 && !text.Contains(databases.MetadataName, StringComparison.Ordinal) && !text.Contains(SourceAEnvironment, StringComparison.Ordinal) && !text.Contains("source-a", StringComparison.Ordinal), "SQL HTTP errors include correlation without internal source/membership details");
                    return json.RootElement.Clone();
                }
                var tokenA = Token(); var tokenB = Token("user-b", "tenant-b");
                var a = await Send("GET", "/v1/datasets", 200, tokenA);
                var b = await Send("GET", "/v1/datasets", 200, tokenB);
                Check(a.GetArrayLength() == 2 && a.EnumerateArray().Any(item => item.GetProperty("name").GetString() == "A orders")
                    && a.EnumerateArray().Any(item => item.GetProperty("id").GetString() == "author.orders")
                    && b.GetArrayLength() == 3 && b.EnumerateArray().Any(item => item.GetProperty("name").GetString() == "B orders")
                    && b.EnumerateArray().Any(item => item.GetProperty("id").GetString() == "author.orders"), "signed JWT HTTP catalog uses SQL tenant membership and tenant-specific definitions");
                Check(!a.GetRawText().Contains("source", StringComparison.OrdinalIgnoreCase) && !a.GetRawText().Contains("column", StringComparison.OrdinalIgnoreCase) && !a.GetRawText().Contains(databases.TenantAName, StringComparison.Ordinal), "SQL HTTP customer catalog preserves public DTO privacy");
                await Send("GET", "/v1/datasets", 401, null);
                await Send("GET", "/v1/datasets", 401, "malformed");
                await Send("GET", "/v1/datasets", 401, "drp-demo");
                await Send("GET", "/v1/datasets", 403, Token(tenant: "tenant-b"));
                await Send("GET", "/v1/datasets", 403, Token(application: "unregistered"));
                await Send("GET", "/v1/datasets/sales.private", 404, tokenA);
                await Send("GET", "/v1/datasets/sales.orders", 200, tokenA);
                foreach (var header in new[] { "X-Tenant-Id", "X-App-Id" }) await Send("GET", "/v1/datasets", 400, tokenA, overrideHeader: header);
                await Send("GET", "/v1/datasets?tenantId=tenant-b", 400, tokenA);
                await Send("GET", "/v1/datasets?connectionString=sql-secret-log-probe", 400, tokenA);
                var query = """{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum","alias":"total"}],"filters":[],"sort":[],"limit":100}""";
                var aQuery = await Send("POST", "/v1/query", 200, tokenA, query);
                Check(aQuery.GetProperty("rows").GetArrayLength() == 2
                    && aQuery.GetProperty("rows").EnumerateArray().Sum(row => row.GetProperty("total").GetDecimal()) == 500m,
                    "SQL-mode HTTP query returns typed, tenant-authorized source results");
                var bQuery = await Send("POST", "/v1/query", 200, tokenB, query);
                Check(bQuery.GetProperty("rows").GetArrayLength() == 1
                    && bQuery.GetProperty("rows")[0].GetProperty("total").GetDecimal() == 2000m,
                    "same SQL query over HTTP cannot cross tenant source bindings");
                await Send("POST", "/v1/query", 409, tokenA,
                    query.Replace("\"author.orders\"", "\"sales.orders\"", StringComparison.Ordinal));
                await Send("POST", "/v1/query", 404, tokenA, query.Replace("author.orders", "sales.private", StringComparison.Ordinal));
                await Send("POST", "/v1/query", 400, tokenA, query[..^1] + ",\"tenantId\":\"tenant-b\"}");
                var artifactBody = """
                    {"definition":{"schemaVersion":1,"kind":"report","name":"HTTP SQL report","page":{"size":"A4","orientation":"portrait"},"components":[{"id":"orders","type":"table","query":{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum"}],"filters":[],"sort":[],"limit":100}}]}}
                    """;
                await Send("POST", "/v1/artifacts", 403, tokenA, artifactBody);
                await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=1 WHERE MembershipId=@id", ("@id", MemberA));
                var draft = await Send("POST", "/v1/artifacts", 201, tokenA, artifactBody);
                var artifactId = draft.GetProperty("id").GetString()!;
                Check(draft.GetProperty("revision").GetInt32() == 1 && draft.GetProperty("status").GetString() == "draft",
                    "SQL artifact HTTP route creates a persisted draft");
                await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=0 WHERE MembershipId=@id", ("@id", MemberA));
                var artifactList = await Send("GET", "/v1/artifacts", 200, tokenA);
                var foreignArtifactList = await Send("GET", "/v1/artifacts", 200, tokenB);
                Check(artifactList.EnumerateArray().Any(item => item.GetProperty("id").GetString() == artifactId)
                    && foreignArtifactList.GetArrayLength() == 0,
                    "SQL artifact HTTP list is scoped to the current membership and tenant");
                var published = await Send("POST", $"/v1/artifacts/{artifactId}/publish", 200, tokenA, """{"expectedRevision":1}""");
                Check(published.GetProperty("publishedVersion").GetInt32() == 1,
                    "SQL artifact HTTP publication returns the persisted version");
                Check((await Send("GET", $"/v1/artifacts/{artifactId}/published", 200, tokenA)).GetProperty("definition").GetProperty("name").GetString() == "HTTP SQL report",
                    "SQL artifact HTTP published read returns the immutable stored definition");
                var executed = await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, tokenA,
                    """{"componentId":"orders","expectedPublishedVersion":1}""");
                Check(executed.GetProperty("rows").EnumerateArray().Sum(row => row.GetProperty("sum_revenue").GetDecimal()) == 500m,
                    "SQL artifact HTTP execution returns data from its pinned dataset");
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 409, tokenA,
                    """{"componentId":"orders","expectedPublishedVersion":2}""");
                await Send("GET", $"/v1/artifacts/{artifactId}", 404, tokenB);

                var parallel = await Task.WhenAll(Enumerable.Range(0, 12).Select(async index =>
                {
                    var isA = index % 2 == 0;
                    using var request = new HttpRequestMessage(HttpMethod.Get, "/v1/datasets/sales.orders");
                    request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", isA ? tokenA : tokenB);
                    using var response = await client.SendAsync(request, cancellationToken);
                    using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
                    return response.IsSuccessStatusCode && json.RootElement.GetProperty("name").GetString() == (isA ? "A orders" : "B orders");
                }));
                Check(parallel.All(value => value), "parallel signed SQL HTTP requests never share a tenant context");

                await SqlAsync("UPDATE drp.DatasetGrants SET IsEnabled=0 WHERE TenantId=N'tenant-a'");
                try
                {
                    Check((await Send("GET", "/v1/datasets", 200, tokenA)).GetArrayLength() == 0, "same JWT sees SQL grant revocation on the next HTTP request");
                    await Send("GET", "/v1/datasets/sales.orders", 404, tokenA);
                    await Send("POST", "/v1/query", 404, tokenA, query);
                    await Send("POST", $"/v1/artifacts/{artifactId}/query", 404, tokenA,
                        """{"componentId":"orders","expectedPublishedVersion":1}""");
                }
                finally { await SqlAsync("UPDATE drp.DatasetGrants SET IsEnabled=1 WHERE TenantId=N'tenant-a'"); }
                await SqlAsync("UPDATE drp.Memberships SET IsEnabled=0 WHERE TenantId=N'tenant-a' AND Subject=N'user-a'");
                try { await Send("GET", "/v1/datasets", 403, tokenA); }
                finally { await SqlAsync("UPDATE drp.Memberships SET IsEnabled=1 WHERE TenantId=N'tenant-a' AND Subject=N'user-a'"); }
            }
            finally { await app.StopAsync(CancellationToken.None); }
        }
        finally { Console.SetOut(originalOut); Console.SetError(originalError); }
        var output = captured.ToString();
        Check(tokens.All(token => !output.Contains(token, StringComparison.Ordinal)) && !output.Contains("PRIVATE KEY", StringComparison.Ordinal), "SQL HTTP logs contain no signed tokens or private key material");
        Check(!output.Contains(databases.ConnectionString(databases.MetadataName), StringComparison.Ordinal) && !output.Contains("sql-secret-log-probe", StringComparison.Ordinal), "SQL HTTP logs do not expose connection strings or rejected query secrets");
        foreach (var line in output.Split('\n').Where(line => line.StartsWith("PASS:", StringComparison.Ordinal))) Console.WriteLine(line.TrimEnd());
    }
}
