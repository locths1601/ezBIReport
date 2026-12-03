namespace Reporting.Core;

/// <summary>
/// ADR-031: the four preset roles as the existing capability flags. A role never grants data access by itself;
/// data comes from grants (docs/AUTH.md). The same mapping is in the drp.EffectiveMembershipCapabilities view.
/// </summary>
public static class Roles
{
    public const string Viewer = "viewer";
    public const string ReportCreator = "reportCreator";
    public const string DataEngineer = "dataEngineer";
    public const string Admin = "admin";
    public const string Custom = "custom";
    public static readonly string[] All = [Viewer, ReportCreator, DataEngineer, Admin];

    public sealed record Capabilities(bool ManageUsers, bool CreateArtifact, bool Discover, bool Manage, bool Publish, bool ManageSources);

    public static bool IsKnown(string? role) => role is Viewer or ReportCreator or DataEngineer or Admin;

    /// <summary>The flags of a preset. A Data Engineer may additionally manage every data source.</summary>
    public static Capabilities Preset(string role, bool allDataSources = false) => role switch
    {
        Viewer => new(false, false, false, false, false, false),
        ReportCreator => new(false, true, false, false, false, false),
        DataEngineer => new(false, true, true, true, true, allDataSources),
        Admin => new(true, true, true, true, true, true),
        _ => throw new PlatformException(400, "invalid_request", "Choose the Viewer, Report Creator, Data Engineer or Admin role.")
    };

    /// <summary>The preset that matches the flags exactly, or <c>custom</c> for older combinations.</summary>
    public static string FromFlags(Capabilities flags)
    {
        foreach (var role in All)
            if (Preset(role, flags.ManageSources) == flags) return role;
        return Custom;
    }
}
