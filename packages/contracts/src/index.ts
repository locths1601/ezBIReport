/** ADR-034: what a permanent delete would take with it. Names and counts only; never report data. */
export interface DeleteDependantArtifact { id: string; name: string; kind: 'report' | 'dashboard'; published: boolean }
export interface DeleteDependants { artifacts: DeleteDependantArtifact[]; publicLinkCount: number; publishedArtifactCount: number }

export type Scalar = string | number | boolean | null;
export type DataType = 'string' | 'decimal' | 'integer' | 'date';
export type Aggregation = 'sum' | 'avg' | 'min' | 'max' | 'count' | 'countDistinct';
export type TimeGrain = 'year' | 'quarter' | 'month' | 'week' | 'day';
export interface DatasetField { id: string; label: string; dataType: DataType; role: 'dimension' | 'measure'; allowedAggregations: Aggregation[]; filterable: boolean; sortable: boolean }
/** ADR-024: a procedure parameter viewers may change; `defaultValue` is used when they do not. Dates are yyyy-MM-dd. */
export interface DatasetParameter { name: string; label: string; dataType: DataType; defaultValue: string }
/** ADR-024: a value a viewer chose for a dataset parameter. */
export interface ParameterValue { name: string; value: string }
export interface DatasetDefinition { schemaVersion: 1; id: string; version: number; name: string; description: string; grain: string; fields: DatasetField[]; parameters?: DatasetParameter[] }
export interface QueryMeasure { field: string; aggregation: Aggregation; alias?: string }
export interface QueryFilter { field: string; op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'isNull'; value?: Scalar | Scalar[] }
export interface QuerySort { field: string; direction: 'asc' | 'desc' }
/** ADR-019: keep the `n` result rows with the highest (`top`) or lowest (`bottom`) value of a measure output. */
export interface QueryTopN { by: string; n: number; direction: 'top' | 'bottom' }
export interface QueryRequest {
  schemaVersion: 1; datasetId: string; dimensions: string[]; measures: QueryMeasure[]; filters: QueryFilter[]; sort: QuerySort[]; limit: number;
  /** ADR-019: group a selected date dimension by period. */
  timeGrains?: Record<string, TimeGrain>;
  topN?: QueryTopN;
  /** ADR-024: values for the dataset's viewer parameters; never stored in an artifact. */
  parameters?: ParameterValue[];
  /**
   * ADR-037: on a stored-procedure dataset, `use` answers from a result cached for up to 10 minutes (or builds one)
   * and `refresh` builds a new one. Honoured by `POST /v1/query` only; never stored in an artifact.
   */
  sourceCache?: SourceCacheMode;
}
export type SourceCacheMode = 'use' | 'refresh';
export interface QueryColumn { id: string; label: string; dataType: DataType }
export interface QueryResult {
  columns: QueryColumn[]; rows: Record<string, Scalar>[]; hasMore: boolean;
  /** ADR-037: ISO date-time the stored procedure ran, when the result came from the design-time cache. */
  dataAsOf?: string;
}
export interface ApiError { code: string; message: string; correlationId: string }
export interface ReportPage { size: 'A4'; orientation: 'portrait' | 'landscape' }
export interface ReportComponent { id: string; type: 'table'; query: QueryRequest }
export interface ReportMargins { topMm: number; rightMm: number; bottomMm: number; leftMm: number }
/** ADR-036: report v2 paper sizes. `custom` carries `widthMm` / `heightMm`. */
export type ReportPaperSize = 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'custom';
export interface ReportPageV2 extends Omit<ReportPage, 'size'> {
  size: ReportPaperSize;
  /** Only with `size: 'custom'`; 100–600 mm, portrait sense (landscape swaps width and height). */
  widthMm?: number;
  heightMm?: number;
  marginsMm: ReportMargins;
  header: string;
  footer: string;
  showPageNumber: boolean;
}
export interface ReportGrouping { field: string; showSubtotals: boolean; showGrandTotal: boolean }
export type ReportCurrencyCode = 'USD' | 'EUR' | 'GBP' | 'VND' | 'JPY' | 'CAD' | 'AUD' | 'CHF' | 'CNY' | 'INR';
export interface ReportColumnFormat {
  columnId: string;
  format: 'number' | 'currency' | 'date';
  decimalPlaces?: number;
  currencyCode?: ReportCurrencyCode;
}
export interface WidgetLayout { x: number; y: number; w: number; h: number }
export interface WidgetOptions {
  colorTheme?: string;
  primaryColor?: string;
  showLegend?: boolean;
  legendPosition?: 'top' | 'bottom' | 'left' | 'right';
  showDataLabels?: boolean;
  /** Dashboard v2 only. */
  showTitle?: boolean;
  showGridlines?: boolean;
  xAxisTitle?: string;
  yAxisTitle?: string;
  gaugeMax?: number;
  gaugeTarget?: number;
}
export type DashboardV1VisualType = 'kpi' | 'table' | 'bar' | 'line' | 'pie';
export type DashboardVisualType = DashboardV1VisualType | 'card' | 'matrix' | 'column' | 'stackedBar' | 'stackedColumn' | 'percentStackedColumn'
  | 'area' | 'stackedArea' | 'combo' | 'donut' | 'scatter' | 'treemap' | 'funnel' | 'gauge' | 'slicer';
