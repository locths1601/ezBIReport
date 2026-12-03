using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;
using Reporting.Infrastructure.SqlServer;

namespace Reporting.SqlTests;

internal sealed partial class SqlSuite
{
    private sealed class CapturingQueryExecutor : IQueryExecutor
    {
        public int? LastVersion { get; private set; }
        public Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, CancellationToken cancellationToken) =>
            ExecuteAsync(context, request, 0, cancellationToken);
        public Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, int datasetVersion, CancellationToken cancellationToken)
        {
            cancellationToken.ThrowIfCancellationRequested();
            LastVersion = datasetVersion;
            return Task.FromResult(new QueryResult([new("region", "Region", "string")], [], false));
        }
    }

    private async Task CheckArtifactsAsync()
    {
        var executor = new CapturingQueryExecutor();
        var artifacts = new SqlArtifactStore(metadataFactory, repository, executor);
        var definition = new ArtifactDefinition(1, "report", "SQL persisted report",
            new("A4", "portrait"),
            [new("orders-by-region", "table", new(1, "sales.orders", ["region"], [new("revenue", "sum")], [], [], 100))]);

        await ExpectPlatformAsync(() => artifacts.CreateAsync(tenantA, definition, cancellationToken), 403, "dataset query permission does not grant artifact creation");
        await SqlAsync("UPDATE drp.Memberships SET CanCreateArtifact=1 WHERE MembershipId=@id", ("@id", MemberA));
        var created = await artifacts.CreateAsync(tenantA, definition, cancellationToken);
        var artifactId = Guid.ParseExact(created.Id[2..], "N");
        Check(created.Revision == 1 && created.Status == "draft" && created.PublishedVersion is null,
            "SQL artifact creation persists a scoped revision-one draft");
        // ADR-025 (owner's decision 2026-11-22, confirmed 2026-11-26): the creator of an artifact gets the export right with the other owner rights.
        await artifacts.AuthorizeExportAsync(tenantA, created.Id, cancellationToken);
        Check(true, "ADR-025: the creator of an artifact may export it");
        await ExpectPlatformAsync(() => artifacts.AuthorizeExportAsync(tenantB, created.Id, cancellationToken), 404, "another tenant cannot export the artifact");
        await SqlAsync("UPDATE drp.ArtifactGrants SET CanExport=1 WHERE ArtifactId=@id AND MembershipId=@membership", ("@id", artifactId), ("@membership", MemberA));
        await artifacts.AuthorizeExportAsync(tenantA, created.Id, cancellationToken);
        var listed = await artifacts.ListAsync(tenantA, cancellationToken);
        Check(listed.Any(item => item.Id == created.Id), "artifact list returns only records granted to the active membership");
        var loaded = await artifacts.GetAsync(tenantA, created.Id, false, cancellationToken);
        Check(loaded.Definition.Name == definition.Name, "artifact draft survives a database-backed read");

        var saved = await artifacts.SaveAsync(tenantA, created.Id, 1, definition with { Name = "Updated SQL report" }, cancellationToken);
        Check(saved.Revision == 2 && saved.Status == "draft", "SQL artifact save advances the expected revision");
        await ExpectPlatformAsync(() => artifacts.SaveAsync(tenantA, created.Id, 1, definition, cancellationToken), 409,
            "stale artifact revision is rejected");

        var published = await artifacts.PublishAsync(tenantA, created.Id, 2, cancellationToken);
        Check(published.Revision == 3 && published.PublishedVersion == 1 && published.Status == "published",
            "publish creates the first immutable SQL artifact version");
        Check(await ScalarAsync<int>("SELECT COUNT(*) FROM drp.ArtifactVersionDatasetPins WHERE ArtifactId=@id AND PublishedVersion=1 AND DatasetId=N'sales.orders' AND DatasetVersion=1",
                ("@id", artifactId)) == 1,
            "publish atomically pins the exact authorized dataset version");
        var publicCopy = await artifacts.GetAsync(tenantA, created.Id, true, cancellationToken);
        Check(publicCopy.PublishedVersion == 1 && publicCopy.Definition.Name == "Updated SQL report",
            "published artifact definition is reloaded from immutable version storage");

        await SqlAsync("""
            UPDATE drp.DatasetVersions SET Status=N'Deprecated'
            WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=1;
            UPDATE drp.DatasetVersions SET Status=N'Published'
            WHERE TenantId=N'tenant-a' AND DatasetId=N'sales.orders' AND Version=2;
            """);
        var nextDataset = await repository.GetDatasetAsync(tenantA, "sales.orders", null, cancellationToken);
        Check(nextDataset.Version == 2, "a later dataset publication becomes the current catalog version");
        Check((await artifacts.GetAsync(tenantA, created.Id, true, cancellationToken)).PublishedVersion == 1,
            "published history can still resolve a pinned deprecated dataset version");
        await artifacts.ExecutePublishedAsync(tenantA, created.Id, "orders-by-region", 1, null, cancellationToken);
        Check(executor.LastVersion == 1, "published artifact execution remains pinned after a newer dataset publication");

        await ExpectSqlAsync(() => SqlAsync("""
            UPDATE drp.ArtifactVersions SET DefinitionJson=JSON_MODIFY(DefinitionJson,'$.name',N'Illegal')
            WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id AND PublishedVersion=1
            """, ("@id", artifactId)), 51007, "published artifact version cannot be modified");
        await ExpectSqlAsync(() => SqlAsync("""
            DELETE drp.ArtifactVersionDatasetPins
            WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id AND PublishedVersion=1
            """, ("@id", artifactId)), 51008, "published dataset pins cannot be removed");

        await ExpectPlatformAsync(() => artifacts.GetAsync(tenantB, created.Id, true, cancellationToken), 404,
            "cross-tenant artifact access is hidden");
        await SqlAsync("""
            INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,IsEnabled)
            VALUES(N'tenant-a',N'studio',@id,@membership,1,0,0,1,1)
            """, ("@id", artifactId), ("@membership", MemberNoGrant));
        var noGrantContext = await repository.ResolveAsync(Issuer, "user-no-grant", "tenant-a", "studio", cancellationToken);
        await ExpectPlatformAsync(() => artifacts.ExecutePublishedAsync(noGrantContext, created.Id, "orders-by-region", 1, null, cancellationToken), 404,
            "artifact grant cannot bypass a current dataset query grant");
        await SqlAsync("""
            UPDATE drp.ArtifactGrants SET IsEnabled=0
            WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id AND MembershipId=@membership
            """, ("@id", artifactId), ("@membership", MemberNoGrant));
        await SqlAsync("""
            UPDATE drp.ArtifactGrants SET IsEnabled=0
            WHERE TenantId=N'tenant-a' AND AppId=N'studio' AND ArtifactId=@id AND MembershipId=@membership
            """, ("@id", artifactId), ("@membership", MemberA));
        await ExpectPlatformAsync(() => artifacts.GetAsync(tenantA, created.Id, false, cancellationToken), 404,
            "revoked artifact access is rechecked on every request");
    }
}
