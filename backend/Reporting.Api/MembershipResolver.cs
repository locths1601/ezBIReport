using Reporting.Core;
namespace Reporting.Api;

// This trusted server configuration adapter is replaced by SQL enrollment in TASK-004.
// Resolve on every request so revoked memberships/grants are not cached in JWTs.
public sealed class ConfigurationMembershipResolver(IConfiguration configuration, IHostEnvironment environment) : IMembershipResolver
{
    public RequestContext Resolve(string issuer, string subject, string tenant, string app)
    {
        if (configuration["Authentication:Mode"] == "Demo" && environment.IsDevelopment() && issuer == "urn:drp:demo" && subject == "demo-user" && tenant == "tenant-a" && app == "studio")
            return new(subject, tenant, app, issuer, [new("dataset", "sales.orders", ["read", "query"]), new("dataset", "hr.employees", ["read", "query"]), new("artifact", "*", ["read", "create", "edit", "publish", "execute", "export"])]);
        var enrolled = configuration.GetSection("Tenancy:Enrollments").GetChildren().Any(e => e["TenantId"] == tenant && e["AppId"] == app && e.GetValue<bool>("Enabled"));
        var matches = configuration.GetSection("Tenancy:Memberships").GetChildren().Where(m => m["Issuer"] == issuer && m["Subject"] == subject && m["TenantId"] == tenant && m["AppId"] == app && m.GetValue<bool>("Enabled")).ToArray();
        if (!enrolled || matches.Length != 1) throw new PlatformException(403, "forbidden", "Access denied.");
        var grants = matches[0].GetSection("Grants").GetChildren().Select(g => new ResourceGrant(g["Kind"] ?? "", g["ResourceId"] ?? "", g.GetSection("Actions").Get<string[]>() ?? [])).ToArray();
        return new(subject, tenant, app, issuer, grants);
    }
}
