using System.Globalization;
using System.IO.Compression;
using System.Xml;
using System.Xml.Linq;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure;

public sealed record ExcelImportLimits(
    int MaxFileBytes = 5 * 1024 * 1024,
    int MaxExpandedBytes = 32 * 1024 * 1024,
    int MaxRows = 5000,
    int MaxColumns = 50,
    int MaxCellCharacters = 4000,
    int MaxTotalCharacters = 16 * 1024 * 1024);

public sealed record ExcelWorkbookField(string Id, string Label, string DataType, bool Nullable);
public sealed record ExcelWorkbookData(string SheetName, int HeaderRow, long RowCount, IReadOnlyList<ExcelWorkbookField> Fields, IReadOnlyList<string?[]> Rows, IReadOnlyList<string[]> SampleRows, string Sha256);

public sealed class ExcelWorkbookReader(ExcelImportLimits limits)
{
    private static readonly XNamespace Main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    private static readonly XNamespace Relations = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    private const int MaxEntries = 128;
    private const int MaxSheets = 32;

    public IReadOnlyList<string> ListSheets(ReadOnlyMemory<byte> content, CancellationToken cancellationToken)
    {
        using var workbook = Open(content);
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            return ReadWorkbook(workbook).Sheets.Select(sheet => sheet.Name).ToArray();
        }
        catch (PlatformException) { throw; }
        catch (Exception error) when (IsInvalidPackage(error)) { throw Invalid("The XLSX workbook structure is invalid."); }
    }

    public ExcelWorkbookData Read(ReadOnlyMemory<byte> content, string sheetName, int headerRow, IReadOnlyList<ExcelImportFieldSelection>? requestedFields, CancellationToken cancellationToken)
    {
        if (headerRow is < 1 or > 10000 || string.IsNullOrWhiteSpace(sheetName) || sheetName.Length > 31)
            throw Invalid("Choose a valid worksheet and header row.");
        using var workbook = Open(content);
        try
        {
        var workbookInfo = ReadWorkbook(workbook);
        var sheet = workbookInfo.Sheets.SingleOrDefault(item => string.Equals(item.Name, sheetName, StringComparison.Ordinal))
            ?? throw Invalid("The selected worksheet does not exist in this workbook.");
        var document = ReadXml(FindEntry(workbook, sheet.Path), limits.MaxExpandedBytes);
        RejectFormula(document);

        var rawRows = new List<string?[]>();
        string[]? headers = null;
        var sharedStrings = ReadSharedStrings(workbook);
        var styleMap = ReadDateStyles(workbook);
        var totalCharacters = 0;
        var rowIndex = 0;
        var previousRowIndex = 0;
        var physicalRows = 0;
        foreach (var row in document.Root?.Element(Main + "sheetData")?.Elements(Main + "row") ?? [])
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (++physicalRows > limits.MaxRows * 2 + headerRow) throw TooLarge("The workbook contains too many worksheet rows to inspect.");
            var rowAddress = (string?)row.Attribute("r");
            rowIndex = rowAddress is null ? rowIndex + 1 : ParsePositiveInt(rowAddress) ?? throw Invalid("The worksheet contains an invalid row address.");
            if (rowIndex <= previousRowIndex || rowIndex > 1_048_576) throw Invalid("The worksheet contains an invalid row address.");
            previousRowIndex = rowIndex;
            if (rowIndex < headerRow) continue;
            var cells = new string?[limits.MaxColumns];
            var hasValue = false;
            var seenColumns = new HashSet<int>();
            foreach (var cell in row.Elements(Main + "c"))
            {
                var (column, cellRow) = CellAddress((string?)cell.Attribute("r"));
                if (cellRow != rowIndex || !seenColumns.Add(column)) throw Invalid("The worksheet contains a duplicate or mismatched cell address.");
                if (column > limits.MaxColumns) throw TooLarge("The workbook has too many columns.");
                var value = CellValue(cell, sharedStrings, styleMap, workbookInfo.Date1904);
                if (value is not null)
                {
                    if (value.Length > limits.MaxCellCharacters) throw TooLarge("A cell exceeds the supported text length.");
                    totalCharacters = checked(totalCharacters + value.Length);
                    if (totalCharacters > limits.MaxTotalCharacters) throw TooLarge("The workbook contains too much text to import safely.");
                    cells[column - 1] = value;
                    hasValue = true;
                }
            }

            if (rowIndex == headerRow)
            {
                var used = Array.FindLastIndex(cells, value => !string.IsNullOrWhiteSpace(value)) + 1;
                if (used == 0) throw Invalid("The selected header row is empty.");
                headers = cells.Take(used).Select(value => value?.Trim() ?? string.Empty).ToArray();
                if (headers.Any(string.IsNullOrWhiteSpace) || headers.Any(value => value.Length > 200 || value.Any(char.IsControl))
                    || headers.Distinct(StringComparer.OrdinalIgnoreCase).Count() != headers.Length)
                    throw Invalid("Header names must be nonempty, unique, and no longer than 200 characters.");
                continue;
            }

            if (headers is null) continue;
            if (cells.Skip(headers.Length).Any(value => value is not null))
                throw Invalid("Data rows contain values outside the selected header columns.");
            var values = cells.Take(headers.Length).ToArray();
            if (hasValue)
            {
                if (rawRows.Count >= limits.MaxRows) throw TooLarge("The workbook exceeds the row limit.");
                rawRows.Add(values);
            }
        }

        if (headers is null) throw Invalid("The selected header row was not found.");
        var fields = InferFields(headers, rawRows);
        if (requestedFields is not null)
        {
            if (requestedFields.Any(item => item is null || string.IsNullOrWhiteSpace(item.SourceFieldId) || string.IsNullOrWhiteSpace(item.DataType))
                || requestedFields.Count != fields.Count || requestedFields.Select(item => item.SourceFieldId).Distinct(StringComparer.Ordinal).Count() != fields.Count
                || requestedFields.Where((item, index) => item.SourceFieldId != fields[index].Id).Any())
                throw Invalid("The reviewed field list does not match the uploaded workbook.");
            var inferredFields = fields;
            fields = requestedFields.Select(requested =>
            {
                var columnIndex = Array.FindIndex(inferredFields.ToArray(), item => item.Id == requested.SourceFieldId);
                var field = columnIndex >= 0 ? inferredFields[columnIndex] : null;
                if (field is null)
                    throw Invalid("The reviewed field list does not match the uploaded workbook.");
                if (requested.DataType is not ("string" or "decimal" or "integer" or "date"))
                    throw Invalid("A reviewed field type is unsupported.");
                ValidateConversion(rawRows, columnIndex, requested.DataType);
                return field with { DataType = requested.DataType };
            }).ToArray();
        }
        var samples = rawRows.Take(10).Select(row => row.Select(value => value is null ? string.Empty : value.Length <= 120 ? value : value[..120]).ToArray()).ToArray();
        return new(sheetName, headerRow, rawRows.Count, fields, rawRows, samples,
            Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(content.Span)).ToLowerInvariant());
        }
        catch (PlatformException) { throw; }
        catch (Exception error) when (IsInvalidPackage(error)) { throw Invalid("The XLSX workbook structure or cell data is invalid."); }
    }

    private static bool IsInvalidPackage(Exception error) =>
        error is IOException or XmlException or ArgumentException or FormatException or OverflowException or InvalidOperationException or IndexOutOfRangeException;

    private ZipArchive Open(ReadOnlyMemory<byte> content)
    {
        if (content.Length == 0 || content.Length > limits.MaxFileBytes) throw TooLarge("The XLSX file exceeds the upload limit.");
        ZipArchive? archive = null;
        try
        {
            archive = new ZipArchive(new MemoryStream(content.ToArray(), writable: false), ZipArchiveMode.Read);
            if (archive.Entries.Count is 0 or > MaxEntries) throw Invalid("The XLSX package has an invalid number of parts.");
            long expanded = 0;
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var entry in archive.Entries)
            {
                if (!SafeEntryName(entry.FullName) || !names.Add(entry.FullName)
                    || entry.FullName.Contains("vbaProject", StringComparison.OrdinalIgnoreCase)
                    || entry.FullName.StartsWith("xl/externalLinks/", StringComparison.OrdinalIgnoreCase)
                    || entry.FullName.StartsWith("xl/embeddings/", StringComparison.OrdinalIgnoreCase)
                    || entry.FullName.StartsWith("xl/activeX/", StringComparison.OrdinalIgnoreCase)
                    || entry.FullName.Equals("xl/connections.xml", StringComparison.OrdinalIgnoreCase)
                    || entry.FullName.StartsWith("xl/queryTables/", StringComparison.OrdinalIgnoreCase)
                    || entry.Length > limits.MaxExpandedBytes
                    || entry.Length > Math.Max(1024, entry.CompressedLength) * 100L)
                    throw Invalid("The file is not a supported, safe XLSX workbook.");
                expanded = checked(expanded + entry.Length);
                if (expanded > limits.MaxExpandedBytes) throw TooLarge("The expanded workbook exceeds the processing limit.");
            }
            if (FindEntry(archive, "xl/workbook.xml") is null) throw Invalid("The uploaded file is not a valid XLSX workbook.");
            var contentTypes = ReadXml(FindEntry(archive, "[Content_Types].xml"), 1024 * 1024);
            var contentTypeValues = contentTypes.Descendants().Select(element => (string?)element.Attribute("ContentType") ?? string.Empty).ToArray();
            if (!contentTypeValues.Any(value => value.Equals("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", StringComparison.Ordinal))
                || contentTypeValues.Any(value => value.Contains("macroEnabled", StringComparison.OrdinalIgnoreCase) || value.Contains("vbaProject", StringComparison.OrdinalIgnoreCase)))
                throw Invalid("Only non-macro XLSX workbooks are supported.");
            foreach (var relationship in archive.Entries.Where(entry => entry.FullName.EndsWith(".rels", StringComparison.OrdinalIgnoreCase)))
            {
                var xml = ReadXml(relationship, limits.MaxExpandedBytes);
                if (xml.Descendants().Any(element => string.Equals((string?)element.Attribute("TargetMode"), "External", StringComparison.OrdinalIgnoreCase)))
                    throw Invalid("Workbooks with external links are not supported.");
            }
            return archive;
        }
        catch (PlatformException) { archive?.Dispose(); throw; }
        catch (Exception error) when (IsInvalidPackage(error))
        {
            archive?.Dispose();
            throw Invalid("The uploaded file is not a valid, safely readable XLSX workbook.");
        }
    }

    private (IReadOnlyList<Sheet> Sheets, bool Date1904) ReadWorkbook(ZipArchive archive)
    {
        var workbook = ReadXml(FindEntry(archive, "xl/workbook.xml"), limits.MaxExpandedBytes);
        var relationships = ReadXml(FindEntry(archive, "xl/_rels/workbook.xml.rels"), limits.MaxExpandedBytes);
        var targets = relationships.Root?.Elements().Where(element => element.Name.LocalName == "Relationship")
            .ToDictionary(element => (string?)element.Attribute("Id") ?? string.Empty, element => (string?)element.Attribute("Target") ?? string.Empty, StringComparer.Ordinal)
            ?? throw Invalid("The workbook relationships are invalid.");
        var sheets = workbook.Descendants(Main + "sheet").Select(element =>
        {
            var name = (string?)element.Attribute("name") ?? string.Empty;
            var id = (string?)element.Attribute(Relations + "id") ?? string.Empty;
            if (name.Length is 0 or > 31 || !targets.TryGetValue(id, out var target)) throw Invalid("The workbook worksheet list is invalid.");
            return new Sheet(name, WorksheetPath(target));
        }).ToArray();
        if (sheets.Length is 0 or > MaxSheets
            || sheets.Select(sheet => sheet.Name).Distinct(StringComparer.Ordinal).Count() != sheets.Length
            || sheets.Select(sheet => sheet.Path).Distinct(StringComparer.OrdinalIgnoreCase).Count() != sheets.Length)
            throw Invalid("The workbook has an invalid worksheet list.");
        if (workbook.Descendants().Any(element => element.Name.LocalName == "externalReferences"))
            throw Invalid("Workbooks with external links are not supported.");
        var worksheetPaths = archive.Entries
            .Where(entry => entry.FullName.StartsWith("xl/worksheets/", StringComparison.OrdinalIgnoreCase)
                && entry.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase))
            .Select(entry => entry.FullName)
            .Concat(sheets.Select(sheet => sheet.Path))
            .Distinct(StringComparer.OrdinalIgnoreCase);
        foreach (var path in worksheetPaths)
            RejectFormula(ReadXml(FindEntry(archive, path), limits.MaxExpandedBytes));
        var dateSystem = (string?)workbook.Descendants(Main + "workbookPr").FirstOrDefault()?.Attribute("date1904");
        var date1904 = dateSystem is "1" || bool.TryParse(dateSystem, out var use1904) && use1904;
        return (sheets, date1904);
    }

    private string[] ReadSharedStrings(ZipArchive archive)
    {
        var entry = FindEntry(archive, "xl/sharedStrings.xml", required: false);
        if (entry is null) return [];
        var document = ReadXml(entry, 16 * 1024 * 1024);
        var result = document.Root?.Elements(Main + "si").Select(item => string.Concat(item.Descendants(Main + "t").Select(text => text.Value))).ToArray()
            ?? throw Invalid("The workbook shared-string table is invalid.");
        if (result.Length > limits.MaxRows * limits.MaxColumns || result.Any(value => value.Length > limits.MaxCellCharacters))
            throw TooLarge("The workbook shared-string table exceeds the processing limit.");
        return result;
    }

    private static HashSet<int> ReadDateStyles(ZipArchive archive)
    {
        var entry = FindEntry(archive, "xl/styles.xml", required: false);
        if (entry is null) return [];
        var document = ReadXml(entry, 4 * 1024 * 1024);
        var customFormats = document.Descendants(Main + "numFmt")
            .Where(item => int.TryParse((string?)item.Attribute("numFmtId"), out _))
            .ToDictionary(item => int.Parse((string)item.Attribute("numFmtId")!, CultureInfo.InvariantCulture), item => (string?)item.Attribute("formatCode") ?? string.Empty);
        var builtInDateFormats = new HashSet<int>(Enumerable.Range(14, 14).Concat(Enumerable.Range(45, 3)));
        var formats = document.Descendants(Main + "cellXfs").Elements(Main + "xf").ToArray();
        return formats.Select((item, index) =>
        {
            var formatId = (int?)item.Attribute("numFmtId") ?? 0;
            var customDate = customFormats.TryGetValue(formatId, out var code)
                && System.Text.RegularExpressions.Regex.IsMatch(System.Text.RegularExpressions.Regex.Replace(code, "\"[^\"]*\"|\\[[^\\]]*\\]|\\\\.", string.Empty), "[ymdhs]", System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant);
            return (formatId, index, customDate);
        }).Where(item => builtInDateFormats.Contains(item.formatId) || item.customDate).Select(item => item.index).ToHashSet();
    }

    private static IReadOnlyList<ExcelWorkbookField> InferFields(string[] headers, IReadOnlyList<string?[]> rows)
    {
        return headers.Select((header, index) =>
        {
            var values = rows.Where(row => row[index] is not null).Select(row => row[index]!).ToArray();
            var type = values.Length == 0 ? "string"
                : values.All(value => decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out _))
                        ? values.All(value => long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out _)) ? "integer" : "decimal"
                : values.All(value => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _)) ? "date"
                : "string";
            return new ExcelWorkbookField("c" + (index + 1).ToString(CultureInfo.InvariantCulture), header, type, values.Length != rows.Count);
        }).ToArray();
    }

    private static void ValidateConversion(IReadOnlyList<string?[]> rows, int columnIndex, string dataType)
    {
        foreach (var row in rows)
        {
            var value = row[columnIndex];
            if (value is null) continue;
            var valid = dataType switch
            {
                "string" => value.Length <= 4000,
                "decimal" => decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out var number)
                    && number > -1000000000000000000m && number < 1000000000000000000m
                    && ((decimal.GetBits(number)[3] >> 16) & 0x7F) <= 10,
                "integer" => long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out _),
                "date" => DateOnly.TryParseExact(value, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _),
                _ => false
            };
            if (!valid) throw Invalid($"Values in field {columnIndex + 1} cannot be converted to {dataType}.");
        }
    }

    private static string? CellValue(XElement cell, string[] sharedStrings, HashSet<int> dateStyles, bool date1904)
    {
        var type = (string?)cell.Attribute("t");
        var value = cell.Element(Main + "v")?.Value;
        if (type == "inlineStr") value = string.Concat(cell.Descendants(Main + "t").Select(item => item.Value));
        if (value is null) return null;
        if (type == "e") throw Invalid("Cells containing spreadsheet errors are not supported.");
        if (type == "s")
        {
            if (!int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var index) || index < 0 || index >= sharedStrings.Length)
                throw Invalid("The workbook shared-string reference is invalid.");
            value = sharedStrings[index];
        }
        if (type == "b") return value == "1" ? "true" : value == "0" ? "false" : throw Invalid("The workbook contains an invalid boolean value.");
        if (type == "d")
        {
            if (DateTime.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind, out var isoDate))
                return isoDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            throw Invalid("The workbook contains an invalid date.");
        }
        if ((type is null or "n") && decimal.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var number) && cell.Attribute("s") is { } styleAttribute
            && int.TryParse(styleAttribute.Value, NumberStyles.None, CultureInfo.InvariantCulture, out var style) && dateStyles.Contains(style))
        {
            if (decimal.Truncate(number) != number) throw Invalid("Time-of-day values are not supported in date columns.");
            try
            {
                var date = (date1904 ? new DateTime(1904, 1, 1) : new DateTime(1899, 12, 30)).AddDays((double)number);
                return DateOnly.FromDateTime(date).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            }
            catch (ArgumentOutOfRangeException) { throw Invalid("The workbook contains an invalid Excel date."); }
        }
        if (type is null or "n")
        {
            if (!decimal.TryParse(value, NumberStyles.Float, CultureInfo.InvariantCulture, out var numericValue))
                throw Invalid("A numeric cell is outside the supported numeric range.");
            return numericValue.ToString(CultureInfo.InvariantCulture);
        }
        return value.Length == 0 ? null : value;
    }

    private static XDocument ReadXml(ZipArchiveEntry? entry, int maxBytes)
    {
        if (entry is null || entry.Length > maxBytes) throw Invalid("The workbook XML part is missing or too large.");
        try
        {
            using var stream = entry.Open();
            using var reader = XmlReader.Create(stream, new XmlReaderSettings
            {
                DtdProcessing = DtdProcessing.Prohibit,
                XmlResolver = null,
                MaxCharactersInDocument = maxBytes,
                MaxCharactersFromEntities = 0,
                IgnoreComments = true,
                IgnoreProcessingInstructions = true
            });
            return XDocument.Load(reader, LoadOptions.None);
        }
        catch (PlatformException) { throw; }
        catch (Exception error) when (error is IOException or XmlException or ArgumentException)
        {
            throw Invalid("The workbook contains an invalid or unreadable XML part.");
        }
    }

    private static void RejectFormula(XDocument document)
    {
        if (document.Descendants().Any(element => element.Name.LocalName == "f"))
            throw Invalid("Workbooks containing formulas are not supported. Import calculated values only.");
    }

    private static string WorksheetPath(string target)
    {
        if (target.Length is 0 or > 200 || target.StartsWith('/') || target.Contains('\\') || target.Contains(':')
            || target.Split('/').Any(part => part is "" or "." or ".."))
            throw Invalid("The workbook worksheet reference is invalid.");
        return target.StartsWith("xl/", StringComparison.Ordinal) ? target : "xl/" + target;
    }

    private static bool SafeEntryName(string value) =>
        value.Length is > 0 and <= 256 && !value.StartsWith('/') && !value.Contains('\\') && !value.Contains(':')
        && !value[..(value.EndsWith('/') ? value.Length - 1 : value.Length)].Split('/').Any(part => part is "" or "." or "..");

    private static ZipArchiveEntry? FindEntry(ZipArchive archive, string path, bool required = true)
    {
        var entry = archive.GetEntry(path);
        if (required && entry is null) throw Invalid("The XLSX package is missing a required part.");
        return entry;
    }

    private static int? ParsePositiveInt(string? value) =>
        int.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var result) && result > 0 ? result : null;

    private static (int Column, int Row) CellAddress(string? reference)
    {
        if (string.IsNullOrEmpty(reference) || reference.Length > 10) throw Invalid("The worksheet contains a cell without a valid address.");
        var value = 0;
        var index = 0;
        while (index < reference.Length && char.IsAsciiLetter(reference[index]))
        {
            if (index >= 3) throw Invalid("The worksheet contains an out-of-range cell address.");
            value = checked(value * 26 + char.ToUpperInvariant(reference[index]) - 'A' + 1);
            index++;
        }
        if (index == 0 || index == reference.Length || !int.TryParse(reference.AsSpan(index), NumberStyles.None, CultureInfo.InvariantCulture, out var row) || row < 1)
            throw Invalid("The worksheet contains an invalid cell address.");
        if (value is < 1 or > 16384 || row > 1_048_576) throw Invalid("The worksheet contains an out-of-range cell address.");
        return (value, row);
    }

    private static PlatformException Invalid(string message) => new(400, "invalid_excel", message);
    private static PlatformException TooLarge(string message) => new(413, "excel_upload_too_large", message);
    private sealed record Sheet(string Name, string Path);
}
