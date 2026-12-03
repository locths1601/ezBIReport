using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SmokeTests;

/// <summary>ADR-023: view, table and stored procedure sources. No SQL connection is opened.</summary>
public static class SourceObjectChecks
{
    private static int checks;
    private static void Check(bool condition, string name)
    {
        if (!condition) throw new InvalidOperationException($"FAIL: {name}");
        Console.WriteLine($"PASS: {name}"); checks++;
    }

    private static bool Rejected(Action action)
    {
        try { action(); return false; }
        catch (PlatformException error) when (error.Status == 400) { return true; }
    }

    private static bool Throws<T>(Action action) where T : Exception
    {
        try { action(); return false; }
        catch (T) { return true; }
    }

    private sealed class Slot : IDisposable
    {
        public bool Released { get; private set; }
        public void Dispose() => Released = true;
    }

    private static readonly DatasetDefinition Dataset = new(1, "hr.headcount", 1, "Headcount", "", "One row per department",
    [
        new("department", "Department", "string", "dimension", ["count"], true, true),
        new("headcount", "Headcount", "integer", "measure", ["sum"], true, true),
        new("hireDate", "Hire date", "date", "dimension", ["count"], true, true)
    ]);

    private static DatasetSource Source(string type, IReadOnlyList<ProcedureArgument>? arguments = null) =>
        new("tenant-a", "hr.headcount", 1, "hr", "env:DRP_SOURCE_HR", "sql01", "Hr", "rpt", "usp_Headcount]",
            new Dictionary<string, string>(StringComparer.Ordinal) { ["department"] = "Department", ["headcount"] = "Headcount", ["hireDate"] = "HireDate" },
            ObjectType: type, ProcedureArguments: arguments);

    private static readonly DatasetSourceParameter[] Parameters =
    [
        new("@AsOfDate", "date", "date", 3, 10, 0),
        new("@Department", "nvarchar", "string", 100, 0, 0),
        new("@MinLevel", "tinyint", "integer", 1, 3, 0)
    ];

    private static readonly DatasetSourceInspection Inspection = new(42, "CREATE PROCEDURE rpt.usp_Headcount ...",
    [
        new(1, "c1", "Department", "nvarchar", "string", 200, 0, 0, true),
        new(2, "c2", "Headcount", "int", "integer", 4, 10, 0, false),
        new(3, "c3", "HireDate", "date", "date", 3, 10, 0, true),
        new(4, "c4", "Salary]", "decimal", "decimal", 9, 18, 2, true)
    ], Parameters);

