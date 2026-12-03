using Reporting.Migrations;

const string Usage = """
    Usage:
      Reporting.Migrations apply|rollback-empty
      Reporting.Migrations create-admin <tenantId> <appId> <loginName> <display name>
      Reporting.Migrations reset-password <loginName>
      Reporting.Migrations platform-admin grant|revoke <loginName>
      Reporting.Migrations create-signing-key <path>
    The connection comes only from DRP_METADATA_CONNECTION_STRING. create-admin also needs DRP_IDENTITY_ISSUER
    (the API's Identity:Issuer) and prints the temporary password of a new account once.
    reset-password resets any DRP account, including one shared by several workspaces (ADR-032), prints a temporary
    password once and ends the account's sessions.
    platform-admin lets an existing account manage workspaces in Studio's Platform area (ADR-032), without data access.
    create-signing-key writes a new RSA private key for Identity:SigningKeyPath and needs no connection.
    """;
if (args.Length == 2 && args[0] == "create-signing-key")
{
    // ADR-026: the signing key is a file the operator protects; it is never replaced in place.
    var keyPath = Path.GetFullPath(args[1]);
    if (File.Exists(keyPath)) { Console.Error.WriteLine("The key file already exists and was not replaced."); return 1; }
    Directory.CreateDirectory(Path.GetDirectoryName(keyPath)!);
    using var rsa = System.Security.Cryptography.RSA.Create(3072);
    await using (var writer = new StreamWriter(new FileStream(keyPath, FileMode.CreateNew, FileAccess.Write, FileShare.None)))
        await writer.WriteAsync(rsa.ExportPkcs8PrivateKeyPem());
    Console.WriteLine($"Created a 3072-bit RSA signing key at {keyPath}. Allow only the IIS application pool identity to read it.");
    return 0;
}
var createAdmin = args.Length == 5 && args[0] == "create-admin";
var resetPassword = args.Length == 2 && args[0] == "reset-password";
var platformAdmin = args.Length == 3 && args[0] == "platform-admin" && args[1] is "grant" or "revoke";
if (!createAdmin && !resetPassword && !platformAdmin && (args.Length != 1 || args[0] is not ("apply" or "rollback-empty")))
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
if (platformAdmin)
{
    try
    {
        var grant = args[1] == "grant";
        var changed = await AdminBootstrap.SetPlatformAdministratorAsync(connectionString, args[2], grant, cancellation.Token);
        Console.WriteLine(grant
            ? changed ? $"'{args[2]}' is now a platform administrator." : $"'{args[2]}' was already a platform administrator."
            : changed ? $"'{args[2]}' is no longer a platform administrator." : $"'{args[2]}' was not a platform administrator.");
        return 0;
    }
    catch (InvalidOperationException error)
    {
        Console.Error.WriteLine(error.Message);
        return 1;
    }
    catch
    {
        Console.Error.WriteLine("Changing the platform administrator failed; no connection details were logged. Check that migration 016 is applied.");
        return 1;
    }
}
if (resetPassword)
{
    try
    {
        var temporary = await AdminBootstrap.ResetPasswordAsync(connectionString, args[1], cancellation.Token);
        Console.WriteLine($"Password of '{args[1]}' reset; its sessions were ended.");
        Console.WriteLine($"Temporary password (shown once, must be changed at the next sign-in): {temporary}");
        return 0;
    }
    catch (InvalidOperationException error)
    {
        Console.Error.WriteLine(error.Message);
        return 1;
    }
    catch
    {
        Console.Error.WriteLine("Resetting the password failed; no connection details were logged.");
        return 1;
    }
}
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
