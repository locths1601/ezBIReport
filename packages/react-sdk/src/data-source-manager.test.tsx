// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { DataSourceAccess, DataSourceDetails, DataSourceSummary, ViewCandidate } from '@drp/contracts';
import { pickOption } from './ui/test-utils';
import { DataSourceManager } from './data-source-manager';
import { LocaleProvider } from './i18n/core';

afterEach(cleanup);
const viewId = '771fd594-30ba-45d2-b25f-f8b57c7d0cba';
const sales: DataSourceSummary = {
  alias: 'sales-primary', kind: 'sqlServer', serverName: 'sql.internal', databaseName: 'SalesDW', enabled: true, credential: 'configured', excelImportConfigured: false,
  approvedViewCount: 1, datasetCount: 2, displayName: 'Sales warehouse', description: 'Curated sales views.', lastTest: { status: 'healthy', testedAt: '2026-11-19T10:00:00Z' }, yourAccess: 'all'
};
const finance: DataSourceSummary = { ...sales, alias: 'finance', displayName: null, description: null, databaseName: 'FinanceDW', credential: 'missing', approvedViewCount: 0, datasetCount: 0, lastTest: null, enabled: false };
const salesDetails: DataSourceDetails = {
  source: sales,
  views: [{ id: viewId, name: 'Approved sales', schemaName: 'reporting', objectName: 'v_sales', objectType: 'view', origin: 'view', datasets: [
    { datasetId: 'sales.curated', name: 'Curated sales', status: 'Published', publishedVersion: 2, draftId: '027007d1-0c5e-4ad2-8bfa-f4c991821aa4' },
    { datasetId: 'sales.next', name: '', status: 'Draft', publishedVersion: null, draftId: '027007d1-0c5e-4ad2-8bfa-f4c991821aa5' },
  ] }],
};
const lan = { userId: '6f1d2c8e-3b4a-4c5d-9e6f-7a8b9c0d1e2f', loginName: 'lan', displayName: 'Lan Nguyen' };
const minh = { userId: '1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', loginName: 'minh', displayName: 'Minh Tran' };
const access: DataSourceAccess = { grants: [{ ...lan, access: 'use' }], allSources: [{ userId: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', loginName: 'drp.admin', displayName: 'DRP admin' }], candidates: [minh], groups: [{ groupId: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', name: 'HR analysts', access: 'use' }] };

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listDataSources: vi.fn().mockResolvedValue([finance, sales]),
    getDataSource: vi.fn().mockImplementation(async (alias: string) => alias === 'sales-primary' ? salesDetails : { source: finance, views: [] }),
    testDataSource: vi.fn().mockResolvedValue({ status: 'healthy', checkedAt: '2026-11-20T08:05:00Z', message: 'Connected to SalesDW with read intent.' }),
    setDataSourceEnabled: vi.fn().mockImplementation(async (alias: string, enabled: boolean) => ({ ...(alias === 'sales-primary' ? sales : finance), enabled })),
    updateDataSource: vi.fn().mockImplementation(async (_alias: string, request: { displayName?: string; description?: string }) => ({ ...sales, displayName: request.displayName ?? sales.displayName, description: request.description ?? sales.description })),
    getDataSourceAccess: vi.fn().mockResolvedValue(access),
    setDataSourceAccess: vi.fn().mockImplementation(async (_alias: string, request: { grants: { userId: string; access: 'use' | 'manage' }[] }) => ({
      ...access, grants: request.grants.map(grant => ({ ...[lan, minh].find(person => person.userId === grant.userId)!, access: grant.access })),
      candidates: [lan, minh].filter(person => !request.grants.some(grant => grant.userId === person.userId)) })),
    listDataSourceActivity: vi.fn().mockResolvedValue([
      { occurredAt: '2026-11-21T09:30:00Z', action: 'source.update', actor: 'Lan Nguyen', detail: 'displayName,secretReference' },
      { occurredAt: '2026-11-20T08:00:00Z', action: 'view.approve', actor: null, detail: 'view:reporting.v_sales' },
    ]),
    listSourceSecretReferences: vi.fn().mockResolvedValue([
      { reference: 'env:DRP_SOURCE_SALES', kind: 'reader', inUse: true },
      { reference: 'env:DRP_SOURCE_HR', kind: 'reader', inUse: false },
      { reference: 'env:DRP_IMPORT_HR', kind: 'import', inUse: false },
    ]),
    registerDataSource: vi.fn().mockImplementation(async ({ alias, displayName }: { alias: string; displayName: string | null }) => ({ ...sales, alias, displayName, databaseName: 'HRDW', approvedViewCount: 0, datasetCount: 0, excelImportConfigured: true, lastTest: null })),
    listViewCandidates: vi.fn().mockResolvedValue(objectsInSource),
    searchViewCandidates: vi.fn().mockImplementation(async (_alias: string, request: { objectType: string; search?: string }) => searchIn(objectsInSource, request)),
    registerApprovedView: vi.fn().mockResolvedValue({ id: '771fd594-30ba-45d2-b25f-f8b57c7d0cbb', name: 'Returns' }),
    ...overrides,
  } as unknown as ReportingClient;
}

