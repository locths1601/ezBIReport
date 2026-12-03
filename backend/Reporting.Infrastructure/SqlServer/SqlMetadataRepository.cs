using System.Data;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Data.SqlClient;
using Reporting.Contracts;
using Reporting.Core;

namespace Reporting.Infrastructure.SqlServer;

public sealed class SqlMetadataRepository(SqlMetadataConnectionFactory factory) : IDatasetCatalog, ISqlMembershipRepository, IDatasetSourceRepository
{
    private const int SchemaVersion = 18;
    private const string ActiveMembership = """
        FROM drp.Memberships m
        JOIN drp.Tenants t ON t.TenantId=m.TenantId AND t.IsEnabled=1
        JOIN drp.Applications a ON a.AppId=m.AppId AND a.IsEnabled=1
        JOIN drp.ApplicationTenants atn ON atn.TenantId=m.TenantId AND atn.AppId=m.AppId AND atn.IsEnabled=1
        WHERE m.TenantId=@TenantId AND m.AppId=@AppId AND m.Issuer=@Issuer AND m.Subject=@Subject AND m.IsEnabled=1
          AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
          AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
        """;
    private const string CatalogJoins = """
        FROM drp.DatasetVersions v
        JOIN drp.Datasets d ON d.TenantId=v.TenantId AND d.DatasetId=v.DatasetId AND d.IsEnabled=1
        JOIN drp.TenantDataSources s ON s.TenantId=v.TenantId AND s.Alias=v.SourceAlias AND s.IsEnabled=1
        JOIN drp.EffectiveDatasetGrants g ON g.TenantId=v.TenantId AND g.DatasetId=v.DatasetId AND g.AppId=@AppId AND g.CanRead=1
        JOIN drp.Memberships m ON m.TenantId=g.TenantId AND m.AppId=g.AppId AND m.MembershipId=g.MembershipId AND m.IsEnabled=1
        LEFT JOIN drp.PublishedDatasetValidations pv ON pv.TenantId=v.TenantId AND pv.DatasetId=v.DatasetId AND pv.Version=v.Version
        LEFT JOIN drp.ApprovedViews pav ON pav.TenantId=pv.TenantId AND pav.AppId=pv.AppId AND pav.ApprovedViewId=pv.ApprovedViewId
        JOIN drp.Tenants t ON t.TenantId=v.TenantId AND t.IsEnabled=1
        JOIN drp.Applications a ON a.AppId=m.AppId AND a.IsEnabled=1
        JOIN drp.ApplicationTenants atn ON atn.TenantId=m.TenantId AND atn.AppId=m.AppId AND atn.IsEnabled=1
        WHERE v.TenantId=@TenantId AND m.Issuer=@Issuer AND m.Subject=@Subject
          AND NOT EXISTS (
            SELECT 1 FROM drp.PublishedDatasetValidations pv
            LEFT JOIN drp.ApprovedViews av ON av.TenantId=pv.TenantId AND av.AppId=pv.AppId AND av.ApprovedViewId=pv.ApprovedViewId
            WHERE pv.TenantId=v.TenantId AND pv.DatasetId=v.DatasetId AND pv.Version=v.Version
              AND (av.ApprovedViewId IS NULL OR av.IsEnabled=0))
          AND DATALENGTH(m.TenantId)=DATALENGTH(@TenantId) AND DATALENGTH(m.AppId)=DATALENGTH(@AppId)
          AND DATALENGTH(m.Issuer)=DATALENGTH(@Issuer) AND DATALENGTH(m.Subject)=DATALENGTH(@Subject)
        """;
    private static PlatformException MetadataFailure() => new(503, "metadata_unavailable", "Reporting metadata is unavailable.");
    private static PlatformException NotFound() => new(404, "not_found", "Resource not found.");
    private static bool Text(string? value, int max) => !string.IsNullOrWhiteSpace(value) && value.Length <= max && value == value.Trim() && !value.Any(char.IsControl);
    private static void ValidateIdentity(string issuer, string subject, string tenant, string app)
    {
        if (!Text(issuer, 256) || !Text(subject, 256) || !Text(tenant, 64) || !Text(app, 64)) throw new PlatformException(403, "forbidden", "Access denied.");
    }
    private static void ValidateDatasetId(string id, int? version)
    {
        if (!Text(id, 200) || version is <= 0) throw NotFound();
    }
    private SqlCommand Command(SqlConnection connection, string sql, string issuer, string subject, string tenant, string app)
    {
        ValidateIdentity(issuer, subject, tenant, app);
        var command = new SqlCommand(sql, connection) { CommandTimeout = factory.CommandTimeoutSeconds };
        command.Parameters.Add("@TenantId", SqlDbType.NVarChar, 64).Value = tenant;
        command.Parameters.Add("@AppId", SqlDbType.NVarChar, 64).Value = app;
        command.Parameters.Add("@Issuer", SqlDbType.NVarChar, 256).Value = issuer;
        command.Parameters.Add("@Subject", SqlDbType.NVarChar, 256).Value = subject;
        return command;
    }

