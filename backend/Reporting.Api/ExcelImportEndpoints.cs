using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Features;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Api;

internal static class ExcelImportEndpoints
{
    public static void Map(RouteGroupBuilder administration, int maxFileBytes)
    {
        administration.MapPost("/excel-imports/preview", async (HttpRequest request, ContextAccessor context, IExcelImportService imports, CancellationToken cancellationToken) =>
        {
            var form = await ReadFormAsync(request, maxFileBytes, cancellationToken);
            EnsureFields(form, "approvedViewId", "sheetName", "headerRow");
            var approvedViewId = Required(form, "approvedViewId", 36);
            var sheetName = Optional(form, "sheetName", 31);
            var headerRow = HeaderRow(form);
            var content = await ReadFileAsync(form, maxFileBytes, cancellationToken);
            return await imports.PreviewAsync(context.Require(), approvedViewId, content, sheetName, headerRow, cancellationToken);
        });

        administration.MapPost("/excel-imports/import", async (HttpRequest request, ContextAccessor context, IExcelImportService imports, CancellationToken cancellationToken) =>
        {
            var form = await ReadFormAsync(request, maxFileBytes, cancellationToken);
            EnsureFields(form, "approvedViewId", "sheetName", "headerRow", "sha256", "fields");
            var approvedViewId = Required(form, "approvedViewId", 36);
            var sheetName = Required(form, "sheetName", 31);
            var expectedSha256 = Required(form, "sha256", 64);
            var fieldsJson = Required(form, "fields", 16 * 1024);
            ExcelImportFieldSelection[] fields;
            try { fields = JsonSerializer.Deserialize<ExcelImportFieldSelection[]>(fieldsJson, ContractJson.CreateOptions()) ?? throw Invalid("The reviewed field list is invalid."); }
            catch (JsonException) { throw Invalid("The reviewed field list is invalid."); }
            var headerRow = HeaderRow(form);
            var content = await ReadFileAsync(form, maxFileBytes, cancellationToken);
            return Results.Created("/v1/admin/excel-imports", await imports.ImportAsync(context.Require(), approvedViewId, content, sheetName, headerRow, expectedSha256, fields, cancellationToken));
        });
    }

    private static async Task<IFormCollection> ReadFormAsync(HttpRequest request, int maxFileBytes, CancellationToken cancellationToken)
    {
        if (!request.HasFormContentType || request.ContentLength is > 0 && request.ContentLength > maxFileBytes + 65536L)
            throw new PlatformException(request.ContentLength > maxFileBytes + 65536L ? 413 : 400,
                request.ContentLength > maxFileBytes + 65536L ? "excel_upload_too_large" : "invalid_excel",
                request.ContentLength > maxFileBytes + 65536L ? "The XLSX upload exceeds the configured request limit." : "Upload an XLSX file using multipart form data.");
        var form = await request.ReadFormAsync(cancellationToken);
        if (form.Files.Count != 1 || form.Files[0].Name != "file" || form.Count > 6)
            throw Invalid("Provide one XLSX file and only the documented import fields.");
        return form;
    }

    private static async Task<ReadOnlyMemory<byte>> ReadFileAsync(IFormCollection form, int maxFileBytes, CancellationToken cancellationToken)
    {
        var file = form.Files[0];
        if (file.Length is <= 0 || file.Length > maxFileBytes || !string.Equals(Path.GetExtension(file.FileName), ".xlsx", StringComparison.OrdinalIgnoreCase))
            throw new PlatformException(file.Length > maxFileBytes ? 413 : 400,
                file.Length > maxFileBytes ? "excel_upload_too_large" : "invalid_excel",
                file.Length > maxFileBytes ? "The XLSX file exceeds the configured upload limit." : "Choose a nonempty .xlsx workbook.");
        await using var stream = file.OpenReadStream();
        using var buffer = new MemoryStream((int)file.Length);
        await stream.CopyToAsync(buffer, cancellationToken);
        if (buffer.Length != file.Length || buffer.Length > maxFileBytes) throw Invalid("The uploaded XLSX file could not be read completely.");
        return buffer.ToArray();
    }

    private static string Required(IFormCollection form, string name, int maxLength)
    {
        var value = Optional(form, name, maxLength);
        if (string.IsNullOrWhiteSpace(value)) throw Invalid($"The {name} field is required.");
        return value;
    }

    private static string Optional(IFormCollection form, string name, int maxLength)
    {
        if (!form.TryGetValue(name, out var values) || values.Count == 0) return string.Empty;
        if (values.Count != 1 || values[0] is not { } value || value.Length > maxLength || value.Any(char.IsControl))
            throw Invalid($"The {name} field is invalid.");
        return value;
    }

    private static int HeaderRow(IFormCollection form)
    {
        var value = Optional(form, "headerRow", 5);
        if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var row) || row is < 1 or > 10000)
            throw Invalid("Header row must be a whole number from 1 to 10000.");
        return row;
    }

    private static void EnsureFields(IFormCollection form, params string[] allowed)
    {
        if (form.Keys.Any(name => !allowed.Contains(name, StringComparer.Ordinal)))
            throw Invalid("The upload contains an unsupported form field.");
    }

    private static PlatformException Invalid(string message) => new(400, "invalid_excel", message);
}
