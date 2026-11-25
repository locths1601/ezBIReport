using System.Data.Common;
using Reporting.Contracts;

namespace Reporting.Core;

/// <summary>Authenticated catalog access; physical bindings never cross the API.</summary>
public interface IDatasetCatalog
{
    Task<IReadOnlyList<DatasetDefinition>> ListDatasetsAsync(RequestContext context, CancellationToken cancellationToken);
    Task<DatasetDefinition> GetDatasetAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken);
}

public interface ISqlMembershipRepository
{
    Task<RequestContext> ResolveAsync(string issuer, string subject, string tenantId, string appId, CancellationToken cancellationToken);
}

/// <summary>Internal approved metadata only. Never serialize this through HTTP.</summary>
public sealed record DatasetSource(
    string TenantId, string DatasetId, int DatasetVersion, string SourceAlias,
    string SecretReference, string ServerName, string DatabaseName,
    string SchemaName, string ObjectName, IReadOnlyDictionary<string, string> ColumnMappings,
    string? AppId = null, Guid? ApprovedViewId = null, byte[]? PublishedSchemaHash = null,
    string? ImportSecretReference = null,
    string ObjectType = SourceObjectTypes.View,
    IReadOnlyList<ProcedureArgument>? ProcedureArguments = null,
    IReadOnlyList<DatasetSourceColumn>? CapturedColumns = null);

public interface IDatasetSourceRepository
{
    Task<DatasetSource> GetSourceAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken);
}

public sealed record DatasetSourceColumn(int Ordinal, string Id, string Name, string SqlType, string DataType, short MaxLength, byte Precision, byte Scale, bool Nullable);
/// <summary>A stored procedure parameter read from <c>sys.parameters</c> (ADR-023).</summary>
public sealed record DatasetSourceParameter(string Name, string SqlType, string DataType, short MaxLength, byte Precision, byte Scale);
/// <summary>
/// Result of inspecting a source object. <c>ResultCaptured</c> is true when the procedure's column shape was
/// captured by running it once at approval (rolled back), because SQL Server could not describe its result.
/// </summary>
public sealed record DatasetSourceInspection(int ObjectId, string Definition, IReadOnlyList<DatasetSourceColumn> Columns, IReadOnlyList<DatasetSourceParameter>? Parameters = null, bool ResultCaptured = false);

public interface IQueryExecutor
{
    Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, CancellationToken cancellationToken);
    Task<QueryResult> ExecuteAsync(RequestContext context, QueryRequest request, int datasetVersion, CancellationToken cancellationToken);
}

public interface IConnectionSecretProvider
{
    ValueTask<string> ResolveAsync(string secretReference, CancellationToken cancellationToken);
}

/// <summary>The caller owns/disposes the returned connection. No connection is shared across requests.</summary>
public interface ITenantConnectionFactory
{
    Task<DbConnection> OpenAsync(RequestContext context, string datasetId, int? version, CancellationToken cancellationToken);
}