    public async Task<RequestContext> ResolveAsync(string issuer, string subject, string tenantId, string appId, CancellationToken cancellationToken)
    {
        ValidateIdentity(issuer, subject, tenantId, appId);
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            var sql = "SELECT TOP (2) m.MembershipId " + ActiveMembership;
            await using var command = Command(connection, sql, issuer, subject, tenantId, appId);
            Guid membership;
            await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
            {
                if (!await reader.ReadAsync(cancellationToken)) throw new PlatformException(403, "forbidden", "Access denied.");
                membership = reader.GetGuid(0);
                if (await reader.ReadAsync(cancellationToken)) throw new PlatformException(403, "forbidden", "Access denied.");
            }
            command.CommandText = """
                SELECT TOP (1001) g.DatasetId,g.CanRead,g.CanQuery
                FROM drp.EffectiveDatasetGrants g JOIN drp.Datasets d ON d.TenantId=g.TenantId AND d.DatasetId=g.DatasetId AND d.IsEnabled=1
                WHERE g.TenantId=@TenantId AND g.AppId=@AppId AND g.MembershipId=@MembershipId ORDER BY g.DatasetId
                """;
            command.Parameters.Add("@MembershipId", SqlDbType.UniqueIdentifier).Value = membership;
            await using var grantsReader = await command.ExecuteReaderAsync(cancellationToken);
            var grants = new List<ResourceGrant>();
            while (await grantsReader.ReadAsync(cancellationToken))
            {
                if (grants.Count >= 1000) throw MetadataFailure();
                var actions = new List<string>(); if (grantsReader.GetBoolean(1)) actions.Add("read"); if (grantsReader.GetBoolean(2)) actions.Add("query");
                grants.Add(new("dataset", grantsReader.GetString(0), actions.ToArray()));
            }
            return new(subject, tenantId, appId, issuer, grants.ToArray());
        }
        catch (SqlException) { throw MetadataFailure(); }
    }

    public async Task<IReadOnlyList<DatasetDefinition>> ListDatasetsAsync(RequestContext context, CancellationToken cancellationToken)
    {
        var records = await ReadCatalog(context, null, null, false, cancellationToken);
        return records.Select(r => r.Definition).ToArray();
    }
    public async Task<DatasetDefinition> GetDatasetAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken)
    {
        ValidateDatasetId(datasetId, version);
        var records = await ReadCatalog(context, datasetId, version, false, cancellationToken);
        return records.SingleOrDefault()?.Definition ?? throw NotFound();
    }
    public async Task<DatasetSource> GetSourceAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken)
    {
        ValidateDatasetId(datasetId, version);
        var records = await ReadCatalog(context, datasetId, version, true, cancellationToken);
        return records.SingleOrDefault()?.Source ?? throw NotFound();
    }
    private sealed record CatalogRecord(DatasetDefinition Definition, DatasetSource Source);
    private async Task<IReadOnlyList<CatalogRecord>> ReadCatalog(RequestContext context, string? datasetId, int? version, bool requireQuery, CancellationToken cancellationToken)
    {
        ValidateIdentity(context.Issuer, context.UserId, context.TenantId, context.AppId);
        try
        {
            await using var connection = await factory.OpenAsync(cancellationToken);
            var sql = """
                SELECT TOP (1001) v.DatasetId,v.Version,v.DefinitionJson,v.SourceAlias,s.SecretReference,s.ServerName,s.DatabaseName,v.SchemaName,v.ObjectName,v.ColumnMappingsJson,pv.AppId,pv.ApprovedViewId,pv.SchemaHash,pav.ObjectKind,pav.ProcedureParametersJson,pav.ProcedureResultJson
                """ + "\n" + CatalogJoins;
            sql += datasetId is null ? "" : " AND v.DatasetId=@DatasetId AND DATALENGTH(v.DatasetId)=DATALENGTH(@DatasetId)";
            sql += version.HasValue
                ? " AND v.Version=@Version AND v.Status IN(N'Published',N'Deprecated')"
                : " AND v.Status=N'Published' AND v.Version=(SELECT MAX(latest.Version) FROM drp.DatasetVersions latest WHERE latest.TenantId=v.TenantId AND latest.DatasetId=v.DatasetId AND latest.Status=N'Published')";
            if (requireQuery) sql += " AND g.CanQuery=1";
            sql += " ORDER BY v.DatasetId";
            await using var command = Command(connection, sql, context.Issuer, context.UserId, context.TenantId, context.AppId);
            if (datasetId is not null) command.Parameters.Add("@DatasetId", SqlDbType.NVarChar, 200).Value = datasetId;
            if (version.HasValue) command.Parameters.Add("@Version", SqlDbType.Int).Value = version.Value;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            var result = new List<CatalogRecord>();
            while (await reader.ReadAsync(cancellationToken))
            {
                if (result.Count >= 1000) throw MetadataFailure();
                var id = reader.GetString(0); var v = reader.GetInt32(1);
                if (datasetId is not null && !string.Equals(datasetId, id, StringComparison.Ordinal)) throw MetadataFailure();
                var definition = ParseDefinition(ReadJson(reader, 2), id, v);
                var mapping = ParseMappings(ReadJson(reader, 9), definition);
                var alias = reader.GetString(3); var secret = reader.GetString(4); var server = reader.GetString(5); var database = reader.GetString(6); var schema = reader.GetString(7); var obj = reader.GetString(8);
                if (!Text(alias, 64) || !Text(secret, 200) || !Text(server, 256) || !Text(database, 128) || !Text(schema, 128) || !Text(obj, 128)) throw MetadataFailure();
                string? evidenceApp = null;
                Guid? approvedViewId = null;
                byte[]? schemaHash = null;
                var hasApp = !reader.IsDBNull(10);
                var hasView = !reader.IsDBNull(11);
                var hasHash = !reader.IsDBNull(12);
                if (hasApp != hasView || hasView != hasHash) throw MetadataFailure();
                if (hasApp)
                {
                    evidenceApp = reader.GetString(10);
                    approvedViewId = reader.GetGuid(11);
                    schemaHash = (byte[])reader.GetValue(12);
                    if (!Text(evidenceApp, 64) || !string.Equals(evidenceApp, context.AppId, StringComparison.Ordinal) || schemaHash.Length != 32) throw MetadataFailure();
                }
                var (objectType, arguments) = SqlProcedureSource.ReadMetadata(reader.IsDBNull(13) ? null : reader.GetString(13), reader.IsDBNull(14) ? null : reader.GetString(14));
                var captured = SqlProcedureSource.ReadCapturedColumns(objectType, reader.IsDBNull(15) ? null : reader.GetString(15));
                result.Add(new(definition, new(context.TenantId, id, v, alias, secret, server, database, schema, obj, mapping, evidenceApp, approvedViewId, schemaHash,
                    ObjectType: objectType, ProcedureArguments: arguments, CapturedColumns: captured)));
            }
            return result;
        }
        catch (Exception e) when (e is SqlException or JsonException or InvalidOperationException or ArgumentException or OverflowException) { throw MetadataFailure(); }
    }
    private static string ReadJson(SqlDataReader reader, int ordinal)
    {
        if (reader.GetChars(ordinal, 0, null, 0, 0) > 1048576) throw MetadataFailure();
        return reader.GetString(ordinal);
    }
    private static void UniqueProperties(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in element.EnumerateObject()) { if (!names.Add(property.Name)) throw MetadataFailure(); UniqueProperties(property.Value); }
        }
        else if (element.ValueKind == JsonValueKind.Array) foreach (var value in element.EnumerateArray()) UniqueProperties(value);
    }
    private static DatasetDefinition ParseDefinition(string json, string id, int version)
    {
        using var document = JsonDocument.Parse(json, new() { MaxDepth = 32 }); UniqueProperties(document.RootElement);
        var definition = JsonSerializer.Deserialize<DatasetDefinition>(json, ContractJson.CreateOptions());
        if (definition is null || definition.SchemaVersion != 1 || definition.Id != id || definition.Version != version || !Text(definition.Name, 200) || !Text(definition.Grain, 200) || definition.Description is null || definition.Description.Length > 4000 || definition.Fields is null || definition.Fields.Count is < 1 or > SqlDatasetSchemaInspector.MaxColumns) throw MetadataFailure();
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var field in definition.Fields)
        {
            if (field is null || !Text(field.Id, 200) || !ids.Add(field.Id) || !Text(field.Label, 200) || field.DataType is not ("string" or "decimal" or "integer" or "date") || field.Role is not ("dimension" or "measure") || field.AllowedAggregations is null || field.AllowedAggregations.Count > 5 || field.AllowedAggregations.Distinct().Count() != field.AllowedAggregations.Count) throw MetadataFailure();
            if (field.AllowedAggregations.Any(aggregation => aggregation is null || (field.DataType is "decimal" or "integer" ? !new[] { "sum", "avg", "min", "max", "count", "countDistinct" }.Contains(aggregation) : aggregation is not ("count" or "countDistinct")))) throw MetadataFailure();
        }
        return definition;
    }
    private static IReadOnlyDictionary<string, string> ParseMappings(string json, DatasetDefinition definition)
    {
        using var document = JsonDocument.Parse(json, new() { MaxDepth = 4 }); UniqueProperties(document.RootElement);
        var mapping = JsonSerializer.Deserialize<Dictionary<string, string>>(json, ContractJson.CreateOptions());
        if (mapping is null || mapping.Count != definition.Fields.Count || definition.Fields.Any(f => !mapping.TryGetValue(f.Id, out var column) || !Text(column, 128))) throw MetadataFailure();
        return mapping;
    }

    public async Task ValidateSchemaAsync(CancellationToken cancellationToken)
    {
        try
        {
            var scriptHashes = new List<byte[]>();
            for (var version = 1; version <= SchemaVersion; version++)
            {
                await using var resource = typeof(SqlMetadataRepository).Assembly.GetManifestResourceStream($"DRP.Metadata.{version:000}.sql") ?? throw MetadataFailure();
                scriptHashes.Add(await SHA256.HashDataAsync(resource, cancellationToken));
            }
            await using var connection = await factory.OpenAsync(cancellationToken);
            await using var command = new SqlCommand("SELECT Version,ScriptChecksum,SchemaChecksum FROM drp.SchemaMigrations ORDER BY Version", connection) { CommandTimeout = factory.CommandTimeoutSeconds };
            byte[]? expectedSchema = null;
            var current = 0;
            await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    current++;
                    if (current > SchemaVersion || reader.GetInt32(0) != current || reader.GetValue(1) is not byte[] scriptHash || !CryptographicOperations.FixedTimeEquals(scriptHashes[current - 1], scriptHash) || reader.GetValue(2) is not byte[] schemaHash || schemaHash.Length != 32) throw MetadataFailure();
                    expectedSchema = schemaHash;
                }
            }
            if (current != SchemaVersion || expectedSchema is null) throw MetadataFailure();
            await using var fingerprintResource = typeof(SqlMetadataRepository).Assembly.GetManifestResourceStream("DRP.Metadata.Fingerprint.002.sql") ?? throw MetadataFailure();
            using var sqlReader = new StreamReader(fingerprintResource, Encoding.UTF8);
            command.CommandText = await sqlReader.ReadToEndAsync(cancellationToken);
            using var fingerprint = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            await using (var reader = await command.ExecuteReaderAsync(cancellationToken))
                while (await reader.ReadAsync(cancellationToken)) fingerprint.AppendData(Encoding.UTF8.GetBytes(reader.GetString(0) + "\n"));
            if (!CryptographicOperations.FixedTimeEquals(expectedSchema, fingerprint.GetHashAndReset())) throw MetadataFailure();
        }
        catch (Exception e) when (e is SqlException or InvalidOperationException or ArgumentException or InvalidCastException) { throw MetadataFailure(); }
    }
    public override string ToString() => nameof(SqlMetadataRepository);
}
