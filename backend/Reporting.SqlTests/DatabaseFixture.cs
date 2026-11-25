using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;

namespace Reporting.SqlTests;

/// <summary>Owns only newly generated ticket databases. Never migrates or deletes a supplied catalog.</summary>
internal sealed partial class DatabaseFixture : IAsyncDisposable
{
    private readonly SqlConnectionStringBuilder admin;
    private readonly HashSet<string> ownedNames;
    private readonly HashSet<string> createdNames = new(StringComparer.Ordinal);
    public string MetadataName { get; }
    public string TenantAName { get; }
    public string TenantBName { get; }
    public string EmptyName { get; }
    public string RunId { get; } = Guid.NewGuid().ToString("N")[..12];

    public DatabaseFixture(string connectionString)
    {
        admin = new(connectionString);
        if (string.IsNullOrWhiteSpace(admin.DataSource) || !string.IsNullOrEmpty(admin.AttachDBFilename))
            throw new TestFailure("The SQL test admin connection must specify a server and must not attach a file.");
        // The configured catalog is never a target. Test DDL uses master and our generated names only.
        admin.InitialCatalog = "master";
        admin.Pooling = false;
        admin.ConnectTimeout = 5;
        MetadataName = $"DRP_Task004_{RunId}_Metadata";
        TenantAName = $"DRP_Task004_{RunId}_A";
        TenantBName = $"DRP_Task004_{RunId}_B";
        EmptyName = $"DRP_Task004_{RunId}_Empty";
        ownedNames = new([MetadataName, TenantAName, TenantBName, EmptyName], StringComparer.Ordinal);
    }

    public string ConnectionString(string name)
    {
        GuardName(name);
        return new SqlConnectionStringBuilder(admin.ConnectionString) { InitialCatalog = name }.ConnectionString;
    }

    public string ServerName => admin.DataSource;

    public async Task CreateAsync(CancellationToken cancellationToken)
    {
        await using var connection = new SqlConnection(admin.ConnectionString);
        await connection.OpenAsync(cancellationToken);
        foreach (var name in ownedNames)
        {
            GuardName(name);
            // Generated identifiers are validated against both a strict regex and the immutable name set.
            await using var command = new SqlCommand($"CREATE DATABASE [{name}]", connection) { CommandTimeout = 15 };
            await command.ExecuteNonQueryAsync(cancellationToken);
            createdNames.Add(name);
        }
    }

    public async Task ExecuteAsync(string database, string sql, CancellationToken cancellationToken, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new SqlConnection(ConnectionString(database));
        await connection.OpenAsync(cancellationToken);
        await using var command = new SqlCommand(sql, connection) { CommandTimeout = 10 };
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<T> ScalarAsync<T>(string database, string sql, CancellationToken cancellationToken, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new SqlConnection(ConnectionString(database));
        await connection.OpenAsync(cancellationToken);
        await using var command = new SqlCommand(sql, connection) { CommandTimeout = 10 };
        foreach (var (name, value) in parameters) command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        return (T)(await command.ExecuteScalarAsync(cancellationToken) ?? throw new TestFailure("Expected a SQL scalar result."));
    }

    private void GuardName(string name)
    {
        if (!ownedNames.Contains(name) || !OwnedDatabaseName().IsMatch(name))
            throw new TestFailure("Refused a database name outside the exact run-owned name set.");
    }

    public async ValueTask DisposeAsync()
    {
        if (createdNames.Count == 0) return;
        // No SINGLE_USER/ROLLBACK IMMEDIATE or force-disconnect operations, even on our own databases.
        SqlConnection.ClearAllPools();
        using var cleanup = new CancellationTokenSource(TimeSpan.FromSeconds(60));
        await using var connection = new SqlConnection(admin.ConnectionString);
        await connection.OpenAsync(cleanup.Token);
        foreach (var name in createdNames.Reverse())
        {
            GuardName(name);
            await using var command = new SqlCommand($"DROP DATABASE [{name}]", connection) { CommandTimeout = 15 };
            await command.ExecuteNonQueryAsync(cleanup.Token);
        }
        Console.WriteLine("PASS: exact run-owned SQL databases cleaned up without force-disconnect.");
    }

    [GeneratedRegex("^DRP_Task004_[0-9a-f]{12}_(Metadata|A|B|Empty)$", RegexOptions.CultureInvariant)]
    private static partial Regex OwnedDatabaseName();
}

internal sealed class TestFailure(string message) : Exception(message);
