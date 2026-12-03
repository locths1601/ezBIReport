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

namespace Reporting.SqlTests;

/// <summary>
/// ADR-028 (TASK-027): embed tokens over HTTP against real SQL metadata and tenant databases. An API client of tenant A
/// mints an embed token for one published report with a locked region; the token reaches only that report, always with
/// the lock, never tenant B, and stops when the client's membership is disabled or the report is republished.
/// </summary>
internal sealed partial class SqlSuite
{
    private const string DrpIssuer = "https://drp.example.test/";

    private async Task CheckEmbedHttpAsync()
    {
        const string audience = "drp-api";
        using var external = RSA.Create(2048);
        using var drp = RSA.Create(2048);
        var keyPath = Path.Combine(Path.GetTempPath(), $"drp-embed-{databases.RunId}.pem");
        await File.WriteAllTextAsync(keyPath, drp.ExportPkcs8PrivateKeyPem(), cancellationToken);
        var clientA = "client:" + Guid.NewGuid().ToString("N");
        var clientB = "client:" + Guid.NewGuid().ToString("N");
        var memberClientA = Guid.NewGuid();
        var memberClientB = Guid.NewGuid();
        var tokens = new List<string>();
        string Sign(RSA key, string issuer, IEnumerable<Claim> claims)
        {
            var jwt = new JwtSecurityToken(issuer, audience, claims, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddMinutes(10), new SigningCredentials(new RsaSecurityKey(key), SecurityAlgorithms.RsaSha256));
            var token = new JwtSecurityTokenHandler().WriteToken(jwt); tokens.Add(token); return token;
        }
        string User(string subject = "user-a", string tenant = "tenant-a") => Sign(external, Issuer, [new("sub", subject), new("tenant_id", tenant), new("app_id", "studio")]);
        string Client(string subject, string tenant, string scope) => Sign(drp, DrpIssuer,
            [new("sub", subject), new("tenant_id", tenant), new("app_id", "studio"), new("scope", scope), new("client_id", "drpc_" + subject["client:".Length..])]);

        await SqlAsync("""
            INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled) VALUES
              (N'tenant-a',N'studio',@a,@issuer,@clientA,1),
              (N'tenant-b',N'studio',@b,@issuer,@clientB,1);
            INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES
              (N'tenant-a',N'studio',@a,N'author.orders',1,1,1),
              (N'tenant-b',N'studio',@b,N'author.orders',1,1,1);
            INSERT drp.ApiClients(TenantId,AppId,ClientId,MembershipId,DisplayName,SecretHash,Scopes,IsEnabled,ExpiresAt,CreatedBy,SecretRotatedAt) VALUES
              (N'tenant-a',N'studio',@idA,@a,N'Portal A',0x00,@scopes,1,NULL,@a,SYSUTCDATETIME()),
              (N'tenant-b',N'studio',@idB,@b,N'Portal B',0x00,@scopes,1,NULL,@b,SYSUTCDATETIME());
            """, ("@a", memberClientA), ("@b", memberClientB), ("@issuer", DrpIssuer), ("@clientA", clientA), ("@clientB", clientB),
            ("@idA", Guid.ParseExact(clientA["client:".Length..], "N")), ("@idB", Guid.ParseExact(clientB["client:".Length..], "N")),
            ("@scopes", "datasets:read artifacts:read artifacts:execute export embed:issue"));

        string[] config =
        [
            "--environment=Development",
            "--Authentication:Issuer=" + Issuer, "--Authentication:Audience=" + audience,
            "--Authentication:PublicKeyPem=" + external.ExportSubjectPublicKeyInfoPem(),
            "--Identity:Enabled=true", "--Identity:Issuer=" + DrpIssuer, "--Identity:SigningKeyPath=" + keyPath,
            "--Embed:AllowedFrameAncestors:0=https://portal.example.test",
            "--Metadata:ConnectionString=" + databases.ConnectionString(databases.MetadataName),
            "--Metadata:AllowInsecureDevelopment=true", "--urls=http://127.0.0.1:0", "--Logging:LogLevel:Default=Warning"
        ];
        try
        {
            await using var app = ApiBootstrap.Build(config);
            await app.StartAsync(cancellationToken);
            try
            {
                using var http = new HttpClient { BaseAddress = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()), Timeout = TimeSpan.FromSeconds(15) };
                async Task<JsonElement> Send(string method, string path, int expected, string? token, string? body = null)
                {
                    using var request = new HttpRequestMessage(new HttpMethod(method), path);
                    if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                    using var response = await http.SendAsync(request, cancellationToken);
                    var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
                    var code = "";
                    JsonElement json = default;
                    if (response.Content.Headers.ContentType?.MediaType == "application/json")
                    {
                        using var document = JsonDocument.Parse(bytes);
                        json = document.RootElement.Clone();
                        if (json.ValueKind == JsonValueKind.Object && json.TryGetProperty("code", out var c)) code = c.GetString() ?? "";
                    }
                    Check((int)response.StatusCode == expected, $"embed HTTP {method} {path} expected {expected}, got {(int)response.StatusCode} ({code})");
                    return json;
                }
                string Body(object value) => JsonSerializer.Serialize(value);

                // A published report of tenant A, created by user A.
                await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=1 WHERE MembershipId=@id", ("@id", MemberA));
                var created = await Send("POST", "/v1/artifacts", 201, User(), """
                    {"definition":{"schemaVersion":1,"kind":"report","name":"Embedded orders","page":{"size":"A4","orientation":"portrait"},"components":[{"id":"orders","type":"table","query":{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum"}],"filters":[],"sort":[],"limit":100}}]}}
                    """);
                await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=0 WHERE MembershipId=@id", ("@id", MemberA));
                var artifactId = created.GetProperty("id").GetString()!;
                await Send("POST", $"/v1/artifacts/{artifactId}/publish", 200, User(), """{"expectedRevision":1}""");
                var all = await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, User(), """{"componentId":"orders","expectedPublishedVersion":1}""");
                var rows = all.GetProperty("rows").EnumerateArray().ToArray();
                Check(rows.Length >= 2, "embed: the source report has more than one region to lock");
                var region = rows[0].GetProperty("region").GetString()!;
                await SqlAsync("""
                    INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,CanExport,IsEnabled)
                    VALUES(N'tenant-a',N'studio',@artifact,@member,1,0,0,1,1,1)
                    """, ("@artifact", Guid.ParseExact(artifactId[2..], "N")), ("@member", memberClientA));

                // Minting.
                var issuerToken = Client(clientA, "tenant-a", "embed:issue artifacts:read artifacts:execute datasets:read export");
                var lockedBody = Body(new { artifactId, lockedFilters = new[] { new { field = "region", op = "eq", value = region } }, viewerLabel = "SQL suite" });
                await Send("POST", "/v1/embed/tokens", 403, Client(clientA, "tenant-a", "artifacts:read artifacts:execute"), lockedBody);
                await Send("POST", "/v1/embed/tokens", 403, User(), lockedBody);
                await Send("POST", "/v1/embed/tokens", 404, Client(clientB, "tenant-b", "embed:issue artifacts:read artifacts:execute datasets:read export"), lockedBody);
                await Send("POST", "/v1/embed/tokens", 403, Client(clientA, "tenant-a", "embed:issue"), lockedBody);
                await Send("POST", "/v1/embed/tokens", 400, issuerToken, Body(new { artifactId, lockedFilters = new[] { new { field = "revenue", op = "eq", value = 1 } } }));
                await Send("POST", "/v1/embed/tokens", 400, issuerToken, Body(new { artifactId, lifetimeMinutes = 721 }));
                var issued = await Send("POST", "/v1/embed/tokens", 200, issuerToken, lockedBody);
                var embed = issued.GetProperty("embedToken").GetString()!;
                tokens.Add(embed);
                Check(issued.GetProperty("embedUrl").GetString() == "/embed/" + artifactId && issued.GetProperty("allowExport").GetBoolean()
                    && DateTimeOffset.Parse(issued.GetProperty("expiresAt").GetString()!, System.Globalization.CultureInfo.InvariantCulture) > DateTimeOffset.UtcNow.AddMinutes(110),
                    "embed: a client with embed:issue gets a 2-hour token with export for its published report");
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'embed_token' AND Outcome=N'success' AND TenantId=N'tenant-a'") >= 1
                    && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'embed_token' AND Detail LIKE N'%eyJ%'") == 0,
                    "embed: issuing is audited without the token");

