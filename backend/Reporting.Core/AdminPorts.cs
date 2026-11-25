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
    Task<DataSourceSummary> SetEnabledAsync(RequestContext context, string alias, UpdateDataSourceRequest request, CancellationToken cancellationToken);
    Task<IReadOnlyList<ViewCandidate>> ListViewCandidatesAsync(RequestContext context, string alias, CancellationToken cancellationToken);
    Task<ApprovedViewSummary> RegisterViewAsync(RequestContext context, string alias, RegisterApprovedViewRequest request, CancellationToken cancellationToken);
}
