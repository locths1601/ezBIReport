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
using Reporting.Migrations;

namespace Reporting.SqlTests;

/// <summary>
/// ADR-029 (TASK-028): public links over HTTP against real SQL. An administrator of tenant A publishes one report to the
/// web; anyone with the URL secret opens it without signing in, reaches only that report, never export unless allowed, and
/// loses it at once when the link is revoked or expires. Tenant B, where public links are off, can do none of this.
/// </summary>
internal sealed partial class SqlSuite
{
    private async Task CheckPublicLinksHttpAsync()
    {
        const string audience = "drp-api";
        using var external = RSA.Create(2048);
        using var drp = RSA.Create(2048);
        var keyPath = Path.Combine(Path.GetTempPath(), $"drp-public-{databases.RunId}.pem");
        await File.WriteAllTextAsync(keyPath, drp.ExportPkcs8PrivateKeyPem(), cancellationToken);
        string Sign(RSA key, string issuer, string subject, string tenant) =>
            new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(issuer, audience, [new Claim("sub", subject), new Claim("tenant_id", tenant), new Claim("app_id", "studio")],
                DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddMinutes(10), new SigningCredentials(new RsaSecurityKey(key), SecurityAlgorithms.RsaSha256)));
        var metadata = databases.ConnectionString(databases.MetadataName);
        Check(await ScalarAsync<int>("""
            EXECUTE AS USER=N'drp_test_runtime';
            SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.PublicLinks',N'OBJECT',N'SELECT')=1 AND HAS_PERMS_BY_NAME(N'drp.PublicLinks',N'OBJECT',N'INSERT')=1
              AND HAS_PERMS_BY_NAME(N'drp.PublicLinks',N'OBJECT',N'UPDATE')=1
              -- ADR-034 / migration 017: deleting the report a link serves takes the link with it, so runtime may
              -- now delete link rows. Revoking a link is still an update, never a delete.
              AND HAS_PERMS_BY_NAME(N'drp.PublicLinks',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.PublicLinks',N'OBJECT',N'ALTER')=0 THEN 1 ELSE 0 END;
            REVERT;
            """) == 1 && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=13") == 1
            && await ScalarAsync<int>("SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID(N'drp.ApiClients') AND name=N'IsPublicLink'") == 1,
            "migration 013: drp.PublicLinks is recorded and runtime may read, add and update links, and (017) delete them with their report, but never alter the table");
        var adminA =await AdminBootstrap.CreateAdminAsync(metadata, DrpIssuer, "tenant-a", "studio", "pl.admin.a", "Link admin A", cancellationToken);
        var adminB = await AdminBootstrap.CreateAdminAsync(metadata, DrpIssuer, "tenant-b", "studio", "pl.admin.b", "Link admin B", cancellationToken);
        var tokenAdminA = Sign(drp, DrpIssuer, adminA.UserId.ToString("D"), "tenant-a");
        var tokenAdminB = Sign(drp, DrpIssuer, adminB.UserId.ToString("D"), "tenant-b");
        var tokenUserA = Sign(external, Issuer, "user-a", "tenant-a");
        string offLinkId = "", offSecret = "", offArtifactId = "";

