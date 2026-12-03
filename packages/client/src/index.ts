import type { ApprovedViewDependants, UpdateApprovedViewRequest, DeleteDependants, Scalar, ApprovedViewDetails, ApprovedViewSummary, ArtifactDefinition, DataSourceDetails, DataSourceSummary, DataSourceTestResult, DataSourceAccess, DataSourceActivity, UpdateDataSourceRequest, UpdateDataSourceAccessRequest, RegisterApprovedViewRequest, RegisterDataSourceRequest, SourceSecretReference, ViewCandidate, ViewCandidateSearchRequest, ArtifactResponse, DatasetDefinition, DatasetDraftResponse, DatasetDraftWrite, ExcelImportFieldSelection, ExcelImportPreviewResponse, ExcelImportResponse, ExportFormat, ExportOptions, ParameterValue, QueryFilter, QueryRequest, QueryResult, AdminAccessCatalog, AdminCreateUserRequest, AdminCreatedUser, AdminTemporaryPassword, AdminUpdateUserRequest, AdminUser, AdminGroup, AdminGroupWrite, AdminApiClient, AdminApiClientSecret, AdminCreateApiClientRequest, AdminCreatedApiClient, EmbedSettings, AdminPublicLink, AdminCreatePublicLinkRequest, AdminCreatedPublicLink, PublicSession, AdminUpdateApiClientRequest, LoginNameRequest, PlatformAccount, PlatformCreateWorkspaceRequest, PlatformCreatedWorkspace, PlatformUpdateWorkspaceRequest, PlatformWorkspace, PlatformWorkspaceAdmin, PlatformWorkspaceList } from '@drp/contracts';

export interface ReportingClientOptions {
  baseUrl: string;
  getAccessToken: () => string | Promise<string>;
  fetch?: typeof globalThis.fetch;
}

export class ReportingError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly correlationId?: string) {
    super(message);
    this.name = 'ReportingError';
  }
}

/** The host owns authentication. Tokens are requested per call and never persisted. */
export class ReportingClient {
  private readonly baseUrl: string;
  private readonly fetcher: typeof globalThis.fetch;

