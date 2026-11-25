using System.Data;
using System.Globalization;
using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed record SqlQueryParameter(string Name, DbType Type, object Value, int? Size = null, byte Precision = 0, byte Scale = 0);
public sealed record CompiledSqlQuery(string CommandText, IReadOnlyList<SqlQueryParameter> Parameters, IReadOnlyList<QueryColumn> Columns);

public static class SqlQueryCompiler
{
    /// <param name="parameterPrefix">Letters and digits put after '@' in every parameter name, so queries sharing one batch do not collide.</param>
    public static CompiledSqlQuery Compile(QueryRequest request, DatasetDefinition dataset, DatasetSource source, string parameterPrefix = "")
    {
        if (parameterPrefix.Any(character => !char.IsAsciiLetterOrDigit(character) && character != '_') || parameterPrefix.Length > 16)
            throw new ArgumentException("Invalid parameter prefix.", nameof(parameterPrefix));
        Validation.Query(request, dataset);
        if (source.DatasetId != dataset.Id || source.DatasetVersion != dataset.Version || source.TenantId.Length == 0)
            throw InvalidSource();

        var fields = dataset.Fields.ToDictionary(field => field.Id, StringComparer.Ordinal);
        // ADR-023: a stored procedure's result is captured into a temporary table first (SqlProcedureSource).
        var from = source.ObjectType == SourceObjectTypes.Procedure
            ? Quote(SqlProcedureSource.TableName)
            : $"{Quote(source.SchemaName)}.{Quote(source.ObjectName)}";
        string Column(string fieldId)
        {
            if (!fields.TryGetValue(fieldId, out var field)
                || !source.ColumnMappings.TryGetValue(fieldId, out var name)
                || string.IsNullOrWhiteSpace(name) || name.Length > 128 || name.Any(char.IsControl))
                throw InvalidSource();
            return $"{from}.{Quote(name)}";
        }

        var parameters = new List<SqlQueryParameter>();
        var columns = new List<QueryColumn>();
        var selections = new List<string>();
        string Grouped(string id) => request.TimeGrains is not null && request.TimeGrains.TryGetValue(id, out var grain) ? GrainExpression(Column(id), grain) : Column(id);
        foreach (var id in request.Dimensions)
        {
            var field = fields[id];
            selections.Add($"{Grouped(id)} AS {Quote(id)}");
            columns.Add(new(id, field.Label, field.DataType));
        }
        foreach (var measure in request.Measures)
        {
            var field = fields[measure.Field];
            var output = measure.Alias ?? $"{measure.Aggregation}_{measure.Field}";
            var expression = Column(measure.Field);
            var aggregate = measure.Aggregation switch
            {
                "count" => $"COUNT_BIG({expression})",
                "countDistinct" => $"COUNT_BIG(DISTINCT {expression})",
                "sum" when field.DataType == "integer" => $"SUM(CONVERT(decimal(38,0),{expression}))",
                "sum" => $"SUM({expression})",
                "avg" when field.DataType == "integer" => $"AVG(CONVERT(decimal(38,10),{expression}))",
                "avg" => $"AVG({expression})",
                "min" => $"MIN({expression})",
                "max" => $"MAX({expression})",
                _ => throw InvalidSource()
            };
            selections.Add($"{aggregate} AS {Quote(output)}");
            var resultType = measure.Aggregation is "count" or "countDistinct" ? "integer"
                : measure.Aggregation is "sum" or "avg" ? "decimal"
                : field.DataType;
            columns.Add(new(output, $"{measure.Aggregation} {field.Label}", resultType));
        }

        var predicates = new List<string>();
        var parameterNumber = 0;
        foreach (var filter in request.Filters)
        {
            var column = Column(filter.Field);
            if (filter.Op == "isNull") { predicates.Add($"{column} IS NULL"); continue; }
            var value = filter.Value!.Value;
            if (value.ValueKind == JsonValueKind.Null)
            {
                predicates.Add($"{column} IS {(filter.Op == "ne" ? "NOT " : string.Empty)}NULL");
                continue;
            }
            if (filter.Op == "in")
            {
                var values = new List<string>();
                foreach (var item in value.EnumerateArray())
                    values.Add(AddParameter(parameters, $"@{parameterPrefix}p{parameterNumber++}", fields[filter.Field], item));
                predicates.Add($"{column} IN ({string.Join(",", values)})");
            }
            else
            {
                var op = filter.Op switch
                {
                    "eq" => "=",
                    "ne" => "<>",
                    "gt" => ">",
                    "gte" => ">=",
                    "lt" => "<",
                    "lte" => "<=",
                    _ => throw new PlatformException(400, "invalid_request", "Invalid request.")
                };
                predicates.Add($"{column} {op} {AddParameter(parameters, $"@{parameterPrefix}p{parameterNumber++}", fields[filter.Field], value)}");
            }
        }

        var take = $"@{parameterPrefix}take";
        var topParameter = $"@{parameterPrefix}topn";
        var top = request.TopN is null ? take : topParameter;
        var sql = $"SELECT TOP ({top}) {string.Join(", ", selections)} FROM {from}";
        if (predicates.Count > 0) sql += " WHERE " + string.Join(" AND ", predicates);
        if (request.Dimensions.Count > 0) sql += " GROUP BY " + string.Join(", ", request.Dimensions.Select(Grouped));
        var order = request.Sort.Count > 0
            ? " ORDER BY " + string.Join(", ", request.Sort.Select(sort => $"{Quote(sort.Field)} {(sort.Direction == "asc" ? "ASC" : "DESC")}"))
            : string.Empty;
        if (request.TopN is { } topN)
        {
            // Top N picks rows by the measure first; the outer query applies the author's sort and the row limit.
            sql += $" ORDER BY {Quote(topN.By)} {(topN.Direction == "top" ? "DESC" : "ASC")}";
            sql = $"SELECT TOP ({take}) * FROM ({sql}) AS {Quote("top_n")}{order}";
            parameters.Insert(0, new(topParameter, DbType.Int32, topN.N));
        }
        else sql += order;

        parameters.Insert(0, new(take, DbType.Int32, checked(request.Limit + 1)));
        return new(sql, parameters, columns);
    }

