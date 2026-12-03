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
export type DataSourceKind = 'sqlServer';
export type DataSourceCredential = 'configured' | 'missing';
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
  /** ADR-031: optional friendly name and description; the alias stays the identifier. */
  displayName: string | null;
  description: string | null;
  lastTest: DataSourceLastTest | null;
  /** The caller's access: use (read, build datasets), manage (this source), all (every source, register, access lists). */
  yourAccess: DataSourceAccessLevel;
}
export type DataSourceAccessLevel = 'use' | 'manage' | 'all';
export interface DataSourceLastTest { status: 'healthy' | 'unavailable'; testedAt: string }
export interface DataSourceDataset { datasetId: string; name: string; status: 'Draft' | 'Validated' | 'Published'; publishedVersion: number | null; draftId: string | null }
/** ADR-023: the kind of database object a dataset reads from. */
export type SourceObjectType = 'view' | 'table' | 'procedure'
export interface DataSourceView { id: string; name: string; schemaName: string; objectName: string; objectType: SourceObjectType; origin: 'view' | 'excelSnapshot'; datasets: DataSourceDataset[] }
export interface DataSourceDetails { source: DataSourceSummary; views: DataSourceView[] }
export interface SourceSecretReference { reference: string; kind: 'reader' | 'import'; inUse: boolean }
export interface RegisterDataSourceRequest { alias: string; secretReference: string; importSecretReference?: string | null; displayName?: string | null; description?: string | null }
/** ADR-031: omitted fields stay unchanged; an empty displayName or description clears it. Alias, server and database never change. */
export interface UpdateDataSourceRequest { enabled?: boolean; displayName?: string; description?: string; secretReference?: string; importSecretReference?: string }
export type DataSourceGrantAccess = 'use' | 'manage';
export interface DataSourcePerson { userId: string; loginName: string; displayName: string }
export interface DataSourceGrant extends DataSourcePerson { access: DataSourceGrantAccess }
/** ADR-031: who may use or manage one source. allSources manage every source; candidates are the other Data Engineers. */
export interface DataSourceGroupGrant { groupId: string; name: string; access: DataSourceGrantAccess }
export interface DataSourceAccess { grants: DataSourceGrant[]; allSources: DataSourcePerson[]; candidates: DataSourcePerson[]; groups: DataSourceGroupGrant[] }
export interface UpdateDataSourceAccessRequest { grants: { userId: string; access: DataSourceGrantAccess }[] }
export interface DataSourceActivity { occurredAt: string; action: string; actor: string | null; detail: string | null }
export interface DataSourceTestResult { status: 'healthy' | 'unavailable'; checkedAt: string; message: string }
export interface ProcedureParameterInfo { name: string; dataType: 'string' | 'integer' | 'decimal' | 'date' }
export interface ProcedureArgument { name: string; value: string }
export interface ViewCandidate { schemaName: string; objectName: string; objectType: SourceObjectType; columnCount: number; approved: boolean; parameters?: ProcedureParameterInfo[] }
/** POST /admin/sources/{alias}/view-candidates/search: one type and part of the schema.object name; at most 100 come back. */
export interface ViewCandidateSearchRequest { objectType: SourceObjectType; search?: string }
/** ADR-035 D1: rename an approved object; a procedure's defaults only while no dataset uses it. */
export interface UpdateApprovedViewRequest { name: string; parameters?: ProcedureArgument[] }
/** ADR-035 D2: what stops an approved object from being removed. Empty means it can be. */
export interface ApprovedViewDependantDataset { datasetId: string; name: string; published: boolean }
export interface ApprovedViewDependants { datasets: ApprovedViewDependantDataset[]; excelSnapshotCount: number }
export interface RegisterApprovedViewRequest { schemaName: string; objectName: string; name: string; objectType?: SourceObjectType; parameters?: ProcedureArgument[] }
