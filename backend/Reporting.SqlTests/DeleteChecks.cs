using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

/// <summary>
/// ADR-034 / TASK-034 AC-01..AC-07 against real SQL: a permanent delete removes an artifact or a dataset with
/// everything that hangs off it, in one transaction, only for the people allowed to, only inside one workspace,
/// and always leaves an audit row naming every id that went.
/// </summary>
internal sealed partial class SqlSuite
{
    private static readonly Guid LinkId = Guid.Parse("7b1c0d00-0000-4000-8000-000000000101");
    private static readonly Guid LinkClientId = Guid.Parse("7b1c0d00-0000-4000-8000-000000000102");
    private static readonly Guid LinkMembershipId = Guid.Parse("7b1c0d00-0000-4000-8000-000000000103");

    private async Task CheckDeletesAsync()
    {
        var artifacts = new SqlArtifactStore(metadataFactory, repository, new CapturingQueryExecutor());
        var datasets = new SqlDatasetAuthoringService(metadataFactory, secrets, allowInsecureDevelopment: true);

        // Migration 017 (ADR-034 D6): exactly the DELETE each path needs, and nothing more.
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.SchemaMigrations WHERE Version=17") == 1, "migration 017 is recorded in the ledger");
        Check(await ScalarAsync<int>("""
            EXECUTE AS USER=N'drp_test_runtime';
            SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.Artifacts',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.ArtifactVersions',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.ArtifactVersionDatasetPins',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.PublicLinks',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.ApiClients',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.Memberships',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.Users',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.AuthAudit',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.Tenants',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.ApprovedViews',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'DELETE')=0 THEN 1 ELSE 0 END;
            REVERT;
            """) == 1, "migration 017: runtime may delete artifacts, their versions, pins, public links and hidden clients — never people, tenants, sources or audit rows");
        Check(await ScalarAsync<int>("""
            EXECUTE AS USER=N'drp_test_author';
            SELECT CASE WHEN HAS_PERMS_BY_NAME(N'drp.Datasets',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.DatasetVersions',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.DatasetDrafts',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.PublishedDatasetValidations',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.Artifacts',N'OBJECT',N'DELETE')=1
              AND HAS_PERMS_BY_NAME(N'drp.TenantDataSources',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.Users',N'OBJECT',N'DELETE')=0
              AND HAS_PERMS_BY_NAME(N'drp.AuthAudit',N'OBJECT',N'DELETE')=0 THEN 1 ELSE 0 END;
            REVERT;
            """) == 1, "migration 017: the dataset author may delete datasets and the reports that use them, never sources, people or audit rows (approved views: migration 018, ApprovedViewChecks)");

        await SeedDeletableAsync();
        // The permission context is resolved per request by the API; resolve it again now the new dataset exists.
        var authorA = await repository.ResolveAsync(Issuer, "user-a", "tenant-a", "studio", cancellationToken);
        var definition = new ArtifactDefinition(1, "report", "Deletable report",
            new("A4", "portrait"),
            [new("orders-by-region", "table", new(1, "sales.deletable", ["region"], [new("revenue", "sum")], [], [], 100))]);
        var draftOnly = await artifacts.CreateAsync(authorA, definition, cancellationToken);
        var publishedReport = await artifacts.CreateAsync(authorA, definition with { Name = "Published deletable report" }, cancellationToken);
        _ = await artifacts.PublishAsync(authorA, publishedReport.Id, 1, cancellationToken);
        var draftOnlyGuid = Guid.ParseExact(draftOnly.Id[2..], "N");
        var publishedGuid = Guid.ParseExact(publishedReport.Id[2..], "N");
        await SeedPublicLinkAsync(publishedGuid);

        // AC-03 / D3: the confirmation is told exactly what would go, by name and count, before anything is deleted.
        var artifactDependants = await artifacts.GetDeleteDependantsAsync(authorA, publishedReport.Id, cancellationToken);
        Check(artifactDependants.Artifacts.Count == 0 && artifactDependants.PublicLinkCount == 1 && artifactDependants.PublishedArtifactCount == 0,
            "the dependants of a report are its own active public links, and no other artifact");
        var datasetDependants = await datasets.GetDeleteDependantsAsync(authorA, "sales.deletable", cancellationToken);
        Check(datasetDependants.Artifacts.Count == 2 && datasetDependants.PublishedArtifactCount == 1 && datasetDependants.PublicLinkCount == 1
            && datasetDependants.Artifacts.Select(item => item.Id).Order(StringComparer.Ordinal).SequenceEqual(new[] { draftOnly.Id, publishedReport.Id }.Order(StringComparer.Ordinal))
            && datasetDependants.Artifacts.Single(item => item.Id == publishedReport.Id) is { Name: "Published deletable report", Kind: "report", Published: true },
            "the dependants of a dataset name every report that uses it, draft and published, with the public links that would stop working");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Artifacts WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId IN(@draft,@published)",
            ("@draft", draftOnlyGuid), ("@published", publishedGuid)) == 2, "asking what a delete would take with it changes nothing");

        // AC-02: another workspace, and a reader who neither owns it nor administers the workspace.
        await ExpectPlatformAsync(() => artifacts.DeleteAsync(tenantB, draftOnly.Id, cancellationToken), 404, "another workspace cannot delete this report");
        var reader = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
        await ExpectPlatformAsync(() => artifacts.DeleteAsync(reader, draftOnly.Id, cancellationToken), 404, "a report nobody shared is an unknown id, not a refusal");
        await SqlAsync("""
            INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,IsEnabled,CanExport)
            VALUES(N'tenant-a',N'studio',@id,@membership,1,1,0,1,1,0)
            """, ("@id", draftOnlyGuid), ("@membership", MemberNoGrant));
        await ExpectPlatformAsync(() => artifacts.DeleteAsync(reader, draftOnly.Id, cancellationToken), 403, "edit rights through a grant do not allow deleting someone else's report");
        await ExpectPlatformAsync(() => artifacts.GetDeleteDependantsAsync(reader, draftOnly.Id, cancellationToken), 403, "someone who cannot delete it is not told what it would take with it");
        await ExpectPlatformAsync(() => datasets.DeleteDatasetAsync(reader, "sales.deletable", cancellationToken), 403, "a person without the dataset capability is refused, whatever the UI offered");
        await ExpectPlatformAsync(() => datasets.DeleteDatasetAsync(authorA, "sales.private", cancellationToken), 404, "a dataset of another workspace is an unknown id");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Datasets WHERE TenantId=N'tenant-b' AND DatasetId=N'sales.private'") == 1
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event IN(N'artifact_delete',N'dataset_delete')") == 0,
            "AC-02/AC-06: a refused delete leaves the rows of the other workspace untouched and writes no audit row");

        // AC-01: the owner deletes their own draft; nothing of it is left and a second delete is an unknown id.
        await artifacts.DeleteAsync(authorA, draftOnly.Id, cancellationToken);
        Check(await ScalarAsync<int>("""
            SELECT (SELECT COUNT(*) FROM drp.Artifacts WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.ArtifactGrants WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.GroupArtifactGrants WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.ArtifactVersions WHERE ArtifactId=@id)
            """, ("@id", draftOnlyGuid)) == 0, "AC-01: deleting a draft report leaves no row in the artifact, grant or version tables");
        await ExpectPlatformAsync(() => artifacts.DeleteAsync(authorA, draftOnly.Id, cancellationToken), 404, "AC-01: deleting the same report again is an unknown id");
        await ExpectPlatformAsync(() => artifacts.GetAsync(authorA, draftOnly.Id, false, cancellationToken), 404, "AC-01: the deleted report is gone from the library");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'artifact_delete' AND Outcome=N'success' AND TenantId=N'tenant-a' AND AppId=N'studio' AND Detail LIKE N'%' + @id + N'%'",
            ("@id", draftOnly.Id)) == 1, "AC-06: one audit row names the deleted report");

        // AC-07: a failure part way deletes nothing at all.
        await SqlAsync("EXEC(N'CREATE TRIGGER drp.TR_Test_BlockArtifactDelete ON drp.Artifacts AFTER DELETE AS BEGIN SET NOCOUNT ON; THROW 51099,''Test block.'',1; END')");
        try
        {
            await ExpectPlatformAsync(() => artifacts.DeleteAsync(authorA, publishedReport.Id, cancellationToken), 503, "AC-07: a delete that cannot finish is reported as unavailable");
            Check(await ScalarAsync<int>("""
                SELECT (SELECT COUNT(*) FROM drp.Artifacts WHERE ArtifactId=@id)
                     + (SELECT COUNT(*) FROM drp.ArtifactVersions WHERE ArtifactId=@id)
                     + (SELECT COUNT(*) FROM drp.ArtifactVersionDatasetPins WHERE ArtifactId=@id)
                     + (SELECT COUNT(*) FROM drp.PublicLinks WHERE ArtifactId=@id)
                     + (SELECT COUNT(*) FROM drp.ApiClients WHERE ClientId=@client)
                """, ("@id", publishedGuid), ("@client", LinkClientId)) == 5,
                "AC-07: the rolled-back delete left the report, its version, its pin, its public link and its hidden client exactly as they were");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Memberships WHERE MembershipId=@membership AND IsEnabled=1", ("@membership", LinkMembershipId)) == 1,
                "AC-07: the rolled-back delete did not disable the public link's membership");
            Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'artifact_delete'") == 1,
                "AC-07/AC-06: a delete that rolled back wrote no audit row");
        }
        finally { await SqlAsync("DROP TRIGGER drp.TR_Test_BlockArtifactDelete"); }

        // ADR-034 D6b: the delete paths may remove published rows only because migration 017 lets the three
        // immutability triggers accept a DELETE under the drp.cascade_delete session key. Before the cascade runs,
        // prove the narrowing is exactly that narrow: an UPDATE is refused even with the key, and a DELETE without
        // the key is refused as before. Published history stays untouchable except by deleting its owner whole.
        var cascading = await artifacts.CreateAsync(authorA, definition with { Name = "Cascaded by the dataset" }, cancellationToken);
        var cascadingGuid = Guid.ParseExact(cascading.Id[2..], "N");
        _ = await artifacts.PublishAsync(authorA, cascading.Id, 1, cancellationToken);
        const string WithKey = "EXEC sys.sp_set_session_context @key=N'drp.cascade_delete', @value=1;";
        await ExpectSqlAsync(() => SqlAsync(WithKey + """
            UPDATE drp.ArtifactVersions SET DefinitionJson=JSON_MODIFY(DefinitionJson,'$.name',N'Rewritten')
            WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id
            """, ("@id", publishedGuid)), 51007, "D6b: a published artifact version still cannot be rewritten, even with the cascade key");
        await ExpectSqlAsync(() => SqlAsync(WithKey + """
            UPDATE drp.DatasetVersions SET SchemaName=N'other'
            WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable' AND Status=N'Published'
            """), 51001, "D6b: a published dataset version still cannot be rewritten, even with the cascade key");
        await ExpectSqlAsync(() => SqlAsync(WithKey + """
            UPDATE drp.PublishedDatasetValidations SET SchemaHash=HASHBYTES('SHA2_256',N'rewritten')
            WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable'
            """), 51005, "D6b: published validation evidence still cannot be rewritten, even with the cascade key");
        // Without the key the trigger refuses a stray DELETE. On the pin table (a leaf) that is the trigger itself;
        // on the version tables a foreign key from the pins and validations stops the statement first (547),
        // before the AFTER trigger fires. Either way the row stays, which is what the check below proves.
        await ExpectSqlAsync(() => SqlAsync("""
            DELETE drp.ArtifactVersionDatasetPins WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id
            """, ("@id", publishedGuid)), 51008, "D6b: without the cascade key, a stray DELETE of a published pin is refused by its trigger");
        await ExpectRefusedAsync("""
            DELETE drp.ArtifactVersions WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id
            """, [547, 51007], "D6b: without the cascade key, a stray DELETE of a published artifact version is refused", ("@id", publishedGuid));
        await ExpectRefusedAsync("""
            DELETE drp.DatasetVersions WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable' AND Status=N'Published'
            """, [547, 51001], "D6b: without the cascade key, a stray DELETE of a published dataset version is refused");
        Check(await ScalarAsync<int>("""
            SELECT (SELECT COUNT(*) FROM drp.ArtifactVersions WHERE ArtifactId IN(@id,@cascading))
                 + (SELECT COUNT(*) FROM drp.DatasetVersions WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
            """, ("@id", publishedGuid), ("@cascading", cascadingGuid)) == 3,
            "D6b: the refused statements changed nothing — both published report versions and the dataset version are intact");

        // AC-04 / AC-05: a published report with a live public link, and everything the link is made of.
        await artifacts.DeleteAsync(authorA, publishedReport.Id, cancellationToken);
        Check(await ScalarAsync<int>("""
            SELECT (SELECT COUNT(*) FROM drp.Artifacts WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.ArtifactVersions WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.ArtifactVersionDatasetPins WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.ArtifactGrants WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.PublicLinks WHERE LinkId=@link)
                 + (SELECT COUNT(*) FROM drp.ApiClients WHERE ClientId=@client)
                 + (SELECT COUNT(*) FROM drp.DatasetGrants WHERE MembershipId=@membership)
            """, ("@id", publishedGuid), ("@link", LinkId), ("@client", LinkClientId), ("@membership", LinkMembershipId)) == 0,
            "AC-04/AC-05: deleting a published report removes its versions, pins, grants, public link and the link's hidden API client");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Memberships WHERE MembershipId=@membership AND IsEnabled=0", ("@membership", LinkMembershipId)) == 1,
            "AC-04: the public link's hidden membership is disabled, not deleted, so its audit trail survives");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'artifact_delete' AND Detail LIKE N'%' + @link + N'%' AND Detail LIKE N'%' + @id + N'%'",
            ("@link", "pl_" + LinkId.ToString("N")), ("@id", publishedReport.Id)) == 1,
            "AC-06: the audit row of a cascading delete names the public link as well as the report");

        // AC-03: the dataset, the reports that use it and their links go together.
        // Snapshot the other workspace first: isolation means it is exactly the same afterwards, whatever else the
        // suite has seeded there.
        var datasetsBBefore = await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Datasets WHERE TenantId=N'tenant-b'");
        var versionsBBefore = await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE TenantId=N'tenant-b'");
        var artifactsBBefore = await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Artifacts WHERE TenantId=N'tenant-b'");
        var ordersABefore = await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Datasets WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders'");
        await datasets.DeleteDatasetAsync(authorA, "sales.deletable", cancellationToken);
        Check(await ScalarAsync<int>("""
            SELECT (SELECT COUNT(*) FROM drp.Datasets WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.DatasetVersions WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.DatasetDrafts WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.DatasetGrants WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.GroupDatasetGrants WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.PublishedDatasetValidations WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.ArtifactVersionDatasetPins WHERE DatasetId=N'sales.deletable')
                 + (SELECT COUNT(*) FROM drp.Artifacts WHERE ArtifactId=@id)
                 + (SELECT COUNT(*) FROM drp.ArtifactVersions WHERE ArtifactId=@id)
            """, ("@id", cascadingGuid)) == 0,
            "AC-03: deleting a dataset removes its versions, drafts, validations, grants and every report pinned to it");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.AuthAudit WHERE Event=N'dataset_delete' AND Outcome=N'success' AND TenantId=N'tenant-a' AND Detail LIKE N'%sales.deletable%' AND Detail LIKE N'%' + @id + N'%'",
            ("@id", cascading.Id)) == 1, "AC-06: the dataset's audit row names the dataset and every report that went with it");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Datasets WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders'") == ordersABefore
            && ordersABefore == 1,
            "AC-03: the cascade stopped at the deleted dataset; the workspace's other dataset is still there");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Datasets WHERE TenantId=N'tenant-b'") == datasetsBBefore
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.DatasetVersions WHERE TenantId=N'tenant-b'") == versionsBBefore
            && await ScalarAsync<int>("SELECT COUNT(*) FROM drp.Artifacts WHERE TenantId=N'tenant-b'") == artifactsBBefore,
            "AC-02/AC-03: the other workspace has exactly the datasets, versions and reports it had before the delete");
    }

    /// <summary>
    /// Whether published versions are still undeletable. <c>TR_ArtifactVersions_Immutable</c> and
    /// <c>TR_ArtifactVersionDatasetPins_Immutable</c> (migration 005) throw on any delete, and
    /// <c>TR_DatasetVersions_Immutable</c> (migration 001) throws on deleting a published, deprecated or retired
    /// dataset version. A permanent delete of a published report or dataset needs that schema decision; migration
    /// 017 grants permissions only.
    /// </summary>

    /// <summary>A dataset of tenant A nothing else in the suite uses, published, with a draft and a validation row.</summary>
    private async Task SeedDeletableAsync()
    {
        await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=1,IsEnabled=1 WHERE MembershipId=@member", ("@member", MemberA));
        await SqlAsync("INSERT drp.Datasets(TenantId,DatasetId,IsEnabled) VALUES(N'tenant-a',N'sales.deletable',1)");
        await AddVersionAsync("tenant-a", "sales.deletable", 1, "A deletable catalog", "source-a", "Published");
        await SqlAsync("""
            INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled)
            VALUES(N'tenant-a',N'studio',@member,N'sales.deletable',1,1,1);
            DECLARE @view uniqueidentifier=(SELECT TOP(1) ApprovedViewId FROM drp.ApprovedViews WHERE TenantId=N'tenant-a' AND AppId=N'studio' ORDER BY ApprovedViewId);
            IF @view IS NOT NULL
            BEGIN
                INSERT drp.DatasetDrafts(TenantId,AppId,DraftId,DatasetId,ApprovedViewId,Revision,Status,DraftJson,CreatedBy,UpdatedBy)
                VALUES(N'tenant-a',N'studio',NEWID(),N'sales.deletable',@view,1,N'Draft',N'{"datasetId":"sales.deletable"}',N'user-a',N'user-a');
                INSERT drp.PublishedDatasetValidations(TenantId,DatasetId,Version,AppId,ApprovedViewId,SchemaHash)
                VALUES(N'tenant-a',N'sales.deletable',1,N'studio',@view,CONVERT(varbinary(32),REPLICATE(CONVERT(varbinary(1),0x2A),32)));
            END
            """, ("@member", MemberA));
    }

    /// <summary>
    /// ADR-029 D4: a public link as the administration path writes it — a hidden API client with its own
    /// membership and grants on exactly one artifact. Written here with SQL because the suite's tenant A context
    /// is a federated token, not a DRP administrator account.
    /// </summary>
    private Task SeedPublicLinkAsync(Guid artifactId) => SqlAsync("""
        INSERT drp.Memberships(TenantId,AppId,MembershipId,Issuer,Subject,IsEnabled,CanCreateArtifact,CanManageUsers)
        VALUES(N'tenant-a',N'studio',@membership,N'https://drp.identity.test',N'client:deletetest0000000000000000',1,0,0);
        INSERT drp.ApiClients(TenantId,AppId,ClientId,MembershipId,DisplayName,SecretHash,Scopes,IsEnabled,CreatedBy,SecretRotatedAt,IsPublicLink)
        VALUES(N'tenant-a',N'studio',@client,@membership,N'Public link: deletable',CONVERT(binary(32),REPLICATE(CONVERT(varbinary(1),0x11),32)),
               'datasets:read artifacts:read artifacts:execute',1,@membership,SYSUTCDATETIME(),1);
        INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,IsEnabled,CanExport)
        VALUES(N'tenant-a',N'studio',@artifact,@membership,1,0,0,1,1,0);
        INSERT drp.DatasetGrants(TenantId,AppId,MembershipId,DatasetId,CanRead,CanQuery,IsEnabled)
        VALUES(N'tenant-a',N'studio',@membership,N'sales.deletable',1,1,1);
        INSERT drp.PublicLinks(TenantId,AppId,LinkId,ClientId,ArtifactId,Title,SecretHash,LockedFiltersJson,LockedParametersJson,AllowExport,CreatedBy)
        VALUES(N'tenant-a',N'studio',@link,@client,@artifact,N'Deletable report',CONVERT(binary(32),REPLICATE(CONVERT(varbinary(1),0x22),32)),N'[]',N'[]',0,@membership);
        """, ("@membership", LinkMembershipId), ("@client", LinkClientId), ("@link", LinkId), ("@artifact", artifactId));

    /// <summary>A raw statement the schema must refuse, by any of the given SQL error numbers.</summary>
    private async Task ExpectRefusedAsync(string sql, int[] numbers, string name, params (string Name, object? Value)[] parameters)
    {
        try { await SqlAsync(sql, parameters); }
        catch (Microsoft.Data.SqlClient.SqlException failure) when (numbers.Contains(failure.Number)) { Check(true, name); return; }
        Check(false, name + " (the statement was not refused)");
    }
}
