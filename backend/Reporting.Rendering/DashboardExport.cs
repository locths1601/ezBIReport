using System.Buffers.Binary;
using System.Globalization;
using ClosedXML.Excel;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Rendering;

/// <summary>ADR-025: a validated JPEG slice of a dashboard; the bytes go into the PDF unchanged (DCTDecode).</summary>
public sealed record JpegImage(byte[] Bytes, int Width, int Height, int Components)
{
    public const int MaxBytes = 4 * 1024 * 1024;
    public const int MaxSide = 6000;

    /// <summary>
    /// Accepts only a well-formed baseline or progressive JPEG with 8-bit gray or RGB samples whose size matches the
    /// declared one. Nothing else reaches the PDF.
    /// </summary>
    public static JpegImage Parse(string? base64, int declaredWidth, int declaredHeight)
    {
        static PlatformException Invalid() => new(400, "export_snapshot_invalid", "The dashboard picture could not be read. Reload the page and try again.");
        if (string.IsNullOrEmpty(base64)) throw Invalid();
        if (base64.Length > (MaxBytes + 2) / 3 * 4) throw new PlatformException(413, "export_snapshot_too_large", "The dashboard picture is too large. Export a shorter page.");
        byte[] bytes;
        try { bytes = Convert.FromBase64String(base64); }
        catch (FormatException) { throw Invalid(); }
        if (bytes.Length is < 128 or > MaxBytes || bytes[0] != 0xFF || bytes[1] != 0xD8 || bytes[^2] != 0xFF || bytes[^1] != 0xD9) throw Invalid();
        var position = 2;
        while (position + 4 <= bytes.Length)
        {
            if (bytes[position] != 0xFF) throw Invalid();
            var marker = bytes[position + 1];
            if (marker == 0xFF) { position++; continue; }
            if (marker is 0xD8 or 0x01 || marker is >= 0xD0 and <= 0xD7) { position += 2; continue; }
            if (marker is 0xD9 or 0xDA) break;
            var length = BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(position + 2));
            if (length < 2 || position + 2 + length > bytes.Length) throw Invalid();
            if (marker is 0xC0 or 0xC1 or 0xC2)
            {
                if (length < 8) throw Invalid();
                var precision = bytes[position + 4];
                var height = BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(position + 5));
                var width = BinaryPrimitives.ReadUInt16BigEndian(bytes.AsSpan(position + 7));
                var components = bytes[position + 9];
                if (precision != 8 || components is not (1 or 3) || width != declaredWidth || height != declaredHeight || width is < 1 or > MaxSide || height is < 1 or > MaxSide) throw Invalid();
                return new JpegImage(bytes, width, height, components);
            }
            if (marker is >= 0xC3 and <= 0xCF && marker is not (0xC4 or 0xC8 or 0xCC)) throw Invalid();
            position += 2 + length;
        }
        throw Invalid();
    }
}

/// <summary>One visual of a dashboard with its data, as the viewer would see it.</summary>
public sealed record DashboardExportSheet(string Title, string PageName, QueryResult Result);
/// <summary>The dashboard, the parameters and filters in force, and the data of each visual.</summary>
public sealed record DashboardExportDocument(string Name, int Version, IReadOnlyList<string> Context, DateTimeOffset ExportedAt, IReadOnlyList<DashboardExportSheet> Sheets);

public static class DashboardFileRenderer
{
    private const string XlsxContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    /// <summary>ADR-025: one sheet per visual: names, parameters, filters and time above the typed data.</summary>
    public static ReportExportFile RenderXlsx(DashboardExportDocument document, CancellationToken cancellationToken)
    {
        if (document.Sheets.Count == 0) throw new PlatformException(422, "export_not_supported", "This page has no visuals with data to export.");
        using var workbook = new XLWorkbook();
        foreach (var sheetData in document.Sheets)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var columns = sheetData.Result.Columns.Where(column => !column.Id.StartsWith(ReportFileRenderer.HelperPrefix, StringComparison.Ordinal)).ToArray();
            var sheet = workbook.Worksheets.Add(ReportFileRenderer.UniqueSheetName(sheetData.Title, workbook));
            var row = 1;
            sheet.Cell(row, 1).Value = sheetData.Title;
            sheet.Cell(row, 1).Style.Font.Bold = true;
            sheet.Cell(row, 1).Style.Font.FontSize = 14;
            row++;
            sheet.Cell(row++, 1).Value = $"{document.Name} · {sheetData.PageName} · version {document.Version}";
            foreach (var line in document.Context) sheet.Cell(row++, 1).Value = line;
            sheet.Cell(row++, 1).Value = "Exported " + document.ExportedAt.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture);
            if (sheetData.Result.HasMore)
            {
                var warning = sheet.Cell(row++, 1);
                warning.Value = "Only the first 500 rows are shown, as on screen. Add filters to see all rows.";
                warning.Style.Font.FontColor = XLColor.DarkRed;
            }
            for (var first = 1; first < row; first++) sheet.Cell(first, 1).Style.Alignment.WrapText = false;
            row++;
            var headerRow = row;
            for (var index = 0; index < columns.Length; index++)
            {
                var cell = sheet.Cell(headerRow, index + 1);
                cell.Value = columns[index].Label;
                cell.Style.Font.Bold = true;
                cell.Style.Fill.BackgroundColor = XLColor.FromHtml("#EEF4F1");
            }
            foreach (var values in sheetData.Result.Rows)
            {
                cancellationToken.ThrowIfCancellationRequested();
                row++;
                for (var index = 0; index < columns.Length; index++)
                {
                    var cell = sheet.Cell(row, index + 1);
                    ReportFileRenderer.SetTypedValue(cell, values.GetValueOrDefault(columns[index].Id), columns[index].DataType);
                    if (columns[index].DataType == "date") cell.Style.NumberFormat.Format = "yyyy-mm-dd";
                    else if (columns[index].DataType == "decimal") cell.Style.NumberFormat.Format = "#,##0.##";
                    else if (columns[index].DataType == "integer") cell.Style.NumberFormat.Format = "#,##0";
                }
            }
            if (columns.Length > 0)
            {
                sheet.SheetView.FreezeRows(headerRow);
                sheet.Range(headerRow, 1, Math.Max(row, headerRow), columns.Length).SetAutoFilter();
                sheet.Columns(1, columns.Length).AdjustToContents(headerRow, Math.Min(row, headerRow + 1000));
            }
        }
        using var stream = new MemoryStream();
        workbook.SaveAs(stream);
        return new($"dashboard-{ReportFileRenderer.SafeFilePart(document.Name)}.xlsx", XlsxContentType, stream.ToArray());
    }

    public static ReportExportFile RenderPdf(string name, int version, DateTimeOffset exportedAt, IReadOnlyList<JpegImage> slices, CancellationToken cancellationToken)
    {
        var footer = $"Exported {exportedAt.ToString("yyyy-MM-dd HH:mm 'UTC'", CultureInfo.InvariantCulture)} from DRP";
        var content = TrueTypePdfWriter.RenderSnapshot($"{name} · version {version}", footer, slices, cancellationToken);
        return new($"dashboard-{ReportFileRenderer.SafeFilePart(name)}.pdf", "application/pdf", content);
    }
}
