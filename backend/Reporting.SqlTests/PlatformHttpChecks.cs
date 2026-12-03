using System.IdentityModel.Tokens.Jwt;
using System.Net;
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
/// ADR-032 (TASK-032) over HTTP against real SQL metadata: a platform administrator (granted from the command line) signs in,
/// gets a platform token, creates and manages workspaces and their administrators without reaching any workspace data;
/// nobody else reaches the platform routes, and the platform token reaches nothing else.
/// </summary>
internal sealed partial class SqlSuite
{
    private async Task CheckPlatformHttpAsync()
    {
        const string audience = "drp-api";
        const string password = "Lantern river 2026 platform";
        using var external = RSA.Create(2048);
        using var drp = RSA.Create(2048);
        var keyPath = Path.Combine(Path.GetTempPath(), $"drp-platform-{databases.RunId}.pem");
        await File.WriteAllTextAsync(keyPath, drp.ExportPkcs8PrivateKeyPem(), cancellationToken);
        var metadata = databases.ConnectionString(databases.MetadataName);
        string Sign(IEnumerable<Claim> claims)
        {
            var jwt = new JwtSecurityToken(DrpIssuer, audience, claims, DateTime.UtcNow.AddMinutes(-1), DateTime.UtcNow.AddMinutes(10), new SigningCredentials(new RsaSecurityKey(drp), SecurityAlgorithms.RsaSha256));
            return new JwtSecurityTokenHandler().WriteToken(jwt);
        }
        // The operator and a workspace administrator of tenant-a, both DRP accounts.
        var operatorAccount = await AdminBootstrap.CreateAdminAsync(metadata, DrpIssuer, "tenant-a", "studio", "pl.operator", "Platform operator", cancellationToken);
        var tenantAdmin = await AdminBootstrap.CreateAdminAsync(metadata, DrpIssuer, "tenant-a", "studio", "pl.tenant-admin", "Tenant admin", cancellationToken);
        string[] config =
        [
            "--environment=Development",
            "--Authentication:Issuer=" + Issuer, "--Authentication:Audience=" + audience,
            "--Authentication:PublicKeyPem=" + external.ExportSubjectPublicKeyInfoPem(),
            "--Identity:Enabled=true", "--Identity:Issuer=" + DrpIssuer, "--Identity:SigningKeyPath=" + keyPath,
            "--Workspaces:DefaultAppId=studio",
            "--Metadata:ConnectionString=" + metadata,
            "--Metadata:AllowInsecureDevelopment=true", "--urls=http://127.0.0.1:0", "--Logging:LogLevel:Default=Warning"
        ];
        try
        {
            await using var app = ApiBootstrap.Build(config);
            await app.StartAsync(cancellationToken);
            try
            {
                var address = new Uri(app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single());
                HttpClient Browser() => new(new HttpClientHandler { CookieContainer = new CookieContainer(), UseCookies = true }) { BaseAddress = address, Timeout = TimeSpan.FromSeconds(15) };
                async Task<JsonElement> Send(HttpClient http, string method, string path, int expected, string? token, string? body = null, string? name = null)
                {
                    using var request = new HttpRequestMessage(new HttpMethod(method), path);
                    if (token is not null) request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                    if (body is not null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
                    using var response = await http.SendAsync(request, cancellationToken);
                    var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
                    JsonElement json = default;
                    var code = "";
                    if (response.Content.Headers.ContentType?.MediaType == "application/json" && bytes.Length > 0)
                    {
                        using var document = JsonDocument.Parse(bytes);
                        json = document.RootElement.Clone();
                        if (json.ValueKind == JsonValueKind.Object && json.TryGetProperty("code", out var c)) code = c.GetString() ?? "";
                    }
                    Check((int)response.StatusCode == expected, name ?? $"platform HTTP {method} {path} expected {expected}, got {(int)response.StatusCode} ({code})");
                    return json;
                }
                string Body(object value) => JsonSerializer.Serialize(value);
                async Task<HttpClient> SignInAsync(string login, string temporary)
                {
                    var browser = Browser();
                    await Send(browser, "POST", "/v1/auth/login", 200, null, Body(new { loginName = login, password = temporary }));
                    await Send(browser, "POST", "/v1/auth/password", 204, null, Body(new { currentPassword = temporary, newPassword = password }));
                    return browser;
                }
                using var operatorBrowser = await SignInAsync("pl.operator", operatorAccount.TemporaryPassword!);
                using var tenantBrowser = await SignInAsync("pl.tenant-admin", tenantAdmin.TemporaryPassword!);
                using var anonymous = new HttpClient { BaseAddress = address, Timeout = TimeSpan.FromSeconds(15) };
                var workspaceToken = (await Send(tenantBrowser, "POST", "/v1/auth/token", 200, null, Body(new { tenantId = "tenant-a", appId = "studio" }))).GetProperty("accessToken").GetString()!;

                // Not a platform administrator yet: no platform token, no platform routes.
                Check(!(await Send(operatorBrowser, "GET", "/v1/auth/session", 200, null)).GetProperty("isPlatformAdmin").GetBoolean(), "platform: the session says whether the person is a platform administrator");
                await Send(operatorBrowser, "POST", "/v1/auth/platform-token", 403, null, name: "platform: a person who is not a platform administrator gets no platform token");
                await Send(anonymous, "GET", "/v1/platform/workspaces", 401, null, name: "platform: platform routes need authentication");
                await Send(anonymous, "GET", "/v1/platform/workspaces", 403, workspaceToken, name: "platform: a workspace administrator's token is refused on platform routes");
                await Send(anonymous, "GET", "/v1/platform/workspaces", 401, Sign([new("sub", tenantAdmin.UserId.ToString("D")), new("token_use", "platform"), new("tenant_id", "tenant-a"), new("app_id", "studio")]),
                    name: "platform: a token that claims platform use but names a tenant is not accepted");
                // A platform token for someone who is not (or no longer) a platform administrator is refused by the database check.
                await Send(anonymous, "GET", "/v1/platform/workspaces", 403, Sign([new("sub", tenantAdmin.UserId.ToString("D")), new("token_use", "platform")]),
                    name: "platform: a validly signed platform token is refused unless the database lists the person");

                // The operator becomes a platform administrator from the command line.
                Check(await AdminBootstrap.SetPlatformAdministratorAsync(metadata, "pl.operator", true, cancellationToken) && !await AdminBootstrap.SetPlatformAdministratorAsync(metadata, "pl.operator", true, cancellationToken),
                    "platform: the command line grants the role once");
                await ExpectMigrationRejectedAsync(() => AdminBootstrap.SetPlatformAdministratorAsync(metadata, "pl.nobody", true, cancellationToken), "platform: the command line refuses an unknown login name");
                Check((await Send(operatorBrowser, "GET", "/v1/auth/session", 200, null)).GetProperty("isPlatformAdmin").GetBoolean(), "platform: the session shows the new role");
                var issued = await Send(operatorBrowser, "POST", "/v1/auth/platform-token", 200, null);
                var platform = issued.GetProperty("accessToken").GetString()!;
                Check(issued.GetProperty("expiresIn").GetInt32() is > 800 and <= 900 && !issued.TryGetProperty("workspace", out _), "platform: the platform token lives 15 minutes and names no workspace");
                foreach (var (method, path, body) in new[] { ("GET", "/v1/datasets", (string?)null), ("GET", "/v1/artifacts", null), ("POST", "/v1/query", "{}"), ("GET", "/v1/admin/users", null),
                    ("GET", "/v1/admin/sources", null), ("GET", "/v1/embed/settings", null), ("GET", "/v1/admin/public-links", null) })
                    await Send(anonymous, method, path, 403, platform, body, $"platform: the platform token is refused on {method} {path}");

                // AC-07: the list carries counts, no names of datasets or reports.
                var listing = await Send(anonymous, "GET", "/v1/platform/workspaces", 200, platform);
                var raw = listing.GetRawText();
                var tenantA = listing.GetProperty("workspaces").EnumerateArray().Single(item => item.GetProperty("tenantId").GetString() == "tenant-a");
                Check(tenantA.GetProperty("counts").GetProperty("datasets").GetInt32() > 0 && tenantA.GetProperty("admins").GetInt32() >= 2 && tenantA.GetProperty("publicLinksEnabled").GetBoolean()
                    && listing.GetProperty("defaultAppId").GetString() == "studio" && !raw.Contains("author.orders", StringComparison.Ordinal) && !raw.Contains("sales.orders", StringComparison.Ordinal)
                    && !raw.Contains("source-a", StringComparison.Ordinal) && !raw.Contains("Embedded orders", StringComparison.Ordinal),
                    "platform: the workspace list shows counts and state, never dataset, source or report names");

                // AC-01 and AC-08: create a workspace with a new administrator.
                var create = new { tenantId = "acme", tenantName = "Acme Corporation", appId = "studio", firstAdmin = new { loginName = "pl.acme-admin", displayName = "Acme admin" } };
                await Send(anonymous, "POST", "/v1/platform/workspaces", 403, workspaceToken, Body(create), "platform: a workspace administrator cannot create workspaces");
                var created = await Send(anonymous, "POST", "/v1/platform/workspaces", 201, platform, Body(create));
                var temporary = created.GetProperty("temporaryPassword").GetString()!;
                var acme = created.GetProperty("workspace");
                Check(created.GetProperty("accountCreated").GetBoolean() && temporary.Length >= 12 && acme.GetProperty("enabled").GetBoolean() && !acme.GetProperty("publicLinksEnabled").GetBoolean()
                    && acme.GetProperty("counts").GetProperty("datasets").GetInt32() == 0 && acme.GetProperty("admins").GetInt32() == 1,
                    "platform: a new workspace is on, empty, with public links off and one new administrator");
                await Send(anonymous, "POST", "/v1/platform/workspaces", 409, platform, Body(create), "platform: the same workspace cannot be created twice");
                foreach (var (label, bad) in new (string, object)[]
                {
                    ("an invalid ID", new { tenantId = "1acme", tenantName = "X", appId = "studio", firstAdmin = new { loginName = "pl.x-admin", displayName = "X" } }),
                    ("an unknown application", new { tenantId = "zeta", tenantName = "Zeta", appId = "nope", firstAdmin = new { loginName = "pl.zeta-admin", displayName = "Z" } }),
                    ("a new administrator without a name", new { tenantId = "zeta", tenantName = "Zeta", appId = "studio", firstAdmin = new { loginName = "pl.zeta-admin" } }),
                })
                    await Send(anonymous, "POST", "/v1/platform/workspaces", 400, platform, Body(bad), $"platform: creating with {label} is refused");
                await Send(anonymous, "POST", "/v1/platform/workspaces", 400, platform, """{"tenantId":"zeta","tenantName":"Zeta","appId":"studio","firstAdmin":{"loginName":"pl.zeta-admin","displayName":"Z"},"connectionString":"Server=x"}""",
                    "platform: unknown fields such as a connection string are refused");
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Tenants WHERE TenantId=N'zeta'") == 0, "platform: refused creations leave nothing behind");
                using var acmeBrowser = await SignInAsync("pl.acme-admin", temporary);
                var acmeSession = await Send(acmeBrowser, "GET", "/v1/auth/session", 200, null);
                Check(acmeSession.GetProperty("workspaces").EnumerateArray().Single().GetProperty("tenantId").GetString() == "acme", "platform: the new administrator signs in and sees the workspace");
                var acmeToken = (await Send(acmeBrowser, "POST", "/v1/auth/token", 200, null, Body(new { tenantId = "acme", appId = "studio" }))).GetProperty("accessToken").GetString()!;
                Check((await Send(anonymous, "GET", "/v1/datasets", 200, acmeToken)).GetArrayLength() == 0, "platform: the new workspace has no datasets");
                await Send(anonymous, "GET", "/v1/datasets/author.orders", 404, acmeToken, name: "platform: the new workspace cannot reach another tenant's dataset");

                // AC-04: turning a workspace off and on.
                var update = new { tenantName = "Acme Corp", enabled = false, publicLinksEnabled = false };
                await Send(anonymous, "PUT", "/v1/platform/workspaces/acme/studio", 403, acmeToken, Body(update), "platform: a workspace administrator cannot change workspace state");
                var off = await Send(anonymous, "PUT", "/v1/platform/workspaces/acme/studio", 200, platform, Body(update));
                Check(!off.GetProperty("enabled").GetBoolean() && off.GetProperty("tenantName").GetString() == "Acme Corp", "platform: a workspace is renamed and turned off");
                await Send(anonymous, "GET", "/v1/datasets", 403, acmeToken, name: "platform: tokens of a turned-off workspace stop on the next request");
                Check((await Send(acmeBrowser, "GET", "/v1/auth/session", 200, null)).GetProperty("workspaces").GetArrayLength() == 0, "platform: a turned-off workspace leaves the picker");
                await Send(anonymous, "PUT", "/v1/platform/workspaces/acme/studio", 200, platform, Body(update with { enabled = true }));
                await Send(anonymous, "GET", "/v1/datasets", 200, acmeToken, name: "platform: turning the workspace on again restores access");
                await Send(anonymous, "PUT", "/v1/platform/workspaces/nope/studio", 404, platform, Body(update), "platform: an unknown workspace is not found");

                // AC-05 and AC-06: administrators, and adding an existing account.
                var acmeAdmin = created.GetProperty("admin").GetProperty("userId").GetString()!;
                await Send(anonymous, "DELETE", $"/v1/platform/workspaces/acme/studio/admins/{acmeAdmin}", 409, platform, name: "platform: the last administrator cannot be removed");
                await Send(anonymous, "POST", "/v1/platform/workspaces/acme/studio/admins", 404, platform, Body(new { loginName = "pl.nobody" }), "platform: an unknown login name is not found");
                var added = await Send(anonymous, "POST", "/v1/platform/workspaces/acme/studio/admins", 201, platform, Body(new { loginName = "pl.tenant-admin" }));
                Check(added.GetProperty("loginName").GetString() == "pl.tenant-admin" && !added.GetProperty("viaGroup").GetBoolean(), "platform: an existing account becomes an administrator of another workspace");
                Check((await Send(anonymous, "GET", "/v1/platform/workspaces/acme/studio/admins", 200, platform)).GetArrayLength() == 2, "platform: both administrators are listed");
                await Send(anonymous, "DELETE", $"/v1/platform/workspaces/acme/studio/admins/{acmeAdmin}", 204, platform);
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Memberships WHERE TenantId=N'acme' AND Subject=@s AND IsEnabled=1 AND CanManageUsers=0", ("@s", acmeAdmin)) == 1,
                    "platform: a removed administrator stays a member without the role");
                var acmeToken2 = (await Send(tenantBrowser, "POST", "/v1/auth/token", 200, null, Body(new { tenantId = "acme", appId = "studio" }))).GetProperty("accessToken").GetString()!;
                var existing = await Send(anonymous, "POST", "/v1/admin/users/existing", 201, acmeToken2, Body(new { loginName = "pl.operator" }));
                Check(existing.GetProperty("role").GetString() == "viewer" && existing.GetProperty("accountShared").GetBoolean() && existing.GetProperty("datasets").GetArrayLength() == 0,
                    "platform: a workspace administrator adds an existing account as a Viewer with nothing granted");
                await Send(anonymous, "POST", "/v1/admin/users/existing", 409, acmeToken2, Body(new { loginName = "pl.operator" }), "platform: adding the same person twice is refused");
                await Send(anonymous, "POST", "/v1/admin/users/existing", 404, acmeToken2, Body(new { loginName = "pl.nobody" }), "platform: adding an unknown login name is refused");
                await Send(anonymous, "POST", "/v1/admin/users/existing", 403, acmeToken, Body(new { loginName = "pl.operator" }), "platform: a removed administrator can no longer add people");

                // Accounts.
                var account = await Send(anonymous, "POST", "/v1/platform/accounts/lookup", 200, platform, Body(new { loginName = "pl.tenant-admin" }));
                var accountId = account.GetProperty("userId").GetString()!;
                Check(account.GetProperty("workspaces").GetInt32() == 2 && !account.GetRawText().Contains("\"tenant-a\"", StringComparison.Ordinal) && !account.GetRawText().Contains("acme", StringComparison.Ordinal), "platform: an account shows how many workspaces it is in, not which");
                await Send(anonymous, "POST", "/v1/platform/accounts/lookup", 404, platform, Body(new { loginName = "pl.nobody" }), "platform: looking up an unknown login name finds nothing");
                await Send(anonymous, "POST", $"/v1/admin/users/{accountId}/reset-password", 409, acmeToken2, name: "platform: the shared account cannot be reset by a workspace administrator");
                var reset = await Send(anonymous, "POST", $"/v1/platform/accounts/{accountId}/reset-password", 200, platform);
                Check(reset.GetProperty("temporaryPassword").GetString()!.Length >= 12, "platform: a platform administrator resets a shared account");
                await Send(tenantBrowser, "GET", "/v1/auth/session", 401, null, name: "platform: a reset ends the account's sessions");
                await Send(anonymous, "PUT", $"/v1/platform/accounts/{operatorAccount.UserId:D}", 409, platform, Body(new { enabled = false }), "platform: platform administrators cannot turn their own account off");
                var disabled = await Send(anonymous, "PUT", $"/v1/platform/accounts/{accountId}", 200, platform, Body(new { enabled = false }));
                Check(!disabled.GetProperty("enabled").GetBoolean(), "platform: an account is turned off everywhere");
                await Send(anonymous, "PUT", $"/v1/platform/accounts/{accountId}", 200, platform, Body(new { enabled = true }));
                Check(await ScalarAsync<int>("""
                    SELECT COUNT(DISTINCT Event) FROM drp.AuthAudit WHERE ActorUserId=@op AND Outcome=N'success'
                      AND Event IN(N'workspace_create',N'workspace_update',N'workspace_admin_add',N'workspace_admin_remove',N'account_password_reset',N'account_disable',N'account_enable',N'user_create')
                    """, ("@op", operatorAccount.UserId)) == 8
                    && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'platform_admin_grant' AND UserId=@op AND ActorUserId IS NULL", ("@op", operatorAccount.UserId)) == 1
                    && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Detail LIKE N'%' + @t + N'%'", ("@t", temporary)) == 0,
                    "platform: every lifecycle action is audited with its actor, and no temporary password reaches the audit");

                // D6: the workspace's public-link switch.
                var platformService = app.Services.GetRequiredService<Reporting.Infrastructure.Identity.SqlPlatformService>();
                Check(await platformService.PublicLinksSwitchAsync("acme", "studio", cancellationToken) == false && await platformService.PublicLinksSwitchAsync("tenant-a", "studio", cancellationToken) is null,
                    "platform: a new workspace has public links off; an older workspace keeps the deployment setting");

                // Revoking the role from the command line takes effect on the next request.
                Check(await AdminBootstrap.SetPlatformAdministratorAsync(metadata, "pl.operator", false, cancellationToken), "platform: the command line revokes the role");
                await Send(anonymous, "GET", "/v1/platform/workspaces", 403, platform, name: "platform: a revoked platform administrator's token stops on the next request");
                await Send(operatorBrowser, "POST", "/v1/auth/platform-token", 403, null, name: "platform: a revoked platform administrator gets no new platform token");
            }
            finally { await app.StopAsync(CancellationToken.None); }
        }
        finally { File.Delete(keyPath); }
    }
}