                // Viewing: only the locked rows, only this report.
                await Send("GET", $"/v1/artifacts/{artifactId}/published", 200, embed);
                var locked = await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, embed, """{"componentId":"orders","expectedPublishedVersion":1}""");
                Check(locked.GetProperty("rows").EnumerateArray().All(row => row.GetProperty("region").GetString() == region) && locked.GetProperty("rows").GetArrayLength() == 1,
                    "embed: every query carries the locked filter, added by the server");
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 400, embed,
                    Body(new { componentId = "orders", expectedPublishedVersion = 1, filters = new[] { new { field = "region", op = "eq", value = rows[1].GetProperty("region").GetString() } } }));
                await Send("POST", $"/v1/artifacts/{artifactId}/export", 200, embed, """{"format":"xlsx","expectedPublishedVersion":1}""");
                await Send("GET", "/v1/datasets/author.orders", 200, embed);
                foreach (var (method, path) in new[] { ("GET", "/v1/datasets"), ("GET", "/v1/artifacts"), ("GET", $"/v1/artifacts/{artifactId}"), ("GET", "/v1/admin/users"), ("GET", "/v1/embed/settings") })
                    await Send(method, path, 403, embed);
                await Send("POST", "/v1/query", 403, embed, """{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum"}],"filters":[],"sort":[],"limit":100}""");
                await Send("POST", "/v1/embed/tokens", 403, embed, lockedBody);

                // Without export.
                var viewOnly = (await Send("POST", "/v1/embed/tokens", 200, issuerToken, Body(new { artifactId, allowExport = false }))).GetProperty("embedToken").GetString()!;
                await Send("POST", $"/v1/artifacts/{artifactId}/export", 403, viewOnly, """{"format":"xlsx","expectedPublishedVersion":1}""");

                // A forged embed token signed by another key, or naming the external issuer, is refused.
                var forged = Sign(external, Issuer, [new("sub", clientA), new("tenant_id", "tenant-a"), new("app_id", "studio"), new("token_use", "embed"), new("art", artifactId), new("pv", "1"),
                    new("ds", "[\"author.orders\"]"), new("flt", "[]"), new("prm", "[]"), new("exp_ok", "true")]);
                // A client subject the external issuer has no membership for is refused at the membership check.
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 403, forged, """{"componentId":"orders","expectedPublishedVersion":1}""");
                // A real member of the external issuer adding embed claims is refused by the embed check: only DRP issues them.
                var dressedUp = Sign(external, Issuer, [new("sub", "user-a"), new("tenant_id", "tenant-a"), new("app_id", "studio"), new("token_use", "embed"), new("art", artifactId), new("pv", "1"),
                    new("ds", "[\"author.orders\"]"), new("flt", "[]"), new("prm", "[]"), new("exp_ok", "true")]);
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 401, dressedUp, """{"componentId":"orders","expectedPublishedVersion":1}""");

                // Changes to the issuing client apply to its links on the next request (ADR-028 review): removing export stops
                // export, an expired client stops everything.
                await SqlAsync("UPDATE drp.ApiClients SET Scopes=N'datasets:read artifacts:read artifacts:execute embed:issue' WHERE MembershipId=@id", ("@id", memberClientA));
                await Send("POST", $"/v1/artifacts/{artifactId}/export", 403, embed, """{"format":"xlsx","expectedPublishedVersion":1}""");
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, embed, """{"componentId":"orders","expectedPublishedVersion":1}""");
                await SqlAsync("UPDATE drp.ApiClients SET Scopes=N'datasets:read artifacts:read artifacts:execute export embed:issue', ExpiresAt=DATEADD(minute,-1,SYSUTCDATETIME()) WHERE MembershipId=@id", ("@id", memberClientA));
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 401, embed, """{"componentId":"orders","expectedPublishedVersion":1}""");
                await SqlAsync("UPDATE drp.ApiClients SET ExpiresAt=NULL WHERE MembershipId=@id", ("@id", memberClientA));
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'embed_token' AND Outcome=N'success' AND Detail LIKE N'%jti=%'") >= 1, "embed: the audit names each link by its token ID");

                // Republishing needs a new link; disabling the client stops every token it issued.
                await Send("POST", $"/v1/artifacts/{artifactId}/publish", 200, User(), """{"expectedRevision":2}""");
                await Send("GET", $"/v1/artifacts/{artifactId}/published", 409, embed);
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 409, embed, """{"componentId":"orders","expectedPublishedVersion":2}""");
                var fresh = (await Send("POST", "/v1/embed/tokens", 200, issuerToken, lockedBody)).GetProperty("embedToken").GetString()!;

                // ADR-028 review P1: a node with DRP accounts off that still trusts DRP's key refuses client and embed tokens
                // instead of treating them as a person's token (no locks, no scopes).
                string[] validatingOnly =
                [
                    "--environment=Development", "--Authentication:Issuer=" + DrpIssuer, "--Authentication:Audience=" + audience,
                    "--Authentication:PublicKeyPem=" + drp.ExportSubjectPublicKeyInfoPem(),
                    "--Metadata:ConnectionString=" + databases.ConnectionString(databases.MetadataName),
                    "--Metadata:AllowInsecureDevelopment=true", "--urls=http://127.0.0.1:0", "--Logging:LogLevel:Default=Warning"
                ];
                await using (var node = ApiBootstrap.Build(validatingOnly))
                {
                    await node.StartAsync(cancellationToken);
                    try
                    {
                        using var other = new HttpClient { BaseAddress = new Uri(node.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()), Timeout = TimeSpan.FromSeconds(15) };
                        foreach (var (name, token, method, path, body) in new[]
                        {
                            ("embed token", fresh, "POST", "/v1/query", """{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum"}],"filters":[],"sort":[],"limit":100}"""),
                            ("embed token", fresh, "GET", "/v1/artifacts", (string?)null),
                            ("client token", issuerToken, "GET", "/v1/datasets", (string?)null),
                        })
                        {
                            using var request = new HttpRequestMessage(new HttpMethod(method), path);
                            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                            if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                            using var response = await other.SendAsync(request, cancellationToken);
                            Check((int)response.StatusCode == 401, $"embed: a node with DRP accounts off refuses a {name} on {method} {path} (got {(int)response.StatusCode})");
                        }
                    }
                    finally { await node.StopAsync(CancellationToken.None); }
                }

                await SqlAsync("UPDATE drp.Memberships SET IsEnabled=0 WHERE MembershipId=@id", ("@id", memberClientA));
                await Send("GET", $"/v1/artifacts/{artifactId}/published", 403, fresh);
            }
            finally { await app.StopAsync(CancellationToken.None); }
        }
        finally
        {
            File.Delete(keyPath);
            await SqlAsync("UPDATE drp.Memberships SET IsEnabled=0 WHERE MembershipId IN(@a,@b)", ("@a", memberClientA), ("@b", memberClientB));
        }
    }
}
