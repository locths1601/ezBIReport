using Reporting.Migrations;

const string Usage = """
    Usage:
      Reporting.Migrations apply|rollback-empty
      Reporting.Migrations create-admin <tenantId> <appId> <loginName> <display name>
    The connection comes only from DRP_METADATA_CONNECTION_STRING. create-admin also needs DRP_IDENTITY_ISSUER
    (the API's Identity:Issuer) and prints the temporary password of a new account once.
    """;
var createAdmin = args.Length == 5 && args[0] == "create-admin";
if (!createAdmin && (args.Length != 1 || args[0] is not ("apply" or "rollback-empty")))
{
    Console.Error.WriteLine(Usage);
    return 2;
}
var connectionString = Environment.GetEnvironmentVariable("DRP_METADATA_CONNECTION_STRING");
if (string.IsNullOrWhiteSpace(connectionString))
{
    Console.Error.WriteLine("DRP_METADATA_CONNECTION_STRING is required.");
    return 2;
}
using var cancellation = new CancellationTokenSource(TimeSpan.FromMinutes(2));
Console.CancelKeyPress += (_, e) => { e.Cancel = true; cancellation.Cancel(); };
if (createAdmin)
{
    var issuer = Environment.GetEnvironmentVariable("DRP_IDENTITY_ISSUER") ?? "";
    try
    {
        var result = await AdminBootstrap.CreateAdminAsync(connectionString, issuer, args[1], args[2], args[3], args[4], cancellation.Token);
        Console.WriteLine(result.Created
            ? $"Created administrator '{args[3]}' for {args[1]}/{args[2]}.\nTemporary password (shown once, must be changed at first sign-in): {result.TemporaryPassword}"
            : $"Existing account '{args[3]}' is now an administrator of {args[1]}/{args[2]}. Its password was not changed.");
        return 0;
    }
    catch (InvalidOperationException error)
    {
        Console.Error.WriteLine(error.Message);
        return 1;
    }
    catch
    {
        Console.Error.WriteLine("Creating the administrator failed; no connection details were logged. Check that migration 011 is applied.");
        return 1;
    }
}
try
{
    if (args[0] == "apply") await MetadataMigrator.ApplyAsync(connectionString, cancellation.Token);
    else await MetadataMigrator.RollbackEmptyAsync(connectionString, cancellation.Token);
    Console.WriteLine(args[0] == "apply" ? "Metadata migration applied or already verified." : "Empty metadata schema rolled back.");
    return 0;
}
catch (OperationCanceledException)
{
    Console.Error.WriteLine("Metadata migration cancelled.");
    return 1;
}
catch
{
    // Database exceptions can contain server identifiers, statements and secrets.
    Console.Error.WriteLine("Metadata migration refused or failed; no connection details were logged. Check ownership, ledger, schema and empty-data guards.");
    return 1;
}
