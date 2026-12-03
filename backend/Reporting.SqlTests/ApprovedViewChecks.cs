using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

/// <summary>
/// ADR-035 / TASK-035 AC-01..AC-06 against real SQL and the real triggers: an unused approved object can be removed, a used
/// one is refused and names what uses it, a rename always works, a procedure's defaults change (and are captured again) only
/// while unused, only the people who may approve on the source can do any of it, and only successes are audited.
/// </summary>
internal sealed partial class SqlSuite
{
    private async Task CheckApprovedViewsAsync()
    {
        var names = new[] { SourceAEnvironment, SourceBEnvironment };
        var previous = names.ToDictionary(name => name, Environment.GetEnvironmentVariable);
        Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
        Environment.SetEnvironmentVariable(SourceBEnvironment, databases.ConnectionString(databases.TenantBName));
        try
        {
            // Migration 018 (ADR-035 D5): the dataset author may now delete approved objects; the runtime still may not.
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=18") == 1, "migration 018 is recorded in the ledger");
            Check(await ScalarAsync<int>("""
                EXECUTE AS USER=N'drp_test_author';
                DECLARE @author int=HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'DELETE');
                REVERT;
                EXECUTE AS USER=N'drp_test_runtime';
                DECLARE @runtime int=HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'DELETE');
                REVERT;
                SELECT CASE WHEN @author=1 AND @runtime=0 THEN 1 ELSE 0 END;
                """) == 1, "migration 018: the dataset author may delete approved objects, the runtime may not");
            // Least privilege, checked as the role itself (the suite's own login is sysadmin and would hide a missing
            // grant): the author may update exactly the three columns ADR-035 D1 edits, and never the approval's target.
            Check(await ScalarAsync<int>("""
                EXECUTE AS USER=N'drp_test_author';
                DECLARE @editable int=
                    HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'Name',N'COLUMN')
                  + HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'ProcedureParametersJson',N'COLUMN')
                  + HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'ProcedureResultJson',N'COLUMN');
                DECLARE @target int=
                    HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'SourceAlias',N'COLUMN')
                  + HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'SchemaName',N'COLUMN')
                  + HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'ObjectName',N'COLUMN')
                  + HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'ObjectKind',N'COLUMN')
                  + HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE',N'IsEnabled',N'COLUMN');
                REVERT;
                SELECT CASE WHEN @editable=3 AND @target=0 THEN 1 ELSE 0 END;
                """) == 1, "migration 018: the dataset author may update the name and a procedure's defaults, never the approval's target");

            foreach (var view in new[] { "ManagedFree", "ManagedDraft", "ManagedPublished", "ManagedExcel" })
                await databases.ExecuteAsync(databases.TenantAName, $"CREATE VIEW reporting.{view} WITH SCHEMABINDING AS SELECT Region,Revenue,OrderedDate,OrderId FROM dbo.AuthoringOrders", cancellationToken);
            // SQL Server cannot describe a procedure that reads a temporary table, so approval captures its result by one
            // rolled-back run with the fixed values; here the shape depends on @Wide, so a re-capture is visible.
            await databases.ExecuteAsync(databases.TenantAName, """
                CREATE PROCEDURE rpt.usp_ManagedShape @Wide int AS
                BEGIN
                  SET NOCOUNT ON;
                  CREATE TABLE #t(Department nvarchar(50) NOT NULL, Headcount int NOT NULL);
                  INSERT #t SELECT Department,Headcount FROM dbo.SourceObjectEmployees;
                  IF @Wide=1 SELECT Department,Headcount FROM #t ELSE SELECT Department FROM #t;
                END
                """, cancellationToken);

            var assignments = new SourceSecretAssignments([("tenant-a", $"env:{SourceAEnvironment}"), ("tenant-b", $"env:{SourceBEnvironment}")]);
            var admin = new SqlDataSourceAdminService(metadataFactory, secrets, assignments, allowInsecureDevelopment: true);
            var authoring = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);
            // ADR-031: Manage on the one source (not CanManageSources) is what approving needs, so it is what this needs.
            await SqlAsync("UPDATE drp.DataSourceGrants SET CanManage=1 WHERE (TenantId=N'tenant-a' AND MembershipId=@a) OR (TenantId=N'tenant-b' AND MembershipId=@b)", ("@a", MemberA), ("@b", MemberB));

            var free = Guid.Parse((await admin.RegisterViewAsync(tenantA, "source-a", new("reporting", "ManagedFree", "Managed free"), cancellationToken)).Id);
            var drafted = Guid.Parse((await admin.RegisterViewAsync(tenantA, "source-a", new("reporting", "ManagedDraft", "Managed draft"), cancellationToken)).Id);
            var published = Guid.Parse((await admin.RegisterViewAsync(tenantA, "source-a", new("reporting", "ManagedPublished", "Managed published"), cancellationToken)).Id);
            var excel = Guid.Parse((await admin.RegisterViewAsync(tenantA, "source-a", new("reporting", "ManagedExcel", "Managed excel"), cancellationToken)).Id);
            var procedure = Guid.Parse((await admin.RegisterViewAsync(tenantA, "source-a", new("rpt", "usp_ManagedShape", "Managed shape", "procedure", [new("@Wide", "1")]), cancellationToken)).Id);
            Task<int> AuditCount(string action, Guid? view = null) => ScalarAsync<int>("""
                SELECT COUNT(*) FROM drp.DataSourceAdminAudit
                WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND Alias=N'source-a' AND Subject=N'user-a' AND Action=@action
                  AND (@detail IS NULL OR Detail=@detail)
                """, ("@action", action), ("@detail", view is null ? null : view == free ? "view:reporting.ManagedFree" : view == published ? "view:reporting.ManagedPublished"
                    : view == excel ? "view:reporting.ManagedExcel" : view == drafted ? "view:reporting.ManagedDraft" : "procedure:rpt.usp_ManagedShape"));
            Task<int> AllAudit() => ScalarAsync<int>("SELECT COUNT(*) FROM drp.DataSourceAdminAudit");
            Task<string> Row(Guid id) => ScalarAsync<string>("""
                SELECT CONCAT(Name COLLATE Latin1_General_100_BIN2,N'|',SourceAlias,N'|',SchemaName,N'|',ObjectName,N'|',ObjectKind,N'|',IsEnabled,N'|',ProcedureParametersJson,N'|',ProcedureResultJson)
                FROM drp.ApprovedViews WHERE ApprovedViewId=@id
                """, ("@id", id));

            // ---- AC-05: only the people who may approve on this source, only in this workspace; nothing changes otherwise.
            var freeBefore = await Row(free);
            var auditBefore = await AllAudit();
            var customer = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
            await SqlAsync("UPDATE drp.DataSourceGrants SET CanManage=0 WHERE TenantId=N'tenant-a' AND MembershipId=@a", ("@a", MemberA));
            var outsiders = new (RequestContext Context, string Alias, Guid Id, string Name)[] {
                (tenantA, "source-a", free, "a Use grant on the source"),
                (customer, "source-a", free, "a workspace member without Data Engineer rights"),
                (tenantA with { AppId = "foreign-app" }, "source-a", free, "a forged app"),
                (tenantB, "source-a", free, "another workspace naming this source"),
                (tenantB, "source-b", free, "another workspace naming its own source") };
            foreach (var (context, alias, id, name) in outsiders)
            {
                await ExpectPlatformAsync(async () => { await admin.UpdateViewAsync(context, alias, id.ToString("D"), new("Hijacked"), cancellationToken); }, 404, $"AC-05: rename refused for {name}");
                await ExpectPlatformAsync(async () => { await admin.DeleteViewAsync(context, alias, id.ToString("D"), cancellationToken); }, 404, $"AC-05: remove refused for {name}");
                await ExpectPlatformAsync(async () => { await admin.GetViewDependantsAsync(context, alias, id.ToString("D"), cancellationToken); }, 404, $"AC-05: dependants hidden from {name}");
            }
            await SqlAsync("UPDATE drp.DataSourceGrants SET CanManage=1 WHERE TenantId=N'tenant-a' AND MembershipId=@a", ("@a", MemberA));
            foreach (var (id, name) in new[] { (ApprovedB.ToString("D"), "another workspace's object"), (Guid.NewGuid().ToString("D"), "an unknown id"), ("not-a-guid", "a malformed id") })
            {
                await ExpectPlatformAsync(async () => { await admin.UpdateViewAsync(tenantA, "source-a", id, new("Hijacked"), cancellationToken); }, 404, $"AC-05: rename of {name} looks unknown");
                await ExpectPlatformAsync(async () => { await admin.DeleteViewAsync(tenantA, "source-a", id, cancellationToken); }, 404, $"AC-05: remove of {name} looks unknown");
            }
            Check(await Row(free) == freeBefore && await ScalarAsync<string>("SELECT Name FROM drp.ApprovedViews WHERE ApprovedViewId=@id", ("@id", ApprovedB)) == "Approved orders B"
                && await AllAudit() == auditBefore, "AC-05: refused calls change no approved object and write no audit row");

            // ---- AC-01: an unused object is removed, disappears from the source and the dataset picker, and is audited once.
            var none = await admin.GetViewDependantsAsync(tenantA, "source-a", free.ToString("D"), cancellationToken);
            Check(none.Datasets.Count == 0 && none.ExcelSnapshotCount == 0, "AC-01: an unused object has no dependants");
            await admin.DeleteViewAsync(tenantA, "source-a", free.ToString("D"), cancellationToken);
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ApprovedViews WHERE ApprovedViewId=@id", ("@id", free)) == 0
                && (await admin.GetAsync(tenantA, "source-a", cancellationToken)).Views.All(view => view.Id != free.ToString("D"))
                && (await authoring.ListViewsAsync(tenantA, cancellationToken)).All(view => view.Id != free.ToString("D")),
                "AC-01: a removed object is gone from the source and from the dataset picker");
            await ExpectPlatformAsync(async () => { await admin.DeleteViewAsync(tenantA, "source-a", free.ToString("D"), cancellationToken); }, 404, "AC-01: a second remove returns 404");
            await ExpectPlatformAsync(async () => { await admin.GetViewDependantsAsync(tenantA, "source-a", free.ToString("D"), cancellationToken); }, 404, "AC-01: a removed object has no dependants route");
            Check(await AuditCount("view.remove", free) == 1, "AC-06: a removal writes one audit row naming the object");

