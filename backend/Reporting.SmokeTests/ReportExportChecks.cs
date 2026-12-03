using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Rendering;

namespace Reporting.SmokeTests;

internal static class ReportExportChecks
{
    public static async Task<int> RunAsync()
    {
        var checks = 0;
        void Check(bool condition, string name)
        {
            if (!condition) throw new InvalidOperationException($"FAIL: {name}");
            Console.WriteLine($"PASS: {name}");
            checks++;
        }

        var query = new QueryRequest(1, "sales.orders", ["region", "orderDate"],
            [new("revenue", "avg", "drp_m_0"), new("revenue", "count", "drp_internal_count_0")], [], [], 500);
        var definition = new ArtifactDefinition(2, "report", "Báo cáo doanh thu",
            new("A4", "landscape", new(10, 12, 14, 16), "Sales summary", "Confidential", true),
            [new("sales-table", "table", query)], null,
            new("region", true, true),
            [new("drp_m_0", "currency", 2, "USD")]);
        var result = new QueryResult(
            [
                new("region", "Region", "string"),
                new("orderDate", "Order date", "date"),
                new("drp_m_0", "Average revenue", "decimal"),
                new("drp_internal_count_0", "Internal count", "integer")
            ],
            [
                new(StringComparer.Ordinal) { ["region"] = "North", ["orderDate"] = "2026-03-01", ["drp_m_0"] = 100m, ["drp_internal_count_0"] = 1L },
                new(StringComparer.Ordinal) { ["region"] = "North", ["orderDate"] = "2026-03-02", ["drp_m_0"] = 200m, ["drp_internal_count_0"] = 3L },
                new(StringComparer.Ordinal) { ["region"] = "South", ["orderDate"] = "2026-03-01", ["drp_m_0"] = 50m, ["drp_internal_count_0"] = 1L }
            ],
            false);
        var document = new ReportExportDocument(definition, [new("sales-table", query, result)]);
        var renderer = new ReportFileRenderer();

        var xlsx = renderer.Render(document, "xlsx");
        using (var workbook = new XLWorkbook(new MemoryStream(xlsx.Content)))
        {
            var sheet = workbook.Worksheet("sales-table");
            Check(sheet.Cell(1, 1).GetString() == definition.Name, "XLSX golden title matches the report definition");
            Check(sheet.Cell(3, 1).GetString() == "Region" && sheet.Cell(3, 3).GetString() == "Average revenue"
                && sheet.Cell(3, 4).IsEmpty(), "XLSX golden headers exclude internal aggregation columns");
            Check(sheet.Cell(4, 2).DataType == XLDataType.DateTime
                && sheet.Cell(4, 2).GetDateTime().ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) == "2026-03-01",
                "XLSX date values remain typed date cells");
            Check(sheet.Cell(6, 1).GetString() == "Region · North subtotal"
                && sheet.Cell(6, 3).DataType == XLDataType.Number
                && sheet.Cell(6, 3).GetDouble() == 175d,
                "XLSX North subtotal is a weighted average stored as a number");
            Check(sheet.Cell(9, 1).GetString() == "Grand total" && sheet.Cell(9, 3).GetDouble() == 150d,
                "XLSX grand total matches the weighted golden result");
            Check(sheet.PageSetup.PaperSize == XLPaperSize.A4Paper
                && sheet.PageSetup.PageOrientation == XLPageOrientation.Landscape
                && Math.Abs(sheet.PageSetup.Margins.Top - 10d / 25.4d) < .0001,
                "XLSX page setup uses the report's A4 orientation and margins");
        }