    private static string AddParameter(ICollection<SqlQueryParameter> parameters, string name, DatasetField field, JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Null)
        {
            var nullType = TypeFor(field.DataType);
            parameters.Add(new(name, nullType.Type, DBNull.Value, nullType.Size));
            return name;
        }
        switch (field.DataType)
        {
            case "string":
                parameters.Add(new(name, DbType.String, value.GetString()!, 256));
                break;
            case "decimal":
                var amount = value.GetDecimal();
                var scale = (byte)((decimal.GetBits(amount)[3] >> 16) & 0x7F);
                parameters.Add(new(name, DbType.Decimal, amount, Precision: 29, Scale: scale));
                break;
            case "integer":
                parameters.Add(new(name, DbType.Int64, value.GetInt64()));
                break;
            case "date":
                var date = DateOnly.ParseExact(value.GetString()!, "yyyy-MM-dd", CultureInfo.InvariantCulture);
                parameters.Add(new(name, DbType.Date, date.ToDateTime(TimeOnly.MinValue)));
                break;
            default:
                throw new PlatformException(400, "invalid_request", "Invalid request.");
        }
        return name;
    }

    private static (DbType Type, int? Size) TypeFor(string dataType) => dataType switch
    {
        "string" => (DbType.String, 256),
        "decimal" => (DbType.Decimal, null),
        "integer" => (DbType.Int64, null),
        "date" => (DbType.Date, null),
        _ => throw new PlatformException(400, "invalid_request", "Invalid request.")
    };

    /// <summary>ADR-019: the first day of each period, from a fixed expression per grain (weeks start on Monday).</summary>
    private static string GrainExpression(string column, string grain) => grain switch
    {
        "year" => $"DATEFROMPARTS(YEAR({column}), 1, 1)",
        "quarter" => $"DATEFROMPARTS(YEAR({column}), (DATEPART(QUARTER, {column}) - 1) * 3 + 1, 1)",
        "month" => $"DATEFROMPARTS(YEAR({column}), MONTH({column}), 1)",
        "week" => $"DATEADD(DAY, -((DATEPART(WEEKDAY, {column}) + @@DATEFIRST - 2) % 7), CAST({column} AS date))",
        "day" => $"CAST({column} AS date)",
        _ => throw new PlatformException(400, "invalid_request", "Invalid request."),
    };

    private static string Quote(string identifier) => $"[{identifier.Replace("]", "]]", StringComparison.Ordinal)}]";
    private static PlatformException InvalidSource() => new(503, "source_unavailable", "Dataset source is unavailable.");
}
