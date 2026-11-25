using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private async Task CheckExcelImportAsync(SqlDatasetAuthoringService authoring)
    {
        var workbookBytes = Workbook();
        var importer = new SqlExcelImportService(metadataFactory, secrets, authoring, new ExcelWorkbookReader(new ExcelImportLimits()), "drp_query_reader", allowInsecureDevelopment: true);
        await ExpectPlatformAsync(async () => { await importer.PreviewAsync(tenantB, ApprovedA.ToString("D"), workbookBytes, null, 1, cancellationToken); },
            404, "Excel import source discovery is tenant-scoped and requires Data Engineer permissions");

        var sheets = await importer.PreviewAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, null, 1, cancellationToken);
        Check(sheets.Sheets.SequenceEqual(["Orders"]) && sheets.RowCount is null, "Excel initial preview returns workbook sheet names without inventing a selected sheet");
        var preview = await importer.PreviewAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, "Orders", 1, cancellationToken);
        Check(preview.RowCount == 2 && preview.Fields.Select(field => field.DataType).SequenceEqual(["string", "decimal", "date"])
            && preview.Fields.Select(field => field.Label).SequenceEqual(["Product", "Amount", "Order date"])
            && preview.SampleRows[0].SequenceEqual(["Widget", "12.5", "2026-01-02"]),
            "Excel preview returns inferred types and bounded sample values from the selected sheet");

        var selections = preview.Fields.Select(field => new ExcelImportFieldSelection(field.Id, field.DataType)).ToArray();
        await ExpectPlatformAsync(async () =>
        {
            await importer.ImportAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, "Orders", 1, new string('0', 64), selections, cancellationToken);
        }, 409, "Excel import refuses a workbook whose digest changed after preview");

        await SqlAsync("UPDATE drp.TenantDataSources SET ImportSecretReference=SecretReference WHERE TenantId=N'tenant-a' AND Alias=N'source-a'");
        await ExpectPlatformAsync(async () =>
        {
            await importer.ImportAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, "Orders", 1, preview.Sha256, selections, cancellationToken);
        }, 503, "Excel import refuses to reuse the read-only source credential reference");
        await SqlAsync("UPDATE drp.TenantDataSources SET ImportSecretReference=@reference WHERE TenantId=N'tenant-a' AND Alias=N'source-a'",
            ("@reference", $"env:{ImportAEnvironment}"));

        var imported = await importer.ImportAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, "Orders", 1, preview.Sha256, selections, cancellationToken);
        Check(imported.SnapshotVersion == 1 && imported.RowCount == 2 && imported.Sha256 == preview.Sha256 && imported.SchemaHash.Length == 64,
            "Excel confirmation materializes a typed immutable snapshot and returns lineage hashes");
        var discovered = await authoring.GetViewAsync(tenantA, imported.ApprovedView.Id, cancellationToken);
        Check(discovered.Fields.Select(field => field.Label).SequenceEqual(["Product", "Amount", "Order date"])
            && discovered.Fields.Select(field => field.DataType).SequenceEqual(["string", "decimal", "date"]),
            "imported approved view preserves reviewed labels and SQL types on discovery");
        Check(await databases.ScalarAsync<long>(databases.TenantAName,
            $"SELECT COUNT_BIG(*) FROM reporting_import.[v_{Guid.Parse(imported.SnapshotId):N}]", cancellationToken) == 2
            && await databases.ScalarAsync<decimal>(databases.TenantAName,
                $"SELECT SUM([f002]) FROM reporting_import.[v_{Guid.Parse(imported.SnapshotId):N}]", cancellationToken) == 17.75m,
            "tenant view contains the exact imported rows and numeric values");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ExcelImportSnapshots WHERE SnapshotId=@id AND [RowCount]=2 AND DATALENGTH(FileSha256)=32 AND DATALENGTH(SchemaHash)=32",
            ("@id", Guid.Parse(imported.SnapshotId))) == 1
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ExcelImportSnapshots WHERE ImportedBy=N'user-a' AND SheetName=N'Orders' AND HeaderRow=1") == 1,
            "metadata persists immutable file digest, schema hash, importer, sheet, header, and row count");
        Check(await databases.ScalarAsync<int>(databases.TenantAName, """
            SELECT COUNT(*) FROM sys.database_permissions p
            JOIN sys.database_principals r ON r.principal_id=p.grantee_principal_id
            WHERE r.name=N'drp_query_reader' AND p.major_id=OBJECT_ID(@view)
              AND p.permission_name IN(N'SELECT',N'VIEW DEFINITION') AND p.state_desc=N'GRANT'
            """, cancellationToken, ("@view", $"reporting_import.v_{Guid.Parse(imported.SnapshotId):N}")) == 2,
            "query reader receives only per-view SELECT and definition permissions");

        var importedDraft = await authoring.CreateDraftAsync(tenantA, new(new DatasetDraftWrite("excel.orders", imported.ApprovedView.Id,
            "Imported orders", "Reviewed XLSX snapshot.", "One row per imported order.",
        [
            new("c1", "product", "Product", "dimension", [], true, true),
            new("c2", "amount", "Amount", "measure", ["sum"], true, true),
            new("c3", "orderDate", "Order date", "dimension", [], true, true)
        ])), cancellationToken);
        Check((await authoring.ValidateDraftAsync(tenantA, importedDraft.Id, new(importedDraft.Revision), cancellationToken)).Status == "Validated",
            "imported snapshots flow through the existing dataset draft validation workflow");
        await ExpectSqlAsync(() => SqlAsync("UPDATE drp.ExcelImportSnapshots SET [RowCount]=0 WHERE SnapshotId=@id", ("@id", Guid.Parse(imported.SnapshotId))),
            51007, "Excel lineage records cannot be updated");
        await ExpectSqlAsync(() => SqlAsync("UPDATE drp.ApprovedViews SET ObjectName=N'OtherView' WHERE ApprovedViewId=@id", ("@id", Guid.Parse(imported.SnapshotId))),
            51008, "Excel snapshot view targets cannot be retargeted");

        var existingViews = await databases.ScalarAsync<int>(databases.TenantAName,
            "SELECT COUNT(*) FROM sys.views WHERE schema_id=SCHEMA_ID(N'reporting_import')", cancellationToken);
        await SqlAsync("CREATE TRIGGER drp.Test_FailExcelImport ON drp.ExcelImportSnapshots AFTER INSERT AS THROW 51998,'Synthetic lineage failure',1");
        try
        {
            await ExpectPlatformAsync(async () =>
            {
                await importer.ImportAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, "Orders", 1, preview.Sha256, selections, cancellationToken);
            }, 503, "failed metadata lineage registration aborts import");
        }
        finally { await SqlAsync("DROP TRIGGER drp.Test_FailExcelImport"); }
        Check(await databases.ScalarAsync<int>(databases.TenantAName,
            "SELECT COUNT(*) FROM sys.views WHERE schema_id=SCHEMA_ID(N'reporting_import')", cancellationToken) == existingViews
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ExcelImportSnapshots") == 1,
            "metadata failure compensates by removing the unregistered tenant table and view");

        var originalWriter = Environment.GetEnvironmentVariable(ImportAEnvironment);
        Environment.SetEnvironmentVariable(ImportAEnvironment, databases.ConnectionString(databases.TenantBName));
        try
        {
            await ExpectPlatformAsync(async () =>
            {
                await importer.ImportAsync(tenantA, ApprovedA.ToString("D"), workbookBytes, "Orders", 1, preview.Sha256, selections, cancellationToken);
            }, 503, "writer secret cannot route an import to another tenant database");
        }
        finally { Environment.SetEnvironmentVariable(ImportAEnvironment, originalWriter); }
    }

    private static byte[] Workbook()
    {
        using var buffer = new MemoryStream();
        using (var archive = new ZipArchive(buffer, ZipArchiveMode.Create, leaveOpen: true))
        {
            archive.CreateEntry("xl/");
            archive.CreateEntry("xl/_rels/");
            archive.CreateEntry("xl/worksheets/");
            Add("[Content_Types].xml", """
                <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
                  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
                  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
                </Types>
                """);
            Add("xl/workbook.xml", """
                <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
                  <sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets>
                </workbook>
                """);
            Add("xl/_rels/workbook.xml.rels", """
                <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                  <Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/>
                </Relationships>
                """);
            Add("xl/worksheets/sheet1.xml", """
                <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
                  <sheetData>
                    <row r="1"><c r="A1" t="inlineStr"><is><t>Product</t></is></c><c r="B1" t="inlineStr"><is><t>Amount</t></is></c><c r="C1" t="inlineStr"><is><t>Order date</t></is></c></row>
                    <row r="2"><c r="A2" t="inlineStr"><is><t>Widget</t></is></c><c r="B2"><v>12.5</v></c><c r="C2" t="d"><v>2026-01-02</v></c></row>
                    <row r="3"><c r="A3" t="inlineStr"><is><t>Gadget</t></is></c><c r="B3"><v>5.25</v></c><c r="C3" t="d"><v>2026-01-03</v></c></row>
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