            // ---- AC-02: a draft, a published dataset or an Excel snapshot blocks removal, and the dependants name them.
            await authoring.CreateDraftAsync(tenantA, new(AuthorDraft("managed.draft", drafted) with { Name = "Managed draft dataset" }), cancellationToken);
            var publishing = await authoring.CreateDraftAsync(tenantA, new(AuthorDraft("managed.published", published) with { Name = "Managed published dataset" }), cancellationToken);
            publishing = await authoring.ValidateDraftAsync(tenantA, publishing.Id, new(publishing.Revision), cancellationToken);
            publishing = await authoring.PublishDraftAsync(tenantA, publishing.Id, new(publishing.Revision), cancellationToken);
            Check(publishing.PublishedVersion == 1, "AC-02 setup: a dataset on the object publishes");
            await SqlAsync("""
                INSERT drp.ExcelImportSnapshots(TenantId,AppId,SnapshotId,ApprovedViewId,SourceAlias,SnapshotVersion,SheetName,HeaderRow,[RowCount],FileSha256,SchemaHash,FieldsJson,ImportedBy)
                VALUES(N'tenant-a',N'studio',NEWID(),@id,N'source-a',1,N'Orders',1,0,HASHBYTES('SHA2_256',N'file'),HASHBYTES('SHA2_256',N'schema'),N'[]',N'user-a')
                """, ("@id", excel));
            var blockedRows = new Dictionary<Guid, string>();
            foreach (var id in new[] { drafted, published, excel }) blockedRows[id] = await Row(id);
            var removalsBefore = await AuditCount("view.remove");
            foreach (var (id, name) in new[] { (drafted, "a dataset draft"), (published, "a published dataset"), (excel, "an Excel snapshot") })
            {
                try { await admin.DeleteViewAsync(tenantA, "source-a", id.ToString("D"), cancellationToken); throw new TestFailure($"FAIL: AC-02: an object used by {name} was removed"); }
                catch (PlatformException error) when (error.Status == 409 && error.Code == "approved_view_in_use") { Check(true, $"AC-02: removing an object used by {name} is refused with 409 approved_view_in_use"); }
            }
            var draftDependants = await admin.GetViewDependantsAsync(tenantA, "source-a", drafted.ToString("D"), cancellationToken);
            var publishedDependants = await admin.GetViewDependantsAsync(tenantA, "source-a", published.ToString("D"), cancellationToken);
            var excelDependants = await admin.GetViewDependantsAsync(tenantA, "source-a", excel.ToString("D"), cancellationToken);
            Check(draftDependants is { ExcelSnapshotCount: 0, Datasets: [{ DatasetId: "managed.draft", Name: "Managed draft dataset", Published: false }] }
                && publishedDependants is { ExcelSnapshotCount: 0, Datasets: [{ DatasetId: "managed.published", Name: "Managed published dataset", Published: true }] }
                && excelDependants is { ExcelSnapshotCount: 1, Datasets: [] }, "AC-02: the dependants name the draft and the published dataset and count the snapshot");
            var unchanged = true;
            foreach (var (id, row) in blockedRows) unchanged &= await Row(id) == row;
            Check(unchanged && await AuditCount("view.remove") == removalsBefore, "AC-02/AC-06: a refused removal changes nothing and writes no audit row");
            // The database still refuses on its own (the server maps 547/51006/51008 to the same 409), so a dependant
            // created after the server's check cannot slip through.
            foreach (var id in new[] { drafted, published, excel })
                await ExpectSqlAsync(() => SqlAsync("DELETE drp.ApprovedViews WHERE ApprovedViewId=@id", ("@id", id)), 547, "AC-02: the database still refuses deleting a used object");

