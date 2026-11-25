using System.IO.Compression;
using System.Text;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure;

namespace Reporting.SmokeTests;

internal static class ExcelWorkbookChecks
{
    public static int Run()
    {
        var checks = 0;
        var reader = new ExcelWorkbookReader(new ExcelImportLimits());
        var content = Workbook();
        var preview = reader.Read(content, "Orders", 1, null, CancellationToken.None);
        Check(preview.RowCount == 2 && preview.Fields.Select(field => field.Id).SequenceEqual(["c1", "c2", "c3"])
            && preview.Fields.Select(field => field.DataType).SequenceEqual(["string", "decimal", "date"])
            && preview.Rows[0].SequenceEqual(new string?[] { "Widget", "12.5", "2026-01-02" }),
            "XLSX preview infers typed columns and reads values without executing formulas");
        var typed = reader.Read(content, "Orders", 1,
        [
            new("c1", "string"), new("c2", "string"), new("c3", "date")
        ], CancellationToken.None);
        Check(typed.Fields[1].DataType == "string", "XLSX schema review applies validated field type overrides");
        Reject(() => reader.Read(content, "Orders", 1, [new("c1", "string"), new("c2", "integer"), new("c3", "date")], CancellationToken.None), 400,
            "XLSX type review rejects values that cannot be converted");
        Reject(() => reader.Read(Workbook(formula: true), "Orders", 1, null, CancellationToken.None), 400, "XLSX formulas are rejected without evaluation");
        Reject(() => reader.Read(Workbook(formula: true, worksheetTarget: "sheet1.xml"), "Orders", 1, null, CancellationToken.None), 400,
            "XLSX formula checks follow nonstandard worksheet relationship targets");
        Reject(() => reader.Read(Workbook(externalLink: true), "Orders", 1, null, CancellationToken.None), 400, "XLSX external relationships are rejected");
        Reject(() => reader.Read(Workbook(macro: true), "Orders", 1, null, CancellationToken.None), 400, "XLSX macro-enabled content is rejected");
        Reject(() => reader.Read(content, "Missing", 1, null, CancellationToken.None), 400, "XLSX preview requires a worksheet in the actual workbook");
        Reject(() => new ExcelWorkbookReader(new(MaxFileBytes: 16)).ListSheets(content, CancellationToken.None), 413, "XLSX upload size limits are enforced before parsing");
        Reject(() => new ExcelWorkbookReader(new(MaxRows: 1)).Read(content, "Orders", 1, null, CancellationToken.None), 413, "XLSX data row quota is enforced");
        Reject(() => new ExcelWorkbookReader(new(MaxColumns: 2)).Read(content, "Orders", 1, null, CancellationToken.None), 413, "XLSX column quota is enforced");
        return checks;

        void Check(bool condition, string name)
        {
            if (!condition) throw new InvalidOperationException("FAIL: " + name);
            Console.WriteLine("PASS: " + name);
            checks++;
        }
    }

    private static void Reject(Action operation, int status, string name)
    {
        try { operation(); }
        catch (PlatformException error) when (error.Status == status)
        {
            Console.WriteLine("PASS: " + name);
            return;
        }
        throw new InvalidOperationException("FAIL: " + name);
    }

    private static byte[] Workbook(bool formula = false, bool externalLink = false, bool macro = false, string worksheetTarget = "worksheets/sheet1.xml")
    {
        using var buffer = new MemoryStream();
        using (var archive = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true))
        {
            archive.CreateEntry("xl/");
            archive.CreateEntry("xl/_rels/");
            archive.CreateEntry("xl/worksheets/");
            Add("[Content_Types].xml", $"""
                <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.{(macro ? "sheet.macroEnabled" : "sheet")}.main+xml"/>
                  <Override PartName="/xl/{worksheetTarget}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
                </Types>
                """);
            Add("xl/workbook.xml", """
                <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                  <sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets>
                </workbook>
                """);
            Add("xl/_rels/workbook.xml.rels", $"""
                <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                  <Relationship Id="rId1" Type="worksheet" Target="{worksheetTarget}"/>
                  {(externalLink ? "<Relationship Id=\"rId2\" Type=\"externalLink\" Target=\"https://example.test/book.xlsx\" TargetMode=\"External\"/>" : string.Empty)}
                </Relationships>
                """);
            Add($"xl/{worksheetTarget}", $"""
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                  <sheetData>
                    <row r="1"><c r="A1" t="inlineStr"><is><t>Product</t></is></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c><c r="C1" t="inlineStr"><is><t>Order date</t></is></c></row>
                    <row r="2"><c r="A2" t="inlineStr"><is><t>Widget</t></is></c><c r="B2"><v>12.5</v>{(formula ? "<f>10+2.5</f>" : string.Empty)}</c><c r="C2" t="d"><v>2026-01-02</v></c></row>
                    <row r="3"><c r="A3" t="inlineStr"><is><t>Gadget</t></is></c><c r="B3"><v>7</v></c><c r="C3"/></row>
                  </sheetData>
                </worksheet>
                """);

            void Add(string name, string xml)
            {
                var entry = archive.CreateEntry(name);
                using var writer = new StreamWriter(entry.Open(), new UTF8Encoding(false));
                writer.Write(xml);
            }
        }
        return buffer.ToArray();
    }
}
