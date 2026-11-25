using System.Text;
using System.Text.Json;
using ClosedXML.Excel;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Rendering;

namespace Reporting.SmokeTests;

/// <summary>ADR-025: dashboard exports. Excel per visual with parameters and cross-filter; PDF from validated JPEG slices.</summary>
internal static class DashboardExportChecks
{
    // A 40×24 RGB JPEG.
    private const string Jpeg = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAYACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDjKKKKD44KKKKACiiigAooooAKKKKACiiigD//2Q==";

    public static async Task<int> RunAsync()
    {
        var checks = 0;
        void Check(bool condition, string name)
        {
            if (!condition) throw new InvalidOperationException($"FAIL: {name}");
            Console.WriteLine($"PASS: {name}");
            checks++;
        }
        static async Task<string?> Refused(Func<Task> action)
        {
            try { await action(); return null; } catch (PlatformException error) { return error.Code; }
        }

        // JPEG slices.
        var image = JpegImage.Parse(Jpeg, 40, 24);
        Check(image.Width == 40 && image.Height == 24 && image.Components == 3, "pdf: a real JPEG is accepted with its size and colour channels");
        var bytes = Convert.FromBase64String(Jpeg);
        var png = Convert.ToBase64String([0x89, (byte)'P', (byte)'N', (byte)'G', .. new byte[200]]);
        var truncated = Convert.ToBase64String(bytes[..^40]);
        var noSize = Convert.ToBase64String([0xFF, 0xD8, .. new byte[200], 0xFF, 0xD9]);
        Check(new[] { () => JpegImage.Parse(Jpeg, 41, 24), () => JpegImage.Parse(png, 40, 24), () => JpegImage.Parse(truncated, 40, 24), () => JpegImage.Parse(noSize, 40, 24), () => JpegImage.Parse("not base64!", 40, 24), () => JpegImage.Parse(null, 40, 24) }
                .All(parse => { try { parse(); return false; } catch (PlatformException error) { return error.Code == "export_snapshot_invalid"; } }),
            "pdf: a wrong declared size, PNG, truncated or size-less data and non-base64 text are refused before rendering");

        // Dashboard with two pages: a bar chart, a KPI and a slicer, and a table on page 2.
        var bar = new DashboardWidget("w-bar", "bar", new(1, "hr.turnover", ["department"], [new("leavers", "sum", "m0")], [], [], 500), new(0, 0, 8, 4), Title: "Nghỉ việc theo phòng ban");
        var kpi = new DashboardWidget("w-kpi", "kpi", new(1, "hr.turnover", [], [new("leavers", "sum", "m0")], [], [], 1), new(8, 0, 4, 2));
        var slicer = new DashboardWidget("w-slicer", "slicer", new(1, "hr.turnover", ["department"], [], [], [], 500), new(8, 2, 4, 2));
        var table = new DashboardWidget("w-table", "table", new(1, "hr.turnover", ["employee"], [], [], [], 500), new(0, 0, 12, 4));
        var definition = new ArtifactDefinition(2, "dashboard", "Dashboard nghỉ việc", Pages: [new("p1", "Tổng quan", [bar, kpi, slicer]), new("p2", "Chi tiết", [table])]);
        var artifact = new ArtifactResponse("a-1", 3, "published", definition, 2);
        var dataset = new DatasetDefinition(1, "hr.turnover", 3, "Nghỉ việc", "", "One row per leaver",
            [new("department", "Phòng ban", "string", "dimension", ["count"], true, true), new("employee", "Nhân viên", "string", "dimension", ["count"], true, true),
             new("leavers", "Số người nghỉ", "integer", "measure", ["sum"], true, true)],
            Parameters: [new("@FromYear", "Từ năm", "date", "2025-01-01")]);
        var calls = new List<(string Widget, IReadOnlyList<QueryFilter>? Filters, IReadOnlyList<ProcedureArgument>? Parameters)>();
        var running = 0; var peak = 0;
        async Task<QueryResult> Execute(string widget, IReadOnlyList<QueryFilter>? filters, IReadOnlyList<ProcedureArgument>? parameters, CancellationToken token)
        {
            lock (calls) { calls.Add((widget, filters, parameters)); peak = Math.Max(peak, ++running); }
            await Task.Delay(30, token);
            lock (calls) running--;
            return widget switch
            {
                "w-bar" => new([new("department", "Phòng ban", "string"), new("m0", "Số người nghỉ", "integer")], [new() { ["department"] = "Kinh doanh", ["m0"] = 12L }, new() { ["department"] = "Kỹ thuật", ["m0"] = 7L }], false),
                "w-kpi" => new([new("m0", "Số người nghỉ", "integer")], [new() { ["m0"] = 19L }], false),
                _ => new([new("employee", "Nhân viên", "string")], [new() { ["employee"] = "NV001" }], true),
            };
        }
        var service = new ReportExportService(new ReportFileRenderer(), new FixedClock(new DateTimeOffset(2026, 11, 22, 3, 0, 0, TimeSpan.Zero)));
        var filter = new QueryFilter("department", "eq", JsonSerializer.SerializeToElement("Kinh doanh"));
        var xlsx = await service.CreateAsync(artifact, new("xlsx", 2, [new("@FromYear", "2026-01-01"), new("@Other", "x")], [filter], "p1"), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(dataset), CancellationToken.None);
        using (var workbook = new XLWorkbook(new MemoryStream(xlsx.Content)))
        {
            var sheets = workbook.Worksheets.ToArray();
            var first = sheets[0];
            var text = string.Join("\n", first.RangeUsed()!.Cells().Select(cell => cell.GetString()));
            Check(sheets.Length == 2 && first.Name.StartsWith("Nghỉ việc theo phòng ban", StringComparison.Ordinal) && calls.All(call => call.Widget != "w-slicer") && calls.Count == 2,
                "xlsx: one sheet per visual of the chosen page, named by its title; slicers and other pages are left out");
            Check(text.Contains("Dashboard nghỉ việc · Tổng quan · version 2", StringComparison.Ordinal) && text.Contains("Parameters: Từ năm = 2026-01-01", StringComparison.Ordinal)
                && text.Contains("Filter: Phòng ban = Kinh doanh", StringComparison.Ordinal) && text.Contains("Exported 2026-11-22 03:00 UTC", StringComparison.Ordinal),
                "xlsx: each sheet names the dashboard, page and version and lists parameters, filter and export time with their labels");
            var header = first.Search("Số người nghỉ").First(cell => cell.Style.Font.Bold);
            Check(header.CellBelow().GetString() == "12" && header.CellBelow().DataType == XLDataType.Number && header.CellLeft().GetString() == "Phòng ban" && sheets[1].Name.StartsWith("Số người nghỉ", StringComparison.Ordinal)
            && !text.Contains("sum ", StringComparison.Ordinal),
                "xlsx: data cells are typed numbers under their column labels; an untitled visual is named after its fields");
        }
        Check(calls.All(call => call.Filters is [{ Field: "department" }] && call.Parameters is [{ Name: "@FromYear", Value: "2026-01-01" }]) && peak == 2,
            "xlsx: the cross-filter reaches visuals whose dataset has the field, each visual gets only its dataset's parameters, and visuals run together");

        calls.Clear();
        var all = await service.CreateAsync(artifact, new("xlsx", 2), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(dataset), CancellationToken.None);
        using (var workbook = new XLWorkbook(new MemoryStream(all.Content)))
        {
            var detail = workbook.Worksheets.Last();
            Check(workbook.Worksheets.Count == 3 && calls.All(call => call.Filters is null) && detail.Search("Only the first 500 rows", System.Globalization.CompareOptions.None).Any(),
                "xlsx: without a page every page is exported; a visual at the row limit carries a warning instead of failing");
        }

        // PDF from slices.
        var pdf = await service.CreateAsync(artifact, new("pdf", 2, PageId: "p1", Snapshot: [new(Jpeg, 40, 24), new(Jpeg, 40, 24)]), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(null), CancellationToken.None);
        var pdfText = Encoding.Latin1.GetString(pdf.Content);
        Check(pdf.ContentType == "application/pdf" && pdf.FileName.EndsWith(".pdf", StringComparison.Ordinal) && pdfText.StartsWith("%PDF-1.7", StringComparison.Ordinal)
            && pdfText.Split("/Type /Page /Parent").Length - 1 == 2 && pdfText.Split("/Filter /DCTDecode").Length - 1 == 2 && pdfText.Contains("/XObject << /Im1", StringComparison.Ordinal)
            && pdfText.Contains("/MediaBox [0 0 841.89 595.28]", StringComparison.Ordinal) && pdf.Content.AsSpan().IndexOf(bytes) > 0,
            "pdf: each JPEG slice becomes one landscape A4 page, embedded unchanged as an image");
        Check(await Refused(() => service.CreateAsync(artifact, new("pdf", 2), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(null), CancellationToken.None)) == "export_snapshot_required"
            && await Refused(() => service.CreateAsync(artifact, new("pdf", 2, Snapshot: Enumerable.Repeat(new ExportSnapshotPage(Jpeg, 40, 24), 11).ToArray()), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(null), CancellationToken.None)) == "export_snapshot_too_large"
            && await Refused(() => service.CreateAsync(artifact, new("xlsx", 2, Snapshot: [new(Jpeg, 40, 24)]), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(null), CancellationToken.None)) == "invalid_request"
            && await Refused(() => service.CreateAsync(artifact, new("xlsx", 2, PageId: "missing"), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(null), CancellationToken.None)) == "invalid_request"
            && await Refused(() => service.CreateAsync(artifact, new("xlsx", 1), Execute, (_, _) => Task.FromResult<DatasetDefinition?>(null), CancellationToken.None)) == "publication_conflict",
            "exports: a dashboard PDF needs 1–10 pictures, pictures belong to PDF only, the page must exist and the version must be current");
        return checks;
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider { public override DateTimeOffset GetUtcNow() => now; }
}
