using Reporting.Core;

namespace Reporting.SmokeTests;

/// <summary>ADR-031 / TASK-030: preset roles map to the capability flags and back. No SQL connection is opened.</summary>
public static class RoleChecks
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
        Check(Roles.Preset(Roles.Viewer) == new Roles.Capabilities(false, false, false, false, false, false), "Viewer has no capability");
        Check(Roles.Preset(Roles.ReportCreator) == new Roles.Capabilities(false, true, false, false, false, false), "Report Creator only creates reports and dashboards");
        Check(Roles.Preset(Roles.DataEngineer) == new Roles.Capabilities(false, true, true, true, true, false)
            && Roles.Preset(Roles.DataEngineer, allDataSources: true).ManageSources, "Data Engineer builds and publishes datasets and may manage every source");
        Check(Roles.Preset(Roles.Admin) == new Roles.Capabilities(true, true, true, true, true, true) && !Roles.Preset(Roles.Viewer, allDataSources: true).ManageSources,
            "Admin has every capability; only a Data Engineer takes the all-sources option");
        Check(Roles.All.All(role => Roles.FromFlags(Roles.Preset(role)) == role) && Roles.FromFlags(Roles.Preset(Roles.DataEngineer, true)) == Roles.DataEngineer,
            "every preset reads back as itself");
        Check(Roles.FromFlags(new(true, false, false, false, false, false)) == Roles.Custom && Roles.FromFlags(new(false, false, true, false, false, false)) == Roles.Custom,
            "older flag combinations read back as custom");
        try { Roles.Preset("superuser"); Check(false, "an unknown role is refused"); }
        catch (PlatformException error) when (error.Status == 400) { Check(!Roles.IsKnown("custom") && !Roles.IsKnown(null), "an unknown role is refused, and custom cannot be assigned"); }
        return checks;
    }
}
