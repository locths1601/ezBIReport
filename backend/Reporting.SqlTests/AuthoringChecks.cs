using System.Text.Json;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;
using Reporting.Migrations;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private static readonly Guid ApprovedA = Guid.Parse("330e08ce-f786-4054-8b45-2267967ea101");
    private static readonly Guid ApprovedB = Guid.Parse("330e08ce-f786-4054-8b45-2267967ea102");

    private DatasetDraftWrite AuthorDraft(string id = "author.orders", Guid? approvedViewId = null) => new(id, (approvedViewId ?? ApprovedA).ToString("D"), "Curated orders", "Synthetic authoring fixture.", "One row per order.",
    [
        new("c1", "region", "Region", "dimension", [], true, true),
        new("c2", "revenue", "Revenue", "measure", ["sum", "avg", "min", "max", "count"], true, true),
        new("c3", "orderDate", "Order date", "dimension", [], true, true),
        new("c4", "orderId", "Order ID", "measure", ["sum", "avg", "min", "max", "count"], true, true)
    ]);

    private async Task CheckAuthoringAsync()
    {
        var previousA = Environment.GetEnvironmentVariable(SourceAEnvironment);
        var previousB = Environment.GetEnvironmentVariable(SourceBEnvironment);
        var previousImportA = Environment.GetEnvironmentVariable(ImportAEnvironment);
        Environment.SetEnvironmentVariable(SourceAEnvironment, databases.ConnectionString(databases.TenantAName));
        Environment.SetEnvironmentVariable(SourceBEnvironment, databases.ConnectionString(databases.TenantBName));
        Environment.SetEnvironmentVariable(ImportAEnvironment, databases.ConnectionString(databases.TenantAName));
        try
        {
            await SeedAuthoringAsync();
            var service = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);
            var customer = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
            foreach (var context in new[] { customer, tenantA with { TenantId = "tenant-b" }, tenantA with { AppId = "foreign-app" }, tenantA with { UserId = "USER-A" }, tenantA with { Issuer = "https://foreign.test" } })
                await ExpectPlatformAsync(async () => { await service.ListViewsAsync(context, cancellationToken); }, 404, "authoring rejects customer or forged tenant/app/identity context");
            var viewsA = await service.ListViewsAsync(tenantA, cancellationToken);
            var viewsB = await service.ListViewsAsync(tenantB, cancellationToken);
            Check(viewsA.Count == 1 && viewsA[0].Id == ApprovedA.ToString("D") && viewsB.Count == 1 && viewsB[0].Id == ApprovedB.ToString("D"), "discovery list is scoped to current tenant/app and enabled registry");
            await ExpectPlatformAsync(async () => { await service.GetViewAsync(tenantA, ApprovedB.ToString("D"), cancellationToken); }, 404, "foreign approved view ID does not disclose schema");
            foreach (var id in new[] { "reporting.ApprovedOrders", "x' OR 1=1--", Guid.NewGuid().ToString("D") })
                await ExpectPlatformAsync(async () => { await service.GetViewAsync(tenantA, id, cancellationToken); }, 404, "discovery accepts registered opaque IDs only");
            var view = await service.GetViewAsync(tenantA, ApprovedA.ToString("D"), cancellationToken);
            Check(view.Fields.Count == 4 && view.Fields.Select(f => f.Id).SequenceEqual(new[] { "c1", "c2", "c3", "c4" }) && view.Fields.Select(f => f.DataType).SequenceEqual(new[] { "string", "decimal", "date", "integer" }), "live discovery infers supported source types and opaque column tokens");
            var discoveryJson = JsonSerializer.Serialize(view, ContractJson.CreateOptions());
            Check(!discoveryJson.Contains(databases.TenantAName, StringComparison.Ordinal) && !discoveryJson.Contains(SourceAEnvironment, StringComparison.Ordinal) && !discoveryJson.Contains("source-a", StringComparison.Ordinal) && !discoveryJson.Contains("SchemaName", StringComparison.Ordinal), "discovery response excludes server routing and credentials");
            await CheckRejectedViewKindsAsync(service);
            await CheckExcelImportAsync(service);

            var draft = await service.CreateDraftAsync(tenantA, new(AuthorDraft() with { Name = "", Grain = "", Fields = [] }), cancellationToken);
            Check(draft.Revision == 1 && draft.Status == "Draft" && draft.PublishedVersion is null, "incomplete business metadata can be saved as a draft");
            Check((await service.ListDraftsAsync(tenantA, cancellationToken)).Any(d => d.Id == draft.Id) && (await service.GetDraftAsync(tenantA, draft.Id, cancellationToken)).Id == draft.Id, "draft list and reload return persisted author state");
            await ExpectPlatformAsync(async () => { await service.GetDraftAsync(tenantB, draft.Id, cancellationToken); }, 404, "tenant B cannot load tenant A draft");
            await ExpectPlatformAsync(async () => { await service.SaveDraftAsync(tenantB, draft.Id, new(1, AuthorDraft()), cancellationToken); }, 404, "tenant B cannot mutate tenant A draft");
            await ExpectPlatformAsync(async () => { await service.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 400, "validation requires complete name grain and fields");
            await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 409, "unvalidated draft cannot publish");
            await GrantAuthorDatasetAsync("author.orders");
            Check(!(await repository.ListDatasetsAsync(tenantA, cancellationToken)).Any(d => d.Id == "author.orders"), "granted but unpublished dataset stays absent from customer catalog");
            draft = await service.SaveDraftAsync(tenantA, draft.Id, new(draft.Revision, AuthorDraft()), cancellationToken);
            Check(draft.Revision == 2 && draft.Status == "Draft", "saving complete draft increments optimistic revision");
            await ExpectPlatformAsync(async () => { await service.SaveDraftAsync(tenantA, draft.Id, new(1, AuthorDraft()), cancellationToken); }, 409, "stale draft save fails with revision conflict");
            draft = await service.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);
            Check(draft.Status == "Validated" && draft.Revision == 3, "live validation produces a revision-bound readiness state");
            draft = await service.SaveDraftAsync(tenantA, draft.Id, new(draft.Revision, AuthorDraft() with { Description = "Updated draft description." }), cancellationToken);
            Check(draft.Status == "Draft" && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetDrafts WHERE DraftId=@id AND ValidationHash IS NULL", ("@id", Guid.Parse(draft.Id))) == 1, "editing a validated draft clears its readiness and schema hash");
            await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 409, "edited draft requires revalidation before publish");
            draft = await service.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);

            await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET CanPublish=0 WHERE MembershipId=@member", ("@member", MemberA));
            await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 404, "publish rechecks current SQL permission after validation");
            await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET CanPublish=1 WHERE MembershipId=@member", ("@member", MemberA));
            await SqlAsync("UPDATE drp.ApprovedViews SET IsEnabled=0 WHERE ApprovedViewId=@id", ("@id", ApprovedA));
            await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 404, "publish rejects approval revoked after validation");
            await SqlAsync("UPDATE drp.ApprovedViews SET IsEnabled=1 WHERE ApprovedViewId=@id", ("@id", ApprovedA));
            await SqlAsync("UPDATE drp.TenantDataSources SET IsEnabled=0 WHERE TenantId=N'tenant-a'");
            await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 404, "publish rejects disabled source after validation");
            await SqlAsync("UPDATE drp.TenantDataSources SET IsEnabled=1 WHERE TenantId=N'tenant-a'");
            await AlterAuthorViewAsync(" WHERE OrderId > 0");
            try
            {
                await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 409, "view definition drift with identical columns prevents stale publication");
                Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE DatasetId=N'author.orders'") == 0, "rejected publication inserts no partial version");
            }
            finally { await AlterAuthorViewAsync(string.Empty); }
            draft = await service.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);
            draft = await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);
            Check(draft.Status == "Published" && draft.PublishedVersion == 1, "validated approved dataset publishes immutable version one");
            var published = await repository.GetDatasetAsync(tenantA, "author.orders", 1, cancellationToken);
            Check(published.Fields.Count == 4 && published.Fields[1].DataType == "decimal" && published.Fields[2].DataType == "date" && published.Fields[3].DataType == "integer" && published.Grain == "One row per order.", "customer reads the published logical metadata and inferred types");
            var publicJson = JsonSerializer.Serialize(published, ContractJson.CreateOptions());
            Check(!publicJson.Contains("c1", StringComparison.Ordinal) && !publicJson.Contains("SourceAlias", StringComparison.Ordinal) && !publicJson.Contains("ApprovedOrders", StringComparison.Ordinal) && !publicJson.Contains(databases.TenantAName, StringComparison.Ordinal), "customer metadata excludes physical source bindings");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.PublishedDatasetValidations WHERE DatasetId=N'author.orders' AND DATALENGTH(SchemaHash)=32") == 1, "publish atomically persists immutable schema evidence");
            await ExpectSqlAsync(() => SqlAsync("UPDATE drp.PublishedDatasetValidations SET SchemaHash=HASHBYTES('SHA2_256',N'changed') WHERE DatasetId=N'author.orders'"), 51005, "published validation evidence cannot be rewritten");
            await ExpectSqlAsync(() => SqlAsync("UPDATE drp.ApprovedViews SET ObjectName=N'OtherView' WHERE ApprovedViewId=@id", ("@id", ApprovedA)), 51006, "published approval cannot be retargeted");
            await ExpectPlatformAsync(async () => { await service.SaveDraftAsync(tenantA, draft.Id, new(draft.Revision, AuthorDraft()), cancellationToken); }, 409, "published draft cannot be edited");
            await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 409, "same draft cannot publish twice");
            var second = await CreateValidatedAsync(service, "author.orders", "Curated orders v2");
            second = await service.PublishDraftAsync(tenantA, second.Id, new(second.Revision), cancellationToken);
            Check(second.PublishedVersion == 2 && (await repository.GetDatasetAsync(tenantA, "author.orders", 1, cancellationToken)).Name == "Curated orders" && (await repository.GetDatasetAsync(tenantA, "author.orders", null, cancellationToken)).Name == "Curated orders v2", "new publication allocates v2 while preserving v1 for pinned consumers");
            await CheckDraftValidationBoundariesAsync(service);
            await CheckAuthoringConcurrencyAndRollbackAsync(service);
            var serviceB = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);
            var draftB = await serviceB.CreateDraftAsync(tenantB, new(AuthorDraft("author.orders", ApprovedB)), cancellationToken);
            await GrantAuthorDatasetAsync("author.orders", "tenant-b", MemberB);
            draftB = await serviceB.ValidateDraftAsync(tenantB, draftB.Id, new(draftB.Revision), cancellationToken);
            await serviceB.PublishDraftAsync(tenantB, draftB.Id, new(draftB.Revision), cancellationToken);
            await CheckSqlQueryExecutionAsync();
            await CheckHttpAsync();
            await CheckEmbedHttpAsync();
            await CheckPublicLinksHttpAsync();
            await CheckPlatformHttpAsync();
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetAdminAudit WHERE (TenantId=N'tenant-a' AND Subject<>N'user-a') OR (TenantId=N'tenant-b' AND Subject<>N'user-b') OR TenantId NOT IN(N'tenant-a',N'tenant-b') OR Action NOT IN(N'draft.create',N'draft.save',N'draft.validate',N'dataset.publish') OR Revision<1") == 0, "authoring audit records only authenticated tenant mutation subjects and known actions");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID(N'drp.DatasetAdminAudit') AND name IN(N'DraftJson',N'Sql',N'Token',N'ConnectionString',N'Rows')") == 0, "audit schema contains no business rows SQL credentials or token payloads");
            await ExpectMigrationRejectedAsync(() => MetadataMigrator.RollbackEmptyAsync(databases.ConnectionString(databases.MetadataName), cancellationToken), "rollback refuses populated authoring state");
            await repository.ValidateSchemaAsync(cancellationToken);
            Check(true, "authoring operations leave migration schema integrity unchanged");
        }
        finally
        {
            Environment.SetEnvironmentVariable(SourceAEnvironment, previousA);
            Environment.SetEnvironmentVariable(SourceBEnvironment, previousB);
            Environment.SetEnvironmentVariable(ImportAEnvironment, previousImportA);
        }
    }

    private async Task SeedAuthoringAsync()
    {
        foreach (var database in new[] { databases.TenantAName, databases.TenantBName })
        {
            await databases.ExecuteAsync(database, "CREATE SCHEMA reporting AUTHORIZATION dbo;", cancellationToken);
            await databases.ExecuteAsync(database, "CREATE SCHEMA reporting_import AUTHORIZATION dbo;", cancellationToken);
            await databases.ExecuteAsync(database, "CREATE ROLE drp_query_reader AUTHORIZATION dbo;", cancellationToken);
            await databases.ExecuteAsync(database, "CREATE TABLE dbo.AuthoringOrders(Region nvarchar(100) NOT NULL,Revenue decimal(18,2) NOT NULL,OrderedDate date NULL,OrderId int NOT NULL)", cancellationToken);
            await databases.ExecuteAsync(database, "CREATE VIEW reporting.ApprovedOrders WITH SCHEMABINDING AS SELECT Region,Revenue,OrderedDate,OrderId FROM dbo.AuthoringOrders", cancellationToken);
        }
        await databases.ExecuteAsync(databases.TenantAName, """
            INSERT dbo.AuthoringOrders(Region,Revenue,OrderedDate,OrderId) VALUES
              (N'North',100.00,'2026-01-01',1),(N'North',200.00,'2026-01-02',2),
              (N'South',150.00,'2026-01-03',3),(N'South',50.00,'2026-01-04',4);
            """, cancellationToken);
        await databases.ExecuteAsync(databases.TenantBName, """
            INSERT dbo.AuthoringOrders(Region,Revenue,OrderedDate,OrderId) VALUES
              (N'Private',2000.00,'2026-01-04',9);
            """, cancellationToken);
        await SqlAsync("""
            UPDATE drp.TenantDataSources SET ImportSecretReference=@importSecret WHERE TenantId=N'tenant-a' AND Alias=N'source-a';
            INSERT drp.DatasetAuthorPermissions(TenantId,AppId,MembershipId,CanDiscover,CanManage,CanPublish,IsEnabled)
            VALUES(N'tenant-a',N'studio',@a,1,1,1,1),(N'tenant-b',N'studio',@b,1,1,1,1);
            -- ADR-031: Data Engineers use a source through a grant (migration 014 seeds these for existing engineers).
            INSERT drp.DataSourceGrants(TenantId,AppId,Alias,MembershipId,CanManage,GrantedBy)
            VALUES(N'tenant-a',N'studio',N'source-a',@a,0,N'sql-suite'),(N'tenant-b',N'studio',N'source-b',@b,0,N'sql-suite');
            INSERT drp.ApprovedViews(TenantId,AppId,ApprovedViewId,SourceAlias,Name,SchemaName,ObjectName,IsEnabled)
            VALUES(N'tenant-a',N'studio',@va,N'source-a',N'Approved orders A',N'reporting',N'ApprovedOrders',1),
                  (N'tenant-b',N'studio',@vb,N'source-b',N'Approved orders B',N'reporting',N'ApprovedOrders',1);
            """, ("@importSecret", "env:" + ImportAEnvironment), ("@a", MemberA), ("@b", MemberB), ("@va", ApprovedA), ("@vb", ApprovedB));
        await SqlAsync("CREATE USER drp_test_author WITHOUT LOGIN; ALTER ROLE drp_dataset_author ADD MEMBER drp_test_author");
        Check(await ScalarAsync<int>("""
            EXECUTE AS USER=N'drp_test_author';
            SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.DatasetDrafts',N'OBJECT',N'UPDATE')=1
              AND HAS_PERMS_BY_NAME(N'drp.DatasetVersions',N'OBJECT',N'INSERT')=1
              AND HAS_PERMS_BY_NAME(N'drp.DatasetVersions',N'OBJECT',N'UPDATE')=0
              AND HAS_PERMS_BY_NAME(N'drp.DatasetAuthorPermissions',N'OBJECT',N'UPDATE')=0
              AND HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'INSERT')=1
              AND HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'UPDATE')=0
              AND HAS_PERMS_BY_NAME(N'drp.ExcelImportSnapshots',N'OBJECT',N'INSERT')=1
              AND HAS_PERMS_BY_NAME(N'drp.ExcelImportSnapshots',N'OBJECT',N'UPDATE')=0
              AND HAS_PERMS_BY_NAME(N'drp.DatasetGrants',N'OBJECT',N'INSERT')=0 THEN 1 ELSE 0 END; REVERT;
            """) == 1, "author SQL role mutates drafts and registers Excel imports but cannot rewrite published versions or escalate registry grants");
    }

    private Task AlterAuthorViewAsync(string suffix) => databases.ExecuteAsync(databases.TenantAName, "ALTER VIEW reporting.ApprovedOrders WITH SCHEMABINDING AS SELECT Region,Revenue,OrderedDate,OrderId FROM dbo.AuthoringOrders" + suffix, cancellationToken);
    private Task GrantAuthorDatasetAsync(string id, string tenant = "tenant-a", Guid? member = null) =>
        SqlAsync("INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled) VALUES(@tenant,N'studio',@member,@id,1,1,1)",
            ("@tenant", tenant), ("@member", member ?? MemberA), ("@id", id));
    private async Task<DatasetDraftResponse> CreateValidatedAsync(SqlDatasetAuthoringService service, string id, string name = "Curated orders")
    {
        var draft = await service.CreateDraftAsync(tenantA, new(AuthorDraft(id) with { Name = name }), cancellationToken);
        return await service.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken);
    }

    private async Task CheckRejectedViewKindsAsync(SqlDatasetAuthoringService service)
    {
        await databases.ExecuteAsync(databases.TenantAName, "CREATE VIEW reporting.UnboundOrders AS SELECT Region FROM dbo.AuthoringOrders", cancellationToken);
        await databases.ExecuteAsync(databases.TenantAName, "CREATE VIEW reporting.UnsupportedOrders WITH SCHEMABINDING AS SELECT CONVERT(float,Revenue) AS Revenue FROM dbo.AuthoringOrders", cancellationToken);
        await databases.ExecuteAsync(databases.TenantAName, "CREATE SYNONYM reporting.SynonymOrders FOR dbo.AuthoringOrders", cancellationToken);
        // ADR-023: unbound views are allowed; a table registered as a view is still rejected.
        foreach (var (schema, name) in new[] { ("dbo", "AuthoringOrders"), ("reporting", "UnsupportedOrders"), ("reporting", "SynonymOrders") })
        {
            var id = Guid.NewGuid();
            await SqlAsync("INSERT drp.ApprovedViews(TenantId,AppId,ApprovedViewId,SourceAlias,Name,SchemaName,ObjectName,IsEnabled) VALUES(N'tenant-a',N'studio',@id,N'source-a',N'Rejection fixture',@schema,@name,1)", ("@id", id), ("@schema", schema), ("@name", name));
            await ExpectPlatformAsync(async () => { await service.GetViewAsync(tenantA, id.ToString("D"), cancellationToken); }, 400, "discovery rejects a table registered as a view, a synonym or an unsupported-type view");
            await SqlAsync("DELETE drp.ApprovedViews WHERE ApprovedViewId=@id", ("@id", id));
        }
    }

    private async Task CheckDraftValidationBoundariesAsync(SqlDatasetAuthoringService service)
    {
        var original = AuthorDraft("author.boundaries");
        foreach (var invalid in new[] {
            original with { Grain = "" }, original with { Name = "  Curated orders" },
            original with { Fields = [] },
            original with { Fields = [original.Fields[0] with { SourceFieldId = "c99" }] },
            original with { Fields = [original.Fields[0] with { AllowedAggregations = ["sum"] }] },
            original with { Fields = [original.Fields[0],original.Fields[1] with { Id = "region" }] },
            original with { Fields = [original.Fields[0],original.Fields[1] with { Label = "REGION" }] },
            original with { Fields = [original.Fields[0] with { Id = new string('a',51) }] },
            original with { Fields = [original.Fields[0] with { Label = " Region" }] }
        })
        {
            var draft = await service.CreateDraftAsync(tenantA, new(invalid), cancellationToken);
            await ExpectPlatformAsync(async () => { await service.ValidateDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); }, 400, "invalid grain logical fields labels bindings or aggregations cannot validate");
        }
        var ungranted = await CreateValidatedAsync(service, "author.noautomaticgrant");
        await service.PublishDraftAsync(tenantA, ungranted.Id, new(ungranted.Revision), cancellationToken);
        await ExpectPlatformAsync(async () => { await repository.GetDatasetAsync(tenantA, "author.noautomaticgrant", null, cancellationToken); }, 404, "publishing never grants customer data access implicitly");
        await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET IsEnabled=0 WHERE MembershipId=@member", ("@member", MemberA));
        await ExpectPlatformAsync(async () => { await service.ListDraftsAsync(tenantA, cancellationToken); }, 404, "old request context cannot bypass author permission revocation");
        await SqlAsync("UPDATE drp.DatasetAuthorPermissions SET IsEnabled=1 WHERE MembershipId=@member", ("@member", MemberA));
    }

    private async Task CheckAuthoringConcurrencyAndRollbackAsync(SqlDatasetAuthoringService service)
    {
        var same = await CreateValidatedAsync(service, "author.concurrent");
        async Task<int> Publish(DatasetDraftResponse draft)
        {
            try { await service.PublishDraftAsync(tenantA, draft.Id, new(draft.Revision), cancellationToken); return 200; }
            catch (PlatformException error) { return error.Status; }
        }
        var race = await Task.WhenAll(Publish(same), Publish(same));
        Check(race.Order().SequenceEqual(new[] { 200,409 }) && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE DatasetId=N'author.concurrent'") == 1, "simultaneous publish of one draft produces one version and one conflict");
        var first = await CreateValidatedAsync(service, "author.concurrent");
        var second = await CreateValidatedAsync(service, "author.concurrent");
        var different = await Task.WhenAll(Publish(first), Publish(second));
        Check(different.All(status => status == 200) && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE DatasetId=N'author.concurrent'") == 3 && await ScalarAsync<int>("SELECT MAX(Version) FROM drp.DatasetVersions WHERE DatasetId=N'author.concurrent'") == 3, "independent concurrent drafts allocate unique sequential dataset versions");
        var rollback = await CreateValidatedAsync(service, "author.rollback");
        await SqlAsync("CREATE TRIGGER drp.Test_FailPublishAudit ON drp.DatasetAdminAudit AFTER INSERT AS BEGIN IF EXISTS(SELECT 1 FROM inserted WHERE Action=N'dataset.publish' AND DatasetId=N'author.rollback') THROW 51999,'Synthetic audit failure',1; END");
        try { await ExpectPlatformAsync(async () => { await service.PublishDraftAsync(tenantA, rollback.Id, new(rollback.Revision), cancellationToken); }, 503, "audit failure aborts publication transaction safely"); }
        finally { await SqlAsync("DROP TRIGGER drp.Test_FailPublishAudit"); }
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE DatasetId=N'author.rollback'") == 0 && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.PublishedDatasetValidations WHERE DatasetId=N'author.rollback'") == 0 && (await service.GetDraftAsync(tenantA, rollback.Id, cancellationToken)).Status == "Validated", "failed audit rolls back version validation evidence and draft publication state");
        var recovered = await service.PublishDraftAsync(tenantA, rollback.Id, new(rollback.Revision), cancellationToken);
        Check(recovered.PublishedVersion == 1, "retry after transient transaction failure publishes without version gap");
    }
}
