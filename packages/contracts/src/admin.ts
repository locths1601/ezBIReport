import type { Aggregation, DataType } from './index';

export interface ApprovedViewSummary { id: string; name: string }
export interface DiscoveredField { id: string; label: string; dataType: DataType; nullable: boolean }
/** ADR-024: a procedure approval's parameter and its fixed (default) value. */
export interface ApprovedViewParameter { name: string; dataType: DataType; value: string }
export interface ApprovedViewDetails { id: string; name: string; fields: DiscoveredField[]; parameters?: ApprovedViewParameter[] }
/** ADR-024: a parameter viewers of the published dataset may change, with the label they read. */
export interface DraftParameterInput { name: string; label: string }
export interface DraftFieldInput { sourceFieldId: string; id: string; label: string; role: 'dimension' | 'measure'; allowedAggregations: Aggregation[]; filterable: boolean; sortable: boolean }
export interface DatasetDraftWrite { datasetId: string; approvedViewId: string; name: string; description: string; grain: string; fields: DraftFieldInput[]; parameters?: DraftParameterInput[] }
export interface CreateDatasetDraftRequest { draft: DatasetDraftWrite }
export interface SaveDatasetDraftRequest { expectedRevision: number; draft: DatasetDraftWrite }
export interface ValidateDatasetDraftRequest { expectedRevision: number }
export interface PublishDatasetDraftRequest { expectedRevision: number }
export interface DatasetDraftResponse { id: string; revision: number; status: 'Draft' | 'Validated' | 'Published'; publishedVersion: number | null; draft: DatasetDraftWrite }
export interface ExcelImportFieldSelection { sourceFieldId: string; dataType: DataType }
export interface ExcelImportPreviewResponse {
  sha256: string;
  sheets: string[];
  sheetName: string | null;
  headerRow: number;
  rowCount: number | null;
  fields: DiscoveredField[];
  sampleRows: string[][];
}
export interface ExcelImportResponse {
  snapshotId: string;
  snapshotVersion: number;
  sha256: string;
  schemaHash: string;
  rowCount: number;
  sheetName: string;
  importedAt: string;
  approvedView: ApprovedViewDetails;
}

// ADR-021: data source catalog. No secret values, connection strings, server or database input.
export type DataSourceKind = 'sqlServer' | 'developmentFixture';
export type DataSourceCredential = 'configured' | 'missing' | 'notRequired';
export interface DataSourceSummary {
  alias: string;
  kind: DataSourceKind;
  serverName: string;
  databaseName: string;
  enabled: boolean;
  credential: DataSourceCredential;
  excelImportConfigured: boolean;
  approvedViewCount: number;
  datasetCount: number;
}
export interface DataSourceDataset { datasetId: string; name: string; status: 'Draft' | 'Validated' | 'Published'; publishedVersion: number | null; draftId: string | null }
/** ADR-023: the kind of database object a dataset reads from. */
export type SourceObjectType = 'view' | 'table' | 'procedure'
export interface DataSourceView { id: string; name: string; schemaName: string; objectName: string; objectType: SourceObjectType; origin: 'view' | 'excelSnapshot'; datasets: DataSourceDataset[] }
export interface DataSourceDetails { source: DataSourceSummary; views: DataSourceView[] }
export interface SourceSecretReference { reference: string; kind: 'reader' | 'import'; inUse: boolean }
export interface RegisterDataSourceRequest { alias: string; secretReference: string; importSecretReference?: string | null }
export interface UpdateDataSourceRequest { enabled: boolean }
export interface DataSourceTestResult { status: 'healthy' | 'unavailable'; checkedAt: string; message: string }
export interface ProcedureParameterInfo { name: string; dataType: 'string' | 'integer' | 'decimal' | 'date' }
export interface ProcedureArgument { name: string; value: string }
export interface ViewCandidate { schemaName: string; objectName: string; objectType: SourceObjectType; columnCount: number; approved: boolean; parameters?: ProcedureParameterInfo[] }
export interface RegisterApprovedViewRequest { schemaName: string; objectName: string; name: string; objectType?: SourceObjectType; parameters?: ProcedureArgument[] }
