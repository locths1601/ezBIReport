using System.Data;
using System.Globalization;
using System.Text;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// ADR-023: runs an approved stored procedure as a dataset source. The procedure result is captured
/// into a temporary table inside a transaction that is always rolled back, then the normal compiled
/// query runs over that table. Identifiers come from catalog metadata and are quoted; column types
/// are rebuilt from an allowlist and integers; parameter values are always bound, never inlined.
/// </summary>
public static class SqlProcedureSource
{
    public const string TableName = "#drp_source";
    public const int MaxRows = 100_000;
    public const int RowLimitError = 51030;

    /// <summary>
    /// Matches fixed values to the procedure's parameters: every parameter needs exactly one value
    /// that parses as its SQL type. Returns the bound parameters in declaration order.
    /// </summary>
    public static IReadOnlyList<(DatasetSourceParameter Parameter, SqlQueryParameter Value)> Bind(
        IReadOnlyList<DatasetSourceParameter> parameters, IReadOnlyList<ProcedureArgument>? arguments)
    {
        arguments ??= [];
        var byName = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var argument in arguments)
            if (argument is null || !DataSourceRules.IsParameterName(argument.Name) || !byName.TryAdd(argument.Name, argument.Value ?? ""))
                throw Invalid("Each parameter needs a unique name such as @FromDate.");
        if (byName.Keys.Any(name => !parameters.Any(parameter => string.Equals(parameter.Name, name, StringComparison.OrdinalIgnoreCase))))
            throw Invalid("A value was given for a parameter that the procedure does not have.");
        var bound = new List<(DatasetSourceParameter, SqlQueryParameter)>(parameters.Count);
        for (var index = 0; index < parameters.Count; index++)
        {
            var parameter = parameters[index];
            if (!byName.TryGetValue(parameter.Name, out var text)) throw Invalid($"Enter a value for {parameter.Name}.");
            bound.Add((parameter, Value(parameter, $"@drp_a{index}", text)));
        }
        return bound;
    }

    private static SqlQueryParameter Value(DatasetSourceParameter parameter, string name, string text)
    {
        var invariant = CultureInfo.InvariantCulture;
        switch (parameter.DataType)
        {
            case "string":
                var unicode = parameter.SqlType is "nvarchar" or "nchar";
                var size = parameter.MaxLength < 0 ? -1 : unicode ? parameter.MaxLength / 2 : parameter.MaxLength;
                if (size >= 0 && text.Length > size) throw Invalid($"{parameter.Name} accepts at most {size} characters.");
                return new(name, unicode ? DbType.String : DbType.AnsiString, text, size);
            case "integer":
                if (!long.TryParse(text, NumberStyles.AllowLeadingSign, invariant, out var number)) throw Invalid($"{parameter.Name} must be a whole number.");
                var (min, max) = parameter.SqlType switch
                {
                    "tinyint" => (0L, 255L),
                    "smallint" => (short.MinValue, (long)short.MaxValue),
                    "int" => (int.MinValue, (long)int.MaxValue),
                    _ => (long.MinValue, long.MaxValue)
                };
                if (number < min || number > max) throw Invalid($"{parameter.Name} is out of range for {parameter.SqlType}.");
                return new(name, DbType.Int64, number);
            case "decimal":
                if (!decimal.TryParse(text, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, invariant, out var amount))
                    throw Invalid($"{parameter.Name} must be a number such as 1234.5.");
                return new(name, DbType.Decimal, amount, Precision: 38, Scale: (byte)Math.Min((int)amount.Scale, 38));
            case "date":
                if (!DateOnly.TryParseExact(text, "yyyy-MM-dd", invariant, DateTimeStyles.None, out var date)) throw Invalid($"{parameter.Name} must be a date as yyyy-MM-dd.");
                return new(name, DbType.Date, date.ToDateTime(TimeOnly.MinValue));
            default:
                throw Invalid($"{parameter.Name} has an unsupported type.");
        }
    }

    /// <summary>SQL type text for the capture table, rebuilt from the allowlisted type name and integer facets.</summary>
    public static string ColumnType(DatasetSourceColumn column)
    {
        string Length(int chars) => chars < 0 ? "max" : Math.Clamp(chars, 1, 8000).ToString(CultureInfo.InvariantCulture);
        return column.SqlType switch
        {
            "nvarchar" or "nchar" => $"{column.SqlType}({Length(column.MaxLength < 0 ? -1 : Math.Min(column.MaxLength / 2, 4000))}) COLLATE DATABASE_DEFAULT",
            "varchar" or "char" => $"{column.SqlType}({Length(column.MaxLength)}) COLLATE DATABASE_DEFAULT",
            "tinyint" or "smallint" or "int" or "bigint" or "money" or "smallmoney" or "date" => column.SqlType,
            "decimal" or "numeric" when column.Precision is >= 1 and <= 38 && column.Scale <= column.Precision
                => $"{column.SqlType}({column.Precision.ToString(CultureInfo.InvariantCulture)},{column.Scale.ToString(CultureInfo.InvariantCulture)})",
            _ => throw new PlatformException(409, "source_schema_changed", "The published dataset source no longer matches its approved schema.")
        };
    }

    /// <summary>Wraps a query compiled against <see cref="TableName"/> into the capture-and-rollback batch.</summary>
    public static CompiledSqlQuery Wrap(CompiledSqlQuery query, DatasetSource source, DatasetSourceInspection inspection)
    {
        var batch = WrapMany([query], source, inspection);
        return new(batch.CommandText, batch.Parameters, query.Columns);
    }

    /// <summary>
    /// ADR-023 amendment 2: runs the procedure once and then every query over the captured rows, one
    /// result set per query, in order. Queries must be compiled with distinct parameter prefixes.
    /// </summary>
    public static (string CommandText, IReadOnlyList<SqlQueryParameter> Parameters) WrapMany(IReadOnlyList<CompiledSqlQuery> queries, DatasetSource source, DatasetSourceInspection inspection)
    {
        if (queries.Count == 0) throw new InvalidOperationException("No queries to run.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var parameter in queries.SelectMany(item => item.Parameters))
            if (!names.Add(parameter.Name) || parameter.Name.StartsWith("@drp_", StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Batched queries need distinct parameter names.");
        if (source.ObjectType != SourceObjectTypes.Procedure || inspection.Parameters is null) throw new InvalidOperationException("Not a procedure source.");
        var bound = Bind(inspection.Parameters, source.ProcedureArguments);
        var sql = new StringBuilder();
        sql.Append("SET NOCOUNT ON; SET XACT_ABORT ON;\n");
        sql.Append("DROP TABLE IF EXISTS ").Append(TableName).Append(";\n");
        sql.Append("CREATE TABLE ").Append(TableName).Append(" (")
           .Append(string.Join(", ", inspection.Columns.Select(column => $"{Quote(column.Name)} {ColumnType(column)} NULL")))
           .Append(");\n");
        sql.Append("BEGIN TRANSACTION;\n");
        sql.Append("INSERT INTO ").Append(TableName).Append(" (")
           .Append(string.Join(", ", inspection.Columns.Select(column => Quote(column.Name))))
           .Append(") EXEC ").Append(Quote(source.SchemaName)).Append('.').Append(Quote(source.ObjectName));
        if (bound.Count > 0) sql.Append(' ').Append(string.Join(", ", bound.Select(item => $"{item.Parameter.Name} = {item.Value.Name}")));
        sql.Append(";\n");
        sql.Append("IF @@ROWCOUNT > @drp_max_rows THROW ").Append(RowLimitError.ToString(CultureInfo.InvariantCulture)).Append(", N'The stored procedure returned more rows than allowed.', 1;\n");
        foreach (var query in queries) sql.Append(query.CommandText).Append(";\n");
        sql.Append("ROLLBACK TRANSACTION;");
        var parameters = queries.SelectMany(query => query.Parameters).Concat(bound.Select(item => item.Value)).Append(new SqlQueryParameter("@drp_max_rows", DbType.Int32, MaxRows)).ToArray();
        return (sql.ToString(), parameters);
    }

    /// <summary>ADR-037: every captured column, in capture order, for the copy into the design-time cache.</summary>
    public static CompiledSqlQuery CaptureDump(DatasetSourceInspection inspection) =>
        new($"SELECT {string.Join(", ", inspection.Columns.Select(column => Quote(column.Name)))} FROM {TableName}", [], []);

    /// <summary>
    /// ADR-024: the approval's fixed values with a viewer's values put over them (names matched
    /// case-insensitively, declared spelling kept). Validation already checked the names and types.
    /// </summary>
    public static IReadOnlyList<ProcedureArgument> EffectiveArguments(IReadOnlyList<ProcedureArgument>? defaults, IReadOnlyList<ProcedureArgument>? chosen)
    {
        var result = (defaults ?? []).ToList();
        foreach (var value in chosen ?? [])
        {
            var index = result.FindIndex(item => string.Equals(item.Name, value.Name, StringComparison.OrdinalIgnoreCase));
            if (index < 0) throw Invalid($"The procedure has no parameter {value.Name}.");
            result[index] = result[index] with { Value = value.Value };
        }
        return result;
    }

    /// <summary>Stored form of the fixed values in <c>drp.ApprovedViews.ProcedureParametersJson</c>.</summary>
    public static string SerializeArguments(IReadOnlyList<ProcedureArgument> arguments) =>
        System.Text.Json.JsonSerializer.Serialize(arguments, ContractJson.CreateOptions());

    /// <summary>Reads stored metadata; a malformed row is a metadata failure, never a partial source.</summary>
    public static (string ObjectType, IReadOnlyList<ProcedureArgument>? Arguments) ReadMetadata(string? kind, string? argumentsJson)
    {
        var type = SourceObjectTypes.FromMetadata(kind ?? "View") ?? throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable.");
        if (type != SourceObjectTypes.Procedure) return argumentsJson is null ? (type, null) : throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable.");
        try
        {
            var arguments = System.Text.Json.JsonSerializer.Deserialize<List<ProcedureArgument>>(argumentsJson ?? "[]", ContractJson.CreateOptions());
            if (arguments is null || arguments.Count > DataSourceRules.MaxProcedureParameters || arguments.Any(item => item is null || !DataSourceRules.IsParameterName(item.Name) || item.Value is null))
                throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable.");
            return (type, arguments);
        }
        catch (System.Text.Json.JsonException) { throw new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable."); }
    }

    /// <summary>
    /// Builds the stored column shape from a captured result set. Date and time types become <c>date</c>
    /// (the capture table keeps the calendar date only); other types must be on the allowlist.
    /// </summary>
    public static IReadOnlyList<DatasetSourceColumn> CapturedColumns(IReadOnlyList<(string? Name, string SqlType, int Size, int Precision, int Scale, bool Nullable)> captured)
    {
        if (captured.Count == 0) throw Invalid("The stored procedure did not return a result set with these values.");
        if (captured.Count > SqlDatasetSchemaInspector.MaxColumns)
            throw Invalid($"The stored procedure returns {captured.Count.ToString(CultureInfo.InvariantCulture)} columns; datasets can read at most {SqlDatasetSchemaInspector.MaxColumns.ToString(CultureInfo.InvariantCulture)}.");
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var columns = new List<DatasetSourceColumn>(captured.Count);
        foreach (var item in captured)
        {
            var name = item.Name ?? "";
            if (name.Length is 0 or > 128 || name.Any(char.IsControl) || !names.Add(name))
                throw Invalid("Every column the stored procedure returns needs a unique name.");
            var type = item.SqlType.ToLowerInvariant();
            var ordinal = columns.Count + 1;
            DatasetSourceColumn column = type switch
            {
                "datetime" or "datetime2" or "smalldatetime" or "date" => new(ordinal, "", name, "date", "date", 3, 10, 0, item.Nullable),
                "nvarchar" or "nchar" => new(ordinal, "", name, type, "string", (short)(item.Size is <= 0 or > 4000 ? -1 : item.Size * 2), 0, 0, item.Nullable),
                "varchar" or "char" => new(ordinal, "", name, type, "string", (short)(item.Size is <= 0 or > 8000 ? -1 : item.Size), 0, 0, item.Nullable),
                "tinyint" => new(ordinal, "", name, type, "integer", 1, 3, 0, item.Nullable),
                // bit is stored as tinyint 0/1: INSERT ... EXEC converts it implicitly, and SUM/AVG work on tinyint.
                "bit" => new(ordinal, "", name, "tinyint", "integer", 1, 3, 0, item.Nullable),
                "smallint" => new(ordinal, "", name, type, "integer", 2, 5, 0, item.Nullable),
                "int" => new(ordinal, "", name, type, "integer", 4, 10, 0, item.Nullable),
                "bigint" => new(ordinal, "", name, type, "integer", 8, 19, 0, item.Nullable),
                "money" => new(ordinal, "", name, type, "decimal", 8, 19, 4, item.Nullable),
                "smallmoney" => new(ordinal, "", name, type, "decimal", 4, 10, 4, item.Nullable),
                "decimal" or "numeric" when item.Precision is >= 1 and <= 38 && item.Scale >= 0 && item.Scale <= item.Precision
                    => new(ordinal, "", name, type, "decimal", 17, (byte)item.Precision, (byte)item.Scale, item.Nullable),
                _ => throw Invalid($"Column {name} has a type that datasets cannot read ({item.SqlType}).")
            };
            columns.Add(column with { Id = "c" + ordinal.ToString(CultureInfo.InvariantCulture) });
        }
        return columns;
    }

    /// <summary>Stored form of a captured shape in <c>drp.ApprovedViews.ProcedureResultJson</c>.</summary>
    public static string SerializeColumns(IReadOnlyList<DatasetSourceColumn> columns) =>
        System.Text.Json.JsonSerializer.Serialize(columns, ContractJson.CreateOptions());

    /// <summary>Reads a stored captured shape; anything malformed fails closed.</summary>
    public static IReadOnlyList<DatasetSourceColumn>? ReadCapturedColumns(string objectType, string? json)
    {
        if (json is null) return null;
        var failure = new PlatformException(503, "metadata_unavailable", "Reporting metadata is unavailable.");
        if (objectType != SourceObjectTypes.Procedure || json.Length > 1048576) throw failure;
        try
        {
            var columns = System.Text.Json.JsonSerializer.Deserialize<List<DatasetSourceColumn>>(json, ContractJson.CreateOptions());
            if (columns is null || columns.Count is 0 or > SqlDatasetSchemaInspector.MaxColumns) throw failure;
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for (var index = 0; index < columns.Count; index++)
            {
                var column = columns[index];
                if (column is null || column.Ordinal != index + 1 || column.Id != "c" + column.Ordinal.ToString(CultureInfo.InvariantCulture)
                    || string.IsNullOrEmpty(column.Name) || column.Name.Length > 128 || column.Name.Any(char.IsControl) || !names.Add(column.Name)
                    || SqlDatasetSchemaInspector.LogicalType(column.SqlType) is not { } logical || logical != column.DataType)
                    throw failure;
                ColumnType(column);
            }
            return columns;
        }
        catch (System.Text.Json.JsonException) { throw failure; }
        catch (PlatformException error) when (error.Status == 409) { throw failure; }
    }

    public static string QuoteName(string identifier) => Quote(identifier);
    private static string Quote(string identifier) => $"[{identifier.Replace("]", "]]", StringComparison.Ordinal)}]";
    private static PlatformException Invalid(string message) => DataSourceRules.Invalid(message);
}
