using Reporting.Core;
using Reporting.Infrastructure;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SmokeTests;

/// <summary>ADR-022: server-local connections file. Uses temporary files only; opens no SQL connection.</summary>
public static class ConnectionsFileChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private const string Secret = "Server=localhost;Database=DrpHrSample;User Id=reader;Password=Sm0ke-Secret!;Encrypt=True;";
    private static string Entry(string name, string tenant, string connection = Secret, string extra = "") =>
        $$"""{"name":"{{name}}","tenantId":"{{tenant}}","connectionString":"{{connection}}"{{extra}}}""";
    private static string File(params string[] entries) => $$"""{"connections":[{{string.Join(',', entries)}}]}""";

    /// <summary>Returns the error message, or null when parsing succeeded.</summary>
    private static string? Error(string json)
    {
        try { ConnectionsFile.Parse(json); return null; }
        catch (InvalidOperationException error) { return error.Message; }
    }

    private static async Task<string?> Resolve(IConnectionSecretProvider provider, string reference)
    {
        try { return await provider.ResolveAsync(reference, CancellationToken.None); }
        catch (PlatformException error) when (error.Status == 503) { return null; }
    }

    public static async Task<int> RunAsync()
    {
        checks = 0;
        var parsed = ConnectionsFile.Parse(File(Entry("HR_SAMPLE", "tenant-a", extra: $$""","importConnectionString":"{{Secret}}" """), Entry("SALES", "tenant-b")));
        Check(parsed.Secret("DRP_SOURCE_HR_SAMPLE") == Secret && parsed.Secret("DRP_IMPORT_HR_SAMPLE") == Secret && parsed.Secret("DRP_IMPORT_SALES") is null,
            "connections file: each entry provides DRP_SOURCE_<name> and, when present, DRP_IMPORT_<name>");
        Check(parsed.Assignments.OrderBy(item => item.Reference).SequenceEqual([("tenant-a", "env:DRP_IMPORT_HR_SAMPLE"), ("tenant-a", "env:DRP_SOURCE_HR_SAMPLE"), ("tenant-b", "env:DRP_SOURCE_SALES")]),
            "connections file: entries assign their references to their own tenant");
        Check(Error("// comment\n" + File(Entry("HR", "tenant-a")).Replace("]}", ",]}")) is null, "connections file: comments and trailing commas are allowed");

        var rejected = new Dictionary<string, string>
        {
            ["not JSON"] = "{\"connections\": [" + Secret,
            ["missing connections array"] = "{}",
            ["lower-case name"] = File(Entry("hr", "tenant-a")),
            ["name with a dash"] = File(Entry("HR-1", "tenant-a")),
            ["missing tenant"] = File(Entry("HR", "")),
            ["duplicate name"] = File(Entry("HR", "tenant-a"), Entry("HR", "tenant-b")),
            ["unknown property (typo)"] = File(Entry("HR", "tenant-a", extra: $$""","pasword":"{{Secret}}" """)),
            ["connection string without a database"] = File(Entry("HR", "tenant-a", "Server=localhost;Password=Sm0ke-Secret!;")),
            ["unparseable connection string"] = File(Entry("HR", "tenant-a", "Sm0ke-Secret!;=;Server")),
            ["too many connections"] = File(Enumerable.Range(0, ConnectionsFile.MaxConnections + 1).Select(i => Entry($"C{i}", "tenant-a")).ToArray())
        };
        foreach (var (name, json) in rejected)
        {
            var message = Error(json);
            Check(message is not null && !message.Contains("Sm0ke-Secret", StringComparison.Ordinal), $"connections file: rejects {name} without echoing secrets");
        }

        var directory = Directory.CreateTempSubdirectory("drp-connections-");
        try
        {
            var path = Path.Combine(directory.FullName, "connections.json");
            var warnings = new List<string>();
            var missing = ConnectionsFileSource.Load(path, warn: warnings.Add);
            Check(missing.File.Connections.Count == 0 && missing.Assignments.For("tenant-a").Count == 0, "connections file: a missing file means no connections");

            await System.IO.File.WriteAllTextAsync(path, File(Entry("HR", "tenant-a")));
            var source = ConnectionsFileSource.Load(path, [("tenant-a", "env:DRP_SOURCE_HR"), ("tenant-b", "env:DRP_SOURCE_OTHER")], warnings.Add);
            Check(source.Assignments.For("tenant-a").SequenceEqual(["env:DRP_SOURCE_HR"]) && source.Assignments.IsAssigned("tenant-b", "env:DRP_SOURCE_OTHER"),
                "connections file: merges with SourceSecrets:Assignments and tolerates the same pair in both");
            var provider = new EnvironmentConnectionSecretProvider(source);
            Check(await Resolve(provider, "env:DRP_SOURCE_HR") == Secret && await Resolve(provider, "env:DRP_SOURCE_UNKNOWN_SMOKE") is null,
                "connections file: secret provider resolves file entries and still fails closed for unknown references");

            await System.IO.File.WriteAllTextAsync(path, File(Entry("HR", "tenant-a"), Entry("PAYROLL", "tenant-a", Secret.Replace("DrpHrSample", "Payroll"))));
            System.IO.File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddSeconds(5));
            Check(source.Assignments.For("tenant-a").SequenceEqual(["env:DRP_SOURCE_HR", "env:DRP_SOURCE_PAYROLL"]) && (await Resolve(provider, "env:DRP_SOURCE_PAYROLL"))!.Contains("Payroll", StringComparison.Ordinal),
                "connections file: a new entry is picked up without restarting the API");

            await System.IO.File.WriteAllTextAsync(path, File(Entry("HR", "tenant-b")));
            System.IO.File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddSeconds(10));
            Check(source.Assignments.For("tenant-a").Count == 2 && source.LastError is not null && warnings.Count == 1 && !warnings[0].Contains("Sm0ke-Secret", StringComparison.Ordinal),
                "connections file: an edit that moves a configured reference to another tenant is refused and the previous connections stay active");

            await System.IO.File.WriteAllTextAsync(path, "{ broken " + Secret);
            System.IO.File.SetLastWriteTimeUtc(path, DateTime.UtcNow.AddSeconds(15));
            Check(await Resolve(provider, "env:DRP_SOURCE_PAYROLL") is not null && warnings.Count == 2 && !warnings[1].Contains("Sm0ke-Secret", StringComparison.Ordinal),
                "connections file: a broken edit keeps the last valid connections and warns without echoing content");

            var previous = Environment.GetEnvironmentVariable("DRP_SOURCE_HR");
            Environment.SetEnvironmentVariable("DRP_SOURCE_HR", "Server=env;Database=FromEnvironment;Encrypt=True;");
            try { Check((await Resolve(provider, "env:DRP_SOURCE_HR"))!.Contains("FromEnvironment", StringComparison.Ordinal), "connections file: an environment variable wins over a file entry"); }
            finally { Environment.SetEnvironmentVariable("DRP_SOURCE_HR", previous); }

            var refused = false;
            try { ConnectionsFileSource.Load(path); } catch (InvalidOperationException) { refused = true; }
            Check(refused, "connections file: an invalid file at startup stops the API");

            System.IO.File.Delete(path);
            Check(source.Assignments.For("tenant-a").SequenceEqual(["env:DRP_SOURCE_HR"]) && await Resolve(provider, "env:DRP_SOURCE_HR") is null && await Resolve(provider, "env:DRP_SOURCE_PAYROLL") is null,
                "connections file: deleting the file removes its connections (configured assignments stay, without a secret)");
        }
        finally { directory.Delete(recursive: true); }

        var root = Directory.GetCurrentDirectory();
        while (!System.IO.File.Exists(Path.Combine(root, ".gitignore"))) root = Directory.GetParent(root)?.FullName ?? throw new InvalidOperationException("Repository root not found.");
        Check(System.IO.File.ReadAllLines(Path.Combine(root, ".gitignore")).Contains("connections.json")
            && System.IO.File.ReadAllText(Path.Combine(root, "backend", "Reporting.Api", "Reporting.Api.csproj")).Contains("Content Remove=\"connections.json", StringComparison.Ordinal),
            "connections file: kept out of Git and out of build/publish output");
        var example = ConnectionsFile.Parse(System.IO.File.ReadAllText(Path.Combine(root, "backend", "Reporting.Api", "connections.example.json")));
        Check(example.Connections.Count == 1 && !example.Connections[0].ConnectionString.Contains("Password", StringComparison.OrdinalIgnoreCase),
            "connections file: the checked-in example is valid and holds no password");
        return checks;
    }
}
