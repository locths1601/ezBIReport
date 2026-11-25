using System.Security.Cryptography;
using System.Text;

namespace Reporting.Infrastructure.Identity;

/// <summary>
/// ADR-026: password storage. PBKDF2-HMAC-SHA512 with a 16-byte random salt, stored as
/// <c>pbkdf2-sha512$&lt;iterations&gt;$&lt;salt&gt;$&lt;hash&gt;</c> (base64). The format carries its cost, so it can be raised
/// later and old hashes upgraded at the next sign-in.
/// </summary>
public static class PasswordHashing
{
    public const int Iterations = 210_000;
    private const string Scheme = "pbkdf2-sha512";
    private const int SaltBytes = 16;
    private const int HashBytes = 64;

    /// <summary>A valid hash of a random password, verified when a login name is unknown so both paths take the same time.</summary>
    public static readonly string Decoy = Hash(Convert.ToBase64String(RandomNumberGenerator.GetBytes(24)));

    public static string Hash(string password)
    {
        ArgumentNullException.ThrowIfNull(password);
        var salt = RandomNumberGenerator.GetBytes(SaltBytes);
        var hash = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, Iterations, HashAlgorithmName.SHA512, HashBytes);
        return $"{Scheme}${Iterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
    }

    /// <summary>True when the password matches. <paramref name="needsUpgrade"/> says the stored cost is below today's.</summary>
    public static bool Verify(string password, string stored, out bool needsUpgrade)
    {
        needsUpgrade = false;
        if (password is null || stored is null) return false;
        var parts = stored.Split('$');
        if (parts.Length != 4 || parts[0] != Scheme || !int.TryParse(parts[1], out var iterations) || iterations is < 10_000 or > 10_000_000) return false;
        byte[] salt, expected;
        try { salt = Convert.FromBase64String(parts[2]); expected = Convert.FromBase64String(parts[3]); }
        catch (FormatException) { return false; }
        if (salt.Length < 8 || expected.Length != HashBytes) return false;
        var actual = Rfc2898DeriveBytes.Pbkdf2(Encoding.UTF8.GetBytes(password), salt, iterations, HashAlgorithmName.SHA512, HashBytes);
        var ok = CryptographicOperations.FixedTimeEquals(actual, expected);
        needsUpgrade = ok && iterations < Iterations;
        return ok;
    }
}

/// <summary>ADR-026: password rules. Messages are written for the person choosing the password.</summary>
public static class PasswordPolicy
{
    public const int MinLength = 12;
    public const int MaxLength = 128;

    // Frequent choices and keyboard runs; compared case-insensitively after removing digits and symbols at the ends.
    private static readonly HashSet<string> Common = new(StringComparer.OrdinalIgnoreCase)
    {
        "password", "passw0rd", "matkhau", "qwerty", "qwertyuiop", "asdfghjkl", "zxcvbnm", "abc", "abcdef", "abcdefgh",
        "letmein", "welcome", "admin", "administrator", "iloveyou", "monkey", "dragon", "football", "baseball", "sunshine",
        "master", "superman", "trustno1", "changeme", "default", "secret", "login", "user", "test", "guest", "root", "toor",
        "123456", "1234567", "12345678", "123456789", "1234567890", "111111", "000000", "abc123", "qwe123", "1q2w3e4r", "1qaz2wsx",
    };

    /// <summary>Null when the password is acceptable, otherwise why not.</summary>
    public static string? Problem(string? password, string? loginName = null, string? displayName = null)
    {
        if (string.IsNullOrEmpty(password) || password.Length < MinLength) return $"Use at least {MinLength} characters.";
        if (password.Length > MaxLength) return $"Use at most {MaxLength} characters.";
        if (password.Any(char.IsControl)) return "Passwords cannot contain control characters.";
        if (password.Distinct().Count() < 5) return "Use more different characters.";
        var core = password.Trim().Trim("0123456789!@#$%^&*()_-+=.,?~ ".ToCharArray());
        if (Common.Contains(password) || Common.Contains(core)) return "This password is too common. Choose another one.";
        foreach (var personal in new[] { loginName, displayName })
            if (!string.IsNullOrWhiteSpace(personal) && personal.Trim().Length >= 3 && password.Contains(personal.Trim(), StringComparison.OrdinalIgnoreCase))
                return "Do not use your login name or your name in the password.";
        return null;
    }

    /// <summary>A temporary password an administrator hands over; the user must change it at the next sign-in.</summary>
    public static string Temporary()
    {
        // No look-alike characters (0/O, 1/l/I), so it can be read out or typed from a note.
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
        Span<char> text = stackalloc char[16];
        for (var index = 0; index < text.Length; index++) text[index] = alphabet[RandomNumberGenerator.GetInt32(alphabet.Length)];
        return $"{text[..4]}-{text[4..8]}-{text[8..12]}-{text[12..]}";
    }
}
