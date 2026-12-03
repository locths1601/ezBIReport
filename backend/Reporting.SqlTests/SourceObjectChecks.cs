using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

// ADR-023: tables and stored procedures as dataset sources against real metadata and tenant databases.
internal sealed partial class SqlSuite
{
    private DatasetDraftWrite SourceObjectDraft(string id, string approvedId) => new(id, approvedId, "Headcount", "Source object fixture.", "One row per department.",
    [
        new("c1", "department", "Department", "dimension", [], true, true),
        new("c2", "headcount", "Headcount", "measure", ["sum", "count"], true, true),
        new("c3", "hiredOn", "Hired on", "dimension", [], true, true)
    ]);

    private async Task CheckSourceObjectsAsync()
    {
        var previous = Environment.GetEnvironmentVariable(SourceAEnvironment);
        Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
        try
        {
            await databases.ExecuteAsync(databases.TenantAName, """
                CREATE TABLE dbo.SourceObjectEmployees(Department nvarchar(50) NOT NULL, Headcount int NOT NULL, HiredOn date NULL);
                INSERT dbo.SourceObjectEmployees VALUES(N'Kỹ thuật',15,'2024-01-02'),(N'Kinh doanh',15,'2023-05-01'),(N'Nhân sự',6,NULL);
                CREATE TABLE dbo.SourceObjectSideEffects(Note nvarchar(20) NOT NULL);
                """, cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, "CREATE SCHEMA rpt", cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, """
                CREATE PROCEDURE rpt.usp_Headcount @MinHeadcount int AS
                BEGIN
                  SET NOCOUNT ON;
                  INSERT dbo.SourceObjectSideEffects(Note) VALUES(N'ran');
                  SELECT Department,Headcount,HiredOn FROM dbo.SourceObjectEmployees WHERE Headcount>=@MinHeadcount;
                END
                """, cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, "CREATE PROCEDURE rpt.usp_WithOutput @Total int OUTPUT AS SET @Total=1", cancellationToken);
            await databases.ExecuteAsync(databases.TenantAName, "CREATE PROCEDURE rpt.usp_TempTable AS BEGIN CREATE TABLE #t(x int); SELECT x FROM #t; END", cancellationToken);
            await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET CanManageSources=1 WHERE MembershipId=@a", ("@a", MemberA));
            var admin = new SqlDataSourceAdminService(metadataFactory, secrets, new SourceSecretAssignments([("tenant-a", $"env:{SourceAEnvironment}")]), allowInsecureDevelopment: true);
            var authoring = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);
            var executor = new SqlQueryExecutor(repository, repository, tenantConnections, new SqlDatasetSchemaInspector(metadataFactory, secrets, allowInsecureDevelopment: true));

            var candidates = await admin.ListViewCandidatesAsync(tenantA, "source-a", null, cancellationToken);
            var procedure = candidates.SingleOrDefault(item => item.ObjectName == "usp_Headcount");
            Check(candidates.Any(item => item.ObjectName == "SourceObjectEmployees" && item.ObjectType == "table" && item.ColumnCount == 3)
                && procedure is { ObjectType: "procedure", ColumnCount: 3 } && procedure.Parameters!.Single() == new ProcedureParameterInfo("@MinHeadcount", "integer")
                && candidates.All(item => item.ObjectName != "usp_WithOutput"), "candidates list tables and procedures with parameter types, without OUTPUT procedures");

            await ExpectPlatformAsync(async () => { await admin.RegisterViewAsync(tenantA, "source-a", new("rpt", "usp_Headcount", "Missing value", "procedure"), cancellationToken); }, 400, "a procedure needs a value for every parameter");
            // ADR-023 (later revision): SQL Server cannot describe a procedure that reads a temporary table, so approval runs it
            // once inside a rolled-back transaction to capture its columns, instead of refusing it.
            var captured = await admin.RegisterViewAsync(tenantA, "source-a", new("rpt", "usp_TempTable", "Temp", "procedure"), cancellationToken);
            Check(!string.IsNullOrEmpty(captured.Id), "a procedure SQL Server cannot describe is approved by one rolled-back capture run");
            await ExpectPlatformAsync(async () => { await admin.RegisterViewAsync(tenantA, "source-a", new("rpt", "usp_Headcount", "As table", "table"), cancellationToken); }, 400, "the object type must match the database object");
            var tableApproval = await admin.RegisterViewAsync(tenantA, "source-a", new("dbo", "SourceObjectEmployees", "Employees table", "table"), cancellationToken);
            var procedureApproval = await admin.RegisterViewAsync(tenantA, "source-a", new("rpt", "usp_Headcount", "Headcount (min 10)", "procedure", [new("@MinHeadcount", "10")]), cancellationToken);
            Check(await databases.ScalarAsync<int>(databases.TenantAName, "SELECT COUNT(*) FROM dbo.SourceObjectSideEffects", cancellationToken) == 0, "approving a procedure does not execute it");
            var details = await admin.GetAsync(tenantA, "source-a", cancellationToken);
            Check(details.Views.Single(view => view.Id == tableApproval.Id).ObjectType == "table" && details.Views.Single(view => view.Id == procedureApproval.Id).ObjectType == "procedure",
                "source details report the object type");

            foreach (var (id, approval) in new[] { ("objects.table", tableApproval), ("objects.procedure", procedureApproval) })
            {
                var draft = await authoring.CreateDraftAsync(tenantA, new(SourceObjectDraft(id, approval.Id)), cancellationToken);
                draft = await authoring.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);
                draft = await authoring.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);
                Check(draft.PublishedVersion == 1, $"{id}: a dataset on the object validates and publishes");
                await SqlAsync("INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES(N'tenant-a',N'studio',@member,@id,1,1,1)", ("@member", MemberA), ("@id", id));
            }
            // Grants are read when the request context is resolved, so resolve it again after granting the new datasets.
            tenantA = await repository.ResolveAsync(Issuer, "user-a", "tenant-a", "studio", cancellationToken);
            var fromTable = await executor.ExecuteAsync(tenantA, new(1, "objects.table", [], [new("headcount", "sum", "total")], [], [], 10), cancellationToken);
            Check((decimal?)fromTable.Rows[0]["total"] == 36m || Convert.ToDecimal(fromTable.Rows[0]["total"]) == 36m, "a table dataset aggregates its rows");
            var fromProcedure = await executor.ExecuteAsync(tenantA, new(1, "objects.procedure", ["department"], [new("headcount", "sum", "total")], [], [new("department", "asc")], 10), cancellationToken);
            Check(fromProcedure.Rows.Count == 2 && fromProcedure.Rows.All(row => Convert.ToDecimal(row["total"]) == 15m), "a procedure dataset runs with its fixed parameter value and groups the result");
            Check(await databases.ScalarAsync<int>(databases.TenantAName, "SELECT COUNT(*) FROM dbo.SourceObjectSideEffects", cancellationToken) == 0, "data changes made by the procedure are rolled back");
            // ADR-023 amendment 2: queries arriving together share one run and still get their own results.
            var together = await Task.WhenAll(
                executor.ExecuteAsync(tenantA, new(1, "objects.procedure", [], [new("headcount", "sum", "total")], [], [], 10), cancellationToken),
                executor.ExecuteAsync(tenantA, new(1, "objects.procedure", ["department"], [new("headcount", "sum", "total")], [], [new("department", "asc")], 10), cancellationToken));
            Check(Convert.ToDecimal(together[0].Rows[0]["total"]) == 30m && together[1].Rows.Count == 2
                && await databases.ScalarAsync<int>(databases.TenantAName, "SELECT COUNT(*) FROM dbo.SourceObjectSideEffects", cancellationToken) == 0,
                "procedure queries sent together get their own results from one rolled-back run");
            await CheckProcedureCacheAsync();

            await databases.ExecuteAsync(databases.TenantAName, """
                ALTER PROCEDURE rpt.usp_Headcount @MinHeadcount int AS
                BEGIN SET NOCOUNT ON; SELECT Department,Headcount,HiredOn FROM dbo.SourceObjectEmployees WHERE Headcount>@MinHeadcount; END
                """, cancellationToken);
            await ExpectPlatformAsync(async () => { await executor.ExecuteAsync(tenantA, new(1, "objects.procedure", [], [new("headcount", "sum", "total")], [], [], 10), cancellationToken); }, 409,
                "a changed procedure stops its published datasets until re-validation");
            await ExpectSqlAsync(() => SqlAsync("UPDATE drp.ApprovedViews SET ProcedureParametersJson=N'[{\"name\":\"@MinHeadcount\",\"value\":\"0\"}]' WHERE ApprovedViewId=@id", ("@id", Guid.Parse(procedureApproval.Id))), 51006,
                "fixed parameter values of a published procedure source are immutable");
        }
        finally
        {
            await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET CanManageSources=0");
            Environment.SetEnvironmentVariable(SourceAEnvironment, previous);
        }
    }
}
