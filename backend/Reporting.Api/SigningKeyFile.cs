namespace Reporting.Api;

/// <summary>The DRP sign-in signing key on disk (ADR-026).</summary>
public static class SigningKeyFile
{
    /// <summary>
    /// Reads the signing key file, and on failure says which of the three causes it is: no path, no file there, or a
    /// file this process may not read. File.Exists alone answers "false" to all three, which sends an operator looking
    /// in the wrong place. The message names the path and the Windows account the API runs as; neither is a secret,
    /// and startup errors reach only the server log, never an HTTP client.
    /// </summary>
    public static string Read(string? path)
    {
        const string Hint = " Identity:SigningKeyPath must point to an RSA private key file the API can read.";
        if (string.IsNullOrWhiteSpace(path))
            throw new InvalidOperationException("Identity:SigningKeyPath is not set." + Hint);
        var account = $"{Environment.UserDomainName}\\{Environment.UserName}";
        try { return File.ReadAllText(path); }
        catch (Exception e) when (e is FileNotFoundException or DirectoryNotFoundException)
        {
            throw new InvalidOperationException($"Identity:SigningKeyPath points to '{path}', and no file exists there (checked as {account})." + Hint);
        }
        catch (UnauthorizedAccessException)
        {
            throw new InvalidOperationException($"The API runs as {account}, which may not read '{path}'. Grant that account read access to the file and its folder." + Hint);
        }
        catch (IOException e)
        {
            throw new InvalidOperationException($"Identity:SigningKeyPath points to '{path}', which could not be read as {account}: {e.GetType().Name}." + Hint);
        }
    }
}
