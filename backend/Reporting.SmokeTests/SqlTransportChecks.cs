using Reporting.Infrastructure.SqlServer;

namespace Reporting.SmokeTests;

/// <summary>
/// ADR-030 addendum (2026-11-29): outside Development, SQL connections are always encrypted. The owner may
/// temporarily accept a certificate that cannot be verified (Metadata:AllowUnverifiedSqlCertificate), and nothing
/// weaker: plaintext SQL stays refused whatever the switch says.
/// </summary>
public static class SqlTransportChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }
    private static bool Refused(Func<object> action) { try { action(); return false; } catch (InvalidOperationException) { return true; } }

    private const string Verified = "Server=sql.example;Database=DRP_Metadata;User Id=drp_runtime;Password=x;Encrypt=True;TrustServerCertificate=False;";
    private const string Unverified = "Server=172.20.126.7,1433;Database=DRP_Metadata;User Id=drp_runtime;Password=x;Encrypt=True;TrustServerCertificate=True;";
    private const string Plaintext = "Server=sql.example;Database=DRP_Metadata;User Id=drp_runtime;Password=x;Encrypt=False;";
    private const string PlaintextTrusted = "Server=sql.example;Database=DRP_Metadata;User Id=drp_runtime;Password=x;Encrypt=False;TrustServerCertificate=True;";

    public static int Run()
    {
        // Default: unchanged. A verified, encrypted connection is the only one accepted outside Development.
        Check(!Refused(() => new SqlMetadataConnectionFactory(Verified)), "sql transport: a verified, encrypted connection is accepted by default");
        Check(Refused(() => new SqlMetadataConnectionFactory(Unverified)), "sql transport: by default an unverified certificate (TrustServerCertificate=True) is refused");
        Check(Refused(() => new SqlMetadataConnectionFactory(Plaintext)), "sql transport: by default plaintext SQL (Encrypt=False) is refused");
        Check(!new SqlMetadataConnectionFactory(Verified).AllowUnverifiedCertificate, "sql transport: the unverified-certificate switch is off unless set");

        // The owner's opt-in: the certificate check may be skipped, encryption may not.
        var optedIn = new SqlMetadataConnectionFactory(Unverified, allowUnverifiedCertificate: true);
        Check(optedIn.AllowUnverifiedCertificate && optedIn.MetadataServerName == "172.20.126.7,1433",
            "sql transport: with the switch on, an encrypted connection to an unverified certificate is accepted");
        Check(Refused(() => new SqlMetadataConnectionFactory(Plaintext, allowUnverifiedCertificate: true))
            && Refused(() => new SqlMetadataConnectionFactory(PlaintextTrusted, allowUnverifiedCertificate: true)),
            "sql transport: with the switch on, plaintext SQL is still refused, with or without TrustServerCertificate");
        Check(!Refused(() => new SqlMetadataConnectionFactory(Verified, allowUnverifiedCertificate: true)),
            "sql transport: with the switch on, a properly verified connection keeps working");

        // Development is not changed by this addendum.
        Check(!Refused(() => new SqlMetadataConnectionFactory(Plaintext, allowInsecureDevelopment: true)),
            "sql transport: Development (AllowInsecureDevelopment) behaves exactly as before");
        return checks;
    }
}