        string[] config =
        [
            "--environment=Development",
            "--Authentication:Issuer=" + Issuer, "--Authentication:Audience=" + audience,
            "--Authentication:PublicKeyPem=" + external.ExportSubjectPublicKeyInfoPem(),
            "--Identity:Enabled=true", "--Identity:Issuer=" + DrpIssuer, "--Identity:SigningKeyPath=" + keyPath,
            // Public links on for tenant A only; no embed origins, so public links work without them.
            "--PublicLinks:Enabled=true", "--PublicLinks:Tenants:0=tenant-a",
            "--Metadata:ConnectionString=" + metadata,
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
                    var code = "";
                    JsonElement json = default;
                    if (response.Content.Headers.ContentType?.MediaType == "application/json")
                    {
                        using var document = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(cancellationToken));
                        json = document.RootElement.Clone();
                        if (json.ValueKind == JsonValueKind.Object && json.TryGetProperty("code", out var c)) code = c.GetString() ?? "";
                    }
                    Check((int)response.StatusCode == expected, $"public link HTTP {method} {path.Split('?')[0]} expected {expected}, got {(int)response.StatusCode} ({code})");
                    return json;
                }
                string Body(object value) => JsonSerializer.Serialize(value);
                const string Query = """{"componentId":"orders","expectedPublishedVersion":1}""";

                // A published report of tenant A, created by user A; the administrator may read and run it, not export it.
                await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=1 WHERE MembershipId=@id", ("@id", MemberA));
                var created = await Send("POST", "/v1/artifacts", 201, tokenUserA, """
                    {"definition":{"schemaVersion":1,"kind":"report","name":"Public orders","page":{"size":"A4","orientation":"portrait"},"components":[{"id":"orders","type":"table","query":{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum"}],"filters":[],"sort":[],"limit":100}}]}}
                    """);
                await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=0 WHERE MembershipId=@id", ("@id", MemberA));
                var artifactId = created.GetProperty("id").GetString()!;
                await Send("POST", $"/v1/artifacts/{artifactId}/publish", 200, tokenUserA, """{"expectedRevision":1}""");
                var all = (await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, tokenUserA, Query)).GetProperty("rows").EnumerateArray().ToArray();
                var region = all[0].GetProperty("region").GetString()!;
                await SqlAsync("""
                    DECLARE @m uniqueidentifier = (SELECT MembershipId FROM drp.Memberships WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND Issuer=@issuer AND Subject=@subject);
                    INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES(N'tenant-a',N'studio',@m,N'author.orders',1,1,1);
                    INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,CanExport,IsEnabled) VALUES(N'tenant-a',N'studio',@artifact,@m,1,0,0,1,0,1);
                    """, ("@issuer", DrpIssuer), ("@subject", adminA.UserId.ToString("D")), ("@artifact", Guid.ParseExact(artifactId[2..], "N")));

                // Creating.
                await Send("POST", "/v1/admin/public-links", 403, tokenUserA, Body(new { artifactId }));
                // Tenant B is not listed in PublicLinks:Tenants: it may list (nothing) but not create.
                Check((await Send("GET", "/v1/admin/public-links", 200, tokenAdminB)).GetArrayLength() == 0, "public link: another tenant sees none of tenant A's links");
                await Send("POST", "/v1/admin/public-links", 404, tokenAdminB, Body(new { artifactId }));
                await Send("POST", "/v1/admin/public-links", 400, tokenAdminA, Body(new { artifactId, allowExport = true }));
                await Send("POST", "/v1/admin/public-links", 400, tokenAdminA, Body(new { artifactId, expiresAt = DateTimeOffset.UtcNow.AddMinutes(-5) }));
                await Send("POST", "/v1/admin/public-links", 404, tokenAdminA, Body(new { artifactId = "a-" + Guid.NewGuid().ToString("N") }));
                var made = await Send("POST", "/v1/admin/public-links", 201, tokenAdminA, Body(new { artifactId, title = "Orders for the web" }));
                var url = made.GetProperty("url").GetString()!;
                var linkId = made.GetProperty("link").GetProperty("id").GetString()!;
                var secret = url["/p/".Length..];
                Check(url.StartsWith("/p/drpl_", StringComparison.Ordinal) && !made.GetProperty("link").GetProperty("allowExport").GetBoolean()
                    && made.GetProperty("link").GetProperty("state").GetString() == "active",
                    "public link: an administrator gets the URL once; export is off by default");
                var listed = await Send("GET", "/v1/admin/public-links", 200, tokenAdminA);
                Check(listed.EnumerateArray().Any(item => item.GetProperty("id").GetString() == linkId) && !listed.GetRawText().Contains(secret, StringComparison.Ordinal),
                    "public link: the list never contains the URL secret");
                Check(!(await Send("GET", "/v1/admin/api-clients", 200, tokenAdminA)).GetRawText().Contains("Public link", StringComparison.Ordinal),
                    "public link: its hidden client is not listed under API clients");
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'public_link' AND Outcome=N'created' AND Detail NOT LIKE N'%drpl[_]%'") >= 1,
                    "public link: creation is audited without the secret");

                // Opening without signing in.
                await Send("POST", "/v1/public/session", 400, null, Body(new { secret = "nope" }));
                await Send("POST", "/v1/public/session", 404, null, Body(new { secret = "drpl_" + new string('A', 43) }));
                var session = await Send("POST", "/v1/public/session", 200, null, Body(new { secret }));
                var view = session.GetProperty("embedToken").GetString()!;
                Check(session.GetProperty("artifactId").GetString() == artifactId && session.GetProperty("title").GetString() == "Orders for the web"
                    && DateTimeOffset.Parse(session.GetProperty("expiresAt").GetString()!, System.Globalization.CultureInfo.InvariantCulture) < DateTimeOffset.UtcNow.AddMinutes(16),
                    "public link: opening it gives a 15-minute view token for its report");
                await Send("GET", $"/v1/artifacts/{artifactId}/published", 200, view);
                Check((await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, view, Query)).GetProperty("rows").GetArrayLength() == all.Length, "public link: the view shows the report's data");
                await Send("POST", $"/v1/artifacts/{artifactId}/export", 403, view, """{"format":"xlsx","expectedPublishedVersion":1}""");
                foreach (var (method, path) in new[] { ("GET", "/v1/datasets"), ("GET", "/v1/artifacts"), ("GET", "/v1/admin/public-links"), ("GET", "/v1/embed/settings") })
                    await Send(method, path, 403, view);
                // ADR-029 review P1: no filter on fields the visuals do not show, no other operators, no parameter values.
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 400, view, Body(new { componentId = "orders", expectedPublishedVersion = 1, filters = new[] { new { field = "revenue", op = "gte", value = 0 } } }));
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 400, view, Body(new { componentId = "orders", expectedPublishedVersion = 1, filters = new[] { new { field = "region", op = "ne", value = region } } }));
                Check((await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, view, Body(new { componentId = "orders", expectedPublishedVersion = 1, filters = new[] { new { field = "region", op = "eq", value = region } } })))
                    .GetProperty("rows").GetArrayLength() == 1, "public link: clicking a shown field still filters");
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 400, view, Body(new { componentId = "orders", expectedPublishedVersion = 1, parameters = new[] { new { name = "@Year", value = "2020" } } }));
                // The hidden client is not an API client anywhere.
                var hiddenClient = "drpc_" + (await ScalarAsync<Guid>("SELECT ClientId FROM drp.PublicLinks WHERE LinkId=@id", ("@id", Guid.ParseExact(linkId[3..], "N")))).ToString("N");
                await Send("PUT", $"/v1/admin/api-clients/{hiddenClient}", 404, tokenAdminA, Body(new { name = "x", enabled = true, scopes = new[] { "query" }, datasets = Array.Empty<object>(), artifacts = Array.Empty<object>() }));
                await Send("POST", $"/v1/admin/api-clients/{hiddenClient}/rotate-secret", 404, tokenAdminA);
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ApiClients c JOIN drp.PublicLinks l ON l.ClientId=c.ClientId WHERE c.IsPublicLink=1") >= 1, "public link: its client is marked hidden on the client row"); 
                await Send("POST", "/v1/query", 403, view, """{"schemaVersion":1,"datasetId":"author.orders","dimensions":["region"],"measures":[{"field":"revenue","aggregation":"sum"}],"filters":[],"sort":[],"limit":100}""");

                // A link with a lock shows only the locked rows, whatever the viewer asks.
                var lockedLink = (await Send("POST", "/v1/admin/public-links", 201, tokenAdminA,
                    Body(new { artifactId, lockedFilters = new[] { new { field = "region", op = "eq", value = region } } }))).GetProperty("url").GetString()!["/p/".Length..];
                var lockedView = (await Send("POST", "/v1/public/session", 200, null, Body(new { secret = lockedLink }))).GetProperty("embedToken").GetString()!;
                var lockedRows = (await Send("POST", $"/v1/artifacts/{artifactId}/query", 200, lockedView, Query)).GetProperty("rows");
                Check(lockedRows.GetArrayLength() == 1 && lockedRows[0].GetProperty("region").GetString() == region, "public link: locked filters apply to every view");
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 400, lockedView,
                    Body(new { componentId = "orders", expectedPublishedVersion = 1, filters = new[] { new { field = "region", op = "eq", value = all[1].GetProperty("region").GetString() } } }));

                // Revoking stops open views at once; an expired link cannot be opened.
                var revoked = await Send("POST", $"/v1/admin/public-links/{linkId}/revoke", 200, tokenAdminA);
                Check(revoked.GetProperty("state").GetString() == "revoked", "public link: revoking marks it revoked");
                // The hidden client's membership is disabled, so the membership check refuses the open view (403).
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 403, view, Query);
                await Send("POST", "/v1/public/session", 404, null, Body(new { secret }));
                await SqlAsync("UPDATE c SET ExpiresAt=DATEADD(minute,-1,SYSUTCDATETIME()) FROM drp.ApiClients c JOIN drp.PublicLinks l ON l.ClientId=c.ClientId WHERE l.SecretHash=@hash",
                    ("@hash", SHA256.HashData(Encoding.ASCII.GetBytes(lockedLink))));
                await Send("POST", "/v1/public/session", 404, null, Body(new { secret = lockedLink }));
                await Send("POST", $"/v1/artifacts/{artifactId}/query", 401, lockedView, Query);
                Check((await Send("GET", "/v1/admin/public-links", 200, tokenAdminA)).EnumerateArray().Any(item => item.GetProperty("state").GetString() == "expired"),
                    "public link: an expired link is listed as expired");
                var offLink = await Send("POST", "/v1/admin/public-links", 201, tokenAdminA, Body(new { artifactId }));
                offLinkId = offLink.GetProperty("link").GetProperty("id").GetString()!;
                offSecret = offLink.GetProperty("url").GetString()!["/p/".Length..];
                offArtifactId = artifactId;
            }
            finally { await app.StopAsync(CancellationToken.None); }

            // With public links turned off, nothing opens.
            string[] off = [.. config.Where(item => !item.StartsWith("--PublicLinks", StringComparison.Ordinal))];
            await using var closed = ApiBootstrap.Build(off);
            await closed.StartAsync(cancellationToken);
            try
            {
                using var http = new HttpClient { BaseAddress = new Uri(closed.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single()), Timeout = TimeSpan.FromSeconds(15) };
                using var response = await http.PostAsync("/v1/public/session", new StringContent(JsonSerializer.Serialize(new { secret = "drpl_" + new string('B', 43) }), Encoding.UTF8, "application/json"), cancellationToken);
                Check((int)response.StatusCode == 404, "public link: with PublicLinks:Enabled off, opening a link is 404");
                using var list = new HttpRequestMessage(HttpMethod.Get, "/v1/admin/public-links");
                list.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenAdminA);
                using var listResponse = await http.SendAsync(list, cancellationToken);
                Check((int)listResponse.StatusCode == 200, "public link: with public links off, administrators can still list links");
                using var revoke = new HttpRequestMessage(HttpMethod.Post, $"/v1/admin/public-links/{offLinkId}/revoke");
                revoke.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenAdminA);
                using var revokeResponse = await http.SendAsync(revoke, cancellationToken);
                using var create = new HttpRequestMessage(HttpMethod.Post, "/v1/admin/public-links") { Content = new StringContent(JsonSerializer.Serialize(new { artifactId = offArtifactId }), Encoding.UTF8, "application/json") };
                create.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokenAdminA);
                using var createResponse = await http.SendAsync(create, cancellationToken);
                Check((int)revokeResponse.StatusCode == 200 && (int)createResponse.StatusCode == 404, "public link: with public links off, administrators can revoke but not create links");
            }
            finally { await closed.StopAsync(CancellationToken.None); }
        }
        finally { File.Delete(keyPath); }
    }
}