  constructor(private readonly options: ReportingClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  private async request<T>(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const token = await this.options.getAccessToken();
    signal?.throwIfAborted();
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const formData = typeof FormData !== 'undefined' && body instanceof FormData;
    const requestBody: BodyInit | undefined = body === undefined ? undefined : formData ? body : JSON.stringify(body);
    if (body !== undefined && !formData) headers['Content-Type'] = 'application/json';
    const response = await this.fetcher(`${this.baseUrl}/v1${path}`, {
      method, headers, signal, ...(requestBody === undefined ? {} : { body: requestBody }),
    });
    if (!response.ok) await this.throwResponseError(response);
    if (response.status === 204) return undefined as T;
    return await response.json() as T;
  }

  private async throwResponseError(response: Response): Promise<never> {
    let detail: { code?: string; message?: string; correlationId?: string } = {};
    try {
      const payload: unknown = await response.json();
      if (payload !== null && typeof payload === 'object') {
        const fields = payload as Record<string, unknown>;
        detail = {
          code: typeof fields.code === 'string' ? fields.code : undefined,
          message: typeof fields.message === 'string' ? fields.message : undefined,
          correlationId: typeof fields.correlationId === 'string' ? fields.correlationId : undefined,
        };
      }
    } catch { /* Never surface raw proxy/HTML responses. */ }
    throw new ReportingError(response.status, detail.code ?? 'request_failed', detail.message ?? 'Unable to complete this request.', detail.correlationId);
  }

  listDatasets(signal?: AbortSignal): Promise<DatasetDefinition[]> { return this.request('/datasets', 'GET', undefined, signal); }
  /** The latest version of one dataset the caller may read. */
  getDataset(id: string, signal?: AbortSignal): Promise<DatasetDefinition> { return this.request(`/datasets/${encodeURIComponent(id)}`, 'GET', undefined, signal); }
  /** ADR-028: whether this server allows embed links and for which origins (people only). */
  getEmbedSettings(signal?: AbortSignal): Promise<EmbedSettings> { return this.request('/embed/settings', 'GET', undefined, signal); }
  query(query: QueryRequest, signal?: AbortSignal): Promise<QueryResult> { return this.request('/query', 'POST', query, signal); }
  listArtifacts(signal?: AbortSignal): Promise<ArtifactResponse[]> { return this.request('/artifacts', 'GET', undefined, signal); }
  getArtifact(id: string, signal?: AbortSignal): Promise<ArtifactResponse> { return this.request(`/artifacts/${encodeURIComponent(id)}`, 'GET', undefined, signal); }
  createArtifact(definition: ArtifactDefinition, signal?: AbortSignal): Promise<ArtifactResponse> { return this.request('/artifacts', 'POST', { definition }, signal); }
  saveArtifact(id: string, expectedRevision: number, definition: ArtifactDefinition, signal?: AbortSignal): Promise<ArtifactResponse> {
    return this.request(`/artifacts/${encodeURIComponent(id)}`, 'PUT', { expectedRevision, definition }, signal);
  }
  publishArtifact(id: string, expectedRevision: number, signal?: AbortSignal): Promise<ArtifactResponse> {
    return this.request(`/artifacts/${encodeURIComponent(id)}/publish`, 'POST', { expectedRevision }, signal);
  }
  getPublishedArtifact(id: string, signal?: AbortSignal): Promise<ArtifactResponse> {
    return this.request(`/artifacts/${encodeURIComponent(id)}/published`, 'GET', undefined, signal);
  }
  executeArtifact(
    id: string,
    componentId: string,
    expectedPublishedVersion: number,
    filtersOrSignal?: QueryFilter[] | AbortSignal,
    maybeSignal?: AbortSignal,
    drill?: { path: Scalar[] },
    parameters?: ParameterValue[]
  ): Promise<QueryResult> {
    const filters = Array.isArray(filtersOrSignal) ? filtersOrSignal : undefined;
    const signal = typeof AbortSignal !== 'undefined' && filtersOrSignal instanceof AbortSignal ? filtersOrSignal : maybeSignal;
    const body: { componentId: string; expectedPublishedVersion: number; filters?: QueryFilter[]; drill?: { path: Scalar[] }; parameters?: ParameterValue[] } = { componentId, expectedPublishedVersion };
    if (filters && filters.length > 0) body.filters = filters;
    // ADR-019: the server rebuilds the drilled query from the pinned widget.
    if (drill && drill.path.length > 0) body.drill = drill;
    // ADR-024: values the viewer chose for the dataset's parameters.
    if (parameters && parameters.length > 0) body.parameters = parameters.map(item => ({ name: item.name, value: item.value }));
    return this.request(`/artifacts/${encodeURIComponent(id)}/query`, 'POST', body, signal);
  }
  /** ADR-025: `options` carries the viewer's parameters, cross-filter, page and, for a dashboard PDF, the page pictures. */
  async exportArtifact(id: string, format: ExportFormat, expectedPublishedVersion: number, signal?: AbortSignal, options?: ExportOptions): Promise<Blob> {
    const token = await this.options.getAccessToken();
    signal?.throwIfAborted();
    const headers: Record<string, string> = {
      Accept: 'application/pdf, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/json',
      'Content-Type': 'application/json',
    };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await this.fetcher(`${this.baseUrl}/v1/artifacts/${encodeURIComponent(id)}/export`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        format, expectedPublishedVersion,
        ...(options?.parameters?.length ? { parameters: options.parameters } : {}),
        ...(options?.filters?.length ? { filters: options.filters } : {}),
        ...(options?.pageId ? { pageId: options.pageId } : {}),
        ...(options?.snapshot?.length ? { snapshot: options.snapshot } : {}),
      }),
    });
    if (!response.ok) await this.throwResponseError(response);
    return response.blob();
  }

  listApprovedViews(signal?: AbortSignal): Promise<ApprovedViewSummary[]> { return this.request('/admin/views', 'GET', undefined, signal); }
  getApprovedView(id: string, signal?: AbortSignal): Promise<ApprovedViewDetails> { return this.request(`/admin/views/${encodeURIComponent(id)}`, 'GET', undefined, signal); }
  listDatasetDrafts(signal?: AbortSignal): Promise<DatasetDraftResponse[]> { return this.request('/admin/datasets', 'GET', undefined, signal); }
  getDatasetDraft(id: string, signal?: AbortSignal): Promise<DatasetDraftResponse> { return this.request(`/admin/datasets/${encodeURIComponent(id)}`, 'GET', undefined, signal); }
  createDatasetDraft(draft: DatasetDraftWrite, signal?: AbortSignal): Promise<DatasetDraftResponse> { return this.request('/admin/datasets', 'POST', { draft }, signal); }
  saveDatasetDraft(id: string, expectedRevision: number, draft: DatasetDraftWrite, signal?: AbortSignal): Promise<DatasetDraftResponse> {
    return this.request(`/admin/datasets/${encodeURIComponent(id)}`, 'PUT', { expectedRevision, draft }, signal);
  }
  validateDatasetDraft(id: string, expectedRevision: number, signal?: AbortSignal): Promise<DatasetDraftResponse> {
    return this.request(`/admin/datasets/${encodeURIComponent(id)}/validate`, 'POST', { expectedRevision }, signal);
  }
  publishDatasetDraft(id: string, expectedRevision: number, signal?: AbortSignal): Promise<DatasetDraftResponse> {
    return this.request(`/admin/datasets/${encodeURIComponent(id)}/publish`, 'POST', { expectedRevision }, signal);
  }

  previewExcelImport(approvedViewId: string, file: File, sheetName: string, headerRow: number, signal?: AbortSignal): Promise<ExcelImportPreviewResponse> {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('approvedViewId', approvedViewId);
    form.append('sheetName', sheetName);
    form.append('headerRow', String(headerRow));
    return this.request('/admin/excel-imports/preview', 'POST', form, signal);
  }

  importExcelSnapshot(
    approvedViewId: string, file: File, sheetName: string, headerRow: number, sha256: string,
    fields: ExcelImportFieldSelection[], signal?: AbortSignal,
  ): Promise<ExcelImportResponse> {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('approvedViewId', approvedViewId);
    form.append('sheetName', sheetName);
    form.append('headerRow', String(headerRow));
    form.append('sha256', sha256);
    form.append('fields', JSON.stringify(fields));
    return this.request('/admin/excel-imports/import', 'POST', form, signal);
  }
  // ADR-021: data source catalog. Only aliases and server-assigned secret reference names are sent.
  listDataSources(signal?: AbortSignal): Promise<DataSourceSummary[]> { return this.request('/admin/sources', 'GET', undefined, signal); }
  getDataSource(alias: string, signal?: AbortSignal): Promise<DataSourceDetails> { return this.request(`/admin/sources/${encodeURIComponent(alias)}`, 'GET', undefined, signal); }
  registerDataSource(request: RegisterDataSourceRequest, signal?: AbortSignal): Promise<DataSourceSummary> {
    const body: RegisterDataSourceRequest = { alias: request.alias, secretReference: request.secretReference };
    if (request.importSecretReference) body.importSecretReference = request.importSecretReference;
    if (request.displayName) body.displayName = request.displayName;
    if (request.description) body.description = request.description;
    return this.request('/admin/sources', 'POST', body, signal);
  }
  setDataSourceEnabled(alias: string, enabled: boolean, signal?: AbortSignal): Promise<DataSourceSummary> { return this.request(`/admin/sources/${encodeURIComponent(alias)}`, 'PUT', { enabled }, signal); }
  /** ADR-031: only the fields given are sent; alias, server and database cannot change. */
  updateDataSource(alias: string, request: UpdateDataSourceRequest, signal?: AbortSignal): Promise<DataSourceSummary> {
    const body: UpdateDataSourceRequest = {};
    if (request.enabled !== undefined) body.enabled = request.enabled;
    if (request.displayName !== undefined) body.displayName = request.displayName;
    if (request.description !== undefined) body.description = request.description;
    if (request.secretReference) body.secretReference = request.secretReference;
    if (request.importSecretReference) body.importSecretReference = request.importSecretReference;
    return this.request(`/admin/sources/${encodeURIComponent(alias)}`, 'PUT', body, signal);
  }
  getDataSourceAccess(alias: string, signal?: AbortSignal): Promise<DataSourceAccess> { return this.request(`/admin/sources/${encodeURIComponent(alias)}/access`, 'GET', undefined, signal); }
  setDataSourceAccess(alias: string, request: UpdateDataSourceAccessRequest, signal?: AbortSignal): Promise<DataSourceAccess> {
    return this.request(`/admin/sources/${encodeURIComponent(alias)}/access`, 'PUT', { grants: request.grants.map(grant => ({ userId: grant.userId, access: grant.access })) }, signal);
  }
  listDataSourceActivity(alias: string, signal?: AbortSignal): Promise<DataSourceActivity[]> { return this.request(`/admin/sources/${encodeURIComponent(alias)}/activity`, 'GET', undefined, signal); }
  testDataSource(alias: string, signal?: AbortSignal): Promise<DataSourceTestResult> { return this.request(`/admin/sources/${encodeURIComponent(alias)}/test`, 'POST', undefined, signal); }
  listViewCandidates(alias: string, signal?: AbortSignal): Promise<ViewCandidate[]> { return this.request(`/admin/sources/${encodeURIComponent(alias)}/view-candidates`, 'GET', undefined, signal); }
  /** Searches the objects a source offers for approval; only the matches (at most 100 per type) are read from the source. */
  searchViewCandidates(alias: string, request: ViewCandidateSearchRequest, signal?: AbortSignal): Promise<ViewCandidate[]> {
    const search = request.search?.trim();
    return this.request(`/admin/sources/${encodeURIComponent(alias)}/view-candidates/search`, 'POST', { objectType: request.objectType, ...(search ? { search } : {}) }, signal);
  }
  // ADR-035: rename or re-parameterise an approved object, ask what blocks removing it, and remove it.
  updateApprovedView(alias: string, id: string, request: UpdateApprovedViewRequest, signal?: AbortSignal): Promise<ApprovedViewSummary> {
    return this.request(`/admin/sources/${encodeURIComponent(alias)}/views/${encodeURIComponent(id)}`, 'PUT', {
      name: request.name,
      ...(request.parameters ? { parameters: request.parameters.map(item => ({ name: item.name, value: item.value })) } : {}),
    }, signal);
  }
  approvedViewDependants(alias: string, id: string, signal?: AbortSignal): Promise<ApprovedViewDependants> {
    return this.request(`/admin/sources/${encodeURIComponent(alias)}/views/${encodeURIComponent(id)}/dependants`, 'GET', undefined, signal);
  }
  deleteApprovedView(alias: string, id: string, signal?: AbortSignal): Promise<void> {
    return this.request(`/admin/sources/${encodeURIComponent(alias)}/views/${encodeURIComponent(id)}`, 'DELETE', undefined, signal);
  }
  registerApprovedView(alias: string, request: RegisterApprovedViewRequest, signal?: AbortSignal): Promise<ApprovedViewSummary> {
    return this.request(`/admin/sources/${encodeURIComponent(alias)}/views`, 'POST', {
      schemaName: request.schemaName, objectName: request.objectName, name: request.name,
      // ADR-023: object type and fixed procedure values; omitted for a plain view so older servers keep working.
      ...(request.objectType ? { objectType: request.objectType } : {}),
      ...(request.parameters ? { parameters: request.parameters.map(item => ({ name: item.name, value: item.value })) } : {})
    }, signal);
  }
  listSourceSecretReferences(signal?: AbortSignal): Promise<SourceSecretReference[]> { return this.request('/admin/source-secrets', 'GET', undefined, signal); }
  // ADR-026: workspace administrators manage DRP users and their access.
  listUsers(signal?: AbortSignal): Promise<AdminUser[]> { return this.request('/admin/users', 'GET', undefined, signal); }
  getAccessCatalog(signal?: AbortSignal): Promise<AdminAccessCatalog> { return this.request('/admin/access-catalog', 'GET', undefined, signal); }
  createUser(request: AdminCreateUserRequest, signal?: AbortSignal): Promise<AdminCreatedUser> {
    return this.request('/admin/users', 'POST', { loginName: request.loginName, displayName: request.displayName, ...(request.email ? { email: request.email } : {}) }, signal);
  }
  updateUser(id: string, request: AdminUpdateUserRequest, signal?: AbortSignal): Promise<AdminUser> {
    return this.request(`/admin/users/${encodeURIComponent(id)}`, 'PUT', {
      displayName: request.displayName, ...(request.email ? { email: request.email } : {}), enabled: request.enabled, isAdmin: request.isAdmin,
      canCreateReports: request.canCreateReports, author: request.author, datasets: request.datasets, artifacts: request.artifacts,
      ...(request.role ? { role: request.role } : {}),
    }, signal);
  }
  // ADR-031: user groups with a preset role, members and grants (workspace administrators).
  listGroups(signal?: AbortSignal): Promise<AdminGroup[]> { return this.request('/admin/groups', 'GET', undefined, signal); }
  createGroup(request: AdminGroupWrite, signal?: AbortSignal): Promise<AdminGroup> { return this.request('/admin/groups', 'POST', groupBody(request), signal); }
  updateGroup(id: string, request: AdminGroupWrite, signal?: AbortSignal): Promise<AdminGroup> { return this.request(`/admin/groups/${encodeURIComponent(id)}`, 'PUT', groupBody(request), signal); }
  deleteGroup(id: string, signal?: AbortSignal): Promise<void> { return this.request(`/admin/groups/${encodeURIComponent(id)}`, 'DELETE', undefined, signal); }
  resetUserPassword(id: string, signal?: AbortSignal): Promise<AdminTemporaryPassword> { return this.request(`/admin/users/${encodeURIComponent(id)}/reset-password`, 'POST', undefined, signal); }
  unlockUser(id: string, signal?: AbortSignal): Promise<AdminUser> { return this.request(`/admin/users/${encodeURIComponent(id)}/unlock`, 'POST', undefined, signal); }
  /** ADR-032 D5: adds a person who already has a DRP account, by exact login name, as a Viewer. */
  addExistingUser(request: LoginNameRequest, signal?: AbortSignal): Promise<AdminUser> { return this.request('/admin/users/existing', 'POST', { loginName: request.loginName }, signal); }
  // ADR-032: platform administration. Needs a client whose getAccessToken returns a platform token (DrpPlatformSession).
  listPlatformWorkspaces(signal?: AbortSignal): Promise<PlatformWorkspaceList> { return this.request('/platform/workspaces', 'GET', undefined, signal); }
  createPlatformWorkspace(request: PlatformCreateWorkspaceRequest, signal?: AbortSignal): Promise<PlatformCreatedWorkspace> {
    const admin = request.firstAdmin;
    return this.request('/platform/workspaces', 'POST', {
      tenantId: request.tenantId, tenantName: request.tenantName, appId: request.appId,
      firstAdmin: { loginName: admin.loginName, ...(admin.displayName ? { displayName: admin.displayName } : {}), ...(admin.email ? { email: admin.email } : {}) },
    }, signal);
  }
  updatePlatformWorkspace(tenantId: string, appId: string, request: PlatformUpdateWorkspaceRequest, signal?: AbortSignal): Promise<PlatformWorkspace> {
    return this.request(`/platform/workspaces/${encodeURIComponent(tenantId)}/${encodeURIComponent(appId)}`, 'PUT',
      { tenantName: request.tenantName, enabled: request.enabled, publicLinksEnabled: request.publicLinksEnabled }, signal);
  }
  listWorkspaceAdmins(tenantId: string, appId: string, signal?: AbortSignal): Promise<PlatformWorkspaceAdmin[]> {
    return this.request(`/platform/workspaces/${encodeURIComponent(tenantId)}/${encodeURIComponent(appId)}/admins`, 'GET', undefined, signal);
  }
  addWorkspaceAdmin(tenantId: string, appId: string, request: LoginNameRequest, signal?: AbortSignal): Promise<PlatformWorkspaceAdmin> {
    return this.request(`/platform/workspaces/${encodeURIComponent(tenantId)}/${encodeURIComponent(appId)}/admins`, 'POST', { loginName: request.loginName }, signal);
  }
  removeWorkspaceAdmin(tenantId: string, appId: string, userId: string, signal?: AbortSignal): Promise<void> {
    return this.request(`/platform/workspaces/${encodeURIComponent(tenantId)}/${encodeURIComponent(appId)}/admins/${encodeURIComponent(userId)}`, 'DELETE', undefined, signal);
  }
  lookupPlatformAccount(request: LoginNameRequest, signal?: AbortSignal): Promise<PlatformAccount> { return this.request('/platform/accounts/lookup', 'POST', { loginName: request.loginName }, signal); }
  resetPlatformAccountPassword(userId: string, signal?: AbortSignal): Promise<AdminTemporaryPassword> { return this.request(`/platform/accounts/${encodeURIComponent(userId)}/reset-password`, 'POST', undefined, signal); }
  unlockPlatformAccount(userId: string, signal?: AbortSignal): Promise<PlatformAccount> { return this.request(`/platform/accounts/${encodeURIComponent(userId)}/unlock`, 'POST', undefined, signal); }
  setPlatformAccountEnabled(userId: string, enabled: boolean, signal?: AbortSignal): Promise<PlatformAccount> { return this.request(`/platform/accounts/${encodeURIComponent(userId)}`, 'PUT', { enabled }, signal); }
  // ADR-026 phase 2: API clients for other systems (workspace administrators).
  listApiClients(signal?: AbortSignal): Promise<AdminApiClient[]> { return this.request('/admin/api-clients', 'GET', undefined, signal); }
  /** ADR-029: public links of the workspace (administrators). */
  listPublicLinks(signal?: AbortSignal): Promise<AdminPublicLink[]> { return this.request('/admin/public-links', 'GET', undefined, signal); }
  /** ADR-029: publish a report to the web. The returned URL contains the secret and is shown only once. */
  createPublicLink(request: AdminCreatePublicLinkRequest, signal?: AbortSignal): Promise<AdminCreatedPublicLink> { return this.request('/admin/public-links', 'POST', request, signal); }
  // ADR-034: ask what a delete would take with it, then delete. Both are rechecked server-side.
  artifactDependants(id: string, signal?: AbortSignal): Promise<DeleteDependants> { return this.request(`/artifacts/${encodeURIComponent(id)}/dependants`, 'GET', undefined, signal); }
  deleteArtifact(id: string, signal?: AbortSignal): Promise<void> { return this.request(`/artifacts/${encodeURIComponent(id)}`, 'DELETE', undefined, signal); }
  datasetDependants(id: string, signal?: AbortSignal): Promise<DeleteDependants> { return this.request(`/admin/dataset-catalog/${encodeURIComponent(id)}/dependants`, 'GET', undefined, signal); }
  deleteDataset(id: string, signal?: AbortSignal): Promise<void> { return this.request(`/admin/dataset-catalog/${encodeURIComponent(id)}`, 'DELETE', undefined, signal); }

  revokePublicLink(id: string, signal?: AbortSignal): Promise<AdminPublicLink> { return this.request(`/admin/public-links/${encodeURIComponent(id)}/revoke`, 'POST', undefined, signal); }
  createApiClient(request: AdminCreateApiClientRequest, signal?: AbortSignal): Promise<AdminCreatedApiClient> {
    return this.request('/admin/api-clients', 'POST', { name: request.name, scopes: request.scopes, ...(request.expiresAt ? { expiresAt: request.expiresAt } : {}) }, signal);
  }
  updateApiClient(id: string, request: AdminUpdateApiClientRequest, signal?: AbortSignal): Promise<AdminApiClient> {
    return this.request(`/admin/api-clients/${encodeURIComponent(id)}`, 'PUT', {
      name: request.name, enabled: request.enabled, scopes: request.scopes, ...(request.expiresAt ? { expiresAt: request.expiresAt } : {}), datasets: request.datasets, artifacts: request.artifacts,
    }, signal);
  }
  rotateApiClientSecret(id: string, signal?: AbortSignal): Promise<AdminApiClientSecret> { return this.request(`/admin/api-clients/${encodeURIComponent(id)}/rotate-secret`, 'POST', undefined, signal); }
}

