using System.Globalization;
using ClosedXML.Excel;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Rendering;

public sealed record ReportExportTable(string ComponentId, QueryRequest Query, QueryResult Result);
public sealed record ReportExportDocument(ArtifactDefinition Definition, IReadOnlyList<ReportExportTable> Tables);
public sealed record ReportExportFile(string FileName, string ContentType, byte[] Content);

public interface IReportFileRenderer
{
    ReportExportFile Render(ReportExportDocument document, string format, CancellationToken cancellationToken = default);
}

public sealed class ReportFileRenderer : IReportFileRenderer
{
    internal const string HelperPrefix = "drp_internal_count_";
    private const int MaxOutputBytes = 32 * 1024 * 1024;
    private const string PdfContentType = "application/pdf";
    private const string XlsxContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    public ReportExportFile Render(ReportExportDocument document, string format, CancellationToken cancellationToken = default)
    {
        if (document.Definition.Kind != "report" || document.Definition.Page is null ||
            document.Definition.Components is not { Count: > 0 } || document.Tables.Count == 0)
            throw new PlatformException(422, "export_not_supported", "Only published table reports can be exported.");

        var (content, contentType, extension) = format switch
        {
            "pdf" => (TrueTypePdfWriter.Render(document, cancellationToken), PdfContentType, "pdf"),
            "xlsx" => (RenderXlsx(document, cancellationToken), XlsxContentType, "xlsx"),
            _ => throw new PlatformException(400, "export_format_invalid", "Choose either PDF or XLSX.")
        };
        if (content.Length > MaxOutputBytes)
            throw new PlatformException(413, "export_too_large", "The export exceeds the maximum file size.");

        return new($"report-{SafeFilePart(document.Definition.Name)}.{extension}", contentType, content);
    }

    private static byte[] RenderXlsx(ReportExportDocument document, CancellationToken cancellationToken)
    {
        using var workbook = new XLWorkbook();
        foreach (var table in document.Tables)
        {
            var columns = VisibleColumns(table.Result);
            if (columns.Count == 0) throw InvalidResult();
            var rows = BuildRows(document.Definition, table);
            var sheet = workbook.Worksheets.Add(UniqueSheetName(table.ComponentId, workbook));
            sheet.Cell(1, 1).Value = document.Definition.Name;
            sheet.Cell(1, 1).Style.Font.Bold = true;
            sheet.Cell(1, 1).Style.Font.FontSize = 16;
            if (columns.Count > 1) sheet.Range(1, 1, 1, columns.Count).Merge();

            var page = document.Definition.Page!;
            var header = document.Definition.SchemaVersion == 2 ? page.Header : "";
            var footer = document.Definition.SchemaVersion == 2 ? page.Footer : "";
            var note = string.Join(" · ", new[] { header, footer }.Where(value => !string.IsNullOrWhiteSpace(value)));
            if (note.Length > 0)
            {
                sheet.Cell(2, 1).Value = note;
                if (columns.Count > 1) sheet.Range(2, 1, 2, columns.Count).Merge();
            }
            // ADR-036: Excel has no custom paper size, so a custom page prints on the printer's default paper.
            var paper = page.Size switch
            {
                "A3" => XLPaperSize.A3Paper,
                "A5" => XLPaperSize.A5Paper,
                "Letter" => XLPaperSize.LetterPaper,
                "Legal" => XLPaperSize.LegalPaper,
                "A4" => XLPaperSize.A4Paper,
                _ => (XLPaperSize?)null,
            };
            if (paper is { } paperSize) sheet.PageSetup.PaperSize = paperSize;
            sheet.PageSetup.PageOrientation = page.Orientation == "landscape" ? XLPageOrientation.Landscape : XLPageOrientation.Portrait;
            if (page.MarginsMm is { } margins)
            {
                sheet.PageSetup.Margins.Top = margins.TopMm / 25.4;
                sheet.PageSetup.Margins.Right = margins.RightMm / 25.4;
                sheet.PageSetup.Margins.Bottom = margins.BottomMm / 25.4;
                sheet.PageSetup.Margins.Left = margins.LeftMm / 25.4;
            }

            const int headerRow = 3;
            for (var columnIndex = 0; columnIndex < columns.Count; columnIndex++)
            {
                var cell = sheet.Cell(headerRow, columnIndex + 1);
                cell.Value = columns[columnIndex].Label;
                cell.Style.Font.Bold = true;
            }
            var formats = document.Definition.SchemaVersion == 2 ? document.Definition.Formats ?? [] : [];
            var formatByColumn = formats.ToDictionary(format => format.ColumnId, StringComparer.Ordinal);
            var summaryRows = new HashSet<int>();
            for (var rowIndex = 0; rowIndex < rows.Count; rowIndex++)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var targetRow = headerRow + rowIndex + 1;
                var row = rows[rowIndex];
                if (row.IsSummary) summaryRows.Add(targetRow);
                for (var columnIndex = 0; columnIndex < columns.Count; columnIndex++)
                {
                    var column = columns[columnIndex];
                    var cell = sheet.Cell(targetRow, columnIndex + 1);
                    var value = row.Values.GetValueOrDefault(column.Id);
                    if (row.IsSummary && row.LabelColumn == column.Id)
                        cell.Value = row.Label;
                    else
                        SetTypedValue(cell, value, column.DataType);
                    if (formatByColumn.TryGetValue(column.Id, out var format))
                        SetExcelFormat(cell, format, column.DataType);
                    else if (column.DataType == "date")
                        cell.Style.NumberFormat.Format = "yyyy-mm-dd";
                }
            }
            foreach (var rowIndex in summaryRows)
                sheet.Range(rowIndex, 1, rowIndex, columns.Count).Style.Font.Bold = true;
            sheet.SheetView.FreezeRows(headerRow);
            sheet.Columns(1, columns.Count).AdjustToContents(1, Math.Min(rows.Count + headerRow, 1000));
        }

