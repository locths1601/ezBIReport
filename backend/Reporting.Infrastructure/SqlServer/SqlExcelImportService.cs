using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed partial class SqlExcelImportService(
    SqlMetadataConnectionFactory metadataFactory,
    IConnectionSecretProvider secrets,
    SqlDatasetAuthoringService authoring,
    ExcelWorkbookReader reader,
    string readerRole,
    bool allowInsecureDevelopment = false) : IExcelImportService
{
    private readonly TenantConcurrencyLimit concurrency = new(1, 4, "import_limit_exceeded");

    [GeneratedRegex("\\A[A-Za-z][A-Za-z0-9_]{0,127}\\z", RegexOptions.CultureInvariant)]
    private static partial Regex SqlRoleName();

    public async Task<ExcelImportPreviewResponse> PreviewAsync(
        RequestContext context, string approvedViewId, ReadOnlyMemory<byte> content, string? sheetName, int headerRow, CancellationToken cancellationToken)
    {
        using var lease = concurrency.Enter(context.TenantId);
        await authoring.GetExcelImportSourceAsync(context, approvedViewId, cancellationToken);
        var sheets = reader.ListSheets(content, cancellationToken);
        if (string.IsNullOrEmpty(sheetName))
            return new(Convert.ToHexString(SHA256.HashData(content.Span)).ToLowerInvariant(), sheets, null, headerRow, null, [], []);
        var preview = reader.Read(content, sheetName, headerRow, null, cancellationToken);
        return new(preview.Sha256, sheets, preview.SheetName, preview.HeaderRow, preview.RowCount,
            preview.Fields.Select(field => new DiscoveredField(field.Id, field.Label, field.DataType, field.Nullable)).ToArray(), preview.SampleRows);
    }

    public async Task<ExcelImportResponse> ImportAsync(
        RequestContext context, string approvedViewId, ReadOnlyMemory<byte> content, string sheetName, int headerRow,
        string expectedSha256, IReadOnlyList<ExcelImportFieldSelection> fields, CancellationToken cancellationToken)
    {
        using var lease = concurrency.Enter(context.TenantId);
        var source = await authoring.GetExcelImportSourceAsync(context, approvedViewId, cancellationToken);
        if (!Regex.IsMatch(expectedSha256, "\\A[0-9a-fA-F]{64}\\z", RegexOptions.CultureInvariant))
            throw Invalid("The reviewed file digest is invalid.");
        var workbook = reader.Read(content, sheetName, headerRow, fields, cancellationToken);
        var fileHash = Convert.FromHexString(workbook.Sha256);
        if (!CryptographicOperations.FixedTimeEquals(fileHash, Convert.FromHexString(expectedSha256)))
            throw new PlatformException(409, "excel_file_changed", "The workbook changed after preview. Preview it again before importing.");

        if (string.IsNullOrWhiteSpace(source.ImportSecretReference)
            || string.Equals(source.ImportSecretReference, source.SecretReference, StringComparison.Ordinal))
            throw new PlatformException(503, "import_writer_unavailable", "This approved source has no operator-configured Excel import writer.");
        if (string.IsNullOrWhiteSpace(readerRole) || !SqlRoleName().IsMatch(readerRole))
            throw new PlatformException(503, "import_writer_unavailable", "The approved Excel reader role is not configured.");

        var snapshotId = Guid.NewGuid();
        var tableName = "t_" + snapshotId.ToString("N");
        var viewName = "v_" + snapshotId.ToString("N");
        var schemaHash = SchemaHash(workbook.Fields);
        var connectionString = await WriterConnectionString(source, cancellationToken);
        await MaterializeAsync(connectionString, tableName, viewName, workbook, readerRole, cancellationToken);
        try
        {
            return await authoring.RegisterExcelSnapshotAsync(context, Guid.Parse(approvedViewId), snapshotId, "reporting_import", viewName,
                workbook.SheetName, workbook.HeaderRow, workbook.RowCount, fileHash, schemaHash, workbook.Fields, cancellationToken);
        }
        catch
        {
            try { await RemoveSnapshotAsync(connectionString, tableName, viewName, CancellationToken.None); }
            catch (Exception)
            {
                throw new PlatformException(503, "import_cleanup_failed", "Import registration failed and the tenant snapshot could not be removed. Contact the platform administrator.");
            }
            throw;
        }
    }

    private async Task<string> WriterConnectionString(DatasetSource source, CancellationToken cancellationToken)
    {
        try
        {
            var secret = await secrets.ResolveAsync(source.ImportSecretReference!, cancellationToken);
            var builder = ConnectionSafety.Parse(secret, allowInsecureDevelopment, metadataFactory.AllowUnverifiedCertificate);
            if (!string.Equals(builder.DataSource, source.ServerName, StringComparison.Ordinal)
                || !string.Equals(builder.InitialCatalog, source.DatabaseName, StringComparison.Ordinal)
                || string.Equals(builder.InitialCatalog, metadataFactory.MetadataDatabaseName, StringComparison.OrdinalIgnoreCase))
                throw WriterUnavailable();
            builder.ApplicationIntent = ApplicationIntent.ReadWrite;
            builder.PersistSecurityInfo = false;
            return builder.ConnectionString;
        }
        catch (PlatformException) { throw; }
        catch (Exception error) when (error is ArgumentException or InvalidOperationException or SqlException)
        {
            throw WriterUnavailable();
        }
    }

    private static async Task MaterializeAsync(string connectionString, string tableName, string viewName, ExcelWorkbookData workbook, string role, CancellationToken cancellationToken)
    {
        await using var connection = new SqlConnection(connectionString);
        try { await connection.OpenAsync(cancellationToken); }
        catch (OperationCanceledException) { throw; }
        catch (SqlException) { throw WriterUnavailable(); }
        if (!string.Equals(connection.Database, new SqlConnectionStringBuilder(connectionString).InitialCatalog, StringComparison.Ordinal))
            throw WriterUnavailable();
        await using var transaction = await BeginTransactionAsync(connection, cancellationToken);
        try
        {
            await using (var command = new SqlCommand("""
                IF SCHEMA_ID(N'reporting_import') IS NULL OR DATABASE_PRINCIPAL_ID(@ReaderRole) IS NULL
                    THROW 51020,'Excel import target is not provisioned.',1;
                """, connection, transaction) { CommandTimeout = 30 })
            {
                command.Parameters.Add("@ReaderRole", SqlDbType.NVarChar, 128).Value = role;
                await command.ExecuteNonQueryAsync(cancellationToken);
            }

            var columns = workbook.Fields.Select((field, index) =>
                $"[{PhysicalColumn(index)}] {SqlType(field.DataType)} {(field.Nullable ? "NULL" : "NOT NULL")}");
            var createTable = $"CREATE TABLE [reporting_import].[{tableName}] ([row_id] bigint IDENTITY(1,1) NOT NULL PRIMARY KEY,{string.Join(",", columns)});";
            await using (var command = new SqlCommand(createTable, connection, transaction) { CommandTimeout = 30 })
                await command.ExecuteNonQueryAsync(cancellationToken);

            var select = string.Join(",", workbook.Fields.Select((_, index) => $"[{PhysicalColumn(index)}]"));
            await using (var command = new SqlCommand(
                $"CREATE VIEW [reporting_import].[{viewName}] WITH SCHEMABINDING AS SELECT {select} FROM [reporting_import].[{tableName}];",
                connection, transaction) { CommandTimeout = 30 })
                await command.ExecuteNonQueryAsync(cancellationToken);
            await using (var command = new SqlCommand(
                $"GRANT SELECT, VIEW DEFINITION ON OBJECT::[reporting_import].[{viewName}] TO [{role}];",
                connection, transaction) { CommandTimeout = 30 })
                await command.ExecuteNonQueryAsync(cancellationToken);

            using var data = CreateDataTable(workbook);
            using var bulk = new SqlBulkCopy(connection, SqlBulkCopyOptions.CheckConstraints | SqlBulkCopyOptions.TableLock, transaction)
            {
                DestinationTableName = $"[reporting_import].[{tableName}]",
                BatchSize = 500,
                BulkCopyTimeout = 60,
                EnableStreaming = true
            };
            foreach (DataColumn column in data.Columns)
                bulk.ColumnMappings.Add(column.ColumnName, column.ColumnName);
            await bulk.WriteToServerAsync(data, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            await RollbackAsync(transaction);
            throw;
        }
        catch (PlatformException)
        {
            await RollbackAsync(transaction);
            throw;
        }
        catch (SqlException)
        {
            await RollbackAsync(transaction);
            throw WriterUnavailable();
        }
        catch
        {
            await RollbackAsync(transaction);
            throw;
        }
    }

    private static DataTable CreateDataTable(ExcelWorkbookData workbook)
    {
        var data = new DataTable();
        foreach (var (field, index) in workbook.Fields.Select((field, index) => (field, index)))
        {
            var column = new DataColumn(PhysicalColumn(index), ClrType(field.DataType)) { AllowDBNull = field.Nullable };
            data.Columns.Add(column);
        }

        foreach (var values in workbook.Rows)
        {
            var row = data.NewRow();
            foreach (var (field, index) in workbook.Fields.Select((field, index) => (field, index)))
                row[index] = values[index] is { } value ? ConvertValue(value, field.DataType) : DBNull.Value;
            data.Rows.Add(row);
        }
        return data;
    }

    private static async Task<SqlTransaction> BeginTransactionAsync(SqlConnection connection, CancellationToken cancellationToken)
    {
        try { return (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken); }
        catch (OperationCanceledException) { throw; }
        catch (SqlException) { throw WriterUnavailable(); }
    }

    private static object ConvertValue(string value, string dataType) => dataType switch
    {
        "string" => value,
        "integer" => long.Parse(value, NumberStyles.Integer, CultureInfo.InvariantCulture),
        "decimal" => decimal.Parse(value, NumberStyles.Number, CultureInfo.InvariantCulture),
        "date" => DateTime.ParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None),
        _ => throw Invalid("A reviewed field type is unsupported.")
    };

    private static Type ClrType(string type) => type switch
    {
        "string" => typeof(string),
        "integer" => typeof(long),
        "decimal" => typeof(decimal),
        "date" => typeof(DateTime),
        _ => throw Invalid("A reviewed field type is unsupported.")
    };

    private static string SqlType(string type) => type switch
    {
        "string" => "nvarchar(4000)",
        "integer" => "bigint",
        "decimal" => "decimal(28,10)",
        "date" => "date",
        _ => throw Invalid("A reviewed field type is unsupported.")
    };

    private static string PhysicalColumn(int index) => "f" + (index + 1).ToString("D3", CultureInfo.InvariantCulture);

    private static byte[] SchemaHash(IReadOnlyList<ExcelWorkbookField> fields) =>
        SHA256.HashData(Encoding.UTF8.GetBytes(System.Text.Json.JsonSerializer.Serialize(fields, ContractJson.CreateOptions())));

    private static async Task RemoveSnapshotAsync(string connectionString, string tableName, string viewName, CancellationToken cancellationToken)
    {
        await using var connection = new SqlConnection(connectionString);
        await connection.OpenAsync(cancellationToken);
        await using var command = new SqlCommand($"""
            IF OBJECT_ID(N'reporting_import.[{viewName}]',N'V') IS NOT NULL DROP VIEW [reporting_import].[{viewName}];
            IF OBJECT_ID(N'reporting_import.[{tableName}]',N'U') IS NOT NULL DROP TABLE [reporting_import].[{tableName}];
            """, connection) { CommandTimeout = 30 };
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static async Task RollbackAsync(SqlTransaction transaction)
    {
        try { await transaction.RollbackAsync(CancellationToken.None); }
        catch (InvalidOperationException) { }
        catch (SqlException) { }
    }

    private static PlatformException Invalid(string message) => new(400, "invalid_excel", message);
    private static PlatformException WriterUnavailable() => new(503, "import_writer_unavailable", "The tenant Excel import target is unavailable or not provisioned.");
}