export { DrpAuthClient, DrpSession, DrpPlatformSession } from './auth';
export type { DrpAuthClientOptions } from './auth';


/**
 * ADR-029: opens a public link without signing in. The secret travels in the request body, never in the API URL.
 * Returns a 15-minute view token; call again to renew it.
 */
export async function openPublicSession(baseUrl: string, secret: string, signal?: AbortSignal, fetcher: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)): Promise<PublicSession> {
  const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/v1/public/session`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret }), signal, credentials: 'omit', cache: 'no-store',
  });
  if (!response.ok) {
    let code = 'request_failed', message = 'This link is not available.';
    try { const body = await response.json() as { code?: unknown; message?: unknown }; if (typeof body.code === 'string') code = body.code; if (typeof body.message === 'string') message = body.message; } catch { /* keep defaults */ }
    throw new ReportingError(response.status, code, message);
  }
  return await response.json() as PublicSession;
}

/** Only the fields of the group contract are sent. */
function groupBody(request: AdminGroupWrite): AdminGroupWrite {
  return {
    name: request.name, ...(request.description ? { description: request.description } : {}), role: request.role, enabled: request.enabled, memberIds: request.memberIds,
    datasets: request.datasets.map(item => ({ datasetId: item.datasetId, canRead: item.canRead, canQuery: item.canQuery })),
    artifacts: request.artifacts.map(item => ({ artifactId: item.artifactId, canRead: item.canRead, canEdit: item.canEdit, canPublish: item.canPublish, canExecute: item.canExecute, canExport: item.canExport })),
    sources: request.sources.map(item => ({ alias: item.alias, access: item.access })),
  };
}