        using var stream = new MemoryStream();
        cancellationToken.ThrowIfCancellationRequested();
        workbook.SaveAs(stream);
        return stream.ToArray();
    }

    internal static IReadOnlyList<QueryColumn> VisibleColumns(QueryResult result)
    {
        if (result.HasMore)
            throw new PlatformException(422, "export_result_truncated", "The query reached its 500-row limit. Add filters before exporting so the file is complete.");
        return result.Columns.Where(column => !column.Id.StartsWith(HelperPrefix, StringComparison.Ordinal)).ToArray();
    }

    internal static IReadOnlyList<ExportRow> BuildRows(ArtifactDefinition definition, ReportExportTable table)
    {
        var columns = VisibleColumns(table.Result);
        var measures = table.Query.Measures
            .Where(measure => measure.Alias?.StartsWith(HelperPrefix, StringComparison.Ordinal) != true)
            .Select((measure, index) => new MeasureColumn(
                measure,
                measure.Alias ?? $"{measure.Aggregation}_{measure.Field}",
                table.Query.Measures.Where(candidate => candidate.Field == measure.Field && candidate.Aggregation == "count")
                    .Select(candidate => candidate.Alias ?? $"count_{candidate.Field}")
                    .OrderByDescending(alias => alias == $"{HelperPrefix}{index}").FirstOrDefault() ?? $"{HelperPrefix}{index}"))
            .ToArray();
        if (measures.Any(measure => columns.All(column => column.Id != measure.ColumnId))) throw InvalidResult();

        var rows = table.Result.Rows.Select(row => new ExportRow(row, false, "", null)).ToList();
        var grouping = definition.SchemaVersion == 2 ? definition.Grouping : null;
        if (grouping is null || (!grouping.ShowSubtotals && !grouping.ShowGrandTotal)) return rows;
        var groupColumn = columns.FirstOrDefault(column => column.Id == grouping.Field) ?? throw InvalidResult();
        var groups = table.Result.Rows.GroupBy(row => row.GetValueOrDefault(grouping.Field)).ToArray();
        if (grouping.ShowSubtotals)
        {
            rows.Clear();
            foreach (var group in groups)
            {
                rows.AddRange(group.Select(row => new ExportRow(row, false, "", null)));
                var summary = Aggregate(group.ToArray(), measures);
                var groupValue = group.Key is null ? "Blank" : Convert.ToString(group.Key, CultureInfo.InvariantCulture) ?? "Blank";
                rows.Add(new(summary, true, $"{groupColumn.Label} · {groupValue} subtotal", grouping.Field));
            }
        }
        if (grouping.ShowGrandTotal)
            rows.Add(new(Aggregate(table.Result.Rows, measures), true, "Grand total", columns[0].Id));
        return rows;
    }

    private static Dictionary<string, object?> Aggregate(IReadOnlyList<Dictionary<string, object?>> rows, IReadOnlyList<MeasureColumn> measures)
    {
        var values = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var item in measures)
        {
            var present = rows.Select(row => row.GetValueOrDefault(item.ColumnId)).Where(value => value is not null).Select(value => value!).ToArray();
            object? total = item.Measure.Aggregation switch
            {
                "sum" or "count" => Sum(present),
                "min" => present.Length == 0 ? null : present.Aggregate(BetterMinimum),
                "max" => present.Length == 0 ? null : present.Aggregate(BetterMaximum),
                "avg" => WeightedAverage(rows, item.ColumnId, item.HelperId),
                // Distinct counts do not add up across groups (ADR-019), so totals stay empty.
                "countDistinct" => null,
                _ => throw InvalidResult()
            };
            values[item.ColumnId] = total;
        }
        return values;
    }

    private static decimal? Sum(IEnumerable<object> values)
    {
        var items = values.Select(ToDecimal).ToArray();
        return items.Length == 0 ? null : items.Sum();
    }

    private static decimal? WeightedAverage(IReadOnlyList<Dictionary<string, object?>> rows, string columnId, string helperId)
    {
        var weighted = 0m;
        var count = 0m;
        foreach (var row in rows)
        {
            var value = row.GetValueOrDefault(columnId);
            var weight = row.GetValueOrDefault(helperId);
            if (value is null || weight is null) continue;
            var numericWeight = ToDecimal(weight);
            weighted += ToDecimal(value) * numericWeight;
            count += numericWeight;
        }
        return count == 0 ? null : weighted / count;
    }

    private static object BetterMinimum(object left, object right) => Compare(left, right) <= 0 ? left : right;
    private static object BetterMaximum(object left, object right) => Compare(left, right) >= 0 ? left : right;
    private static int Compare(object left, object right)
    {
        if (left is IComparable comparable && left.GetType() == right.GetType()) return comparable.CompareTo(right);
        return StringComparer.Ordinal.Compare(Convert.ToString(left, CultureInfo.InvariantCulture), Convert.ToString(right, CultureInfo.InvariantCulture));
    }

    private static decimal ToDecimal(object value)
    {
        try { return Convert.ToDecimal(value, CultureInfo.InvariantCulture); }
        catch (Exception error) when (error is InvalidCastException or FormatException or OverflowException)
        { throw InvalidResult(); }
    }

    internal static void SetTypedValue(IXLCell cell, object? value, string dataType)
    {
        if (value is null) return;
        if (dataType == "date" && DateTime.TryParse(Convert.ToString(value, CultureInfo.InvariantCulture), CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var date))
        {
            cell.Value = date;
            return;
        }
        switch (value)
        {
            case string text: cell.Value = text; break;
            case bool boolean: cell.Value = boolean; break;
            case byte or short or int or long: cell.Value = Convert.ToInt64(value, CultureInfo.InvariantCulture); break;
            case float or double or decimal: cell.Value = Convert.ToDouble(value, CultureInfo.InvariantCulture); break;
            default: cell.Value = Convert.ToString(value, CultureInfo.InvariantCulture) ?? ""; break;
        }
    }

    private static void SetExcelFormat(IXLCell cell, ReportColumnFormat format, string dataType)
    {
        var places = format.DecimalPlaces ?? 2;
        var number = places == 0 ? "#,##0" : $"#,##0.{new string('0', places)}";
        cell.Style.NumberFormat.Format = format.Format == "date" || dataType == "date"
            ? "yyyy-mm-dd"
            : format.Format == "currency"
                ? $"\"{CurrencySymbol(format.CurrencyCode)}\"{number}"
                : number;
    }

    private static string CurrencySymbol(string? code) => code switch
    {
        "USD" => "$", "EUR" => "€", "GBP" => "£", "VND" => "₫", "JPY" or "CNY" => "¥",
        "CAD" => "CA$", "AUD" => "A$", "CHF" => "CHF ", "INR" => "₹", _ => ""
    };

    internal static string UniqueSheetName(string input, XLWorkbook workbook)
    {
        var safe = new string(input.Where(character => !":\\/?*[]".Contains(character)).Take(31).ToArray());
        if (string.IsNullOrWhiteSpace(safe)) safe = "Report";
        var candidate = safe;
        var suffix = 1;
        while (workbook.Worksheets.Any(sheet => string.Equals(sheet.Name, candidate, StringComparison.OrdinalIgnoreCase)))
        {
            var tail = $"-{suffix++}";
            candidate = safe[..Math.Min(safe.Length, 31 - tail.Length)] + tail;
        }
        return candidate;
    }

    internal static string SafeFilePart(string value)
    {
        var safe = new string(value.Where(character => char.IsAsciiLetterOrDigit(character) || character is '-' or '_').Take(60).ToArray());
        return string.IsNullOrWhiteSpace(safe) ? "report" : safe;
    }

    private static PlatformException InvalidResult() => new(422, "export_result_invalid", "The report result cannot be represented safely in the export.");
    internal sealed record ExportRow(IReadOnlyDictionary<string, object?> Values, bool IsSummary, string Label, string? LabelColumn);
    private sealed record MeasureColumn(QueryMeasure Measure, string ColumnId, string HelperId);
}
