using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Data;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

/// <summary>
/// Inspects an approved source object (ADR-015, ADR-023): a view, a table or a stored procedure.
/// Only catalog metadata is read. A procedure is described from metadata; when SQL Server cannot describe
/// it (temporary tables, dynamic SQL), approval alone may run it once inside a rolled-back transaction to
/// read its column shape, which is then stored with the approval (ADR-023 amendment, migration 010).
/// </summary>
public sealed class SqlDatasetSchemaInspector(SqlMetadataConnectionFactory factory, IConnectionSecretProvider secrets, bool allowInsecureDevelopment = false)
{
    private readonly SqlSourceConnectionOpener sourceConnections = new(factory, secrets, allowInsecureDevelopment);
    public const int MaxColumns = 200;
    /// <summary>Time limit for the one approval-time run of a procedure whose result cannot be described.</summary>
    public const int CaptureTimeoutSeconds = 30;

    /// <param name="allowCapture">Only the approval of a new procedure source passes true.</param>
    public async Task<DatasetSourceInspection> InspectAsync(DatasetSource source, CancellationToken cancellationToken, bool publishedDataset = false, bool allowCapture = false)
    {
        try { return await InspectCoreAsync(source, cancellationToken, publishedDataset, allowCapture); }
        catch (SqlException error) when (allowCapture && error.Number == -2)
        {
            throw DataSourceRules.Invalid($"The stored procedure did not finish within {CaptureTimeoutSeconds} seconds when its columns were read.");
        }
        catch (SqlException) when (allowCapture)
        {
            throw DataSourceRules.Invalid("The stored procedure failed when it was run to read its columns. Check the parameter values.");
        }
        catch (SqlException) { throw new PlatformException(503, "source_unavailable", "Dataset source is unavailable."); }
    }

    private async Task<DatasetSourceInspection> InspectCoreAsync(DatasetSource source, CancellationToken cancellationToken, bool publishedDataset, bool allowCapture)
    {
        if (!SourceObjectTypes.IsKnown(source.ObjectType)) throw InvalidSource(publishedDataset);
        await using var connection = await sourceConnections.OpenAsync(source, cancellationToken);
        // Object identity and definition. Tables have no module definition; their evidence is the column list.
        var objectQuery = source.ObjectType switch
        {
            SourceObjectTypes.Table => """
                SELECT o.object_id,N'',CAST(1 AS bit)
                FROM sys.tables o JOIN sys.schemas s ON s.schema_id=o.schema_id
                WHERE o.is_ms_shipped=0 AND s.name=@Schema AND o.name=@Object AND DATALENGTH(s.name)=DATALENGTH(@Schema) AND DATALENGTH(o.name)=DATALENGTH(@Object);
                """,
            SourceObjectTypes.Procedure => """
                SELECT o.object_id,m.definition,CAST(1 AS bit)
                FROM sys.procedures o JOIN sys.schemas s ON s.schema_id=o.schema_id
                JOIN sys.sql_modules m ON m.object_id=o.object_id
                WHERE o.is_ms_shipped=0 AND o.type=N'P' AND s.name=@Schema AND o.name=@Object AND DATALENGTH(s.name)=DATALENGTH(@Schema) AND DATALENGTH(o.name)=DATALENGTH(@Object);
                """,
            // ADR-023: views no longer need SCHEMABINDING; the definition is part of the schema hash.
            _ => """
                SELECT o.object_id,m.definition,CAST(1 AS bit)
                FROM sys.views o JOIN sys.schemas s ON s.schema_id=o.schema_id
                JOIN sys.sql_modules m ON m.object_id=o.object_id
                WHERE o.is_ms_shipped=0 AND s.name=@Schema AND o.name=@Object AND DATALENGTH(s.name)=DATALENGTH(@Schema) AND DATALENGTH(o.name)=DATALENGTH(@Object);
                """
        };
        await using var command = new SqlCommand(objectQuery, connection) { CommandTimeout = factory.CommandTimeoutSeconds };
        command.Parameters.Add("@Schema", SqlDbType.NVarChar, 128).Value = source.SchemaName;
        command.Parameters.Add("@Object", SqlDbType.NVarChar, 128).Value = source.ObjectName;
        int objectId;
        string definition;
        await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
        {
            // An encrypted module has a NULL definition and cannot be approved.
            if (!await reader.ReadAsync(cancellationToken) || reader.IsDBNull(1) || reader.GetChars(1, 0, null, 0, 0) > 1048576)
                throw InvalidSource(publishedDataset);
            objectId = reader.GetInt32(0);
            definition = reader.GetString(1);
            if (await reader.ReadAsync(cancellationToken)) throw InvalidSource(publishedDataset);
        }
        command.Parameters.Add("@ObjectId", SqlDbType.Int).Value = objectId;

        if (source.ObjectType == SourceObjectTypes.Procedure)
        {
            var parameters = await ReadParametersAsync(command, cancellationToken, publishedDataset);
            // A shape captured at approval is authoritative for that approval; it is part of the schema hash.
            if (source.CapturedColumns is not null) return new(objectId, definition, source.CapturedColumns, parameters, ResultCaptured: true);
            var described = await DescribeResultAsync(command, cancellationToken, publishedDataset);
            if (described is not null) return new(objectId, definition, described, parameters);
            if (!allowCapture) throw InvalidSource(publishedDataset);
            var captured = await CaptureResultAsync(connection, source, parameters, cancellationToken);
            return new(objectId, definition, captured, parameters, ResultCaptured: true);
        }

        command.CommandText = """
            SELECT TOP(201) c.column_id,c.name,t.name,c.max_length,c.precision,c.scale,c.is_nullable,t.is_user_defined,t.is_assembly_type
            FROM sys.columns c JOIN sys.types t ON t.user_type_id=c.user_type_id WHERE c.object_id=@ObjectId ORDER BY c.column_id;
            """;
        await using var columnsReader = await command.ExecuteReaderAsync(cancellationToken);
        var columns = new List<DatasetSourceColumn>();
        while (await columnsReader.ReadAsync(cancellationToken))
        {
            if (columns.Count >= MaxColumns || columnsReader.GetBoolean(7) || columnsReader.GetBoolean(8)) throw InvalidSource(publishedDataset);
            var sqlType = columnsReader.GetString(2);
            var dataType = LogicalType(sqlType) ?? throw InvalidSource(publishedDataset);
            var ordinal = columnsReader.GetInt32(0);
            columns.Add(new(ordinal, "c" + ordinal, columnsReader.GetString(1), sqlType,
                dataType, columnsReader.GetInt16(3), columnsReader.GetByte(4), columnsReader.GetByte(5),
                columnsReader.GetBoolean(6)));
        }
        if (columns.Count == 0) throw InvalidSource(publishedDataset);
        return new(objectId, definition, columns);
    }