const objectsInSource: ViewCandidate[] = [
  { schemaName: 'reporting', objectName: 'v_sales', objectType: 'view', columnCount: 4, approved: true },
  { schemaName: 'reporting', objectName: 'v_returns', objectType: 'view', columnCount: 3, approved: false },
  { schemaName: 'dbo', objectName: 'Employees', objectType: 'table', columnCount: 9, approved: false },
  { schemaName: 'rpt', objectName: 'usp_Headcount', objectType: 'procedure', columnCount: 3, approved: false, parameters: [{ name: '@AsOfDate', dataType: 'date' }, { name: '@MinLevel', dataType: 'integer' }, { name: '@EmployeeIds', dataType: 'string' }] },
];
/** What the API does with a search: one type, part of schema.object, case-insensitive here. */
function searchIn(objects: ViewCandidate[], request: { objectType: string; search?: string }) {
  const text = request.search?.trim().toLowerCase() ?? '';
  return objects.filter(item => item.objectType === request.objectType && `${item.schemaName}.${item.objectName}`.toLowerCase().includes(text));
}

async function openSales(client = mockClient()) {
  render(<DataSourceManager client={client} />);
  fireEvent.click(await screen.findByRole('button', { name: /Sales warehouse/ }));
  await screen.findByRole('tab', { name: 'Overview' });
  return client;
}

