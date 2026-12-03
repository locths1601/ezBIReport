using System.Text.Json.Serialization;

namespace Reporting.Contracts;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ApprovedViewSummary(string Id, string Name);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DiscoveredField(string Id, string Label, string DataType, bool Nullable);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ApprovedViewDetails(string Id, string Name, IReadOnlyList<DiscoveredField> Fields,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ApprovedViewParameter>? Parameters = null);
/// <summary>ADR-024: a procedure approval's parameter and its fixed (default) value.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ApprovedViewParameter(string Name, string DataType, string Value);
/// <summary>ADR-024: a parameter that viewers of the published dataset may change.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DraftParameterInput(string Name, string Label);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DraftFieldInput(string SourceFieldId, string Id, string Label, string Role, IReadOnlyList<string> AllowedAggregations, bool Filterable, bool Sortable);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DatasetDraftWrite(string DatasetId, string ApprovedViewId, string Name, string Description, string Grain, IReadOnlyList<DraftFieldInput> Fields,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<DraftParameterInput>? Parameters = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record CreateDatasetDraftRequest(DatasetDraftWrite Draft);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SaveDatasetDraftRequest(int ExpectedRevision, DatasetDraftWrite Draft);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ValidateDatasetDraftRequest(int ExpectedRevision);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record PublishDatasetDraftRequest(int ExpectedRevision);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DatasetDraftResponse(string Id, int Revision, string Status, int? PublishedVersion, DatasetDraftWrite Draft);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ExcelImportFieldSelection(string SourceFieldId, string DataType);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ExcelImportPreviewResponse(string Sha256, IReadOnlyList<string> Sheets, string? SheetName, int HeaderRow, long? RowCount, IReadOnlyList<DiscoveredField> Fields, IReadOnlyList<string[]> SampleRows);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ExcelImportResponse(string SnapshotId, int SnapshotVersion, string Sha256, string SchemaHash, long RowCount, string SheetName, DateTimeOffset ImportedAt, ApprovedViewDetails ApprovedView);

// ADR-021: data source catalog. Secret values and connection strings never cross the API;
// the register request carries only an alias and server-assigned secret references.
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
/// <summary>ADR-031: <c>YourAccess</c> is the caller's access: <c>use</c>, <c>manage</c> (this source) or <c>all</c> (every source).</summary>
public sealed record DataSourceSummary(string Alias, string Kind, string ServerName, string DatabaseName, bool Enabled, string Credential, bool ExcelImportConfigured, int ApprovedViewCount, int DatasetCount,
    string? DisplayName, string? Description, DataSourceLastTest? LastTest, string YourAccess);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceLastTest(string Status, DateTimeOffset TestedAt);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceDataset(string DatasetId, string Name, string Status, int? PublishedVersion, string? DraftId);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
/// <summary>ADR-023: <c>ObjectType</c> is <c>view</c>, <c>table</c> or <c>procedure</c>.</summary>
public sealed record DataSourceView(string Id, string Name, string SchemaName, string ObjectName, string ObjectType, string Origin, IReadOnlyList<DataSourceDataset> Datasets);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceDetails(DataSourceSummary Source, IReadOnlyList<DataSourceView> Views);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record SourceSecretReference(string Reference, string Kind, bool InUse);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RegisterDataSourceRequest(
    string Alias,
    string SecretReference,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ImportSecretReference = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? DisplayName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Description = null);
/// <summary>ADR-031: omitted fields stay unchanged; an empty display name or description clears it. Alias, server and database never change.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record UpdateDataSourceRequest(
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] bool? Enabled = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? DisplayName = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Description = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? SecretReference = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ImportSecretReference = null);
// ADR-031: per-source access for DRP users. Access is "use" or "manage".
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourcePerson(string UserId, string LoginName, string DisplayName);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceGrant(string UserId, string LoginName, string DisplayName, string Access);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceAccess(IReadOnlyList<DataSourceGrant> Grants, IReadOnlyList<DataSourcePerson> AllSources, IReadOnlyList<DataSourcePerson> Candidates,
    IReadOnlyList<DataSourceGroupGrant> Groups);
/// <summary>ADR-031: a group's access to a source; changed on the Groups page.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceGroupGrant(string GroupId, string Name, string Access);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceGrantWrite(string UserId, string Access);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record UpdateDataSourceAccessRequest(IReadOnlyList<DataSourceGrantWrite> Grants);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceActivity(DateTimeOffset OccurredAt, string Action, string? Actor, string? Detail);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record DataSourceTestResult(string Status, DateTimeOffset CheckedAt, string Message);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ViewCandidate(
    string SchemaName,
    string ObjectName,
    string ObjectType,
    int ColumnCount,
    bool Approved,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ProcedureParameterInfo>? Parameters = null);
/// <summary>A stored procedure parameter as listed for approval: name (with <c>@</c>) and logical data type.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ProcedureParameterInfo(string Name, string DataType);
/// <summary>A fixed value for a stored procedure parameter, sent as text and parsed by its SQL type on the server.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ProcedureArgument(string Name, string Value);
/// <summary>ADR-035 D1: rename an approved object; a procedure's defaults only while no dataset uses it.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record UpdateApprovedViewRequest(
    string Name,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ProcedureArgument>? Parameters = null);
/// <summary>ADR-035 D2: a dataset that keeps an approved object from being removed.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ApprovedViewDependantDataset(string DatasetId, string Name, bool Published);
/// <summary>ADR-035 D2: what stops an approved object from being removed. Empty means it can be.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ApprovedViewDependants(IReadOnlyList<ApprovedViewDependantDataset> Datasets, int ExcelSnapshotCount);
/// <summary>Searches the objects a source offers for approval: one type and part of the schema.object name.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ViewCandidateSearchRequest(
    string ObjectType,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Search = null);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RegisterApprovedViewRequest(
    string SchemaName,
    string ObjectName,
    string Name,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? ObjectType = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] IReadOnlyList<ProcedureArgument>? Parameters = null);