    private static async Task<IReadOnlyList<DatasetSourceParameter>> ReadParametersAsync(SqlCommand command, CancellationToken cancellationToken, bool publishedDataset)
    {
        command.CommandText = """
            SELECT TOP(21) p.name,t.name,p.max_length,p.precision,p.scale,p.is_output,p.is_readonly,t.is_user_defined,t.is_assembly_type,t.is_table_type
            FROM sys.parameters p JOIN sys.types t ON t.user_type_id=p.user_type_id
            WHERE p.object_id=@ObjectId AND p.parameter_id>0 ORDER BY p.parameter_id;
            """;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var parameters = new List<DatasetSourceParameter>();
        while (await reader.ReadAsync(cancellationToken))
        {
            // OUTPUT, table-valued, CLR and alias-typed parameters are not supported.
            if (parameters.Count >= DataSourceRules.MaxProcedureParameters || reader.GetBoolean(5) || reader.GetBoolean(6) || reader.GetBoolean(7) || reader.GetBoolean(8) || reader.GetBoolean(9))
                throw InvalidSource(publishedDataset);
            var name = reader.GetString(0);
            var sqlType = reader.GetString(1);
            if (!DataSourceRules.IsParameterName(name)) throw InvalidSource(publishedDataset);
            var dataType = LogicalType(sqlType) ?? throw InvalidSource(publishedDataset);
            parameters.Add(new(name, sqlType, dataType, reader.GetInt16(2), reader.GetByte(3), reader.GetByte(4)));
        }
        return parameters;
    }

    /// <summary>
    /// Runs the procedure once with its fixed values inside a transaction that is always rolled back and
    /// reads only the first result set's column metadata. Rows are never returned to the caller.
    /// </summary>
    private static async Task<IReadOnlyList<DatasetSourceColumn>> CaptureResultAsync(SqlConnection connection, DatasetSource source,
        IReadOnlyList<DatasetSourceParameter> parameters, CancellationToken cancellationToken)
    {
        var bound = SqlProcedureSource.Bind(parameters, source.ProcedureArguments);
        var text = "SET NOCOUNT ON; SET XACT_ABORT ON; EXEC " + SqlProcedureSource.QuoteName(source.SchemaName) + "." + SqlProcedureSource.QuoteName(source.ObjectName)
            + (bound.Count > 0 ? " " + string.Join(", ", bound.Select(item => $"{item.Parameter.Name} = {item.Value.Name}")) : "") + ";";
        await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
        try
        {
            await using var command = new SqlCommand(text, connection, transaction) { CommandTimeout = CaptureTimeoutSeconds };
            foreach (var (_, value) in bound)
            {
                var parameter = command.CreateParameter();
                parameter.ParameterName = value.Name;
                parameter.DbType = value.Type;
                if (value.Size.HasValue) parameter.Size = value.Size.Value;
                if (value.Precision > 0) parameter.Precision = value.Precision;
                if (value.Scale > 0) parameter.Scale = value.Scale;
                parameter.Value = value.Value;
                command.Parameters.Add(parameter);
            }
            System.Collections.ObjectModel.ReadOnlyCollection<System.Data.Common.DbColumn> schema;
            await using (var reader = await command.ExecuteReaderAsync(CommandBehavior.SingleResult, cancellationToken))
            {
                schema = reader.GetColumnSchema();
                command.Cancel(); // only the shape is needed; stop streaming rows
            }
            return SqlProcedureSource.CapturedColumns(schema.Where(column => column.IsHidden != true)
                .Select(column => (Name: (string?)column.ColumnName, SqlType: column.DataTypeName ?? "", Size: column.ColumnSize ?? 0,
                    Precision: (int)(column.NumericPrecision ?? 0), Scale: (int)(column.NumericScale ?? 0), Nullable: column.AllowDBNull ?? true)).ToArray());
        }
        finally
        {
            try { await transaction.RollbackAsync(CancellationToken.None); } catch (InvalidOperationException) { } catch (SqlException) { }
        }
    }

