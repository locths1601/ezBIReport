using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed partial class SqlArtifactStore(
    SqlMetadataConnectionFactory factory,
    IDatasetCatalog catalog,
    IQueryExecutor executor) : IArtifactStore
{
    private const int MaxArtifactBytes = 1_048_576;
    private static PlatformException NotFound() => new(404, "not_found", "Resource not found.");
    private static PlatformException MetadataUnavailable() => new(503, "metadata_unavailable", "Reporting metadata is unavailable.");
    private static PlatformException RevisionConflict() => new(409, "revision_conflict", "Artifact has changed. Reload before saving.");
    private static PlatformException PublicationConflict() => new(409, "publication_conflict", "Publication changed. Reload before viewing.");

    private sealed record ArtifactAccess(Guid MembershipId, int Revision, string Status, string DraftJson, int? PublishedVersion);
    private sealed record PinnedDataset(int Version, byte[] Hash);

    public async Task<IReadOnlyList<ArtifactResponse>> ListAsync(RequestContext context, CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            var membershipId = await FindMembershipAsync(connection, null, context, cancellationToken);
            using var command = ContextCommand(connection, """
                SELECT TOP (1001) a.ArtifactId,a.Revision,a.Status,a.DraftJson,a.PublishedVersion
                FROM drp.Artifacts a
                JOIN drp.EffectiveArtifactGrants g ON g.TenantId=a.TenantId AND g.AppId=a.AppId AND g.ArtifactId=a.ArtifactId
                WHERE a.TenantId=@TenantId AND a.AppId=@AppId AND g.MembershipId=@MembershipId AND g.CanRead=1
                ORDER BY a.UpdatedAt DESC,a.ArtifactId
                """, context);
            command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membershipId;
            var artifacts = new List<ArtifactResponse>();
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                if (artifacts.Count >= 1000) throw MetadataUnavailable();
                var response = ReadDraftResponse(reader);
                try
                {
                    await EnsureDefinitionAccessibleAsync(context, response.Definition, null, cancellationToken);
                    artifacts.Add(response);
                }
                catch (PlatformException error) when (error.Status == 404) { }
            }
            return artifacts;
        }
        catch (SqlException) { throw MetadataUnavailable(); }
        catch (JsonException) { throw MetadataUnavailable(); }
    }

    public async Task<ArtifactResponse> GetAsync(RequestContext context, string id, bool published, CancellationToken cancellationToken)
    {
        var artifactId = ParseId(id);
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            var access = await FindAccessAsync(connection, null, context, artifactId, "CanRead", cancellationToken);
            if (!published)
            {
                var response = DraftResponse(id, access);
                await EnsureDefinitionAccessibleAsync(context, response.Definition, null, cancellationToken);
                return response;
            }
            if (access.PublishedVersion is not int version) throw NotFound();
            var (definition, pins) = await ReadPublishedAsync(connection, null, context, artifactId, version, cancellationToken);
            await EnsureDefinitionAccessibleAsync(context, definition, pins, cancellationToken);
            return new(id, access.Revision, "published", definition, version);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
        catch (JsonException) { throw MetadataUnavailable(); }
    }

    public async Task<ArtifactResponse> CreateAsync(RequestContext context, ArtifactDefinition definition, CancellationToken cancellationToken)
    {
        var (json, _) = await ValidateDefinitionAndPinAsync(context, definition, cancellationToken);
        var artifactId = Guid.NewGuid();
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            var membershipId = await FindMembershipAsync(connection, transaction, context, cancellationToken, requireCreate: true);
            using (var quota = ContextCommand(connection, "SELECT COUNT_BIG(*) FROM drp.Artifacts WITH(UPDLOCK,HOLDLOCK) WHERE TenantId=@TenantId AND AppId=@AppId;", context, transaction))
            {
                if (Convert.ToInt64(await quota.ExecuteScalarAsync(cancellationToken)) >= 1000)
                    throw new PlatformException(429, "artifact_limit_exceeded", "This workspace has reached its saved artifact limit.");
            }
            using (var insert = ContextCommand(connection, """
                INSERT drp.Artifacts(TenantId,AppId,ArtifactId,OwnerMembershipId,Revision,Status,DraftJson)
                VALUES(@TenantId,@AppId,@ArtifactId,@MembershipId,1,N'Draft',@DraftJson);
                INSERT drp.ArtifactGrants(TenantId,AppId,ArtifactId,MembershipId,CanRead,CanEdit,CanPublish,CanExecute,IsEnabled,CanExport)
                VALUES(@TenantId,@AppId,@ArtifactId,@MembershipId,1,1,1,1,1,1);
                """, context, transaction))
            {
                AddIdentity(insert, artifactId);
                insert.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membershipId;
                insert.Parameters.Add("@DraftJson", SqlDbType.NVarChar, -1).Value = json;
                await insert.ExecuteNonQueryAsync(cancellationToken);
            }
            await transaction.CommitAsync(cancellationToken);
            return new(ToId(artifactId), 1, "draft", definition, null);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
    }

    public async Task<ArtifactResponse> SaveAsync(RequestContext context, string id, int expectedRevision, ArtifactDefinition definition, CancellationToken cancellationToken)
    {
        Validation.Require(expectedRevision >= 1);
        var artifactId = ParseId(id);
        var (json, _) = await ValidateDefinitionAndPinAsync(context, definition, cancellationToken);
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            var access = await FindAccessAsync(connection, transaction, context, artifactId, "CanEdit", cancellationToken, updateLock: true);
            CheckRevision(access.Revision, expectedRevision);
            using var command = ContextCommand(connection, """
                UPDATE drp.Artifacts SET Revision=Revision+1,Status=N'Draft',DraftJson=@DraftJson,UpdatedAt=SYSUTCDATETIME()
                WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId AND Revision=@ExpectedRevision
                """, context, transaction);
            AddIdentity(command, artifactId);
            command.Parameters.Add("@DraftJson", SqlDbType.NVarChar, -1).Value = json;
            command.Parameters.Add("@ExpectedRevision", SqlDbType.Int).Value = expectedRevision;
            if (await command.ExecuteNonQueryAsync(cancellationToken) != 1) throw RevisionConflict();
            await transaction.CommitAsync(cancellationToken);
            return new(id, expectedRevision + 1, "draft", definition, access.PublishedVersion);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
    }

    public async Task<ArtifactResponse> PublishAsync(RequestContext context, string id, int expectedRevision, CancellationToken cancellationToken)
    {
        Validation.Require(expectedRevision >= 1);
        var artifactId = ParseId(id);
        var initial = await ReadDraftForActionAsync(context, artifactId, "CanPublish", cancellationToken);
        CheckRevision(initial.Revision, expectedRevision);
        var definition = DeserializeDefinition(initial.DraftJson);
        var (json, pins) = await ValidateDefinitionAndPinAsync(context, definition, cancellationToken);
        var definitionHash = SHA256.HashData(Encoding.Unicode.GetBytes(json));
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            var current = await FindAccessAsync(connection, transaction, context, artifactId, "CanPublish", cancellationToken, updateLock: true);
            CheckRevision(current.Revision, expectedRevision);
            if (!string.Equals(current.DraftJson, initial.DraftJson, StringComparison.Ordinal)) throw RevisionConflict();
            var membershipId = current.MembershipId;
            foreach (var (datasetId, pin) in pins)
                await EnsurePinStillPublishableAsync(connection, transaction, context, membershipId, datasetId, pin, cancellationToken);
            var publishedVersion = (current.PublishedVersion ?? 0) + 1;
            using (var insert = ContextCommand(connection, """
                INSERT drp.ArtifactVersions(TenantId,AppId,ArtifactId,PublishedVersion,Revision,DefinitionJson,DefinitionHash,PublishedByMembershipId)
                VALUES(@TenantId,@AppId,@ArtifactId,@PublishedVersion,@Revision,@DefinitionJson,@DefinitionHash,@MembershipId)
                """, context, transaction))
            {
                AddIdentity(insert, artifactId);
                insert.Parameters.Add("@PublishedVersion", SqlDbType.Int).Value = publishedVersion;
                insert.Parameters.Add("@Revision", SqlDbType.Int).Value = expectedRevision + 1;
                insert.Parameters.Add("@DefinitionJson", SqlDbType.NVarChar, -1).Value = json;
                insert.Parameters.Add("@DefinitionHash", SqlDbType.VarBinary, 32).Value = definitionHash;
                insert.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membershipId;
                await insert.ExecuteNonQueryAsync(cancellationToken);
            }
            foreach (var (datasetId, pin) in pins)
            {
                using var insertPin = ContextCommand(connection, """
                    INSERT drp.ArtifactVersionDatasetPins(TenantId,AppId,ArtifactId,PublishedVersion,DatasetId,DatasetVersion,DefinitionHash)
                    VALUES(@TenantId,@AppId,@ArtifactId,@PublishedVersion,@DatasetId,@DatasetVersion,@DefinitionHash)
                    """, context, transaction);
                AddIdentity(insertPin, artifactId);
                insertPin.Parameters.Add("@PublishedVersion", SqlDbType.Int).Value = publishedVersion;
                insertPin.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
                insertPin.Parameters.Add("@DatasetVersion", SqlDbType.Int).Value = pin.Version;
                insertPin.Parameters.Add("@DefinitionHash", SqlDbType.VarBinary, 32).Value = pin.Hash;
                await insertPin.ExecuteNonQueryAsync(cancellationToken);
            }
            using (var update = ContextCommand(connection, """
                UPDATE drp.Artifacts SET Revision=Revision+1,Status=N'Published',DraftJson=@DraftJson,PublishedVersion=@PublishedVersion,UpdatedAt=SYSUTCDATETIME()
                WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId AND Revision=@ExpectedRevision
                """, context, transaction))
            {
                AddIdentity(update, artifactId);
                update.Parameters.Add("@DraftJson", SqlDbType.NVarChar, -1).Value = json;
                update.Parameters.Add("@PublishedVersion", SqlDbType.Int).Value = publishedVersion;
                update.Parameters.Add("@ExpectedRevision", SqlDbType.Int).Value = expectedRevision;
                if (await update.ExecuteNonQueryAsync(cancellationToken) != 1) throw RevisionConflict();
            }
            await transaction.CommitAsync(cancellationToken);
            return new(id, expectedRevision + 1, "published", definition, publishedVersion);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
    }

    public async Task AuthorizeExportAsync(RequestContext context, string id, CancellationToken ct)
    {
        _ = await ReadDraftForActionAsync(context, ParseId(id), "CanExport", ct);
    }

    public async Task AuthorizeExecuteAsync(RequestContext context, string id, CancellationToken ct)
    {
        _ = await ReadDraftForActionAsync(context, ParseId(id), "CanExecute", ct);
    }

    public async Task<QueryResult> ExecutePublishedAsync(RequestContext context, string id, string componentId, int expectedPublishedVersion, IReadOnlyList<QueryFilter>? filters, CancellationToken cancellationToken, DrillRequest? drill = null, IReadOnlyList<ProcedureArgument>? parameters = null)
    {
        Validation.Require(expectedPublishedVersion >= 1);
        Validation.Id(componentId);
        var artifactId = ParseId(id);
        QueryRequest effectiveQuery;
        int datasetVersion;
        try
        {
            // Access, the published version and its dataset pins are read consistently, then the metadata
            // transaction ends. The tenant query runs afterwards without holding artifact locks: a published
            // version and its pins never change, so a dashboard's visuals run side by side and a save or a
            // new publication no longer waits for them (DOCS-SYNC-2026-11-15 item 8).
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var transaction = (SqlTransaction)await connection.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
            var access = await FindAccessAsync(connection, transaction, context, artifactId, "CanExecute", cancellationToken);
            if (access.PublishedVersion != expectedPublishedVersion) throw PublicationConflict();
            var (definition, pins) = await ReadPublishedAsync(connection, transaction, context, artifactId, expectedPublishedVersion, cancellationToken);
            var query = Validation.Queries(definition).FirstOrDefault(item => item.Id == componentId).Query ?? throw NotFound();
            if (!pins.TryGetValue(query.DatasetId, out var pin)) throw MetadataUnavailable();
            context.Authorize("dataset", query.DatasetId, "query");
            var dataset = await catalog.GetDatasetAsync(context, query.DatasetId, pin.Version, cancellationToken);
            ValidateDefinitionHash(dataset, pin.Hash);
            effectiveQuery = Validation.EffectiveQuery(definition, componentId, filters, drill, dataset);
            // ADR-024: viewer parameter values travel with the query and are checked against the pinned dataset version.
            if (parameters is not null) effectiveQuery = effectiveQuery with { Parameters = parameters };
            Validation.Query(effectiveQuery, dataset);
            datasetVersion = pin.Version;
            await transaction.CommitAsync(cancellationToken);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
        catch (JsonException) { throw MetadataUnavailable(); }
        return await executor.ExecuteAsync(context, effectiveQuery, datasetVersion, cancellationToken);
    }

    private async Task<ArtifactAccess> ReadDraftForActionAsync(RequestContext context, Guid artifactId, string action, CancellationToken cancellationToken)
    {
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            return await FindAccessAsync(connection, null, context, artifactId, action, cancellationToken);
        }
        catch (SqlException) { throw MetadataUnavailable(); }
    }

    private async Task<(ArtifactDefinition Definition, Dictionary<string, PinnedDataset> Pins)> ReadPublishedAsync(
        SqlConnection connection, SqlTransaction? transaction, RequestContext context, Guid artifactId, int publishedVersion, CancellationToken cancellationToken)
    {
        string json;
        byte[] definitionHash;
        using (var command = ContextCommand(connection, """
            SELECT DefinitionJson,DefinitionHash FROM drp.ArtifactVersions
            WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId AND PublishedVersion=@PublishedVersion
            """, context, transaction))
        {
            AddIdentity(command, artifactId);
            command.Parameters.Add("@PublishedVersion", SqlDbType.Int).Value = publishedVersion;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken)) throw NotFound();
            json = ReadJson(reader, 0);
            definitionHash = (byte[])reader.GetValue(1);
        }
        var definition = DeserializeDefinition(json);
        if (definitionHash.Length != 32 || !CryptographicOperations.FixedTimeEquals(definitionHash, SHA256.HashData(Encoding.Unicode.GetBytes(json))))
            throw MetadataUnavailable();
        var pins = new Dictionary<string, PinnedDataset>(StringComparer.Ordinal);
        using (var command = ContextCommand(connection, """
            SELECT DatasetId,DatasetVersion,DefinitionHash FROM drp.ArtifactVersionDatasetPins
            WHERE TenantId=@TenantId AND AppId=@AppId AND ArtifactId=@ArtifactId AND PublishedVersion=@PublishedVersion
            ORDER BY DatasetId
            """, context, transaction))
        {
            AddIdentity(command, artifactId);
            command.Parameters.Add("@PublishedVersion", SqlDbType.Int).Value = publishedVersion;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                var datasetId = reader.GetString(0);
                var version = reader.GetInt32(1);
                var hash = (byte[])reader.GetValue(2);
                if (hash.Length != 32 || !pins.TryAdd(datasetId, new(version, hash))) throw MetadataUnavailable();
            }
        }
        var expectedIds = Validation.Queries(definition).Select(item => item.Query.DatasetId).Distinct(StringComparer.Ordinal).ToHashSet(StringComparer.Ordinal);
        if (!expectedIds.SetEquals(pins.Keys)) throw MetadataUnavailable();
        return (definition, pins);
    }

    private async Task<(string Json, Dictionary<string, PinnedDataset> Pins)> ValidateDefinitionAndPinAsync(
        RequestContext context, ArtifactDefinition definition, CancellationToken cancellationToken)
    {
        var queries = Validation.Queries(definition);
        var pins = new Dictionary<string, PinnedDataset>(StringComparer.Ordinal);
        foreach (var datasetId in queries.Select(item => item.Query.DatasetId).Distinct(StringComparer.Ordinal))
        {
            context.Authorize("dataset", datasetId, "query");
            var dataset = await catalog.GetDatasetAsync(context, datasetId, null, cancellationToken);
            foreach (var query in queries.Where(item => item.Query.DatasetId == datasetId))
                Validation.Query(query.Query, dataset);
            Validation.DashboardConfiguration(definition, datasetId, dataset);
            pins.Add(datasetId, new(dataset.Version, DefinitionHash(dataset)));
        }
        if (definition.Kind == "report" && definition.SchemaVersion == 2)
        {
            var dataset = await catalog.GetDatasetAsync(context, definition.Components!.Single().Query.DatasetId, null, cancellationToken);
            Validation.ReportConfiguration(definition, dataset);
        }
        var json = JsonSerializer.Serialize(definition, ContractJson.CreateOptions());
        if (Encoding.Unicode.GetByteCount(json) > MaxArtifactBytes)
            throw new PlatformException(400, "invalid_request", "Artifact definition exceeds the maximum supported size.");
        return (json, pins);
    }

    private async Task EnsureDefinitionAccessibleAsync(
        RequestContext context, ArtifactDefinition definition, IReadOnlyDictionary<string, PinnedDataset>? pins, CancellationToken cancellationToken)
    {
        foreach (var (_, query) in Validation.Queries(definition))
        {
            var version = pins is not null && pins.TryGetValue(query.DatasetId, out var pin) ? pin.Version : (int?)null;
            var dataset = await catalog.GetDatasetAsync(context, query.DatasetId, version, cancellationToken);
            context.Authorize("dataset", query.DatasetId, "read");
            if (pins is not null)
            {
                if (!pins.TryGetValue(query.DatasetId, out pin)) throw MetadataUnavailable();
                ValidateDefinitionHash(dataset, pin.Hash);
            }
            Validation.Query(query, dataset);
        }
    }

    private static byte[] DefinitionHash(DatasetDefinition definition) =>
        SHA256.HashData(Encoding.Unicode.GetBytes(JsonSerializer.Serialize(definition, ContractJson.CreateOptions())));

    private static void ValidateDefinitionHash(DatasetDefinition definition, byte[] expected)
    {
        if (expected.Length != 32 || !CryptographicOperations.FixedTimeEquals(DefinitionHash(definition), expected))
            throw new PlatformException(409, "dataset_version_changed", "A pinned dataset definition is no longer available as published.");
    }

    private async Task<ArtifactAccess> FindAccessAsync(
        SqlConnection connection, SqlTransaction? transaction, RequestContext context, Guid artifactId,
        string requiredAction, CancellationToken cancellationToken, bool updateLock = false)
    {
        var lockHint = updateLock ? " WITH(UPDLOCK,HOLDLOCK)" : "";
        var sql = $"""
            SELECT m.MembershipId,a.Revision,a.Status,a.DraftJson,a.PublishedVersion,
                   g.CanRead,g.CanEdit,g.CanPublish,g.CanExecute,g.CanExport
            FROM drp.Artifacts a{lockHint}
            JOIN drp.EffectiveArtifactGrants g ON g.TenantId=a.TenantId AND g.AppId=a.AppId AND g.ArtifactId=a.ArtifactId
            JOIN drp.Memberships m ON m.TenantId=g.TenantId AND m.AppId=g.AppId AND m.MembershipId=g.MembershipId AND m.IsEnabled=1
            JOIN drp.Tenants t ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications p ON p.AppId=m.AppId AND p.IsEnabled=1
            JOIN drp.ApplicationTenants atn ON atn.TenantId=m.TenantId AND atn.AppId=m.AppId AND atn.IsEnabled=1
            WHERE a.TenantId=@TenantId AND a.AppId=@AppId AND a.ArtifactId=@ArtifactId
              AND m.Issuer=@Issuer AND m.Subject=@Subject
              AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
            """;
        using var command = ContextCommand(connection, sql, context, transaction);
        AddIdentity(command, artifactId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken)) throw NotFound();
        var allowed = requiredAction switch
        {
            "CanRead" => reader.GetBoolean(5),
            "CanEdit" => reader.GetBoolean(6),
            "CanPublish" => reader.GetBoolean(7),
            "CanExecute" => reader.GetBoolean(8),
            "CanExport" => reader.GetBoolean(9),
            _ => throw new InvalidOperationException("Unsupported artifact action.")
        };
        if (!allowed) throw NotFound();
        return new(reader.GetGuid(0), reader.GetInt32(1), reader.GetString(2), ReadJson(reader, 3), reader.IsDBNull(4) ? null : reader.GetInt32(4));
    }

    private async Task<Guid> FindMembershipAsync(SqlConnection connection, SqlTransaction? transaction, RequestContext context, CancellationToken cancellationToken, bool requireCreate = false)
    {
        using var command = ContextCommand(connection, """
            SELECT TOP (2) m.MembershipId,c.CanCreateArtifact
            FROM drp.Memberships m
            JOIN drp.EffectiveMembershipCapabilities c ON c.TenantId=m.TenantId AND c.AppId=m.AppId AND c.MembershipId=m.MembershipId
            JOIN drp.Tenants t ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications a ON a.AppId=m.AppId AND a.IsEnabled=1
            JOIN drp.ApplicationTenants atn ON atn.TenantId=m.TenantId AND atn.AppId=m.AppId AND atn.IsEnabled=1
            WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@Issuer AND m.Subject=@Subject AND m.IsEnabled=1
              AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
            """, context, transaction);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        if (!await reader.ReadAsync(cancellationToken)) throw new PlatformException(403, "forbidden", "Access denied.");
        if (requireCreate && !reader.GetBoolean(1)) throw new PlatformException(403, "forbidden", "Artifact creation is not permitted.");
        var membershipId = reader.GetGuid(0);
        if (await reader.ReadAsync(cancellationToken)) throw new PlatformException(403, "forbidden", "Access denied.");
        return membershipId;
    }

    private async Task EnsurePinStillPublishableAsync(
        SqlConnection connection, SqlTransaction transaction, RequestContext context, Guid membershipId,
        string datasetId, PinnedDataset pin, CancellationToken cancellationToken)
    {
        using var command = ContextCommand(connection, """
            SELECT COUNT(*)
            FROM drp.EffectiveDatasetGrants g
            JOIN drp.Datasets d WITH(HOLDLOCK) ON d.TenantId=g.TenantId AND d.DatasetId=g.DatasetId AND d.IsEnabled=1
            JOIN drp.DatasetVersions v WITH(UPDLOCK,HOLDLOCK) ON v.TenantId=d.TenantId AND v.DatasetId=d.DatasetId AND v.Status=N'Published'
            JOIN drp.TenantDataSources s WITH(HOLDLOCK) ON s.TenantId=v.TenantId AND s.Alias=v.SourceAlias AND s.IsEnabled=1
            JOIN drp.Memberships m WITH(HOLDLOCK) ON m.TenantId=g.TenantId AND m.AppId=g.AppId AND m.MembershipId=g.MembershipId AND m.IsEnabled=1
            JOIN drp.Tenants t WITH(HOLDLOCK) ON t.TenantId=m.TenantId AND t.IsEnabled=1
            JOIN drp.Applications a WITH(HOLDLOCK) ON a.AppId=m.AppId AND a.IsEnabled=1
            JOIN drp.ApplicationTenants atn WITH(HOLDLOCK) ON atn.TenantId=m.TenantId AND atn.AppId=m.AppId AND atn.IsEnabled=1
            WHERE g.TenantId=@TenantId AND g.AppId=@AppId AND g.MembershipId=@MembershipId
              AND g.DatasetId=@DatasetId AND g.CanRead=1 AND g.CanQuery=1
              AND v.Version=@DatasetVersion
              AND v.Version=(SELECT MAX(latest.Version) FROM drp.DatasetVersions latest WITH(HOLDLOCK)
                             WHERE latest.TenantId=v.TenantId AND latest.DatasetId=v.DatasetId AND latest.Status=N'Published')
              AND m.Issuer=@Issuer AND m.Subject=@Subject
              AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
              AND NOT EXISTS (
                  SELECT 1 FROM drp.PublishedDatasetValidations pv WITH(HOLDLOCK)
                  LEFT JOIN drp.ApprovedViews av WITH(HOLDLOCK)
                    ON av.TenantId=pv.TenantId AND av.AppId=pv.AppId AND av.ApprovedViewId=pv.ApprovedViewId
                  WHERE pv.TenantId=v.TenantId AND pv.DatasetId=v.DatasetId AND pv.Version=v.Version
                    AND (av.ApprovedViewId IS NULL OR av.IsEnabled=0))
            """, context, transaction);
        command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membershipId;
        command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
        command.Parameters.Add("@DatasetVersion", SqlDbType.Int).Value = pin.Version;
        if (Convert.ToInt32(await command.ExecuteScalarAsync(cancellationToken)) != 1)
            throw new PlatformException(404, "not_found", "Resource not found.");
    }

    private SqlCommand ContextCommand(SqlConnection connection, string sql, RequestContext context, SqlTransaction? transaction = null)
    {
        var command = new SqlCommand(sql, connection, transaction) { CommandTimeout = factory.CommandTimeoutSeconds };
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = context.TenantId;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = context.AppId;
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = context.Issuer;
        command.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = context.UserId;
        return command;
    }

    private static void AddIdentity(SqlCommand command, Guid artifactId)
    {
        command.Parameters.Add("@ArtifactId", SqlDbType.UniqueIdentifier).Value = artifactId;
    }

    private static ArtifactResponse ReadDraftResponse(SqlDataReader reader)
    {
        var artifactId = reader.GetGuid(0);
        var revision = reader.GetInt32(1);
        var status = reader.GetString(2);
        var json = ReadJson(reader, 3);
        int? version = reader.IsDBNull(4) ? null : reader.GetInt32(4);
        return new(ToId(artifactId), revision, status.ToLowerInvariant(), DeserializeDefinition(json), version);
    }

    private static ArtifactResponse DraftResponse(string id, ArtifactAccess access) =>
        new(id, access.Revision, access.Status.ToLowerInvariant(), DeserializeDefinition(access.DraftJson), access.PublishedVersion);

    private static ArtifactDefinition DeserializeDefinition(string json) =>
        JsonSerializer.Deserialize<ArtifactDefinition>(json, ContractJson.CreateOptions()) ?? throw MetadataUnavailable();

    private static string ReadJson(SqlDataReader reader, int ordinal)
    {
        if (reader.GetChars(ordinal, 0, null, 0, 0) > MaxArtifactBytes / 2) throw MetadataUnavailable();
        return reader.GetString(ordinal);
    }

    private static void CheckRevision(int actualRevision, int expectedRevision)
    {
        if (actualRevision != expectedRevision || actualRevision == int.MaxValue) throw RevisionConflict();
    }

    private static Guid ParseId(string id)
    {
        Validation.Id(id);
        if (!id.StartsWith("a-", StringComparison.Ordinal) || !Guid.TryParseExact(id.AsSpan(2), "N", out var artifactId))
            throw NotFound();
        return artifactId;
    }

    private static string ToId(Guid id) => "a-" + id.ToString("N");
}
