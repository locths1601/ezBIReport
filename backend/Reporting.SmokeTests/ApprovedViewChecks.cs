using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.SmokeTests;

/// <summary>ADR-035 / TASK-035: request shape rules for editing and removing an approved object. No SQL connection is opened.</summary>
public static class ApprovedViewChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private static bool Rejected(Action action, int status = 400, string code = "invalid_data_source")
    {
        try { action(); return false; }
        catch (PlatformException error) when (error.Status == status && error.Code == code) { return true; }
    }

    public static int Run()
    {
        checks = 0;
        DataSourceRules.ViewUpdate(new("Sales orders"));
        DataSourceRules.ViewUpdate(new("Sales orders", []));
        DataSourceRules.ViewUpdate(new(new string('x', 200), [new("@FromDate", "2026-01-01"), new("@Region", "")]));
        Check(true, "an edit with a name, with an empty parameter list or with parameter values is accepted");
        Check(new UpdateApprovedViewRequest?[] { null, new(null!), new(""), new(" padded"), new(new string('x', 201)), new("tab\tname") }
            .All(request => Rejected(() => DataSourceRules.ViewUpdate(request))), "an edit needs a trimmed one-line display name of 1-200 characters");
        Check(new UpdateApprovedViewRequest[] {
            new("Orders", [new("FromDate", "x")]), new("Orders", [new("@a", "1"), new("@A", "2")]), new("Orders", [null!]),
            new("Orders", [new("@a", null!)]), new("Orders", [new("@a", new string('x', 4001))]), new("Orders", [new("@a", "bell\u0007")]),
            new("Orders", Enumerable.Range(0, 21).Select(index => new ProcedureArgument($"@p{index}", "1")).ToArray()) }
            .All(request => Rejected(() => DataSourceRules.ViewUpdate(request))), "parameter values follow the approval rules (names, duplicates, length, count)");

        var id = Guid.NewGuid();
        Check(DataSourceRules.PathViewId(id.ToString("D")) == id, "an approved object id in the path is a GUID");
        Check(new[] { null, "", "not-a-guid", id.ToString("N"), "{" + id + "}", id + "' OR 1=1--" }
            .All(value => Rejected(() => DataSourceRules.PathViewId(value), 404, "not_found")), "a malformed object id looks like an unknown object (404)");

        IReadOnlyList<ProcedureArgument> stored = [new("@FromDate", "2026-01-01"), new("@Region", "North")];
        Check(DataSourceRules.SameArguments(stored, [new("@region", "North"), new("@FromDate", "2026-01-01")]) && DataSourceRules.SameArguments(null, []),
            "resending the stored values in any order or name case is not a parameter change");
        Check(!DataSourceRules.SameArguments(stored, [new("@FromDate", "2026-01-02"), new("@Region", "North")]) && !DataSourceRules.SameArguments(stored, [new("@FromDate", "2026-01-01")])
            && !DataSourceRules.SameArguments(stored, [new("@FromDate", "2026-01-01"), new("@Region", "north")]) && !DataSourceRules.SameArguments(null, [new("@a", "1")]),
            "a different value, a missing parameter or a value differing in case is a change");

        var options = ContractJson.CreateOptions();
        var omitted = JsonSerializer.Deserialize<UpdateApprovedViewRequest>("""{"name":"Orders"}""", options);
        var given = JsonSerializer.Deserialize<UpdateApprovedViewRequest>("""{"name":"Orders","parameters":[{"name":"@a","value":"1"}]}""", options);
        Check(omitted is { Name: "Orders", Parameters: null } && given?.Parameters is [{ Name: "@a", Value: "1" }], "omitted parameters stay null (unchanged); given ones bind");
        Check(JsonSerializer.Serialize(new UpdateApprovedViewRequest("Orders"), options) == """{"name":"Orders"}""", "an edit without parameters serializes without them");
        Check(new[] { """{"name":"Orders","schemaName":"dbo"}""", """{"name":"Orders","objectName":"Other"}""", """{"name":"Orders","sourceAlias":"other"}""" }.All(json =>
        {
            try { JsonSerializer.Deserialize<UpdateApprovedViewRequest>(json, options); return false; }
            catch (JsonException) { return true; }
        }), "an edit cannot name a target: unknown members are refused");
        var dependants = JsonSerializer.Serialize(new ApprovedViewDependants([new("hr.turnover", "Turnover", true)], 1), options);
        Check(dependants == """{"datasets":[{"datasetId":"hr.turnover","name":"Turnover","published":true}],"excelSnapshotCount":1}""", "dependants serialize as names and counts only");
        Check(DataSourceRules.IsAuditAction("view.rename") && DataSourceRules.IsAuditAction("view.parameters") && DataSourceRules.IsAuditAction("view.remove"),
            "the new audit actions are listed as activity");
        return checks;
    }
}