        var pdf = renderer.Render(document, "pdf");
        var pdfText = Encoding.Latin1.GetString(pdf.Content);
        Check(pdfText.StartsWith("%PDF-1.7", StringComparison.Ordinal)
            && pdfText.Contains("/FontFile2", StringComparison.Ordinal)
            && pdfText.Contains("/ToUnicode", StringComparison.Ordinal),
            "PDF golden file embeds an allowed TrueType font with Unicode mapping");
        Check(pdfText.Contains("/MediaBox [0 0 841.89 595.28]", StringComparison.Ordinal)
            && pdfText.Contains("> <00E1>", StringComparison.Ordinal)
            && pdfText.Contains("1 0 0 1 45.35", StringComparison.Ordinal),
            "PDF golden file uses A4 landscape geometry and a Unicode text map");
        var decodedPdf = ExtractPdfText(pdfText);
        Check(decodedPdf.Contains("Báo cáo doanh thu", StringComparison.Ordinal)
            && decodedPdf.Contains("Region · North subtotal", StringComparison.Ordinal)
            && decodedPdf.Contains("Grand total", StringComparison.Ordinal),
            "PDF golden content includes the title, grouped subtotal and grand total");
        var manyRows = Enumerable.Range(0, 100).Select(index => new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["region"] = $"Region {index}",
            ["orderDate"] = "2026-03-01",
            ["drp_m_0"] = 10m,
            ["drp_internal_count_0"] = 1L
        }).ToArray();
        var paginated = renderer.Render(new(definition with { Grouping = null },
            [new("sales-table", query, result with { Rows = manyRows })]), "pdf");
        var paginatedText = Encoding.Latin1.GetString(paginated.Content);
        Check(paginatedText.Split("/Type /Page /Parent", StringSplitOptions.None).Length - 1 > 1,
            "PDF golden data paginates onto multiple A4 pages");

        // ADR-036: the paper size reaches both files.
        var letter = definition with { Page = definition.Page! with { Size = "Letter", Orientation = "portrait" } };
        var letterPdf = Encoding.Latin1.GetString(renderer.Render(new(letter, document.Tables), "pdf").Content);
        using (var letterBook = new XLWorkbook(new MemoryStream(renderer.Render(new(letter, document.Tables), "xlsx").Content)))
            Check(letterPdf.Contains("/MediaBox [0 0 612 792]", StringComparison.Ordinal)
                && letterBook.Worksheet("sales-table").PageSetup.PaperSize == XLPaperSize.LetterPaper,
                "Letter portrait sets a 612×792 pt PDF page and Letter paper in Excel");
        var custom = definition with { Page = definition.Page! with { Size = "custom", WidthMm = 200, HeightMm = 300, Orientation = "landscape" } };
        var customPdf = Encoding.Latin1.GetString(renderer.Render(new(custom, document.Tables), "pdf").Content);
        Check(customPdf.Contains("/MediaBox [0 0 850.39 566.93]", StringComparison.Ordinal),
            "a custom landscape page swaps its width and height in the PDF");

        var tracking = new TrackingRenderer();
        var service = new ReportExportService(tracking);
        try
        {
            await service.CreateAsync(new("report-1", 1, "published", definition, 1),
                new("xlsx", 1),
                (_, _) => Task.FromException<QueryResult>(new PlatformException(404, "not_found", "Resource not found.")),
                CancellationToken.None);
            throw new InvalidOperationException("FAIL: an export without current permission must not be generated");
        }
        catch (PlatformException error) when (error.Code == "not_found")
        {
            Check(!tracking.WasCalled, "revoked execution permission prevents rendering or returning an export file");
        }

        try
        {
            renderer.Render(new(definition, [new("sales-table", query, result with { HasMore = true })]), "xlsx");
            throw new InvalidOperationException("FAIL: truncated exports must be rejected");
        }
        catch (PlatformException error) when (error.Code == "export_result_truncated")
        {
            Check(true, "truncated query results are rejected instead of exported as complete");
        }

        // OS/2 fsType licence bits: Restricted License (0x0002) and No subsetting (0x0100) must refuse
        // embedding; the reserved bit 0x0001 alone is not a restriction.
        var sourceFont = ResolveFontPath();
        var fontBytes = File.ReadAllBytes(sourceFont);
        var fsTypeOffset = Os2Offset(fontBytes) + 8;
        var tempFont = Path.Combine(Path.GetTempPath(), $"drp-fstype-{Guid.NewGuid():N}.ttf");
        var previousFont = Environment.GetEnvironmentVariable("DRP_PDF_FONT_FILE");
        try
        {
            Environment.SetEnvironmentVariable("DRP_PDF_FONT_FILE", tempFont);
            foreach (var (fsType, restricted) in new[] { ((ushort)0x0002, true), ((ushort)0x0100, true), ((ushort)0x0001, false), ((ushort)0x0000, false) })
            {
                var patched = (byte[])fontBytes.Clone();
                patched[fsTypeOffset] = (byte)(fsType >> 8);
                patched[fsTypeOffset + 1] = (byte)(fsType & 0xFF);
                File.WriteAllBytes(tempFont, patched);
                string? code = null;
                try { renderer.Render(document, "pdf"); }
                catch (PlatformException error) { code = error.Code; }
                Check(restricted ? code == "export_font_embedding_restricted" : code is null,
                    $"PDF font with fsType 0x{fsType:X4} is {(restricted ? "refused" : "embedded")}");
            }
        }
        finally
        {
            Environment.SetEnvironmentVariable("DRP_PDF_FONT_FILE", previousFont);
            File.Delete(tempFont);
        }

        return checks;
    }

    private static string ResolveFontPath()
    {
        var configured = Environment.GetEnvironmentVariable("DRP_PDF_FONT_FILE");
        if (!string.IsNullOrWhiteSpace(configured)) return configured;
        var candidates = OperatingSystem.IsWindows()
            ? new[] { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Fonts), "arial.ttf") }
            : OperatingSystem.IsMacOS()
                ? new[] { "/System/Library/Fonts/Supplemental/Arial.ttf", "/Library/Fonts/Arial.ttf" }
                : new[] { "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf" };
        return candidates.FirstOrDefault(File.Exists) ?? throw new InvalidOperationException("FAIL: no PDF font available for the fsType check");
    }

    private static int Os2Offset(byte[] font)
    {
        var count = (font[4] << 8) | font[5];
        for (var index = 0; index < count; index++)
        {
            var entry = 12 + index * 16;
            if (Encoding.ASCII.GetString(font, entry, 4) == "OS/2")
                return (font[entry + 8] << 24) | (font[entry + 9] << 16) | (font[entry + 10] << 8) | font[entry + 11];
        }
        throw new InvalidOperationException("FAIL: PDF font has no OS/2 table");
    }

    private static string ExtractPdfText(string pdf)
    {
        var unicodeByCid = Regex.Matches(pdf, @"<(?<cid>[0-9A-F]{4})> <(?<unicode>[0-9A-F]{4,8})>")
            .ToDictionary(match => Convert.ToUInt16(match.Groups["cid"].Value, 16),
                match => Encoding.BigEndianUnicode.GetString(Convert.FromHexString(match.Groups["unicode"].Value)));
        var text = new StringBuilder();
        foreach (Match command in Regex.Matches(pdf, @"<(?<codes>(?:[0-9A-F]{4})+)> Tj"))
        {
            var codes = command.Groups["codes"].Value;
            for (var index = 0; index < codes.Length; index += 4)
            {
                var cid = Convert.ToUInt16(codes.Substring(index, 4), 16);
                if (unicodeByCid.TryGetValue(cid, out var value)) text.Append(value);
            }
            text.Append(' ');
        }
        return text.ToString();
    }

    private sealed class TrackingRenderer : IReportFileRenderer
    {
        public bool WasCalled { get; private set; }
        public ReportExportFile Render(ReportExportDocument document, string format, CancellationToken cancellationToken = default)
        {
            WasCalled = true;
            throw new InvalidOperationException("Renderer must not run when execution authorization fails.");
        }
    }
}