    private static async Task<IReadOnlyList<DatasetSourceColumn>?> DescribeResultAsync(SqlCommand command, CancellationToken cancellationToken, bool publishedDataset)
    {
        // Describes the first result set from metadata; the procedure is not executed.
        command.CommandText = """
            SELECT TOP(201) d.column_ordinal,d.name,d.system_type_name,d.max_length,d.precision,d.scale,d.is_nullable,d.error_number,d.is_hidden,
                   TYPE_NAME(d.system_type_id)
            FROM sys.dm_exec_describe_first_result_set_for_object(@ObjectId,0) d
            ORDER BY d.column_ordinal;
            """;
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        var columns = new List<DatasetSourceColumn>();
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        while (await reader.ReadAsync(cancellationToken))
        {
            if (!reader.IsDBNull(7)) return null; // temp tables, dynamic SQL, ambiguous shapes: not describable
            if (!reader.IsDBNull(8) && reader.GetBoolean(8)) continue;
            if (columns.Count >= MaxColumns || reader.IsDBNull(1) || reader.IsDBNull(9)) throw InvalidSource(publishedDataset);
            var name = reader.GetString(1);
            if (name.Length is 0 or > 128 || name.Any(char.IsControl) || !names.Add(name)) throw InvalidSource(publishedDataset);
            var sqlType = reader.GetString(9);
            var isBit = sqlType == "bit"; // a procedure result lands in the capture table, where bit becomes tinyint 0/1
            if (isBit) sqlType = "tinyint";
            var dataType = LogicalType(sqlType) ?? throw InvalidSource(publishedDataset);
            var ordinal = reader.GetInt32(0);
            columns.Add(new(ordinal, "c" + ordinal, name, sqlType, dataType, isBit ? (short)1 : reader.GetInt16(3), isBit ? (byte)3 : reader.GetByte(4), reader.GetByte(5),
                reader.IsDBNull(6) || reader.GetBoolean(6)));
        }
        if (columns.Count == 0) throw InvalidSource(publishedDataset);
        return columns;
    }

    public static string? LogicalType(string sqlType) => sqlType switch
    {
        "varchar" or "char" or "nchar" or "nvarchar" => "string",
        "tinyint" or "smallint" or "int" or "bigint" => "integer",
        "decimal" or "numeric" or "money" or "smallmoney" => "decimal",
        "date" => "date",
        _ => null
    };

    /// <summary>Every SQL type <see cref="LogicalType"/> maps, for queries that must filter by it on the server.</summary>
    public static readonly IReadOnlyList<string> ParameterSqlTypes =
        ["varchar", "char", "nchar", "nvarchar", "tinyint", "smallint", "int", "bigint", "decimal", "numeric", "money", "smallmoney", "date"];

    public byte[] ComputeHash(Guid approvedViewId, string appId, DatasetSource source,
        DatasetSourceInspection inspection, DatasetDraftWrite draft)
    {
        object evidence = new
        {
            Id = approvedViewId,
            AppId = appId,
            source.TenantId,
            source.SourceAlias,
            source.SecretReference,
            source.ServerName,
            source.DatabaseName,
            source.SchemaName,
            source.ObjectName,
            inspection.ObjectId,
            inspection.Definition,
            inspection.Columns,
            Draft = draft
        };
        // ADR-023: view evidence keeps its original shape so existing published hashes stay valid.
        if (source.ObjectType != SourceObjectTypes.View)
            evidence = new { Base = evidence, source.ObjectType, inspection.Parameters, Arguments = source.ProcedureArguments };
        return SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(evidence, ContractJson.CreateOptions())));
    }

    private static PlatformException InvalidSource(bool publishedDataset) => publishedDataset
        ? new(409, "source_schema_changed", "The published dataset source no longer matches its approved schema.")
        : new(400, "invalid_draft", "Approved source object cannot be inspected.");
}