            // ---- AC-03: a rename works on any object, including one behind a published dataset, and changes nothing else.
            var renamed = await admin.UpdateViewAsync(tenantA, "source-a", published.ToString("D"), new("Managed published (renamed)"), cancellationToken);
            Check(renamed == new ApprovedViewSummary(published.ToString("D"), "Managed published (renamed)")
                && await Row(published) == blockedRows[published].Replace("Managed published|", "Managed published (renamed)|", StringComparison.Ordinal)
                && (await admin.GetAsync(tenantA, "source-a", cancellationToken)).Views.Single(view => view.Id == published.ToString("D")).Name == "Managed published (renamed)"
                && (await authoring.ListViewsAsync(tenantA, cancellationToken)).Single(view => view.Id == published.ToString("D")).Name == "Managed published (renamed)",
                "AC-03: renaming an object behind a published dataset changes only its name, shown everywhere");
            await admin.UpdateViewAsync(tenantA, "source-a", excel.ToString("D"), new("Managed excel (renamed)"), cancellationToken);
            Check(await AuditCount("view.rename", published) == 1 && await AuditCount("view.rename", excel) == 1, "AC-06: each rename writes one audit row");
            await admin.UpdateViewAsync(tenantA, "source-a", published.ToString("D"), new("Managed published (renamed)"), cancellationToken);
            Check(await AuditCount("view.rename", published) == 1, "AC-06: saving the same name is not a change and is not audited");
            foreach (var request in new UpdateApprovedViewRequest[] { new(""), new(" padded"), new(new string('x', 201)) })
                await ExpectPlatformAsync(async () => { await admin.UpdateViewAsync(tenantA, "source-a", published.ToString("D"), request, cancellationToken); }, 400, "AC-03: an invalid name is refused");
            await ExpectPlatformAsync(async () => { await admin.UpdateViewAsync(tenantA, "source-a", excel.ToString("D"), new("Managed excel", [new("@Wide", "1")]), cancellationToken); }, 400,
                "AC-04: a view or table takes no parameters");
            Check(await ScalarAsync<string>("SELECT Name FROM drp.ApprovedViews WHERE ApprovedViewId=@id", ("@id", excel)) == "Managed excel (renamed)", "AC-04: a refused edit keeps the old name");

