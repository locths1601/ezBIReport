// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReportingError, type ReportingClient } from '@drp/client';
import type { DataSourceDetails, DataSourceSummary } from '@drp/contracts';
import { pickOption } from './ui/test-utils';
import { DataSourceManager } from './data-source-manager';

afterEach(cleanup);
const viewId = '771fd594-30ba-45d2-b25f-f8b57c7d0cba';
const sales: DataSourceSummary = { alias: 'sales-primary', kind: 'sqlServer', serverName: 'sql.internal', databaseName: 'SalesDW', enabled: true, credential: 'configured', excelImportConfigured: false, approvedViewCount: 1, datasetCount: 2 };
const finance: DataSourceSummary = { ...sales, alias: 'finance', databaseName: 'FinanceDW', credential: 'missing', approvedViewCount: 0, datasetCount: 0 };
const salesDetails: DataSourceDetails = {
  source: sales,
  views: [{ id: viewId, name: 'Approved sales', schemaName: 'reporting', objectName: 'v_sales', objectType: 'view', origin: 'view', datasets: [
    { datasetId: 'sales.curated', name: 'Curated sales', status: 'Published', publishedVersion: 2, draftId: '027007d1-0c5e-4ad2-8bfa-f4c991821aa4' },
    { datasetId: 'sales.next', name: '', status: 'Draft', publishedVersion: null, draftId: '027007d1-0c5e-4ad2-8bfa-f4c991821aa5' },
  ] }],
};
const unavailable = () => new ReportingError(501, 'capability_unavailable', 'Registering or changing SQL connections requires SQL metadata mode and Data Engineer authorization.');

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    listDataSources: vi.fn().mockResolvedValue([finance, sales].sort((a, b) => a.alias.localeCompare(b.alias))),
    getDataSource: vi.fn().mockImplementation(async (alias: string) => alias === 'sales-primary' ? salesDetails : { source: finance, views: [] }),
    testDataSource: vi.fn().mockResolvedValue({ status: 'healthy', checkedAt: '2026-11-19T10:00:00Z', message: 'Connected to SalesDW with read intent.' }),
    setDataSourceEnabled: vi.fn().mockImplementation(async (alias: string, enabled: boolean) => ({ ...(alias === 'sales-primary' ? sales : finance), enabled })),
    listSourceSecretReferences: vi.fn().mockResolvedValue([
      { reference: 'env:DRP_SOURCE_SALES', kind: 'reader', inUse: true },
      { reference: 'env:DRP_SOURCE_HR', kind: 'reader', inUse: false },
      { reference: 'env:DRP_IMPORT_HR', kind: 'import', inUse: false },
    ]),
    registerDataSource: vi.fn().mockImplementation(async ({ alias }: { alias: string }) => ({ ...sales, alias, databaseName: 'HRDW', approvedViewCount: 0, datasetCount: 0, excelImportConfigured: true })),
    listViewCandidates: vi.fn().mockResolvedValue([
      { schemaName: 'reporting', objectName: 'v_sales', objectType: 'view', columnCount: 4, approved: true },
      { schemaName: 'reporting', objectName: 'v_returns', objectType: 'view', columnCount: 3, approved: false },
      { schemaName: 'dbo', objectName: 'Employees', objectType: 'table', columnCount: 9, approved: false },
      { schemaName: 'rpt', objectName: 'usp_Headcount', objectType: 'procedure', columnCount: 3, approved: false, parameters: [{ name: '@AsOfDate', dataType: 'date' }, { name: '@MinLevel', dataType: 'integer' }] },
    ]),
    registerApprovedView: vi.fn().mockResolvedValue({ id: '771fd594-30ba-45d2-b25f-f8b57c7d0cbb', name: 'Returns' }),
    ...overrides,
  } as unknown as ReportingClient;
}