/** Dashboard v2 field wells: query output ids (dimension field ids, measure output ids) per well. */
export interface WidgetEncoding {
  category?: string[];
  series?: string;
  values?: string[];
  secondaryValues?: string[];
  tooltips?: string[];
  size?: string;
  /** ADR-019: drill hierarchy; level 0 is the category as saved. */
  drillLevels?: DrillLevel[];
}
export interface DrillLevel { field: string; timeGrain?: TimeGrain }
/** A dashboard widget as the SDK edits it. Dashboard v1 widgets have no `title` or `encoding`. */
export interface DashboardWidget {
  id: string;
  type: DashboardVisualType;
  title?: string;
  query: QueryRequest;
  encoding?: WidgetEncoding;
  layout: WidgetLayout;
  options?: WidgetOptions;
}
export interface DashboardWidgetV1 extends Omit<DashboardWidget, 'type' | 'title' | 'encoding'> { type: DashboardV1VisualType }
export interface DashboardWidgetV2 extends DashboardWidget { encoding: WidgetEncoding }
export interface DashboardPage { id: string; name: string; widgets: DashboardWidgetV2[]; filters?: QueryFilter[] }
export type ArtifactDefinition =
  | { schemaVersion: 1; kind: 'report'; name: string; page: ReportPage; components: ReportComponent[] }
  | { schemaVersion: 2; kind: 'report'; name: string; page: ReportPageV2; components: ReportComponent[]; grouping?: ReportGrouping; formats: ReportColumnFormat[] }
  | { schemaVersion: 1; kind: 'dashboard'; name: string; widgets: DashboardWidgetV1[] }
  | { schemaVersion: 2; kind: 'dashboard'; name: string; pages: DashboardPage[]; filters?: QueryFilter[] };
export interface ArtifactResponse { id: string; revision: number; status: 'draft' | 'published'; definition: ArtifactDefinition; publishedVersion: number | null }
export interface CreateArtifactRequest { definition: ArtifactDefinition }
export interface SaveArtifactRequest { expectedRevision: number; definition: ArtifactDefinition }
export interface PublishArtifactRequest { expectedRevision: number }
export interface ExecuteArtifactRequest { componentId: string; expectedPublishedVersion: number; filters?: QueryFilter[]; parameters?: ParameterValue[] }
export type ExportFormat = 'pdf' | 'xlsx';
/** ADR-025: one page slice of a dashboard as the browser drew it (base64 JPEG). */
export interface ExportSnapshotPage { image: string; width: number; height: number }
/** ADR-025: what the viewer is looking at; the snapshot is for dashboard PDFs only. */
export interface ExportOptions { parameters?: ParameterValue[]; filters?: QueryFilter[]; pageId?: string; snapshot?: ExportSnapshotPage[] }
export interface ExportArtifactRequest extends ExportOptions { format: ExportFormat; expectedPublishedVersion: number }
export type { ApprovedViewSummary, DiscoveredField, ApprovedViewDetails, DraftFieldInput, DatasetDraftWrite, CreateDatasetDraftRequest, SaveDatasetDraftRequest, ValidateDatasetDraftRequest, PublishDatasetDraftRequest, DatasetDraftResponse, ExcelImportFieldSelection, ExcelImportPreviewResponse, ExcelImportResponse, DataSourceKind, DataSourceCredential, DataSourceSummary, DataSourceDataset, DataSourceView, DataSourceDetails, SourceSecretReference, RegisterDataSourceRequest, UpdateDataSourceRequest, DataSourceTestResult, DataSourceAccessLevel, DataSourceLastTest, DataSourceGrantAccess, DataSourcePerson, DataSourceGrant, DataSourceAccess, DataSourceGroupGrant, UpdateDataSourceAccessRequest, DataSourceActivity, ViewCandidate, ViewCandidateSearchRequest, RegisterApprovedViewRequest, UpdateApprovedViewRequest, ApprovedViewDependants, ApprovedViewDependantDataset, SourceObjectType, ProcedureParameterInfo, ProcedureArgument, ApprovedViewParameter, DraftParameterInput } from './admin';
export type { AuthLoginRequest, AuthUser, AuthWorkspace, AuthSession, AuthTokenRequest, AuthToken, AuthChangePasswordRequest, AdminAuthorRights, AdminDatasetGrant, AdminArtifactGrant, AdminUser, AdminCreateUserRequest, AdminUpdateUserRequest, AdminCreatedUser, AdminTemporaryPassword, AdminAccessCatalog, Role, AdminUserGroupRef, AdminEffectiveAccess, AdminGroupMember, AdminSourceGrant, AdminGroup, AdminGroupWrite, ApiClientScope, AdminApiClient, AdminCreateApiClientRequest, AdminUpdateApiClientRequest, AdminCreatedApiClient, AdminApiClientSecret, OAuthTokenResponse, EmbedLockedFilter, EmbedTokenRequest, EmbedTokenResponse, EmbedSettings, PublicLinkState, AdminPublicLink, AdminCreatePublicLinkRequest, AdminCreatedPublicLink, PublicSessionRequest, PublicSession, AuthPlatformToken, PlatformApplication, PlatformWorkspaceCounts, PlatformWorkspace, PlatformWorkspaceList, PlatformFirstAdmin, PlatformCreateWorkspaceRequest, PlatformWorkspaceAdmin, PlatformCreatedWorkspace, PlatformUpdateWorkspaceRequest, LoginNameRequest, PlatformAccount, PlatformUpdateAccountRequest } from './identity';
export { API_CLIENT_SCOPES, ROLES } from './identity';