            // ---- AC-04: an unused procedure's defaults change and its result shape is captured again; a used one is locked.
            var original = await Row(procedure);
            Check(original.Contains("\"@Wide\"", StringComparison.Ordinal) && original.Contains("Headcount", StringComparison.Ordinal), "AC-04 setup: approval captured the wide result shape");
            foreach (var (parameters, name) in new (IReadOnlyList<ProcedureArgument>, string)[] {
                ([new("@Other", "1")], "a parameter the procedure does not have"), ([], "a missing value"), ([new("@Wide", "abc")], "a value of the wrong type") })
                await ExpectPlatformAsync(async () => { await admin.UpdateViewAsync(tenantA, "source-a", procedure.ToString("D"), new("Managed shape", parameters), cancellationToken); }, 400,
                    $"AC-04: {name} is refused like at approval");
            Check(await Row(procedure) == original && await AuditCount("view.parameters") == 0, "AC-04/AC-06: refused parameter edits change nothing and are not audited");
            var narrowed = await admin.UpdateViewAsync(tenantA, "source-a", procedure.ToString("D"), new("Managed shape", [new("@Wide", "0")]), cancellationToken);
            var recaptured = await Row(procedure);
            Check(narrowed.Name == "Managed shape" && recaptured.Contains("\"value\":\"0\"", StringComparison.Ordinal) && recaptured.Contains("Department", StringComparison.Ordinal)
                && !recaptured.Contains("Headcount", StringComparison.Ordinal), "AC-04: a parameter change on an unused procedure stores the values and captures the result again");
            Check(await AuditCount("view.parameters", procedure) == 1 && await AuditCount("view.rename", procedure) == 0, "AC-06: a parameter change writes one audit row");