describe('DataSourceManager', () => {
  it('lists connections and shows the datasets of each approved view without credentials', async () => {
    const client = mockClient();
    const onCreateDataset = vi.fn();
    render(<DataSourceManager client={client} onCreateDataset={onCreateDataset} />);
    expect(screen.getByRole('status').textContent).toContain('Loading data sources');
    const item = await screen.findByRole('button', { name: /sales-primary/ });
    expect(screen.getByRole('button', { name: /finance/ }).textContent).toContain('Credential missing');
    fireEvent.click(item);
    const view = await screen.findByRole('region', { name: 'Approved sales' });
    expect(within(view).getByText('reporting.v_sales')).toBeTruthy();
    expect(within(view).getByText('Curated sales')).toBeTruthy();
    expect(within(view).getByText('v2')).toBeTruthy();
    expect(within(view).getByText('Untitled draft')).toBeTruthy();
    expect(screen.getByText('SalesDW')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/env:DRP_|Password=|Server=/i);
    fireEvent.click(within(view).getByRole('button', { name: 'New dataset from this object' }));
    expect(onCreateDataset).toHaveBeenCalledWith(viewId);
  });

  it('filters the list by alias, server or database', async () => {
    render(<DataSourceManager client={mockClient()} />);
    await screen.findByRole('button', { name: /sales-primary/ });
    fireEvent.change(screen.getByLabelText('Search data sources'), { target: { value: 'finance' } });
    expect(screen.queryByRole('button', { name: /sales-primary/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search data sources'), { target: { value: 'nothing' } });
    expect(screen.getByText('No matching connections')).toBeTruthy();
  });

  it('tests a connection and enables or disables it', async () => {
    const client = mockClient();
    render(<DataSourceManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /sales-primary/ }));
    await screen.findByRole('region', { name: 'Approved sales' });
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText('Connection healthy')).toBeTruthy();
    expect(client.testDataSource).toHaveBeenCalledWith('sales-primary', expect.any(AbortSignal));
    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    await waitFor(() => expect(client.setDataSourceEnabled).toHaveBeenCalledWith('sales-primary', false, expect.any(AbortSignal)));
    expect(await screen.findByText(/sales-primary is disabled/)).toBeTruthy();
  });

  it('registers a connection with an alias and an assigned credential reference only', async () => {
    const client = mockClient();
    render(<DataSourceManager client={client} />);
    await screen.findByRole('button', { name: /sales-primary/ });
    fireEvent.click(screen.getByRole('button', { name: '+ Register connection' }));
    const panel = await screen.findByRole('region', { name: 'Register a connection' });
    await within(panel).findByLabelText('Alias');
    const submit = within(panel).getByRole('button', { name: 'Register connection' }) as HTMLButtonElement;
    fireEvent.change(within(panel).getByLabelText('Alias'), { target: { value: 'sales-primary' } });
    await pickOption('Reader credential', { value: 'env:DRP_SOURCE_HR' });
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText('Alias'), { target: { value: 'hr data' } });
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText('Alias'), { target: { value: 'hr' } });
    await pickOption('Excel import credential', { value: 'env:DRP_IMPORT_HR' });
    expect(submit.disabled).toBe(false);
    await act(async () => { fireEvent.click(submit); });
    expect(client.registerDataSource).toHaveBeenCalledWith({ alias: 'hr', secretReference: 'env:DRP_SOURCE_HR', importSecretReference: 'env:DRP_IMPORT_HR' }, expect.any(AbortSignal));
    expect(await screen.findByText(/Connection hr registered for HRDW/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Register a connection' })).toBeNull();
  });

  async function openApprovePanel(client: ReturnType<typeof mockClient>) {
    render(<DataSourceManager client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: /sales-primary/ }));
    await screen.findByRole('region', { name: 'Approved sales' });
    fireEvent.click(screen.getByRole('button', { name: 'Approve a source object' }));
    const panel = await screen.findByRole('region', { name: 'Approve a source object' });
    await within(panel).findAllByRole('radio');
    return panel;
  }

  it('approves a view and refreshes the source', async () => {
    const client = mockClient();
    const panel = await openApprovePanel(client);
    const options = within(panel).getAllByRole('radio');
    expect(options).toHaveLength(2);
    expect((options[0] as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(options[1]);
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
    fireEvent.click(within(panel).getByRole('button', { name: 'Table' }));
    const options = within(panel).getAllByRole('radio');
    expect(options).toHaveLength(1);
    fireEvent.click(options[0]);
    await act(async () => { fireEvent.click(within(panel).getByRole('button', { name: 'Approve table' })); });
    expect(client.registerApprovedView).toHaveBeenCalledWith('sales-primary', { schemaName: 'dbo', objectName: 'Employees', name: 'Employees', objectType: 'table' }, expect.any(AbortSignal));
  });

  it('asks for every stored procedure parameter before approving it', async () => {
    const client = mockClient();
    const panel = await openApprovePanel(client);
    fireEvent.click(within(panel).getByRole('button', { name: 'Stored procedure' }));
    expect(within(panel).getByText(/any data it changes is rolled back/)).toBeTruthy();
    fireEvent.click(within(panel).getAllByRole('radio')[0]);
    const submit = within(panel).getByRole('button', { name: 'Approve stored procedure' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText(/@AsOfDate/), { target: { value: '19/11/2026' } });
    fireEvent.blur(within(panel).getByLabelText(/@AsOfDate/));
    expect(submit.disabled).toBe(true);
    fireEvent.change(within(panel).getByLabelText(/@MinLevel/), { target: { value: ' 2 ' } });
    expect(submit.disabled).toBe(false);
    await act(async () => { fireEvent.click(submit); });
    expect(client.registerApprovedView).toHaveBeenCalledWith('sales-primary', {
      schemaName: 'rpt', objectName: 'usp_Headcount', name: 'usp_Headcount', objectType: 'procedure',
      parameters: [{ name: '@AsOfDate', value: '2026-11-19' }, { name: '@MinLevel', value: '2' }]
    }, expect.any(AbortSignal));
  });

  it('explains how to make objects of a type available when none are listed', async () => {
    const client = mockClient({ listViewCandidates: vi.fn().mockResolvedValue([{ schemaName: 'reporting', objectName: 'v_sales', objectType: 'view', columnCount: 4, approved: true }]) });
    const panel = await openApprovePanel(client);
    fireEvent.click(within(panel).getByRole('button', { name: 'Stored procedure' }));
    expect(within(panel).getByText('No stored procedures available')).toBeTruthy();
    expect(within(panel).getByText(/grant the connection's reader login EXECUTE/)).toBeTruthy();
  });

  it('explains that the demo cannot register or change connections', async () => {
    const client = mockClient({
      listDataSources: vi.fn().mockResolvedValue([{ ...sales, alias: 'development-fixtures', kind: 'developmentFixture', credential: 'notRequired' }]),
      getDataSource: vi.fn().mockResolvedValue({ ...salesDetails, source: { ...sales, alias: 'development-fixtures', kind: 'developmentFixture', credential: 'notRequired' } }),
      listSourceSecretReferences: vi.fn().mockRejectedValue(unavailable()),
      setDataSourceEnabled: vi.fn().mockRejectedValue(unavailable()),
    });
    render(<DataSourceManager client={client} />);
    await screen.findByRole('region', { name: 'Approved sales' });
    expect(screen.getByText('No credential needed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '+ Register connection' }));
    expect(await screen.findByText('Registering connections is not available in this workspace')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await act(async () => { fireEvent.click(screen.getByRole('switch')); });
    expect(await screen.findByText('Changing connections is not available in this workspace')).toBeTruthy();
  });

  it('shows empty and error states', async () => {
    const empty = mockClient({ listDataSources: vi.fn().mockResolvedValue([]) });
    render(<DataSourceManager client={empty} />);
    expect(await screen.findByText('No data sources yet')).toBeTruthy();
    cleanup();
    const listDataSources = vi.fn().mockRejectedValueOnce(new ReportingError(503, 'metadata_unavailable', 'Reporting metadata is unavailable.')).mockResolvedValue([sales]);
    render(<DataSourceManager client={mockClient({ listDataSources })} />);
    expect((await screen.findByRole('alert')).textContent).toContain('temporarily unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /sales-primary/ })).toBeTruthy();
  });
});
