using System.Text;
using Reporting.Contracts;

namespace Reporting.Core;

/// <summary>
/// ADR-034: who may delete a report, a dashboard or a dataset for good, and how a delete is recorded.
/// Permanent and cascading: a delete takes the dependants listed by <see cref="Summarize"/> with it, so the
/// decision is checked here, server-side, on every call and never read from the caller's state.
/// </summary>
public static class DeleteRules
{
    /// <summary><c>drp.AuthAudit.Detail</c> holds 300 characters; a longer cascade continues in further rows.</summary>
    public const int MaxAuditDetailLength = 300;
    private const int MaxAuditHeadLength = 100;
    private const int MaxAuditIdLength = 180;
    public const int MaxDependantArtifacts = 500;

    public static PlatformException Hidden() => new(404, "not_found", "Resource not found.");
    public static PlatformException Refused(string message) => new(403, "forbidden", message);

    /// <summary>
    /// ADR-034 D2: the owner of the artifact, or a workspace administrator. Edit rights through a grant are
    /// deliberately not enough, so sharing a report for editing never lets someone else destroy it.
    /// </summary>
    public static bool MayDeleteArtifact(Guid ownerMembershipId, Guid callerMembershipId, bool workspaceAdministrator) =>
        workspaceAdministrator || (callerMembershipId != Guid.Empty && callerMembershipId == ownerMembershipId);

    /// <summary>ADR-034 D2: a dataset author (the capability that publishes datasets) or a workspace administrator.</summary>
    public static bool MayDeleteDataset(bool datasetAuthorMayPublish, bool workspaceAdministrator) =>
        workspaceAdministrator || datasetAuthorMayPublish;

    /// <summary>
    /// What the confirmation shows before the click: names and counts only, never report data. The list is what a
    /// delete of the named item would also remove; deleting an artifact lists no further artifacts (ADR-034 D3).
    /// </summary>
    public static DeleteDependants Summarize(IReadOnlyList<DeleteDependantArtifact> artifacts, int activePublicLinks)
    {
        ArgumentNullException.ThrowIfNull(artifacts);
        if (artifacts.Count > MaxDependantArtifacts || activePublicLinks < 0)
            throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable.");
        return new(artifacts, activePublicLinks, artifacts.Count(artifact => artifact.Published));
    }

    /// <summary>
    /// ADR-034 D5 / AC-06: the audit detail of a successful delete names every id that went, the cascade included.
    /// A cascade that does not fit one 300-character detail continues in further rows marked <c>part=n</c>, so an
    /// id is never dropped. The head names the item the person asked to delete.
    /// </summary>
    public static IReadOnlyList<string> AuditDetails(string head, IReadOnlyList<string> removedIds)
    {
        ArgumentNullException.ThrowIfNull(head);
        ArgumentNullException.ThrowIfNull(removedIds);
        if (head.Length > MaxAuditHeadLength) head = head[..MaxAuditHeadLength];
        var details = new List<string>();
        var builder = new StringBuilder(head);
        foreach (var id in removedIds)
        {
            var piece = ";" + (id.Length <= MaxAuditIdLength ? id : id[..MaxAuditIdLength]);
            if (builder.Length + piece.Length > MaxAuditDetailLength)
            {
                details.Add(builder.ToString());
                builder.Clear().Append(head).Append(";part=").Append(details.Count + 1);
            }
            builder.Append(piece);
        }
        details.Add(builder.ToString());
        return details;
    }
}