describe('DataSourceManager', () => {
  it('lists sources in a table with status, last test and access, without credentials', async () => {
    render(<DataSourceManager client={mockClient()} />);
    expect(screen.getByRole('status').textContent).toContain('Loading data sources');
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Name', 'Database', 'Status', 'Last test', 'Objects', 'Datasets', 'Your access']);
    const financeRow = within(table).getByRole('button', { name: 'finance' }).closest('tr')!;
    expect(financeRow.textContent).toContain('Credential missing');
    expect(financeRow.textContent).toContain('Disabled');
    expect(financeRow.textContent).toContain('Not tested');
    const salesRow = within(table).getByRole('button', { name: /Sales warehouse/ }).closest('tr')!;
    expect(salesRow.textContent).toContain('sales-primary');
    expect(salesRow.textContent).toMatch(/Healthy\s*\d\d\/11\/2026/);
    expect(salesRow.textContent).toContain('All data sources');
    expect(document.body.textContent).not.toMatch(/env:DRP_|Password=|Server=/i);
  });

  it('searches and filters by status, and explains an empty result', async () => {
    render(<DataSourceManager client={mockClient()} />);
    await screen.findByRole('table');
    fireEvent.change(screen.getByLabelText('Search data sources'), { target: { value: 'FinanceDW' } });
    expect(screen.queryByRole('button', { name: /Sales warehouse/ })).toBeNull();
    expect(screen.getByText('1 of 2')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search data sources'), { target: { value: '' } });
    await pickOption('Status', { value: 'attention' });
    expect(screen.getByRole('button', { name: 'finance' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sales warehouse/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search data sources'), { target: { value: 'nothing' } });
    expect(screen.getByText('No matching data sources')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filter' }));
    expect(screen.getByRole('button', { name: /Sales warehouse/ })).toBeTruthy();
  });

  it('opens a source in tabs and moves between tabs with the arrow keys', async () => {
    const onCreateDataset = vi.fn();
    render(<DataSourceManager client={mockClient()} onCreateDataset={onCreateDataset} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sales warehouse/ }));
    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['Overview', 'Objects1', 'Access', 'Activity']);
    expect(screen.getByText('Curated sales views.')).toBeTruthy();
    expect(screen.getByText('SalesDW')).toBeTruthy();
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Objects/ }).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: /Objects/ }));
    const view = screen.getByRole('region', { name: 'Approved sales' });
    expect(within(view).getByText('reporting.v_sales')).toBeTruthy();
    expect(within(view).getByText('v2')).toBeTruthy();
    expect(within(view).getByText('Untitled draft')).toBeTruthy();
    fireEvent.click(within(view).getByRole('button', { name: 'New dataset from this object' }));
    expect(onCreateDataset).toHaveBeenCalledWith(viewId);
    fireEvent.click(screen.getByRole('button', { name: '← All data sources' }));
    expect(await screen.findByRole('table')).toBeTruthy();
  });

  it('tests a connection, shows the result as the last test, and enables or disables the source', async () => {
    const client = await openSales();
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Connection healthy')).toBeTruthy();
    expect(client.testDataSource).toHaveBeenCalledWith('sales-primary', expect.any(AbortSignal));
    expect(screen.getByText(/Checked \d\d\/11\/2026 \d\d:\d\d/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    await waitFor(() => expect(client.setDataSourceEnabled).toHaveBeenCalledWith('sales-primary', false, expect.any(AbortSignal)));
    expect(await screen.findByText(/Sales warehouse is disabled/)).toBeTruthy();
  });

  it('offers only what a Use grant allows', async () => {
    const useOnly = { ...sales, yourAccess: 'use' as const };
    const client = mockClient({ listDataSources: vi.fn().mockResolvedValue([useOnly]), getDataSource: vi.fn().mockResolvedValue({ ...salesDetails, source: useOnly }),
      listSourceSecretReferences: vi.fn().mockRejectedValue(new ReportingError(404, 'not_found', 'Resource not found.')) });
    render(<DataSourceManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sales warehouse/ }));
    expect((await screen.findAllByRole('tab')).map(tab => tab.textContent)).toEqual(['Overview', 'Objects1']);
    expect(screen.queryByRole('button', { name: '+ Register data source' })).toBeNull();
    for (const name of ['Test connection', 'Edit']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.getByText(/You can build datasets on this source/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Objects/ }));
    expect(screen.queryByRole('button', { name: 'Approve a source object' })).toBeNull();
    expect(client.getDataSourceAccess).not.toHaveBeenCalled();
    expect(client.listDataSourceActivity).not.toHaveBeenCalled();
  });

  it('edits the display name and description and sends only what changed', async () => {
    const client = await openSales();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Sales warehouse' });
    expect(within(dialog).getByText('sales-primary')).toBeTruthy();
    const save = within(dialog).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Display name'), { target: { value: ' Sales DW ' } });
    await act(async () => { fireEvent.click(save); });
    expect(client.updateDataSource).toHaveBeenCalledWith('sales-primary', { displayName: 'Sales DW' });
    expect(await screen.findByText('Sales DW is saved.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('rotates a credential and shows a refused target change in the dialog', async () => {
    const updateDataSource = vi.fn().mockRejectedValue(new ReportingError(409, 'source_target_changed', 'The new credential reference points to another server or database. Register a new data source for a different target.'));
    await openSales(mockClient({ updateDataSource }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    await pickOption('Reader credential', { value: 'env:DRP_SOURCE_HR' });
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' })); });
    expect(updateDataSource).toHaveBeenCalledWith('sales-primary', { secretReference: 'env:DRP_SOURCE_HR' });
    expect((await within(dialog).findByRole('alert')).textContent).toBeTruthy();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('registers a source in three steps and tests it once', async () => {
    const client = mockClient();
    render(<DataSourceManager client={client} />);
    await screen.findByRole('table');
    fireEvent.click(screen.getByRole('button', { name: '+ Register data source' }));
    const dialog = await screen.findByRole('dialog', { name: 'Register a data source' });
    expect(within(dialog).getByText('Credential').closest('li')!.getAttribute('aria-current')).toBe('step');
    const next = () => within(dialog).getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    await waitFor(() => expect(client.listSourceSecretReferences).toHaveBeenCalledTimes(2));
    expect(next().disabled).toBe(true);
    await pickOption('Reader credential', { value: 'env:DRP_SOURCE_HR' });
    await pickOption('Excel import credential', { value: 'env:DRP_IMPORT_HR' });
    fireEvent.click(next());
    fireEvent.change(within(dialog).getByLabelText('Alias'), { target: { value: 'sales-primary' } });
    expect(within(dialog).getByText(/already used/)).toBeTruthy();
    expect(next().disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Alias'), { target: { value: 'hr data' } });
    expect(next().disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Alias'), { target: { value: 'hr' } });
    fireEvent.change(within(dialog).getByLabelText('Display name (optional)'), { target: { value: 'HR records' } });
    fireEvent.click(next());
    expect(within(dialog).getByText('env:DRP_SOURCE_HR')).toBeTruthy();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Register data source' })); });
    expect(client.registerDataSource).toHaveBeenCalledWith({ alias: 'hr', secretReference: 'env:DRP_SOURCE_HR', importSecretReference: 'env:DRP_IMPORT_HR', displayName: 'HR records', description: null });
    expect(client.testDataSource).toHaveBeenCalledWith('hr');
    expect(await screen.findByText(/HR records is registered for HRDW/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('gives, changes and removes access on the Access tab', async () => {
    const client = await openSales();
    fireEvent.click(screen.getByRole('tab', { name: 'Access' }));
    expect(await screen.findByText('Lan Nguyen')).toBeTruthy();
    expect(screen.getByText('DRP admin')).toBeTruthy();
    expect(screen.getByText('HR analysts')).toBeTruthy();
    await pickOption('Data Engineer', { value: minh.userId });
    await pickOption('Access', { value: 'manage' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Give access' })); });
    expect(client.setDataSourceAccess).toHaveBeenLastCalledWith('sales-primary', { grants: [{ userId: lan.userId, access: 'use' }, { userId: minh.userId, access: 'manage' }] }, expect.any(AbortSignal));
    expect(await screen.findByText('Minh Tran can now manage this source.')).toBeTruthy();
    await pickOption('Access for Lan Nguyen', { value: 'manage' });
    await waitFor(() => expect(client.setDataSourceAccess).toHaveBeenLastCalledWith('sales-primary', { grants: [{ userId: lan.userId, access: 'manage' }, { userId: minh.userId, access: 'manage' }] }, expect.any(AbortSignal)));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Remove access for Minh Tran' })); });
    expect(client.setDataSourceAccess).toHaveBeenLastCalledWith('sales-primary', { grants: [{ userId: lan.userId, access: 'manage' }] }, expect.any(AbortSignal));
    expect(await screen.findByText('Minh Tran no longer has access to this source.')).toBeTruthy();
  });

  it('lists the activity with plain labels and dd/mm/yyyy dates', async () => {
    await openSales();
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row').slice(1).map(row => row.textContent);
    expect(rows[0]).toMatch(/^\d\d\/11\/2026 \d\d:\d\dEditedLan NguyenChanged display name, reader credential$/);
    expect(rows[1]).toMatch(/Object approvedUnknownView reporting\.v_sales$/);
    expect(document.body.textContent).not.toContain('secretReference');
  });

  async function openApprovePanel(client: ReturnType<typeof mockClient>) {
    await openSales(client);
    fireEvent.click(screen.getByRole('tab', { name: /Objects/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve a source object' }));
    const panel = await screen.findByRole('region', { name: 'Approve a source object' });
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Search' })); });
    await within(panel).findAllByRole('radio');
    return panel;
  }

  it('reads nothing from the source until the user searches, then sends the type and text', async () => {
    const client = mockClient();
    await openSales(client);
    fireEvent.click(screen.getByRole('tab', { name: /Objects/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve a source object' }));
    const panel = await screen.findByRole('region', { name: 'Approve a source object' });
    expect(client.searchViewCandidates).not.toHaveBeenCalled();
    expect(client.listViewCandidates).not.toHaveBeenCalled();
    expect(within(panel).queryAllByRole('radio')).toHaveLength(0);
    expect(within(panel).getByText(/Type part of a name and press Search/)).toBeTruthy();
    fireEvent.change(within(panel).getByRole('searchbox', { name: 'Search views' }), { target: { value: ' returns ' } });
    await act(async () => { fireEvent.submit(within(panel).getByRole('search', { name: 'Search views' })); });
    expect(client.searchViewCandidates).toHaveBeenCalledWith('sales-primary', { objectType: 'view', search: ' returns ' }, expect.any(AbortSignal));
    expect(within(panel).getAllByRole('radio')).toHaveLength(1);
    // Switching the type repeats the search for that type.
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Table' })); });
    expect(client.searchViewCandidates).toHaveBeenLastCalledWith('sales-primary', { objectType: 'table', search: ' returns ' }, expect.any(AbortSignal));
    expect(within(panel).getByRole('status').textContent).toBe('No tables match “returns”.');
  });

  it('says when a search hit the limit', async () => {
    const many = Array.from({ length: 100 }, (_, index) => ({ schemaName: 'dbo', objectName: `v_${index}`, objectType: 'view' as const, columnCount: 1, approved: false }));
    const panel = await openApprovePanel(mockClient({ searchViewCandidates: vi.fn().mockResolvedValue(many) }));
    expect(within(panel).getByText('Showing the first 100 views. Narrow the search to find others.')).toBeTruthy();
  });

  it('approves a view and refreshes the source', async () => {
    const client = mockClient();
    const panel = await openApprovePanel(client);
    const options = within(panel).getAllByRole('radio');
    expect(options).toHaveLength(2);
    expect((options[0] as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(options[1]!);
    expect((within(panel).getByLabelText('Display name') as HTMLInputElement).value).toBe('v_returns');
    fireEvent.change(within(panel).getByLabelText('Display name'), { target: { value: 'Returns' } });
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Approve view' })); });
    expect(client.registerApprovedView).toHaveBeenCalledWith('sales-primary', { schemaName: 'reporting', objectName: 'v_returns', name: 'Returns', objectType: 'view' }, expect.any(AbortSignal));
    expect(await screen.findByText(/Returns is approved/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Approved sales' }).textContent).toContain('View');
  });

  it('approves a table', async () => {
    const client = mockClient();
    const panel = await openApprovePanel(client);
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Table' })); });
    const options = within(panel).getAllByRole('radio');
    expect(options).toHaveLength(1);
    fireEvent.click(options[0]!);
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Approve table' })); });
    expect(client.registerApprovedView).toHaveBeenCalledWith('sales-primary', { schemaName: 'dbo', objectName: 'Employees', name: 'Employees', objectType: 'table' }, expect.any(AbortSignal));
  });

  it('asks for every stored procedure parameter before approving it', async () => {
    const client = mockClient();
    const panel = await openApprovePanel(client);
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Stored procedure' })); });
    expect(within(panel).getByText(/any data it changes is rolled back/)).toBeTruthy();
    fireEvent.click(within(panel).getAllByRole('radio')[0]!);
    const submit = within(panel).getByRole('button', { name: 'Approve stored procedure' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText(/@AsOfDate/), { target: { value: '19/11/2026' } });
    fireEvent.blur(within(panel).getByLabelText(/@AsOfDate/));
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText(/@MinLevel/), { target: { value: ' 2 ' } });
    // A text value may stay empty: ezHR procedures read an empty employee list as everyone.
    expect((within(panel).getByLabelText(/@EmployeeIds/) as HTMLInputElement).value).toBe('');
    expect(submit.disabled).toBe(false);
    await act(async () => { fireEvent.click(submit); });
    expect(client.registerApprovedView).toHaveBeenCalledWith('sales-primary', {
      schemaName: 'rpt', objectName: 'usp_Headcount', name: 'usp_Headcount', objectType: 'procedure',
      parameters: [{ name: '@AsOfDate', value: '2026-11-19' }, { name: '@MinLevel', value: '2' }, { name: '@EmployeeIds', value: '' }]
    }, expect.any(AbortSignal));
  });

  it('explains how to make objects of a type available when none are listed', async () => {
    const client = mockClient({ searchViewCandidates: vi.fn().mockImplementation(async (_alias: string, request: { objectType: string; search?: string }) => searchIn([objectsInSource[0]!], request)) });
    const panel = await openApprovePanel(client);
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Stored procedure' })); });
    expect(within(panel).getByText('No stored procedures available')).toBeTruthy();
    expect(within(panel).getByText(/grant the source's reader login EXECUTE/)).toBeTruthy();
  });

  it('shows empty and error states', async () => {
    const empty = mockClient({ listDataSources: vi.fn().mockResolvedValue([]) });
    render(<DataSourceManager client={empty} />);
    expect(await screen.findByText('No data sources yet')).toBeTruthy();
    expect(screen.getByText(/Register a data source to start/)).toBeTruthy();
    cleanup();
    render(<DataSourceManager client={mockClient({ listDataSources: vi.fn().mockResolvedValue([]), listSourceSecretReferences: vi.fn().mockRejectedValue(new ReportingError(404, 'not_found', 'Resource not found.')) })} />);
    expect(await screen.findByText(/Ask a Data Engineer who manages all data sources/)).toBeTruthy();
    cleanup();
    const listDataSources = vi.fn().mockRejectedValueOnce(new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.')).mockResolvedValue([sales]);
    render(<DataSourceManager client={mockClient({ listDataSources })} />);
    expect((await screen.findByRole('alert')).textContent).toContain('temporarily unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Sales warehouse/ })).toBeTruthy();
    cleanup();
    await openSales(mockClient({ listDataSourceActivity: vi.fn().mockRejectedValue(new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.')) }));
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
    expect((await screen.findByRole('alert')).textContent).toContain('temporarily unavailable');
  });

  it('shows the list and a source in Vietnamese inside a vi LocaleProvider', async () => {
    render(<LocaleProvider locale="vi"><DataSourceManager client={mockClient()} /></LocaleProvider>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Nguồn dữ liệu' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Làm mới' })).toBeTruthy();
    expect(await screen.findByRole('button', { name: '+ Đăng ký nguồn' })).toBeTruthy();
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Tên', 'Cơ sở dữ liệu', 'Trạng thái', 'Kiểm tra gần nhất', 'Đối tượng', 'Dataset', 'Quyền của bạn']);
    expect(screen.getByText('2 nguồn')).toBeTruthy();
    fireEvent.click(within(table).getByRole('button', { name: /Sales warehouse/ }));
    expect(await screen.findByRole('tab', { name: 'Tổng quan' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kiểm tra kết nối' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Đối tượng/ }));
    expect(await screen.findByRole('button', { name: 'Duyệt đối tượng nguồn' })).toBeTruthy();
  });

  it('offers a direct Create dataset action after approving an object and opens existing datasets on click', async () => {
    const onCreateDataset = vi.fn();
    const onOpenDataset = vi.fn();
    const client = mockClient();
    render(<DataSourceManager client={client} onCreateDataset={onCreateDataset} onOpenDataset={onOpenDataset} />);
    fireEvent.click(await screen.findByRole('button', { name: /Sales warehouse/ }));
    await screen.findByRole('tab', { name: /Objects/ });
    fireEvent.click(screen.getByRole('tab', { name: /Objects/ }));

    // Existing dataset row under an approved object navigates straight to that dataset.
    fireEvent.click(screen.getByRole('button', { name: 'Open dataset Curated sales' }));
    expect(onOpenDataset).toHaveBeenCalledWith({ draftId: '027007d1-0c5e-4ad2-8bfa-f4c991821aa4', datasetId: 'sales.curated' });

    // Approving a new object immediately offers a one-click "Create dataset now →" CTA in the success banner.
    fireEvent.click(screen.getByRole('button', { name: 'Approve a source object' }));
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByLabelText(/reporting\.v_returns/));
    fireEvent.change(screen.getByLabelText('Display name'), { target: { value: 'Returns' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve view' }));

    const cta = await screen.findByRole('button', { name: 'Create dataset now →' });
    fireEvent.click(cta);
    expect(onCreateDataset).toHaveBeenCalledWith('771fd594-30ba-45d2-b25f-f8b57c7d0cbb');
  });
});
