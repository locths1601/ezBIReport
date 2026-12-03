using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SmokeTests;

/// <summary>ADR-037: design-time procedure result cache. No SQL connection is opened; the SQL suite covers the round trip.</summary>
public static class ProcedureCacheChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private static readonly DatasetDefinition Dataset = new(1, "hr.headcount", 1, "Headcount", "", "One row per department",
    [
        new("department", "Department", "string", "dimension", ["count"], true, true),
        new("headcount", "Headcount", "integer", "measure", ["sum"], true, true)
    ]);

    private static readonly DatasetSource Source = new("tenant-a", "hr.headcount", 1, "hr", "env:DRP_SOURCE_HR", "sql01", "Hr", "rpt", "usp_Headcount",
        new Dictionary<string, string>(StringComparer.Ordinal) { ["department"] = "Department", ["headcount"] = "Head]count" },
        AppId: "app-a", ObjectType: SourceObjectTypes.Procedure, ProcedureArguments: [new("@Year", "2026")]);

    private static readonly DatasetSourceInspection Inspection = new(42, "CREATE PROCEDURE rpt.usp_Headcount ...",
    [
        new(1, "c1", "Department", "nvarchar", "string", 200, 0, 0, true),
        new(2, "c2", "Head]count", "int", "integer", 4, 10, 0, false)
    ], [new("@Year", "int", "integer", 4, 10, 0)]);

    public static int Run()
    {
        checks = 0;
        var id = Guid.NewGuid();
        var name = SqlProcedureResultCache.TableName(id);
        Check(name == "t_" + id.ToString("N") && SqlProcedureResultCache.IsCacheTableName(name),
            "procedure cache: a cache table name is t_ and the 32 hex digits of a generated id");
        Check(!SqlProcedureResultCache.IsCacheTableName("t_" + id.ToString("N").ToUpperInvariant())
            && !SqlProcedureResultCache.IsCacheTableName(name + ";DROP TABLE dbo.Employees")
            && !SqlProcedureResultCache.IsCacheTableName(name + "x")
            && !SqlProcedureResultCache.IsCacheTableName("Employees")
            && !SqlProcedureResultCache.IsCacheTableName("v_" + id.ToString("N"))
            && !SqlProcedureResultCache.IsCacheTableName(null),
            "procedure cache: the cleanup sweep recognises only its own table names, never other tables");

        // Cache tables bypass dataset grants if approved directly, so their schema can never be approved as a source.
        var refused = false;
        try { DataSourceRules.ViewRegistration(new(SqlProcedureResultCache.SchemaName, name, "Copy", "table")); }
        catch (PlatformException error) when (error.Status == 400) { refused = true; }
        Check(refused && DataSourceRules.ReservedSchemas.Contains("REPORTING_CACHE", StringComparer.OrdinalIgnoreCase),
            "procedure cache: a cache table cannot be approved as a data source object");

        // The key: tenant, app, dataset, version, schema evidence and the effective values; any change is another result.
        string Key(string tenant, string app, string values) => string.Join('\n', tenant, app, "hr.headcount", "1", "AB12", values);
        var a = SqlProcedureResultCache.KeyHash(Key("tenant-a", "app-a", "[{\"name\":\"@Year\",\"value\":\"2026\"}]"));
        Check(a.Length == 32 && a.SequenceEqual(SqlProcedureResultCache.KeyHash(Key("tenant-a", "app-a", "[{\"name\":\"@Year\",\"value\":\"2026\"}]")))
            && !a.SequenceEqual(SqlProcedureResultCache.KeyHash(Key("tenant-a", "app-a", "[{\"name\":\"@Year\",\"value\":\"2025\"}]")))
            && !a.SequenceEqual(SqlProcedureResultCache.KeyHash(Key("tenant-b", "app-a", "[{\"name\":\"@Year\",\"value\":\"2026\"}]")))
            && !a.SequenceEqual(SqlProcedureResultCache.KeyHash(Key("tenant-a", "app-b", "[{\"name\":\"@Year\",\"value\":\"2026\"}]"))),
            "procedure cache: results are keyed per tenant, app and parameter values");

        // Build: the captured rows are read last, every column quoted, before the rollback; the procedure still runs on the reader.
        var request = new QueryRequest(1, Dataset.Id, ["department"], [new("headcount", "sum", "total")], [], [], 100);
        var query = SqlQueryCompiler.Compile(request, Dataset, Source, "q0_");
        var dump = SqlProcedureSource.CaptureDump(Inspection);
        var (text, parameters) = SqlProcedureSource.WrapMany([query, dump], Source, Inspection);
        Check(dump.CommandText == "SELECT [Department], [Head]]count] FROM #drp_source" && dump.Parameters.Count == 0
            && text.IndexOf(query.CommandText, StringComparison.Ordinal) < text.IndexOf(dump.CommandText, StringComparison.Ordinal)
            && text.IndexOf(dump.CommandText, StringComparison.Ordinal) < text.IndexOf("ROLLBACK TRANSACTION", StringComparison.Ordinal)
            && text.EndsWith("ROLLBACK TRANSACTION;", StringComparison.Ordinal) && !text.Contains("COMMIT", StringComparison.OrdinalIgnoreCase)
            && !text.Contains("reporting_cache", StringComparison.Ordinal) && parameters.Any(item => item.Name == "@drp_a0"),
            "procedure cache: the build copies every captured column after the queries and before the rollback, and the reader batch never writes the cache");

        // Read: a cached result is queried like a table, with the same compiler, quoting and bound values.
        var cached = Source with { ObjectType = SourceObjectTypes.Table, SchemaName = SqlProcedureResultCache.SchemaName, ObjectName = name, ProcedureArguments = null };
        var read = SqlQueryCompiler.Compile(request with { Filters = [new("department", "eq", JsonDocument.Parse("\"Sales'; DROP TABLE x;--\"").RootElement)] }, Dataset, cached);
        Check(read.CommandText.Contains($"FROM [reporting_cache].[{name}]", StringComparison.Ordinal)
            && read.CommandText.Contains("[Head]]count]", StringComparison.Ordinal)
            && !read.CommandText.Contains("#drp_source", StringComparison.Ordinal) && !read.CommandText.Contains("EXEC", StringComparison.OrdinalIgnoreCase)
            && !read.CommandText.Contains("DROP", StringComparison.OrdinalIgnoreCase)
            && read.Parameters.Any(item => Equals(item.Value, "Sales'; DROP TABLE x;--")),
            "procedure cache: answering from a cached result is a plain parameterised SELECT on the generated table");

        // Contracts: both fields are optional and omitted when absent.
        var options = ContractJson.CreateOptions();
        var plain = JsonSerializer.Serialize(new QueryResult([], [], false), options);
        var asOf = JsonSerializer.Serialize(new QueryResult([], [], false, new DateTimeOffset(2026, 12, 4, 3, 32, 0, TimeSpan.Zero)), options);
        Check(!plain.Contains("dataAsOf", StringComparison.Ordinal) && asOf.Contains("\"dataAsOf\":\"2026-12-04T03:32:00+00:00\"", StringComparison.Ordinal),
            "procedure cache: dataAsOf is sent only for a cached result");
        var parsed = JsonSerializer.Deserialize<QueryRequest>("""{"schemaVersion":1,"datasetId":"hr.headcount","dimensions":[],"measures":[],"filters":[],"sort":[],"limit":10,"sourceCache":"refresh"}""", options);
        var omitted = JsonSerializer.Serialize(request, options);
        var nullRejected = false;
        try { JsonSerializer.Deserialize<QueryRequest>("""{"schemaVersion":1,"datasetId":"hr.headcount","dimensions":[],"measures":[],"filters":[],"sort":[],"limit":10,"sourceCache":null}""", options); }
        catch (JsonException) { nullRejected = true; }
        Check(parsed?.SourceCache == "refresh" && !omitted.Contains("sourceCache", StringComparison.Ordinal) && nullRejected,
            "procedure cache: sourceCache round-trips, is omitted when absent and cannot be null");
        return checks;
    }
}
