using Reporting.Api;

namespace Reporting.SmokeTests;

/// <summary>
/// A signing key that cannot be read stops the API at startup, and the message says which of the three causes it
/// is: no path, no file at that path, or a file the API's account may not read. One message for all three sent an
/// operator to rename a file that was in fact present but unreadable.
/// </summary>
public static class SigningKeyChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }
    private static string Failure(string? path)
    {
        try { SigningKeyFile.Read(path); return ""; }
        catch (InvalidOperationException e) { return e.Message; }
    }

    public static int Run()
    {
        var account = $"{Environment.UserDomainName}\\{Environment.UserName}";
        var folder = Directory.CreateTempSubdirectory("drp-signing-key-");
        try
        {
            var key = Path.Combine(folder.FullName, "signing-key.pem");
            File.WriteAllText(key, "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n");
            Check(SigningKeyFile.Read(key).StartsWith("-----BEGIN PRIVATE KEY-----", StringComparison.Ordinal),
                "signing key: a readable file is returned as is");

            Check(Failure(null).StartsWith("Identity:SigningKeyPath is not set.", StringComparison.Ordinal) && Failure("  ").StartsWith("Identity:SigningKeyPath is not set.", StringComparison.Ordinal),
                "signing key: an empty setting says the path is not set");

            var missing = Path.Combine(folder.FullName, "no-such-folder", "signing-key.pem");
            var notThere = Failure(missing);
            Check(notThere.Contains($"'{missing}'", StringComparison.Ordinal) && notThere.Contains("no file exists there", StringComparison.Ordinal) && notThere.Contains(account, StringComparison.Ordinal),
                "signing key: a missing file names the path it looked at and the account it looked as");
            var missingFile = Failure(Path.Combine(folder.FullName, "other.pem"));
            Check(missingFile.Contains("no file exists there", StringComparison.Ordinal),
                "signing key: a missing file in an existing folder says the same");

            // A folder in place of the file cannot be read as text, which is how an unreadable path is reproduced
            // without changing ACLs: Windows reports it as access denied. Either wording names the path and account.
            var unreadable = Failure(folder.FullName);
            Check(unreadable.Contains($"'{folder.FullName}'", StringComparison.Ordinal) && unreadable.Contains(account, StringComparison.Ordinal)
                    && (unreadable.Contains("may not read", StringComparison.Ordinal) || unreadable.Contains("could not be read", StringComparison.Ordinal)),
                "signing key: a path the API cannot read names the path and the account, and does not claim the file is missing");
        }
        finally { folder.Delete(true); }
        return checks;
    }
}
