using Reporting.Contracts;

namespace Reporting.Core;

public interface IAdminDatasetService
{
    Task<IReadOnlyList<ApprovedViewSummary>> ListViewsAsync(RequestContext context, CancellationToken cancellationToken);
    Task<ApprovedViewDetails> GetViewAsync(RequestContext context, string id, CancellationToken cancellationToken);
    Task<IReadOnlyList<DatasetDraftResponse>> ListDraftsAsync(RequestContext context, CancellationToken cancellationToken);
    Task<DatasetDraftResponse> GetDraftAsync(RequestContext context, string id, CancellationToken cancellationToken);
    Task<DatasetDraftResponse> CreateDraftAsync(RequestContext context, CreateDatasetDraftRequest request, CancellationToken cancellationToken);
    Task<DatasetDraftResponse> SaveDraftAsync(RequestContext context, string id, SaveDatasetDraftRequest request, CancellationToken cancellationToken);
    Task<DatasetDraftResponse> ValidateDraftAsync(RequestContext context, string id, ValidateDatasetDraftRequest request, CancellationToken cancellationToken);
    Task<DatasetDraftResponse> PublishDraftAsync(RequestContext context, string id, PublishDatasetDraftRequest request, CancellationToken cancellationToken);
    /// <summary>
    /// ADR-034 D3: the reports, dashboards and public links deleting this dataset would take with it. Keyed by the
    /// logical dataset id (<c>hr.turnover</c>), because a delete removes every version, not one draft.
    /// </summary>
    Task<DeleteDependants> GetDeleteDependantsAsync(RequestContext context, string datasetId, CancellationToken cancellationToken);
    /// <summary>
    /// ADR-034: deletes the dataset for good — its drafts, versions, validations, grants and every artifact that
    /// uses it (with those artifacts' public links) — in one transaction, through the dataset author login
    /// (ADR-015). Refuses (403/404) unless the caller may publish datasets or administers the workspace.
    /// </summary>
    Task DeleteDatasetAsync(RequestContext context, string datasetId, CancellationToken cancellationToken);
}

public interface IExcelImportService
{
    Task<ExcelImportPreviewResponse> PreviewAsync(RequestContext context, string approvedViewId, ReadOnlyMemory<byte> content, string? sheetName, int headerRow, CancellationToken cancellationToken);
    Task<ExcelImportResponse> ImportAsync(RequestContext context, string approvedViewId, ReadOnlyMemory<byte> content, string sheetName, int headerRow, string expectedSha256, IReadOnlyList<ExcelImportFieldSelection> fields, CancellationToken cancellationToken);
}

/// <summary>ADR-021: tenant data source catalog. Implementations never return secret values or connection strings.</summary>
public interface IDataSourceAdminService
{
    Task<IReadOnlyList<DataSourceSummary>> ListAsync(RequestContext context, CancellationToken cancellationToken);
    Task<DataSourceDetails> GetAsync(RequestContext context, string alias, CancellationToken cancellationToken);
    Task<DataSourceTestResult> TestAsync(RequestContext context, string alias, CancellationToken cancellationToken);
    Task<IReadOnlyList<SourceSecretReference>> ListSecretReferencesAsync(RequestContext context, CancellationToken cancellationToken);
    Task<DataSourceSummary> RegisterAsync(RequestContext context, RegisterDataSourceRequest request, CancellationToken cancellationToken);
    /// <summary>ADR-031: edit display name, description, credential references or the enabled state; alias and target stay fixed.</summary>
    Task<DataSourceSummary> UpdateAsync(RequestContext context, string alias, UpdateDataSourceRequest request, CancellationToken cancellationToken);
    Task<DataSourceAccess> GetAccessAsync(RequestContext context, string alias, CancellationToken cancellationToken);
    Task<DataSourceAccess> SetAccessAsync(RequestContext context, string alias, UpdateDataSourceAccessRequest request, CancellationToken cancellationToken);
    Task<IReadOnlyList<DataSourceActivity>> ListActivityAsync(RequestContext context, string alias, CancellationToken cancellationToken);
    /// <summary>Objects the approval form offers. With a search (one object type, optional text) the list is cut to <see cref="DataSourceRules.MaxCandidateSearchResults"/> per type.</summary>
    Task<IReadOnlyList<ViewCandidate>> ListViewCandidatesAsync(RequestContext context, string alias, ViewCandidateSearch? search, CancellationToken cancellationToken);
    Task<ApprovedViewSummary> RegisterViewAsync(RequestContext context, string alias, RegisterApprovedViewRequest request, CancellationToken cancellationToken);
    /// <summary>
    /// ADR-035 D1: rename an approved object (always allowed); change a procedure's default values only while no dataset
    /// or Excel snapshot uses it (else 409 <c>approved_view_in_use</c>), re-running approval's result capture.
    /// The same people who may approve on the source; anyone else, or another workspace's object, gets 404.
    /// </summary>
    Task<ApprovedViewSummary> UpdateViewAsync(RequestContext context, string alias, string id, UpdateApprovedViewRequest request, CancellationToken cancellationToken);
    /// <summary>ADR-035 D2: removes an object nothing uses; refuses with 409 <c>approved_view_in_use</c> otherwise. Never cascades.</summary>
    Task DeleteViewAsync(RequestContext context, string alias, string id, CancellationToken cancellationToken);
    /// <summary>ADR-035 D2: the datasets (names only) and the Excel snapshot count that keep an object from being removed.</summary>
    Task<ApprovedViewDependants> GetViewDependantsAsync(RequestContext context, string alias, string id, CancellationToken cancellationToken);
}
