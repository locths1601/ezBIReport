using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.SmokeTests;

/// <summary>ADR-031 / TASK-029: shape rules for editing a data source and its access list. No SQL connection is opened.</summary>
public static class SourceManagementChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private static bool Rejected(Action action)
    {
        try { action(); return false; }
        catch (PlatformException error) when (error.Status == 400 && error.Code == "invalid_data_source") { return true; }
    }

    public static int Run()
    {
        checks = 0;
        DataSourceRules.Update(new(DisplayName: "Sales warehouse", Description: "Line one.\nLine two."));
        DataSourceRules.Update(new(Enabled: false));
        DataSourceRules.Update(new(DisplayName: "", Description: ""));
        Check(true, "an edit with a name, a multi-line description, an enabled state or empty values (clear) is accepted");
        Check(new UpdateDataSourceRequest?[] { null, new() }.All(request => Rejected(() => DataSourceRules.Update(request))), "an edit must change at least one field");
        Check(new UpdateDataSourceRequest[] {
            new(DisplayName: " padded"), new(DisplayName: new string('x', 101)), new(DisplayName: "tab\tname"), new(Description: new string('x', 501)), new(Description: "bell\u0007"),
            new(SecretReference: "Server=x;Password=y"), new(SecretReference: "env:DRP_IMPORT_SALES"), new(ImportSecretReference: "env:DRP_SOURCE_SALES") }
            .All(request => Rejected(() => DataSourceRules.Update(request))), "malformed names, descriptions and references are refused");
        Check(DataSourceRules.NormalizedDisplayName("") is null && DataSourceRules.NormalizedDescription("  \n ") is null && DataSourceRules.NormalizedDisplayName("Sales") == "Sales",
            "empty display names and blank descriptions are stored as no value");
        Check(Rejected(() => DataSourceRules.Registration(new("sales", "env:DRP_SOURCE_SALES", null, " Sales", null))), "registration applies the same display name rule");

        var user = Guid.NewGuid().ToString("D");
        var parsed = DataSourceRules.Access(new([new(user, "manage"), new(Guid.NewGuid().ToString("D"), "use")]));
        Check(parsed.Count == 2 && parsed[0].Manage && !parsed[1].Manage && DataSourceRules.Access(new([])).Count == 0, "an access list names users with Use or Manage");
        Check(new UpdateDataSourceAccessRequest?[] {
            null, new([new(user, "use"), new(user.ToUpperInvariant(), "manage")]), new([new(user, "owner")]), new([new("user-a", "use")]), new([new("client:" + user, "use")]),
            new(Enumerable.Range(0, 501).Select(_ => new DataSourceGrantWrite(Guid.NewGuid().ToString("D"), "use")).ToArray()) }
            .All(request => Rejected(() => DataSourceRules.Access(request))), "duplicate users, unknown levels, non-user ids and oversized lists are refused");
        Check(DataSourceRules.IsAuditAction("source.update") && DataSourceRules.IsAuditAction("view.approve") && !DataSourceRules.IsAuditAction("DROP TABLE") && !DataSourceRules.IsAuditAction("source"),
            "only dotted lower-case audit actions are returned as activity");
        return checks;
    }
}