            await authoring.CreateDraftAsync(tenantA, new(new DatasetDraftWrite("managed.procedure", procedure.ToString("D"), "Managed shape dataset", "Procedure fixture.", "One row per department.",
                [new("c1", "department", "Department", "dimension", [], true, true)])), cancellationToken);
            var lockedRow = await Row(procedure);
            try { await admin.UpdateViewAsync(tenantA, "source-a", procedure.ToString("D"), new("Managed shape", [new("@Wide", "1")]), cancellationToken); throw new TestFailure("FAIL: AC-04: a used procedure's parameters changed"); }
            catch (PlatformException error) when (error.Status == 409 && error.Code == "approved_view_in_use") { Check(true, "AC-04: changing a used procedure's parameters is refused with 409 approved_view_in_use"); }
            Check(await Row(procedure) == lockedRow && await AuditCount("view.parameters", procedure) == 1, "AC-04/AC-06: the refused change kept the values and wrote no audit row");
            await admin.UpdateViewAsync(tenantA, "source-a", procedure.ToString("D"), new("Managed shape (renamed)", [new("@wide", "0")]), cancellationToken);
            Check(await Row(procedure) == lockedRow.Replace("Managed shape|", "Managed shape (renamed)|", StringComparison.Ordinal)
                && await AuditCount("view.rename", procedure) == 1 && await AuditCount("view.parameters", procedure) == 1,
                "AC-03/AC-04: a used procedure can still be renamed when its stored values are resent unchanged");

            // ---- AC-06: since the refusals above, exactly one audit row per success (1 removal, 3 renames, 1 parameter change).
            Check(await AllAudit() == auditBefore + 1 + 3 + 1, "AC-06: only successful renames, parameter changes and removals were audited");
        }
        finally
        {
            await SqlAsync("UPDATE drp.DataSourceGrants SET CanManage=0 WHERE TenantId IN(N'tenant-a',N'tenant-b')");
            foreach (var (name, value) in previous) Environment.SetEnvironmentVariable(name, value);
        }
    }
}