    public static int Run()
    {
        checks = 0;
        // Registration rules.
        Check(DataSourceRules.ViewRegistration(new("rpt", "v_Headcount", "Headcount")) == "view"
            && DataSourceRules.ViewRegistration(new("dbo", "Employees", "Employees", "table")) == "table"
            && DataSourceRules.ViewRegistration(new("rpt", "usp_Headcount", "Headcount", "procedure", [new("@AsOfDate", "2026-11-19")])) == "procedure",
            "source objects: view (default), table and procedure registrations are accepted");
        Check(Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "function")))
            && Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "View")))
            && Rejected(() => DataSourceRules.ViewRegistration(new("dbo", "Employees", "Employees", "table", [new("@a", "1")])))
            && Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "procedure", [new("AsOf", "1")])))
            && Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "procedure", [new("@a;DROP", "1")])))
            && Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "procedure", [new("@a", "1"), new("@A", "2")])))
            && Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "procedure", Enumerable.Range(0, 21).Select(i => new ProcedureArgument($"@p{i}", "1")).ToArray())))
            && Rejected(() => DataSourceRules.ViewRegistration(new("rpt", "x", "X", "procedure", [new("@a", "line\nbreak")])))
            && Rejected(() => DataSourceRules.ViewRegistration(new("sys", "objects", "X", "table"))),
            "source objects: unknown types, parameters on tables, bad or duplicate names, too many parameters and system schemas are rejected");

        // Candidate search: the type is required; blank text is no filter; text is trimmed, bounded and kept literal.
        Check(DataSourceRules.CandidateSearch(new("procedure", " BIReport ")) == new ViewCandidateSearch("procedure", "BIReport")
            && DataSourceRules.CandidateSearch(new("view", "   ")) == new ViewCandidateSearch("view", null)
            && DataSourceRules.CandidateSearch(new("table")) == new ViewCandidateSearch("table", null)
            && DataSourceRules.CandidateSearch(new("table", "50%_off")) == new ViewCandidateSearch("table", "50%_off")
            && Rejected(() => DataSourceRules.CandidateSearch(null))
            && Rejected(() => DataSourceRules.CandidateSearch(new("View")))
            && Rejected(() => DataSourceRules.CandidateSearch(new("function", "x")))
            && Rejected(() => DataSourceRules.CandidateSearch(new("view", new string('x', DataSourceRules.MaxCandidateSearchText + 1))))
            && Rejected(() => DataSourceRules.CandidateSearch(new("view", "a\nb"))),
            "candidate search: type must be known, text is trimmed, bounded and free of control characters");
        Check(SqlDatasetSchemaInspector.ParameterSqlTypes.All(type => SqlDatasetSchemaInspector.LogicalType(type) is not null)
            && new[] { "datetime", "bit", "uniqueidentifier", "float", "xml" }.All(type => SqlDatasetSchemaInspector.LogicalType(type) is null && !SqlDatasetSchemaInspector.ParameterSqlTypes.Contains(type)),
            "candidate search: the server-side parameter type filter lists exactly the types a procedure parameter may have");

        // Parameter binding.
        var bound = SqlProcedureSource.Bind(Parameters, [new("@department", "Kỹ thuật"), new("@AsOfDate", "2026-11-19"), new("@MinLevel", "2")]);
        Check(bound.Select(item => item.Value.Name).SequenceEqual(["@drp_a0", "@drp_a1", "@drp_a2"])
            && bound[0].Value.Type == DbType.Date && bound[1].Value.Type == DbType.String && (string)bound[1].Value.Value == "Kỹ thuật" && bound[1].Value.Size == 50
            && bound[2].Value.Type == DbType.Int64 && (long)bound[2].Value.Value == 2,
            "procedure parameters: values are matched case-insensitively and bound as typed SQL parameters");
        Check(Rejected(() => SqlProcedureSource.Bind(Parameters, [new("@AsOfDate", "2026-11-19"), new("@Department", "x")]))
            && Rejected(() => SqlProcedureSource.Bind(Parameters, [new("@AsOfDate", "19/11/2026"), new("@Department", "x"), new("@MinLevel", "1")]))
            && Rejected(() => SqlProcedureSource.Bind(Parameters, [new("@AsOfDate", "2026-11-19"), new("@Department", new string('x', 51)), new("@MinLevel", "1")]))
            && Rejected(() => SqlProcedureSource.Bind(Parameters, [new("@AsOfDate", "2026-11-19"), new("@Department", "x"), new("@MinLevel", "256")]))
            && Rejected(() => SqlProcedureSource.Bind(Parameters, [new("@AsOfDate", "2026-11-19"), new("@Department", "x"), new("@MinLevel", "1"), new("@Extra", "1")])),
            "procedure parameters: missing, malformed, too long, out-of-range and unknown values are rejected");

        // Compiled batch.
        var request = new QueryRequest(1, "hr.headcount", ["department"], [new("headcount", "sum", "total")], [], [], 50);
        var table = SqlQueryCompiler.Compile(request, Dataset, Source(SourceObjectTypes.Table));
        Check(table.CommandText.Contains("FROM [rpt].[usp_Headcount]]]", StringComparison.Ordinal), "table sources compile to a quoted SELECT exactly like views");
        var arguments = new ProcedureArgument[] { new("@AsOfDate", "2026-11-19"), new("@Department", "x'); DROP TABLE dbo.Employees;--"), new("@MinLevel", "1") };
        var procedureSource = Source(SourceObjectTypes.Procedure, arguments);
        var batch = SqlProcedureSource.Wrap(SqlQueryCompiler.Compile(request, Dataset, procedureSource), procedureSource, Inspection);
        var text = batch.CommandText;
        Check(text.Contains("CREATE TABLE #drp_source ([Department] nvarchar(100) COLLATE DATABASE_DEFAULT NULL, [Headcount] int NULL, [HireDate] date NULL, [Salary]]] decimal(18,2) NULL)", StringComparison.Ordinal)
            && text.Contains("INSERT INTO #drp_source ([Department], [Headcount], [HireDate], [Salary]]]) EXEC [rpt].[usp_Headcount]]] @AsOfDate = @drp_a0, @Department = @drp_a1, @MinLevel = @drp_a2;", StringComparison.Ordinal)
            && text.Contains("FROM [#drp_source]", StringComparison.Ordinal) && !text.Contains("FROM [rpt]", StringComparison.Ordinal),
            "procedure sources capture the result into a temporary table with quoted names and rebuilt column types");
        Check(text.IndexOf("BEGIN TRANSACTION;", StringComparison.Ordinal) < text.IndexOf("EXEC [rpt]", StringComparison.Ordinal)
            && text.TrimEnd().EndsWith("ROLLBACK TRANSACTION;", StringComparison.Ordinal) && text.StartsWith("SET NOCOUNT ON; SET XACT_ABORT ON;", StringComparison.Ordinal)
            && text.Contains("IF @@ROWCOUNT > @drp_max_rows THROW 51030", StringComparison.Ordinal)
            && (int)batch.Parameters.Single(item => item.Name == "@drp_max_rows").Value == SqlProcedureSource.MaxRows,
            "procedure batches run inside a transaction that is always rolled back and stop above the row limit");
        Check(!text.Contains("DROP TABLE dbo.Employees", StringComparison.Ordinal) && batch.Parameters.Any(item => item.Name == "@drp_a1" && ((string)item.Value).Contains("DROP TABLE", StringComparison.Ordinal))
            && batch.Parameters.Select(item => item.Name).Distinct().Count() == batch.Parameters.Count,
            "procedure parameter values are bound, never inlined, and do not collide with query parameters");
        var hostile = Inspection with { Columns = [new(1, "c1", "Name", "xml", "string", -1, 0, 0, true)] };
        var refused = false;
        try { SqlProcedureSource.Wrap(SqlQueryCompiler.Compile(request, Dataset, procedureSource), procedureSource, hostile); }
        catch (PlatformException error) when (error.Status == 409) { refused = true; }
        Check(refused, "procedure capture tables refuse column types outside the allowlist");

        // Stored metadata.
        var defaults = SqlProcedureSource.ReadMetadata(null, null);
        Check(defaults.ObjectType == SourceObjectTypes.View && defaults.Arguments is null
            && SqlProcedureSource.ReadMetadata("Table", null).ObjectType == SourceObjectTypes.Table
            && SqlProcedureSource.ReadMetadata("Procedure", SqlProcedureSource.SerializeArguments(arguments)).Arguments!.Count == 3,
            "source object metadata round-trips kinds and procedure values");
        var corrupt = new[] { ("Function", (string?)null), ("View", "[]"), ("Procedure", "{bad"), ("Procedure", "[{\"name\":\"x\",\"value\":\"1\"}]") };
        Check(corrupt.All(item => { try { SqlProcedureSource.ReadMetadata(item.Item1, item.Item2); return false; } catch (PlatformException error) { return error.Status == 503; } }),
            "malformed source object metadata fails closed");

        // Schema evidence: view hashes keep their original shape; other kinds add their type and parameters.
        var inspector = new SqlDatasetSchemaInspector(new SqlMetadataConnectionFactory("Server=localhost;Database=DrpMetadata;Integrated Security=True;Encrypt=True;"), new EnvironmentConnectionSecretProvider());
        var id = Guid.Parse("771fd594-30ba-45d2-b25f-f8b57c7d0cba");
        var draft = new DatasetDraftWrite("hr.headcount", id.ToString("D"), "Headcount", "", "One row per department", []);
        var view = Source(SourceObjectTypes.View);
        var viewInspection = new DatasetSourceInspection(42, "CREATE VIEW ...", Inspection.Columns);
        var original = SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new
        {
            Id = id, AppId = "studio", view.TenantId, view.SourceAlias, view.SecretReference, view.ServerName, view.DatabaseName, view.SchemaName, view.ObjectName,
            viewInspection.ObjectId, viewInspection.Definition, viewInspection.Columns, Draft = draft
        }, ContractJson.CreateOptions())));
        Check(inspector.ComputeHash(id, "studio", view, viewInspection, draft).SequenceEqual(original), "existing view datasets keep the same schema hash");
        var procedureHash = inspector.ComputeHash(id, "studio", procedureSource, Inspection, draft);
        var changedValue = inspector.ComputeHash(id, "studio", procedureSource with { ProcedureArguments = [.. arguments[..2], new("@MinLevel", "2")] }, Inspection, draft);
        var asTable = inspector.ComputeHash(id, "studio", procedureSource with { ObjectType = SourceObjectTypes.Table, ProcedureArguments = null }, Inspection with { Parameters = null }, draft);
        Check(!procedureHash.SequenceEqual(changedValue) && !procedureHash.SequenceEqual(asTable) && !asTable.SequenceEqual(inspector.ComputeHash(id, "studio", view, Inspection with { Parameters = null }, draft)),
            "schema evidence changes with the object type and procedure parameter values");

        // ADR-023 amendment: shapes captured by running an undescribable procedure once at approval.
        var captured = SqlProcedureSource.CapturedColumns(
        [
            ("EmployeeATID", "nvarchar", 30, 0, 0, false), ("JoinedDate", "datetime", 8, 23, 3, true), ("DirectManager", "nvarchar", int.MaxValue, 0, 0, true),
            ("NamNghiViec", "int", 4, 10, 0, true), ("Rate", "decimal", 17, 18, 2, true), ("Code", "varchar", 20, 0, 0, true)
        ]);
        Check(captured.Select(column => (column.Id, column.SqlType, column.DataType, column.MaxLength)).SequenceEqual(
            [("c1", "nvarchar", "string", (short)60), ("c2", "date", "date", (short)3), ("c3", "nvarchar", "string", (short)-1), ("c4", "int", "integer", (short)4), ("c5", "decimal", "decimal", (short)17), ("c6", "varchar", "string", (short)20)])
            && SqlProcedureSource.ColumnType(captured[1]) == "date" && SqlProcedureSource.ColumnType(captured[2]) == "nvarchar(max) COLLATE DATABASE_DEFAULT",
            "captured procedure columns: date and time types become date, lengths become catalog byte lengths");
        Check(Rejected(() => SqlProcedureSource.CapturedColumns([]))
            && Rejected(() => SqlProcedureSource.CapturedColumns([("A", "int", 4, 10, 0, true), ("a", "int", 4, 10, 0, true)]))
            && Rejected(() => SqlProcedureSource.CapturedColumns([("", "int", 4, 10, 0, true)]))
            && Rejected(() => SqlProcedureSource.CapturedColumns([("Doc", "xml", -1, 0, 0, true)])),
            "captured procedure columns: empty results, duplicate or blank names and unsupported types are rejected");
        var flag = SqlProcedureSource.CapturedColumns([("IsBirthdayThisMonth", "bit", 1, 1, 0, true)])[0];
        Check(flag.SqlType == "tinyint" && flag.DataType == "integer" && SqlProcedureSource.ColumnType(flag) == "tinyint"
            && SqlProcedureSource.ReadCapturedColumns(SourceObjectTypes.Procedure, SqlProcedureSource.SerializeColumns([flag]))!.Single() == flag,
            "captured procedure columns: bit is read as tinyint 0/1 and survives the stored round trip");
        (string?, string, int, int, int, bool)[] Wide(int count) => Enumerable.Range(1, count).Select(index => ((string?)$"Col{index}", "int", 4, 10, 0, true)).ToArray();
        Check(SqlProcedureSource.CapturedColumns(Wide(SqlDatasetSchemaInspector.MaxColumns)).Count == 200
            && Rejected(() => SqlProcedureSource.CapturedColumns(Wide(SqlDatasetSchemaInspector.MaxColumns + 1))),
            "captured procedure columns: up to 200 columns are accepted, 201 are rejected");
        var stored = SqlProcedureSource.SerializeColumns(captured);
        Check(SqlProcedureSource.ReadCapturedColumns(SourceObjectTypes.Procedure, stored)!.SequenceEqual(captured)
            && SqlProcedureSource.ReadCapturedColumns(SourceObjectTypes.Procedure, null) is null,
            "captured procedure columns round-trip through metadata");
        var badStored = new[] { (SourceObjectTypes.View, stored), (SourceObjectTypes.Procedure, "[]"), (SourceObjectTypes.Procedure, "{bad"),
            (SourceObjectTypes.Procedure, stored.Replace("\"c2\"", "\"c9\"", StringComparison.Ordinal)), (SourceObjectTypes.Procedure, stored.Replace("\"int\"", "\"bit\"", StringComparison.Ordinal)) };
        if (!stored.Contains("\"int\"", StringComparison.Ordinal)) throw new InvalidOperationException("FAIL: captured column fixture has no int column");
        Check(badStored.All(item => { try { SqlProcedureSource.ReadCapturedColumns(item.Item1, item.Item2); return false; } catch (PlatformException error) { return error.Status == 503; } }),
            "malformed captured procedure columns fail closed");
        var capturedSource = procedureSource with { CapturedColumns = captured };
        var capturedInspection = Inspection with { Columns = captured, ResultCaptured = true };
        Check(inspector.ComputeHash(id, "studio", capturedSource, capturedInspection, draft).SequenceEqual(inspector.ComputeHash(id, "studio", capturedSource, capturedInspection with { ResultCaptured = false }, draft))
            && !inspector.ComputeHash(id, "studio", capturedSource, capturedInspection, draft).SequenceEqual(inspector.ComputeHash(id, "studio", capturedSource, capturedInspection with { Columns = captured.Take(5).ToArray() }, draft)),
            "captured columns are schema evidence; the capture flag itself is not");

        // ADR-023 amendment 2: queries arriving together share one run of the procedure.
        var filtered = request with { Filters = [new("department", "eq", JsonSerializer.SerializeToElement("Kỹ thuật"))] };
        var first = SqlQueryCompiler.Compile(filtered, Dataset, procedureSource, "q0_");
        var second = SqlQueryCompiler.Compile(filtered with { TopN = new("total", 5, "top") }, Dataset, procedureSource, "q1_");
        Check(first.Parameters.Select(item => item.Name).SequenceEqual(["@q0_take", "@q0_p0"]) && first.CommandText.Contains("@q0_p0", StringComparison.Ordinal)
            && second.Parameters.Select(item => item.Name).SequenceEqual(["@q1_take", "@q1_topn", "@q1_p0"]) && !second.CommandText.Contains("@take", StringComparison.Ordinal),
            "batched queries: every parameter carries its query's prefix");
        Check(Throws<ArgumentException>(() => SqlQueryCompiler.Compile(request, Dataset, procedureSource, "x;--"))
            && Throws<ArgumentException>(() => SqlQueryCompiler.Compile(request, Dataset, procedureSource, "q@0")),
            "batched queries: a prefix must be letters, digits or underscores");
        var many = SqlProcedureSource.WrapMany([first, second], procedureSource, Inspection);
        var manyText = many.CommandText;
        Check(manyText.Split("EXEC [rpt]").Length == 2 && manyText.IndexOf(first.CommandText, StringComparison.Ordinal) < manyText.IndexOf(second.CommandText, StringComparison.Ordinal)
            && manyText.IndexOf("INSERT INTO #drp_source", StringComparison.Ordinal) < manyText.IndexOf(first.CommandText, StringComparison.Ordinal)
            && manyText.TrimEnd().EndsWith("ROLLBACK TRANSACTION;", StringComparison.Ordinal)
            && many.Parameters.Select(item => item.Name).Distinct(StringComparer.OrdinalIgnoreCase).Count() == many.Parameters.Count,
            "batched queries: one capture of the procedure, then each query in order, then rollback");
        Check(Throws<InvalidOperationException>(() => SqlProcedureSource.WrapMany([first, first], procedureSource, Inspection))
            && Throws<InvalidOperationException>(() => SqlProcedureSource.WrapMany([], procedureSource, Inspection)),
            "batched queries: duplicate parameter names and empty batches are refused");

        var batcher = new ProcedureQueryBatcher(TimeSpan.FromMilliseconds(40), maxBatch: 3);
        var runs = new List<int>();
        ProcedureQueryBatcher.BatchRunner runner = async requests =>
        {
            lock (runs) runs.Add(requests.Count);
            await Task.Yield();
            return requests.Select(item => item.Limit == 13
                ? ((QueryResult?)null, (Exception?)new PlatformException(413, "query_result_too_large", "Too large."))
                : (new QueryResult([], [], false) as QueryResult, (Exception?)null)).ToList();
        };
        var slots = Enumerable.Range(0, 5).Select(_ => new Slot()).ToArray();
        var tasks = Enumerable.Range(0, 5).Select(index => batcher.RunAsync("tenant\napp\nhr.headcount\n1\nAB", request with { Limit = index == 1 ? 13 : 50 }, slots[index], runner, CancellationToken.None)).ToArray();
        var other = batcher.RunAsync("tenant\napp\nhr.other\n1\nCD", request, new Slot(), runner, CancellationToken.None);
        var outcomes = tasks.Select(task => { try { task.GetAwaiter().GetResult(); return "ok"; } catch (PlatformException error) { return error.Status.ToString(System.Globalization.CultureInfo.InvariantCulture); } }).ToArray();
        other.GetAwaiter().GetResult();
        Check(runs.OrderBy(count => count).SequenceEqual([1, 2, 3]) && outcomes.SequenceEqual(["ok", "413", "ok", "ok", "ok"]),
            "procedure batcher: requests for one dataset share runs (at most the batch size), other datasets run apart, errors stay per request");
        Check(!slots[0].Released && slots.Skip(1).Count(slot => slot.Released) >= 3,
            "procedure batcher: the leader keeps its concurrency slot, requests that join a run give theirs back");
        var failing = new ProcedureQueryBatcher(TimeSpan.FromMilliseconds(10));
        var failed = Enumerable.Range(0, 2).Select(_ => failing.RunAsync("k", request, new Slot(), _ => throw new TimeoutException("down"), CancellationToken.None)).ToArray();
        Check(failed.All(task => { try { task.GetAwaiter().GetResult(); return false; } catch (TimeoutException) { return true; } }),
            "procedure batcher: a failed run fails every request in it");

        // ADR-024: parameters viewers may change.
        var withParameters = Dataset with { Parameters = [new("@AsOfDate", "Ngày chốt", "date", "2026-11-19"), new("@MinLevel", "Cấp tối thiểu", "integer", "1")] };
        var chosenValues = request with { Parameters = [new("@asofdate", "2025-12-31"), new("@MinLevel", "3")] };
        Validation.Query(chosenValues, withParameters);
        Check(Rejected(() => Validation.Query(chosenValues, Dataset))
            && Rejected(() => Validation.Query(request with { Parameters = [new("@Department", "x")] }, withParameters))
            && Rejected(() => Validation.Query(request with { Parameters = [new("@AsOfDate", "31/12/2025")] }, withParameters))
            && Rejected(() => Validation.Query(request with { Parameters = [new("@MinLevel", "two")] }, withParameters))
            && Rejected(() => Validation.Query(request with { Parameters = [new("@MinLevel", "1"), new("@minlevel", "2")] }, withParameters))
            && Rejected(() => Validation.Query(request with { Parameters = [new("@AsOfDate", "2025-12-31\n")] }, withParameters)),
            "runtime parameters: only declared parameters, once each, with values of the declared type");
        var effectiveValues = SqlProcedureSource.EffectiveArguments(arguments, [new("@minlevel", "3")]);
        Check(effectiveValues.Select(item => $"{item.Name}={item.Value}").SequenceEqual(["@AsOfDate=2026-11-19", "@Department=x'); DROP TABLE dbo.Employees;--", "@MinLevel=3"])
            && Throws<PlatformException>(() => SqlProcedureSource.EffectiveArguments(arguments, [new("@Other", "1")])),
            "runtime parameters: viewer values override the approved defaults by name and keep the declared spelling");
        var runtimeBatch = SqlProcedureSource.WrapMany([SqlQueryCompiler.Compile(request, Dataset, procedureSource, "q0_")], procedureSource with { ProcedureArguments = effectiveValues }, Inspection);
        Check(runtimeBatch.Parameters.Any(item => item.Name == "@drp_a2" && (long)item.Value == 3) && !runtimeBatch.CommandText.Contains("= 3", StringComparison.Ordinal),
            "runtime parameters: viewer values are bound as typed parameters, never inlined");
        var plain = JsonSerializer.Serialize(Dataset, ContractJson.CreateOptions());
        Check(!plain.Contains("parameters", StringComparison.Ordinal) && JsonSerializer.Serialize(withParameters, ContractJson.CreateOptions()).Contains("\"defaultValue\":\"2026-11-19\"", StringComparison.Ordinal)
            && !JsonSerializer.Serialize(new DatasetDraftWrite("a", "b", "c", "", "d", []), ContractJson.CreateOptions()).Contains("parameters", StringComparison.Ordinal),
            "runtime parameters: definitions and drafts without parameters serialize exactly as before (hashes unchanged)");
        var storedDashboard = new ArtifactDefinition(1, "dashboard", "With values", Widgets: [new("w1", "table", request with { Parameters = [new("@AsOfDate", "2025-12-31")] }, new(0, 0, 6, 4))]);
        Check(Rejected(() => Validation.Queries(storedDashboard)), "runtime parameters: saved reports and dashboards cannot store parameter values");
        // The draft hashed at publication must be rebuilt exactly at query time, parameters included.
        var evidenceSource = procedureSource with { ApprovedViewId = id, ColumnMappings = new Dictionary<string, string>(StringComparer.Ordinal) { ["department"] = "Department", ["headcount"] = "Headcount" } };
        var authored = new DatasetDraftWrite("hr.headcount", id.ToString("D"), "Headcount", "", "One row per department",
            [new("c1", "department", "Department", "dimension", ["count"], true, true), new("c2", "headcount", "Headcount", "measure", ["sum"], true, true)],
            [new("@AsOfDate", "Ngày chốt")]);
        var publishedDefinition = new DatasetDefinition(1, "hr.headcount", 1, "Headcount", "", "One row per department",
            [new("department", "Department", "string", "dimension", ["count"], true, true), new("headcount", "Headcount", "integer", "measure", ["sum"], true, true)],
            [new("@AsOfDate", "Ngày chốt", "date", "2026-11-19")]);
        var rebuilt = SqlQueryExecutor.ReconstructDraft(publishedDefinition, evidenceSource, Inspection);
        Check(inspector.ComputeHash(id, "studio", evidenceSource, Inspection, rebuilt).SequenceEqual(inspector.ComputeHash(id, "studio", evidenceSource, Inspection, authored))
            && SqlQueryExecutor.ReconstructDraft(publishedDefinition with { Parameters = null }, evidenceSource, Inspection).Parameters is null,
            "runtime parameters: the published draft is rebuilt with its parameters, so the schema evidence matches");
        return checks;
    }
}
