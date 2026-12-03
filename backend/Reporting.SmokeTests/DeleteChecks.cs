using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.SmokeTests;

/// <summary>
/// ADR-034 / TASK-034: who may delete, what the confirmation is told, and what the audit row records.
/// These are the server's own rules, decided without the caller's state and without a SQL connection; the
/// cascade itself is covered by the SQL suite.
/// </summary>
public static class DeleteChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    public static int Run()
    {
        checks = 0;
        var owner = Guid.Parse("11111111-1111-4111-8111-111111111111");
        var other = Guid.Parse("22222222-2222-4222-8222-222222222222");

        // ADR-034 D2: the owner or a workspace administrator; never an editor through a grant.
        Check(DeleteRules.MayDeleteArtifact(owner, owner, workspaceAdministrator: false), "the owner of a report may delete it");
        Check(DeleteRules.MayDeleteArtifact(owner, other, workspaceAdministrator: true), "a workspace administrator may delete another person's report");
        Check(!DeleteRules.MayDeleteArtifact(owner, other, workspaceAdministrator: false), "edit or read access alone does not allow deleting someone else's report");
        Check(!DeleteRules.MayDeleteArtifact(owner, Guid.Empty, workspaceAdministrator: false), "a caller without a membership may not delete");
        Check(!DeleteRules.MayDeleteArtifact(Guid.Empty, Guid.Empty, workspaceAdministrator: false), "an unresolved owner and caller never match");
        Check(DeleteRules.MayDeleteDataset(datasetAuthorMayPublish: true, workspaceAdministrator: false), "a dataset author may delete a dataset");
        Check(DeleteRules.MayDeleteDataset(datasetAuthorMayPublish: false, workspaceAdministrator: true), "a workspace administrator may delete a dataset");
        Check(!DeleteRules.MayDeleteDataset(datasetAuthorMayPublish: false, workspaceAdministrator: false), "a report creator may not delete a dataset");

        // ADR-034 D3: names and counts only, with the published count the confirmation shouts about.
        var dependants = new DeleteDependantArtifact[]
        {
            new("a-0123456789abcdef0123456789abcdef", "Doanh thu theo vùng", "report", true),
            new("a-fedcba9876543210fedcba9876543210", "Tổng quan nhân sự", "dashboard", false)
        };
        var summary = DeleteRules.Summarize(dependants, 3);
        Check(summary.Artifacts.Count == 2 && summary.PublishedArtifactCount == 1 && summary.PublicLinkCount == 3,
            "the dependants of a dataset count its published reports and their active public links");
        var none = DeleteRules.Summarize([], 0);
        Check(none.Artifacts.Count == 0 && none.PublishedArtifactCount == 0 && none.PublicLinkCount == 0,
            "an item nothing depends on reports an empty list, not an error");
        try
        {
            DeleteRules.Summarize(Enumerable.Range(0, DeleteRules.MaxDependantArtifacts + 1)
                .Select(index => new DeleteDependantArtifact($"a-{index}", "", "report", false)).ToArray(), 0);
            Check(false, "an unbounded dependant list is refused");
        }
        catch (PlatformException error) when (error.Status == 503)
        {
            Check(true, "a dependant list beyond the contract's maximum fails closed instead of being truncated");
        }

        // ADR-034 D5 / AC-06: every id reaches the audit, within drp.AuthAudit.Detail's 300 characters.
        var removed = new[] { "a-0123456789abcdef0123456789abcdef", "pl_0123456789abcdef0123456789abcdef" };
        var details = DeleteRules.AuditDetails("a-0123456789abcdef0123456789abcdef;kind=report;published=1;removed=2", removed);
        Check(details.Count == 1 && removed.All(id => details[0].Contains(id, StringComparison.Ordinal))
            && details[0].Length <= DeleteRules.MaxAuditDetailLength,
            "a delete and its public link are named in one audit detail");
        var many = Enumerable.Range(0, 40).Select(index => "a-" + index.ToString("D2") + new string('a', 30)).ToArray();
        var cascade = DeleteRules.AuditDetails("dataset=sales.orders;removed=40", many);
        Check(cascade.Count > 1 && cascade.All(detail => detail.Length <= DeleteRules.MaxAuditDetailLength)
            && many.All(id => cascade.Any(detail => detail.Contains(id, StringComparison.Ordinal)))
            && cascade.Skip(1).All(detail => detail.Contains(";part=", StringComparison.Ordinal)),
            "a cascade too long for one detail continues in numbered rows without dropping an id");
        Check(DeleteRules.AuditDetails(new string('x', 400), []).Single().Length <= DeleteRules.MaxAuditDetailLength,
            "an over-long head is cut to fit the audit column");
        return checks;
    }
}
