import { describe, expect, it, vi } from 'vitest';
import type { DatasetDraftWrite } from '@drp/contracts';
import { ReportingClient } from './index';

const draft: DatasetDraftWrite = { datasetId: 'sales.orders', approvedViewId: '36d0705d-5a1e-4b55-bb83-27cc49502001', name: 'Sales orders', description: 'Reviewed sales.', grain: '', fields: [{ sourceFieldId: 'c1', id: 'region', label: 'Region', role: 'dimension', allowedAggregations: ['count'], filterable: true, sortable: true }] };

describe('Data Engineer client contracts', () => {
  it('sends curated metadata and expected revisions without tenant or physical source input', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{}'));
    const getAccessToken = vi.fn().mockResolvedValue('host-managed-token');
    const client = new ReportingClient({ baseUrl: '/reporting', getAccessToken, fetch: fetcher });
    await client.createDatasetDraft(draft);
    await client.saveDatasetDraft('draft-id', 7, draft);
    await client.validateDatasetDraft('draft-id', 8);
    await client.publishDatasetDraft('draft-id', 9);
    expect(fetcher.mock.calls.map(call => [call[0], call[1].method, JSON.parse(call[1].body)])).toEqual([
      ['/reporting/v1/admin/datasets', 'POST', { draft }],
      ['/reporting/v1/admin/datasets/draft-id', 'PUT', { expectedRevision: 7, draft }],
      ['/reporting/v1/admin/datasets/draft-id/validate', 'POST', { expectedRevision: 8 }],
      ['/reporting/v1/admin/datasets/draft-id/publish', 'POST', { expectedRevision: 9 }],
    ]);
    expect(getAccessToken).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls.every(call => call[1].headers.Authorization === 'Bearer host-managed-token')).toBe(true);
    const payload = fetcher.mock.calls.map(call => call[1].body).join('');
    for (const key of ['tenantId', 'sourceAlias', 'schemaName', 'objectName', 'connectionString', 'sql', 'dataType']) expect(payload).not.toContain(`"${key}"`);
  });

  it('reads approved views and drafts with escaped opaque ids and no request bodies', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('[]'));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => 'token', fetch: fetcher });
    await client.listApprovedViews(); await client.getApprovedView('view/id');
    await client.listDatasetDrafts(); await client.getDatasetDraft('draft/id');
    expect(fetcher.mock.calls.map(call => call[0])).toEqual(['/v1/admin/views', '/v1/admin/views/view%2Fid', '/v1/admin/datasets', '/v1/admin/datasets/draft%2Fid']);
    expect(fetcher.mock.calls.every(call => call[1].method === 'GET' && call[1].body === undefined)).toBe(true);
  });

  it('uploads the workbook and reviewed field types as multipart without overriding the browser boundary', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{}'));
    const client = new ReportingClient({ baseUrl: '/reporting', getAccessToken: () => 'host-token', fetch: fetcher });
    const file = new File(['xlsx-bytes'], 'orders.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    await client.previewExcelImport('approved-view-id', file, 'Orders', 2);
    await client.importExcelSnapshot('approved-view-id', file, 'Orders', 2, 'a'.repeat(64), [{ sourceFieldId: 'c1', dataType: 'decimal' }]);

    expect(fetcher.mock.calls.map(call => call[0])).toEqual([
      '/reporting/v1/admin/excel-imports/preview',
      '/reporting/v1/admin/excel-imports/import',
    ]);
    expect(fetcher.mock.calls.every(call => call[1].method === 'POST' && call[1].headers.Authorization === 'Bearer host-token'
      && !('Content-Type' in call[1].headers))).toBe(true);
    const preview = fetcher.mock.calls[0]![1].body as FormData;
    const imported = fetcher.mock.calls[1]![1].body as FormData;
    expect(preview.get('approvedViewId')).toBe('approved-view-id');
    expect(preview.get('headerRow')).toBe('2');
    expect((preview.get('file') as File).name).toBe(file.name);
    expect((preview.get('file') as File).size).toBe(file.size);
    expect(imported.get('sha256')).toBe('a'.repeat(64));
    expect(JSON.parse(String(imported.get('fields')))).toEqual([{ sourceFieldId: 'c1', dataType: 'decimal' }]);
  });
  it('manages data sources with aliases and secret reference names only (ADR-021)', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{}'));
    const client = new ReportingClient({ baseUrl: '/reporting', getAccessToken: () => 'host-token', fetch: fetcher });
    await client.listDataSources(); await client.getDataSource('sales/primary');
    await client.registerDataSource({ alias: 'sales', secretReference: 'env:DRP_SOURCE_SALES', importSecretReference: null });
    await client.registerDataSource({ alias: 'hr', secretReference: 'env:DRP_SOURCE_HR', importSecretReference: 'env:DRP_IMPORT_HR' });
    await client.setDataSourceEnabled('sales', false); await client.testDataSource('sales');
    await client.listViewCandidates('sales'); await client.registerApprovedView('sales', { schemaName: 'reporting', objectName: 'v_sales', name: 'Sales' });
    await client.listSourceSecretReferences();
    expect(fetcher.mock.calls.map(call => [call[0], call[1].method, call[1].body === undefined ? undefined : JSON.parse(call[1].body)])).toEqual([
      ['/reporting/v1/admin/sources', 'GET', undefined],
      ['/reporting/v1/admin/sources/sales%2Fprimary', 'GET', undefined],
      ['/reporting/v1/admin/sources', 'POST', { alias: 'sales', secretReference: 'env:DRP_SOURCE_SALES' }],
      ['/reporting/v1/admin/sources', 'POST', { alias: 'hr', secretReference: 'env:DRP_SOURCE_HR', importSecretReference: 'env:DRP_IMPORT_HR' }],
      ['/reporting/v1/admin/sources/sales', 'PUT', { enabled: false }],
      ['/reporting/v1/admin/sources/sales/test', 'POST', undefined],
      ['/reporting/v1/admin/sources/sales/view-candidates', 'GET', undefined],
      ['/reporting/v1/admin/sources/sales/views', 'POST', { schemaName: 'reporting', objectName: 'v_sales', name: 'Sales' }],
      ['/reporting/v1/admin/source-secrets', 'GET', undefined],
    ]);
    const payload = fetcher.mock.calls.map(call => call[1].body ?? '').join('');
    for (const key of ['tenantId', 'connectionString', 'serverName', 'databaseName', 'password']) expect(payload).not.toContain(`"${key}"`);
  });
  it('searches source objects with a POST body, never a query string (/v1 refuses query strings)', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('[]'));
    const client = new ReportingClient({ baseUrl: '/reporting', getAccessToken: () => 'host-token', fetch: fetcher });
    await client.searchViewCandidates('hr prd', { objectType: 'procedure', search: ' BIReport_Employee% ' });
    await client.searchViewCandidates('hr', { objectType: 'view', search: '  ' });
    expect(fetcher.mock.calls.map(call => [call[0], call[1].method, JSON.parse(call[1].body)])).toEqual([
      ['/reporting/v1/admin/sources/hr%20prd/view-candidates/search', 'POST', { objectType: 'procedure', search: 'BIReport_Employee%' }],
      ['/reporting/v1/admin/sources/hr/view-candidates/search', 'POST', { objectType: 'view' }],
    ]);
  });

  it('manages groups with their role, members and grants only (ADR-031)', async () => {
    const fetcher = vi.fn().mockImplementation(async (_url: string, init: { method: string }) => init.method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('{}'));
    const client = new ReportingClient({ baseUrl: '/reporting', getAccessToken: () => 'host-token', fetch: fetcher });
    const group = { name: 'HR', role: 'reportCreator' as const, enabled: true, memberIds: ['u1'], datasets: [], artifacts: [], sources: [{ alias: 'ezhr', access: 'use' as const, ...({ tenantId: 'x' } as object) }] };
    await client.listGroups();
    await client.createGroup(group);
    await client.updateGroup('g1', { ...group, description: 'Phòng nhân sự' });
    expect(await client.deleteGroup('g1')).toBeUndefined();
    await client.updateUser('u1', { displayName: 'Lan', enabled: true, isAdmin: false, canCreateReports: true, author: { discover: false, manage: false, publish: false, manageSources: false }, datasets: [], artifacts: [], role: 'reportCreator' });
    const calls = fetcher.mock.calls.map(call => [call[0], call[1].method, call[1].body === undefined ? undefined : JSON.parse(call[1].body)]);
    expect(calls.slice(0, 4)).toEqual([
      ['/reporting/v1/admin/groups', 'GET', undefined],
      ['/reporting/v1/admin/groups', 'POST', { name: 'HR', role: 'reportCreator', enabled: true, memberIds: ['u1'], datasets: [], artifacts: [], sources: [{ alias: 'ezhr', access: 'use' }] }],
      ['/reporting/v1/admin/groups/g1', 'PUT', { name: 'HR', description: 'Phòng nhân sự', role: 'reportCreator', enabled: true, memberIds: ['u1'], datasets: [], artifacts: [], sources: [{ alias: 'ezhr', access: 'use' }] }],
      ['/reporting/v1/admin/groups/g1', 'DELETE', undefined],
    ]);
    expect(calls[4]![2]).toMatchObject({ role: 'reportCreator' });
  });
  it('edits a data source, its access list and reads its activity (ADR-031)', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{}'));
    const client = new ReportingClient({ baseUrl: '/reporting', getAccessToken: () => 'host-token', fetch: fetcher });
    await client.updateDataSource('sales', { displayName: 'Sales', description: '' });
    await client.updateDataSource('sales', { secretReference: 'env:DRP_SOURCE_SALES_2', enabled: true });
    await client.registerDataSource({ alias: 'hr', secretReference: 'env:DRP_SOURCE_HR', displayName: 'HR', description: null });
    await client.getDataSourceAccess('sales');
    await client.setDataSourceAccess('sales', { grants: [{ userId: 'u1', access: 'manage', ...({ tenantId: 'other' } as object) }] });
    await client.listDataSourceActivity('sales');
    expect(fetcher.mock.calls.map(call => [call[0], call[1].method, call[1].body === undefined ? undefined : JSON.parse(call[1].body)])).toEqual([
      ['/reporting/v1/admin/sources/sales', 'PUT', { displayName: 'Sales', description: '' }],
      ['/reporting/v1/admin/sources/sales', 'PUT', { enabled: true, secretReference: 'env:DRP_SOURCE_SALES_2' }],
      ['/reporting/v1/admin/sources', 'POST', { alias: 'hr', secretReference: 'env:DRP_SOURCE_HR', displayName: 'HR' }],
      ['/reporting/v1/admin/sources/sales/access', 'GET', undefined],
      ['/reporting/v1/admin/sources/sales/access', 'PUT', { grants: [{ userId: 'u1', access: 'manage' }] }],
      ['/reporting/v1/admin/sources/sales/activity', 'GET', undefined],
    ]);
  });
  it('sends viewer parameter values with an artifact query only when there are some (ADR-024)', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{"columns":[],"rows":[],"hasMore":false}'));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => 'host-token', fetch: fetcher });
    await client.executeArtifact('a1', 'w1', 2, [], undefined, undefined, [{ name: '@FromYear', value: '2026-01-01' }]);
    await client.executeArtifact('a1', 'w1', 2, [], undefined, undefined, []);
    expect(fetcher.mock.calls.map(call => JSON.parse(call[1].body))).toEqual([
      { componentId: 'w1', expectedPublishedVersion: 2, parameters: [{ name: '@FromYear', value: '2026-01-01' }] },
      { componentId: 'w1', expectedPublishedVersion: 2 },
    ]);
  });

  it('sends the object type and fixed procedure values when approving a source object (ADR-023)', async () => {
    const fetcher = vi.fn().mockImplementation(async () => new Response('{}'));
    const client = new ReportingClient({ baseUrl: '', getAccessToken: () => 'host-token', fetch: fetcher });
    await client.registerApprovedView('hr', { schemaName: 'dbo', objectName: 'Employees', name: 'Employees', objectType: 'table' });
    await client.registerApprovedView('hr', { schemaName: 'dbo', objectName: 'rpt_Turnover', name: 'Turnover', objectType: 'procedure', parameters: [{ name: '@FromYear', value: '2025-01-01' }] });
    expect(fetcher.mock.calls.map(call => JSON.parse(call[1].body))).toEqual([
      { schemaName: 'dbo', objectName: 'Employees', name: 'Employees', objectType: 'table' },
      { schemaName: 'dbo', objectName: 'rpt_Turnover', name: 'Turnover', objectType: 'procedure', parameters: [{ name: '@FromYear', value: '2025-01-01' }] }
    ]);
  });
});
